import assert from "node:assert/strict";
import fs, { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { test } from "node:test";
import tty from "node:tty";
import { createBridgeHost } from "../pkg/clang-format-runtime.js";
import * as host from "../pkg/clang-format-host.js";
import { hostPaths } from "../pkg/clang-format-path.js";

function load(name, imports = {}) {
	const bytes = readFileSync(new URL("../pkg/" + name, import.meta.url));
	return new WebAssembly.Instance(new WebAssembly.Module(bytes), imports).exports;
}

function command(args, paths) {
	const core = load("clang-format.wasm", createBridgeHost().imports);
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
	const paths = hostPaths("C:\\project\\src", true, () => "D:\\用户 home");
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
	assert.equal(paths.native(paths.expandTilde("~\\style")), "D:\\用户 home\\style");
	assert.equal(paths.expandTilde("~other/style"), "~other/style");
});

test("CLI uses the correct volume for config, ignore files and in-place edits", t => {
	// Only replace the final OS path. The real CLI, its parent traversal and
	// node:fs still run on each platform, including hosts without network shares.
	const dir = mkdtempSync(join(tmpdir(), "clang-format-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const paths = hostPaths("C:\\project", true, () => "\\\\server\\share name\\profile");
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

	// Inheritance can cross from a local drive to a network home directory.
	mkdirSync(join(dir, "share", "profile", "style"), { recursive: true });
	writeFileSync(join(dir, "share", "profile", "style", ".clang-format"), "BasedOnStyle: LLVM\n");
	writeFileSync(native(".clang-format"), "BasedOnStyle: InheritParentConfig=~\\style\n");
	const edit = command(["-i", files[0]], { ...paths, native });
	assert.equal(edit.status, 0, edit.stderr);
	assert.equal(readFileSync(native(files[0]), "utf8"), "int main() { return 0; }");

	const config = "//server/share name/profile/style/.clang-format";
	writeFileSync(native(config), "BadKey: true\n");
	const bad = command([files[0]], { ...paths, native });
	assert.equal(bad.status, 1);
	assert(bad.stderr.startsWith(config + ":1:1: error:"), bad.stderr);
	assert(bad.stderr.includes("Error reading " + config + ": Invalid argument"), bad.stderr);
	assert(!bad.stderr.includes("//UNC:"));
});

test("CLI follows LLVM terminal color rules on Unix and Windows", t => {
	const dir = mkdtempSync(join(tmpdir(), "clang-format-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const file = join(dir, "x.cc");
	writeFileSync(file, "int    x;\n");
	const paths = hostPaths(process.cwd());
	const report = (windows, ...options) => command(
		["--dry-run", "--Werror", "--style=LLVM", ...options, file],
		{ ...paths, windows },
	).stderr;
	let terminal = true;
	t.mock.method(tty, "isatty", fd => terminal && (fd === 1 || fd === 2));
	t.mock.property(process, "env", { ...process.env, TERM: "xterm-256color", NO_COLOR: "1" });
	const colored = "\x1b[1m" + file + ":1:4: \x1b[0m\x1b[0;1;31merror: \x1b[0m" +
		"\x1b[1mcode should be clang-formatted [-Wclang-format-violations]\n\x1b[0m" +
		"int    x;\n\x1b[0;1;32m   ^\n\x1b[0m";
	const plain = colored.replace(/\x1b\[[0-9;]+m/g, "");
	assert.equal(report(false), colored);
	assert.equal(report(false, "--fno-color-diagnostics"), plain);
	const yaml = command(["--style={BadKey: true}", file], paths);
	assert.match(yaml.stderr, /^<command-line>:1:2: error: unknown key 'BadKey'/);
	assert(!yaml.stderr.includes("\x1b"));

	delete process.env.NO_COLOR;
	process.env.TERM = "dumb";
	process.env.FORCE_COLOR = "1";
	assert.equal(report(false), plain);
	assert.equal(report(true), colored);
	terminal = false;
	assert.equal(report(true), plain);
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
