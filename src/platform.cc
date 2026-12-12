// The formatter uses LLVM's in-memory VFS. The remaining references to the
// platform come from path normalization and generic diagnostic streams.
#include "llvm/ADT/Twine.h"
#include "llvm/Support/FileSystem.h"
#include "llvm/Support/Path.h"
#include "llvm/Support/Process.h"
#include "llvm/Support/Program.h"
#include "llvm/Support/Signals.h"
#include "llvm/Support/VirtualFileSystem.h"

namespace llvm::vfs {
IntrusiveRefCntPtr<FileSystem> getRealFileSystem() {
  static auto Files = makeIntrusiveRefCnt<InMemoryFileSystem>();
  return Files;
}
} // namespace llvm::vfs

namespace llvm::sys {

std::error_code fs::make_absolute(SmallVectorImpl<char> &Path) {
  path::make_absolute("/", Path);
  return {};
}

bool path::home_directory(SmallVectorImpl<char> &) { return false; }

void fs::expand_tilde(const Twine &Path, SmallVectorImpl<char> &Output) {
  Output.clear();
  Path.toVector(Output);
}

std::error_code fs::readlink(const Twine &, SmallVectorImpl<char> &) {
  return std::make_error_code(std::errc::operation_not_supported);
}

std::error_code fs::openFile(const Twine &, int &, fs::CreationDisposition,
                             fs::FileAccess, fs::OpenFlags, unsigned) {
  return std::make_error_code(std::errc::operation_not_supported);
}

std::error_code fs::status(int, fs::file_status &) {
  return std::make_error_code(std::errc::bad_file_descriptor);
}

std::error_code Process::SafelyCloseFileDescriptor(int) {
  return std::make_error_code(std::errc::bad_file_descriptor);
}

std::error_code ChangeStdoutMode(fs::OpenFlags) { return {}; }
bool Process::FileDescriptorIsDisplayed(int) { return false; }
bool Process::FileDescriptorHasColors(int) { return false; }
bool Process::ColorNeedsFlush() { return false; }
const char *Process::OutputColor(char, bool, bool) { return ""; }
const char *Process::OutputBold(bool) { return ""; }
const char *Process::OutputReverse() { return ""; }
const char *Process::ResetColor() { return ""; }
void RunInterruptHandlers() {}

} // namespace llvm::sys
