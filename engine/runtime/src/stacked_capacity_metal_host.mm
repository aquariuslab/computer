// ============================================================================
// Aquarius Wave 022/023 — Native Apple Metal Resident Stacked-Capacity Service & Host
// (`stacked_capacity_metal_host.mm`)
//
// Implements BOTH:
//   1. Production Common-Runtime Service Contract (`aquarius.stacked-native-service.v2`,
//      `CARBON-NATIVE-INTERFACE-022.md`):
//        - `--probe-service --runtime-dir <dir>`
//        - `--serve --runtime-dir <dir> [--tg-size 256]` (persistent NDJSON stdio daemon
//          with warm Metal PSOs, persistent RV32 Stage-0 buffers, Stage-0 parameter-bridge
//          caching, caller-supplied 32 B/elem binary input -> 20 B/elem output + optional
//          24 B/elem retained 5D geometry, fail-closed validation, ZERO benchmark loops)
//        - `--exec-once --runtime-dir <dir> ...` (single-shot caller-I/O execution)
//   2. Coordinated Hardware Comparative Sweep (`--probe`, `--run-gpu --confirm-gpu-coordinated`)
//      for supervisor hardware verification (`STACKED-METAL-V2-022.json` / `FUSED-022.json`).
// ============================================================================

#import <Foundation/Foundation.h>
#import <Metal/Metal.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <initializer_list>
#include <iostream>
#include <sstream>
#include <stdexcept>
#include <string>
#include <sys/stat.h>
#include <vector>
#include <mach-o/dyld.h>
#include <poll.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

// Highwayman egress. The header is HIGHWAYMAN_C (engine/src/highwayman.ts), written next to this
// file when engine builds the host (runtime/src/stackedNativeService.ts, sealedStackedHostPath).
// With it, every byte the service writes out is a payload under an 88-byte HWM1 frame.
#if __has_include("stacked_highwayman.h")
// the service writes its sealed blocks to files (hwm_sealed); stdout carries only the NDJSON replies
static void softspace_out(int) { std::abort(); }
#include "stacked_highwayman.h"
#define STACKED_HAS_EGRESS 1
#else
#define STACKED_HAS_EGRESS 0
#endif

#if __has_include("a0_schedule_common.h")
#include "a0_schedule_common.h"
#else
#include "../../src/a0_schedule_common.h"
#endif

#if __has_include("stacked_capacity_abi.h")
#include "stacked_capacity_abi.h"
#else
#include "../kernels/common/stacked_capacity_abi.h"
#endif

#if __has_include("fib200_lut3_extracted.h")
#include "fib200_lut3_extracted.h"
#else
#include "../recovered/fib200_lut3_extracted.h"
#endif

static constexpr uint32_t RV32_RAM_BASE_U     = 0x80000000u;
static constexpr uint32_t RV32_PAGE_WORDS_U   = 1024u;
static constexpr uint32_t RV32_UNALLOC_PAGE_U = 0xFFFFFFFFu;
static constexpr const char* SERVICE_PROTOCOL_V2 = "aquarius.stacked-native-service.v2";

static inline double wall_ms() {
    using clk = std::chrono::steady_clock;
    return std::chrono::duration<double, std::milli>(clk::now().time_since_epoch()).count();
}

static bool file_exists(const std::string& p) {
    struct stat st{};
    return ::stat(p.c_str(), &st) == 0 && S_ISREG(st.st_mode);
}

static std::string resolve_existing_file(std::initializer_list<std::string> candidates, const char* label) {
    for (const auto& c : candidates) {
        if (!c.empty() && file_exists(c)) return c;
    }
    std::ostringstream ss;
    ss << "Missing required runtime asset (" << label << "); checked:";
    for (const auto& c : candidates) ss << " " << c;
    throw std::runtime_error(ss.str());
}

static std::string read_text_file(const std::string& path) {
    std::ifstream f(path);
    if (!f) throw std::runtime_error("Cannot open text file: " + path);
    std::ostringstream ss;
    ss << f.rdbuf();
    return ss.str();
}

static std::vector<uint8_t> read_bin_file(const std::string& path) {
    std::ifstream f(path, std::ios::binary | std::ios::ate);
    if (!f) throw std::runtime_error("Cannot open binary file: " + path);
    size_t sz = static_cast<size_t>(f.tellg());
    f.seekg(0, std::ios::beg);
    std::vector<uint8_t> buf(sz);
    if (sz > 0) f.read(reinterpret_cast<char*>(buf.data()), static_cast<std::streamsize>(sz));
    return buf;
}

static void write_bin_file(const std::string& path, const void* data, size_t bytes) {
    std::ofstream f(path, std::ios::binary | std::ios::trunc);
    if (!f) throw std::runtime_error("Cannot open output binary file for writing: " + path);
    if (bytes > 0) {
        f.write(reinterpret_cast<const char*>(data), static_cast<std::streamsize>(bytes));
        if (!f) throw std::runtime_error("Short write to output binary file: " + path);
    }
    f.flush();
}

static std::string json_escape(const std::string& s) {
    std::ostringstream out;
    for (unsigned char c : s) {
        switch (c) {
            case '"': out << "\\\""; break;
            case '\\': out << "\\\\"; break;
            case '\b': out << "\\b"; break;
            case '\f': out << "\\f"; break;
            case '\n': out << "\\n"; break;
            case '\r': out << "\\r"; break;
            case '\t': out << "\\t"; break;
            default:
                if (c < 0x20) {
                    char buf[8];
                    std::snprintf(buf, sizeof(buf), "\\u%04x", static_cast<unsigned>(c));
                    out << buf;
                } else {
                    out << static_cast<char>(c);
                }
        }
    }
    return out.str();
}

static NSDictionary* read_json_dict(const std::string& path) {
    NSData* data = [NSData dataWithContentsOfFile:[NSString stringWithUTF8String:path.c_str()]];
    if (!data) throw std::runtime_error("Cannot read JSON: " + path);
    NSError* err = nil;
    id obj = [NSJSONSerialization JSONObjectWithData:data options:0 error:&err];
    if (!obj || ![obj isKindOfClass:[NSDictionary class]]) {
        throw std::runtime_error("Invalid JSON dict: " + path);
    }
    return static_cast<NSDictionary*>(obj);
}

static std::string strip_metal_header_lines(const std::string& src) {
    std::istringstream in(src);
    std::ostringstream out;
    std::string line;
    while (std::getline(in, line)) {
        if (line.find("#include <metal_stdlib>") != std::string::npos ||
            line.find("using namespace metal;") != std::string::npos) {
            out << "// [stripped duplicate header]\n";
        } else {
            out << line << "\n";
        }
    }
    return out.str();
}

static std::string inline_metal_include(const std::string& src, const std::string& inc_name, const std::string& inc_body) {
    const std::string needle = "#include \"" + inc_name + "\"";
    std::size_t pos = src.find(needle);
    if (pos == std::string::npos) return src;
    return src.substr(0, pos) + "\n" + inc_body + "\n" + src.substr(pos + needle.size());
}

static bool parse_u64_strict(const std::string& raw, uint64_t& out) {
    if (raw.empty()) return false;
    char* endp = nullptr;
    errno = 0;
    unsigned long long v = std::strtoull(raw.c_str(), &endp, 0);
    if (errno != 0 || endp == raw.c_str() || *endp != '\0') return false;
    out = static_cast<uint64_t>(v);
    return true;
}

static bool parse_triple_u32(const std::string& s, uint32_t& a, uint32_t& b, uint32_t& c) {
    size_t p1 = s.find(',');
    if (p1 == std::string::npos) return false;
    size_t p2 = s.find(',', p1 + 1u);
    if (p2 == std::string::npos || s.find(',', p2 + 1u) != std::string::npos) return false;
    uint64_t va = 0, vb = 0, vc = 0;
    if (!parse_u64_strict(s.substr(0, p1), va) ||
        !parse_u64_strict(s.substr(p1 + 1u, p2 - p1 - 1u), vb) ||
        !parse_u64_strict(s.substr(p2 + 1u), vc)) {
        return false;
    }
    if (va > 0xFFFFFFFFull || vb > 0xFFFFFFFFull || vc > 0xFFFFFFFFull) return false;
    a = static_cast<uint32_t>(va);
    b = static_cast<uint32_t>(vb);
    c = static_cast<uint32_t>(vc);
    return true;
}

// Exact Metal ABI structs (verified identical to rv32_metal_host_a0.mm & disc_layer_codec.metal)
struct PassHParamsHost {
    float poly_om[5];
    float r_params[2];
    float scales[10];
    float v_xring[12];
    float v_yring[12];
    uint32_t N, n_cycles, Bp, Bl, Ks, use_vessel;
};

struct ParticleWordHHost {
    float xv, yv, zv, xr, yr;
    uint32_t step;
};
static_assert(sizeof(ParticleWordHHost) == 24, "ParticleWordHHost must be 24 B");

struct LatchEntryHost {
    uint16_t sm, rm, qm, qmb;
    uint16_t ss, rs, q, qb;
    uint16_t d_in, init_val, pad0, pad1;
};
static_assert(sizeof(LatchEntryHost) == 24, "LatchEntryHost must be 24 B");

struct Rv32GpuConfigHost {
    uint32_t total_signals, total_latches, latch_words;
    uint32_t num_levels_fetch, num_levels_pre, num_levels_post;
    uint32_t ram_addr_bits, ram_words, ram_bytes, num_guest_pages, pool_capacity_pages, erasure_mode;
    uint32_t ext_const0, ext_const1, ext_phi1, ext_phi2, ext_instr_base, ext_mem_in_base, ext_meip;
    uint32_t bus_need_fetch, bus_mem_read_ram, bus_mem_read_uart, bus_mem_write_ram, bus_mem_write_uart, bus_mem_write_syscon;
    uint32_t bus_mem_size0, bus_mem_size1, bus_m_active;
    uint32_t bus_mem_addr[32], bus_mem_wdata[32];
    uint32_t pc_latch_offset, regs_latch_offset, priv_latch_offset, wfi_latch_offset;
    uint32_t mstatus_mie_off, mstatus_mpie_off, mstatus_mpp_off;
    uint32_t mie_msie_off, mie_mtie_off, mie_meie_off;
    uint32_t mtvec_base_off, mtvec_base_width, mtvec_mode_off;
    uint32_t mcounteren_off, mcounteren_width, mcountinhibit_cy_off, mcountinhibit_ir_off;
    uint32_t mscratch_off, mepc_off, mepc_width, mcause_off, mtval_off;
    uint32_t mcycle_off, minstret_off, mtime_off, mtimecmp_off, msip_off;
    uint32_t lr_valid_off, lr_addr_off, lr_addr_width;
    uint32_t core_structural_evals_per_cycle, core_relax_evals_per_cycle, evals_per_word_read;
};

struct DiscLayerParamsHost {
    uint32_t N, step_u, use_vessel, L, Kr, Kphi;
    float cos_phi_ac, eps_radial_mag, alpha_z_curv, eps_axial_shift;
    uint32_t delta_z, delta_rho, delta_phi, delta_sec;
    float v_xring[12], v_yring[12];
};
static_assert(sizeof(DiscLayerParamsHost) == 152, "DiscLayerParamsHost must be 152 B");

struct MetalRv32GpuState {
    uint32_t max_instructions, max_cycles, stop_on_syscon, reset_entry_pc, reset_dtb_pa, has_linux_dtb;
    uint32_t batch_instructions, batch_cycles, status_code, fault_addr;
    uint32_t step_counter, allocated_pages, dirty_pages, ext_meip;
    uint32_t uart_rx_valid, uart_rx_byte, uart_rx_head, uart_rx_tail;
    uint32_t uart_tx_valid, uart_tx_byte, uart_tx_count;
    uint32_t syscon_written, syscon_val, insn_cyc_carry;
    uint64_t total_cycles, total_instructions, total_core_structural_evals, total_core_relax_evals;
    uint64_t core_particle_encode_ops, core_particle_decode_ops, core_discarded_bits;
    uint64_t mem_total_word_reads, mem_total_word_writes, mem_total_junction_evals;
    uint64_t mem_particle_encode_ops, mem_particle_decode_ops, mem_particle_roundtrip_ops;
    uint64_t mem_discarded_bits, mem_retained_ancilla_bits;
    float last_core_coords[6];
    uint32_t last_core_coord_len, pad_tail;
};
static_assert(sizeof(MetalRv32GpuState) == 248, "MetalRv32GpuState must be 248 B");

static id<MTLLibrary> compile_metal_safe(id<MTLDevice> dev, const std::string& src, const char* label) {
    NSError* err = nil;
    MTLCompileOptions* opts = [MTLCompileOptions new];
    opts.mathMode = MTLMathModeSafe;
    id<MTLLibrary> lib = [dev newLibraryWithSource:[NSString stringWithUTF8String:src.c_str()] options:opts error:&err];
    if (!lib) {
        throw std::runtime_error(std::string("Metal compile failed (") + label + "): " +
                                 (err ? err.localizedDescription.UTF8String : "unknown"));
    }
    return lib;
}

static id<MTLComputePipelineState> make_pso(id<MTLDevice> dev, id<MTLLibrary> lib, const char* fn) {
    NSError* err = nil;
    id<MTLFunction> f = [lib newFunctionWithName:[NSString stringWithUTF8String:fn]];
    if (!f) throw std::runtime_error(std::string("Metal function missing: ") + fn);
    id<MTLComputePipelineState> pso = [dev newComputePipelineStateWithFunction:f error:&err];
    if (!pso) {
        throw std::runtime_error(std::string("Metal PSO failed (") + fn + "): " +
                                 (err ? err.localizedDescription.UTF8String : "unknown"));
    }
    return pso;
}

struct ServiceExecRequest {
    std::string request_id;
    uint32_t n_elements = 65536u;
    std::string execution_mode = "fused-common-spine";
    bool retain_geometry = false;
    bool materialize_swirl = false;
    bool use_vessel = true;
    bool audit_a10 = false;
    bool force_rv32_stage0 = false;
    uint32_t odd_stride = 1000001u;
    uint32_t fib_ticks = 256u;
    uint32_t crt_L = 1048571u;
    uint32_t crt_Kr = 262139u;
    uint32_t crt_Kphi = 1048573u;
    uint32_t raw_dz = 17u;
    uint32_t raw_drho = 29u;
    uint32_t raw_dphi = 43u;
    uint64_t crt_steps = 1000000000000000ull;
    uint32_t payload_seed = 0x20261130u;
    uint32_t step_u = 1u;
    std::string input_bin_path;
    std::string input_base64;
    std::string phase_base_bin_path;
    std::string output_bin_path;
    std::string geometry_bin_path;
    bool return_output_base64 = false;
    // Highwayman: a 16-byte key as 32 hex digits, the epoch and the chain value; empty key = no seal
    std::string egress_key_hex;
    uint32_t egress_epoch = 1u;
    uint64_t egress_chain = 0u;
};

