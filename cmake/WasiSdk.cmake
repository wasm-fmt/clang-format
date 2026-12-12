# Pin the compiler, libc and libc++ together. Only their static code ships.
set(version 35)
if(CMAKE_HOST_SYSTEM_NAME STREQUAL "Darwin")
    set(platform macos)
elseif(CMAKE_HOST_SYSTEM_NAME STREQUAL "Linux")
    set(platform linux)
endif()
if(CMAKE_HOST_SYSTEM_PROCESSOR MATCHES "^(arm64|aarch64)$")
    set(arch arm64)
elseif(CMAKE_HOST_SYSTEM_PROCESSOR MATCHES "^(x86_64|AMD64)$")
    set(arch x86_64)
endif()

set(sha256_arm64_macos 257b6c4cf1fa06006418c59e7c53a5ccf7d7020a8f18698ddef5550c17db3109)
set(sha256_x86_64_macos 6499bc021cfe4d9130505ea54e3fa2334c994db8839051fb400eefbbe55f3b52)
set(sha256_arm64_linux 9f80f1cf1a9fcbcd205a9ac1f0a73b3e979b1f21a91838969429a4fd6401c76d)
set(sha256_x86_64_linux 92848e3c1e3ba924d88489232ab916af7e7ff143ae9dd5f0e437ee0ba4e88d72)
if(NOT DEFINED sha256_${arch}_${platform})
    message(FATAL_ERROR "Set WASI_SDK_PATH to an installed WASI SDK for this host")
endif()

set(archive "wasi-sdk-${version}.0-${arch}-${platform}.tar.gz")
FetchContent_Declare(wasi_sdk
    URL "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-${version}/${archive}"
    URL_HASH "SHA256=${sha256_${arch}_${platform}}"
    TLS_VERIFY TRUE
    DOWNLOAD_DIR "${CMAKE_BINARY_DIR}/downloads"
    DOWNLOAD_EXTRACT_TIMESTAMP TRUE
)
FetchContent_MakeAvailable(wasi_sdk)
