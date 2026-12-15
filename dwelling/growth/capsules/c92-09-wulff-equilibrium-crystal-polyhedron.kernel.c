/* c92-09 Wulff equilibrium crystal W = {x : n_i.x <= gamma_i}, built by exact half-space vertex
 * enumeration with plane-incidence masks, angular facet polygons and a tetrahedral fan (areas,
 * volume, second moments).  Invariants: closure sum A_i n_i = 0, Euler V - E + F = 2, the virial
 * sum gamma_i A_i = 3V, and Wulff's theorem (Minkowski's first inequality).
 * Pure C11, no I/O, no heap; every file-scope name carries wlf_/WLF_. */
#ifndef WLF_KERNEL_C
#define WLF_KERNEL_C

#include <math.h>
#include <string.h>

#define WLF_MAXF 32
#define WLF_MAXV 160
#define WLF_MAXK 40
#define WLF_NOUT 12

/* Jacobi eigenvalues of a symmetric 3x3 matrix (ascending in ev). */
static void wlf_eig3(const double *m9, double *ev)
{
    double a[3][3] = {{m9[0], m9[1], m9[2]}, {m9[3], m9[4], m9[5]}, {m9[6], m9[7], m9[8]}};
    for (int sweep = 0; sweep < 50; sweep++) {
        double off = fabs(a[0][1]) + fabs(a[0][2]) + fabs(a[1][2]);
        if (off < 1e-300 + 1e-17 * (fabs(a[0][0]) + fabs(a[1][1]) + fabs(a[2][2]))) break;
        for (int p = 0; p < 2; p++)
            for (int q = p + 1; q < 3; q++) {
                if (a[p][q] == 0.0) continue;
                double th = 0.5 * (a[q][q] - a[p][p]) / a[p][q];
                double t = (th >= 0.0 ? 1.0 : -1.0) / (fabs(th) + sqrt(th * th + 1.0));
                double c = 1.0 / sqrt(t * t + 1.0), s = t * c;
                for (int k = 0; k < 3; k++) {
                    double akp = a[k][p], akq = a[k][q];
                    a[k][p] = c * akp - s * akq;
                    a[k][q] = s * akp + c * akq;
                }
                for (int k = 0; k < 3; k++) {
                    double apk = a[p][k], aqk = a[q][k];
                    a[p][k] = c * apk - s * aqk;
                    a[q][k] = s * apk + c * aqk;
                }
            }
    }
    double e[3] = {a[0][0], a[1][1], a[2][2]};
    for (int i = 0; i < 3; i++)
        for (int j = i + 1; j < 3; j++)
            if (e[j] < e[i]) {
                double t = e[i];
                e[i] = e[j];
                e[j] = t;
            }
    memcpy(ev, e, sizeof e);
}

/* Wulff shape of nf facets: nrm (nf x 3, unit), gam (nf, > 0).  area[nf] receives facet areas.
 * out[12] = {V (tetrahedral fan from the vertices), sum gamma A, nvert, nedge, nface, |sum A n|,
 * s0, s1, s2 (principal RMS extents, ascending), (1/3) sum gamma A, |centroid|, euler}.  Returns 0, or -1 for invalid input or an
 * unbounded / degenerate shape (normals that do not positively span R^3 fail closure). */
