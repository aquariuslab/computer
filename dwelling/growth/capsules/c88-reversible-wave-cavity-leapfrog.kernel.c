/* c88-reversible-wave-cavity-leapfrog: bit-reversible integer-lattice 2D wave cavity integrator.
 *
 * A 2D scalar wave field u[y][x] lives on an integer lattice (scale 2^20) with Dirichlet zero
 * walls at two time levels (prev, cur). One leapfrog step applies
 *   next = 2 * cur - prev + round((c2_num * laplacian(cur)) / 256)
 * where laplacian(cur) = cur[y-1][x] + cur[y+1][x] + cur[y][x-1] + cur[y][x+1] - 4 * cur[y][x].
 * Because next + prev = 2 * cur + F(cur) is symmetric in (prev, next), swapping the two time
 * levels and stepping retraces every lattice integer bit for bit with zero drift.
 * The CFL stability threshold in 2D is c^2 <= 1/2 (c2_num <= 128); values above 128 are refused. */

#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <math.h>

#define WCL_PI 3.14159265358979323846264338327950288
#define WCL_MAX_N 24
#define WCL_SCALE 1048576   /* 2^20 lattice units per unit amplitude */
#define WCL_PORT_K 8

typedef struct {
    int nx, ny;
    int c2_num;             /* c^2 = c2_num / 256, must satisfy 1 <= c2_num <= 128 (CFL <= 0.5) */
    int64_t prev[WCL_MAX_N][WCL_MAX_N];
    int64_t cur[WCL_MAX_N][WCL_MAX_N];
} wcl_cavity;

static int64_t wcl_round_div256(int64_t v)
{
    return v >= 0 ? (v + 128) / 256 : -((-v + 128) / 256);
}

int wcl_init(wcl_cavity *w, int nx, int ny, int c2_num)
{
    if (!w || nx < 3 || ny < 3 || nx > WCL_MAX_N || ny > WCL_MAX_N || c2_num < 1 || c2_num > 128) return -1;
    memset(w, 0, sizeof(*w));
    w->nx = nx;
    w->ny = ny;
    w->c2_num = c2_num;
    return 0;
}

/* Sets initial displacement u(x,y,0) = u0 and velocity du/dt = 0 (time-symmetric start using
 * u^{-1} = u^0 + F(u^0)/2 so u^1 = u^{-1}). Interior cells only; boundary stays 0. */
int wcl_set_standing(wcl_cavity *w, const int64_t u0[WCL_MAX_N][WCL_MAX_N])
{
    if (!w || !u0 || w->nx < 3 || w->ny < 3) return -1;
    memset(w->cur, 0, sizeof(w->cur));
    memset(w->prev, 0, sizeof(w->prev));
    for (int y = 1; y < w->ny - 1; y++)
        for (int x = 1; x < w->nx - 1; x++) w->cur[y][x] = u0[y][x];
    for (int y = 1; y < w->ny - 1; y++)
        for (int x = 1; x < w->nx - 1; x++) {
            int64_t lap = w->cur[y - 1][x] + w->cur[y + 1][x] + w->cur[y][x - 1] + w->cur[y][x + 1] - 4 * w->cur[y][x];
            w->prev[y][x] = w->cur[y][x] + wcl_round_div256((int64_t)w->c2_num * lap) / 2;
        }
    return 0;
}

/* Advances the wave cavity by one reversible integer leapfrog step. */
int wcl_step(wcl_cavity *w)
{
    int64_t next[WCL_MAX_N][WCL_MAX_N];
    if (!w || w->nx < 3 || w->ny < 3 || w->c2_num < 1 || w->c2_num > 128) return -1;
    memset(next, 0, sizeof(next));
    for (int y = 1; y < w->ny - 1; y++)
        for (int x = 1; x < w->nx - 1; x++) {
            int64_t lap = w->cur[y - 1][x] + w->cur[y + 1][x] + w->cur[y][x - 1] + w->cur[y][x + 1] - 4 * w->cur[y][x];
            int64_t force = wcl_round_div256((int64_t)w->c2_num * lap);
            next[y][x] = 2 * w->cur[y][x] - w->prev[y][x] + force;
        }
    memcpy(w->prev, w->cur, sizeof(w->prev));
    memcpy(w->cur, next, sizeof(w->cur));
    return 0;
}

/* Exchanges time levels (prev <-> cur) so subsequent wcl_step calls run time backward bit for bit. */
void wcl_swap(wcl_cavity *w)
{
    if (!w) return;
    for (int y = 0; y < w->ny; y++)
        for (int x = 0; x < w->nx; x++) {
            int64_t t = w->prev[y][x];
            w->prev[y][x] = w->cur[y][x];
            w->cur[y][x] = t;
        }
}

/* Discrete symplectic energy H = 0.5 * sum (u^n - u^{n-1})^2 + 0.5 * c^2 * sum_{edges} (u_i^n u_j^{n-1} ...)
 * Using the exact discrete leapfrog invariant:
 *   H = sum (u^n - u^{n-1})^2 + c^2 * sum_{interior edges (p,q)} (u_p^n - u_q^n)(u_p^{n-1} - u_q^{n-1})
 * normalized by WCL_SCALE^2. */
