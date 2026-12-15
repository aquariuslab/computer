/* c92-01 Murray-Poiseuille venation tree.  Each vein segment carries Kirchhoff flow q and
 * minimises its cost per length c(r) = 8 mu q^2/(pi r^4) + b r^alpha (viscous power plus the
 * maintenance cost of a wall scaling as r^alpha).  The optimum r^n = kappa q with
 * n = (4+alpha)/2 gives the generalised Murray law r_p^n = sum r_c^n + kappa s at every node
 * (n = 3 for the volume cost alpha = 2), the virial split P_visc = (alpha/4) P_met per segment,
 * the shear invariant tau q^(3/n-1) = const (uniform wall shear when n = 3), and Tellegen's
 * power balance.  Branch points sit at the weighted Fermat-Torricelli point of their three
 * neighbours, built in closed form from the rotated force triangle.
 * Pure C11, no I/O, no heap; every file-scope name carries mur_/MUR_. */
#ifndef MUR_KERNEL_C
#define MUR_KERNEL_C

#include <math.h>
#include <string.h>

#define MUR_PI 3.14159265358979323846
#define MUR_MAXN 512
#define MUR_NOUT 12

/* r* = (32 mu q^2 / (pi alpha b))^(1/(4+alpha)), the unique minimiser of c(r) for q > 0. */
double mur_radius(double q, double mu, double b, double alpha)
{
    return pow(32.0 * mu * q * q / (MUR_PI * alpha * b), 1.0 / (4.0 + alpha));
}

/* Tree on nodes 0..nn-1 with root 0; segment v (v >= 1) joins v to parent[v] < v and has length
 * len[v]; sink[v] >= 0 leaves the network at node v.  Writes q[v], r[v] (q[0] = total inflow,
 * r[0] = 0) and out[8] = {P_visc, P_met, P_visc/P_met, max generalised-Murray residual,
 * max spread of tau q^(3/n-1), Tellegen residual, n, max root-to-node pressure drop}.
 * Returns 0, or -1 for an invalid tree or a segment without flow. */
int mur_tree(int nn, const int *parent, const double *len, const double *sink, double alpha,
             double mu, double b, double *q, double *r, double *out)
{
    if (!parent || !len || !sink || !q || !r || !out || nn < 2 || nn > MUR_MAXN) return -1;
    memset(out, 0, 8 * sizeof(double));
    if (!(alpha > 0.0 && alpha <= 8.0) || !(mu > 0.0 && mu < 1e300) || !(b > 0.0 && b < 1e300)) return -1;
    double cs[MUR_MAXN] = {0.0}, p[MUR_MAXN] = {0.0};
    for (int v = 0; v < nn; v++) {
        q[v] = 0.0;
        r[v] = 0.0;
    }
    for (int v = 1; v < nn; v++)
        if (parent[v] < 0 || parent[v] >= v || !(len[v] > 0.0) || !(sink[v] >= 0.0) || !isfinite(len[v]) || !isfinite(sink[v]))
            return -1;
    if (!(sink[0] >= 0.0) || !isfinite(sink[0])) return -1;
    for (int v = nn - 1; v >= 1; v--) {
        q[v] += sink[v];
        q[parent[v]] += q[v];
    }
    q[0] += sink[0];
    double n = 0.5 * (4.0 + alpha), kap = sqrt(32.0 * mu / (MUR_PI * alpha * b));
    double pv = 0.0, pm = 0.0, tmin = 0.0, tmax = 0.0, dmax = 0.0, tel = 0.0;
    for (int v = 1; v < nn; v++) {
        if (!(q[v] > 0.0)) return -1;
        r[v] = mur_radius(q[v], mu, b, alpha);
        double r4 = r[v] * r[v] * r[v] * r[v];
        double dp = 8.0 * mu * len[v] * q[v] / (MUR_PI * r4);
        p[v] = p[parent[v]] - dp;
        pv += dp * q[v];
        pm += b * pow(r[v], alpha) * len[v];
        double inv = 4.0 * mu * q[v] / (MUR_PI * r[v] * r[v] * r[v]) * pow(q[v], 3.0 / n - 1.0);
        if (v == 1 || inv < tmin) tmin = inv;
        if (v == 1 || inv > tmax) tmax = inv;
        if (-p[v] > dmax) dmax = -p[v];
        cs[parent[v]] += pow(r[v], n);
    }
    double mres = 0.0, sp = 0.0;
    for (int v = 0; v < nn; v++) sp += sink[v] * (p[0] - p[v]);
    for (int v = 1; v < nn; v++) {
        double rn = pow(r[v], n);
        double res = fabs(rn - cs[v] - kap * sink[v]) / rn;
        if (res > mres) mres = res;
    }
    tel = fabs(pv - sp) / (pv > 0.0 ? pv : 1.0);
    out[0] = pv;
    out[1] = pm;
    out[2] = pv / pm;
    out[3] = mres;
    out[4] = (tmax - tmin) / tmax;
    out[5] = tel;
    out[6] = n;
    out[7] = dmax;
    return 0;
}