int wlf_shape(int nf, const double *nrm, const double *gam, double *area, double *out)
{
    if (!nrm || !gam || !area || !out || nf < 4 || nf > WLF_MAXF) return -1;
    memset(out, 0, WLF_NOUT * sizeof(double));
    double sc = 0.0;
    for (int i = 0; i < nf; i++) {
        area[i] = 0.0;
        double nn = nrm[3 * i] * nrm[3 * i] + nrm[3 * i + 1] * nrm[3 * i + 1] + nrm[3 * i + 2] * nrm[3 * i + 2];
        if (!(gam[i] > 0.0) || !isfinite(gam[i]) || !(fabs(nn - 1.0) < 1e-9)) return -1;
        sc = gam[i] > sc ? gam[i] : sc;
    }
    double vx[WLF_MAXV][3] = {{0.0}}, tol = 1e-12 * sc;
    unsigned long vm[WLF_MAXV] = {0}; /* plane-incidence masks: merges union them, so topology is exact */
    int nv = 0;
    for (int i = 0; i < nf; i++)
        for (int j = i + 1; j < nf; j++)
            for (int k = j + 1; k < nf; k++) {
                const double *a = nrm + 3 * i, *b = nrm + 3 * j, *c = nrm + 3 * k;
                double bc[3] = {b[1] * c[2] - b[2] * c[1], b[2] * c[0] - b[0] * c[2], b[0] * c[1] - b[1] * c[0]};
                double ca[3] = {c[1] * a[2] - c[2] * a[1], c[2] * a[0] - c[0] * a[2], c[0] * a[1] - c[1] * a[0]};
                double ab[3] = {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]};
                double det = a[0] * bc[0] + a[1] * bc[1] + a[2] * bc[2];
                if (fabs(det) < 1e-10) continue;
                double v[3] = {0.0, 0.0, 0.0};
                for (int d = 0; d < 3; d++) v[d] = (gam[i] * bc[d] + gam[j] * ca[d] + gam[k] * ab[d]) / det;
                int ok = 1, u = 0;
                for (int l = 0; l < nf && ok; l++) ok = nrm[3 * l] * v[0] + nrm[3 * l + 1] * v[1] + nrm[3 * l + 2] * v[2] <= gam[l] + tol;
                if (!ok) continue;
                while (u < nv && fabs(vx[u][0] - v[0]) + fabs(vx[u][1] - v[1]) + fabs(vx[u][2] - v[2]) >= 1e-10 * sc) u++;
                if (u == nv) {
                    if (nv == WLF_MAXV) return -1;
                    memcpy(vx[nv++], v, sizeof v);
                }
                vm[u] |= (1UL << i) | (1UL << j) | (1UL << k);
            }
    if (nv < 4) return -1;
    double vol = 0.0, es = 0.0, cl[3] = {0.0, 0.0, 0.0}, mm[9] = {0.0}, mu[3] = {0.0, 0.0, 0.0}, tv = 0.0;
    int ne2 = 0, nface = 0;
    for (int i = 0; i < nf; i++) {
        int idx[WLF_MAXK] = {0}, k = 0;
        const double *n = nrm + 3 * i;
        for (int u = 0; u < nv; u++)
            if (((vm[u] >> i) & 1UL) && k < WLF_MAXK) idx[k++] = u;
        if (k < 3) continue;
        double c[3] = {0.0, 0.0, 0.0}, e1[3] = {0.0, 0.0, 0.0}, e2[3] = {0.0, 0.0, 0.0}, ang[WLF_MAXK] = {0.0};
        for (int u = 0; u < k; u++)
            for (int d = 0; d < 3; d++) c[d] += vx[idx[u]][d] / k;
        for (int d = 0; d < 3; d++) e1[d] = vx[idx[0]][d] - c[d];
        double l1 = sqrt(e1[0] * e1[0] + e1[1] * e1[1] + e1[2] * e1[2]);
        for (int d = 0; d < 3; d++) e1[d] /= l1;
        e2[0] = n[1] * e1[2] - n[2] * e1[1];
        e2[1] = n[2] * e1[0] - n[0] * e1[2];
        e2[2] = n[0] * e1[1] - n[1] * e1[0];
        for (int u = 0; u < k; u++) {
            double r[3] = {vx[idx[u]][0] - c[0], vx[idx[u]][1] - c[1], vx[idx[u]][2] - c[2]};
            ang[u] = atan2(r[0] * e2[0] + r[1] * e2[1] + r[2] * e2[2], r[0] * e1[0] + r[1] * e1[1] + r[2] * e1[2]);
        }
        for (int u = 1; u < k; u++)
            for (int w = u; w > 0 && ang[w] < ang[w - 1]; w--) {
                double ta = ang[w];
                ang[w] = ang[w - 1];
                ang[w - 1] = ta;
                int ti = idx[w];
                idx[w] = idx[w - 1];
                idx[w - 1] = ti;
            }
        double a2 = 0.0;
        for (int u = 0; u < k; u++) {
            const double *p = vx[idx[u]], *q = vx[idx[(u + 1) % k]];
            double cr[3] = {(p[1] - c[1]) * (q[2] - c[2]) - (p[2] - c[2]) * (q[1] - c[1]),
                            (p[2] - c[2]) * (q[0] - c[0]) - (p[0] - c[0]) * (q[2] - c[2]),
                            (p[0] - c[0]) * (q[1] - c[1]) - (p[1] - c[1]) * (q[0] - c[0])};
            a2 += cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2];
            double det = c[0] * (p[1] * q[2] - p[2] * q[1]) - c[1] * (p[0] * q[2] - p[2] * q[0]) + c[2] * (p[0] * q[1] - p[1] * q[0]);
            double s[3] = {c[0] + p[0] + q[0], c[1] + p[1] + q[1], c[2] + p[2] + q[2]};
            tv += det / 6.0;
            for (int d = 0; d < 3; d++) {
                mu[d] += det / 24.0 * s[d];
                for (int e = 0; e < 3; e++) mm[3 * d + e] += det / 120.0 * (c[d] * c[e] + p[d] * p[e] + q[d] * q[e] + s[d] * s[e]);
            }
        }
        area[i] = 0.5 * a2;
        if (area[i] <= 1e-14 * sc * sc) {
            area[i] = 0.0;
            continue;
        }
        nface++;
        ne2 += k;
        es += gam[i] * area[i];
        for (int d = 0; d < 3; d++) cl[d] += area[i] * n[d];
    }
    double atot = 0.0;
    vol = tv;
    for (int i = 0; i < nf; i++) atot += area[i];
    /* only a closed polytope satisfies Minkowski closure; an unbounded set is refused */
    if (!(vol > 0.0) || !(sqrt(cl[0] * cl[0] + cl[1] * cl[1] + cl[2] * cl[2]) <= 1e-9 * atot)) return -1;
    double ev[3] = {0.0, 0.0, 0.0}, cov[9] = {0.0};
    for (int d = 0; d < 3; d++)
        for (int e = 0; e < 3; e++) cov[3 * d + e] = mm[3 * d + e] / tv - mu[d] * mu[e] / (tv * tv);
    wlf_eig3(cov, ev);
    out[0] = vol;
    out[1] = es;
    out[2] = nv;
    out[3] = 0.5 * ne2;
    out[4] = nface;
    out[5] = sqrt(cl[0] * cl[0] + cl[1] * cl[1] + cl[2] * cl[2]);
    for (int d = 0; d < 3; d++) out[6 + d] = sqrt(ev[d] > 0.0 ? ev[d] : 0.0);
    out[9] = es / 3.0;
    out[10] = sqrt(mu[0] * mu[0] + mu[1] * mu[1] + mu[2] * mu[2]) / tv;
    out[11] = out[2] - out[3] + out[4];
    if (out[11] != 2.0) return -1; /* inconsistent topology (e.g. duplicated normals) */
    return 0;
}

