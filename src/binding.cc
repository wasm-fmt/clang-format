#include "lib.h"
#include "clang/Basic/DiagnosticOptions.h"
#include "clang/Basic/FileManager.h"
#include "clang/Basic/SourceManager.h"
#include "clang/Basic/Version.h"
#include "llvm/Support/JSON.h"
#include "llvm/Support/SourceMgr.h"

using namespace llvm;

namespace {

// Each instance serves one synchronous call at a time. Only the small options
// object is JSON. Source and formatted text cross the boundary as UTF-8 bytes.
std::string Source, Options, Output, Diagnostics;

enum Status { Success = 0, ErrorResult = 1, Unchanged = 2 };

void diagnostic(const SMDiagnostic &Diag, void *) {
  raw_string_ostream Stream(Diagnostics);
  Diag.print(nullptr, Stream, /*ShowColors=*/false);
}

// Let Clang map one-based line pairs to byte ranges. This includes its
// handling of CRLF, the final line and requests past the end of a file.
llvm::Error readLines(const json::Array &Lines, formatter::Request &Input) {
  clang::FileManager Files(clang::FileSystemOptions(), Input.Files);
  clang::DiagnosticOptions DiagOpts;
  clang::DiagnosticsEngine Diags(clang::DiagnosticIDs::create(), DiagOpts);
  clang::SourceManager Sources(Diags, Files);
  auto ID = Sources.createFileID(MemoryBufferRef(Input.Code, Input.Filename));
  for (const auto &Value : Lines) {
    auto *Pair = Value.getAsObject();
    if (!Pair)
      return createStringError("invalid line range");
    auto First = Pair->getInteger("from").value_or(0);
    auto Last = Pair->getInteger("to").value_or(0);
    if (First < 1)
      return createStringError("start line should be at least 1");
    if (Last < First)
      return createStringError("start line should not exceed end line");
    if (Last > UINT_MAX)
      return createStringError("invalid line range");
    auto Start = Sources.translateLineCol(ID, First, 1);
    auto End = Sources.translateLineCol(ID, Last, UINT_MAX);
    if (Start.isInvalid() || End.isInvalid())
      return createStringError("invalid line range");
    auto Offset = Sources.getFileOffset(Start);
    auto Limit = Sources.getFileOffset(End);
    Input.Ranges.emplace_back(Offset, Limit > Offset ? Limit - Offset : 0);
  }
  return llvm::Error::success();
}

llvm::Error readOptions(const json::Object &Object, formatter::Request &Input) {
  Input.Code = Source;
  Input.Filename = Object.getString("filename").value_or("<stdin>");
  if (Input.Filename.empty())
    Input.Filename = "<stdin>";
  Input.Style =
      Object.getString("style").value_or(clang::format::DefaultFormatStyle);
  Input.Fallback = Object.getString("fallback")
                       .value_or(clang::format::DefaultFallbackStyle);
  if (auto EC = Input.Files->setCurrentWorkingDirectory("/"))
    return errorCodeToError(EC);

  if (const auto *Lines = Object.getArray("lines")) {
    if (auto Err = readLines(*Lines, Input))
      return Err;
  } else if (const auto *Ranges = Object.getArray("ranges")) {
    for (const auto &Value : *Ranges) {
      const auto *Range = Value.getAsObject();
      if (!Range)
        return createStringError("invalid range");
      auto Offset = Range->getInteger("offset").value_or(-1);
      auto Length = Range->getInteger("length").value_or(-1);
      if (Offset < 0 || Offset > Source.size() || Length < 0 ||
          Length > Source.size() - Offset) {
        return createStringError("range is outside the file");
      }
      Input.Ranges.emplace_back(Offset, Length);
    }
  }
  if (Input.Ranges.empty())
    Input.Ranges.emplace_back(0, Source.size());
  return llvm::Error::success();
}

Expected<Status> run() {
  auto Parsed = json::parse(Options);
  if (!Parsed)
    return Parsed.takeError();
  const auto *Object = Parsed->getAsObject();
  if (!Object)
    return createStringError("expected a formatter options object");

  formatter::Request Input;
  if (auto Err = readOptions(*Object, Input))
    return std::move(Err);
  auto Style = formatter::resolveStyle(Input, diagnostic);
  if (!Style)
    return Style.takeError();
  auto Mode = Object->getString("mode").value_or("");
  if (Mode == "config") {
    Output = clang::format::configurationAsText(*Style);
    return Success;
  }

  auto Changes = formatter::reformat(Input, *Style);
  if (!Changes)
    return Changes.takeError();
  if (Changes->empty())
    return Unchanged;
  auto Result = clang::tooling::applyAllReplacements(Input.Code, *Changes);
  if (!Result)
    return Result.takeError();
  if (*Result == Input.Code)
    return Unchanged;
  Output = std::move(*Result);
  return Success;
}

} // namespace

// Input spans are writable until the next allocation. Output spans are
// borrowed until the next call. No C++ object crosses the Wasm boundary.
extern "C" {

char *source_buffer(unsigned Size) {
  Source.resize(Size);
  return Source.data();
}

char *options_buffer(unsigned Size) {
  Options.resize(Size);
  return Options.data();
}

unsigned format() {
  Output.clear();
  Diagnostics.clear();
  auto Result = run();
  if (Result)
    return *Result;
  Output = toString(Result.takeError());
  return ErrorResult;
}

void version() { Output = clang::getClangToolFullVersion("clang-format"); }

const char *output_data() { return Output.data(); }
unsigned output_size() { return Output.size(); }
const char *diagnostics_data() { return Diagnostics.data(); }
unsigned diagnostics_size() { return Diagnostics.size(); }

} // extern "C"
