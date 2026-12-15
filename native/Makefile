UNAME_S := $(shell uname -s)

CXX      ?= c++
CC       ?= cc
INC_DIR  := ../include
LIB_DIR  := ../lib
BIN_DIR  := ../bin

CXXFLAGS := -O3 -std=c++17 -fPIC -Wall -Wextra -I$(INC_DIR)
CFLAGS   := -O3 -std=c11 -fPIC -Wall -Wextra -I$(INC_DIR)

# `make lib STRICT=1` promotes every warning to an error (certification builds).
ifeq ($(STRICT),1)
  CXXFLAGS += -Werror
  CFLAGS   += -Werror
endif

# `OPENMP=1` enables parallel incremental-seal & verify paths in libaquarius and seal-test.
ifeq ($(OPENMP),1)
  CFLAGS   += -fopenmp
  CXXFLAGS += -fopenmp
  OMP_LINK := -fopenmp
else
  OMP_LINK :=
endif

ifeq ($(UNAME_S),Darwin)
  SHARED_LIB   := $(LIB_DIR)/libaquarius.dylib
  SHARED_FLAGS := -dynamiclib -install_name @rpath/libaquarius.dylib
  APP_LDFLAGS  := -L$(LIB_DIR) -laquarius -Wl,-rpath,@executable_path/../lib -lm
  DL_LDFLAGS   :=
else
  SHARED_LIB   := $(LIB_DIR)/libaquarius.so
  SHARED_FLAGS := -shared
  APP_LDFLAGS  := -L$(LIB_DIR) -laquarius -Wl,-rpath,'$$ORIGIN/../lib' -lm
  DL_LDFLAGS   := -ldl
endif

SUBSTRATE_OBJ    := $(LIB_DIR)/softspace_universal_substrate.o
OPTICS_OBJ       := $(LIB_DIR)/softspace_optics_wasm.o
TUNNEL_OBJ       := $(LIB_DIR)/softspace_highwayman_tunnel.o
T4_JIT_OBJ       := $(LIB_DIR)/softspace_t4_jit.o
CRYSTAL_SLAB_OBJ := $(LIB_DIR)/softspace_crystal_slab.o
# One rounding per floating-point operation in the optical kernel on every compiler, so the native
# object and the wasm32 build give identical bytes. Clang also takes this from the pragma in the
# source; GCC has no such pragma and takes it from this flag.
OPTICS_FP     := -ffp-contract=off
EXAMPLE_BIN   := $(BIN_DIR)/native_c_app

# `make wasm` builds the freestanding wasm32-simd128 optical kernel (0 imports, no libc, no libm)
# from the same source that links into libaquarius.
WASM_CC      ?= /opt/homebrew/opt/llvm/bin/clang
WASM_OUT     ?= ../../aquarius-website/computer/public/space/softspace_optics.wasm
WASM_EXPORTS := ss_opt_uniforms_ptr ss_opt_entities_ptr ss_opt_lattice_ptr ss_opt_harmonics_ptr \
                ss_opt_rgba_ptr ss_opt_splat_ptr ss_opt_load_splat ss_opt_prepare_scene \
                ss_opt_active_rect ss_opt_render_rows ss_opt_band_void ss_opt_probe
WASM_FLAGS   := --target=wasm32 -O3 -std=c11 -msimd128 -mbulk-memory -fno-builtin -nostdlib \
                -Wall -Wextra -Werror -Wl,--no-entry -Wl,--strip-all