static double mur_fobj(const double *p, const double *w, double x0, double x1)
{
    double s = 0.0;
    for (int i = 0; i < 3; i++) s += w[i] * hypot(x0 - p[2 * i], x1 - p[2 * i + 1]);
    return s;
}

static double mur_cross(double ax, double ay, double bx, double by) { return ax * by - ay * bx; }

/* Rays of the rotated force triangle: u_i = R(th) e_i, p_i = x + d_i u_i.  Returns the residual
 * cross(u2, p2 - x) that vanishes when the three rays concur; fills x and d. */
static double mur_rays(const double *p, double e[3][2], double th, double *x, double *d)
{
    double c = cos(th), s = sin(th), u[3][2] = {{0.0, 0.0}, {0.0, 0.0}, {0.0, 0.0}};
    for (int i = 0; i < 3; i++) {
        u[i][0] = c * e[i][0] - s * e[i][1];
        u[i][1] = s * e[i][0] + c * e[i][1];
    }
    double dx = p[0] - p[2], dy = p[1] - p[3], cr = mur_cross(u[0][0], u[0][1], u[1][0], u[1][1]);
    d[0] = mur_cross(dx, dy, u[1][0], u[1][1]) / cr;
    d[1] = mur_cross(dx, dy, u[0][0], u[0][1]) / cr;
    x[0] = p[0] - d[0] * u[0][0];
    x[1] = p[1] - d[0] * u[0][1];
    d[2] = (p[4] - x[0]) * u[2][0] + (p[5] - x[1]) * u[2][1];
    return mur_cross(u[2][0], u[2][1], p[4] - x[0], p[5] - x[1]);
}

/* Weighted Fermat-Torricelli point of a Y in the plane: minimise sum w_i |x - p_i| over x for
 * p = {x0,y0, x1,y1, x2,y2}.  Returns 1 with x = p_i when weight i dominates (the pull of the
 * other two at p_i is at most w_i), 0 for an interior junction, -1 for invalid input.
 * Interior optimum: sum w_i u_i = 0, so the unit vectors form a rigid force triangle fixed up to
 * a rotation th.  Ray concurrence cross(u2, p2 - x(th)) is exactly A cos th + B sin th, so the
 * junction follows in closed form from two evaluations; the root with all d_i > 0 is kept. */
