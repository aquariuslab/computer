/* Harness for c92-01 Murray-Poiseuille venation tree.  Independent oracles: flows by ancestor
 * walks (not the kernel's reverse sweep), optimal radii by bisection on dc/dr (not the closed
 * form), node pressures and Tellegen's balance recomputed here, random radius perturbations that
 * must raise the total cost, and the kernel's closed-form force-triangle junction against an
 * independent multi-start Weiszfeld minimum, local probes and the angle law
 * cos(u_i,u_j) = (w_k^2 - w_i^2 - w_j^2)/(2 w_i w_j). */
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

double mur_radius(double q, double mu, double b, double alpha);
int mur_tree(int nn, const int *parent, const double *len, const double *sink, double alpha,
             double mu, double b, double *q, double *r, double *out);
int mur_junction(const double *p, const double *w, double *x);
int mur_selfcheck(void);
int mur_port(const double *x, int n, double *y, int m);

#define H_PI 3.14159265358979323846
static uint64_t h_state = 0x01AB5EEDC92ull;
static double h_unif(void)
{
    uint64_t z = (h_state += 0x9E3779B97F4A7C15ull);
    z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
    z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
    z ^= z >> 31;
    return (double)(z >> 11) * (1.0 / 9007199254740992.0);
}
static double h_max(double a, double b) { return a > b ? a : b; }

/* bisection on c'(r) = -32 mu q^2/(pi r^5) + alpha b r^(alpha-1) */
static double h_ropt(double q, double mu, double b, double alpha)
{
    double lo = 1e-12, hi = 1e6;
    for (int it = 0; it < 400; it++) {
        double mid = sqrt(lo * hi);
        double d = -32.0 * mu * q * q / (H_PI * pow(mid, 5.0)) + alpha * b * pow(mid, alpha - 1.0);
        if (d > 0.0) hi = mid; else lo = mid;
        if (hi / lo - 1.0 < 1e-15) break;
    }
    return sqrt(lo * hi);
}
static double h_fw(const double *p, const double *w, double a, double c)
{
    return w[0] * hypot(a - p[0], c - p[1]) + w[1] * hypot(a - p[2], c - p[3]) + w[2] * hypot(a - p[4], c - p[5]);
}
static double h_cost(double q, double r, double l, double mu, double b, double alpha)
{
    return (8.0 * mu * q * q / (H_PI * r * r * r * r) + b * pow(r, alpha)) * l;
}