#if STACKED_HAS_EGRESS
static bool parse_key_hex(const std::string& h, hwm_u64& k0, hwm_u64& k1) {
    if (h.size() != 32) return false;
    uint8_t b[16];
    for (int i = 0; i < 16; ++i) {
        unsigned v = 0;
        for (int j = 0; j < 2; ++j) {
            const char c = h[2 * i + j];
            v <<= 4;
            if (c >= '0' && c <= '9') v |= (unsigned)(c - '0');
            else if (c >= 'a' && c <= 'f') v |= (unsigned)(c - 'a' + 10);
            else return false;
        }
        b[i] = (uint8_t)v;
    }
    k0 = 0; k1 = 0;
    for (int i = 7; i >= 0; --i) { k0 = (k0 << 8) | b[i]; k1 = (k1 << 8) | b[8 + i]; }
    return true;
}

// The payload followed by its frame, as one block of bytes: what the service writes out.
static std::vector<uint8_t> hwm_sealed(const void* payload, size_t bytes, hwm_u64 k0, hwm_u64 k1, uint32_t epoch,
                                       uint64_t q, hwm_u64 root_lo, hwm_u64 root_hi, uint64_t chain, uint64_t* mac_lo) {
    std::vector<uint8_t> out(bytes + HWM_MIN_WORDS * 4u);
    if (bytes > 0) std::memcpy(out.data(), payload, bytes);
    hwm_u32 frame[HWM_MIN_WORDS];
    hwm_seal(frame, k0, k1, 0u, epoch, q, 0u, root_lo, root_hi, out.data(), (hwm_u32)bytes, chain);
    std::memcpy(out.data() + bytes, frame, sizeof(frame));
    if (mac_lo) *mac_lo = (uint64_t)frame[16] | ((uint64_t)frame[17] << 32);
    return out;
}
#endif

struct ServiceStage0CacheKey {
    uint32_t odd_stride = 0u;
    uint32_t fib_ticks = 0u;
    uint32_t raw_dz = 0u;
    uint32_t raw_drho = 0u;
    uint32_t raw_dphi = 0u;
    uint64_t crt_steps = 0ull;
    uint32_t payload_seed = 0u;
    uint32_t crt_L = 0u;
    uint32_t crt_Kr = 0u;
    uint32_t crt_Kphi = 0u;
    bool use_vessel = false;

    bool operator==(const ServiceStage0CacheKey& o) const {
        return odd_stride == o.odd_stride && fib_ticks == o.fib_ticks &&
               raw_dz == o.raw_dz && raw_drho == o.raw_drho && raw_dphi == o.raw_dphi &&
               crt_steps == o.crt_steps && payload_seed == o.payload_seed &&
               crt_L == o.crt_L && crt_Kr == o.crt_Kr && crt_Kphi == o.crt_Kphi &&
               use_vessel == o.use_vessel;
    }
};

struct MetalStackedEngineContext {
    id<MTLDevice> dev = nil;
    id<MTLCommandQueue> queue = nil;
    uint32_t tg_size = 256u;
    double load_ms = 0.0;
    double compile_ms = 0.0;
    double base_alloc_ms = 0.0;

    Rv32GpuConfigHost baseCfg{};
    A0Rv32GpuConfig a0_cfg{};
    PassHParamsHost hp{};

    id<MTLComputePipelineState> pso_pool_clear = nil;
    id<MTLComputePipelineState> pso_rv32_reset = nil;
    id<MTLComputePipelineState> pso_rv32_load = nil;
    id<MTLComputePipelineState> pso_rv32_a0_step = nil;
    id<MTLComputePipelineState> pso_rv32_bridge = nil;

    id<MTLComputePipelineState> pso_m1_write = nil;
    id<MTLComputePipelineState> pso_m1_read = nil;
    id<MTLComputePipelineState> pso_st1_fib = nil;
    id<MTLComputePipelineState> pso_st234_lit = nil;
    id<MTLComputePipelineState> pso_fused_hi = nil;
    id<MTLComputePipelineState> pso_nat_alg = nil;
    id<MTLComputePipelineState> pso_nat_bs = nil;

    id<MTLBuffer> buf_cfg = nil;
    id<MTLBuffer> buf_a0_cfg = nil;
    id<MTLBuffer> buf_hp = nil;
    id<MTLBuffer> buf_tab_th = nil;
    id<MTLBuffer> buf_tab_psi = nil;
    id<MTLBuffer> buf_latches = nil;
    id<MTLBuffer> buf_l5_f = nil, buf_l5_p = nil, buf_l5_o = nil;
    id<MTLBuffer> buf_lv_f = nil, buf_lv_p = nil, buf_lv_o = nil;
    id<MTLBuffer> buf_ep_f = nil, buf_ep_p = nil, buf_ep_o = nil;
    id<MTLBuffer> buf_d_in = nil;
    id<MTLBuffer> buf_sig = nil;
    id<MTLBuffer> buf_core = nil;
    id<MTLBuffer> buf_pt = nil;
    id<MTLBuffer> buf_dirty = nil;
    id<MTLBuffer> buf_ram_pool = nil;
    id<MTLBuffer> buf_uart_rx = nil;
    id<MTLBuffer> buf_uart_tx = nil;
    id<MTLBuffer> buf_rv_st = nil;
    id<MTLBuffer> buf_desc = nil;
    id<MTLBuffer> buf_audit = nil;
    id<MTLBuffer> buf_dp = nil;

    // Persistent reusable batch buffers for production `--serve` mode
    uint32_t cap_n = 0u;
    uint32_t cap_fib_n = 0u;
    uint32_t cap_geom_n = 0u;
    bool swirl_materialized = false;
    id<MTLBuffer> buf_payload = nil;
    id<MTLBuffer> buf_pbu = nil;
    id<MTLBuffer> buf_fib_ab = nil;
    id<MTLBuffer> buf_c_xyz = nil;
    id<MTLBuffer> buf_c_ring = nil;
    id<MTLBuffer> buf_out_aq = nil;
    id<MTLBuffer> buf_m1_pos = nil;
    id<MTLBuffer> buf_m1_nextq = nil;
    id<MTLBuffer> buf_prog = nil;

    bool has_cached_stage0 = false;
    ServiceStage0CacheKey cached_key{};
    StackedRuntimeDesc cached_desc{};
    uint32_t cached_rv32_insns = 0u;
    uint32_t cached_rv32_cycles = 0u;

