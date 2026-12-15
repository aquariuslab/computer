/* c92-05 Kubelka-Munk two-flux layers: exact hyperbolic closed form, the adding (star)
 * product, the doubling semigroup, Kubelka's thickness-free invariant a = (1+R^2-T^2)/(2R),
 * exact inversion (R,T) -> (Kd, Sd), and a max-entropy opacity closure for surfel fields.
 * Fluxes I (down) and J (up) obey  dI/dx = -(K+S) I + S J,  dJ/dx = (K+S) J - S I.
 * Pure C11: no I/O, no heap; every file-scope name carries the kmk_/KMK_ prefix. */
#ifndef KMK_KERNEL_C
#define KMK_KERNEL_C

#include <math.h>
#include <string.h>

#define KMK_NOUT 12
#define KMK_BIG 1e12

/* tanh(x)/x, accurate near zero. */
static double kmk_thx(double x)
{
    if (x < 1e-4) return 1.0 - x * x / 3.0 + 2.0 * x * x * x * x / 15.0;
    return tanh(x) / x;
}

/* 1 - sech(x) without cancellation. */
static double kmk_omsech(double x)
{
    if (x < 1.0) {
        double s = sinh(0.5 * x);
        return 2.0 * s * s / cosh(x);
    }
    return 1.0 - 1.0 / cosh(x);
}

/* One homogeneous layer, kd = K d, sd = S d.  rta = {R, T, A}; A is formed directly, so
 * R + T + A = 1 holds algebraically and A >= 0 is manifest.  Returns 0, or -1 if invalid. */
int kmk_layer(double kd, double sd, double *rta)
{
    if (!rta) return -1;
    rta[0] = rta[1] = rta[2] = 0.0;
    if (!(kd >= 0.0) || !(sd >= 0.0) || !(kd <= KMK_BIG) || !(sd <= KMK_BIG)) return -1;
    double x = sqrt(kd * (kd + 2.0 * sd));
    double q = kmk_thx(x);
    double den = (kd + sd) * q + 1.0;
    rta[0] = sd * q / den;
    rta[1] = (1.0 / cosh(x)) / den;
    rta[2] = (kd * q + kmk_omsech(x)) / den;
    return 0;
}

/* Star (adding) product.  A layer is l = {Rf, Rb, T}: reflectance seen from the front, from
 * the back, and the (reciprocal) transmittance.  out = layer l1 lying on top of layer l2. */
int kmk_add(const double *l1, const double *l2, double *out)
{
    if (!l1 || !l2 || !out) return -1;
    double den = 1.0 - l1[1] * l2[0];
    if (!(den > 0.0)) return -1;
    double rf = l1[0] + l1[2] * l1[2] * l2[0] / den;
    double rb = l2[1] + l2[2] * l2[2] * l1[1] / den;
    double t = l1[2] * l2[2] / den;
    out[0] = rf;
    out[1] = rb;
    out[2] = t;
    return 0;
}

/* Reflectance of a layer (R, T) over a diffuse background of reflectance rg. */
double kmk_over(double r, double t, double rg)
{
    return r + t * t * rg / (1.0 - r * rg);
}

/* Infinite-thickness reflectance R_inf = a - sqrt(a^2-1) = 1/(a + sqrt(a^2-1)), a = 1 + K/S. */
double kmk_rinf(double k_over_s)
{
    double a = 1.0 + k_over_s;
    return 1.0 / (a + sqrt(k_over_s * (k_over_s + 2.0)));
}

/* Kubelka-Munk remission function F(R_inf) = (1-R_inf)^2 / (2 R_inf) = K/S. */
double kmk_fkm(double rinf)
{
    return (1.0 - rinf) * (1.0 - rinf) / (2.0 * rinf);
}

/* Exact inversion of one homogeneous layer.  out = {a, b, kd, sd}.  Returns 0; 1 for a pure
 * absorber (R = 0: a, b undefined and reported as 0); -1 outside the physical region
 * R >= 0, T > 0, R + T <= 1 (equivalently a >= 1). */
