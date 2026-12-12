// wasm-ld imports memory and the indirect function table from "env". Give
// these imports real module specifiers and use their minimum sizes to place
// the core's data, stack and table entries after the CLI's static regions.
import { readFileSync, writeFileSync } from "node:fs";

const [, , input, responseFile, output] = process.argv;
const wasm = readFileSync(input);
const imports = WebAssembly.Module.imports(new WebAssembly.Module(wasm));
let offset = 8; // magic and version

function readUint() {
	let value = 0;
	for (let shift = 0; shift < 35; shift += 7) {
		const byte = wasm.readUInt8(offset++);
		value += (byte & 127) * 2 ** shift;
		if (byte < 128) return value;
	}
	throw new Error("Invalid Wasm integer");
}

function encodeUint(value) {
	const bytes = [];
	do {
		const byte = value & 127;
		value >>>= 7;
		bytes.push(value ? byte | 128 : byte);
	} while (value);
	return Buffer.from(bytes);
}

function skipName() {
	const length = readUint();
	offset += length;
}

function minimum() {
	if (readUint() !== 0) throw new Error("Expected an unbounded 32-bit Wasm import");
	return readUint();
}

function link() {
	const start = offset;
	const size = readUint();
	const end = offset + size;
	const count = readUint();
	if (count !== imports.length) throw new Error("Invalid Wasm import count");
	const entries = [encodeUint(count)];
	let pages, slots;
	for (const { module, kind, name } of imports) {
		skipName();
		const begin = offset;
		skipName();
		offset++; // kind
		let specifier = module;
		if (kind === "memory" && name === "memory") {
			pages = minimum();
			specifier = "./clang-format.wasm";
		} else if (kind === "table" && name === "__indirect_function_table") {
			if (wasm[offset++] !== 0x70) throw new Error("Expected a funcref table");
			slots = minimum();
			specifier = "./clang-format.wasm";
		} else if (kind === "function") {
			readUint(); // function type index
			if (module === "wasi_snapshot_preview1") specifier = "./clang-format-host.js";
		} else {
			throw new Error(`Unexpected CLI import ${module}.${name}`);
		}
		if (specifier !== "./clang-format.wasm" && specifier !== "./clang-format-host.js") {
			throw new Error(`Unresolved CLI import ${module}.${name}`);
		}
		entries.push(encodeUint(specifier.length), Buffer.from(specifier), wasm.subarray(begin, offset));
	}
	if (!pages || !slots || offset !== end) throw new Error("Incomplete Wasm layout");
	const payload = Buffer.concat(entries);
	writeFileSync(output, Buffer.concat([wasm.subarray(0, start), encodeUint(payload.length), payload, wasm.subarray(end)]));
	writeFileSync(responseFile, `-Wl,--global-base=${pages * 65536},--table-base=${slots}\n`);
}

// Only the import section (id 2) changes. Function and type indices stay put.
while (offset < wasm.length && wasm[offset++] !== 2) {
	const length = readUint();
	offset += length;
}
link();
