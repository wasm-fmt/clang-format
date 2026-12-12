#include "MatchFilePath.h"
#include "bridge.h"
#include "llvm/Support/SaveAndRestore.h"

// getStyle calls expand_tilde directly, outside the VFS. Borrow the CLI's
// implementation through the shared function table only during that call.
static decltype(&llvm::sys::fs::expand_tilde) ExpandTilde;

void llvm::sys::fs::expand_tilde(const Twine &Path,
                                 SmallVectorImpl<char> &Output) {
  if (ExpandTilde)
    return ExpandTilde(Path, Output);
  Output.clear();
  Path.toVector(Output);
}

namespace bridge {
using namespace clang::format;

void defaults(const char **Style, const char **Fallback,
              const char **Description) {
  *Style = DefaultFormatStyle;
  *Fallback = DefaultFallbackStyle;
  *Description = StyleOptionHelpDescription;
}

bool match(StringRef Pattern, StringRef Path) {
  return matchFilePath(Pattern, Path);
}

bool resolve(FormatStyle &Out, std::string &Error, const StyleRequest &Input) {
  llvm::SaveAndRestore Restore(ExpandTilde, Input.ExpandTilde);
  auto Style = getStyle(Input.Style, Input.Filename, Input.Fallback, Input.Code,
                        Input.Files, Input.AllowUnknown, Input.Report);
  // LLVM error types have module-local identity. Consume the error here.
  if (!Style) {
    Error = llvm::toString(Style.takeError());
    return false;
  }
  Out = std::move(*Style);
  return true;
}

void config(std::string &Out, const FormatStyle &Style) {
  Out = configurationAsText(Style);
}

void sort(Replacements &Out, const FormatStyle &Style, StringRef Code,
          ArrayRef<Range> Ranges, StringRef Filename, unsigned *Cursor) {
  Out = sortIncludes(Style, Code, Ranges, Filename, Cursor);
}

void formatCode(Replacements &Out, const FormatStyle &Style, StringRef Code,
                ArrayRef<Range> Ranges, StringRef Filename,
                FormattingAttemptStatus *Status) {
  Out = reformat(Style, Code, Ranges, Filename, Status);
}
} // namespace bridge