int mur_junction(const double *p, const double *w, double *x)
{
    if (!p || !w || !x) return -1;
    x[0] = x[1] = 0.0;
    for (int i = 0; i < 3; i++)
        if (!(w[i] > 0.0) || !isfinite(w[i]) || !isfinite(p[2 * i]) || !isfinite(p[2 * i + 1])) return -1;
    for (int i = 0; i < 3; i++) {
        double gx = 0.0, gy = 0.0;
        for (int j = 0; j < 3; j++) {
            if (j == i) continue;
            double dx = p[2 * j] - p[2 * i], dy = p[2 * j + 1] - p[2 * i + 1], d = hypot(dx, dy);
            if (!(d > 0.0)) return -1;
            gx += w[j] * dx / d;
            gy += w[j] * dy / d;
        }
        if (hypot(gx, gy) <= w[i]) {
            x[0] = p[2 * i];
            x[1] = p[2 * i + 1];
            return 1;
        }
    }
    double c01 = (w[2] * w[2] - w[0] * w[0] - w[1] * w[1]) / (2.0 * w[0] * w[1]);
    if (!(c01 > -1.0 && c01 < 1.0)) { /* marginal dominance lost to rounding: the optimum is a vertex */
        int ib = 0;
        for (int i = 1; i < 3; i++)
            if (mur_fobj(p, w, p[2 * i], p[2 * i + 1]) < mur_fobj(p, w, p[2 * ib], p[2 * ib + 1])) ib = i;
        x[0] = p[2 * ib];
        x[1] = p[2 * ib + 1];
        return 1;
    }
    double s01 = sqrt(1.0 - c01 * c01), best = -1.0, xb[2] = {0.0, 0.0};
    for (int sg = -1; sg <= 1; sg += 2) {
        double e[3][2] = {{1.0, 0.0}, {c01, sg * s01}, {0.0, 0.0}}, xx[2] = {0.0, 0.0}, d[3] = {0.0, 0.0, 0.0};
        e[2][0] = -(w[0] + w[1] * c01) / w[2];
        e[2][1] = -(w[1] * sg * s01) / w[2];
        double fa = mur_rays(p, e, 0.0, xx, d), fb = mur_rays(p, e, 0.5 * MUR_PI, xx, d);
        double th0 = atan2(-fa, fb);
        for (int k = 0; k < 2; k++) {
            mur_rays(p, e, th0 + k * MUR_PI, xx, d);
            if (!(d[0] > 0.0 && d[1] > 0.0 && d[2] > 0.0)) continue;
            double f = mur_fobj(p, w, xx[0], xx[1]);
            if (best < 0.0 || f < best) {
                best = f;
                xb[0] = xx[0];
                xb[1] = xx[1];
            }
        }
    }
    if (best < 0.0) { /* no interior concurrence with positive rays: the best vertex */
        int ib = 0;
        for (int i = 1; i < 3; i++)
            if (mur_fobj(p, w, p[2 * i], p[2 * i + 1]) < mur_fobj(p, w, p[2 * ib], p[2 * ib + 1])) ib = i;
        x[0] = p[2 * ib];
        x[1] = p[2 * ib + 1];
        return 1;
    }
    x[0] = xb[0];
    x[1] = xb[1];
    return 0;
}

/* Complete binary tree under a trunk: node 1 hangs from the root 0 and each internal node splits
 * its flow f : (1-f) between its two children; sinks sit on the 2^depth leaves.  Returns nn. */
static int mur_build(int depth, double f, int *parent, double *len, double *sink)
{
    int nn = (1 << (depth + 1));
    double w[MUR_MAXN] = {0.0};
    parent[0] = 0;
    len[0] = 0.0;
    sink[0] = 0.0;
    parent[1] = 0;
    len[1] = 1.0;
    w[1] = 1.0;
    for (int v = 2; v < nn; v++) {
        int pa = v / 2;
        parent[v] = pa;
        len[v] = pow(2.0, -0.5 * floor(log2((double)v)));
        w[v] = w[pa] * ((v & 1) ? (1.0 - f) : f);
    }
    for (int v = 0; v < nn; v++) sink[v] = (v >= nn / 2) ? w[v] : 0.0;
    return nn;
}

int mur_selfcheck(void)
{
    int par[16] = {0}, bad = 0;
    double len[16] = {0.0}, snk[16] = {0.0}, q[16] = {0.0}, r[16] = {0.0}, o[8] = {0.0};
    int nn = mur_build(3, 0.5, par, len, snk);
    if (mur_tree(nn, par, len, snk, 2.0, 1.0, 1.0, q, r, o) != 0) return 1;
    if (o[3] > 1e-12 || o[4] > 1e-12 || o[5] > 1e-12 || fabs(o[2] - 0.5) > 1e-12 || o[6] != 3.0) bad |= 2;
    if (fabs(r[2] / r[1] - pow(2.0, -1.0 / 3.0)) > 1e-13) bad |= 4;
    double pts[6] = {0.0, -1.0, -1.0, 1.0, 1.0, 1.0}, ww[3] = {1.0, pow(0.5, 2.0 / 3.0), pow(0.5, 2.0 / 3.0)}, x[2] = {0.0, 0.0};
    if (mur_junction(pts, ww, x) != 0) bad |= 8;
    double ux = pts[2] - x[0], uy = pts[3] - x[1], vx = pts[4] - x[0], vy = pts[5] - x[1];
    double cang = (ux * vx + uy * vy) / (hypot(ux, uy) * hypot(vx, vy));
    if (fabs(cang - (cbrt(2.0) - 1.0)) > 1e-10) bad |= 16;
    par[5] = 7;
    if (mur_tree(nn, par, len, snk, 2.0, 1.0, 1.0, q, r, o) != -1) bad |= 32;
    return bad;
}