/* The 26 cubic normals: 6 {100}, 12 {110}, 8 {111}.  Writes nrm (78) and returns 26. */
int wlf_cubic26(double *nrm)
{
    int f = 0;
    for (int a = 0; a < 3; a++)
        for (int s = -1; s <= 1; s += 2) {
            double v[3] = {0.0, 0.0, 0.0};
            v[a] = s;
            memcpy(nrm + 3 * f++, v, sizeof v);
        }
    for (int a = 0; a < 3; a++)
        for (int s = 0; s < 4; s++) {
            double v[3] = {0.0, 0.0, 0.0};
            v[(a + 1) % 3] = (s & 1 ? -1.0 : 1.0) / sqrt(2.0);
            v[(a + 2) % 3] = (s & 2 ? -1.0 : 1.0) / sqrt(2.0);
            memcpy(nrm + 3 * f++, v, sizeof v);
        }
    for (int s = 0; s < 8; s++) {
        double v[3] = {(s & 1 ? -1.0 : 1.0) / sqrt(3.0), (s & 2 ? -1.0 : 1.0) / sqrt(3.0), (s & 4 ? -1.0 : 1.0) / sqrt(3.0)};
        memcpy(nrm + 3 * f++, v, sizeof v);
    }
    return f;
}

int wlf_selfcheck(void)
{
    double n[78] = {0.0}, g[26] = {0.0}, a[26] = {0.0}, o[WLF_NOUT] = {0.0};
    int bad = 0, nf = wlf_cubic26(n);
    for (int i = 0; i < nf; i++) g[i] = i < 6 ? 1.0 : (i < 18 ? 9.0 : 1.2);
    if (wlf_shape(nf, n, g, a, o)) return 1;
    double t = sqrt(3.0) * 1.2, u = 3.0 - t;
    if (fabs(o[0] - (8.0 - 4.0 / 3.0 * u * u * u)) > 1e-12 || fabs(o[1] - 3.0 * o[0]) > 1e-12 || o[5] > 1e-12 || o[11] != 2.0) bad |= 2;
    if (fabs(a[0] - (4.0 - 2.0 * u * u)) > 1e-12 || a[6] != 0.0) bad |= 4;
    for (int i = 6; i < nf; i++) g[i] = 5.0;
    if (wlf_shape(nf, n, g, a, o) || fabs(o[6] - sqrt(1.0 / 3.0)) > 1e-12 || o[2] != 8.0 || o[4] != 6.0) bad |= 8;
    g[0] = -1.0;
    if (wlf_shape(nf, n, g, a, o) != -1) bad |= 16;
    return bad;
}