int kmk_invert(double r, double t, double *out)
{
    if (!out) return -1;
    out[0] = out[1] = out[2] = out[3] = 0.0;
    if (!(r >= 0.0) || !(t > 0.0) || !(t <= 1.0)) return -1;
    double g = 1.0 - r - t;
    if (g < -1e-14) return -1;
    if (g < 0.0) g = 0.0;
    if (r == 0.0) {
        out[2] = -log(t);
        return 1;
    }
    double am1 = g * (1.0 - r + t) / (2.0 * r);
    double b = sqrt(am1 * (am1 + 2.0));
    double sd = (b > 0.0) ? asinh(b * r / t) / b : r / t;
    out[0] = 1.0 + am1;
    out[1] = b;
    out[2] = am1 * sd;
    out[3] = sd;
    return 0;
}

/* Adding-doubling from the infinitesimal generator: a second-order thin layer of thickness
 * d / 2^levels is doubled `levels` times (at most 30: beyond that 1 - (K+S)h rounds to 1).
 * An algorithm independent of the closed form. */
int kmk_double(double kd, double sd, int levels, double *rta)
{
    if (!rta) return -1;
    rta[0] = rta[1] = rta[2] = 0.0;
    if (levels < 1 || levels > 30 || !(kd >= 0.0) || !(sd >= 0.0) || !(kd + sd <= 1e6)) return -1;
    double h = ldexp(1.0, -levels);
    double k = kd * h, s = sd * h;
    double r = s * (1.0 - (k + s));
    double t = 1.0 - (k + s) + (0.5 * k * k + k * s + s * s);
    for (int i = 0; i < levels; i++) {
        double den = 1.0 - r * r;
        double r2 = r + t * t * r / den;
        double t2 = t * t / den;
        r = r2;
        t = t2;
    }
    rta[0] = r;
    rta[1] = t;
    rta[2] = 1.0 - r - t;
    return 0;
}

/* e^x E1(x) for x > 0: series below 1, Lentz continued fraction above. */
static double kmk_ex_e1(double x)
{
    if (x < 1.0) {
        double s = -0.57721566490153286 - log(x), term = 1.0;
        for (int k = 1; k < 40; k++) {
            term *= -x / k;
            s -= term / k;
        }
        return exp(x) * s;
    }
    double b = x + 1.0, c = 1e300, d = 1.0 / b, h = d;
    for (int i = 1; i < 300; i++) {
        double an = -(double)i * (double)i;
        b += 2.0;
        d = 1.0 / (an * d + b);
        c = b + an / c;
        double del = c * d;
        h *= del;
        if (fabs(del - 1.0) < 1e-16) break;
    }
    return h;
}

/* Max-entropy opacity closure.  Optical depth tau ~ Exp(mean mu) over a surfel field and the
 * opacity of one surfel is alpha = tau/(1+tau) (mode 0: conservative two-flux, T = 1/(1+Sd)) or
 * alpha = 1 - e^-tau (mode 1: Beer-Lambert).  Fit mu to the median opacity, then predict the
 * fraction with lo <= alpha <= hi and the mean opacity.  out3 = {mu, frac, mean}. */
int kmk_alpha_closure(double amed, double lo, double hi, int mode, double *out3)
{
    if (!out3) return -1;
    out3[0] = out3[1] = out3[2] = 0.0;
    if (!(amed > 0.0 && amed < 1.0) || !(lo > 0.0 && lo < hi && hi < 1.0) || (mode != 0 && mode != 1)) return -1;
    double tm = mode ? -log1p(-amed) : amed / (1.0 - amed);
    double tl = mode ? -log1p(-lo) : lo / (1.0 - lo);
    double th = mode ? -log1p(-hi) : hi / (1.0 - hi);
    double mu = tm / log(2.0);
    out3[0] = mu;
    out3[1] = exp(-tl / mu) - exp(-th / mu);
    out3[2] = mode ? mu / (1.0 + mu) : 1.0 - kmk_ex_e1(1.0 / mu) / mu;
    return 0;
}

