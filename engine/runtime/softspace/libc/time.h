// Authored by: @greebledmind
/* time.h for programs run by aq softspace. The platform has no clock: time stands still at 0,
 * so a run gives the same output every time. */
#ifndef SOFTSPACE_TIME_H
#define SOFTSPACE_TIME_H
typedef long time_t;
typedef long clock_t;
#define CLOCKS_PER_SEC 1000000l
#define CLOCK_REALTIME 0
#define CLOCK_MONOTONIC 1
struct timespec { time_t tv_sec; long tv_nsec; };
int clock_gettime(int id, struct timespec *t);
time_t time(time_t *t);
clock_t clock(void);
#endif
