#include "MatchFilePath.h"
#include "bridge.h"
#include "host.h"

namespace clang::format {
using namespace llvm;

const char *DefaultFormatStyle;
const char *DefaultFallbackStyle;
const char *StyleOptionHelpDescription;

// Upstream's global cl::opt constructors read these before main().
__attribute__((constructor(101))) static void initDefaults() {
  bridge::defaults(&DefaultFormatStyle, &DefaultFallbackStyle,
                   &StyleOptionHelpDescription);
}

bool matchFilePath(StringRef Pattern, StringRef Path) {
  return bridge::match(Pattern, Path);
}

Expected<FormatStyle> getStyle(StringRef Style, StringRef Filename,
                               StringRef Fallback, StringRef Code,
                               vfs::FileSystem *FS, bool AllowUnknown,
                               SourceMgr::DiagHandlerTy Report) {
  if (!FS)
    FS = vfs::getRealFileSystem().get();
  if (!Report) {
    Report = [](const SMDiagnostic &Diag, void *) {
      // LLVM's YAML input disables colors even on a color terminal.
      Diag.print(nullptr, errs(), /*ShowColors=*/false);
    };
  }
  FormatStyle Result{};
  std::string Error;
  if (!bridge::resolve(Result, Error,
                       {Style, Filename, Fallback, Code, FS, AllowUnknown,
                        Report, sys::fs::expand_tilde})) {
    return createStringError(cli::displayPaths(std::move(Error)));
  }
  return Result;
}

std::string configurationAsText(const FormatStyle &Style) {
  std::string Result;
  bridge::config(Result, Style);
  return Result;
}

tooling::Replacements sortIncludes(const FormatStyle &Style, StringRef Code,
                                   ArrayRef<tooling::Range> Ranges,
                                   StringRef Filename, unsigned *Cursor) {
  tooling::Replacements Result;
  bridge::sort(Result, Style, Code, Ranges, Filename, Cursor);
  return Result;
}

tooling::Replacements reformat(const FormatStyle &Style, StringRef Code,
                               ArrayRef<tooling::Range> Ranges,
                               StringRef Filename,
                               FormattingAttemptStatus *Status) {
  tooling::Replacements Result;
  bridge::formatCode(Result, Style, Code, Ranges, Filename, Status);
  return Result;
}
} // namespace clang::format