int kmk_selfcheck(void)
{
    int bad = 0;
    double r[3] = {0.0, 0.0, 0.0}, r2[3] = {0.0, 0.0, 0.0}, inv[4] = {0.0, 0.0, 0.0, 0.0};
    kmk_layer(0.0, 2.0, r);
    if (fabs(r[1] - 1.0 / 3.0) > 1e-15 || fabs(r[0] - 2.0 / 3.0) > 1e-15 || r[2] != 0.0) bad |= 1;
    kmk_layer(0.7, 0.0, r);
    if (fabs(r[1] - exp(-0.7)) > 1e-15 || r[0] != 0.0) bad |= 2;
    for (int j = 0; j < 6; j++) {
        double sd = 0.1 * (double)(1 << j), ks = 0.35;
        kmk_layer(ks * sd, sd, r);
        double a = (1.0 + r[0] * r[0] - r[1] * r[1]) / (2.0 * r[0]);
        if (fabs(a - 1.35) > 1e-11) bad |= 4;
        kmk_layer(2.0 * ks * sd, 2.0 * sd, r2);
        double den = 1.0 - r[0] * r[0];
        if (fabs(r[0] + r[1] * r[1] * r[0] / den - r2[0]) > 1e-14 || fabs(r[1] * r[1] / den - r2[1]) > 1e-14) bad |= 8;
        if (kmk_invert(r[0], r[1], inv) != 0 || fabs(inv[3] - sd) > 1e-10 * sd || fabs(inv[2] - ks * sd) > 1e-10 * sd) bad |= 16;
    }
    if (fabs(kmk_fkm(kmk_rinf(0.35)) - 0.35) > 1e-13) bad |= 32;
    if (kmk_invert(0.6, 0.5, inv) != -1) bad |= 64;
    return bad;
}

/* x[0] -> K/S, x[1] -> Sd, x[2] -> background reflectance.  y = {R, T, A, a, R_inf, F(R_inf),
 * Kd_inv, Sd_inv, R(2d), T(2d), R over background, white-minus-black contrast T^2/(1-R)}. */
int kmk_port(const double *x, int n, double *y, int m)
{
    if (!y || m < 1 || n < 0 || (n > 0 && !x)) return -1;
    double v[3] = {0.0, 0.0, 0.0}, o[KMK_NOUT] = {0.0};
    double r[3] = {0.0, 0.0, 0.0}, r2[3] = {0.0, 0.0, 0.0}, inv[4] = {0.0, 0.0, 0.0, 0.0};
    for (int i = 0; i < 3 && i < n; i++) v[i] = isfinite(x[i]) ? x[i] : 0.0;
    double ks = 0.02 + 3.0 / (1.0 + exp(-v[0]));
    double sd = 0.05 + 8.0 / (1.0 + exp(-v[1]));
    double rg = 1.0 / (1.0 + exp(-v[2]));
    double kd = ks * sd;
    if (kmk_layer(kd, sd, r) || kmk_layer(2.0 * kd, 2.0 * sd, r2) || kmk_invert(r[0], r[1], inv)) return -2;
    double den = 1.0 - r[0] * r[0];
    o[0] = r[0];
    o[1] = r[1];
    o[2] = r[2];
    o[3] = (1.0 + r[0] * r[0] - r[1] * r[1]) / (2.0 * r[0]);
    o[4] = kmk_rinf(ks);
    o[5] = kmk_fkm(o[4]);
    o[6] = inv[2];
    o[7] = inv[3];
    o[8] = r[0] + r[1] * r[1] * r[0] / den;
    o[9] = r[1] * r[1] / den;
    o[10] = kmk_over(r[0], r[1], rg);
    o[11] = r[1] * r[1] / (1.0 - r[0]);
    if (fabs(o[0] + o[1] + o[2] - 1.0) > 1e-12 || fabs(o[3] - (1.0 + ks)) > 1e-9 * (1.0 + ks) ||
        fabs(o[5] - ks) > 1e-9 * (1.0 + ks) || fabs(o[6] - kd) > 1e-8 * (1.0 + kd) ||
        fabs(o[7] - sd) > 1e-8 * (1.0 + sd) || fabs(o[8] - r2[0]) > 1e-12 || fabs(o[9] - r2[1]) > 1e-12)
        return -2;
    int k = m < KMK_NOUT ? m : KMK_NOUT;
    memcpy(y, o, sizeof(double) * (size_t)k);
    return k;
}

#endif /* KMK_KERNEL_C */
