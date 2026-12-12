// Derived from clang/tools/clang-format/ClangFormat.cpp.
// Part of the LLVM Project, under the Apache License v2.0 with LLVM Exceptions.
// SPDX-License-Identifier: Apache-2.0 WITH LLVM-exception

#include "lib.h"
#include "clang/Basic/SourceManager.h"

using namespace llvm;
using namespace clang::format;

namespace formatter {

Expected<FormatStyle> resolveStyle(Request &Input,
                                   SourceMgr::DiagHandlerTy Handler) {
  StringRef Style = Input.Style.trim();
  // Keep the original YAML intact, including document separators and
  // per-language sections. Clang reads it through the same VFS as CLI styles.
  if (!Style.starts_with("{") && !Style.starts_with_insensitive("file:") &&
      (Style.contains(':') || Style.contains('\n') ||
       Style.starts_with("---"))) {
    Input.Files->addFile("/.clang-format", 0,
                         MemoryBuffer::getMemBufferCopy(Input.Style));
    Style = "file:/.clang-format";
  }

  return getStyle(Style, Input.Filename, Input.Fallback, Input.Code,
                  Input.Files.get(), /*AllowUnknownOptions=*/false, Handler);
}

Expected<clang::tooling::Replacements> reformat(const Request &Input,
                                                FormatStyle &Style) {
  if (const char *BOM =
          clang::SrcMgr::ContentCache::getInvalidBOM(Input.Code)) {
    return createStringError(
        "encoding with unsupported byte order mark \"%s\" detected.", BOM);
  }

  auto Edits = sortIncludes(Style, Input.Code, Input.Ranges, Input.Filename);

  // Clang formats JSON as a JavaScript assignment and removes the prefix.
  if (Style.isJson() && !Style.DisableFormat) {
    if (auto Err = Edits.add(
            clang::tooling::Replacement(Input.Filename, 0, 0, "x = "))) {
      return std::move(Err);
    }
  }

  auto Sorted = clang::tooling::applyAllReplacements(Input.Code, Edits);
  if (!Sorted)
    return Sorted.takeError();

  auto Ranges =
      clang::tooling::calculateRangesAfterReplacements(Edits, Input.Ranges);
  return Edits.merge(
      clang::format::reformat(Style, *Sorted, Ranges, Input.Filename));
}

} // namespace formatter
