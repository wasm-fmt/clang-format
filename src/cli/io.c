#include "host.h"
#include <errno.h>
#include <fcntl.h>
#include <sys/uio.h>
#include <unistd.h>

static int result(int value) {
  if (value >= 0)
    return value;
  errno = -value;
  return -1;
}

// In addition to LLVM's file API, the CLI uses std::ifstream for --files
// and .clang-format-ignore. Let the SDK's stdio use the same descriptors.
int __wasilibc_open_nomode(const char *path, int flags) {
  if ((flags & O_ACCMODE) != O_RDONLY)
    return result(-ENOTSUP);
  return result(host_open(path, TextInput, 0));
}

int close(int fd) { return result(host_close(fd)); }
int __isatty(int fd) { return host_is_terminal(fd); }
int fcntl(int fd, int op, ...) {
  if (op == F_GETFL)
    return O_RDONLY;
  return result(-ENOTSUP);
}
ssize_t read(int fd, void *data, size_t size) {
  return result(host_read(fd, data, size, -1));
}
ssize_t write(int fd, const void *data, size_t size) {
  return result(host_write(fd, data, size));
}

static ssize_t transfer(int fd, const struct iovec *buf, int count,
                        int writing) {
  ssize_t total = 0;
  for (int i = 0; i < count; ++i) {
    ssize_t n = writing ? write(fd, buf[i].iov_base, buf[i].iov_len)
                        : read(fd, buf[i].iov_base, buf[i].iov_len);
    if (n < 0)
      return total ? total : -1;
    total += n;
    if ((size_t)n < buf[i].iov_len)
      break;
  }
  return total;
}
ssize_t readv(int fd, const struct iovec *buf, int count) {
  return transfer(fd, buf, count, 0);
}
ssize_t writev(int fd, const struct iovec *buf, int count) {
  return transfer(fd, buf, count, 1);
}