double wcl_energy(const wcl_cavity *w)
{
    if (!w || w->nx < 3 || w->ny < 3) return -1.0;
    double c2 = (double)w->c2_num / 256.0;
    double inv = 1.0 / (double)WCL_SCALE;
    double ke = 0.0, pe = 0.0;
    for (int y = 1; y < w->ny - 1; y++)
        for (int x = 1; x < w->nx - 1; x++) {
            double du = (double)(w->cur[y][x] - w->prev[y][x]) * inv;
            ke += du * du;
        }
    for (int y = 0; y < w->ny; y++)
        for (int x = 0; x < w->nx; x++) {
            if (x + 1 < w->nx) {
                double dx1 = (double)(w->cur[y][x + 1] - w->cur[y][x]) * inv;
                double dx0 = (double)(w->prev[y][x + 1] - w->prev[y][x]) * inv;
                pe += dx1 * dx0;
            }
            if (y + 1 < w->ny) {
                double dy1 = (double)(w->cur[y + 1][x] - w->cur[y][x]) * inv;
                double dy0 = (double)(w->prev[y + 1][x] - w->prev[y][x]) * inv;
                pe += dy1 * dy0;
            }
        }
    return 0.5 * (ke + c2 * pe);
}

/* Exact discrete dispersion eigenfrequency omega (radians per step) for mode (kx, ky). */
double wcl_dispersion_omega(int nx, int ny, int c2_num, int kx, int ky)
{
    double sx = sin(WCL_PI * (double)kx / (2.0 * (double)(nx - 1)));
    double sy = sin(WCL_PI * (double)ky / (2.0 * (double)(ny - 1)));
    double arg = sqrt(((double)c2_num / 256.0) * (sx * sx + sy * sy));
    if (arg > 1.0) arg = 1.0;
    return 2.0 * asin(arg);
}

int wcl_selfcheck(void)
{
    wcl_cavity w, snap;
    int64_t u0[WCL_MAX_N][WCL_MAX_N];
    if (wcl_init(&w, 12, 12, 129) != -1 || wcl_init(&w, 2, 12, 64) != -1) return 1;
    if (wcl_init(&w, 12, 12, 64) != 0) return 2;
    memset(u0, 0, sizeof(u0));
    for (int y = 1; y < 11; y++)
        for (int x = 1; x < 11; x++)
            u0[y][x] = (int64_t)llround((double)WCL_SCALE * sin(WCL_PI * x / 11.0) * sin(WCL_PI * y / 11.0));
    if (wcl_set_standing(&w, u0) != 0) return 3;
    snap = w;
    double e0 = wcl_energy(&w);
    for (int t = 0; t < 200; t++) if (wcl_step(&w) != 0) return 4;
    double e1 = wcl_energy(&w);
    if (!(e0 > 0.1) || fabs(e1 - e0) / e0 > 1e-4) return 5;
    wcl_swap(&w);
    for (int t = 0; t < 200; t++) if (wcl_step(&w) != 0) return 6;
    wcl_swap(&w);
    if (memcmp(&snap, &w, sizeof(w)) != 0) return 7;
    return 0;
}

/* Port: the excitation seeds a mode superposition (kx, ky) in a 10x10 cavity, steps 128 steps
 * forward and 128 backward, asserting exact bit-for-bit restoration and bounded symplectic energy.
 * y = { nx, ny, c2_num, steps, exact_return, q_energy0, q_energy1, center_after_forward }. */
int wcl_port(const double *x, int n, double *y, int m)
{
    wcl_cavity w, snap;
    int64_t u0[WCL_MAX_N][WCL_MAX_N];
    uint64_t s = 0x77636C5F706F7274u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 31;
    }
    int c2 = 16 + (int)(s % 96u);
    int kx = 1 + (int)((s >> 8) % 3u);
    int ky = 1 + (int)((s >> 12) % 3u);
    if (wcl_init(&w, 10, 10, c2) != 0) return -2;
    memset(u0, 0, sizeof(u0));
    for (int j = 1; j < 9; j++)
        for (int i = 1; i < 9; i++) {
            double v = sin(WCL_PI * (double)(kx * i) / 9.0) * sin(WCL_PI * (double)(ky * j) / 9.0);
            u0[j][i] = (int64_t)llround((double)WCL_SCALE * v);
        }
    wcl_set_standing(&w, u0);
    snap = w;
    double e0 = wcl_energy(&w);
    for (int t = 0; t < 128; t++) if (wcl_step(&w) != 0) return -2;
    double e1 = wcl_energy(&w);
    int64_t center = w.cur[5][5];
    wcl_swap(&w);
    for (int t = 0; t < 128; t++) if (wcl_step(&w) != 0) return -2;
    wcl_swap(&w);
    if (memcmp(&snap, &w, sizeof(w)) != 0) return -2;
    if (fabs(e1 - e0) / (e0 + 1e-12) > 1e-3) return -2;
    double out[WCL_PORT_K] = {
        10.0, 10.0, (double)c2, 128.0, 1.0,
        floor(e0 * 1024.0 + 0.5), floor(e1 * 1024.0 + 0.5), (double)center
    };
    int k = m < WCL_PORT_K ? m : WCL_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
