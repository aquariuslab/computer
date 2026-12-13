// Authored by: @greebledmind
/*
 * softspace_alloc.c: reversible allocation and release (Principia §8.2, eq. 17) with a
 * coalescing interval free list (aquarius-ramblings canon v2, invariant 5, IMP-5: "coalescing
 * interval free-lists (never monotonic next_free_pid++)", free_list_fragments == 1,
 * leaked_slots == 0). For programs run by aq on the egress path; its strong malloc, calloc,
 * realloc, aligned_alloc and free take the place of the C library's weak bump allocator
 * (softspace_libc.c, unchanged).
 *
 *   (H, q::F', ⊥)  ⟷  (H ∪ {q ↦ 0}, F', q)
 *
 * - F is one list of free intervals in address order. At the start it is one interval: the
 *   whole reserve. Allocation takes the first interval that fits (the head, in the common case)
 *   and splits it; release blanks the block (q ↦ 0), puts it back in address order and merges it
 *   with the intervals beside it. When every block is released, F is one interval again.
 * - Blocks are blank when they are allocated: release writes zeros over the block and over any
 *   interval header it absorbs. Under the word law those stores follow the record rule of part 1.
 *   Allocation checks that the block is blank; a block written after its release (use after free)
 *   ends the run with status 125, a release of a block that is not allocated with status 124.
 * - The reserve is a region above the program's first window whose address and size the loader
 *   writes into __softspace_heap_base and __softspace_heap_room; memory there is made when first
 *   written, so allocation activates reserved capacity (§8.2). Without a reserve (a nested run)
 *   the pool is a static 8 KiB arena.
 * - softspace_pool_check() checks Prop. 8.2: the free intervals and the allocated blocks tile the
 *   reserve, F is in address order with no two intervals touching, and the counters agree.
 *   softspace_pool_check_blank() also requires every free byte outside the headers to be zero.
 * - The counters (active blocks, the peak, fragments, the highest address reached) are words aq
 *   reads at the boundary for the ledger.
 *
 * Blocks are 16-aligned; aligned_alloc serves alignments up to 16 and gives 0 for a larger one.
 */
#include <stddef.h>
#include <string.h>

#define UNIT 16u                 /* block granularity and alignment */
#define ALLOCATED 1u             /* `next` of an allocated block */

void exit(int code);

volatile unsigned __softspace_heap_base;   /* written by the loader: the reserve */
volatile unsigned __softspace_heap_room;
unsigned __softspace_pool_active;          /* blocks allocated now (leaked_slots at the end) */
unsigned __softspace_pool_peak;            /* the most at once */
unsigned __softspace_pool_activated;       /* bytes of the reserve reached so far (the high mark) */
unsigned __softspace_pool_allocs;
unsigned __softspace_pool_releases;
unsigned __softspace_pool_fragments;       /* free intervals now (1 when everything is released) */

typedef struct { unsigned size, next, pad0, pad1; } hdr;   /* size includes the header */

static unsigned head;            /* the first free interval, or 0 */
static int ready;
static unsigned char fallback[8192] __attribute__((aligned(16)));

static unsigned base(void) { return __softspace_heap_room ? __softspace_heap_base : (unsigned)(size_t)fallback; }
static unsigned room(void) { return __softspace_heap_room ? __softspace_heap_room : (unsigned)sizeof fallback; }
#define H(a) ((hdr *)(size_t)(a))

static void start(void) {
  head = base();
  H(head)->size = room() & ~(UNIT - 1);
  H(head)->next = 0;
  __softspace_pool_fragments = 1;
  ready = 1;
}

static int blank_bytes(unsigned a, unsigned n) {
  const unsigned *w = (const unsigned *)(size_t)a;
  for (unsigned i = 0; i < n / 4; i++) if (w[i]) return 0;
  return 1;
}
static void zero_bytes(unsigned a, unsigned n) {
  unsigned *w = (unsigned *)(size_t)a;
  for (unsigned i = 0; i < n / 4; i++) w[i] = 0;
}

