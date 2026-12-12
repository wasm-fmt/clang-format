#include "llvm/Support/Process.h"
#include "host.h"
#include "llvm/ADT/Twine.h"
#include "llvm/Support/Error.h"
#include "llvm/Support/Path.h"
#include "llvm/Support/Program.h"
#include "llvm/Support/Signals.h"

namespace llvm {
// InitLLVM installs process-wide handlers on native platforms. The Node
// launcher owns this process and cleans up outstanding temporary files.
void initRandomSeedOptions() {}
void initSignalsOptions() {}

namespace sys {
void AddSignalHandler(SignalHandlerCallback, void *, bool) {}
void DefaultOneShotPipeSignalHandler() {}
void SetOneShotPipeSignalFunction(void (*)()) {}
void PrintStackTraceOnErrorSignal(StringRef, bool) {}
void RunInterruptHandlers() {}
bool RemoveFileOnSignal(StringRef, std::string *) { return false; }
void DontRemoveFileOnSignal(StringRef) {}

std::optional<std::string> Process::GetEnv(StringRef) { return std::nullopt; }
Expected<unsigned> Process::getPageSize() { return 65'536U; }
unsigned Process::GetRandomNumber() { return host_random(); }
std::error_code Process::SafelyCloseFileDescriptor(int FD) {
  return fs::closeFile(FD);
}
std::error_code ChangeStdinMode(fs::OpenFlags) { return {}; }
std::error_code ChangeStdoutMode(fs::OpenFlags) { return {}; }
bool Process::FileDescriptorIsDisplayed(int FD) { return host_is_terminal(FD); }
bool Process::FileDescriptorHasColors(int FD) {
  return host_is_terminal(FD) > 1;
}
bool Process::ColorNeedsFlush() { return false; }
const char *Process::OutputColor(char Color, bool Bold, bool Background) {
  static char Code[16];
  unsigned Number = (Background ? 40 : 30) + (Color & 7) + (Color & 8 ? 60 : 0);
  snprintf(Code, sizeof(Code), "\033[%s%um", Bold ? "1;" : "", Number);
  return Code;
}
const char *Process::OutputBold(bool) { return "\033[1m"; }
const char *Process::OutputReverse() { return "\033[7m"; }
const char *Process::ResetColor() { return "\033[0m"; }

bool path::home_directory(SmallVectorImpl<char> &) { return false; }
void path::system_temp_directory(bool, SmallVectorImpl<char> &Path) {
  // clang-format's replacement files are always created next to the input.
  Path.clear();
  Path.push_back('.');
}
void fs::expand_tilde(const Twine &Path, SmallVectorImpl<char> &Output) {
  Output.clear();
  Path.toVector(Output);
}
} // namespace sys
} // namespace llvm
