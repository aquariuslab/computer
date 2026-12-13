// Authored by: @greebledmind
/*
 * softspace_libc.c: the small C library linked into programs that `aq softspace run --isa rv32`
 * and the aq compile program stage run under the RV32 word law. Output goes to the UART and the
 * run ends through syscon (the devices of softspace.h). Every function is weak, so a program's
 * own definition wins. %f and %e print the exact decimal value rounded once (ties to even);
 * %g and %a print "(float)" (shortest-form printing is not written yet). stdout and stderr both
 * write to the UART. The platform has no clock: clock_gettime, time and clock give 0.
 */
#include <stdarg.h>
#include <stddef.h>
#include <stdint.h>

#define W __attribute__((weak))
#define UART ((volatile unsigned char *)0x10000000u)
#define SYSCON ((volatile unsigned *)0x11100000u)

/* ── 64-bit division (the compiler calls these on RV32) ─────────────────── */
W uint64_t __udivmoddi4(uint64_t n, uint64_t d, uint64_t *rem) {
  if (d == 0) { /* RISC-V's division by zero: all ones, remainder n */
    if (rem) *rem = n;
    return ~(uint64_t)0;
  }
  uint64_t q = 0, r = 0;
  for (int i = 63; i >= 0; i--) {
    r = (r << 1) | ((n >> i) & 1u);
    if (r >= d) { r -= d; q |= (uint64_t)1 << i; }
  }
  if (rem) *rem = r;
  return q;
}
W uint64_t __udivdi3(uint64_t n, uint64_t d) { return __udivmoddi4(n, d, 0); }
W uint64_t __umoddi3(uint64_t n, uint64_t d) { uint64_t r; __udivmoddi4(n, d, &r); return r; }
W int64_t __divdi3(int64_t n, int64_t d) {
  uint64_t un = n < 0 ? 0 - (uint64_t)n : (uint64_t)n, ud = d < 0 ? 0 - (uint64_t)d : (uint64_t)d;
  uint64_t q = __udivmoddi4(un, ud, 0);
  return (int64_t)(((n < 0) != (d < 0)) ? 0 - q : q);
}
W int64_t __moddi3(int64_t n, int64_t d) {
  uint64_t un = n < 0 ? 0 - (uint64_t)n : (uint64_t)n, ud = d < 0 ? 0 - (uint64_t)d : (uint64_t)d, r;
  __udivmoddi4(un, ud, &r);
  return (int64_t)(n < 0 ? 0 - r : r);
}

/* ── memory and strings ─────────────────────────────────────────────────── */
W void *memcpy(void *dst, const void *src, size_t n) {
  unsigned char *d = dst; const unsigned char *s = src;
  while (n--) *d++ = *s++;
  return dst;
}
W void *memmove(void *dst, const void *src, size_t n) {
  unsigned char *d = dst; const unsigned char *s = src;
  if (d < s) while (n--) *d++ = *s++;
  else { d += n; s += n; while (n--) *--d = *--s; }
  return dst;
}
W void *memset(void *dst, int c, size_t n) {
  unsigned char *d = dst;
  while (n--) *d++ = (unsigned char)c;
  return dst;
}
W int memcmp(const void *a, const void *b, size_t n) {
  const unsigned char *x = a, *y = b;
  for (; n; n--, x++, y++) if (*x != *y) return *x - *y;
  return 0;
}
W size_t strlen(const char *s) { size_t n = 0; while (s[n]) n++; return n; }
W int strcmp(const char *a, const char *b) {
  while (*a && *a == *b) { a++; b++; }
  return (unsigned char)*a - (unsigned char)*b;
}
W int strncmp(const char *a, const char *b, size_t n) {
  for (; n; n--, a++, b++) { if (*a != *b || !*a) return (unsigned char)*a - (unsigned char)*b; }
  return 0;
}
W char *strcpy(char *dst, const char *src) { char *d = dst; while ((*d++ = *src++)) {} return dst; }
W char *strchr(const char *s, int c) {
  for (;; s++) { if (*s == (char)c) return (char *)s; if (!*s) return 0; }
}

