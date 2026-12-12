#pragma once

#include "clang/Format/Format.h"
#include "llvm/Support/FileSystem.h"
#include "llvm/Support/SourceMgr.h"
#include "llvm/Support/VirtualFileSystem.h"

// Private ABI of a matched pair of Wasm modules built from one LLVM checkout.
// The stack and static data of each module are disjoint. Both use the core's
// allocator and function table so LLVM objects can cross by address.
#ifdef CLANG_FORMAT_CLI
#define CORE(name)                                                             \
  __attribute__((import_module("./clang-format.wasm"), import_name(#name)))
#else
#define CORE(name) __attribute__((export_name(#name)))
#endif

namespace bridge {
using clang::format::FormatStyle;
using clang::format::FormattingAttemptStatus;
using clang::tooling::Range;
using clang::tooling::Replacements;
using llvm::ArrayRef;
using llvm::StringRef;

struct StyleRequest {
  StringRef Style;
  StringRef Filename;
  StringRef Fallback;
  StringRef Code;
  llvm::vfs::FileSystem *Files;
  bool AllowUnknown;
  llvm::SourceMgr::DiagHandlerTy Report;
  decltype(&llvm::sys::fs::expand_tilde) ExpandTilde;
};

extern "C" {
CORE(cli_defaults)
void defaults(const char **Style, const char **Fallback,
              const char **Description);
CORE(cli_match) bool match(StringRef Pattern, StringRef Path);
CORE(cli_style)
bool resolve(FormatStyle &Out, std::string &Error, const StyleRequest &Input);
CORE(cli_config) void config(std::string &Out, const FormatStyle &Style);
CORE(cli_sort)
void sort(Replacements &Out, const FormatStyle &Style, StringRef Code,
          ArrayRef<Range> Ranges, StringRef Filename, unsigned *Cursor);
CORE(cli_reformat)
void formatCode(Replacements &Out, const FormatStyle &Style, StringRef Code,
                ArrayRef<Range> Ranges, StringRef Filename,
                FormattingAttemptStatus *Status);
}
} // namespace bridge
#undef CORE
