// Authored by: @greebledmind
// programs.rs: freestanding Rust for the native IR tests (Rust -> LLVM IR -> native IR -> C).
#![no_std]

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    loop {}
}

/// Integer square root by Newton's method (wrapping arithmetic, no panics).
#[no_mangle]
pub extern "C" fn isqrt(n: u32) -> u32 {
    if n < 2 {
        return n;
    }
    let mut x = n;
    let mut y = (x >> 1) + (x & 1);
    while y < x {
        x = y;
        y = (x + n / x) >> 1;
    }
    x
}

/// Sieve of Eratosthenes in a local array: the number of primes below `limit` (≤ 256).
#[no_mangle]
pub extern "C" fn count_primes(limit: u32) -> u32 {
    let mut composite = [false; 256];
    let limit = if limit > 256 { 256 } else { limit } as usize;
    let mut count = 0u32;
    let mut i = 2usize;
    while i < limit {
        if !composite[i] {
            count = count.wrapping_add(1);
            let mut j = i * i;
            while j < limit {
                composite[j] = true;
                j += i;
            }
        }
        i += 1;
    }
    count
}

/// Reverse a byte buffer in place.
#[no_mangle]
pub extern "C" fn reverse(p: *mut u8, n: u32) {
    let s = unsafe { core::slice::from_raw_parts_mut(p, n as usize) };
    let (mut i, mut j) = (0usize, s.len());
    while i + 1 < j {
        j -= 1;
        s.swap(i, j);
        i += 1;
    }
}