    void init(id<MTLDevice> device,
              const std::string& runtime_dir,
              const std::string& lane_dir,
              const std::string& stacked_dir,
              bool compile_comparators,
              uint32_t requested_tg_size = 256u) {
        dev = device;
        tg_size = std::max<uint32_t>(32u, std::min<uint32_t>(1024u, requested_tg_size));

        const double t_load0 = wall_ms();
        const std::string irDir = runtime_dir + "/fixtures/rv32-ir";
        const std::string geomDir = runtime_dir + "/fixtures/geometry";
        const std::string a0Path = resolve_existing_file({
            runtime_dir + "/fixtures/a0-schedule/a0_lut5_schedule.bin",
            lane_dir + "/artifacts/a0_lut5_schedule.bin",
            runtime_dir + "/../../../../lanes/gpu-optimization/artifacts/a0_lut5_schedule.bin"
        }, "a0_lut5_schedule.bin");

        const std::string p_fib_inc = resolve_existing_file({
            runtime_dir + "/kernels/metal/fib200_a10.metal.inc"
        }, "fib200_a10.metal.inc");
        const std::string p_pass_d = resolve_existing_file({
            runtime_dir + "/kernels/metal/pass_d.metal"
        }, "pass_d.metal");
        const std::string p_pass_gh = resolve_existing_file({
            runtime_dir + "/kernels/metal/pass_gh.metal"
        }, "pass_gh.metal");
        const std::string p_rv32_m = resolve_existing_file({
            runtime_dir + "/kernels/metal/rv32_particle_metal.metal"
        }, "rv32_particle_metal.metal");
        const std::string p_rv32_a0 = resolve_existing_file({
            runtime_dir + "/kernels/metal/rv32_particle_metal_a0.metal",
            lane_dir + "/kernels/metal/rv32_particle_metal_a0.metal"
        }, "rv32_particle_metal_a0.metal");
        const std::string p_bridge = resolve_existing_file({
            runtime_dir + "/kernels/metal/stacked_rv32_bridge.metal",
            stacked_dir + "/kernels/metal/stacked_rv32_bridge.metal"
        }, "stacked_rv32_bridge.metal");
        const std::string p_disc = resolve_existing_file({
            runtime_dir + "/kernels/metal/disc_layer_codec.metal"
        }, "disc_layer_codec.metal");
        const std::string p_swirl = resolve_existing_file({
            runtime_dir + "/kernels/metal/m1_swirl.metal"
        }, "m1_swirl.metal");
        const std::string p_res = resolve_existing_file({
            runtime_dir + "/kernels/metal/stacked_capacity_resident.metal",
            stacked_dir + "/kernels/metal/stacked_capacity_resident.metal"
        }, "stacked_capacity_resident.metal");

        NSDictionary* manifest = read_json_dict(irDir + "/manifest.json");
        NSDictionary* tMan = read_json_dict(geomDir + "/tables_manifest.json");
        NSDictionary* counts = manifest[@"counts"];
        NSDictionary* mem = manifest[@"memory"];
        NSDictionary* arch = manifest[@"arch_state"];
        NSDictionary* ext = manifest[@"external_wires"];
        NSDictionary* bus = manifest[@"bus_io"];

        baseCfg = Rv32GpuConfigHost{};
        baseCfg.total_signals = [counts[@"total_signals"] unsignedIntValue];
        baseCfg.total_latches = [counts[@"total_latches"] unsignedIntValue];
        baseCfg.latch_words = (baseCfg.total_latches + 31u) / 32u;
        baseCfg.ram_addr_bits = [mem[@"ram_addr_bits"] unsignedIntValue];
        baseCfg.ram_words = [mem[@"ram_words"] unsignedIntValue];
        baseCfg.ram_bytes = [mem[@"ram_bytes"] unsignedIntValue];
        baseCfg.num_guest_pages = baseCfg.ram_words / RV32_PAGE_WORDS_U;
        baseCfg.pool_capacity_pages = 128u;

        baseCfg.ext_const0      = [ext[@"const0"] unsignedIntValue];
        baseCfg.ext_const1      = [ext[@"const1"] unsignedIntValue];
        baseCfg.ext_phi1        = [ext[@"phi1"] unsignedIntValue];
        baseCfg.ext_phi2        = [ext[@"phi2"] unsignedIntValue];
        baseCfg.ext_instr_base  = [ext[@"instr_base"] unsignedIntValue];
        baseCfg.ext_mem_in_base = [ext[@"mem_in_base"] unsignedIntValue];
        baseCfg.ext_meip        = [ext[@"meip"] unsignedIntValue];

        baseCfg.bus_need_fetch       = [bus[@"need_fetch"] unsignedIntValue];
        baseCfg.bus_mem_read_ram     = [bus[@"mem_read_ram"] unsignedIntValue];
        baseCfg.bus_mem_read_uart    = [bus[@"mem_read_uart"] unsignedIntValue];
        baseCfg.bus_mem_write_ram    = [bus[@"mem_write_ram"] unsignedIntValue];
        baseCfg.bus_mem_write_uart   = [bus[@"mem_write_uart"] unsignedIntValue];
        baseCfg.bus_mem_write_syscon = [bus[@"mem_write_syscon"] unsignedIntValue];
        baseCfg.bus_mem_size0        = [bus[@"mem_size"][0] unsignedIntValue];
        baseCfg.bus_mem_size1        = [bus[@"mem_size"][1] unsignedIntValue];
        baseCfg.bus_m_active         = [bus[@"m_active"] unsignedIntValue];
        for (int i = 0; i < 32; i++) {
            baseCfg.bus_mem_addr[i]  = [bus[@"mem_addr"][i] unsignedIntValue];
            baseCfg.bus_mem_wdata[i] = [bus[@"mem_wdata"][i] unsignedIntValue];
        }

        baseCfg.pc_latch_offset      = [arch[@"pc"][@"latch_offset"] unsignedIntValue];
        baseCfg.regs_latch_offset    = [arch[@"regs"][@"latch_offset"] unsignedIntValue];
        baseCfg.priv_latch_offset    = [arch[@"priv"][@"latch_offset"] unsignedIntValue];
        baseCfg.wfi_latch_offset     = [arch[@"wfi"][@"latch_offset"] unsignedIntValue];
        baseCfg.mstatus_mie_off      = [arch[@"mstatus"][@"mie"][@"latch_offset"] unsignedIntValue];
        baseCfg.mstatus_mpie_off     = [arch[@"mstatus"][@"mpie"][@"latch_offset"] unsignedIntValue];
        baseCfg.mstatus_mpp_off      = [arch[@"mstatus"][@"mpp"][@"latch_offset"] unsignedIntValue];
        baseCfg.mie_msie_off         = [arch[@"mie"][@"msie"][@"latch_offset"] unsignedIntValue];
        baseCfg.mie_mtie_off         = [arch[@"mie"][@"mtie"][@"latch_offset"] unsignedIntValue];
        baseCfg.mie_meie_off         = [arch[@"mie"][@"meie"][@"latch_offset"] unsignedIntValue];
        baseCfg.mtvec_base_off       = [arch[@"mtvec"][@"base"][@"latch_offset"] unsignedIntValue];
        baseCfg.mtvec_base_width     = [arch[@"mtvec"][@"base"][@"width"] unsignedIntValue];
        baseCfg.mtvec_mode_off       = [arch[@"mtvec"][@"mode"][@"latch_offset"] unsignedIntValue];
        baseCfg.mcounteren_off       = [arch[@"mcounteren"][@"latch_offset"] unsignedIntValue];
        baseCfg.mcounteren_width     = [arch[@"mcounteren"][@"width"] unsignedIntValue];
        baseCfg.mcountinhibit_cy_off = [arch[@"mcountinhibit"][@"cy"][@"latch_offset"] unsignedIntValue];
        baseCfg.mcountinhibit_ir_off = [arch[@"mcountinhibit"][@"ir"][@"latch_offset"] unsignedIntValue];
        baseCfg.mscratch_off         = [arch[@"mscratch"][@"latch_offset"] unsignedIntValue];
        baseCfg.mepc_off             = [arch[@"mepc"][@"latch_offset"] unsignedIntValue];
        baseCfg.mepc_width           = [arch[@"mepc"][@"width"] unsignedIntValue];
        baseCfg.mcause_off           = [arch[@"mcause"][@"latch_offset"] unsignedIntValue];
        baseCfg.mtval_off            = [arch[@"mtval"][@"latch_offset"] unsignedIntValue];
        baseCfg.mcycle_off           = [arch[@"mcycle"][@"latch_offset"] unsignedIntValue];
        baseCfg.minstret_off         = [arch[@"minstret"][@"latch_offset"] unsignedIntValue];
        baseCfg.mtime_off            = [arch[@"mtime"][@"latch_offset"] unsignedIntValue];
        baseCfg.mtimecmp_off         = [arch[@"mtimecmp"][@"latch_offset"] unsignedIntValue];
        baseCfg.msip_off             = [arch[@"msip"][@"latch_offset"] unsignedIntValue];
        baseCfg.lr_valid_off         = [arch[@"lr_valid"][@"latch_offset"] unsignedIntValue];
        baseCfg.lr_addr_off          = [arch[@"lr_addr"][@"latch_offset"] unsignedIntValue];
        baseCfg.lr_addr_width        = [arch[@"lr_addr"][@"width"] unsignedIntValue];
        baseCfg.core_structural_evals_per_cycle = [counts[@"core_structural_evals_per_cycle"] unsignedIntValue];
        baseCfg.core_relax_evals_per_cycle = [counts[@"core_relax_evals_per_cycle"] unsignedIntValue];
        baseCfg.evals_per_word_read = [mem[@"evals_per_word_read"] unsignedIntValue];

        auto lRaw = read_bin_file(irDir + "/latches.bin");
        size_t nLatches = lRaw.size() / 20u;
        const uint16_t* lu16 = reinterpret_cast<const uint16_t*>(lRaw.data());
        std::vector<LatchEntryHost> latches(nLatches);
        for (size_t i = 0; i < nLatches; ++i) {
            latches[i] = {lu16[i * 10 + 0], lu16[i * 10 + 1], lu16[i * 10 + 2], lu16[i * 10 + 3],
                          lu16[i * 10 + 4], lu16[i * 10 + 5], lu16[i * 10 + 6], lu16[i * 10 + 7],
                          lu16[i * 10 + 8], lu16[i * 10 + 9], 0u, 0u};
        }

        NSDictionary* ph = tMan[@"pass_h"];
        hp = PassHParamsHost{};
        for (int i = 0; i < 5; ++i) hp.poly_om[i] = [ph[@"poly_om"][i] floatValue];
        for (int i = 0; i < 2; ++i) hp.r_params[i] = [ph[@"r_params"][i] floatValue];
        for (int i = 0; i < 10; ++i) hp.scales[i] = [ph[@"scales"][i] floatValue];
        for (int i = 0; i < 12; ++i) {
            hp.v_xring[i] = [ph[@"v_xring"][i] floatValue];
            hp.v_yring[i] = [ph[@"v_yring"][i] floatValue];
        }
        hp.N = 1u; hp.n_cycles = 1u; hp.Bp = 18u; hp.Bl = 20u; hp.Ks = 32768u; hp.use_vessel = 1u;

        auto hTabTh = read_bin_file(geomDir + "/pass_h_tab_th.bin");
        auto hTabPsi = read_bin_file(geomDir + "/pass_h_tab_psi.bin");
        LoadedA0Schedule a0 = load_a0_schedule_binary(a0Path);
        load_ms = wall_ms() - t_load0;

        const double t_cmp0 = wall_ms();
        const std::string fib_inc = read_text_file(p_fib_inc);
        std::string lib1_src = inline_metal_include(read_text_file(p_pass_d), "fib200_a10.metal.inc", fib_inc);
        lib1_src += "\n" + strip_metal_header_lines(read_text_file(p_pass_gh));
        lib1_src += "\n" + strip_metal_header_lines(read_text_file(p_rv32_m));
        lib1_src += "\n" + strip_metal_header_lines(read_text_file(p_rv32_a0));
        lib1_src += "\n" + strip_metal_header_lines(read_text_file(p_bridge));

        std::string lib2_src = read_text_file(p_disc);
        lib2_src += "\n" + fib_inc;
        lib2_src += "\n" + strip_metal_header_lines(read_text_file(p_swirl));
        lib2_src += "\n" + strip_metal_header_lines(read_text_file(p_res));

        id<MTLLibrary> lib1 = compile_metal_safe(dev, lib1_src, "lib1_rv32_a0_bridge");
        id<MTLLibrary> lib2 = compile_metal_safe(dev, lib2_src, "lib2_stacked_resident");

        pso_pool_clear   = make_pso(dev, lib1, "rv32_gpu_clear_pool_steps_h");
        pso_rv32_reset   = make_pso(dev, lib1, "rv32_gpu_reset_cold_h");
        pso_rv32_load    = make_pso(dev, lib1, "rv32_gpu_bulk_encode_words_h");
        pso_rv32_a0_step = make_pso(dev, lib1, "rv32_gpu_step_fused_a0_lut5_h");
        pso_rv32_bridge  = make_pso(dev, lib1, "stacked_bridge_rv32_params_h");

        pso_m1_write     = make_pso(dev, lib2, "writePosition");
        pso_m1_read      = make_pso(dev, lib2, "readAndAdvance");
        pso_st1_fib      = make_pso(dev, lib2, "stacked_stage1_fib200_lut3");
        pso_st234_lit    = make_pso(dev, lib2, "stacked_stage234_aquarius_resident");
        pso_fused_hi     = make_pso(dev, lib2, "stacked_aquarius_fused_highline");
        if (compile_comparators) {
            pso_nat_alg = make_pso(dev, lib2, "stacked_native_algebraic_kernel");
            pso_nat_bs  = make_pso(dev, lib2, "stacked_native_bitsliced_kernel");
        }
        compile_ms = wall_ms() - t_cmp0;

        queue = [dev newCommandQueue];
        if (!queue) throw std::runtime_error("Failed to create MTLCommandQueue");

        const double t_alloc0 = wall_ms();
        a0_cfg = A0Rv32GpuConfig{};
        a0_cfg.total_compact_wires = a0.total_compact_wires;
        a0_cfg.total_latches = a0.total_latches;
        a0_cfg.latch_words = baseCfg.latch_words;
        a0_cfg.warp_max_width = a0.warp_max_width;
        a0_cfg.n_luts_fetch = static_cast<uint32_t>(a0.lut5_fetch.size());
        a0_cfg.n_luts_pre   = static_cast<uint32_t>(a0.lut5_pre.size());
        a0_cfg.n_luts_post  = static_cast<uint32_t>(a0.lut5_post.size());
        a0_cfg.n_levels_fetch = static_cast<uint32_t>(a0.levels_fetch.size());
        a0_cfg.n_levels_pre   = static_cast<uint32_t>(a0.levels_pre.size());
        a0_cfg.n_levels_post  = static_cast<uint32_t>(a0.levels_post.size());
        a0_cfg.n_epochs_fetch = static_cast<uint32_t>(a0.epochs_fetch.size());
        a0_cfg.n_epochs_pre   = static_cast<uint32_t>(a0.epochs_pre.size());
        a0_cfg.n_epochs_post  = static_cast<uint32_t>(a0.epochs_post.size());
        a0_cfg.ram_addr_bits  = baseCfg.ram_addr_bits;
        a0_cfg.ram_words      = baseCfg.ram_words;
        a0_cfg.ram_bytes      = baseCfg.ram_bytes;
        a0_cfg.num_guest_pages = baseCfg.num_guest_pages;
        a0_cfg.pool_capacity_pages = 128u;
        a0_cfg.ref_need_fetch = a0.ref_need_fetch;
        a0_cfg.ref_mem_read_ram = a0.ref_mem_read_ram;
        a0_cfg.ref_mem_read_uart = a0.ref_mem_read_uart;
        a0_cfg.ref_mem_write_ram = a0.ref_mem_write_ram;
        a0_cfg.ref_mem_write_uart = a0.ref_mem_write_uart;
        a0_cfg.ref_mem_write_syscon = a0.ref_mem_write_syscon;
        a0_cfg.ref_mem_size0 = a0.ref_mem_size0;
        a0_cfg.ref_mem_size1 = a0.ref_mem_size1;
        a0_cfg.ref_m_active = a0.ref_m_active;
        a0_cfg.ref_m_done = a0.ref_m_done;
        a0_cfg.ref_wfi_sleep = a0.ref_wfi_sleep;
        for (int k = 0; k < 32; ++k) {
            a0_cfg.ref_mem_addr[k] = a0.ref_mem_addr[k];
            a0_cfg.ref_mem_wdata[k] = a0.ref_mem_wdata[k];
        }
        a0_cfg.pc_latch_offset = baseCfg.pc_latch_offset;
        a0_cfg.regs_latch_offset = baseCfg.regs_latch_offset;
        a0_cfg.core_structural_evals_per_cycle = baseCfg.core_structural_evals_per_cycle;
        a0_cfg.core_relax_evals_per_cycle = baseCfg.core_relax_evals_per_cycle;
        a0_cfg.evals_per_word_read = baseCfg.evals_per_word_read;

        auto make_shared_copy = [&](const void* ptr, size_t bytes) -> id<MTLBuffer> {
            return [dev newBufferWithBytes:ptr length:std::max<size_t>(4u, bytes) options:MTLResourceStorageModeShared];
        };

        buf_cfg      = make_shared_copy(&baseCfg, sizeof(baseCfg));
        buf_a0_cfg   = make_shared_copy(&a0_cfg, sizeof(a0_cfg));
        buf_hp       = make_shared_copy(&hp, sizeof(hp));
        buf_tab_th   = make_shared_copy(hTabTh.data(), hTabTh.size());
        buf_tab_psi  = make_shared_copy(hTabPsi.data(), hTabPsi.size());
        buf_latches  = make_shared_copy(latches.data(), latches.size() * sizeof(LatchEntryHost));
        buf_l5_f     = make_shared_copy(a0.lut5_fetch.data(), a0.lut5_fetch.size() * sizeof(A0Lut5Entry));
        buf_l5_p     = make_shared_copy(a0.lut5_pre.data(), a0.lut5_pre.size() * sizeof(A0Lut5Entry));
        buf_l5_o     = make_shared_copy(a0.lut5_post.data(), a0.lut5_post.size() * sizeof(A0Lut5Entry));
        buf_lv_f     = make_shared_copy(a0.levels_fetch.data(), a0.levels_fetch.size() * sizeof(A0LevelSlice));
        buf_lv_p     = make_shared_copy(a0.levels_pre.data(), a0.levels_pre.size() * sizeof(A0LevelSlice));
        buf_lv_o     = make_shared_copy(a0.levels_post.data(), a0.levels_post.size() * sizeof(A0LevelSlice));
        buf_ep_f     = make_shared_copy(a0.epochs_fetch.data(), a0.epochs_fetch.size() * sizeof(A0EpochSlice));
        buf_ep_p     = make_shared_copy(a0.epochs_pre.data(), a0.epochs_pre.size() * sizeof(A0EpochSlice));
        buf_ep_o     = make_shared_copy(a0.epochs_post.data(), a0.epochs_post.size() * sizeof(A0EpochSlice));
        buf_d_in     = make_shared_copy(a0.latch_d_in_refs.data(), a0.latch_d_in_refs.size() * sizeof(uint16_t));

        buf_sig      = [dev newBufferWithLength:baseCfg.total_signals options:MTLResourceStorageModePrivate];
        buf_core     = [dev newBufferWithLength:baseCfg.latch_words * sizeof(ParticleWordHHost) options:MTLResourceStorageModePrivate];
        std::vector<uint32_t> init_pt(baseCfg.num_guest_pages, RV32_UNALLOC_PAGE_U);
        buf_pt       = make_shared_copy(init_pt.data(), init_pt.size() * sizeof(uint32_t));
        buf_dirty    = [dev newBufferWithLength:baseCfg.num_guest_pages options:MTLResourceStorageModeShared];
        std::memset([buf_dirty contents], 0, baseCfg.num_guest_pages);
        buf_ram_pool = [dev newBufferWithLength:128u * RV32_PAGE_WORDS_U * sizeof(ParticleWordHHost) options:MTLResourceStorageModePrivate];
        buf_uart_rx  = [dev newBufferWithLength:4096u options:MTLResourceStorageModeShared];
        buf_uart_tx  = [dev newBufferWithLength:4096u options:MTLResourceStorageModeShared];
        buf_rv_st    = [dev newBufferWithLength:sizeof(MetalRv32GpuState) options:MTLResourceStorageModeShared];
        buf_desc     = [dev newBufferWithLength:sizeof(StackedRuntimeDesc) options:MTLResourceStorageModeShared];
        buf_audit    = [dev newBufferWithLength:sizeof(StackedAuditCounters) options:MTLResourceStorageModeShared];
        buf_dp       = [dev newBufferWithLength:sizeof(DiscLayerParamsHost) options:MTLResourceStorageModeShared];
        buf_m1_pos   = [dev newBufferWithLength:16u options:MTLResourceStorageModePrivate];
        buf_m1_nextq = [dev newBufferWithLength:16u options:MTLResourceStorageModePrivate];
        buf_prog     = [dev newBufferWithLength:256u * sizeof(uint32_t) options:MTLResourceStorageModeShared];
        base_alloc_ms = wall_ms() - t_alloc0;
    }

    void ensure_swirl_materialized() {
        if (swirl_materialized) return;
        buf_m1_pos   = [dev newBufferWithLength:STACKED_M1_DOMAIN * 8u options:MTLResourceStorageModePrivate];
        buf_m1_nextq = [dev newBufferWithLength:STACKED_M1_DOMAIN * 4u options:MTLResourceStorageModePrivate];
        id<MTLCommandBuffer> cb = [queue commandBuffer];
        id<MTLComputeCommandEncoder> enc = [cb computeCommandEncoder];
        [enc setComputePipelineState:pso_m1_write];
        [enc setBuffer:buf_m1_pos offset:0 atIndex:0];
        [enc dispatchThreads:MTLSizeMake(STACKED_M1_DOMAIN, 1, 1) threadsPerThreadgroup:MTLSizeMake(256, 1, 1)];
        [enc setComputePipelineState:pso_m1_read];
        [enc setBuffer:buf_m1_pos offset:0 atIndex:0];
        [enc setBuffer:buf_m1_nextq offset:0 atIndex:1];
        [enc dispatchThreads:MTLSizeMake(STACKED_M1_DOMAIN, 1, 1) threadsPerThreadgroup:MTLSizeMake(256, 1, 1)];
        [enc endEncoding];
        [cb commit];
        [cb waitUntilCompleted];
        if (cb.status != MTLCommandBufferStatusCompleted) {
            throw std::runtime_error("Metal M1 swirl materialization command buffer failed");
        }
        swirl_materialized = true;
    }

