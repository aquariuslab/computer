// Authored by: @greebledmind
/* printf formats checked against the host's printf (tests/softspace-libc.test.ts). */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int main(void) {
  int ints[] = {0, 1, -1, 42, -42, 2147483647, (int)0x80000000, 1000000};
  for (unsigned i = 0; i < sizeof ints / sizeof ints[0]; i++) {
    int v = ints[i];
    printf("[%d|%i|%5d|%-5d|%05d|%+d|% d|%.3d|%8.3d|%-8.3d|%u|%x|%X|%#x|%o|%#o|%hd|%hhd|%hu|%hhx]\n",
           v, v, v, v, v, v, v, v, v, v, (unsigned)v, (unsigned)v, (unsigned)v, (unsigned)v, (unsigned)v, (unsigned)v,
           (short)v, (signed char)v, (unsigned short)v, (unsigned char)v);
  }
  long long ll[] = {0, -1, 9223372036854775807LL, (long long)0x8000000000000000ULL, 1234567890123LL, -987654321098LL};
  for (unsigned i = 0; i < sizeof ll / sizeof ll[0]; i++)
    printf("[%lld|%llu|%llx|%20lld|%-20lld|%.15lld]\n", ll[i], (unsigned long long)ll[i], (unsigned long long)ll[i], ll[i], ll[i], ll[i]);
  printf("[%s|%10s|%-10s|%.3s|%*d|%-*d|%.*s|%c|%3c|%-3c|%%]\n", "abc", "abc", "abc", "abcdef", 6, 7, 6, 7, 2, "xyz", 'q', 'r', 's');
  printf("[%.0d|%.0x|%#.0o|%5.0d]\n", 0, 0, 0, 0);
  char buf[16];
  int n = snprintf(buf, sizeof buf, "%s-%d-%s", "truncated", 12345, "text");
  printf("[%d|%s|%zu]\n", n, buf, strlen(buf));
  sprintf(buf, "%04x", 0xbeef);
  puts(buf);
  char a[8] = "abcdefg", b[8];
  memcpy(b, a, 8);
  memmove(a + 1, a, 6);
  printf("[%s|%s|%d|%d|%d]\n", a, b, memcmp(a, b, 8) != 0, strcmp("abc", "abd") < 0, strncmp("abcx", "abcy", 3));
  int *p = calloc(4, sizeof(int));
  p[3] = 9;
  printf("[%d|%d]\n", p[0], p[3]);
  uint64_t q = 0xfedcba9876543210ULL;
  printf("[%llu|%llu|%lld|%lld]\n", (unsigned long long)(q / 1000000007ULL), (unsigned long long)(q % 1000000007ULL), (long long)(-123456789012345LL / 977), (long long)(-123456789012345LL % 977));
  return 3;
}
