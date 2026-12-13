// Authored by: @greebledmind
// programs.cpp: freestanding C++ for the native IR tests (templates, classes, references).
typedef unsigned u32;

template <typename T, int N>
struct Ring {
    T items[N];
    u32 head = 0, count = 0;
    void push(const T &x) {
        items[(head + count) % N] = x;
        if (count < N) count++; else head = (head + 1) % N;
    }
    T sum() const {
        T s = 0;
        for (u32 i = 0; i < count; i++) s += items[(head + i) % N];
        return s;
    }
};

template <typename T> static T clamp(T x, T lo, T hi) { return x < lo ? lo : x > hi ? hi : x; }

/* Moving sum of the last 5 values of a generated sequence. */
extern "C" u32 ring_sum(u32 n) {
    Ring<u32, 5> r;
    u32 x = 1;
    for (u32 i = 0; i < n; i++) { x = x * 1664525u + 1013904223u; r.push(clamp<u32>(x >> 20, 100u, 3000u)); }
    return r.sum();
}