# `make core-wasm` builds the freestanding wasm32-simd128 softspace core (0 imports, no libc, no malloc).
# Override output path with CORE_WASM_OUT=... (kept distinct from WASM_OUT for softspace_optics.wasm).
CORE_WASM_OUT     ?= ../app/web/space/softspace_core.wasm
CORE_WASM_EXPORTS := ss_core_io_ptr ss_core_io_cap ss_core_aux_ptr ss_core_aux_cap \
                     ss_core_slab_ptr ss_core_slab_cap ss_core_header_ptr ss_core_key_ptr \
                     ss_core_patch_ptr ss_core_patch_cap ss_core_frame_ptr \
                     ss_core_seal_init ss_core_seal_restore ss_core_seal_commit_range \
                     ss_core_seal_verify ss_core_seal_read ss_core_seal_read_range \
                     ss_core_seal_patch_count ss_core_seal_patch_toggle \
                     ss_core_seal_epoch ss_core_seal_nbytes ss_core_seal_count \
                     ss_core_overlay_create ss_core_overlay_put ss_core_overlay_get \
                     ss_core_overlay_remove ss_core_overlay_verify \
                     ss_core_siphash24_128 ss_core_siphash24_128_batch \
                     ss_core_sha256 ss_core_merkle16_sha256 ss_core_dk_chain_advance \
                     ss_core_daat20_seal ss_core_daat20_verify \
                     ss_core_hwm1_sl2_seal ss_core_hwm1_sl2_step ss_core_hwm1_sl2_verify \
                     ss_core_oracle160_seal ss_core_oracle160_verify \
                     ss_core_ssz2_finalize ss_core_ssz2_verify \
                     ss_core_freelist_init ss_core_freelist_alloc ss_core_freelist_free \
                     ss_core_freelist_fragments ss_core_freelist_allocated \
                     ss_core_n5_init ss_core_n5_apply ss_core_n5_unfold ss_core_n5_count \
                     ss_core_tunnel_n2_pack ss_core_tunnel_n2_apply \
                     ss_core_n3a_pack_carrier ss_core_n3a_get_trit ss_core_n3a_verify_carrier \
                     ss_core_crystal_slab_init ss_core_crystal_slab_verify \
                     ss_core_crystal_slab_query ss_core_crystal_slab_query_batch

.PHONY: all lib app clean wasm core-wasm world-wasm laws-wasm laws-test seal-test tunnel-test t4-test pyro-test

LAWS_WASM_OUT     ?= ../../aquarius-website/computer/public/space/softspace_laws.wasm
LAWS_WASM_APP_OUT ?= ../app/web/space/softspace_laws.wasm
LAWS_WASM_EXPORTS := ss_law_in_ptr ss_law_out_ptr ss_law_buf_cap \
                     ss_law_hsp_port ss_law_cpr_port ss_law_abeles_port ss_law_bragg_port \
                     ss_law_km_port ss_law_murray_port ss_law_wulff_port ss_law_selfcheck
LAWS_CAPSULES     := ../dwelling/growth/capsules/c94-144-sphere-heaviside-pmax-pmin.kernel.c \
                     ../dwelling/growth/capsules/c93-continuum-pyro-planck-rte.kernel.c \
                     ../dwelling/growth/capsules/c92-03-abeles-thin-film-transfer-matrix.kernel.c \
                     ../dwelling/growth/capsules/c92-04-bragg-bloch-chebyshev-lamellae.kernel.c \
                     ../dwelling/growth/capsules/c92-05-kubelka-munk-adding-doubling.kernel.c \
                     ../dwelling/growth/capsules/c92-01-murray-poiseuille-venation-tree.kernel.c \
                     ../dwelling/growth/capsules/c92-09-wulff-equilibrium-crystal-polyhedron.kernel.c

laws-wasm: softspace_laws_wasm.c $(INC_DIR)/softspace_laws_wasm.h
	@mkdir -p $(dir $(LAWS_WASM_OUT)) $(dir $(LAWS_WASM_APP_OUT))
	$(WASM_CC) $(WASM_FLAGS) -Oz $(OPTICS_FP) -I$(INC_DIR) $(foreach f,$(LAWS_WASM_EXPORTS),-Wl,--export=$(f)) -o $(LAWS_WASM_OUT) softspace_laws_wasm.c
	chmod 644 $(LAWS_WASM_OUT)
	cp $(LAWS_WASM_OUT) $(LAWS_WASM_APP_OUT)
	chmod 644 $(LAWS_WASM_APP_OUT)