/* x[0..2] -> {100} energies of the three axes (0.3..3), x[3] -> {110} energy ratio (0.6..2),
 * x[4] -> {111} energy ratio (0.5..2.2), both relative to the mean axial energy.
 * y = {V, sum gamma A, V - E + F, |sum A n|, s0, s1, s2, flatness s1/s0, anisotropy s2/s0,
 * {100} area fraction, {110} area fraction, {111} area fraction}. */
int wlf_port(const double *x, int n, double *y, int m)
{
    if (!y || m < 1 || n < 0 || (n > 0 && !x)) return -1;
    double v[5] = {0.0}, o[WLF_NOUT] = {0.0}, s[WLF_NOUT] = {0.0}, nr[78] = {0.0}, g[26] = {0.0}, a[26] = {0.0};
    for (int i = 0; i < 5 && i < n; i++) v[i] = isfinite(x[i]) ? x[i] : 0.0;
    double ax[3] = {0.0, 0.0, 0.0}, mean = 0.0;
    for (int i = 0; i < 3; i++) {
        ax[i] = 0.3 + 2.7 / (1.0 + exp(-v[i]));
        mean += ax[i] / 3.0;
    }
    double r110 = 0.6 + 1.4 / (1.0 + exp(-v[3])), r111 = 0.5 + 1.7 / (1.0 + exp(-v[4]));
    int nf = wlf_cubic26(nr);
    for (int i = 0; i < nf; i++) g[i] = i < 6 ? ax[i / 2] : (i < 18 ? r110 * mean : r111 * mean);
    if (wlf_shape(nf, nr, g, a, s)) return -2;
    double at[3] = {0.0, 0.0, 0.0}, tot = 0.0;
    for (int i = 0; i < nf; i++) {
        at[i < 6 ? 0 : (i < 18 ? 1 : 2)] += a[i];
        tot += a[i];
    }
    o[0] = s[0];
    o[1] = s[1];
    o[2] = s[11];
    o[3] = s[5];
    o[4] = s[6];
    o[5] = s[7];
    o[6] = s[8];
    o[7] = s[7] / s[6];
    o[8] = s[8] / s[6];
    for (int i = 0; i < 3; i++) o[9 + i] = at[i] / tot;
    if (s[11] != 2.0 || fabs(s[1] - 3.0 * s[0]) > 1e-9 * s[1] || s[5] > 1e-9 * tot) return -2;
    int k = m < WLF_NOUT ? m : WLF_NOUT;
    memcpy(y, o, sizeof(double) * (size_t)k);
    return k;
}

#endif /* WLF_KERNEL_C */
