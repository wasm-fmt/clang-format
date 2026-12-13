[![Test](https://github.com/wasm-fmt/clang-format/actions/workflows/test.yml/badge.svg)](https://github.com/wasm-fmt/clang-format/actions/workflows/test.yml)

# clang-format for WebAssembly

Use LLVM's clang-format in the browser, in Node.js, Deno or Bun, or from the command line.
The JavaScript API and the CLI share the same `clang-format.wasm` module.
Component Model hosts such as Wasmtime can load `clang-format.component.wasm` directly.

## Install

[![npm](https://img.shields.io/npm/v/@wasm-fmt/clang-format?color=f34b7d)](https://www.npmjs.com/package/@wasm-fmt/clang-format)

```bash
npm install @wasm-fmt/clang-format
```

[![jsr.io](https://jsr.io/badges/@fmt/clang-format?color=f34b7d)](https://jsr.io/@fmt/clang-format)

```bash
npx jsr add @fmt/clang-format
```

## Usage

### CLI

The Node.js launcher runs LLVM's original `ClangFormat.cpp` compiled to WebAssembly.
It handles files, standard input, `.clang-format`, `.clang-format-ignore`, response files
and in-place edits. Run `clang-format --help` for the supported options.

```sh
clang-format -i src/main.cc
clang-format --dry-run --Werror src/*.cc
clang-format --style=file:config/format.yaml < src/main.cc
clang-format -i --files=sources.txt
```

On Windows, use a file list or individual paths if your shell does not expand wildcards.
The CLI resolves drive letters and UNC shares through Node.js. It reads source files as
bytes so CRLF line endings and byte offsets reach Clang intact.

In a `.clang-format` file, `BasedOnStyle: InheritParentConfig=~/style` looks for a
parent configuration in the `style` directory under your home directory. The CLI
expands `~` in inherited directories only. Use an explicit path for `--style=file:...`.

The package also includes LLVM's [git-clang-format and clang-format-diff](https://clang.llvm.org/docs/ClangFormat.html) Python scripts.

### Node.js / Deno / Bun

The default npm entry point initializes the formatter on import.

```javascript
import { format } from "@wasm-fmt/clang-format";

console.log(format("int n=42;", "main.cc")); // int n = 42;
```

### Web

Call `init()` once before formatting. By default it fetches `clang-format.wasm` next to the web module.

```javascript
import init, { format } from "@wasm-fmt/clang-format/web";

await init();

console.log(format("int n=42;", "main.cc", "Chromium")); // int n = 42;
```

For a plain HTML page, serve `clang-format-web.js`, `clang-format-binding.js`, `clang-format-runtime.js` and
`clang-format.wasm` from the same directory. Import `./clang-format-web.js` in a module script.
Serving the Wasm file with the `application/wasm` MIME type enables streaming compilation.
You can also pass a URL, a response, bytes or a compiled `WebAssembly.Module` to `init`.
Use `initSync(bytesOrModule)` when you already have the bytes or module.
Formatting is synchronous, so use a Web Worker for large inputs.

### Vite

Vite resolves the URL of `clang-format.wasm` for `init()`.

```javascript
import init, { format } from "@wasm-fmt/clang-format/vite";

await init();
console.log(format("int n=42;", "main.cc")); // int n = 42;
```

## API

The default entry point uses a shared formatter. Pass the core bytes or a compiled `WebAssembly.Module` to
`createFormatter` from `@wasm-fmt/clang-format/factory` for an independent instance.

### Configuration

`format(source, filename, style)` returns the formatted source as a string. Clang infers
the language from `filename`, which defaults to `"<stdin>"`. The style defaults to `"LLVM"`.
Pass a preset name, an inline style, or the YAML or JSON text of a `.clang-format` file.
The library uses an in-memory filesystem, so your application must read local configuration files.

```javascript
import { format } from "@wasm-fmt/clang-format";

const source = "int main(){return 0;}";
const yaml = `BasedOnStyle: Chromium
IndentWidth: 4`;
const json = JSON.stringify({ BasedOnStyle: "Chromium", IndentWidth: 4 });

format(source, "main.cc", "Google");
format(source, "main.cc", yaml);
format(source, "main.cc", json);
```

Use `new ClangFormat().with_style(style)` to reuse a style across calls.
`dump_config({ filename, style })` returns the resolved configuration as YAML.
See [Clang-Format Style Options](https://clang.llvm.org/docs/ClangFormatStyleOptions.html) for the available settings.

### Range formatting

Both functions return the entire source with the requested range formatted.

- `format_line_range(source, first, last, filename, style)` uses one-based line numbers and includes both endpoints.
- `format_byte_range(source, offset, length, filename, style)` uses zero-based UTF-8 byte offsets.
  A length of zero formats through the end of the input.

For non-ASCII text, use `new TextEncoder().encode(prefix).byteLength` to find the byte offset after a prefix.

### Entry Points

| npm entry point                    | Environment                                            | Initialization                   |
| ---------------------------------- | ------------------------------------------------------ | -------------------------------- |
| `@wasm-fmt/clang-format`           | `./node` for Node.js and Bun, `./esm` otherwise        | Automatic                        |
| `@wasm-fmt/clang-format/node`      | Node.js and Bun                                        | Automatic                        |
| `@wasm-fmt/clang-format/esm`       | Deno and other runtimes with Wasm source phase imports | Automatic                        |
| `@wasm-fmt/clang-format/web`       | Browsers                                               | `init()` or `initSync()`         |
| `@wasm-fmt/clang-format/vite`      | Vite                                                   | `init()` or `initSync()`         |
| `@wasm-fmt/clang-format/factory`   | Independent formatter instances                        | `createFormatter(bytesOrModule)` |
| `@wasm-fmt/clang-format/wasm`      | Core Wasm binary with Bridge resource imports          | Pass to the factory              |
| `@wasm-fmt/clang-format/component` | Standalone WebAssembly component                       | Load with a Component Model host |

The JSR package exposes `@fmt/clang-format/node`, `@fmt/clang-format/web` and `@fmt/clang-format/factory`.
The binary subpaths `/wasm` and `/component` are npm exports.

### Component hosts

Choose a [GitHub release](https://github.com/wasm-fmt/clang-format/releases) that includes `clang-format.component.wasm`
or extract `package/clang-format.component.wasm` from the npm tarball.
Load this file directly in Wasmtime. It embeds `clang-format.wasm` and runs without Node.js.

The component implements the [Bridge `plugin` world](https://github.com/wasm-fmt/bridge/blob/v0.2.1/wit/bridge.wit)
from `wasm-fmt:bridge@0.2.0` and requires no host imports, CLI driver or WASI runtime.
A Rust host can use Wasmtime's `Component::from_file` and an empty component `Linker`.

For whole-file formatting, pass the source and optional filename. Configuration
bytes encode a UTF-8 JSON object such as `{"style":"Google","fallback":"LLVM"}`.
Register options to reuse them across requests. Language and style resolution
still use each request's filename and source. Ranges use half-open UTF-8 byte
offsets in the original text. Omitting ranges selects the whole file. An empty
list leaves the source unchanged.

## How does it work?

Bridge generates C bindings for the shared WIT. Both hosts call the same
LLVM [Clang-Format](https://clang.llvm.org/docs/ClangFormat.html) library
with an in-memory filesystem. The JavaScript factory supplies the core's
configuration resource import. The adapter in `extra/clang-format-binding.js`
maps the public JS API to Bridge requests. JS loads only `clang-format.wasm`.

The CLI loads a second module, `clang-format-cli.wasm`. It imports formatting functions,
memory, an allocator and the indirect function table from `./clang-format.wasm`.
The linker reserves separate stacks, static data and table slots for the two modules.
Their private C++ interface requires a pair from the same build. Keep both binaries
together when copying the CLI.

The remaining imports come from `./clang-format-host.js`, which supplies arguments,
standard streams and filesystem access through Node.js. On Windows each drive or UNC
share has its own root during LLVM's search for parent configuration files. The Node.js
launcher resolves the two relative imports explicitly so it also works on versions
without native Wasm module loading.

## Build from source

Install a native C/C++ compiler with C++17 support, CMake 3.27+, Ninja, Python 3,
`patch`, Bash, Rust with Cargo and Node.js (see `.node-version`).
Install the published Bridge tools from the repository root. The build generates
C bindings from the WIT bundled with `wasm-fmt-component` and copies the matching
JavaScript runtime into `pkg/`.

```sh
npm install --ignore-scripts --no-package-lock
version=$(node -p 'require("./package.json").devDependencies["@wasm-fmt/bindgen"]')
cargo install wasm-fmt-component --locked --version "$version"
./scripts/build.sh
node --test "test_node/*.mjs"
node pkg/clang-format-cli.cjs --version
```

CMake downloads and verifies the pinned LLVM sources and WASI SDK for Linux or macOS
on x86-64 or arm64. Set `WASI_SDK_PATH` to use a local WASI SDK 35 installation.
The first stage builds native TableGen tools. The second cross-compiles the CLI and core.
The component builder validates the WIT and writes a matched pair of binaries.
The build also checks that the CLI links to the core without overlapping memory
or function table entries. The package is written to `pkg/`.

Set `CMAKE_BUILD_PARALLEL_LEVEL` to limit parallel jobs on memory-constrained machines.
Set `WASM_OPT=1` to try an additional size optimization with Binaryen's `wasm-opt`.

To run the browser tests, start `python3 -m http.server --bind 127.0.0.1` in the repository
root after building and open [the test page](http://127.0.0.1:8000/test_web/).