/* ── allocation and exit ────────────────────────────────────────────────── */
#ifndef SOFTSPACE_MALLOC_BYTES
#define SOFTSPACE_MALLOC_BYTES 8192
#endif
static unsigned char heap[SOFTSPACE_MALLOC_BYTES] __attribute__((aligned(16)));
static size_t heap_top;
W void *malloc(size_t n) {
  size_t at = (heap_top + 7u) & ~(size_t)7u;
  if (n > SOFTSPACE_MALLOC_BYTES - at) return 0;
  heap_top = at + n;
  return heap + at;
}
W void *calloc(size_t count, size_t size) {
  if (size && count > (size_t)-1 / size) return 0;
  void *p = malloc(count * size);
  return p ? memset(p, 0, count * size) : 0; /* the arena starts blank; this also clears reuse */
}
W void free(void *p) { (void)p; }
W void *aligned_alloc(size_t align, size_t n) {
  if (!align || (align & (align - 1))) return 0;
  size_t at = (heap_top + align - 1) & ~(align - 1);
  if (at > SOFTSPACE_MALLOC_BYTES || n > SOFTSPACE_MALLOC_BYTES - at) return 0;
  heap_top = at + n;
  return heap + at;
}
/* The platform has no clock: time stands still at 0 (a run is the same every time). */
struct timespec { long tv_sec; long tv_nsec; };
W int clock_gettime(int id, struct timespec *t) { (void)id; t->tv_sec = 0; t->tv_nsec = 0; return 0; }
W long time(long *t) { if (t) *t = 0; return 0; }
W long clock(void) { return 0; }
W void exit(int code) {
  *SYSCON = code ? ((unsigned)code << 16) | 0x3333u : 0x5555u;
  for (;;) {}
}
W void abort(void) { exit(134); }
W int abs(int v) { return v < 0 ? -v : v; }

/* ── output ─────────────────────────────────────────────────────────────── */
W int putchar(int c) { UART[0] = (unsigned char)c; return (unsigned char)c; }
W int puts(const char *s) { while (*s) putchar(*s++); putchar('\n'); return 0; }
W int getchar(void) { return (UART[5] & 1) ? UART[0] : -1; }

typedef struct { char *buf; size_t cap, len; int to_uart; } Sink;
static void put(Sink *k, char c) {
  if (k->to_uart) putchar(c);
  else if (k->len + 1 < k->cap) k->buf[k->len] = c;
  k->len++;
}

static void emit_num(Sink *k, uint64_t v, int neg, unsigned base, int upper, int width, int prec, int left, int zero, char sign, int alt) {
  char digits[24];
  int n = 0;
  int nonzero = v != 0;
  const char *set = upper ? "0123456789ABCDEF" : "0123456789abcdef";
  if (!(v == 0 && prec == 0)) {
    while (v >> 32) { digits[n++] = set[v % base]; v /= base; } /* 64-bit division only while it is needed */
    uint32_t w = (uint32_t)v;
    do { digits[n++] = set[w % base]; w /= base; } while (w);
  }
  int zeros = prec > n ? prec - n : 0;
  if (alt && base == 8 && zeros == 0 && (n == 0 || digits[n - 1] != '0')) zeros = 1;
  const char *prefix = alt && base == 16 && nonzero ? (upper ? "0X" : "0x") : "";
  char sg = neg ? '-' : sign;
  int body = n + zeros + (sg ? 1 : 0) + (int)(prefix[0] ? 2 : 0);
  int pad = width > body ? width - body : 0;
  if (zero && !left && prec < 0) { zeros += pad; pad = 0; }
  if (!left) while (pad--) put(k, ' ');
  if (sg) put(k, sg);
  for (const char *p = prefix; *p; p++) put(k, *p);
  while (zeros--) put(k, '0');
  while (n) put(k, digits[--n]);
  if (left) while (pad-- > 0) put(k, ' ');
}

/* ── %f and %e: the exact decimal value of a double, rounded once (ties to even) ── */
/* A double is M * 2^E. Its integer part is a big binary number (up to 1024 bits) turned into
 * decimal by repeated division by 10^9; its fraction (up to 1074 bits) gives one digit per
 * multiplication by 10. Digits are produced until the requested count plus one, and a sticky
 * flag says whether anything nonzero remains, so the rounding is exact. */
#define BIG_WORDS 36
typedef struct { uint32_t w[BIG_WORDS]; int n; } Big; /* little-endian words, n used */

/* b /= 10000, returning the remainder: 16 bits at a time, so each step is one 32-bit divu */
static uint32_t big_div10k(Big *b) {
  uint32_t r = 0;
  for (int i = b->n - 1; i >= 0; i--) {
    uint32_t w = b->w[i];
    uint32_t cur = (r << 16) | (w >> 16), qh = cur / 10000u;
    r = cur - qh * 10000u;
    cur = (r << 16) | (w & 0xffffu);
    uint32_t ql = cur / 10000u;
    r = cur - ql * 10000u;
    b->w[i] = (qh << 16) | ql;
  }
  while (b->n > 0 && !b->w[b->n - 1]) b->n--;
  return r;
}