    double run_rv32_stage0(const StackedRv32JobSpec& spec) {
        std::vector<uint32_t> rv32_prog = build_stacked_rv32_program(spec);
        if (rv32_prog.size() * sizeof(uint32_t) > buf_prog.length) {
            buf_prog = [dev newBufferWithLength:rv32_prog.size() * sizeof(uint32_t) options:MTLResourceStorageModeShared];
        }
        std::memcpy([buf_prog contents], rv32_prog.data(), rv32_prog.size() * sizeof(uint32_t));
        const uint32_t prog_words = static_cast<uint32_t>(rv32_prog.size());
        struct { uint32_t base_word_idx, num_words, base_step, pad; } lp{0u, prog_words, 1u, 0u};
        const uint32_t pool_words = 128u * RV32_PAGE_WORDS_U;
        const uint32_t param_word_base = STACKED_RV32_PARAM_RAM_OFF >> 2u;

        std::fill_n(static_cast<uint32_t*>([buf_pt contents]), baseCfg.num_guest_pages, RV32_UNALLOC_PAGE_U);
        static_cast<uint32_t*>([buf_pt contents])[0] = 0u;
        std::memset([buf_dirty contents], 0, baseCfg.num_guest_pages);
        std::memset([buf_uart_tx contents], 0, 16u);

        MetalRv32GpuState* st = static_cast<MetalRv32GpuState*>([buf_rv_st contents]);
        std::memset(st, 0, sizeof(MetalRv32GpuState));
        st->max_instructions = prog_words + 8u;
        st->max_cycles = prog_words * 40u + 128u;
        st->stop_on_syscon = 1u;
        st->reset_entry_pc = RV32_RAM_BASE_U;
        st->step_counter = prog_words + 1u;
        st->allocated_pages = 1u;

        id<MTLCommandBuffer> cb = [queue commandBuffer];
        id<MTLComputeCommandEncoder> enc = [cb computeCommandEncoder];

        [enc setComputePipelineState:pso_pool_clear];
        [enc setBytes:&pool_words length:sizeof(pool_words) atIndex:0];
        [enc setBuffer:buf_ram_pool offset:0 atIndex:1];
        [enc dispatchThreads:MTLSizeMake(pool_words, 1, 1) threadsPerThreadgroup:MTLSizeMake(256, 1, 1)];

        [enc setComputePipelineState:pso_rv32_reset];
        [enc setBuffer:buf_cfg offset:0 atIndex:0];
        [enc setBuffer:buf_hp offset:0 atIndex:1];
        [enc setBuffer:buf_tab_th offset:0 atIndex:2];
        [enc setBuffer:buf_tab_psi offset:0 atIndex:3];
        [enc setBuffer:buf_latches offset:0 atIndex:4];
        [enc setBuffer:buf_sig offset:0 atIndex:5];
        [enc setBuffer:buf_core offset:0 atIndex:6];
        [enc setBuffer:buf_rv_st offset:0 atIndex:7];
        [enc dispatchThreadgroups:MTLSizeMake(1, 1, 1) threadsPerThreadgroup:MTLSizeMake(256, 1, 1)];

        [enc setComputePipelineState:pso_rv32_load];
        [enc setBuffer:buf_cfg offset:0 atIndex:0];
        [enc setBuffer:buf_hp offset:0 atIndex:1];
        [enc setBytes:&lp length:sizeof(lp) atIndex:2];
        [enc setBuffer:buf_tab_th offset:0 atIndex:3];
        [enc setBuffer:buf_prog offset:0 atIndex:4];
        [enc setBuffer:buf_pt offset:0 atIndex:5];
        [enc setBuffer:buf_ram_pool offset:0 atIndex:6];
        [enc dispatchThreads:MTLSizeMake(prog_words, 1, 1) threadsPerThreadgroup:MTLSizeMake(256, 1, 1)];

        [enc setComputePipelineState:pso_rv32_a0_step];
        [enc setBuffer:buf_a0_cfg offset:0 atIndex:0];
        [enc setBuffer:buf_cfg offset:0 atIndex:1];
        [enc setBuffer:buf_hp offset:0 atIndex:2];
        [enc setBuffer:buf_tab_th offset:0 atIndex:3];
        [enc setBuffer:buf_tab_psi offset:0 atIndex:4];
        [enc setBuffer:buf_l5_f offset:0 atIndex:5];
        [enc setBuffer:buf_lv_f offset:0 atIndex:6];
        [enc setBuffer:buf_ep_f offset:0 atIndex:7];
        [enc setBuffer:buf_l5_p offset:0 atIndex:8];
        [enc setBuffer:buf_lv_p offset:0 atIndex:9];
        [enc setBuffer:buf_ep_p offset:0 atIndex:10];
        [enc setBuffer:buf_l5_o offset:0 atIndex:11];
        [enc setBuffer:buf_lv_o offset:0 atIndex:12];
        [enc setBuffer:buf_ep_o offset:0 atIndex:13];
        [enc setBuffer:buf_d_in offset:0 atIndex:14];
        [enc setBuffer:buf_core offset:0 atIndex:15];
        [enc setBuffer:buf_pt offset:0 atIndex:16];
        [enc setBuffer:buf_dirty offset:0 atIndex:17];
        [enc setBuffer:buf_ram_pool offset:0 atIndex:18];
        [enc setBuffer:buf_uart_rx offset:0 atIndex:19];
        [enc setBuffer:buf_uart_tx offset:0 atIndex:20];
        [enc setBuffer:buf_rv_st offset:0 atIndex:21];
        [enc dispatchThreadgroups:MTLSizeMake(1, 1, 1) threadsPerThreadgroup:MTLSizeMake(256, 1, 1)];

        [enc setComputePipelineState:pso_rv32_bridge];
        [enc setBuffer:buf_hp offset:0 atIndex:0];
        [enc setBuffer:buf_tab_psi offset:0 atIndex:1];
        [enc setBuffer:buf_pt offset:0 atIndex:2];
        [enc setBuffer:buf_ram_pool offset:0 atIndex:3];
        [enc setBuffer:buf_desc offset:0 atIndex:4];
        [enc setBytes:&param_word_base length:sizeof(uint32_t) atIndex:5];
        [enc dispatchThreads:MTLSizeMake(1, 1, 1) threadsPerThreadgroup:MTLSizeMake(1, 1, 1)];

        [enc endEncoding];
        [cb commit];
        [cb waitUntilCompleted];
        if (cb.status != MTLCommandBufferStatusCompleted) {
            throw std::runtime_error(cb.error ? cb.error.localizedDescription.UTF8String : "Metal RV32 Stage-0 CB failed");
        }
        return (cb.GPUEndTime - cb.GPUStartTime) * 1000.0;
    }