laws-test: softspace_laws_test.c softspace_laws_wasm.c $(INC_DIR)/softspace_laws_wasm.h $(LAWS_CAPSULES)
	@mkdir -p $(BIN_DIR)
	$(CC) $(CFLAGS) $(OPTICS_FP) softspace_laws_test.c softspace_laws_wasm.c $(LAWS_CAPSULES) -lm -o $(BIN_DIR)/softspace_laws_test
	$(BIN_DIR)/softspace_laws_test

WORLD_WASM_OUT     ?= ../../aquarius-website/computer/public/space/softspace_world.wasm
WORLD_WASM_EXPORTS := ss_pyro_uniforms_ptr ss_pyro_rgba_ptr ss_pyro_init ss_pyro_inject_burst \
                      ss_pyro_step ss_pyro_checkpoint_push ss_pyro_checkpoint_rewind \
                      ss_pyro_prepare_render ss_pyro_render_rows ss_pyro_max_divergence_residual \
                      ss_pyro_total_thermal_energy ss_pyro_active_brick_count ss_pyro_planck_rgb \
                      ss_pyro_planck_spectral ss_pyro_rte_slab_exact ss_pyro_state_checksum

world-wasm: softspace_world_pyro.c $(INC_DIR)/softspace_world_pyro.h
	@mkdir -p $(dir $(WORLD_WASM_OUT))
	$(WASM_CC) $(WASM_FLAGS) $(OPTICS_FP) -I$(INC_DIR) $(foreach f,$(WORLD_WASM_EXPORTS),-Wl,--export=$(f)) -o $(WORLD_WASM_OUT) softspace_world_pyro.c
	chmod 644 $(WORLD_WASM_OUT)

wasm: softspace_optics_wasm.c $(INC_DIR)/softspace_optics_wasm.h
	$(WASM_CC) $(WASM_FLAGS) $(foreach f,$(WASM_EXPORTS),-Wl,--export=$(f)) -o $(WASM_OUT) softspace_optics_wasm.c
	chmod 644 $(WASM_OUT)

core-wasm: softspace_core_wasm.c softspace_crystal_slab.c $(INC_DIR)/softspace_core_wasm.h $(INC_DIR)/softspace_crystal_slab.h $(INC_DIR)/softspace_ct.h
	@mkdir -p $(dir $(CORE_WASM_OUT))
	$(WASM_CC) $(WASM_FLAGS) $(OPTICS_FP) -I$(INC_DIR) $(foreach f,$(CORE_WASM_EXPORTS),-Wl,--export=$(f)) -o $(CORE_WASM_OUT) softspace_core_wasm.c
	chmod 644 $(CORE_WASM_OUT)

all: lib app

lib: $(SHARED_LIB)

$(SUBSTRATE_OBJ): softspace_universal_substrate.c $(INC_DIR)/softspace_universal_substrate.h $(INC_DIR)/softspace_ct.h
	@mkdir -p $(LIB_DIR)
	$(CC) $(CFLAGS) -c softspace_universal_substrate.c -o $(SUBSTRATE_OBJ)

$(OPTICS_OBJ): softspace_optics_wasm.c $(INC_DIR)/softspace_optics_wasm.h
	@mkdir -p $(LIB_DIR)
	$(CC) $(CFLAGS) $(OPTICS_FP) -c softspace_optics_wasm.c -o $(OPTICS_OBJ)

$(TUNNEL_OBJ): softspace_highwayman_tunnel.c $(INC_DIR)/softspace_highwayman_tunnel.h
	@mkdir -p $(LIB_DIR)
	$(CC) $(CFLAGS) -c softspace_highwayman_tunnel.c -o $(TUNNEL_OBJ)

$(T4_JIT_OBJ): softspace_t4_jit.c $(INC_DIR)/softspace_t4_jit.h
	@mkdir -p $(LIB_DIR)
	$(CC) $(CFLAGS) -c softspace_t4_jit.c -o $(T4_JIT_OBJ)

$(CRYSTAL_SLAB_OBJ): softspace_crystal_slab.c $(INC_DIR)/softspace_crystal_slab.h
	@mkdir -p $(LIB_DIR)
	$(CC) $(CFLAGS) $(OPTICS_FP) -c softspace_crystal_slab.c -o $(CRYSTAL_SLAB_OBJ)

