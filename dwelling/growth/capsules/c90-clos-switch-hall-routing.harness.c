#include <stdio.h>

#define CSR_CHECK(c) do { if (!(c)) { printf("FAIL line %d: %s\n", __LINE__, #c); return 1; } } while (0)

static uint64_t csr_t_state = 0x853C49E6748FEA9Bu;
static uint32_t csr_t_rand(void)
{
    csr_t_state ^= csr_t_state << 13; csr_t_state ^= csr_t_state >> 7; csr_t_state ^= csr_t_state << 17;
    return (uint32_t)(csr_t_state >> 32);
}
static void csr_t_shuffle(int *perm, int total)
{
    for (int i = 0; i < total; i++) perm[i] = i;
    for (int i = total - 1; i > 0; i--) {
        int j = (int)(csr_t_rand() % (uint32_t)(i + 1)), t = perm[i];
        perm[i] = perm[j]; perm[j] = t;
    }
}

/* Oracle, written from the definition: one connection per ingress and per egress switch on each middle switch. */
static int csr_t_conflicts(int n, int r, int m, const int *perm, const int *middle)
{
    int bad = 0;
    for (int i = 0; i < n * r; i++) {
        if (middle[i] < 0 || middle[i] >= m) bad++;
        for (int j = i + 1; j < n * r; j++) {
            if (middle[i] != middle[j]) continue;
            if (i / n == j / n || perm[i] / n == perm[j] / n) bad++;
        }
    }
    return bad;
}

/* A Benes network on `size` terminals is C(2, 2, size/2) around two Benes networks of half the size.
 * Routes `perm`, counts the 2 x 2 switches set and writes the permutation the settings realise. */
static int csr_t_benes(const int *perm, int size, int *realised, int *switches)
{
    int middle[64], sub[2][32], got[2][32];
    if (size == 2) { realised[0] = perm[0]; realised[1] = perm[1]; (*switches)++; return 0; }
    int half = size / 2;
    if (csr_route(2, half, 2, perm, middle) != 0 || csr_verify(2, half, 2, perm, middle) != 0) return 1;
    for (int i = 0; i < size; i++) sub[middle[i]][i / 2] = perm[i] / 2;
    if (csr_t_benes(sub[0], half, got[0], switches) || csr_t_benes(sub[1], half, got[1], switches)) return 1;
    *switches += size;
    for (int i = 0; i < size; i++) {
        int s = middle[i], b = got[s][i / 2];
        /* egress switch b: the terminal fed by subnetwork s is the one whose request rode s */
        int terminal = -1;
        for (int j = 0; j < size; j++) if (perm[j] / 2 == b && middle[j] == s) terminal = perm[j];
        if (terminal < 0) return 1;
        realised[i] = terminal;
    }
    return 0;
}

int main(void)
{
    static int perm[CSR_MAX_T], middle[CSR_MAX_T], realised[64];
    static const int shapes[6][3] = { { 2, 2, 2 }, { 2, 8, 2 }, { 4, 4, 4 }, { 3, 7, 5 }, { 8, 16, 8 }, { 16, 32, 16 } };
    int routed = 0, connections = 0;

    CSR_CHECK(csr_selfcheck() == 0);

    for (int t = 0; t < 240; t++) {
        const int *sh = shapes[t % 6];
        csr_t_shuffle(perm, sh[0] * sh[1]);
        CSR_CHECK(csr_route(sh[0], sh[1], sh[2], perm, middle) == 0);
        CSR_CHECK(csr_t_conflicts(sh[0], sh[1], sh[2], perm, middle) == 0);
        CSR_CHECK(csr_verify(sh[0], sh[1], sh[2], perm, middle) == 0);
        /* with m == n every middle switch is full: exactly r connections each */
        if (sh[2] == sh[0]) {
            int load[CSR_MAX_M] = { 0 };
            for (int i = 0; i < sh[0] * sh[1]; i++) load[middle[i]]++;
            for (int k = 0; k < sh[2]; k++) CSR_CHECK(load[k] == sh[1]);
        }
        routed++;
        connections += sh[0] * sh[1];
    }

    /* The shared invariant with the Benes looping router: Hall decomposition with n = m = 2 is the
     * looping two-colouring, and its recursion sets a whole Benes network. */
    int benes = 0, switch_total = 0;
    for (int t = 0; t < 60; t++) {
        int size = 8 << (t % 4), switches = 0, stages = 0;
        csr_t_shuffle(perm, size);
        CSR_CHECK(csr_t_benes(perm, size, realised, &switches) == 0);
        for (int i = 0; i < size; i++) CSR_CHECK(realised[i] == perm[i]);
        for (int s = size; s > 1; s >>= 1) stages++;
        CSR_CHECK(switches == size * stages - size / 2);
        benes++;
        switch_total += switches;
    }

    /* negative_control: fewer middle switches than inputs per ingress switch cannot carry the load,
     * the router says so, and no assignment at all passes the check. */
    csr_t_shuffle(perm, 4);
    CSR_CHECK(csr_route(2, 2, 1, perm, middle) == -3);
    for (int i = 0; i < 4; i++) middle[i] = 0;
    CSR_CHECK(csr_verify(2, 2, 1, perm, middle) != 0 && csr_t_conflicts(2, 2, 1, perm, middle) > 0);
    /* negative_control: an altered assignment and an altered request are refused. */
    csr_t_shuffle(perm, 16);
    CSR_CHECK(csr_route(4, 4, 4, perm, middle) == 0);
    middle[1] = middle[0];
    CSR_CHECK(csr_verify(4, 4, 4, perm, middle) != 0);
    perm[5] = perm[6];
    CSR_CHECK(csr_route(4, 4, 4, perm, middle) == -2 && csr_verify(4, 4, 4, perm, middle) != 0);
    CSR_CHECK(csr_route(CSR_MAX_N + 1, 2, 32, perm, middle) == -1);

    double x[32], y1[CSR_PORT_K], y2[CSR_PORT_K];
    for (int i = 0; i < 32; i++) x[i] = (double)((int)(csr_t_rand() % 2001u) - 1000) / 1000.0;
    CSR_CHECK(csr_port(x, 32, y1, CSR_PORT_K) == CSR_PORT_K && csr_port(x, 32, y2, CSR_PORT_K) == CSR_PORT_K);
    for (int i = 0; i < CSR_PORT_K; i++) CSR_CHECK(y1[i] == y2[i] && isfinite(y1[i]));
    CSR_CHECK(y1[0] == 16.0 && y1[4] >= 0.0 && y1[4] <= 3.0);
    x[0] = 3.25;
    CSR_CHECK(csr_port(x, 1, y2, 3) == 3 && csr_port(x, 1, NULL, 3) == -1);

    printf("clos-hall: %d permutations routed without conflict (%d connections), %d Benes networks of 8 to 64 terminals realised exactly with %d switches set, m < n refused PASS\n",
           routed, connections, benes, switch_total);
    return 0;
}
