import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../pkg/clang-format-cli.cjs", import.meta.url));
function invoke(args, input = "", cwd, env) {
	const result = spawnSync(process.execPath, [cli, ...args], { cwd, env, input, encoding: "utf8" });
	assert.ifError(result.error);
	assert.equal(result.signal, null);
	return result;
}

test("upstream CLI handles option discovery, suggestions and qualifier order", () => {
	const help = invoke(["--help-list"]);
	assert.equal(help.status, 0);
	assert.equal(help.stderr, "");
	assert.match(help.stdout, /^USAGE: clang-format \[options\] \[@<file>\]/m);
	const typo = invoke(["--verison"]);
	assert.equal(typo.status, 1);
	assert.match(typo.stderr, /Did you mean '--version'\?/);
	const result = invoke(["--style=LLVM", "--qualifier-alignment=const volatile type"], "int const x=1;");
	assert.equal(result.stdout, "const int x = 1;");
});

test("response files, Unicode names and paths outside the working directory", t => {
	const dir = mkdtempSync(path.join(tmpdir(), "clang-format-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const cwd = path.join(dir, "nested");
	mkdirSync(cwd);
	const name = path.join(dir, "测试 file.cc");
	const config = path.join(dir, "my style.yaml");
	const response = path.join(dir, "options.rsp");
	writeFileSync(config, "BasedOnStyle: LLVM\r\n");
	writeFileSync(name, "int   x;\r\nint   y;\r\n");
	writeFileSync(response, '"--style=file:' + config + '"\r\n-i\r\n"' + name + '"\r\n');
	const result = invoke(["@" + response], "", cwd);
	assert.equal(result.status, 0, result.stderr);
	assert.equal(readFileSync(name, "utf8"), "int x;\r\nint y;\r\n");
	const before = readdirSync(dir);
	const failed = invoke(["-i", "--style=file:missing", name], "", cwd);
	assert.equal(failed.status, 1);
	assert.match(failed.stderr, /Error reading missing/);
	assert.equal(readFileSync(name, "utf8"), "int x;\r\nint y;\r\n");
	assert.deepEqual(readdirSync(dir), before);
});

test("CLI respects configuration inheritance, ignores and in-place edits", t => {
	const dir = mkdtempSync(path.join(tmpdir(), "clang-format-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const put = (name, text) => writeFileSync(path.join(dir, name), text);
	mkdirSync(path.join(dir, "src"));
	put(".clang-format", "BasedOnStyle: Microsoft\n");
	put("src/_clang-format", "BasedOnStyle: InheritParentConfig\nIndentWidth: 6\n");
	put(".clang-format-ignore", "src/*.cc\n!src/main.cc\n");
	const code = "int main(){return 0;}";
	put("src/main.cc", code);
	put("src/ignored.cc", code);
	put("files.txt", "src/main.cc\nsrc/ignored.cc\n");

	const list = invoke(["--list-ignored", "--files=files.txt"], "", dir);
	assert.equal(list.stdout, "src/ignored.cc\n");
	const stdin = invoke(["--assume-filename=src/ignored.cc"], code, dir);
	assert.equal(stdin.stdout, code);
	const edit = invoke(["-i", "--files=files.txt"], "", dir);
	assert.equal(edit.status, 0, edit.stderr);
	assert.equal(readFileSync(path.join(dir, "src/main.cc"), "utf8"), "int main()\n{\n      return 0;\n}");
	assert.equal(readFileSync(path.join(dir, "src/ignored.cc"), "utf8"), code);
	const dump = invoke(["--dump-config", "--assume-filename=src/main.cc"], "", dir);
	assert.match(dump.stdout, /^IndentWidth:\s+6$/m);
	assert.equal(invoke(["--style=file:.clang-format"], code, dir).stdout, "int main()\n{\n    return 0;\n}");
});

test("YAML diagnostics retain the requested configuration path", t => {
	const dir = mkdtempSync(path.join(tmpdir(), "clang-format-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const file = path.join(dir, "bad.yaml");
	writeFileSync(file, "BasedOnStyle: LLVM\nBadKey: true\n");
	for (const name of ["bad.yaml", "./bad.yaml", file]) {
		const style = "--style=file:" + name;
		const diagnostic = kind => name + ":2:1: " + kind + ": unknown key 'BadKey'\nBadKey: true\n^~~~~~\n";
		const error = invoke([style], "int   x;", dir);
		assert.equal(error.status, 1);
		assert.equal(error.stderr, diagnostic("error") + "Error reading " + name + ": Invalid argument\n");
		const warning = invoke([style, "--Wno-error=unknown"], "int   x;", dir);
		assert.equal(warning.status, 0, warning.stderr);
		assert.equal(warning.stderr, diagnostic("warning"));
		assert.equal(warning.stdout, "int x;");
	}
});

test("only inheritance directories expand the home shorthand", t => {
	const dir = mkdtempSync(path.join(tmpdir(), "clang-format-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const home = path.join(dir, "用户 home");
	const env = { ...process.env, HOME: home, USERPROFILE: home };
	mkdirSync(path.join(home, "style"), { recursive: true });
	mkdirSync(path.join(dir, "~"));
	writeFileSync(path.join(home, ".clang-format"), "BasedOnStyle: Microsoft\n");
	writeFileSync(path.join(home, "style", ".clang-format"), "BasedOnStyle: Microsoft\nIndentWidth: 6\n");
	writeFileSync(path.join(dir, "~", "local.yaml"), "BasedOnStyle: LLVM\n");
	const code = "int f(){return 1;}";
	for (const [base, width] of [["~/style", 6], ["~", 4]]) {
		writeFileSync(path.join(dir, ".clang-format"), "BasedOnStyle: InheritParentConfig=" + base + "\n");
		const result = invoke(["--assume-filename=src.cc"], code, dir, env);
		assert.equal(result.status, 0, result.stderr);
		assert.equal(result.stdout, "int f()\n{\n" + " ".repeat(width) + "return 1;\n}");
	}
	const local = invoke(["--style=file:~/local.yaml"], code, dir, env);
	assert.equal(local.stdout, "int f() { return 1; }", local.stderr);
});

test("CLI leaves non-UTF-8 bytes intact when editing a file", t => {
	const dir = mkdtempSync(path.join(tmpdir(), "clang-format-"));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const file = path.join(dir, "source.cc");
	const comment = Buffer.from([47, 47, 32, 255, 10]);
	writeFileSync(file, Buffer.concat([comment, Buffer.from("int   n;")]));
	const result = invoke(["-i", "--style=LLVM", file]);
	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(readFileSync(file), Buffer.concat([comment, Buffer.from("int n;")]));
});

test("CLI reports dry-run violations and accepts clean JSON", () => {
	const result = invoke(["-style=LLVM", "-n", "-Werror", "--ferror-limit=1"], "int    x;");
	assert.equal(result.status, 1);
	assert.match(result.stderr, /error: code should be clang-formatted/);
	assert.equal(result.stdout, "");
	const tab = invoke(["--style=LLVM", "-n", "--assume-filename=foo.cc"], "int\t x;");
	assert.match(tab.stderr, /^<stdin>:1:4: warning:/);
	const json = invoke(["--style=LLVM", "--assume-filename=a.json", "-n", "-Werror"], '{\n  "k": 42\n}\n');
	assert.equal(json.status, 0, json.stderr);
});

test("CLI applies multiple ranges and reports cursor and replacement positions", () => {
	const source = "int   x;\nint    y;\nint    z;\n";
	const result = invoke(["-style=LLVM", "-lines=1:1", "--lines", "3:3"], source);
	assert.equal(result.stdout, "int x;\nint    y;\nint z;\n");
	const xml = invoke(["--style=LLVM", "--output-replacements-xml", "--cursor=7"], "int   x;");
	assert.match(xml.stdout, /<cursor>5<\/cursor>/);
	assert.match(xml.stdout, /<replacement offset='3' length='3'> <\/replacement>/);
	const invalid = invoke(["-i", "-style=LLVM"], source);
	assert.equal(invalid.status, 1);
	assert.match(invalid.stderr, /cannot use -i/);
});

test("CLI propagates incomplete formatting and configuration errors", () => {
	const result = invoke(["--style=LLVM", "--cursor=0", "--fail-on-incomplete-format"], "int foo( { ");
	assert.equal(result.status, 1);
	assert.match(result.stdout, /"IncompleteFormat": true, "Line": 1/);
	const bad = invoke(["--style={BadKey: true}"], "int   x;");
	assert.equal(bad.status, 1);
	assert.match(bad.stderr, /unknown key 'BadKey'/);
	const warn = invoke(["--style={BadKey: true}", "--Wno-error=unknown"], "int   x;");
	assert.equal(warn.status, 0, warn.stderr);
	assert.equal(warn.stdout, "int x;");
	assert.match(warn.stderr, /warning: unknown key/);
});
