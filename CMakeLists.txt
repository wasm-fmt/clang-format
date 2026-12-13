cmake_minimum_required(VERSION 3.27)
project(clang-format-wasm LANGUAGES C CXX)

include(FetchContent)
if(NOT WASI AND "$ENV{WASI_SDK_PATH}" STREQUAL "")
    block()
        include(cmake/WasiSdk.cmake)
    endblock()
endif()

set(LLVM_VERSION "23.1.7")
FetchContent_Declare(llvm_project
    URL "https://github.com/llvm/llvm-project/releases/download/llvmorg-${LLVM_VERSION}/llvm-project-${LLVM_VERSION}.src.tar.xz"
    URL_HASH SHA256=dad1251bcc0b96000c6dc68097b571b7de9794cb77c30c0adbd35d297de6923c
    TLS_VERIFY TRUE
    DOWNLOAD_DIR "${CMAKE_BINARY_DIR}/downloads"
    DOWNLOAD_EXTRACT_TIMESTAMP TRUE
    PATCH_COMMAND patch -p1 -i "${CMAKE_CURRENT_SOURCE_DIR}/scripts/llvm.patch"
)
FetchContent_MakeAvailable(llvm_project)

set(LLVM_TARGETS_TO_BUILD "" CACHE STRING "LLVM target architectures")
set(LLVM_ENABLE_PROJECTS clang CACHE STRING "LLVM projects to build")
set(LLVM_APPEND_VC_REV OFF CACHE BOOL "")
foreach(feature BACKTRACES BINDINGS CRASH_OVERRIDES LIBEDIT LIBXML2 LZMA PIC
                UNWIND_TABLES ZLIB ZSTD)
    set(LLVM_ENABLE_${feature} OFF CACHE BOOL "")
endforeach()
foreach(component BENCHMARKS EXAMPLES TESTS UTILS)
    set(LLVM_INCLUDE_${component} OFF CACHE BOOL "")
endforeach()
set(CLANG_ENABLE_OBJC_REWRITER OFF CACHE BOOL "")
set(CLANG_ENABLE_STATIC_ANALYZER OFF CACHE BOOL "")

if(WASI)
    # Use LLVM's POSIX types and paths with the SDK's single-threaded static libc.
    set(UNIX 1)
    set(LLVM_ENABLE_THREADS OFF CACHE BOOL "")
    set(LLVM_BUILD_TOOLS OFF CACHE BOOL "")
    set(CLANG_BUILD_TOOLS OFF CACHE BOOL "")
    add_compile_options(-ffunction-sections -fdata-sections -include endian.h
        $<$<COMPILE_LANGUAGE:CXX>:-fno-exceptions>
        $<$<COMPILE_LANGUAGE:CXX>:-fno-rtti>)
    add_compile_definitions(CLANG_BUILD_STATIC=1)
endif()
add_subdirectory("${llvm_project_SOURCE_DIR}/llvm" llvm EXCLUDE_FROM_ALL)

# LibFormat only needs the lexer and basic source handling. Linking the
# OpenMP frontend here would pull in the entire LLVM optimizer.
set_target_properties(clangBasic PROPERTIES
    LINK_LIBRARIES "LLVMTargetParser;LLVMSupport"
    INTERFACE_LINK_LIBRARIES "LLVMTargetParser;LLVMSupport")

# The host build provides TableGen and an optional native reference formatter.
if(NOT WASI)
    return()
endif()

# Replace OS-specific facilities with the in-memory platform in src/.
get_target_property(support_sources LLVMSupport SOURCES)
foreach(component CrashRecoveryContext DynamicLibrary Jobserver LockFileManager
                  Memory Process Program ProgramStack RandomNumberGenerator
                  Signals Threading Watchdog raw_socket_stream)
    list(REMOVE_ITEM support_sources "${component}.cpp")
endforeach()
set_property(TARGET LLVMSupport PROPERTY SOURCES "${support_sources}")
target_include_directories(LLVMSupport PRIVATE "${CMAKE_CURRENT_SOURCE_DIR}/src")

# Both binaries use the same C++ ABI. The CLI links the upstream driver
# against the functions in the core instead of linking clangFormat again.
add_executable(clang-format-cli-wasm
    ${llvm_project_SOURCE_DIR}/clang/tools/clang-format/ClangFormat.cpp
    src/cli/imports.cc src/cli/files.cc src/cli/process.cc
    src/cli/allocator.c src/cli/io.c src/host.c)
add_executable(clang-format-wasm
    src/lib.cc src/binding.cc src/platform.cc src/host.c src/cli/exports.cc)
target_include_directories(clang-format-wasm PRIVATE "${CMAKE_CURRENT_BINARY_DIR}/bridge")

foreach(target clang-format-wasm clang-format-cli-wasm)
    target_compile_features(${target} PRIVATE cxx_std_17)
    target_include_directories(${target} PRIVATE
        ${llvm_project_SOURCE_DIR}/llvm/include
        ${llvm_project_SOURCE_DIR}/clang/include
        ${llvm_project_SOURCE_DIR}/clang/lib/Format
        ${LLVM_BINARY_DIR}/include
        ${LLVM_BINARY_DIR}/tools/clang/include)
    target_link_options(${target} PRIVATE
        --no-wasm-opt
        LINKER:--gc-sections
        LINKER:--strip-all
        LINKER:-z,stack-size=4194304)
    set_target_properties(${target} PROPERTIES SUFFIX .wasm)
endforeach()

set_target_properties(clang-format-cli-wasm PROPERTIES OUTPUT_NAME cli)
target_compile_definitions(clang-format-cli-wasm PRIVATE CLANG_FORMAT_CLI=1)
target_link_libraries(clang-format-cli-wasm PRIVATE clangToolingCore clangRewrite clangBasic)
target_link_options(clang-format-cli-wasm PRIVATE
    -mexec-model=command
    LINKER:--import-memory
    LINKER:--import-table
    LINKER:--export-memory
    LINKER:--export=__heap_base)

# Reserve the low memory and table slots used by the CLI before linking
# the core. The browser can instantiate the core entirely on its own.
set(layout "${CMAKE_CURRENT_BINARY_DIR}/cli-layout.rsp")
add_custom_command(
    OUTPUT "${layout}" "${CMAKE_CURRENT_BINARY_DIR}/clang-format-cli.wasm"
    COMMAND node "${CMAKE_CURRENT_SOURCE_DIR}/scripts/link-cli.mjs"
            "$<TARGET_FILE:clang-format-cli-wasm>" "${layout}"
            "${CMAKE_CURRENT_BINARY_DIR}/clang-format-cli.wasm"
    DEPENDS clang-format-cli-wasm "${CMAKE_CURRENT_SOURCE_DIR}/scripts/link-cli.mjs"
    VERBATIM)
add_custom_target(cli-layout DEPENDS "${layout}")
add_dependencies(clang-format-wasm cli-layout)
set_property(TARGET clang-format-wasm APPEND PROPERTY LINK_DEPENDS "${layout}")
set_target_properties(clang-format-wasm PROPERTIES OUTPUT_NAME clang-format)
target_link_libraries(clang-format-wasm PRIVATE clangFormat)
target_link_options(clang-format-wasm PRIVATE
    -mexec-model=reactor
    LINKER:--no-stack-first
    LINKER:--export-memory
    LINKER:--export-table
    "@${layout}")
foreach(symbol source_buffer options_buffer format version
               output_data output_size diagnostics_data diagnostics_size
               malloc free calloc realloc aligned_alloc posix_memalign)
    target_link_options(clang-format-wasm PRIVATE LINKER:--export=${symbol})
endforeach()
