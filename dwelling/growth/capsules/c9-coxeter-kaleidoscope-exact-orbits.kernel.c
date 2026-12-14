/* c9-coxeter-kaleidoscope-exact-orbits: finite Coxeter reflection groups, Weyl chambers and orbits.
 *
 * A finite Coxeter system (W, S) acts by Euclidean reflections across unit simple roots alpha_i
 * with Gram entries alpha_i . alpha_j = -cos(pi / m_ij). Supported finite families:
 *   CKO_I2 (dihedral I_2(m), dim 2, |W| = 2m), CKO_A3 (tetrahedral, dim 3, |W| = 24),
 *   CKO_B3 (octahedral, dim 3, |W| = 48), CKO_H3 (icosahedral, dim 3, |W| = 120),
 *   CKO_B4 (hyperoctahedral, dim 4, |W| = 384).
 * Folding any vector iteratively across simple roots with v . alpha_i < 0 terminates in the unique
 * dominant Weyl chamber representative in minimal Bruhat word length, while BFS enumerates exact
 * finite orbits without duplication. */

#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <math.h>

#define CKO_PI 3.14159265358979323846264338327950288
#define CKO_MAX_DIM 4
#define CKO_MAX_ORBIT 512
#define CKO_PORT_K 8

enum {
    CKO_I2 = 0,
    CKO_A3 = 1,
    CKO_B3 = 2,
    CKO_H3 = 3,
    CKO_B4 = 4
};

typedef struct {
    int family;
    int dim;
    int param; /* m for I_2(m), else 0 */
    int expected_order;
    int m[CKO_MAX_DIM][CKO_MAX_DIM];
    double roots[CKO_MAX_DIM][CKO_MAX_DIM]; /* unit simple roots */
} cko_group;

static double cko_dot(int d, const double *a, const double *b)
{
    double s = 0.0;
    for (int i = 0; i < d; i++) s += a[i] * b[i];
    return s;
}

static void cko_norm(int d, double *v)
{
    double n = sqrt(cko_dot(d, v, v));
    if (n > 0.0) for (int i = 0; i < d; i++) v[i] /= n;
}

/* Builds unit simple roots from the Coxeter matrix via Cholesky factorization of the Gram matrix
 * G_ij = -cos(pi / m_ij) (with G_ii = 1). Returns 0 if positive definite, -1 otherwise. */
int cko_init_from_matrix(cko_group *g, int dim, const int m[CKO_MAX_DIM][CKO_MAX_DIM])
{
    double gram[CKO_MAX_DIM][CKO_MAX_DIM];
    if (!g || !m || dim < 2 || dim > CKO_MAX_DIM) return -1;
    memset(g, 0, sizeof(*g));
    g->dim = dim;
    for (int i = 0; i < dim; i++) {
        if (m[i][i] != 1) return -1;
        for (int j = 0; j < dim; j++) {
            if (m[i][j] != m[j][i] || (i != j && m[i][j] < 2)) return -1;
            g->m[i][j] = m[i][j];
            gram[i][j] = (i == j) ? 1.0 : -cos(CKO_PI / (double)m[i][j]);
        }
    }
    for (int i = 0; i < dim; i++) {
        for (int j = 0; j <= i; j++) {
            double s = gram[i][j];
            for (int k = 0; k < j; k++) s -= g->roots[i][k] * g->roots[j][k];
            if (i == j) {
                if (!(s > 1e-12)) return -1;
                g->roots[i][j] = sqrt(s);
            } else {
                g->roots[i][j] = s / g->roots[j][j];
            }
        }
        cko_norm(dim, g->roots[i]);
    }
    return 0;
}

int cko_init(cko_group *g, int family, int param)
{
    int m[CKO_MAX_DIM][CKO_MAX_DIM];
    int dim = 0, order = 0;
    if (!g) return -1;
    for (int i = 0; i < CKO_MAX_DIM; i++)
        for (int j = 0; j < CKO_MAX_DIM; j++) m[i][j] = (i == j) ? 1 : 2;
    if (family == CKO_I2) {
        if (param < 2 || param > 32) return -1;
        dim = 2; order = 2 * param; m[0][1] = m[1][0] = param;
    } else if (family == CKO_A3) {
        dim = 3; order = 24; m[0][1] = m[1][0] = 3; m[1][2] = m[2][1] = 3;
    } else if (family == CKO_B3) {
        dim = 3; order = 48; m[0][1] = m[1][0] = 4; m[1][2] = m[2][1] = 3;
    } else if (family == CKO_H3) {
        dim = 3; order = 120; m[0][1] = m[1][0] = 5; m[1][2] = m[2][1] = 3;
    } else if (family == CKO_B4) {
        dim = 4; order = 384; m[0][1] = m[1][0] = 4; m[1][2] = m[2][1] = 3; m[2][3] = m[3][2] = 3;
    } else {
        return -1;
    }
    if (cko_init_from_matrix(g, dim, m) != 0) return -1;
    g->family = family;
    g->param = (family == CKO_I2) ? param : 0;
    g->expected_order = order;
    return 0;
}

