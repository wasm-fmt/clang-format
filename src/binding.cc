#include "lib.h"
#include "plugin.h"
#include "clang/Basic/DiagnosticOptions.h"
#include "clang/Basic/FileManager.h"
#include "clang/Basic/SourceManager.h"
#include "clang/Basic/Version.h"
#include "llvm/ADT/ScopeExit.h"
#include "llvm/Support/JSON.h"
#include "llvm/Support/SourceMgr.h"

using namespace llvm;

namespace {

std::string Diagnostics;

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

using Request = exports_wasm_fmt_bridge_formatter_request_t;
using Update = exports_wasm_fmt_bridge_formatter_update_t;
using Config = exports_wasm_fmt_bridge_formatter_config_t;

StringRef text(plugin_string_t Value) {
  return StringRef(reinterpret_cast<const char *>(Value.ptr), Value.len);
}

Expected<json::Object> decode(plugin_list_u8_t Bytes) {
  auto Parsed = json::parse(
      StringRef(reinterpret_cast<const char *>(Bytes.ptr), Bytes.len));
  if (!Parsed)
    return Parsed.takeError();
  auto *Object = Parsed->getAsObject();
  if (!Object)
    return createStringError("expected a formatter options object");
  return std::move(*Object);
}

bool boundary(StringRef Source, size_t Offset) {
  return Offset == Source.size() || (Source[Offset] & 0xc0) != 0x80;
}

llvm::Error readRanges(const Request &Req, const json::Object &Options,
                       formatter::Request &Input) {
  if (auto *Lines = Options.getArray("lines")) {
    if (Req.ranges.is_some)
      return createStringError("cannot combine line and byte ranges");
    return readLines(*Lines, Input);
  }
  if (!Req.ranges.is_some) {
    Input.Ranges.emplace_back(0, Input.Code.size());
    return llvm::Error::success();
  }
  for (auto Range : ArrayRef(Req.ranges.val.ptr, Req.ranges.val.len)) {
    if (Range.start > Range.end || Range.end > Input.Code.size() ||
        !boundary(Input.Code, Range.start) || !boundary(Input.Code, Range.end))
      return createStringError("invalid UTF-8 byte range");
    Input.Ranges.emplace_back(Range.start, Range.end - Range.start);
  }
  return llvm::Error::success();
}

Expected<std::optional<std::string>> run(const Request &Req,
                                         const json::Object &Options) {
  auto Mode = Options.getString("mode").value_or("");
  if (Mode == "version")
    return clang::getClangToolFullVersion("clang-format");

  // Clang's source manager expects a trailing NUL beyond the source span.
  const auto Source = text(Req.source).str();
  formatter::Request Input;
  Input.Code = Source;
  if (Req.filename.is_some)
    Input.Filename = text(Req.filename.val);
  if (Input.Filename.empty())
    Input.Filename = "<stdin>";
  Input.Style =
      Options.getString("style").value_or(clang::format::DefaultFormatStyle);
  Input.Fallback = Options.getString("fallback")
                       .value_or(clang::format::DefaultFallbackStyle);
  if (auto EC = Input.Files->setCurrentWorkingDirectory("/"))
    return errorCodeToError(EC);
  if (auto Err = readRanges(Req, Options, Input))
    return std::move(Err);
  if (Input.Ranges.empty())
    return std::nullopt;

  auto Style = formatter::resolveStyle(Input, diagnostic);
  if (!Style)
    return Style.takeError();
  if (Mode == "config")
    return clang::format::configurationAsText(*Style);

  auto Changes = formatter::reformat(Input, *Style);
  if (!Changes)
    return Changes.takeError();
  if (Changes->empty())
    return std::nullopt;
  auto Result = clang::tooling::applyAllReplacements(Input.Code, *Changes);
  if (!Result)
    return Result.takeError();
  if (*Result == Input.Code)
    return std::nullopt;
  return std::move(*Result);
}

bool failure(plugin_string_t *Err, const std::string &Message) {
  plugin_string_dup_n(Err, Message.data(), Message.size());
  return false;
}

} // namespace

// A registered resource owns the parsed options. Resolve the actual style
// for each request, since language detection also depends on filename and code.
struct exports_wasm_fmt_bridge_formatter_config_t {
  json::Object Options;
};

bool exports_wasm_fmt_bridge_formatter_register_config(
    plugin_list_u8_t *Bytes,
    exports_wasm_fmt_bridge_formatter_own_config_t *Out, plugin_string_t *Err) {
  auto Options = decode(*Bytes);
  plugin_list_u8_free(Bytes);
  if (!Options)
    return failure(Err, toString(Options.takeError()));
  *Out = exports_wasm_fmt_bridge_formatter_config_new(
      new Config{std::move(*Options)});
  return true;
}

void exports_wasm_fmt_bridge_formatter_config_destructor(Config *Value) {
  delete Value;
}

bool exports_wasm_fmt_bridge_formatter_format(Request *Req, Update *Out,
                                              plugin_string_t *Err) {
  scope_exit Cleanup(
      [&] { exports_wasm_fmt_bridge_formatter_request_free(Req); });
  json::Object Local;
  const json::Object *Options = &Local;
  if (Req->config.is_some) {
    auto &Settings = Req->config.val;
    if (Settings.tag == EXPORTS_WASM_FMT_BRIDGE_FORMATTER_SETTINGS_REGISTERED) {
      Options = &Settings.val.registered->Options;
    } else {
      auto Parsed = decode(Settings.val.inline_);
      if (!Parsed)
        return failure(Err, toString(Parsed.takeError()));
      Local = std::move(*Parsed);
    }
  }

  Diagnostics.clear();
  auto Result = run(*Req, *Options);
  if (!Result)
    return failure(Err, Diagnostics + toString(Result.takeError()));
  if (!*Result) {
    Out->tag = EXPORTS_WASM_FMT_BRIDGE_FORMATTER_UPDATE_UNCHANGED;
    return true;
  }
  Out->tag = EXPORTS_WASM_FMT_BRIDGE_FORMATTER_UPDATE_FULL;
  plugin_string_dup_n(&Out->val.full, (*Result)->data(), (*Result)->size());
  return true;
}
