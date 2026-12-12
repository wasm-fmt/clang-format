#pragma once

#include "clang/Format/Format.h"
#include "llvm/Support/VirtualFileSystem.h"
#include <vector>

namespace formatter {

struct Request {
  llvm::StringRef Code;
  llvm::StringRef Filename;
  llvm::StringRef Style;
  llvm::StringRef Fallback;
  std::vector<clang::tooling::Range> Ranges;
  llvm::IntrusiveRefCntPtr<llvm::vfs::InMemoryFileSystem> Files =
      llvm::makeIntrusiveRefCnt<llvm::vfs::InMemoryFileSystem>();
};

llvm::Expected<clang::format::FormatStyle>
resolveStyle(Request &Input, llvm::SourceMgr::DiagHandlerTy Handler);

llvm::Expected<clang::tooling::Replacements>
reformat(const Request &Input, clang::format::FormatStyle &Style);

} // namespace formatter
