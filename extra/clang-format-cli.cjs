#!/usr/bin/env node
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

function load(name, imports) {
	const module = new WebAssembly.Module(readFileSync(join(__dirname, name)));
	return new WebAssembly.Instance(module, imports).exports;
}

async function main() {
	// Resolve the same relative imports explicitly for older Node releases
	// and keep experimental module-loader warnings out of stderr.
	const host = await import("./clang-format-host.js");
	const { createBridgeHost } = await import("./clang-format-runtime.js");
	const core = load("clang-format.wasm", createBridgeHost().imports);
	core._initialize();
	const cli = load("clang-format-cli.wasm", {
		"./clang-format.wasm": core,
		"./clang-format-host.js": host,
	});
	process.exitCode = host.start(cli, ["clang-format", ...process.argv.slice(2)]);
}

main().catch(error => {
	console.error("clang-format: " + error.message);
	process.exitCode = 1;
});
