#include "host.h"
#include "llvm/ADT/SmallString.h"
#include "llvm/Support/FileSystem.h"
#include "llvm/Support/Path.h"
#include "llvm/Support/Process.h"
#include "llvm/Support/VirtualFileSystem.h"
#include <sys/stat.h>
#include <unistd.h>

using namespace llvm;

namespace {
std::error_code error(int Result) {
  if (Result >= 0)
    return {};
  return {-Result, std::generic_category()};
}

// The input and output can alias. Copy the input before resizing the output.
std::error_code transformPath(const Twine &Name, SmallVectorImpl<char> &Result,
                              decltype(&host_absolute) Transform) {
  std::string Path = Name.str();
  Result.resize(256);
  int Size = Transform(Path.c_str(), Result.data(), Result.size());
  if (Size > static_cast<int>(Result.size())) {
    Result.resize(Size);
    Size = Transform(Path.c_str(), Result.data(), Result.size());
  }
  if (Size < 0)
    return error(Size);
  Result.resize(Size);
  return {};
}

// Represent each Windows volume as one root before LLVM walks parents.
std::error_code absolute(const Twine &Name, SmallVectorImpl<char> &Result) {
  return transformPath(Name, Result, host_absolute);
}

// Config and response files are read lazily, when requested by LLVM.
// Keep their buffers alive for the duration of this CLI invocation.
class HostFiles final : public vfs::InMemoryFileSystem {
public:
  std::error_code makeAbsolute(SmallVectorImpl<char> &Path) const override {
    return sys::fs::make_absolute(Path);
  }

  ErrorOr<std::string> getCurrentWorkingDirectory() const override {
    SmallString<256> Cwd;
    if (auto EC = sys::fs::current_path(Cwd))
      return EC;
    return Cwd.str().str();
  }

  ErrorOr<vfs::Status> status(const Twine &Path) override {
    sys::fs::file_status Info;
    if (auto EC = sys::fs::status(Path, Info))
      return EC;
    return vfs::Status::copyWithNewName(Info, Path);
  }

  ErrorOr<std::unique_ptr<vfs::File>>
  openFileForRead(const Twine &Path) override {
    SmallString<256> Key;
    if (auto EC = absolute(Path, Key))
      return EC;
    if (!InMemoryFileSystem::status(Key)) {
      // Use the absolute key for access. LLVM reports the buffer identifier
      // verbatim, so preserve the caller's spelling in YAML diagnostics.
      sys::fs::file_t FD;
      if (auto EC = sys::fs::openFileForRead(Key, FD))
        return EC;
      auto Contents = MemoryBuffer::getOpenFile(
          FD, cli::displayPaths(Path.str()), /*FileSize=*/-1);
      sys::fs::closeFile(FD);
      if (!Contents)
        return Contents.getError();
      if (!addFile(Key, 0, std::move(*Contents)))
        return std::make_error_code(std::errc::io_error);
    }
    return InMemoryFileSystem::openFileForRead(Key);
  }
};
} // namespace

std::string cli::displayPaths(std::string Text) {
  if (Text.find("//") == std::string::npos || !host_is_windows())
    return Text;
  SmallString<256> Result;
  if (transformPath(Text, Result, host_display_paths))
    return Text;
  return Result.str().str();
}

namespace llvm::vfs {
IntrusiveRefCntPtr<FileSystem> getRealFileSystem() {
  static auto FS = makeIntrusiveRefCnt<HostFiles>();
  return FS;
}
} // namespace llvm::vfs

