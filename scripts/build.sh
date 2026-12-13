#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
host="$PWD/build/host"
wasm="$PWD/build/wasm"
sources="$host/_deps/llvm_project-src"
sdk=${WASI_SDK_PATH:-"$host/_deps/wasi_sdk-src"}

# Use a sibling checkout for local development or the checkout provided by CI.
bridge=${WASM_FMT_BRIDGE:-"$PWD/../wasm_fmt_bridge"}
if [[ -z "${WASM_FMT_BRIDGE:-}" && -d build/bridge ]]; then
    bridge="$PWD/build/bridge"
fi
component() {
    cargo run --quiet --locked --manifest-path "$bridge/Cargo.toml" -p wasm-fmt-component -- "$@"
}
component c-bindings "$wasm/bridge"

cmake -G Ninja -S . -B "$host" -DCMAKE_BUILD_TYPE=Release
cmake --build "$host" --target llvm-tblgen clang-tblgen

cmake -G Ninja -S . -B "$wasm" \
    -DCMAKE_BUILD_TYPE=MinSizeRel \
    -DCMAKE_TOOLCHAIN_FILE="$sdk/share/cmake/wasi-sdk-p1.cmake" \
    -DFETCHCONTENT_SOURCE_DIR_LLVM_PROJECT="$sources" \
    -DLLVM_TABLEGEN="$host/llvm/bin/llvm-tblgen" \
    -DCLANG_TABLEGEN="$host/llvm/bin/clang-tblgen"
cmake --build "$wasm" --target clang-format-wasm

package_wasm() {
    local artifact="$wasm/$1" optimized="$wasm/optimized-$1"
    if [[ "${WASM_OPT:-0}" == 1 ]]; then
        wasm-opt --enable-bulk-memory --enable-nontrapping-float-to-int -Oz "$artifact" -o "$optimized"
        if [[ $(wc -c < "$optimized") -lt $(wc -c < "$artifact") ]]; then
            artifact="$optimized"
        fi
    fi
    if [[ $1 == clang-format.wasm ]]; then
        component build "$artifact" "$wasm/dist/$1"
    else
        cp "$artifact" "pkg/$1"
    fi
}

mkdir -p pkg "$wasm/dist"
package_wasm clang-format.wasm
package_wasm clang-format-cli.wasm
cp -LR extra/. pkg/
# Link the two packages from the same checkout, including unpublished edits.
npm install --prefix "$bridge/bindgen" --offline --ignore-scripts --no-save \
    --package-lock=false --no-audit --no-fund "$bridge/runtime"
node "$bridge/bindgen/src/cli.js"
node scripts/check-wasm.mjs
cp "$sources/llvm/LICENSE.TXT" pkg/LICENSE-LLVM.txt
cp "$sources/clang/tools/clang-format/"{git-clang-format,clang-format-diff.py} pkg/