void *malloc(size_t n) {
  if (!ready) start();
  if (n > room()) return 0;
  const unsigned need = (unsigned)((n + UNIT - 1) & ~(size_t)(UNIT - 1)) + sizeof(hdr);
  unsigned prev = 0;
  for (unsigned a = head; a; prev = a, a = H(a)->next) {
    const unsigned size = H(a)->size, next = H(a)->next;
    if (size < need) continue;
    unsigned rest;
    if (size - need >= 2 * sizeof(hdr)) {          /* split: the rest stays free, in place */
      rest = a + need;
      H(rest)->size = size - need;
      H(rest)->next = next;
    } else {
      rest = next;
      __softspace_pool_fragments--;
    }
    if (prev) H(prev)->next = rest; else head = rest;
    const unsigned got = rest == next ? size : need;
    if (!blank_bytes(a + sizeof(hdr), got - sizeof(hdr))) exit(125);  /* written after release */
    H(a)->size = got;
    H(a)->next = ALLOCATED;
    if (a + got - base() > __softspace_pool_activated) __softspace_pool_activated = a + got - base();
    __softspace_pool_allocs++;
    if (++__softspace_pool_active > __softspace_pool_peak) __softspace_pool_peak = __softspace_pool_active;
    return H(a) + 1;
  }
  return 0;
}

void free(void *p) {
  if (!p) return;
  const unsigned a = (unsigned)(size_t)((hdr *)p - 1);
  if (!ready || a < base() || a >= base() + room() || H(a)->next != ALLOCATED) exit(124);
  unsigned size = H(a)->size;
  zero_bytes(a + sizeof(hdr), size - sizeof(hdr));      /* q ↦ 0 */
  /* the free intervals before and after a, in address order */
  unsigned prev = 0, next = head;
  while (next && next < a) { prev = next; next = H(next)->next; }
  if (next && a + size == next) {                        /* merge with the next interval */
    const unsigned nsize = H(next)->size, nnext = H(next)->next;
    zero_bytes(next, sizeof(hdr));
    size += nsize;
    next = nnext;
    __softspace_pool_fragments--;
  }
  if (prev && prev + H(prev)->size == a) {               /* merge into the previous interval */
    zero_bytes(a, sizeof(hdr));
    H(prev)->size += size;
    H(prev)->next = next;
  } else {
    H(a)->size = size;
    H(a)->next = next;
    if (prev) H(prev)->next = a; else head = a;
    __softspace_pool_fragments++;
  }
  __softspace_pool_releases++;
  __softspace_pool_active--;
}

void *calloc(size_t count, size_t size) {
  if (size && count > (size_t)-1 / size) return 0;
  return malloc(count * size);            /* blocks are blank when they are allocated */
}

void *realloc(void *p, size_t n) {
  if (!p) return malloc(n);
  if (!n) { free(p); return 0; }
  const size_t have = H((unsigned)(size_t)((hdr *)p - 1))->size - sizeof(hdr);
  if (n <= have) return p;
  void *q = malloc(n);
  if (!q) return 0;
  memcpy(q, p, have);
  free(p);
  return q;
}

void *aligned_alloc(size_t align, size_t n) {
  if (!align || (align & (align - 1)) || align > UNIT) return 0;
  return malloc(n);
}

/* Prop. 8.2: free intervals and allocated blocks tile the reserve; F is ordered and coalesced. */
static int pool_walk(int read_free) {
  if (!ready) return 0;
  unsigned a = base(), end = base() + (room() & ~(UNIT - 1)), f = head, fragments = 0, active = 0;
  while (a < end) {
    const unsigned size = H(a)->size;
    if (size < sizeof(hdr) || size % UNIT || a + size > end) return 1;
    if (a == f) {                                          /* a free interval: the next in F */
      const unsigned next = H(a)->next;
      if (next && next <= a + size) return 2;              /* out of order, or touching: not coalesced */
      if (read_free && !blank_bytes(a + sizeof(hdr), size - sizeof(hdr))) return 3;
      fragments++;
      f = next;
    } else if (H(a)->next == ALLOCATED) {
      active++;
    } else {
      return 4;
    }
    a += size;
  }
  if (f || fragments != __softspace_pool_fragments || active != __softspace_pool_active) return 5;
  return 0;
}
int softspace_pool_check(void) { return pool_walk(0); }
int softspace_pool_check_blank(void) { return pool_walk(1); }
