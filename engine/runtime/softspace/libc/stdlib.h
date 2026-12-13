// Authored by: @greebledmind
/* stdlib.h for programs run by aq softspace. malloc is a bump allocator over a static arena:
 * free does nothing. exit and abort end the run through syscon. */
#ifndef SOFTSPACE_STDLIB_H
#define SOFTSPACE_STDLIB_H
#include <stddef.h>
#define EXIT_SUCCESS 0
#define EXIT_FAILURE 1
void *malloc(size_t n);
void *calloc(size_t count, size_t size);
void free(void *p);
void *aligned_alloc(size_t align, size_t n);
void exit(int code) __attribute__((noreturn));
void abort(void) __attribute__((noreturn));
int abs(int v);
#endif