int main(void)
{
    static int par[400];
    static double len[400], snk[400], q[400], r[400], qq[400], pr[400];
    double o[8] = {0.0};
    double e_q = 0.0, e_r = 0.0, e_mur = 0.0, e_shear = 0.0, e_vir = 0.0, e_tel = 0.0, e_ang = 0.0;
    int worse = 0, perturb = 0, fail = 0, negative_control = 0, trees = 0, probes_bad = 0, junctions = 0, vertex_y = 0;
    double e_obj = 0.0;
    for (int t = 0; t < 80; t++) {
        int nn = 20 + (int)(280.0 * h_unif());
        double alpha = (t % 4 == 0) ? 2.0 : (t % 4 == 1 ? 1.0 : (t % 4 == 2 ? 3.0 : 0.5 + 3.5 * h_unif()));
        double mu = 0.2 + 2.0 * h_unif(), b = 0.1 + 5.0 * h_unif();
        int haskid[400] = {0};
        par[0] = 0;
        len[0] = 0.0;
        for (int v = 1; v < nn; v++) {
            int lo = v > 20 ? v - 20 : 0;
            par[v] = lo + (int)((v - lo) * h_unif());
            if (par[v] >= v) par[v] = v - 1;
            haskid[par[v]] = 1;
            len[v] = 0.2 + 1.8 * h_unif();
        }
        for (int v = 0; v < nn; v++) snk[v] = (!haskid[v] && v > 0) ? 0.1 + h_unif() : (h_unif() < 0.3 ? 0.5 * h_unif() : 0.0);
        snk[0] = 0.0;
        if (mur_tree(nn, par, len, snk, alpha, mu, b, q, r, o) != 0) { fail |= 1; continue; }
        trees++;
        double n = 0.5 * (4.0 + alpha), copt = 0.0;
        for (int v = 1; v < nn; v++) {
            qq[v] = 0.0;
            for (int u = 1; u < nn; u++) {
                int a = u;
                while (a != 0 && a != v) a = par[a];
                if (a == v) qq[v] += snk[u];
            }
            e_q = h_max(e_q, fabs(qq[v] - q[v]) / qq[v]);
            double ro = h_ropt(qq[v], mu, b, alpha);
            e_r = h_max(e_r, fabs(ro - r[v]) / ro);
            copt += h_cost(q[v], r[v], len[v], mu, b, alpha);
        }
        double pv = 0.0, pm = 0.0, sp = 0.0, tmin = 1e300, tmax = 0.0;
        pr[0] = 0.0;
        for (int v = 1; v < nn; v++) {
            double dp = 8.0 * mu * len[v] * q[v] / (H_PI * pow(r[v], 4.0));
            pr[v] = pr[par[v]] - dp;
            pv += dp * q[v];
            pm += b * pow(r[v], alpha) * len[v];
            double inv = 4.0 * mu * q[v] / (H_PI * pow(r[v], 3.0)) * pow(q[v], 3.0 / n - 1.0);
            tmin = inv < tmin ? inv : tmin;
            tmax = inv > tmax ? inv : tmax;
        }
        for (int v = 1; v < nn; v++) sp += snk[v] * (pr[0] - pr[v]);
        e_tel = h_max(e_tel, fabs(pv - sp) / pv);
        e_vir = h_max(e_vir, fabs(pv / pm - alpha / 4.0));
        e_shear = h_max(e_shear, (tmax - tmin) / tmax);
        double kap = sqrt(32.0 * mu / (H_PI * alpha * b));
        for (int v = 1; v < nn; v++) {
            double cs = 0.0;
            for (int u = v + 1; u < nn; u++) if (par[u] == v) cs += pow(r[u], n);
            e_mur = h_max(e_mur, fabs(pow(r[v], n) - cs - kap * snk[v]) / pow(r[v], n));
        }
        for (int k = 0; k < 20; k++) {
            double c = 0.0;
            for (int v = 1; v < nn; v++) c += h_cost(q[v], r[v] * (1.0 + 0.02 * (h_unif() - 0.5)), len[v], mu, b, alpha);
            perturb++;
            if (c > copt) worse++;
        }
    }
    if (trees != 80 || e_q > 1e-12 || e_r > 1e-12 || e_mur > 1e-12 || e_shear > 1e-12 || e_vir > 1e-12 || e_tel > 1e-12 || worse != perturb) fail |= 2;

    /* junctions: the kernel's closed form must reach the minimum found by an independent
     * multi-start Weiszfeld descent, survive local probes, and obey the angle law */
    for (int t = 0; t < 1500; t++) {
        double p[6] = {0.0}, w[3] = {0.0}, x[2] = {0.0, 0.0};
        for (int i = 0; i < 6; i++) p[i] = 4.0 * h_unif() - 2.0;
        for (int i = 0; i < 3; i++) w[i] = 0.2 + h_unif();
        int jr = mur_junction(p, w, x);
        if (jr < 0) { fail |= 64; continue; }
        double f0 = h_fw(p, w, x[0], x[1]), fbest = 1e300;
        for (int st = 0; st < 3; st++) {
            double a = (st < 2) ? p[2 * st] + 0.3 : (p[0] + p[2] + p[4]) / 3.0, c = (st < 2) ? p[2 * st + 1] - 0.2 : (p[1] + p[3] + p[5]) / 3.0;
            for (int it = 0; it < 800; it++) {
                double nx = 0.0, ny = 0.0, dn = 0.0;
                for (int i = 0; i < 3; i++) {
                    double d = hypot(a - p[2 * i], c - p[2 * i + 1]);
                    if (d < 1e-300) d = 1e-300;
                    nx += w[i] * p[2 * i] / d;
                    ny += w[i] * p[2 * i + 1] / d;
                    dn += w[i] / d;
                }
                a = nx / dn;
                c = ny / dn;
            }
            double fw = h_fw(p, w, a, c);
            for (int i = 0; i < 3; i++) { double fv = h_fw(p, w, p[2 * i], p[2 * i + 1]); if (fv < fw) fw = fv; }
            if (fw < fbest) fbest = fw;
        }
        e_obj = h_max(e_obj, (f0 - fbest) / fbest);
        for (int d = 0; d < 32; d++) {
            double th = 2.0 * H_PI * (d % 16) / 16.0, s = d < 16 ? 1e-4 : 1e-7;
            if (h_fw(p, w, x[0] + s * cos(th), x[1] + s * sin(th)) < f0 * (1.0 - 1e-15)) probes_bad++;
        }
        if (jr == 1) { vertex_y++; continue; }
        junctions++;
        double u[3][2];
        for (int i = 0; i < 3; i++) {
            double dx = p[2 * i] - x[0], dy = p[2 * i + 1] - x[1], d = hypot(dx, dy);
            u[i][0] = dx / d;
            u[i][1] = dy / d;
        }
        for (int i = 0; i < 3; i++) {
            int j = (i + 1) % 3, k = (i + 2) % 3;
            double c = u[i][0] * u[j][0] + u[i][1] * u[j][1];
            e_ang = h_max(e_ang, fabs(c - (w[k] * w[k] - w[i] * w[i] - w[j] * w[j]) / (2.0 * w[i] * w[j])));
        }
    }
    double ps[6] = {0.0, -1.0, -1.0, 1.0, 1.0, 1.0}, ws[3] = {1.0, pow(2.0, -2.0 / 3.0), pow(2.0, -2.0 / 3.0)}, xs[2] = {0.0, 0.0};
    mur_junction(ps, ws, xs);
    double murray_deg = 2.0 * atan2(1.0, 1.0 - xs[1]) * 180.0 / H_PI;
    if (junctions < 400 || e_ang > 1e-10 || e_obj > 1e-12 || probes_bad != 0 || fabs(murray_deg - acos(cbrt(2.0) - 1.0) * 180.0 / H_PI) > 1e-8) fail |= 4;

    /* negative_control: a Murray-violating radius rule is costlier and breaks r_p^3 = sum r_c^3;
     * invalid trees, flowless segments and non-positive weights are refused. */
    {
        int pb[16] = {0, 0, 1, 1, 2, 2, 3, 3};
        double lb[16] = {0.0, 1.0, 0.7, 0.7, 0.5, 0.5, 0.5, 0.5}, sb[16] = {0.0, 0.0, 0.0, 0.0, 0.3, 0.2, 0.4, 0.1};
        double qb[16] = {0.0}, rb[16] = {0.0}, ob[8] = {0.0};
        mur_tree(8, pb, lb, sb, 2.0, 1.0, 1.0, qb, rb, ob);
        double copt = 0.0, cbad = 0.0, resid = 0.0;
        for (int v = 1; v < 8; v++) {
            double rbad = rb[1] * pow(qb[v] / qb[1], 1.0 / 2.5);
            copt += h_cost(qb[v], rb[v], lb[v], 1.0, 1.0, 2.0);
            cbad += h_cost(qb[v], rbad, lb[v], 1.0, 1.0, 2.0);
            double cs = 0.0;
            for (int u = v + 1; u < 8; u++) if (pb[u] == v) cs += pow(rb[1] * pow(qb[u] / qb[1], 1.0 / 2.5), 3.0);
            if (cs > 0.0) resid = h_max(resid, fabs(pow(rbad, 3.0) - cs) / pow(rbad, 3.0));
        }
        if (cbad > copt && resid > 1e-3) negative_control++;
        pb[5] = 6;
        if (mur_tree(8, pb, lb, sb, 2.0, 1.0, 1.0, qb, rb, ob) == -1) negative_control++;
        pb[5] = 2;
        sb[7] = 0.0;
        if (mur_tree(8, pb, lb, sb, 2.0, 1.0, 1.0, qb, rb, ob) == -1) negative_control++;
        double wneg[3] = {1.0, -0.5, 0.7};
        if (mur_junction(ps, wneg, xs) == -1) negative_control++;
    }
    if (negative_control != 4) fail |= 8;
    if (mur_selfcheck() != 0) fail |= 16;
    double y1[12] = {0.0}, y2[12] = {0.0}, y3[12] = {0.0}, xa[2] = {0.0, 0.0}, xb[2] = {1.3, -0.8};
    int k1 = mur_port(xa, 2, y1, 12), k2 = mur_port(xa, 2, y2, 12), k3 = mur_port(xb, 2, y3, 12);
    if (k1 != 12 || k2 != 12 || k3 != 12 || memcmp(y1, y2, sizeof y1) != 0 || memcmp(y1, y3, sizeof y1) == 0) fail |= 32;
    printf("c92-01-murray-poiseuille-venation-tree: %d trees (alpha 0.5..4): flow=%.1e r*=%.1e murray(r^n)=%.1e "
           "shear-inv=%.1e virial(alpha/4)=%.1e tellegen=%.1e perturbed-cost-higher=%d/%d | %d interior + %d vertex Y's: "
           "objective vs Weiszfeld %.1e, angle-law=%.1e, probes-below=%d, Murray symmetric Y=%.4f deg | negative_control=%d/4 %s\n",
           trees, e_q, e_r, e_mur, e_shear, e_vir, e_tel, worse, perturb, junctions, vertex_y, e_obj, e_ang, probes_bad, murray_deg,
           negative_control, fail ? "FAIL" : "PASS");
    return fail ? 1 : 0;
}
