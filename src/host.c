// Single-threaded libc hooks shared by the engine and the CLI.
#include <errno.h>
#include <stdlib.h>
#include <sys/stat.h>
#include <sys/uio.h>
#include <time.h>
#include <unistd.h>

char *getenv(const char *name) { return NULL; }

time_t time(time_t *out) {
  if (out)
    *out = 0;
  return 0;
}

// The SDK's single-threaded futex fallback references this even when no
// thread ever blocks.
int __clock_nanosleep(clockid_t id, int flags, const struct timespec *duration,
                      struct timespec *remaining) {
  return ENOSYS;
}

int fstat(int fd, struct stat *out) {
  errno = EBADF;
  return -1;
}

// The SDK also defines lseek as a function-like macro.
#undef lseek
off_t lseek(int fd, off_t offset, int whence) {
  errno = ESPIPE;
  return -1;
}

// libc's stdio calls the internal alias directly.
extern __typeof(lseek) __lseek __attribute__((alias("lseek")));

#ifndef CLANG_FORMAT_CLI
_Noreturn void _Exit(int status) { __builtin_trap(); }

int close(int fd) {
  errno = EBADF;
  return -1;
}

// Diagnostics are returned through the formatting API. Discard writes to
// stdout and stderr that LLVM performs in addition to returning an error.
ssize_t write(int fd, const void *data, size_t size) {
  if (fd == STDOUT_FILENO || fd == STDERR_FILENO)
    return size;
  errno = EBADF;
  return -1;
}

ssize_t writev(int fd, const struct iovec *buffers, int count) {
  size_t size = 0;
  for (int i = 0; i < count; ++i)
    size += buffers[i].iov_len;
  return write(fd, NULL, size);
}
#endif
