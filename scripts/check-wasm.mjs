import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as host from "../pkg/clang-format-host.js";

function load(name) {
	return new WebAssembly.Module(readFileSync(new URL("../pkg/" + name, import.meta.url)));
}

const engine = load("clang-format.wasm");
assert.deepEqual(WebAssembly.Module.imports(engine), [], "The browser module must be standalone");
const core = new WebAssembly.Instance(engine, {}).exports;
core._initialize();

const driver = load("clang-format-cli.wasm");
const imports = WebAssembly.Module.imports(driver);
assert(imports.some(i => i.module === "./clang-format.wasm" && i.name === "cli_reformat"));

// Check the final binaries, including any transformations by wasm-opt.
const table = core.__indirect_function_table;
const functions = Array.from({ length: table.length }, (_, index) => table.get(index));
const memory = new Uint8Array(core.memory.buffer).slice();
const cli = new WebAssembly.Instance(driver, {
	"./clang-format.wasm": core,
	"./clang-format-host.js": host,
}).exports;
assert.equal(cli.memory, core.memory);
assert.equal(typeof cli._start, "function");
assert(!memory.subarray(0, cli.__heap_base.value).some(Boolean), "Overlapping static memory");
for (const [index, fn] of functions.entries()) {
	if (fn) assert.equal(table.get(index), fn, "Overlapping indirect function tables");
}
