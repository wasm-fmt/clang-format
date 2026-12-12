import assert from "node:assert/strict";
import fs, { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { test } from "node:test";
import * as host from "../pkg/clang-format-host.js";
import { hostPaths } from "../pkg/clang-format-path.js";

function load(name, imports = {}) {
	const bytes = readFileSync(new URL("../pkg/" + name, import.meta.url));
	return new WebAssembly.Instance(new WebAssembly.Module(bytes), imports).exports;
}

function command(args, paths) {
	const core = load("clang-format.wasm");
	core._initialize();
	const diagnostics = [];
	const cli = load("clang-format-cli.wasm", {
		"./clang-format.wasm": core,
		"./clang-format-host.js": {
			...host,
			writeFile(fd, ptr, size) {
				if (fd !== 2) return host.writeFile(fd, ptr, size);
				diagnostics.push(Buffer.from(new Uint8Array(core.memory.buffer, ptr, size)));
				return size;
			},
		},
	});
	const status = host.start(cli, ["clang-format", ...args], paths);
	return { status, stderr: Buffer.concat(diagnostics).toString() };
}

test("Windows paths round-trip across drives and UNC shares", () => {
	const paths = hostPaths("C:\\project\\src", true);
	for (const [path, expected] of [
		["../配置/a.cc", "C:\\project\\配置\\a.cc"],
		["C:local.cc", "C:\\project\\src\\local.cc"],
		["\\a.cc", "C:\\a.cc"],
		["D:/other\\src/../a.cc", "D:\\other\\a.cc"],
		["\\\\server\\share name\\..\\a.cc", "\\\\server\\share name\\a.cc"],
	]) {
		const absolute = paths.absolute(path);
		assert.equal(paths.native(absolute), expected);
		assert.equal(paths.absolute(absolute), absolute);
	}
});

test("CLI uses the correct volume for config, ignore files and in-place edits", t => {
	// Only replace the final OS path. The real CLI, its parent traversal and
	// node:fs still run on each platform, including hosts without network shares.
	const dir = mkdtempSync(join(tmpdir(), "clang-format-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const paths = hostPaths("C:\\project", true);
	const volumes = new Map([
		["C:\\", "c"],
		["D:\\", "d"],
		["\\\\server\\share name\\", "share"],
	]);
	function native(path) {
		const full = paths.native(path);
		const root = win32.parse(full).root;
		assert(volumes.has(root), "Unexpected volume for " + path + " -> " + full);
		return join(dir, volumes.get(root), ...full.slice(root.length).split("\\"));
	}

	const code = "int main(){return 0;}";
	const files = ["src\\本地.cc", "D:/project\\src/other.cc", "\\\\server\\share name\\project\\src\\network.cc"];
	for (const [i, volume] of [...volumes.values()].entries()) {
		const src = join(dir, volume, "project", "src");
		mkdirSync(src, { recursive: true });
		writeFileSync(join(dir, volume, ".clang-format"), "BasedOnStyle: Microsoft\r\nIndentWidth: " + (3 + i) + "\r\n");
		writeFileSync(native(files[i]), code);
	}
	writeFileSync(native(".clang-format-ignore"), "src/*.cc\r\n!src/本地.cc\r\n");
	writeFileSync(native("src\\ignored.cc"), code);

	writeFileSync(native("files.txt"), ["src\\ignored.cc", ...files].join("\r\n") + "\r\n");
	writeFileSync(native("options.rsp"), '-i "--files=C:\\project\\files.txt"\r\n');
	const result = command(["@C:\\project\\options.rsp"], { ...paths, native });
	assert.equal(result.status, 0, result.stderr);
	assert.equal(readFileSync(native("src\\ignored.cc"), "utf8"), code);
	for (const [i, file] of files.entries()) {
		assert.equal(readFileSync(native(file), "utf8"), "int main()\n{\n" + " ".repeat(3 + i) + "return 0;\n}", file);
	}
	assert.deepEqual(readdirSync(native("src")).sort(), ["ignored.cc", "本地.cc"]);
});

test("failed writes and locked destinations preserve the input and remove temporary files", t => {
	const dir = mkdtempSync(join(tmpdir(), "clang-format-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const file = join(dir, "source.cc");
	const code = "int     n;\r\n";
	writeFileSync(file, code);
	const edit = () => command(["-i", "--style=LLVM", file]);
	const verify = () => {
		assert.equal(readFileSync(file, "utf8"), code);
		assert.deepEqual(readdirSync(dir), ["source.cc"]);
	};

	const write = fs.writeSync;
	const partial = t.mock.method(fs, "writeSync", (fd, bytes) => {
		if (fd <= 2) return write(fd, bytes);
		write(fd, bytes.subarray(0, 1));
		throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
	});
	assert.throws(edit, /disk full/);
	partial.mock.restore();
	verify();

	const rename = t.mock.method(fs, "renameSync", () => {
		throw Object.assign(new Error("locked"), { code: "EPERM" });
	});
	const result = edit();
	assert.equal(result.status, 1);
	assert.match(result.stderr, /unable to overwrite file .*Operation not permitted/);
	assert.equal(rename.mock.callCount(), 1);
	verify();
});