namespace llvm::sys::fs {
const file_t kInvalidFile = -1;

std::error_code current_path(SmallVectorImpl<char> &Result) {
  return absolute(".", Result);
}

std::error_code make_absolute(SmallVectorImpl<char> &Path) {
  return absolute(StringRef(Path.data(), Path.size()), Path);
}

void expand_tilde(const Twine &Path, SmallVectorImpl<char> &Output) {
  if (transformPath(Path, Output, host_expand_tilde)) {
    Output.clear();
    Path.toVector(Output);
  }
}

static std::error_code fileStatus(const char *Path, int FD, file_status &Out) {
  // Packed by statFile in the Node adapter using 64-bit fields for inode
  // numbers, file sizes and modification times.
  uint64_t Info[5];
  if (auto EC = error(host_stat(Path, FD, Info)))
    return EC;
  auto [Mode, Dev, Ino, Size, Mtime] = Info;
  file_type Type = file_type::type_unknown;
  if (S_ISREG(Mode))
    Type = file_type::regular_file;
  else if (S_ISDIR(Mode))
    Type = file_type::directory_file;
  Out = file_status(Type, static_cast<perms>(Mode & 0777), Dev, 1, Ino, 0, 0,
                    Mtime / 1000, (Mtime % 1000) * 1'000'000, 0, 0, Size);
  return {};
}

std::error_code status(int FD, file_status &Out) {
  return fileStatus(nullptr, FD, Out);
}
std::error_code status(const Twine &Path, file_status &Out, bool) {
  return fileStatus(Path.str().c_str(), -1, Out);
}
UniqueID file_status::getUniqueID() const {
  return UniqueID(fs_st_dev, fs_st_ino);
}
TimePoint<> basic_file_status::getLastModificationTime() const {
  return toTimePoint(fs_st_mtime, fs_st_mtime_nsec);
}
std::error_code access(const Twine &Path, AccessMode Mode) {
  if (Mode != AccessMode::Exist)
    return std::make_error_code(std::errc::operation_not_supported);
  file_status Info;
  return status(Path, Info);
}

std::error_code openFile(const Twine &Path, int &FD, CreationDisposition Disp,
                         FileAccess Access, OpenFlags, unsigned Mode) {
  // Only allow input reads and exclusive temporary files for -i. LLVM
  // renames the latter into place after writing the complete result.
  if (Disp != CD_CreateNew && (Disp != CD_OpenExisting || Access != FA_Read))
    return std::make_error_code(std::errc::operation_not_supported);
  FD = host_open(Path.str().c_str(), Disp == CD_CreateNew ? Temporary : Input,
                 Mode);
  return error(FD);
}

std::error_code openFileForRead(const Twine &Path, int &FD, OpenFlags Flags,
                                SmallVectorImpl<char> *RealPath) {
  if (RealPath) {
    if (auto EC = absolute(Path, *RealPath))
      return EC;
  }
  return openFile(Path, FD, CD_OpenExisting, FA_Read, Flags, 0);
}

Expected<file_t> openNativeFileForRead(const Twine &Path, OpenFlags Flags,
                                       SmallVectorImpl<char> *RealPath) {
  int FD;
  if (auto EC = openFileForRead(Path, FD, Flags, RealPath))
    return errorCodeToError(EC);
  return FD;
}
file_t getStdinHandle() { return STDIN_FILENO; }

Expected<size_t> readNativeFileSlice(file_t FD, MutableArrayRef<char> Data,
                                     uint64_t Offset) {
  int Count = host_read(FD, Data.data(), Data.size(), Offset);
  if (Count < 0)
    return errorCodeToError(error(Count));
  return static_cast<size_t>(Count);
}
Expected<size_t> readNativeFile(file_t FD, MutableArrayRef<char> Data) {
  return readNativeFileSlice(FD, Data, -1);
}
std::error_code closeFile(file_t &FD) {
  return error(host_close(std::exchange(FD, kInvalidFile)));
}
std::error_code rename(const Twine &From, const Twine &To) {
  return error(host_rename(From.str().c_str(), To.str().c_str()));
}
std::error_code remove(const Twine &Path, bool IgnoreMissing) {
  auto EC = error(host_remove(Path.str().c_str()));
  if (IgnoreMissing && EC == std::errc::no_such_file_or_directory)
    return {};
  return EC;
}

Error TempFile::keep(const Twine &Name) {
  // Windows can reject a rename while a handle is open. The temporary
  // file is a sibling of the input, so a failed rename must never fall
  // back to truncating and copying over the original.
  auto EC = closeFile(FD);
  if (!EC)
    EC = fs::rename(TmpName, Name);
  if (EC)
    return joinErrors(errorCodeToError(EC), discard());
  Done = true;
  TmpName.clear();
  return Error::success();
}

std::error_code create_directory(const Twine &, bool, perms) {
  return std::make_error_code(std::errc::operation_not_supported);
}
std::error_code readlink(const Twine &, SmallVectorImpl<char> &) {
  return std::make_error_code(std::errc::operation_not_supported);
}

// MemoryBuffer uses readNativeFileSlice when the host cannot map a file.
mapped_file_region::mapped_file_region(file_t, mapmode, size_t, uint64_t,
                                       std::error_code &EC, const char *) {
  EC = std::make_error_code(std::errc::operation_not_supported);
}
int mapped_file_region::alignment() { return Process::getPageSizeEstimate(); }
void mapped_file_region::unmapImpl() {}
void mapped_file_region::dontNeedImpl() {}
void mapped_file_region::willNeedImpl() {}
void mapped_file_region::randomAccessImpl() {}
} // namespace llvm::sys::fs