$(SHARED_LIB): aquarius_c_sdk.cpp $(SUBSTRATE_OBJ) $(OPTICS_OBJ) $(TUNNEL_OBJ) $(T4_JIT_OBJ) $(CRYSTAL_SLAB_OBJ) $(INC_DIR)/aquarius.h $(INC_DIR)/softspace_universal_substrate.h $(INC_DIR)/softspace_optics_wasm.h $(INC_DIR)/softspace_highwayman_tunnel.h $(INC_DIR)/softspace_t4_jit.h $(INC_DIR)/softspace_crystal_slab.h
	@mkdir -p $(LIB_DIR)
	$(CXX) $(CXXFLAGS) $(SHARED_FLAGS) aquarius_c_sdk.cpp $(SUBSTRATE_OBJ) $(OPTICS_OBJ) $(TUNNEL_OBJ) $(T4_JIT_OBJ) $(CRYSTAL_SLAB_OBJ) $(OMP_LINK) -o $(SHARED_LIB)

$(EXAMPLE_BIN): ../examples/native_c_app.c $(SHARED_LIB) $(INC_DIR)/aquarius.h
	@mkdir -p $(BIN_DIR)
	$(CC) $(CFLAGS) ../examples/native_c_app.c $(APP_LDFLAGS) -o $(EXAMPLE_BIN)

# `make seal-test` builds and runs the incremental-seal checks and its timing against the ordered chain.
# Add OPENMP=1 for the parallel seal/verify paths.
seal-test: softspace_incremental_seal_test.c softspace_universal_substrate.c $(INC_DIR)/softspace_universal_substrate.h
	@mkdir -p $(BIN_DIR)
	$(CC) $(CFLAGS) softspace_incremental_seal_test.c softspace_universal_substrate.c $(OMP_LINK) -lm -o $(BIN_DIR)/seal_test
	$(BIN_DIR)/seal_test

# `make tunnel-test` builds and runs the Highwayman quartet, RCU blackboard, and GPU<->CPU tunnel parity checks.
tunnel-test: softspace_highwayman_tunnel.c $(INC_DIR)/softspace_highwayman_tunnel.h
	@mkdir -p $(BIN_DIR)
	$(CC) $(CFLAGS) -DSS_TUNNEL_CPU_EMULATE_TEST softspace_highwayman_tunnel.c -o $(BIN_DIR)/tunnel_test
	$(BIN_DIR)/tunnel_test

# `make t4-test` builds and runs the T4 W^X JIT parity, V_BAD unfold, and paired speedup vs cc -O3 checks.
t4-test: softspace_t4_jit.c $(INC_DIR)/softspace_t4_jit.h
	@mkdir -p $(BIN_DIR)
	$(CC) $(CFLAGS) -DSS_T4_JIT_TEST_MAIN softspace_t4_jit.c $(DL_LDFLAGS) -o $(BIN_DIR)/t4_test
	$(BIN_DIR)/t4_test

# `make pyro-test` builds and runs the Continuum Pyro + Mode 4 Planck RTE analytical oracles and proof renders.
pyro-test: softspace_world_pyro_test.c softspace_world_pyro.c $(INC_DIR)/softspace_world_pyro.h
	@mkdir -p $(BIN_DIR) /tmp/pyro-proofs
	$(CC) $(CFLAGS) $(OPTICS_FP) softspace_world_pyro_test.c softspace_world_pyro.c -lm -o $(BIN_DIR)/pyro_test
	$(BIN_DIR)/pyro_test

clean:
	rm -f $(LIB_DIR)/libaquarius.dylib $(LIB_DIR)/libaquarius.so $(SUBSTRATE_OBJ) $(OPTICS_OBJ) $(TUNNEL_OBJ) $(T4_JIT_OBJ) $(CRYSTAL_SLAB_OBJ) $(EXAMPLE_BIN) $(BIN_DIR)/seal_test $(BIN_DIR)/tunnel_test $(BIN_DIR)/t4_test $(BIN_DIR)/pyro_test $(BIN_DIR)/softspace_laws_test