    std::string execute_service_request(const ServiceExecRequest& req, bool include_compile_ms, bool& ok_out) {
        ok_out = false;
        const double t_wall0 = wall_ms();
        auto make_err = [&](const char* code, const std::string& msg) -> std::string {
            std::ostringstream os;
            os << "{\"ok\":false,\"op\":\"exec\"";
            if (!req.request_id.empty()) os << ",\"requestId\":\"" << json_escape(req.request_id) << "\"";
            os << ",\"serviceProtocol\":\"" << SERVICE_PROTOCOL_V2 << "\",\"abiVersion\":2"
               << ",\"errorCode\":\"" << code << "\",\"message\":\"" << json_escape(msg) << "\"}";
            return os.str();
        };

        if (req.n_elements < 32u || (req.n_elements & 31u) != 0u || req.n_elements > 16777216u) {
            return make_err("INVALID_BATCH_SIZE", "Fail-closed: nElements must be a multiple of 32 in [32, 16777216]");
        }
        if (req.execution_mode != "fused-common-spine" && req.execution_mode != "literal-reversible-network") {
            return make_err("INVALID_EXECUTION_MODE", "Fail-closed: executionMode must be fused-common-spine or literal-reversible-network");
        }
        const bool is_literal = (req.execution_mode == "literal-reversible-network");
        if (req.odd_stride < 1u || (req.odd_stride & 1u) == 0u) {
            return make_err("INELIGIBLE_COMMUTATION", "Fail-closed: oddStride must be odd (invertible over Z/2^20)");
        }
        if (req.crt_L > 1048576u || req.crt_Kr > 262144u || req.crt_Kphi > 1048576u ||
            !stacked_crt_moduli_coprime(req.crt_L, req.crt_Kr, req.crt_Kphi)) {
            return make_err("INELIGIBLE_COMMUTATION", "Fail-closed: CRT moduli (L, Kr, Kphi) out of range or non-coprime");
        }

        const size_t expected_in_bytes = static_cast<size_t>(req.n_elements) * 32u;
        const size_t expected_pb_bytes = static_cast<size_t>(req.n_elements) * 4u;
        const size_t expected_out_bytes = static_cast<size_t>(req.n_elements) * sizeof(StackedElementOutput);

        std::vector<uint8_t> in_bytes;
        try {
            if (!req.input_bin_path.empty()) {
                in_bytes = read_bin_file(req.input_bin_path);
            } else if (!req.input_base64.empty()) {
                NSData* decoded = [[NSData alloc] initWithBase64EncodedString:[NSString stringWithUTF8String:req.input_base64.c_str()] options:0];
                if (!decoded) return make_err("INVALID_INPUT", "Invalid base64 in inputBase64");
                const uint8_t* p = static_cast<const uint8_t*>([decoded bytes]);
                in_bytes.assign(p, p + [decoded length]);
            } else {
                return make_err("INVALID_INPUT", "Production service requires caller-provided inputBinPath or inputBase64");
            }
        } catch (const std::exception& e) {
            return make_err("INVALID_INPUT", e.what());
        }
        if (in_bytes.size() != expected_in_bytes) {
            return make_err("INVALID_INPUT", "Caller input byte length mismatch (expected 32 B/element)");
        }
        // The seal: the frame's root is the digest of the caller's input words, so a frame answers this request only.
        const bool sealed = !req.egress_key_hex.empty();
#if STACKED_HAS_EGRESS
        hwm_u64 ek0 = 0, ek1 = 0, root_lo = 0, root_hi = 0;
        if (sealed) {
            if (!parse_key_hex(req.egress_key_hex, ek0, ek1)) return make_err("INVALID_EGRESS", "egressKey must be 32 lowercase hex digits");
            hwm_sip(ek0, ek1, in_bytes.data(), (hwm_u32)in_bytes.size(), &root_lo, &root_hi);
        }
#else
        if (sealed) return make_err("EGRESS_UNSUPPORTED", "this host was built without stacked_highwayman.h and cannot seal its output");
#endif

        std::vector<uint8_t> pb_bytes;
        if (!req.phase_base_bin_path.empty()) {
            try {
                pb_bytes = read_bin_file(req.phase_base_bin_path);
            } catch (const std::exception& e) {
                return make_err("INVALID_INPUT", e.what());
            }
            if (pb_bytes.size() != expected_pb_bytes) {
                return make_err("INVALID_INPUT", "Caller phaseBaseBinPath byte length mismatch (expected 4 B/element)");
            }
        }

        const double t_alloc0 = wall_ms();
        if (req.n_elements > cap_n) {
            buf_payload = [dev newBufferWithLength:expected_in_bytes options:MTLResourceStorageModeShared];
            buf_pbu     = [dev newBufferWithLength:expected_pb_bytes options:MTLResourceStorageModeShared];
            buf_out_aq  = [dev newBufferWithLength:expected_out_bytes options:MTLResourceStorageModeShared];
            if (!buf_payload || !buf_pbu || !buf_out_aq) {
                return make_err("ALLOC_FAILED", "Metal buffer allocation failed for requested nElements");
            }
            cap_n = req.n_elements;
        }
        if (is_literal && req.n_elements > cap_fib_n) {
            buf_fib_ab = [dev newBufferWithLength:static_cast<size_t>(req.n_elements) * 4u options:MTLResourceStorageModePrivate];
            cap_fib_n = req.n_elements;
        } else if (!buf_fib_ab) {
            buf_fib_ab = [dev newBufferWithLength:16u options:MTLResourceStorageModePrivate];
        }

        if (req.retain_geometry && req.n_elements > cap_geom_n) {
            buf_c_xyz  = [dev newBufferWithLength:static_cast<size_t>(req.n_elements) * 16u options:MTLResourceStorageModeShared];
            buf_c_ring = [dev newBufferWithLength:static_cast<size_t>(req.n_elements) * 8u options:MTLResourceStorageModeShared];
            cap_geom_n = req.n_elements;
        } else if (!buf_c_xyz || !buf_c_ring) {
            buf_c_xyz  = [dev newBufferWithLength:16u options:MTLResourceStorageModeShared];
            buf_c_ring = [dev newBufferWithLength:16u options:MTLResourceStorageModeShared];
        }

        if (req.materialize_swirl && is_literal) {
            ensure_swirl_materialized();
        }
        const double alloc_ms = wall_ms() - t_alloc0;

        const double t_h2d0 = wall_ms();
        std::memcpy([buf_payload contents], in_bytes.data(), expected_in_bytes);
        if (!pb_bytes.empty()) {
            std::memcpy([buf_pbu contents], pb_bytes.data(), expected_pb_bytes);
        } else if (is_literal || req.retain_geometry) {
            uint32_t* pbu_ptr = static_cast<uint32_t*>([buf_pbu contents]);
            for (uint32_t i = 0; i < req.n_elements; ++i) {
                pbu_ptr[i] = i * 2654435761u + 28633115u;
            }
        }
        const double h2d_ms = wall_ms() - t_h2d0;

        const uint32_t W = req.n_elements / 32u;
        const uint32_t flags =
            (req.retain_geometry ? STACKED_FLAG_RETAIN_GEOMETRY : 0u) |
            ((req.materialize_swirl && is_literal) ? STACKED_FLAG_MATERIALIZE_SWIRL : 0u) |
            (req.use_vessel ? STACKED_FLAG_USE_VESSEL : 0u) |
            ((req.audit_a10 && is_literal) ? STACKED_FLAG_AUDIT_A10_464 : 0u);

        DiscLayerParamsHost* dp = static_cast<DiscLayerParamsHost*>([buf_dp contents]);
        std::memset(dp, 0, sizeof(DiscLayerParamsHost));
        dp->N = req.n_elements;
        dp->step_u = req.step_u;
        dp->use_vessel = req.use_vessel ? 1u : 0u;
        dp->L = req.crt_L;
        dp->Kr = req.crt_Kr;
        dp->Kphi = req.crt_Kphi;
        dp->cos_phi_ac = 0.8660254f;
        dp->eps_radial_mag = 0.015f;
        dp->alpha_z_curv = 0.12f;
        dp->eps_axial_shift = 0.002f;
        for (int v = 0; v < 12; ++v) {
            float ang = static_cast<float>(v) * (6.28318530717958647692f / 12.0f);
            dp->v_xring[v] = 8.40f * std::cos(ang);
            dp->v_yring[v] = 8.40f * std::sin(ang);
        }

        ServiceStage0CacheKey key{
            req.odd_stride, req.fib_ticks, req.raw_dz, req.raw_drho, req.raw_dphi,
            req.crt_steps, req.payload_seed, req.crt_L, req.crt_Kr, req.crt_Kphi, req.use_vessel
        };
        StackedRuntimeDesc* desc_ptr = static_cast<StackedRuntimeDesc*>([buf_desc contents]);
        bool include_rv32 = !has_cached_stage0 || req.force_rv32_stage0 || !(key == cached_key);
        double rv32_gpu_ms = 0.0;

        if (include_rv32) {
            std::memset(desc_ptr, 0, sizeof(StackedRuntimeDesc));
            desc_ptr->n_elements = req.n_elements;
            desc_ptr->word_groups_32 = W;
            desc_ptr->crt_L = req.crt_L;
            desc_ptr->crt_Kr = req.crt_Kr;
            desc_ptr->crt_Kphi = req.crt_Kphi;
            desc_ptr->step_u = req.step_u;
            desc_ptr->flags = flags;
            desc_ptr->cos_phi_ac = 0.8660254f;
            desc_ptr->eps_radial_mag = 0.015f;
            desc_ptr->alpha_z_curv = 0.12f;
            desc_ptr->eps_axial_shift = 0.002f;

            StackedRv32JobSpec spec{
                req.odd_stride, req.fib_ticks, req.raw_dz, req.raw_drho, req.raw_dphi,
                req.crt_steps, req.payload_seed, 0x51A7F00Du
            };
            rv32_gpu_ms = run_rv32_stage0(spec);
            const auto* rv_st = static_cast<const MetalRv32GpuState*>([buf_rv_st contents]);
            const uint64_t decoded_steps =
                (static_cast<uint64_t>(desc_ptr->crt_steps_hi) << 32u) | static_cast<uint64_t>(desc_ptr->crt_steps);
            const uint32_t expected_ticks = (req.fib_ticks == 0u) ? 1u : req.fib_ticks;
            if (desc_ptr->rv32_sentinel != 0x51A7F00Du) {
                return make_err("SENTINEL_MISMATCH", "On-GPU RV32 parameter bridge sentinel mismatch");
            }
            if (desc_ptr->eligibility_ok != 1u ||
                desc_ptr->odd_stride != req.odd_stride ||
                desc_ptr->fib_ticks != expected_ticks ||
                decoded_steps != req.crt_steps) {
                return make_err("INELIGIBLE_COMMUTATION", "On-GPU RV32 parameter bridge rejected commutation or parameter decode");
            }
            cached_key = key;
            cached_desc = *desc_ptr;
            cached_rv32_insns = static_cast<uint32_t>(rv_st->total_instructions);
            cached_rv32_cycles = static_cast<uint32_t>(rv_st->total_cycles);
            has_cached_stage0 = true;
        } else {
            *desc_ptr = cached_desc;
            desc_ptr->n_elements = req.n_elements;
            desc_ptr->word_groups_32 = W;
            desc_ptr->step_u = req.step_u;
            desc_ptr->flags = flags;
        }

        std::memset([buf_audit contents], 0, sizeof(StackedAuditCounters));
        id<MTLCommandBuffer> cb = [queue commandBuffer];
        id<MTLComputeCommandEncoder> enc = [cb computeCommandEncoder];
        if (is_literal) {
            [enc setComputePipelineState:pso_st1_fib];
            [enc setBuffer:buf_desc offset:0 atIndex:0];
            [enc setBuffer:buf_payload offset:0 atIndex:1];
            [enc setBuffer:buf_fib_ab offset:0 atIndex:2];
            [enc setBuffer:buf_audit offset:0 atIndex:3];
            [enc dispatchThreads:MTLSizeMake(W, 1, 1) threadsPerThreadgroup:MTLSizeMake(std::min<uint32_t>(tg_size, W), 1, 1)];

            [enc setComputePipelineState:pso_st234_lit];
            [enc setBuffer:buf_desc offset:0 atIndex:0];
            [enc setBuffer:buf_dp offset:0 atIndex:1];
            [enc setBuffer:buf_payload offset:0 atIndex:2];
            [enc setBuffer:buf_fib_ab offset:0 atIndex:3];
            [enc setBuffer:buf_pbu offset:0 atIndex:4];
            [enc setBuffer:buf_m1_nextq offset:0 atIndex:5];
            [enc setBuffer:buf_c_xyz offset:0 atIndex:6];
            [enc setBuffer:buf_c_ring offset:0 atIndex:7];
            [enc setBuffer:buf_out_aq offset:0 atIndex:8];
            [enc setBuffer:buf_audit offset:0 atIndex:9];
            [enc dispatchThreads:MTLSizeMake(req.n_elements, 1, 1) threadsPerThreadgroup:MTLSizeMake(std::min<uint32_t>(tg_size, req.n_elements), 1, 1)];
        } else {
            [enc setComputePipelineState:pso_fused_hi];
            [enc setBuffer:buf_desc offset:0 atIndex:0];
            [enc setBuffer:buf_dp offset:0 atIndex:1];
            [enc setBuffer:buf_payload offset:0 atIndex:2];
            [enc setBuffer:buf_fib_ab offset:0 atIndex:3];
            [enc setBuffer:buf_pbu offset:0 atIndex:4];
            [enc setBuffer:buf_m1_nextq offset:0 atIndex:5];
            [enc setBuffer:buf_c_xyz offset:0 atIndex:6];
            [enc setBuffer:buf_c_ring offset:0 atIndex:7];
            [enc setBuffer:buf_out_aq offset:0 atIndex:8];
            [enc setBuffer:buf_audit offset:0 atIndex:9];
            [enc dispatchThreads:MTLSizeMake(req.n_elements, 1, 1) threadsPerThreadgroup:MTLSizeMake(std::min<uint32_t>(tg_size, req.n_elements), 1, 1)];
        }
        [enc endEncoding];
        [cb commit];
        [cb waitUntilCompleted];
        if (cb.status != MTLCommandBufferStatusCompleted) {
            return make_err("GPU_EXECUTION_FAILED", cb.error ? cb.error.localizedDescription.UTF8String : "Metal command buffer failed");
        }
        const double stacked_gpu_ms = (cb.GPUEndTime - cb.GPUStartTime) * 1000.0;

        const auto* aud = static_cast<const StackedAuditCounters*>([buf_audit contents]);
        const uint32_t total_err =
            aud->disc_roundtrip_errors + aud->m1_inverse_errors +
            aud->crt_inverse_errors + aud->bennett_uncompute_errors + aud->a10_464_audit_errors;
        if (total_err != 0u) {
            return make_err("AUDIT_FAILURE", "On-GPU reversibility/roundtrip audit reported non-zero errors");
        }

        const double t_d2h0 = wall_ms();
        const auto* out_ptr = static_cast<const StackedElementOutput*>([buf_out_aq contents]);
        const uint64_t digest = stacked_digest_outputs(out_ptr, req.n_elements);
        uint64_t out_mac_lo = 0;
        (void)out_mac_lo;
        std::string out_b64;
        try {
            if (!req.output_bin_path.empty()) {
#if STACKED_HAS_EGRESS
                if (sealed) {
                    // q = the element count; the 20 B/element outputs are the payload
                    const std::vector<uint8_t> blk = hwm_sealed(out_ptr, expected_out_bytes, ek0, ek1, req.egress_epoch,
                                                                req.n_elements, root_lo, root_hi, req.egress_chain, &out_mac_lo);
                    write_bin_file(req.output_bin_path, blk.data(), blk.size());
                } else
#endif
                write_bin_file(req.output_bin_path, out_ptr, expected_out_bytes);
            }
            if (req.return_output_base64) {
                NSData* d = [NSData dataWithBytesNoCopy:const_cast<StackedElementOutput*>(out_ptr)
                                                 length:expected_out_bytes
                                           freeWhenDone:NO];
                out_b64 = [[d base64EncodedStringWithOptions:0] UTF8String];
            }
            if (req.retain_geometry && !req.geometry_bin_path.empty() && sealed) {
#if STACKED_HAS_EGRESS
                // the geometry is a second payload; its frame continues the chain from the output frame's MAC
                std::vector<uint8_t> geo(static_cast<size_t>(req.n_elements) * 24u);
                std::memcpy(geo.data(), [buf_c_xyz contents], static_cast<size_t>(req.n_elements) * 16u);
                std::memcpy(geo.data() + static_cast<size_t>(req.n_elements) * 16u, [buf_c_ring contents], static_cast<size_t>(req.n_elements) * 8u);
                const std::vector<uint8_t> blk = hwm_sealed(geo.data(), geo.size(), ek0, ek1, req.egress_epoch,
                                                            req.n_elements, root_lo, root_hi, out_mac_lo, nullptr);
                write_bin_file(req.geometry_bin_path, blk.data(), blk.size());
#endif
            } else if (req.retain_geometry && !req.geometry_bin_path.empty()) {
                std::ofstream gf(req.geometry_bin_path, std::ios::binary | std::ios::trunc);
                if (!gf) throw std::runtime_error("Cannot write geometryBinPath: " + req.geometry_bin_path);
                gf.write(reinterpret_cast<const char*>([buf_c_xyz contents]),
                         static_cast<std::streamsize>(req.n_elements) * 16);
                gf.write(reinterpret_cast<const char*>([buf_c_ring contents]),
                         static_cast<std::streamsize>(req.n_elements) * 8);
                gf.flush();
            }
        } catch (const std::exception& e) {
            return make_err("IO_ERROR", e.what());
        }
        const double d2h_ms = wall_ms() - t_d2h0;
        const double wall_total_ms = wall_ms() - t_wall0;

        const uint64_t res_gpu_bytes =
            expected_in_bytes +
            ((is_literal || req.retain_geometry) ? expected_pb_bytes : 0u) +
            (is_literal ? static_cast<uint64_t>(req.n_elements) * 4u : 0u) +
            expected_out_bytes +
            (req.retain_geometry ? static_cast<uint64_t>(req.n_elements) * 24u : 0u) +
            ((req.materialize_swirl && is_literal) ? (STACKED_M1_DOMAIN * 12ull) : 0ull) +
            (include_rv32 ? (buf_core.length + buf_ram_pool.length) : sizeof(StackedRuntimeDesc));

        char dig_hex[32];
        std::snprintf(dig_hex, sizeof(dig_hex), "%016llx", static_cast<unsigned long long>(digest));
        const uint64_t full_steps =
            (static_cast<uint64_t>(desc_ptr->crt_steps_hi) << 32u) | static_cast<uint64_t>(desc_ptr->crt_steps);

        std::ostringstream os;
        os.setf(std::ios::fixed);
        os.precision(4);
        os << "{\"ok\":true,\"op\":\"exec\"";
        if (!req.request_id.empty()) os << ",\"requestId\":\"" << json_escape(req.request_id) << "\"";
        os << ",\"serviceProtocol\":\"" << SERVICE_PROTOCOL_V2 << "\""
           << ",\"abiVersion\":2"
           << ",\"backend\":\"metal\""
           << ",\"gpuDevice\":\"" << json_escape(dev.name.UTF8String) << "\""
           << ",\"executionMode\":\"" << req.execution_mode << "\""
           << ",\"nElements\":" << req.n_elements
           << ",\"inputBytes\":" << expected_in_bytes
           << ",\"outputBytes\":" << expected_out_bytes
           << ",\"outputDigest64\":\"" << dig_hex << "\""
           << ",\"egressSealed\":" << (sealed ? "true" : "false");
        if (req.return_output_base64) {
            os << ",\"outputBase64\":\"" << out_b64 << "\"";
        }
        os << ",\"rv32InsnsExecuted\":" << (include_rv32 ? cached_rv32_insns : 0u)
           << ",\"rv32CyclesExecuted\":" << (include_rv32 ? cached_rv32_cycles : 0u)
           << ",\"includeRv32Stage0\":" << (include_rv32 ? "true" : "false")
           << ",\"uartOutput\":\"S\""
           << ",\"residentGpuBytes\":" << res_gpu_bytes
           << ",\"timingsMs\":{"
           << "\"compileMs\":" << (include_compile_ms ? compile_ms : 0.0)
           << ",\"allocMs\":" << alloc_ms
           << ",\"h2dMs\":" << h2d_ms
           << ",\"rv32Stage0GpuMs\":" << rv32_gpu_ms
           << ",\"stackedGpuMs\":" << stacked_gpu_ms
           << ",\"totalGpuMs\":" << (rv32_gpu_ms + stacked_gpu_ms)
           << ",\"d2hMs\":" << d2h_ms
           << ",\"wallMs\":" << wall_total_ms
           << "}"
           << ",\"descriptor\":{"
           << "\"nElements\":" << desc_ptr->n_elements
           << ",\"wordGroups32\":" << desc_ptr->word_groups_32
           << ",\"oddStride\":" << desc_ptr->odd_stride
           << ",\"fibTicks\":" << desc_ptr->fib_ticks
           << ",\"encMul\":" << desc_ptr->enc_mul
           << ",\"decMul\":" << desc_ptr->dec_mul
           << ",\"invEncMul\":" << desc_ptr->inv_enc_mul
           << ",\"invDecMul\":" << desc_ptr->inv_dec_mul
           << ",\"crtL\":" << desc_ptr->crt_L
           << ",\"crtKr\":" << desc_ptr->crt_Kr
           << ",\"crtKphi\":" << desc_ptr->crt_Kphi
           << ",\"crtSteps\":\"" << full_steps << "\""
           << ",\"crtStepsLo\":" << desc_ptr->crt_steps
           << ",\"crtStepsHi\":" << desc_ptr->crt_steps_hi
           << ",\"effDz\":" << desc_ptr->eff_dz
           << ",\"effDrho\":" << desc_ptr->eff_drho
           << ",\"effDphi\":" << desc_ptr->eff_dphi
           << ",\"effDsec\":" << desc_ptr->eff_dsec
           << ",\"payloadSeed\":" << desc_ptr->payload_seed
           << ",\"stepU\":" << desc_ptr->step_u
           << ",\"flags\":" << desc_ptr->flags
           << ",\"eligibilityOk\":" << desc_ptr->eligibility_ok
           << ",\"fibM00\":" << desc_ptr->fib_m00
           << ",\"fibM01\":" << desc_ptr->fib_m01
           << ",\"fibM10\":" << desc_ptr->fib_m10
           << ",\"fibM11\":" << desc_ptr->fib_m11
           << ",\"rawDz\":" << desc_ptr->raw_dz
           << ",\"rawDrho\":" << desc_ptr->raw_drho
           << ",\"rawDphi\":" << desc_ptr->raw_dphi
           << ",\"rv32Sentinel\":" << desc_ptr->rv32_sentinel
           << "}"
           << ",\"audit\":{"
           << "\"discRoundtripErrors\":" << aud->disc_roundtrip_errors
           << ",\"m1InverseErrors\":" << aud->m1_inverse_errors
           << ",\"crtInverseErrors\":" << aud->crt_inverse_errors
           << ",\"bennettUncomputeErrors\":" << aud->bennett_uncompute_errors
           << ",\"a10AuditErrors\":" << aud->a10_464_audit_errors
           << ",\"a10AuditsRun\":" << aud->a10_464_audits_run
           << ",\"discardedBits\":" << aud->discarded_bits
           << ",\"retainedAncillaBits\":" << aud->retained_ancilla_bits
           << "}}";
        ok_out = true;
        return os.str();
    }
};