/* x[0] -> cost exponent alpha in (0.5, 4.5), x[1] -> flow split f in (0.15, 0.85).  Depth-5 tree.
 * y = {P_visc, P_met, ratio, n, Murray residual, shear-invariant spread, Tellegen residual,
 * max pressure drop, r_child1/r_trunk, r_child2/r_trunk, root Y daughter angle (rad), angle-law residual
 * (-1 when the optimum is a vertex)}. */
int mur_port(const double *x, int n, double *y, int m)
{
    if (!y || m < 1 || n < 0 || (n > 0 && !x)) return -1;
    double v[2] = {0.0, 0.0}, o[MUR_NOUT] = {0.0}, s[8] = {0.0};
    int par[64] = {0};
    double len[64] = {0.0}, snk[64] = {0.0}, q[64] = {0.0}, r[64] = {0.0};
    for (int i = 0; i < 2 && i < n; i++) v[i] = isfinite(x[i]) ? x[i] : 0.0;
    double alpha = 0.5 + 4.0 / (1.0 + exp(-v[0]));
    double f = 0.15 + 0.7 / (1.0 + exp(-v[1]));
    int nn = mur_build(5, f, par, len, snk);
    if (mur_tree(nn, par, len, snk, alpha, 1.0, 1.0, q, r, s) != 0) return -2;
    double pts[6] = {0.0, -1.0, -1.0, 1.0, 1.0, 1.0}, w[3] = {pow(r[1], alpha), pow(r[2], alpha), pow(r[3], alpha)}, xj[2] = {0.0, 0.0};
    int jr = mur_junction(pts, w, xj);
    if (jr < 0) return -2;
    /* daughter angle seen from the junction; when the optimum sits on a daughter end, the angle
     * between the two other ends seen from it.  lawres = -1 flags a vertex junction. */
    int i1 = 1, i2 = 2;
    if (hypot(pts[2] - xj[0], pts[3] - xj[1]) == 0.0) i1 = 0;
    if (hypot(pts[4] - xj[0], pts[5] - xj[1]) == 0.0) i2 = 0;
    double ux = pts[2 * i1] - xj[0], uy = pts[2 * i1 + 1] - xj[1], vx = pts[2 * i2] - xj[0], vy = pts[2 * i2 + 1] - xj[1];
    double cang = (ux * vx + uy * vy) / (hypot(ux, uy) * hypot(vx, vy));
    double ang = acos(cang < -1.0 ? -1.0 : (cang > 1.0 ? 1.0 : cang)), lawres = -1.0;
    if (jr == 0) lawres = fabs(cang - (w[0] * w[0] - w[1] * w[1] - w[2] * w[2]) / (2.0 * w[1] * w[2]));
    memcpy(o, s, 3 * sizeof(double));
    o[3] = s[6];
    o[4] = s[3];
    o[5] = s[4];
    o[6] = s[5];
    o[7] = s[7];
    o[8] = r[2] / r[1];
    o[9] = r[3] / r[1];
    o[10] = ang;
    o[11] = lawres;
    if (s[3] > 1e-10 || s[4] > 1e-10 || s[5] > 1e-10 || fabs(s[2] - alpha / 4.0) > 1e-10 || lawres > 1e-8 || !(ang == ang)) return -2;
    int k = m < MUR_NOUT ? m : MUR_NOUT;
    memcpy(y, o, sizeof(double) * (size_t)k);
    return k;
}

#endif /* MUR_KERNEL_C */
