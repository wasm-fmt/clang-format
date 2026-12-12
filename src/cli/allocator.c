// Route all libc and C++ allocations to the core, including libc's private
// aliases. Linking a second allocator would allow the two heaps to collide.
#include <stdlib.h>
#define IMPORT(name)                                                           \
  __attribute__((import_module("./clang-format.wasm"), import_name(#name)))
IMPORT(malloc) void *core_malloc(size_t);
IMPORT(calloc) void *core_calloc(size_t, size_t);
IMPORT(free) void core_free(void *);
IMPORT(realloc) void *core_realloc(void *, size_t);
IMPORT(aligned_alloc) void *core_aligned_alloc(size_t, size_t);
IMPORT(posix_memalign) int core_memalign(void **, size_t, size_t);

void *malloc(size_t n) { return core_malloc(n); }
void *calloc(size_t n, size_t size) { return core_calloc(n, size); }
void *realloc(void *p, size_t n) { return core_realloc(p, n); }
void free(void *p) { core_free(p); }
void *aligned_alloc(size_t alignment, size_t size) {
  return core_aligned_alloc(alignment, size);
}
int posix_memalign(void **p, size_t alignment, size_t size) {
  return core_memalign(p, alignment, size);
}
extern __typeof(malloc) __libc_malloc __attribute__((alias("malloc")));
extern __typeof(calloc) __libc_calloc __attribute__((alias("calloc")));
extern __typeof(free) __libc_free __attribute__((alias("free")));