static std::string ns_str(id obj, const std::string& def = "") {
    if (!obj || obj == [NSNull null]) return def;
    if ([obj isKindOfClass:[NSString class]]) return std::string([static_cast<NSString*>(obj) UTF8String]);
    if ([obj isKindOfClass:[NSNumber class]]) return std::string([[static_cast<NSNumber*>(obj) stringValue] UTF8String]);
    return def;
}

static uint32_t ns_u32(id obj, uint32_t def) {
    if (!obj || obj == [NSNull null]) return def;
    if ([obj isKindOfClass:[NSNumber class]]) return [static_cast<NSNumber*>(obj) unsignedIntValue];
    if ([obj isKindOfClass:[NSString class]]) {
        uint64_t v = 0;
        if (parse_u64_strict([static_cast<NSString*>(obj) UTF8String], v) && v <= 0xFFFFFFFFull) {
            return static_cast<uint32_t>(v);
        }
    }
    return def;
}

static bool ns_bool(id obj, bool def) {
    if (!obj || obj == [NSNull null]) return def;
    if ([obj isKindOfClass:[NSNumber class]]) return [static_cast<NSNumber*>(obj) boolValue];
    if ([obj isKindOfClass:[NSString class]]) {
        std::string s = [static_cast<NSString*>(obj) UTF8String];
        if (s == "true" || s == "1") return true;
        if (s == "false" || s == "0") return false;
    }
    return def;
}