/* Reflects vector v across simple root s (in-place allowed). */
int cko_reflect(const cko_group *g, int s, const double *in, double *out)
{
    if (!g || !in || !out || s < 0 || s >= g->dim) return -1;
    double pr = 2.0 * cko_dot(g->dim, in, g->roots[s]);
    for (int i = 0; i < g->dim; i++) out[i] = in[i] - pr * g->roots[s][i];
    return 0;
}

/* Verifies (s_i s_j)^{m_ij} = I on the standard basis and s_i^2 = I. Returns 0 or error code. */
int cko_verify_relations(const cko_group *g, double tol)
{
    if (!g || g->dim < 2 || g->dim > CKO_MAX_DIM || !(tol > 0.0)) return 1;
    for (int i = 0; i < g->dim; i++) {
        for (int j = i; j < g->dim; j++) {
            int ord = g->m[i][j];
            if (ord < 1 || ord > 64) return 2;
            for (int e = 0; e < g->dim; e++) {
                double v[CKO_MAX_DIM] = { 0.0, 0.0, 0.0, 0.0 };
                v[e] = 1.0;
                if (i == j) {
                    cko_reflect(g, i, v, v);
                    cko_reflect(g, i, v, v);
                } else {
                    for (int k = 0; k < ord; k++) {
                        cko_reflect(g, j, v, v);
                        cko_reflect(g, i, v, v);
                    }
                }
                for (int c = 0; c < g->dim; c++) {
                    double want = (c == e) ? 1.0 : 0.0;
                    if (fabs(v[c] - want) > tol) return 3;
                }
            }
        }
    }
    return 0;
}

/* Folds v into the dominant Weyl chamber (v . alpha_s >= -1e-12 for all s).
 * Records the sequence of generator reflections (reversed word carries dominant -> v) if word != NULL.
 * Returns number of reflections applied, or -1 on error / non-convergence. */
int cko_fold(const cko_group *g, const double *v_in, double *v_dom, int *word, int max_word)
{
    if (!g || !v_in || !v_dom) return -1;
    double v[CKO_MAX_DIM];
    for (int i = 0; i < g->dim; i++) v[i] = v_in[i];
    int steps = 0;
    for (int iter = 0; iter < 512; iter++) {
        int worst = -1;
        double min_d = -1e-12;
        for (int s = 0; s < g->dim; s++) {
            double d = cko_dot(g->dim, v, g->roots[s]);
            if (d < min_d) { min_d = d; worst = s; }
        }
        if (worst < 0) break;
        cko_reflect(g, worst, v, v);
        if (word && steps < max_word) word[steps] = worst;
        steps++;
        if (steps >= 512) return -1;
    }
    for (int i = 0; i < g->dim; i++) v_dom[i] = v[i];
    return steps;
}

/* Exact finite BFS orbit enumeration of seed under W, merging points within tol.
 * Returns orbit cardinality, or -1 if capacity exceeded or invalid arguments. */
int cko_orbit(const cko_group *g, const double *seed, double tol, double out[][CKO_MAX_DIM], int cap)
{
    if (!g || !seed || !out || cap < 1 || cap > CKO_MAX_ORBIT || !(tol > 0.0)) return -1;
    for (int i = 0; i < g->dim; i++) out[0][i] = seed[i];
    int head = 0, count = 1;
    while (head < count) {
        for (int s = 0; s < g->dim; s++) {
            double cand[CKO_MAX_DIM];
            cko_reflect(g, s, out[head], cand);
            int dup = 0;
            for (int k = 0; k < count && !dup; k++) {
                double d2 = 0.0;
                for (int c = 0; c < g->dim; c++) { double df = cand[c] - out[k][c]; d2 += df * df; }
                if (d2 <= tol * tol) dup = 1;
            }
            if (!dup) {
                if (count >= cap) return -1;
                for (int c = 0; c < g->dim; c++) out[count][c] = cand[c];
                count++;
            }
        }
        head++;
    }
    return count;
}

