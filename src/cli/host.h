#pragma once
#include <stddef.h>
#include <stdint.h>

// Paths are UTF-8. I/O returns a byte count, descriptor, or negative errno
// in the SDK's numbering. Only the CLI has any host imports.
#define HOST(name)                                                             \
  __attribute__((import_module("./clang-format-host.js"), import_name(#name)))
#ifdef __cplusplus
extern "C" {
#endif

enum open_kind { Input, Temporary, TextInput };
HOST(openFile)
int host_open(const char *path, enum open_kind kind, unsigned mode);
HOST(closeFile) int host_close(int fd);
HOST(readFile) int host_read(int fd, void *data, size_t size, int64_t offset);
HOST(writeFile) int host_write(int fd, const void *data, size_t size);
HOST(statFile) int host_stat(const char *path, int fd, uint64_t *fields);
HOST(removeFile) int host_remove(const char *path);
HOST(renameFile) int host_rename(const char *from, const char *to);
HOST(absolutePath)
int host_absolute(const char *path, char *out, size_t capacity);
HOST(expandTilde)
int host_expand_tilde(const char *path, char *out, size_t capacity);
HOST(displayPaths)
int host_display_paths(const char *text, char *out, size_t capacity);
HOST(random) unsigned host_random(void);
HOST(isTerminal) int host_is_terminal(int fd);
HOST(isWindows) int host_is_windows(void);

#ifdef __cplusplus
}

#include <string>
namespace cli {
std::string displayPaths(std::string Text);
}
#endif
#undef HOST