typedef struct {
  char d[1100]; /* integer digits then fraction digits */
  int nint;     /* digits before the point */
  int n;        /* digits held */
  int sticky;   /* a nonzero remainder lies beyond d[n-1] */
} Decimal;

/* The decimal digits of |x| = m * 2^e: every integer digit, then fraction digits until
 * frac_wanted + 1 fraction digits (frac_wanted >= 0) or sig_wanted + 1 significant digits are
 * held; sticky says whether anything nonzero is left. The integer part is divided by 10^4 and
 * the fraction multiplied by 10^4, four digits a step. */
static void decimal_of(uint64_t m, int e, int frac_wanted, int sig_wanted, Decimal *out) {
  Big ip = {{0}, 0};
  uint32_t fr[BIG_WORDS + 1] = {0};
  int fbits = 0, lo = 0, top = 0; /* the fraction is fr / 2^fbits; words below lo are zero */
  if (e >= 0) {
    ip.w[0] = (uint32_t)m; ip.w[1] = (uint32_t)(m >> 32); ip.n = 2;
    int words = e / 32, bits = e % 32;
    for (int i = ip.n - 1 + words + 1; i >= 0; i--) {
      int src = i - words;
      uint32_t hi = src >= 0 && src < 2 ? ip.w[src] : 0, lw = src - 1 >= 0 && src - 1 < 2 ? ip.w[src - 1] : 0;
      ip.w[i] = bits ? (hi << bits) | (lw >> (32 - bits)) : hi;
    }
    ip.n = 2 + words + 1;
  } else {
    int sh = -e;
    uint64_t ipart = sh >= 64 ? 0 : m >> sh;
    uint64_t fpart = sh >= 64 ? m : m & (((uint64_t)1 << sh) - 1);
    ip.w[0] = (uint32_t)ipart; ip.w[1] = (uint32_t)(ipart >> 32); ip.n = 2;
    fbits = sh;
    /* fpart sits at bit 0 */
    fr[0] = (uint32_t)fpart; fr[1] = (uint32_t)(fpart >> 32);
    top = fbits / 32 + 1;
  }
  while (ip.n > 0 && !ip.w[ip.n - 1]) ip.n--;
  char rev[330]; int nr = 0;
  while (ip.n > 0) { uint32_t r = big_div10k(&ip); for (int i = 0; i < 4; i++) { rev[nr++] = (char)('0' + r % 10); r /= 10; } }
  while (nr > 1 && rev[nr - 1] == '0') nr--;
  if (nr == 0) rev[nr++] = '0';
  out->nint = nr;
  out->n = 0;
  for (int i = nr - 1; i >= 0; i--) out->d[out->n++] = rev[i];
  int sig_have = (nr == 1 && out->d[0] == '0') ? 0 : nr, fd = 0;
  int wi = fbits / 32, bi = fbits % 32;
  for (;;) {
    while (lo < top && !fr[lo]) lo++;
    if (lo >= top) break; /* nothing left */
    if (frac_wanted >= 0 ? fd > frac_wanted : sig_have > sig_wanted) break;
    if (out->n + 4 >= (int)sizeof out->d) break;
    uint32_t carry = 0;
    for (int i = lo; i <= top; i++) { uint64_t cur = (uint64_t)fr[i] * 10000u + carry; fr[i] = (uint32_t)cur; carry = (uint32_t)(cur >> 32); }
    uint32_t group = (fr[wi] >> bi) | (bi ? fr[wi + 1] << (32 - bi) : 0);
    fr[wi] &= bi ? ((1u << bi) - 1) : 0;
    fr[wi + 1] = 0;
    for (int k = 3; k >= 0; k--) { out->d[out->n + k] = (char)('0' + group % 10); group /= 10; }
    for (int k = 0; k < 4; k++) { if (sig_have || out->d[out->n + k] != '0') sig_have++; }
    out->n += 4;
    fd += 4;
  }
  while (lo < top && !fr[lo]) lo++;
  out->sticky = lo < top;
}

/* round the digit string at position keep (digits [0, keep) stay); returns 1 if a carry made a new leading digit */
static int round_digits(char *d, int n, int keep, int sticky) {
  if (keep >= n) return 0;
  int next = d[keep] - '0';
  int rest = sticky;
  for (int i = keep + 1; i < n; i++) if (d[i] != '0') rest = 1;
  int up = next > 5 || (next == 5 && (rest || (keep > 0 && ((d[keep - 1] - '0') & 1))));
  if (next == 5 && !rest && keep == 0) up = 0; /* 0.5 → 0 (even) */
  if (!up) return 0;
  for (int i = keep - 1; i >= 0; i--) {
    if (d[i] == '9') d[i] = '0';
    else { d[i]++; return 0; }
  }
  return 1;
}