int cko_selfcheck(void)
{
    static double orb[CKO_MAX_ORBIT][CKO_MAX_DIM];
    static const double gen[4] = { 0.31, 0.57, 0.73, 0.19 };
    cko_group g;
    double dom[CKO_MAX_DIM], dom2[CKO_MAX_DIM];
    int fams[5] = { CKO_I2, CKO_A3, CKO_B3, CKO_H3, CKO_B4 };
    int params[5] = { 8, 0, 0, 0, 0 };
    for (int k = 0; k < 5; k++) {
        if (cko_init(&g, fams[k], params[k]) != 0) return 1 + k;
        if (cko_verify_relations(&g, 1e-11) != 0) return 10 + k;
        int n = cko_orbit(&g, gen, 1e-7, orb, CKO_MAX_ORBIT);
        if (n != g.expected_order) return 20 + k;
        int steps = cko_fold(&g, gen, dom, NULL, 0);
        if (steps < 0) return 30 + k;
        if (cko_fold(&g, orb[n - 1], dom2, NULL, 0) < 0) return 40 + k;
        for (int c = 0; c < g.dim; c++) if (fabs(dom[c] - dom2[c]) > 1e-9) return 50 + k;
    }
    /* Infinite affine triangle group m=(3,3,3) is positive semidefinite and must be refused. */
    int aff[CKO_MAX_DIM][CKO_MAX_DIM] = { {1,3,3,2}, {3,1,3,2}, {3,3,1,2}, {2,2,2,1} };
    if (cko_init_from_matrix(&g, 3, aff) != -1) return 60;
    return 0;
}

/* Port: the excitation selects a Coxeter family and generic point, computes exact orbit size and
 * dominant chamber folding length, verifying Weyl uniqueness.
 * y = { family, dim, expected_order, orbit_size, fold_steps, quantized_norm, quantized_dom0, quantized_dom1 }. */
int cko_port(const double *x, int n, double *y, int m)
{
    static double orb[CKO_MAX_ORBIT][CKO_MAX_DIM];
    cko_group g;
    uint64_t s = 0x636B6F5F706F7274u;
    if (!x || !y || n < 1 || m < 1) return -1;
    for (int i = 0; i < n; i++) {
        if (!isfinite(x[i]) || fabs(x[i]) > 1e9) return -1;
        s = (s ^ (uint64_t)llround(ldexp(x[i], 16))) * 0xBF58476D1CE4E5B9u;
        s ^= s >> 31;
    }
    int pick = (int)(s % 5u);
    int fam = pick, param = (pick == CKO_I2) ? (4 + (int)((s >> 8) % 9u)) : 0;
    if (cko_init(&g, fam, param) != 0) return -2;
    double pt[CKO_MAX_DIM], dom[CKO_MAX_DIM], dom2[CKO_MAX_DIM];
    /* Generic positive irrational-offset coordinates avoiding reflection hyperplanes */
    static const double off[4] = { 0.173205, 0.223606, 0.264575, 0.331662 };
    for (int c = 0; c < g.dim; c++) {
        s = s * 0x5851F42D4C957F2Du + 0x14057B7EF767814Fu;
        double sign = ((s >> 63) & 1u) ? -1.0 : 1.0;
        pt[c] = sign * (1.0 + (double)((s >> 40) & 0xFFu) / 256.0 + off[c]);
    }
    int ord = cko_orbit(&g, pt, 1e-6, orb, CKO_MAX_ORBIT);
    int steps = cko_fold(&g, pt, dom, NULL, 0);
    if (ord != g.expected_order || steps < 0) return -2;
    if (cko_fold(&g, orb[ord / 2], dom2, NULL, 0) < 0) return -2;
    for (int c = 0; c < g.dim; c++) if (fabs(dom[c] - dom2[c]) > 1e-8) return -2;
    double nrm = sqrt(cko_dot(g.dim, dom, dom));
    double out[CKO_PORT_K] = {
        (double)fam, (double)g.dim, (double)g.expected_order, (double)ord, (double)steps,
        floor(nrm * 1024.0 + 0.5), floor(dom[0] * 1024.0 + 0.5), floor(dom[1] * 1024.0 + 0.5)
    };
    int k = m < CKO_PORT_K ? m : CKO_PORT_K;
    for (int i = 0; i < k; i++) y[i] = out[i];
    return k;
}
