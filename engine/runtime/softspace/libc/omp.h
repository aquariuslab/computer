// Authored by: @greebledmind
/* omp.h for programs run by aq softspace. A run has one execution token: programs are compiled
 * without -fopenmp, so `#pragma omp` regions run once, in order, on that token. The timer reads
 * 0, as the clock does (time.h). */
#ifndef SOFTSPACE_OMP_H
#define SOFTSPACE_OMP_H
double omp_get_wtime(void);
#endif
