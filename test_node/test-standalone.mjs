import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createBridgeHost } from "../pkg/clang-format-runtime.js";
import { createFormatter } from "../pkg/clang-format-factory.js";
import init, {
	ClangFormat,
	dump_config,
	format,
	format_byte_range,
	format_line_range,
	initSync,
	version,
} from "../pkg/clang-format-web.js";

const bytes = await readFile(new URL("../pkg/clang-format.wasm", import.meta.url));
const module = await WebAssembly.compile(bytes);

test("the component embeds the same core as the JS bindings", async () => {
	const component = await readFile(new URL("../pkg/clang-format.component.wasm", import.meta.url));
	assert.deepEqual(WebAssembly.Module.imports(module), [{
		module: "[export]wasm-fmt:bridge/formatter@0.2.0",
		name: "[resource-new]config",
		kind: "function",
	}]);
	assert.equal(component.subarray(0, 8).toString("hex"), "0061736d0d000100");
	assert.ok(component.indexOf(bytes) > 0);
	assert.equal(component.indexOf(bytes), component.lastIndexOf(bytes));
});

test("Bridge resources keep parsed options and distinguish empty and absent ranges", () => {
	const host = createBridgeHost();
	const wasm = new WebAssembly.Instance(module, host.imports).exports;
	wasm._initialize();
	const runtime = host.createRuntime(wasm, { encodeConfig: text => new TextEncoder().encode(text) });
	const code = "int f(){return 1;}";
	assert.throws(() => runtime.createConfig("{"));
	const handle = runtime.createConfig('{"style":"Microsoft"}');
	assert.equal(runtime.formatRanges(code, [], "a.cc", handle), code);
	assert.equal(runtime.format(code, "a.cc", handle), "int f()\n{\n    return 1;\n}");
	assert.equal(runtime.format(code, "b.cc", handle), "int f()\n{\n    return 1;\n}");
	runtime.releaseConfig(handle);
	assert.throws(() => runtime.format(code, "a.cc", handle), /released/);
	assert.equal(runtime.format(code, "a.cc"), "int f() { return 1; }");
});

test("factory instances work without initializing the web singleton", () => {
	const a = createFormatter(module);
	const b = createFormatter(bytes);
	assert.notEqual(a.ClangFormat, b.ClangFormat);
	assert.throws(() => a.format("int x;", "a.cc", "BadKey: true"), /unknown key/);
	assert.equal(b.format("int  x;"), "int x;");
	assert.equal(a.format("int  y;"), "int y;");
	const input = new TextEncoder().encode("int  z;");
	assert.deepEqual(a.format(input), new TextEncoder().encode("int z;"));
	assert.throws(() => b.format_byte_range("// 中文", 4, 1), /UTF-8/);
});

test("browser initialization", async () => {
	assert.throws(() => format("int x;"), /initialized/);
	await assert.rejects(init(new Response(null, { status: 404 })), /404/);
	const pending = init(Promise.resolve(module));
	assert.equal(init(), pending);
	await pending;
	assert.match(version(), /clang-format version \d+\.\d+\.\d+/);
	assert.equal(format("int n=1;"), "int n = 1;");
	initSync(bytes);
	assert.equal(ClangFormat.version(), version());
});

test("YAML documents and JSON options use the file's language", () => {
	const style = `---
BasedOnStyle: LLVM
AllowShortFunctionsOnASingleLine: None
IndentWidth: 3
---
Language: JavaScript
IndentWidth: 6
`;
	assert.equal(format("int f(){return 1;}", "a.cc", style), "int f() {\n   return 1;\n}");
	assert.equal(format("function f(){return 1;}", "a.js", style), "function f() {\n      return 1;\n}");
	assert.match(dump_config({ style, filename: "a.js" }), /^IndentWidth:\s+6$/m);
	assert.match(ClangFormat.dump_config({ style: JSON.stringify({ IndentWidth: 7 }) }), /^IndentWidth:\s+7$/m);
	assert.match(dump_config(), /^IndentWidth:\s+2$/m);
});

test("formatter state and diagnostics stay local to each call", () => {
	const a = new ClangFormat().with_fallback_style("Microsoft");
	const b = new ClangFormat().with_style("LLVM");
	const code = "int f(){return 1;}";
	assert.equal(a.format(code), "int f()\n{\n    return 1;\n}");
	assert.throws(() => format(code, "a.cc", "NotAStyleKey: 1"), /unknown key 'NotAStyleKey'/);
	// The library keeps inheritance inside its virtual filesystem.
	assert.throws(
		() => format(code, "a.cc", "BasedOnStyle: InheritParentConfig=~/style"),
		/Failed to inherit configuration directory \/~\/style/,
	);
	assert.equal(b.format(code), "int f() { return 1; }");
	assert.equal(a.format(code), "int f()\n{\n    return 1;\n}");
	a[Symbol.dispose]();
	assert.throws(() => a.format(code), /disposed/);
	assert.equal(b.format(""), "");
});

test("preserves BOM, embedded NULs, and JSON array formatting", () => {
	assert.equal(format("\uFEFFint   x;\n"), "\uFEFFint x;\n");
	assert.equal(format("int a;\0 int    b;"), "int a;\n\0 int b;");
	assert.equal(format('[{"a":1},{"b":2}]', "a.json"), '[\n  {\n    "a": 1\n  },\n  {\n    "b": 2\n  }\n]');
});

test("ranges count UTF-8 bytes, handle CRLF and reject overflow", () => {
	const prefix = "// 中文🦊\r\n";
	const code = prefix + "int     x;\r\nint     y;\r\n";
	const offset = Buffer.byteLength(prefix);
	const first = prefix + "int x;\r\nint     y;\r\n";
	assert.equal(format_byte_range(code, offset, 8, "a.cc"), first);
	assert.equal(format_line_range(code, 2, 2, "a.cc"), first);
	assert.equal(format_line_range("int   x;\nint   y;", 3, 3), "int   x;\nint y;");
	assert.equal(format_line_range("int   x;\nint   y;\n", 3, 3), "int   x;\nint   y;\n");
	assert.equal(format_byte_range(code, offset, 0, "a.cc"), prefix + "int x;\r\nint y;\r\n");
	assert.throws(() => format_line_range(code, 0, 2), /at least 1/);
	assert.throws(() => format_line_range(code, 3, 2), /exceed/);
	assert.throws(() => format_byte_range(code, 2, 0xffffffff), /invalid length/);
	assert.throws(() => format_byte_range(code, -1, 0), /outside the file/);
});

test("memory growth does not invalidate subsequent reads", () => {
	const large = "// " + "x".repeat(5 * 1024 * 1024) + "\nint   x;";
	assert.equal(format(large, "a.cc").slice(-7), "\nint x;");
	assert.equal(format("int   y;"), "int y;");
});