int main(int argc, char** argv) {
    @autoreleasepool {
        setvbuf(stdout, nullptr, _IONBF, 0);

        bool probe_only = false;
        bool probe_service = false;
        bool serve_mode = false;
        std::string listen_path;   // --listen: the same service on a Unix socket, kept between commands
        int idle_seconds = 600;    // a listening host leaves after this long without a connection
        bool exec_once_mode = false;
        bool run_gpu = false;
        bool coordinated = false;

        bool retain_geom = false, mat_swirl = false, use_vessel = false;
        bool srv_use_vessel = true, srv_audit_a10 = false;
        bool literal = false;
        uint32_t tg_size = 256u;
        uint32_t n_start = 65536u, n_max = 1048576u, n_once = 65536u;
        uint32_t odd_stride = 1000001u, fib_ticks = 256u, step_u = 1u;
        uint32_t crt_L = 1048571u, crt_Kr = 262139u, crt_Kphi = 1048573u;
        uint32_t raw_dz = 17u, raw_drho = 29u, raw_dphi = 43u;
        uint64_t crt_steps = 1000000000000000ull;
        bool crt_steps_valid = true, moduli_valid = true, shifts_valid = true;
        uint32_t payload_seed = 0x20261130u, warm_iters = 5u;
        std::string exec_mode_str = "fused-common-spine";
        std::string input_bin_path, phase_base_bin_path, output_bin_path, geometry_bin_path;
        std::string egress_key_once;
        uint32_t egress_epoch_once = 1u;
        uint64_t egress_chain_once = 0u;
        std::string runtime_dir = "runtime";
        {
            auto dir_has_ir = [](const std::string& d) -> bool {
                struct stat st{};
                std::string m = d + "/fixtures/rv32-ir/manifest.json";
                return ::stat(m.c_str(), &st) == 0;
            };
            char exe_buf[4096];
            uint32_t exe_sz = sizeof(exe_buf);
            if (_NSGetExecutablePath(exe_buf, &exe_sz) == 0) {
                char real_buf[PATH_MAX];
                std::string ep = ::realpath(exe_buf, real_buf) ? std::string(real_buf) : std::string(exe_buf);
                size_t sl = ep.find_last_of('/');
                if (sl != std::string::npos) {
                    std::string exe_dir = ep.substr(0, sl);
                    if (dir_has_ir(exe_dir + "/..")) runtime_dir = exe_dir + "/..";
                    else if (dir_has_ir(exe_dir + "/../share/aquarius/current/runtime")) runtime_dir = exe_dir + "/../share/aquarius/current/runtime";
                    else if (dir_has_ir(exe_dir + "/../aquarius/current/runtime")) runtime_dir = exe_dir + "/../aquarius/current/runtime";
                }
            }
            if (!dir_has_ir(runtime_dir)) {
                if (const char* env_rt = std::getenv("AQUARIUS_RUNTIME_DIR")) {
                    if (dir_has_ir(env_rt)) runtime_dir = env_rt;
                } else if (dir_has_ir(".")) {
                    runtime_dir = ".";
                } else if (dir_has_ir("../..")) {
                    runtime_dir = "../..";
                } else if (const char* hm = std::getenv("HOME")) {
                    if (dir_has_ir(std::string(hm) + "/.local/share/aquarius/current/runtime")) {
                        runtime_dir = std::string(hm) + "/.local/share/aquarius/current/runtime";
                    } else if (dir_has_ir(std::string(hm) + "/.local/aquarius/current/runtime")) {
                        runtime_dir = std::string(hm) + "/.local/aquarius/current/runtime";
                    }
                }
            }
        }
        std::string lane_dir    = "../..";
        std::string stacked_dir = "..";

        for (int i = 1; i < argc; ++i) {
            std::string a = argv[i];
            if (a == "--probe") probe_only = true;
            else if (a == "--probe-service") probe_service = true;
            else if (a == "--serve") serve_mode = true;
            else if (a == "--listen" && i + 1 < argc) { listen_path = argv[++i]; serve_mode = true; }
            else if (a == "--idle-seconds" && i + 1 < argc) idle_seconds = std::atoi(argv[++i]);
            else if (a == "--exec-once") exec_once_mode = true;
            else if (a == "--run-gpu") run_gpu = true;
            else if (a == "--confirm-gpu-coordinated") coordinated = true;
            else if (a == "--literal") { literal = true; exec_mode_str = "literal-reversible-network"; }
            else if (a == "--mode" && i + 1 < argc) {
                exec_mode_str = argv[++i];
                literal = (exec_mode_str == "literal-reversible-network");
            }
            else if (a == "--retain-geometry") retain_geom = true;
            else if (a == "--materialize-swirl") mat_swirl = true;
            else if (a == "--use-vessel") { use_vessel = true; srv_use_vessel = true; }
            else if (a == "--no-vessel") { use_vessel = false; srv_use_vessel = false; }
            else if (a == "--audit-a10") srv_audit_a10 = true;
            else if (a == "--tg-size" && i + 1 < argc) tg_size = static_cast<uint32_t>(std::strtoul(argv[++i], nullptr, 0));
            else if (a == "--n" && i + 1 < argc) n_once = static_cast<uint32_t>(std::strtoul(argv[++i], nullptr, 0));
            else if (a == "--n-start" && i + 1 < argc) n_start = static_cast<uint32_t>(std::strtoul(argv[++i], nullptr, 0));
            else if (a == "--n-max" && i + 1 < argc) n_max = static_cast<uint32_t>(std::strtoul(argv[++i], nullptr, 0));
            else if (a == "--stride" && i + 1 < argc) odd_stride = static_cast<uint32_t>(std::strtoul(argv[++i], nullptr, 0));
            else if (a == "--ticks" && i + 1 < argc) fib_ticks = static_cast<uint32_t>(std::strtoul(argv[++i], nullptr, 0));
            else if (a == "--step-u" && i + 1 < argc) step_u = static_cast<uint32_t>(std::strtoul(argv[++i], nullptr, 0));
            else if (a == "--crt-steps" && i + 1 < argc) crt_steps_valid = parse_u64_strict(argv[++i], crt_steps);
            else if (a == "--crt-moduli" && i + 1 < argc) moduli_valid = parse_triple_u32(argv[++i], crt_L, crt_Kr, crt_Kphi);
            else if (a == "--raw-shifts" && i + 1 < argc) shifts_valid = parse_triple_u32(argv[++i], raw_dz, raw_drho, raw_dphi);
            else if (a == "--seed" && i + 1 < argc) payload_seed = static_cast<uint32_t>(std::strtoul(argv[++i], nullptr, 0));
            else if (a == "--warm-iters" && i + 1 < argc) warm_iters = static_cast<uint32_t>(std::strtoul(argv[++i], nullptr, 0));
            else if (a == "--input-bin" && i + 1 < argc) input_bin_path = argv[++i];
            else if (a == "--egress-key" && i + 1 < argc) egress_key_once = argv[++i];
            else if (a == "--egress-epoch" && i + 1 < argc) egress_epoch_once = static_cast<uint32_t>(std::strtoul(argv[++i], nullptr, 10));
            else if (a == "--egress-chain" && i + 1 < argc) egress_chain_once = std::strtoull(argv[++i], nullptr, 16);
            else if (a == "--phase-base-bin" && i + 1 < argc) phase_base_bin_path = argv[++i];
            else if (a == "--output-bin" && i + 1 < argc) output_bin_path = argv[++i];
            else if (a == "--geometry-bin" && i + 1 < argc) geometry_bin_path = argv[++i];
            else if (a == "--runtime-dir" && i + 1 < argc) runtime_dir = argv[++i];
            else if (a == "--lane-dir" && i + 1 < argc) lane_dir = argv[++i];
            else if (a == "--stacked-dir" && i + 1 < argc) stacked_dir = argv[++i];
            else if (a == "--sim-loop-3-5-7") { crt_L = 3u; crt_Kr = 5u; crt_Kphi = 7u; }
        }

        id<MTLDevice> dev = MTLCreateSystemDefaultDevice();

        // --------------------------------------------------------------------
        // Mode A: Production Capability Probe (`--probe-service`)
        // --------------------------------------------------------------------
        if (probe_service) {
            if (!dev) {
                std::printf("{\"ok\":false,\"serviceProtocol\":\"%s\",\"abiVersion\":2,\"backend\":\"metal\",\"reason\":\"MTLCreateSystemDefaultDevice returned nil\"}\n",
                            SERVICE_PROTOCOL_V2);
                return 2;
            }
            try {
                (void)resolve_existing_file({runtime_dir + "/fixtures/rv32-ir/manifest.json"}, "rv32-ir/manifest.json");
                (void)resolve_existing_file({
                    runtime_dir + "/fixtures/a0-schedule/a0_lut5_schedule.bin",
                    lane_dir + "/artifacts/a0_lut5_schedule.bin"
                }, "a0_lut5_schedule.bin");
                (void)resolve_existing_file({
                    runtime_dir + "/kernels/metal/stacked_capacity_resident.metal",
                    stacked_dir + "/kernels/metal/stacked_capacity_resident.metal"
                }, "stacked_capacity_resident.metal");
            } catch (const std::exception& e) {
                std::printf("{\"ok\":false,\"serviceProtocol\":\"%s\",\"abiVersion\":2,\"backend\":\"metal\",\"reason\":\"%s\"}\n",
                            SERVICE_PROTOCOL_V2, json_escape(e.what()).c_str());
                return 2;
            }
            std::printf(
                "{\"ok\":true,\"serviceProtocol\":\"%s\",\"abiVersion\":2,\"backend\":\"metal\","
                "\"gpuDevice\":\"%s\",\"inputBytesPerElement\":32,\"outputBytesPerElement\":20,"
                "\"descriptorBytes\":144,\"modes\":[\"serve\",\"exec-once\",\"listen\"],\"egress\":\"%s\","
                "\"executionModes\":[\"fused-common-spine\",\"literal-reversible-network\"]}\n",
                SERVICE_PROTOCOL_V2, json_escape(dev.name.UTF8String).c_str(), STACKED_HAS_EGRESS ? "hwm1" : "none");
            return 0;
        }

        // --------------------------------------------------------------------
        // Mode B: Persistent NDJSON Stdio Daemon (`--serve`)
        // --------------------------------------------------------------------
        if (serve_mode) {
            if (!dev) {
                std::fprintf(stderr, "MTLCreateSystemDefaultDevice returned nil\n");
                return 2;
            }
            try {
                MetalStackedEngineContext ctx;
                ctx.init(dev, runtime_dir, lane_dir, stacked_dir, /*compile_comparators=*/false, tg_size);
                std::printf(
                    "{\"status\":\"ready\",\"serviceProtocol\":\"%s\",\"abiVersion\":2,"
                    "\"backend\":\"metal\",\"gpuDevice\":\"%s\",\"compileMs\":%.3f}\n",
                    SERVICE_PROTOCOL_V2, json_escape(dev.name.UTF8String).c_str(), ctx.compile_ms);

                bool disposed = false;
                auto serve_loop = [&]() {
                std::string line;
                while (std::getline(std::cin, line)) {
                    @autoreleasepool {
                        if (line.empty()) continue;
                        NSData* d = [NSData dataWithBytes:line.data() length:line.size()];
                        NSError* jerr = nil;
                        id obj = [NSJSONSerialization JSONObjectWithData:d options:0 error:&jerr];
                        if (!obj || ![obj isKindOfClass:[NSDictionary class]]) {
                            std::printf("{\"ok\":false,\"errorCode\":\"INVALID_JSON\",\"message\":\"Malformed NDJSON request\"}\n");
                            continue;
                        }
                        NSDictionary* reqd = static_cast<NSDictionary*>(obj);
                        std::string op = ns_str(reqd[@"op"], "exec");
                        if (op == "ping") {
                            std::printf("{\"ok\":true,\"op\":\"ping\",\"serviceProtocol\":\"%s\",\"abiVersion\":2,\"gpuDevice\":\"%s\"}\n",
                                        SERVICE_PROTOCOL_V2, json_escape(dev.name.UTF8String).c_str());
                            continue;
                        }
                        if (op == "dispose") {
                            std::printf("{\"ok\":true,\"op\":\"dispose\"}\n");
                            disposed = true;
                            return;
                        }
                        if (op != "exec") {
                            std::printf("{\"ok\":false,\"errorCode\":\"UNKNOWN_OP\",\"message\":\"Unsupported op: %s\"}\n",
                                        json_escape(op).c_str());
                            continue;
                        }

                        ServiceExecRequest req;
                        req.request_id = ns_str(reqd[@"requestId"], "");
                        req.n_elements = ns_u32(reqd[@"nElements"], 0u);
                        req.execution_mode = ns_str(reqd[@"executionMode"], "fused-common-spine");
                        req.retain_geometry = ns_bool(reqd[@"retainGeometry"], false);
                        req.materialize_swirl = ns_bool(reqd[@"materializeSwirl"], false);
                        req.use_vessel = ns_bool(reqd[@"useVessel"], true);
                        req.audit_a10 = ns_bool(reqd[@"auditA10"], false);
                        req.force_rv32_stage0 = ns_bool(reqd[@"forceRv32Stage0"], false);
                        req.odd_stride = ns_u32(reqd[@"oddStride"], 1000001u);
                        req.fib_ticks = ns_u32(reqd[@"fibTicks"], 256u);
                        req.crt_L = ns_u32(reqd[@"crtL"], 1048571u);
                        req.crt_Kr = ns_u32(reqd[@"crtKr"], 262139u);
                        req.crt_Kphi = ns_u32(reqd[@"crtKphi"], 1048573u);
                        req.raw_dz = ns_u32(reqd[@"rawDz"], 17u);
                        req.raw_drho = ns_u32(reqd[@"rawDrho"], 29u);
                        req.raw_dphi = ns_u32(reqd[@"rawDphi"], 43u);
                        std::string steps_str = ns_str(reqd[@"crtSteps"], "1000000000000000");
                        if (!parse_u64_strict(steps_str, req.crt_steps)) {
                            std::printf("{\"ok\":false,\"op\":\"exec\",\"requestId\":\"%s\",\"errorCode\":\"INVALID_CRT_STEPS\",\"message\":\"Invalid uint64 crtSteps\"}\n",
                                        json_escape(req.request_id).c_str());
                            continue;
                        }
                        req.payload_seed = ns_u32(reqd[@"payloadSeed"], 0x20261130u);
                        req.step_u = ns_u32(reqd[@"stepU"], 1u);
                        req.input_bin_path = ns_str(reqd[@"inputBinPath"], "");
                        req.input_base64 = ns_str(reqd[@"inputBase64"], "");
                        req.phase_base_bin_path = ns_str(reqd[@"phaseBaseBinPath"], "");
                        req.output_bin_path = ns_str(reqd[@"outputBinPath"], "");
                        req.geometry_bin_path = ns_str(reqd[@"geometryBinPath"], "");
                        req.return_output_base64 = ns_bool(reqd[@"returnOutputBase64"], false);
                        req.egress_key_hex = ns_str(reqd[@"egressKey"], "");
                        req.egress_epoch = ns_u32(reqd[@"egressEpoch"], 1u);
                        req.egress_chain = std::strtoull(ns_str(reqd[@"egressChain"], "0").c_str(), nullptr, 16);

                        bool ok = false;
                        std::string resp = ctx.execute_service_request(req, /*include_compile_ms=*/false, ok);
                        std::printf("%s\n", resp.c_str());
                    }
                }
                };
                if (listen_path.empty()) {
                    serve_loop();
                    return 0;
                }
                // --listen: one Metal device, its pipelines and its buffers, kept for every aq command
                // that connects; each connection is the same NDJSON exchange as --serve on stdio.
                const int lfd = ::socket(AF_UNIX, SOCK_STREAM, 0);
                sockaddr_un sa{};
                sa.sun_family = AF_UNIX;
                if (lfd < 0 || listen_path.size() >= sizeof(sa.sun_path)) {
                    std::fprintf(stderr, "cannot listen on %s\n", listen_path.c_str());
                    return 2;
                }
                std::memcpy(sa.sun_path, listen_path.c_str(), listen_path.size() + 1);
                const std::string tmp_path = listen_path + ".bind";
                sockaddr_un tb = sa;
                std::memcpy(tb.sun_path, tmp_path.c_str(), std::min(tmp_path.size() + 1, sizeof(tb.sun_path)));
                ::unlink(tmp_path.c_str());
                if (tmp_path.size() >= sizeof(tb.sun_path) ||
                    ::bind(lfd, reinterpret_cast<sockaddr*>(&tb), sizeof(tb)) != 0 || ::listen(lfd, 16) != 0 ||
                    ::chmod(tmp_path.c_str(), 0600) != 0 || ::rename(tmp_path.c_str(), listen_path.c_str()) != 0) {
                    std::fprintf(stderr, "cannot listen on %s\n", listen_path.c_str());
                    return 2;
                }
                struct stat st_bound{};
                ::stat(listen_path.c_str(), &st_bound);
                const int saved_in = ::dup(STDIN_FILENO), saved_out = ::dup(STDOUT_FILENO);
                for (;;) {
                    pollfd pf{lfd, POLLIN, 0};
                    const int pr = ::poll(&pf, 1, idle_seconds * 1000);
                    if (pr == 0) break;  // idle: leave; the next command starts a new host
                    if (pr < 0) continue;
                    const int c = ::accept(lfd, nullptr, nullptr);
                    if (c < 0) continue;
                    ::dup2(c, STDIN_FILENO);
                    ::dup2(c, STDOUT_FILENO);
                    ::close(c);
                    std::clearerr(stdin);
                    std::cin.clear();
                    serve_loop();
                    std::fflush(stdout);
                    ::dup2(saved_in, STDIN_FILENO);
                    ::dup2(saved_out, STDOUT_FILENO);
                    std::clearerr(stdin);
                    std::cin.clear();
                    if (disposed) break;
                }
                // remove the name only while it is still this host's socket
                struct stat st_now{};
                if (::stat(listen_path.c_str(), &st_now) == 0 && st_now.st_ino == st_bound.st_ino && st_now.st_dev == st_bound.st_dev) {
                    ::unlink(listen_path.c_str());
                }
                ::close(lfd);
                return 0;
            } catch (const std::exception& e) {
                std::fprintf(stderr, "Metal stacked service fatal error: %s\n", e.what());
                return 2;
            }
        }

        // --------------------------------------------------------------------
        // Mode C: Single-Shot Caller-I/O Execution (`--exec-once`)
        // --------------------------------------------------------------------
        if (exec_once_mode) {
            if (!dev) {
                std::printf("{\"ok\":false,\"op\":\"exec\",\"serviceProtocol\":\"%s\",\"abiVersion\":2,\"errorCode\":\"NO_METAL_DEVICE\",\"message\":\"MTLCreateSystemDefaultDevice returned nil\"}\n",
                            SERVICE_PROTOCOL_V2);
                return 2;
            }
            if (!crt_steps_valid || !moduli_valid || !shifts_valid) {
                std::printf("{\"ok\":false,\"op\":\"exec\",\"serviceProtocol\":\"%s\",\"abiVersion\":2,\"errorCode\":\"INVALID_INPUT\",\"message\":\"Invalid --crt-steps, --crt-moduli, or --raw-shifts\"}\n",
                            SERVICE_PROTOCOL_V2);
                return 1;
            }
            try {
                MetalStackedEngineContext ctx;
                ctx.init(dev, runtime_dir, lane_dir, stacked_dir, /*compile_comparators=*/false, tg_size);
                ServiceExecRequest req;
                req.n_elements = n_once;
                req.execution_mode = exec_mode_str;
                req.retain_geometry = retain_geom;
                req.materialize_swirl = mat_swirl;
                req.use_vessel = srv_use_vessel;
                req.audit_a10 = srv_audit_a10;
                req.force_rv32_stage0 = true;
                req.odd_stride = odd_stride;
                req.fib_ticks = fib_ticks;
                req.crt_L = crt_L;
                req.crt_Kr = crt_Kr;
                req.crt_Kphi = crt_Kphi;
                req.raw_dz = raw_dz;
                req.raw_drho = raw_drho;
                req.raw_dphi = raw_dphi;
                req.crt_steps = crt_steps;
                req.payload_seed = payload_seed;
                req.step_u = step_u;
                req.input_bin_path = input_bin_path;
                req.egress_key_hex = egress_key_once;
                req.egress_epoch = egress_epoch_once;
                req.egress_chain = egress_chain_once;
                req.phase_base_bin_path = phase_base_bin_path;
                req.output_bin_path = output_bin_path;
                req.geometry_bin_path = geometry_bin_path;

                bool ok = false;
                std::string resp = ctx.execute_service_request(req, /*include_compile_ms=*/true, ok);
                std::printf("%s\n", resp.c_str());
                return ok ? 0 : 1;
            } catch (const std::exception& e) {
                std::printf("{\"ok\":false,\"op\":\"exec\",\"serviceProtocol\":\"%s\",\"abiVersion\":2,\"errorCode\":\"INIT_FAILED\",\"message\":\"%s\"}\n",
                            SERVICE_PROTOCOL_V2, json_escape(e.what()).c_str());
                return 2;
            }
        }

        // --------------------------------------------------------------------
        // Legacy Probe & Coordinated Comparative Hardware Sweep (`--probe` / `--run-gpu`)
        // --------------------------------------------------------------------
        if (probe_only || !run_gpu) {
            if (!dev) {
                std::printf("{\"ok\":false,\"metalAvailable\":false,\"gpuExecuted\":false,\"reason\":\"MTLCreateSystemDefaultDevice returned nil (IOKit unavailable in current sandbox)\"}\n");
                return 0;
            }
            std::printf(
                "{\"ok\":true,\"metalAvailable\":true,\"gpuExecuted\":false,\"deviceName\":\"%s\","
                "\"maxBufferLength\":%llu,\"recommendedMaxWorkingSetSize\":%llu,"
                "\"hasUnifiedMemory\":%s,\"note\":\"Pass --run-gpu --confirm-gpu-coordinated after supervisor coordinates GPU availability\"}\n",
                dev.name.UTF8String,
                static_cast<unsigned long long>(dev.maxBufferLength),
                static_cast<unsigned long long>(dev.recommendedMaxWorkingSetSize),
                dev.hasUnifiedMemory ? "true" : "false");
            return 0;
        }

        if (!coordinated) {
            std::printf("{\"ok\":false,\"gpuExecuted\":false,\"reason\":\"Refusing uncoordinated GPU execution: pass --confirm-gpu-coordinated after supervisor confirms no competing GPU workload\"}\n");
            return 1;
        }
        if (!dev) {
            std::printf("{\"ok\":false,\"metalAvailable\":false,\"gpuExecuted\":false,\"reason\":\"MTLCreateSystemDefaultDevice returned nil\"}\n");
            return 2;
        }
        if ((odd_stride & 1u) == 0u || !stacked_crt_moduli_coprime(crt_L, crt_Kr, crt_Kphi)) {
            std::fprintf(stderr, "Fail-closed commutation eligibility rejection: stride=%u moduli=(%u,%u,%u)\n",
                         odd_stride, crt_L, crt_Kr, crt_Kphi);
            return 1;
        }

        try {
            MetalStackedEngineContext ctx;
            ctx.init(dev, runtime_dir, lane_dir, stacked_dir, /*compile_comparators=*/true, tg_size);
            if (mat_swirl) ctx.ensure_swirl_materialized();

            StackedRv32JobSpec job_spec{odd_stride, fib_ticks, raw_dz, raw_drho, raw_dphi, crt_steps, payload_seed, 0x51A7F00Du};
            const uint64_t safe_max_n = std::min<uint64_t>(n_max, (dev.maxBufferLength / 4u) / (retain_geom ? 52u : 28u));

            std::printf("{\n");
            std::printf("  \"schema\": \"aquarius.stacked-capacity-022.metal-hardware.v2\",\n");
            std::printf("  \"crtDepth\": %llu, \"inputBytesPerElement\": 32, \"outputBytesPerElement\": 20, \"independentPhaseChannels\": 12,\n",
                        static_cast<unsigned long long>(crt_steps));
            std::printf("  \"gpuExecuted\": true,\n");
            std::printf("  \"executionMode\": \"%s\",\n", literal ? "literal-reversible-network" : "fused-common-spine");
            std::printf("  \"deviceName\": \"%s\",\n", dev.name.UTF8String);
            std::printf("  \"mathMode\": \"MTLMathModeSafe\",\n");
            std::printf("  \"retainGeometry\": %s,\n", retain_geom ? "true" : "false");
            std::printf("  \"materializeSwirl1M\": %s,\n", mat_swirl ? "true" : "false");
            std::printf("  \"useVessel\": %s,\n", use_vessel ? "true" : "false");
            std::printf("  \"irAndA0LoadMs\": %.3f,\n", ctx.load_ms);
            std::printf("  \"shaderCompileMs\": %.3f,\n", ctx.compile_ms);
            std::printf("  \"baseAllocMs\": %.3f,\n", ctx.base_alloc_ms);
            std::printf("  \"energyJoules\": null,\n");
            std::printf("  \"unrelatedRatiosMultiplied\": false,\n");
            std::printf("  \"plateauSweep\": [\n");

            bool all_ok = true, first_row = true;
            id<MTLComputePipelineState> pso_aq = literal ? ctx.pso_st234_lit : ctx.pso_fused_hi;

            for (uint32_t n_cur = (n_start + 31u) & ~31u; n_cur <= safe_max_n; n_cur <<= 1u) {
                const uint32_t W = n_cur / 32u;
                const double ta0 = wall_ms();
                std::vector<uint32_t> h_payload = stacked_full_payload(n_cur, payload_seed, crt_L, crt_Kr, crt_Kphi, use_vessel);
                std::vector<uint32_t> h_pbu(n_cur);
                for (uint32_t i = 0; i < n_cur; ++i) {
                    h_pbu[i] = i * 2654435761u + 28633115u;
                }
                id<MTLBuffer> buf_payload = [dev newBufferWithBytes:h_payload.data() length:h_payload.size() * sizeof(uint32_t) options:MTLResourceStorageModeShared];
                id<MTLBuffer> buf_pbu     = [dev newBufferWithBytes:h_pbu.data() length:n_cur * sizeof(uint32_t) options:MTLResourceStorageModeShared];
                id<MTLBuffer> buf_fib_ab  = [dev newBufferWithLength:literal ? n_cur * sizeof(uint32_t) : 4u options:MTLResourceStorageModePrivate];
                id<MTLBuffer> buf_c_xyz   = [dev newBufferWithLength:(retain_geom ? n_cur * 16u : 16u) options:MTLResourceStorageModePrivate];
                id<MTLBuffer> buf_c_ring  = [dev newBufferWithLength:(retain_geom ? n_cur * 8u : 16u) options:MTLResourceStorageModePrivate];
                id<MTLBuffer> buf_out_aq  = [dev newBufferWithLength:n_cur * sizeof(StackedElementOutput) options:MTLResourceStorageModeShared];
                id<MTLBuffer> buf_out_alg = [dev newBufferWithLength:n_cur * sizeof(StackedElementOutput) options:MTLResourceStorageModeShared];
                id<MTLBuffer> buf_out_bs  = [dev newBufferWithLength:n_cur * sizeof(StackedElementOutput) options:MTLResourceStorageModeShared];

                StackedRuntimeDesc* desc_ptr = static_cast<StackedRuntimeDesc*>([ctx.buf_desc contents]);
                std::memset(desc_ptr, 0, sizeof(StackedRuntimeDesc));
                desc_ptr->n_elements = n_cur; desc_ptr->word_groups_32 = W;
                desc_ptr->crt_L = crt_L; desc_ptr->crt_Kr = crt_Kr; desc_ptr->crt_Kphi = crt_Kphi;
                desc_ptr->step_u = step_u;
                desc_ptr->flags = (retain_geom ? STACKED_FLAG_RETAIN_GEOMETRY : 0u) |
                                  (mat_swirl ? STACKED_FLAG_MATERIALIZE_SWIRL : 0u) |
                                  (use_vessel ? STACKED_FLAG_USE_VESSEL : 0u) |
                                  (literal ? STACKED_FLAG_AUDIT_A10_464 : 0u);
                desc_ptr->cos_phi_ac = 0.8660254f; desc_ptr->eps_radial_mag = 0.015f;
                desc_ptr->alpha_z_curv = 0.12f; desc_ptr->eps_axial_shift = 0.002f;

                DiscLayerParamsHost* dp = static_cast<DiscLayerParamsHost*>([ctx.buf_dp contents]);
                std::memset(dp, 0, sizeof(DiscLayerParamsHost));
                dp->N = n_cur; dp->step_u = step_u; dp->use_vessel = use_vessel ? 1u : 0u;
                dp->L = crt_L; dp->Kr = crt_Kr; dp->Kphi = crt_Kphi;
                dp->cos_phi_ac = 0.8660254f; dp->eps_radial_mag = 0.015f;
                dp->alpha_z_curv = 0.12f; dp->eps_axial_shift = 0.002f;
                for (int v = 0; v < 12; ++v) {
                    float ang = static_cast<float>(v) * (6.28318530717958647692f / 12.0f);
                    dp->v_xring[v] = 8.40f * std::cos(ang);
                    dp->v_yring[v] = 8.40f * std::sin(ang);
                }
                const double batch_alloc_ms = wall_ms() - ta0;

                auto dispatch_aquarius_resident = [&](bool include_rv32) -> double {
                    double rv_ms = 0.0;
                    if (include_rv32) {
                        rv_ms = ctx.run_rv32_stage0(job_spec);
                    }
                    std::memset([ctx.buf_audit contents], 0, sizeof(StackedAuditCounters));
                    id<MTLCommandBuffer> cb = [ctx.queue commandBuffer];
                    id<MTLComputeCommandEncoder> enc = [cb computeCommandEncoder];
                    if (literal) {
                        [enc setComputePipelineState:ctx.pso_st1_fib];
                        [enc setBuffer:ctx.buf_desc offset:0 atIndex:0];
                        [enc setBuffer:buf_payload offset:0 atIndex:1];
                        [enc setBuffer:buf_fib_ab offset:0 atIndex:2];
                        [enc setBuffer:ctx.buf_audit offset:0 atIndex:3];
                        [enc dispatchThreads:MTLSizeMake(W, 1, 1) threadsPerThreadgroup:MTLSizeMake(std::min<uint32_t>(256u, W), 1, 1)];
                    }
                    [enc setComputePipelineState:pso_aq];
                    [enc setBuffer:ctx.buf_desc offset:0 atIndex:0];
                    [enc setBuffer:ctx.buf_dp offset:0 atIndex:1];
                    [enc setBuffer:buf_payload offset:0 atIndex:2];
                    [enc setBuffer:buf_fib_ab offset:0 atIndex:3];
                    [enc setBuffer:buf_pbu offset:0 atIndex:4];
                    [enc setBuffer:ctx.buf_m1_nextq offset:0 atIndex:5];
                    [enc setBuffer:buf_c_xyz offset:0 atIndex:6];
                    [enc setBuffer:buf_c_ring offset:0 atIndex:7];
                    [enc setBuffer:buf_out_aq offset:0 atIndex:8];
                    [enc setBuffer:ctx.buf_audit offset:0 atIndex:9];
                    [enc dispatchThreads:MTLSizeMake(n_cur, 1, 1) threadsPerThreadgroup:MTLSizeMake(256, 1, 1)];
                    [enc endEncoding];
                    [cb commit];
                    [cb waitUntilCompleted];
                    if (cb.status != MTLCommandBufferStatusCompleted) {
                        throw std::runtime_error(cb.error ? cb.error.localizedDescription.UTF8String : "Metal CB failed");
                    }
                    return rv_ms + (cb.GPUEndTime - cb.GPUStartTime) * 1000.0;
                };

                auto dispatch_native = [&](id<MTLComputePipelineState> pso, id<MTLBuffer> out_b, uint32_t threads) -> double {
                    id<MTLCommandBuffer> cb = [ctx.queue commandBuffer];
                    id<MTLComputeCommandEncoder> enc = [cb computeCommandEncoder];
                    [enc setComputePipelineState:pso];
                    [enc setBuffer:ctx.buf_desc offset:0 atIndex:0];
                    [enc setBuffer:buf_payload offset:0 atIndex:1];
                    [enc setBuffer:out_b offset:0 atIndex:2];
                    [enc setBuffer:ctx.buf_audit offset:0 atIndex:3];
                    [enc dispatchThreads:MTLSizeMake(threads, 1, 1) threadsPerThreadgroup:MTLSizeMake(std::min<uint32_t>(256u, threads), 1, 1)];
                    [enc endEncoding];
                    [cb commit];
                    [cb waitUntilCompleted];
                    if (cb.status != MTLCommandBufferStatusCompleted) {
                        throw std::runtime_error(cb.error ? cb.error.localizedDescription.UTF8String : "native CB failed");
                    }
                    return (cb.GPUEndTime - cb.GPUStartTime) * 1000.0;
                };

                const double aq_cold_with_rv32_ms = dispatch_aquarius_resident(true);
                if (desc_ptr->rv32_sentinel != job_spec.sentinel ||
                    desc_ptr->odd_stride != odd_stride ||
                    desc_ptr->fib_ticks != fib_ticks ||
                    ((static_cast<uint64_t>(desc_ptr->crt_steps_hi) << 32u) | desc_ptr->crt_steps) != crt_steps) {
                    throw std::runtime_error("RV32 parameter decode/commit mismatch");
                }
                const double nat_alg_cold_ms = dispatch_native(ctx.pso_nat_alg, buf_out_alg, n_cur);
                const double nat_bs_cold_ms  = dispatch_native(ctx.pso_nat_bs, buf_out_bs, W);

                double aq_warm_sum = 0.0, alg_warm_sum = 0.0, bs_warm_sum = 0.0;
                for (uint32_t it = 0; it < warm_iters; ++it) {
                    aq_warm_sum  += dispatch_aquarius_resident(false);
                    alg_warm_sum += dispatch_native(ctx.pso_nat_alg, buf_out_alg, n_cur);
                    bs_warm_sum  += dispatch_native(ctx.pso_nat_bs, buf_out_bs, W);
                }
                const double aq_warm_ms  = aq_warm_sum / static_cast<double>(warm_iters);
                const double alg_warm_ms = alg_warm_sum / static_cast<double>(warm_iters);
                const double bs_warm_ms  = bs_warm_sum / static_cast<double>(warm_iters);

                const double tv0 = wall_ms();
                const auto* p_aq  = static_cast<const StackedElementOutput*>([buf_out_aq contents]);
                const auto* p_alg = static_cast<const StackedElementOutput*>([buf_out_alg contents]);
                const auto* p_bs  = static_cast<const StackedElementOutput*>([buf_out_bs contents]);
                const auto* p_aud = static_cast<const StackedAuditCounters*>([ctx.buf_audit contents]);
                uint32_t mis_alg = 0u, mis_bs = 0u, full_state_errors = 0u;
                for (uint32_t i = 0; i < n_cur; ++i) {
                    if (std::memcmp(&p_aq[i], &p_alg[i], sizeof(StackedElementOutput)) != 0) ++mis_alg;
                    if (std::memcmp(&p_aq[i], &p_bs[i], sizeof(StackedElementOutput)) != 0) ++mis_bs;
                    const uint32_t* in = &h_payload[n_cur + static_cast<size_t>(i) * 7u];
                    uint64_t packed = static_cast<uint64_t>(in[0]) | (static_cast<uint64_t>(in[1]) << 32u);
                    uint32_t initial = h_payload[i] ^ payload_seed, aa = initial & 255u, bb = (initial >> 8u) & 255u;
                    uint32_t fa = (desc_ptr->fib_m00 * aa + desc_ptr->fib_m01 * bb) & 255u;
                    uint32_t fb = (desc_ptr->fib_m10 * aa + desc_ptr->fib_m11 * bb) & 255u;
                    uint32_t fab = fa | (fb << 8u);
                    uint32_t z = (static_cast<uint32_t>(packed & 0xfffffull) + fab + desc_ptr->eff_dz) % crt_L;
                    uint32_t rho = (static_cast<uint32_t>((packed >> 20u) & 0x3ffffull) + fab + desc_ptr->eff_drho) % crt_Kr;
                    uint32_t phi = (static_cast<uint32_t>((packed >> 38u) & 0xfffffull) + fab + desc_ptr->eff_dphi) % crt_Kphi;
                    uint32_t sec = use_vessel ? (static_cast<uint32_t>((packed >> 58u) & 15u) + desc_ptr->eff_dsec) % 12u : 0u;
                    uint32_t g = (phi ^ (rho << 5u) ^ (z << 10u) ^ fab) & STACKED_MASK_20;
                    uint32_t g_out = stacked_gray_word_20((stacked_gray_rank_20(g) + odd_stride) & STACKED_MASK_20);
                    uint32_t got_z = p_aq[i].disc_z_sec_fib & 0xfffffu;
                    uint32_t got_sec = (p_aq[i].disc_z_sec_fib >> 20u) & 15u;
                    uint32_t got_rho = p_aq[i].disc_rho_phi & 0x3ffffu;
                    uint32_t got_phi = (p_aq[i].disc_rho_phi >> 18u) | ((p_aq[i].disc_phi_hi_phase & 63u) << 14u);
                    uint32_t got_phase = (p_aq[i].disc_phi_hi_phase >> 6u) & 0xfffu;
                    uint32_t got_fib = (p_aq[i].gray_and_fib >> 20u) | (((p_aq[i].disc_z_sec_fib >> 24u) & 15u) << 12u);
                    if (got_z != z || got_rho != rho || got_phi != phi || got_sec != sec || got_fib != fab ||
                        (p_aq[i].gray_and_fib & STACKED_MASK_20) != g_out ||
                        got_phase != stacked_phase_reference(in + 2u, g_out, z, rho)) {
                        ++full_state_errors;
                    }
                }
                uint64_t digest = stacked_digest_outputs(p_aq, n_cur);
                const double verify_ms = wall_ms() - tv0;

                const uint64_t aq_res_bytes =
                    buf_payload.length + buf_pbu.length + buf_fib_ab.length + buf_out_aq.length +
                    (retain_geom ? (buf_c_xyz.length + buf_c_ring.length) : 0u) +
                    (mat_swirl ? (ctx.buf_m1_pos.length + ctx.buf_m1_nextq.length) : 0u) +
                    ctx.buf_core.length + ctx.buf_ram_pool.length;
                const uint64_t nat_res_bytes = buf_payload.length + buf_out_alg.length + ctx.buf_desc.length;

                const bool row_ok = (desc_ptr->eligibility_ok == 1u) && (desc_ptr->odd_stride == odd_stride) &&
                                    (mis_alg == 0u) && (mis_bs == 0u) && (full_state_errors == 0u) &&
                                    (p_aud->disc_roundtrip_errors == 0u) && (p_aud->m1_inverse_errors == 0u) &&
                                    (p_aud->crt_inverse_errors == 0u) && (p_aud->bennett_uncompute_errors == 0u) &&
                                    (p_aud->a10_464_audit_errors == 0u);
                if (!row_ok) all_ok = false;

                if (!first_row) std::printf(",\n");
                first_row = false;
                std::printf(
                    "    {\"nElements\":%u,\"allPassed\":%s,\"rv32DecodedStride\":%u,\"rv32DecodedTicks\":%u,"
                    "\"batchAllocMs\":%.3f,\"aquariusColdWithRv32GpuMs\":%.4f,\"aquariusWarmGpuMs\":%.4f,"
                    "\"nativeAlgebraicColdGpuMs\":%.4f,\"nativeAlgebraicWarmGpuMs\":%.4f,"
                    "\"nativeBitslicedColdGpuMs\":%.4f,\"nativeBitslicedWarmGpuMs\":%.4f,\"verifyMs\":%.3f,"
                    "\"warmRatioVsNativeAlgebraic\":%.6f,\"warmRatioVsNativeBitsliced\":%.6f,"
                    "\"aquariusResidentGpuBytes\":%llu,\"nativeResidentGpuBytes\":%llu,"
                    "\"mismatchesVsNativeAlgebraic\":%u,\"mismatchesVsNativeBitsliced\":%u,\"independentFullStateErrors\":%u,"
                    "\"discErrors\":%u,\"m1InverseErrors\":%u,\"crtInverseErrors\":%u,\"bennettErrors\":%u,\"a10AuditErrors\":%u,"
                    "\"m1LogicalTransitionsPerSweep\":%u,\"logicalDepthIsNotHardwareSpeedup\":true,\"outputDigest64\":\"%016llx\"}",
                    n_cur, row_ok ? "true" : "false", desc_ptr->odd_stride, desc_ptr->fib_ticks,
                    batch_alloc_ms, aq_cold_with_rv32_ms, aq_warm_ms,
                    nat_alg_cold_ms, alg_warm_ms, nat_bs_cold_ms, bs_warm_ms, verify_ms,
                    alg_warm_ms / std::max(0.0001, aq_warm_ms),
                    bs_warm_ms / std::max(0.0001, aq_warm_ms),
                    static_cast<unsigned long long>(aq_res_bytes),
                    static_cast<unsigned long long>(nat_res_bytes),
                    mis_alg, mis_bs, full_state_errors,
                    p_aud->disc_roundtrip_errors, p_aud->m1_inverse_errors, p_aud->crt_inverse_errors,
                    p_aud->bennett_uncompute_errors, p_aud->a10_464_audit_errors,
                    odd_stride, static_cast<unsigned long long>(digest));
            }
            std::printf("\n  ],\n  \"allPassed\": %s\n}\n", all_ok ? "true" : "false");
            return all_ok ? 0 : 1;
        } catch (const std::exception& e) {
            std::fprintf(stderr, "Metal stacked-capacity error: %s\n", e.what());
            return 2;
        }
    }
}