static void emit_float(Sink *k, uint64_t u, char conv, int width, int prec, int left, int zero, char sign, int alt) {
  int neg = (int)(u >> 63), e = (int)((u >> 52) & 0x7ff);
  uint64_t frac = u & 0x000fffffffffffffull;
  char buf[1200]; int n = 0;
  int upper = conv == 'F' || conv == 'E';
  if (prec < 0) prec = 6;
  if (e == 0x7ff) {
    const char *t = frac ? (upper ? "NAN" : "nan") : (upper ? "INF" : "inf");
    if (frac) neg = 0;
    for (; *t; t++) buf[n++] = *t;
    zero = 0;
  } else {
    uint64_t m = e ? frac | ((uint64_t)1 << 52) : frac;
    int ex = e ? e - 1075 : -1074;
    Decimal D;
    if (conv == 'f' || conv == 'F') {
      decimal_of(m, ex, prec, 0, &D);
      int keep = D.nint + prec;
      while (D.n < keep) D.d[D.n++] = '0';
      int carry = round_digits(D.d, D.n, keep, D.sticky);
      if (carry) buf[n++] = '1';
      for (int i = 0; i < D.nint; i++) buf[n++] = D.d[i];
      if (prec || alt) buf[n++] = '.';
      for (int i = 0; i < prec; i++) buf[n++] = D.d[D.nint + i];
    } else { /* e, E */
      decimal_of(m, ex, -1, prec + 1, &D);
      int first = 0;
      while (first < D.n && D.d[first] == '0') first++;
      int exp10;
      if (first == D.n) { /* zero */
        exp10 = 0;
        buf[n++] = '0';
        if (prec || alt) buf[n++] = '.';
        for (int i = 0; i < prec; i++) buf[n++] = '0';
      } else {
        exp10 = D.nint - 1 - first;
        char *sd = D.d + first;
        int sn = D.n - first;
        while (sn < prec + 1) sd[sn++] = '0';
        if (round_digits(sd, sn, prec + 1, D.sticky)) { sd[0] = '1'; for (int i = 1; i <= prec; i++) sd[i] = '0'; exp10++; }
        buf[n++] = sd[0];
        if (prec || alt) buf[n++] = '.';
        for (int i = 1; i <= prec; i++) buf[n++] = sd[i];
      }
      buf[n++] = upper ? 'E' : 'e';
      buf[n++] = exp10 < 0 ? '-' : '+';
      int ae = exp10 < 0 ? -exp10 : exp10;
      if (ae >= 100) buf[n++] = (char)('0' + ae / 100);
      buf[n++] = (char)('0' + (ae / 10) % 10);
      buf[n++] = (char)('0' + ae % 10);
    }
  }
  char sg = neg ? '-' : sign;
  int body = n + (sg ? 1 : 0);
  int pad = width > body ? width - body : 0;
  if (!left && !zero) while (pad-- > 0) put(k, ' ');
  if (sg) put(k, sg);
  if (!left && zero) while (pad-- > 0) put(k, '0');
  for (int i = 0; i < n; i++) put(k, buf[i]);
  if (left) while (pad-- > 0) put(k, ' ');
}

