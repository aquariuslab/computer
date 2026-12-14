#include <stdio.h>

#define WCL_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t wcl_t_rng = 0x510E527FADE682D1u;
static uint32_t wcl_t_u32(void)
{
    uint64_t z = (wcl_t_rng += 0x9E3779B97F4A7C15u);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9u;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBu;
    return (uint32_t)((z ^ (z >> 31)) >> 32);
}

int main(void)
{
    wcl_cavity w, snap;
    int64_t u0[WCL_MAX_N][WCL_MAX_N];
    double worst_mode_err = 0.0, worst_e_rel = 0.0;
    int modes_tested = 0, total_steps = 0;

    WCL_CHECK(wcl_selfcheck() == 0);

    /* 1. Analytical eigenmode verification: initialize exact discrete standing mode (kx, ky) and
     *    compare against A * sin(pi kx x / Lx) * sin(pi ky y / Ly) * cos(omega * t) over 400 steps! */
    for (int kx = 1; kx <= 3; kx++) {
        for (int ky = 1; ky <= 3; ky++) {
            int nx = 14, ny = 14, c2 = 32 + 12 * (kx + ky);
            WCL_CHECK(wcl_init(&w, nx, ny, c2) == 0);
            memset(u0, 0, sizeof(u0));
            for (int y = 1; y < ny - 1; y++)
                for (int x = 1; x < nx - 1; x++)
                    u0[y][x] = (int64_t)llround((double)WCL_SCALE * sin(WCL_PI * kx * x / (double)(nx - 1)) * sin(WCL_PI * ky * y / (double)(ny - 1)));
            WCL_CHECK(wcl_set_standing(&w, u0) == 0);
            snap = w;
            double e0 = wcl_energy(&w);
            double om = wcl_dispersion_omega(nx, ny, c2, kx, ky);
            for (int step = 1; step <= 400; step++) {
                WCL_CHECK(wcl_step(&w) == 0);
                total_steps++;
                double amp = cos(om * (double)step);
                for (int y = 1; y < ny - 1; y++)
                    for (int x = 1; x < nx - 1; x++) {
                        double exact = amp * sin(WCL_PI * kx * x / (double)(nx - 1)) * sin(WCL_PI * ky * y / (double)(ny - 1));
                        double got = (double)w.cur[y][x] / (double)WCL_SCALE;
                        double err = fabs(got - exact);
                        if (err > worst_mode_err) worst_mode_err = err;
                    }
                double erel = fabs(wcl_energy(&w) - e0) / e0;
                if (erel > worst_e_rel) worst_e_rel = erel;
            }
            /* Exact bit-for-bit reverse across 400 steps */
            wcl_swap(&w);
            for (int step = 0; step < 400; step++) { WCL_CHECK(wcl_step(&w) == 0); total_steps++; }
            wcl_swap(&w);
            WCL_CHECK(memcmp(&snap, &w, sizeof(w)) == 0);
            modes_tested++;
        }
    }
    WCL_CHECK(worst_mode_err < 1e-4 && worst_e_rel < 1e-4);

    /* 2. 25 random broadband excitations (up to 20x20 cavity): bit-exact 300-step round trips. */
    for (int trial = 0; trial < 25; trial++) {
        int nx = 10 + (trial % 10), ny = 10 + ((trial * 3) % 10), c2 = 8 + (int)(wcl_t_u32() % 116u);
        WCL_CHECK(wcl_init(&w, nx, ny, c2) == 0);
        memset(u0, 0, sizeof(u0));
        for (int y = 1; y < ny - 1; y++)
            for (int x = 1; x < nx - 1; x++)
                u0[y][x] = (int64_t)((int)(wcl_t_u32() % 200001u) - 100000);
        WCL_CHECK(wcl_set_standing(&w, u0) == 0);
        snap = w;
        for (int s = 0; s < 300; s++) { WCL_CHECK(wcl_step(&w) == 0); total_steps++; }
        wcl_swap(&w);
        for (int s = 0; s < 300; s++) { WCL_CHECK(wcl_step(&w) == 0); total_steps++; }
        wcl_swap(&w);
        WCL_CHECK(memcmp(&snap, &w, sizeof(w)) == 0);
    }

    /* 3. negative_control: CFL violation c2_num > 128 refused; 1-LSB perturbation at turnaround breaks exact return. */
    WCL_CHECK(wcl_init(&w, 12, 12, 129) == -1 && wcl_init(&w, 12, 12, 0) == -1);
    WCL_CHECK(wcl_init(&w, 12, 12, 64) == 0);
    wcl_set_standing(&w, u0);
    snap = w;
    for (int s = 0; s < 100; s++) WCL_CHECK(wcl_step(&w) == 0);
    w.cur[5][5] += 1;
    wcl_swap(&w);
    for (int s = 0; s < 100; s++) WCL_CHECK(wcl_step(&w) == 0);
    wcl_swap(&w);
    WCL_CHECK(memcmp(&snap, &w, sizeof(w)) != 0);

    /* 4. Composition port checks. */
    double px[32], y1[WCL_PORT_K], y2[WCL_PORT_K];
    for (int t = 0; t < 20; t++) {
        for (int i = 0; i < 32; i++) px[i] = (double)((int)(wcl_t_u32() % 2001u) - 1000) / 1000.0;
        WCL_CHECK(wcl_port(px, 32, y1, WCL_PORT_K) == WCL_PORT_K && wcl_port(px, 32, y2, WCL_PORT_K) == WCL_PORT_K);
        for (int i = 0; i < WCL_PORT_K; i++) WCL_CHECK(y1[i] == y2[i] && isfinite(y1[i]) && fabs(y1[i]) <= 1e9);
        WCL_CHECK(y1[4] == 1.0 && y1[5] > 0.0);
    }
    WCL_CHECK(wcl_port(px, 2, y1, 3) == 3 && wcl_port(NULL, 2, y1, 3) == -1 && wcl_port(px, 0, y1, 3) == -1);

    printf("wave-cavity: %d standing modes match exact discrete dispersion to %.2e (symplectic energy drift %.2e), 34 bit-exact round trips over %d steps, CFL>0.5 and altered turnaround refused PASS\n",
           modes_tested, worst_mode_err, worst_e_rel, total_steps);
    return 0;
}
