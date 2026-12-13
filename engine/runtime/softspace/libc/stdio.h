// Authored by: @greebledmind
/* stdio.h for programs run by aq softspace: output goes to the UART (see softspace.h). */
#ifndef SOFTSPACE_STDIO_H
#define SOFTSPACE_STDIO_H
#include <stdarg.h>
#include <stddef.h>
#define EOF (-1)
typedef struct softspace_file FILE;
extern FILE *stdout;
extern FILE *stderr; /* both write to the UART */
int fprintf(FILE *f, const char *fmt, ...) __attribute__((format(printf, 2, 3)));
int vfprintf(FILE *f, const char *fmt, va_list ap);
int fputs(const char *s, FILE *f);
int fputc(int c, FILE *f);
int fflush(FILE *f);
int putchar(int c);
int puts(const char *s);
int getchar(void);
int printf(const char *fmt, ...) __attribute__((format(printf, 1, 2)));
int vprintf(const char *fmt, va_list ap);
int sprintf(char *out, const char *fmt, ...) __attribute__((format(printf, 2, 3)));
int snprintf(char *out, size_t n, const char *fmt, ...) __attribute__((format(printf, 3, 4)));
int vsnprintf(char *out, size_t n, const char *fmt, va_list ap);
#endif