static int format(Sink *k, const char *f, va_list ap) {
  for (; *f; f++) {
    if (*f != '%') { put(k, *f); continue; }
    int left = 0, zero = 0, alt = 0, width = 0, prec = -1;
    char sign = 0;
    for (;; f++) {
      if (f[1] == '-') left = 1;
      else if (f[1] == '0') zero = 1;
      else if (f[1] == '+') sign = '+';
      else if (f[1] == ' ') { if (!sign) sign = ' '; }
      else if (f[1] == '#') alt = 1;
      else break;
    }
    f++;
    if (*f == '*') { width = va_arg(ap, int); if (width < 0) { left = 1; width = -width; } f++; }
    else while (*f >= '0' && *f <= '9') width = width * 10 + (*f++ - '0');
    if (*f == '.') {
      f++;
      prec = 0;
      if (*f == '*') { prec = va_arg(ap, int); f++; }
      else while (*f >= '0' && *f <= '9') prec = prec * 10 + (*f++ - '0');
    }
    int len = 0; /* 1 h, 2 hh, 3 l, 4 ll / j, 5 z / t */
    if (*f == 'h') { len = 1; if (*++f == 'h') { len = 2; f++; } }
    else if (*f == 'l') { len = 3; if (*++f == 'l') { len = 4; f++; } }
    else if (*f == 'j') { len = 4; f++; }
    else if (*f == 'z' || *f == 't') { len = 5; f++; }
    char c = *f;
    if (!c) break;
    if (c == 'd' || c == 'i') {
      int64_t v = len == 4 ? va_arg(ap, long long) : len == 3 ? va_arg(ap, long) : len == 5 ? (int64_t)va_arg(ap, ptrdiff_t) : va_arg(ap, int);
      if (len == 1) v = (short)v; else if (len == 2) v = (signed char)v;
      emit_num(k, v < 0 ? 0 - (uint64_t)v : (uint64_t)v, v < 0, 10, 0, width, prec, left, zero, sign, 0);
    } else if (c == 'u' || c == 'x' || c == 'X' || c == 'o') {
      uint64_t v = len == 4 ? va_arg(ap, unsigned long long) : len == 3 ? va_arg(ap, unsigned long) : len == 5 ? va_arg(ap, size_t) : va_arg(ap, unsigned);
      if (len == 1) v = (unsigned short)v; else if (len == 2) v = (unsigned char)v;
      emit_num(k, v, 0, c == 'o' ? 8 : c == 'u' ? 10 : 16, c == 'X', width, prec, left, zero, 0, alt);
    } else if (c == 'p') {
      emit_num(k, (uintptr_t)va_arg(ap, void *), 0, 16, 0, width, -1, left, 0, 0, 1);
    } else if (c == 'c') {
      int pad = width > 1 ? width - 1 : 0;
      if (!left) while (pad--) put(k, ' ');
      put(k, (char)va_arg(ap, int));
      if (left) while (pad-- > 0) put(k, ' ');
    } else if (c == 's') {
      const char *s = va_arg(ap, const char *);
      if (!s) s = "(null)";
      int n = 0;
      while (s[n] && (prec < 0 || n < prec)) n++;
      int pad = width > n ? width - n : 0;
      if (!left) while (pad--) put(k, ' ');
      for (int i = 0; i < n; i++) put(k, s[i]);
      if (left) while (pad-- > 0) put(k, ' ');
    } else if (c == 'f' || c == 'F' || c == 'e' || c == 'E') {
      union { double d; uint64_t u; } v = {.d = va_arg(ap, double)};
      emit_float(k, v.u, c, width, prec, left, zero, sign, alt);
    } else if (c == 'g' || c == 'G' || c == 'a' || c == 'A') {
      (void)va_arg(ap, double); /* shortest-form printing is not written yet */
      for (const char *s = "(float)"; *s; s++) put(k, *s);
    } else if (c == 'n') {
      *va_arg(ap, int *) = (int)k->len;
    } else {
      put(k, c); /* %% and anything unknown */
    }
  }
  return (int)k->len;
}

/* stdout and stderr both go to the UART: the platform has one output tape */
struct softspace_file { int fd; };
static struct softspace_file files[2] = {{1}, {2}};
W struct softspace_file *stdout = &files[0];
W struct softspace_file *stderr = &files[1];
W int vfprintf(struct softspace_file *f, const char *fmt, va_list ap) { (void)f; Sink k = {0, 0, 0, 1}; return format(&k, fmt, ap); }
W int fprintf(struct softspace_file *f, const char *fmt, ...) { va_list ap; va_start(ap, fmt); int n = vfprintf(f, fmt, ap); va_end(ap); return n; }
W int fputs(const char *s, struct softspace_file *f) { (void)f; while (*s) putchar(*s++); return 0; }
W int fputc(int c, struct softspace_file *f) { (void)f; return putchar(c); }
W int fflush(struct softspace_file *f) { (void)f; return 0; }

W int vprintf(const char *fmt, va_list ap) { Sink k = {0, 0, 0, 1}; return format(&k, fmt, ap); }
W int printf(const char *fmt, ...) { va_list ap; va_start(ap, fmt); int n = vprintf(fmt, ap); va_end(ap); return n; }
W int vsnprintf(char *out, size_t n, const char *fmt, va_list ap) {
  Sink k = {out, n, 0, 0};
  int r = format(&k, fmt, ap);
  if (n) out[k.len < n ? k.len : n - 1] = 0;
  return r;
}
W int snprintf(char *out, size_t n, const char *fmt, ...) { va_list ap; va_start(ap, fmt); int r = vsnprintf(out, n, fmt, ap); va_end(ap); return r; }
W int sprintf(char *out, const char *fmt, ...) { va_list ap; va_start(ap, fmt); int r = vsnprintf(out, (size_t)-1 / 2, fmt, ap); va_end(ap); return r; }
