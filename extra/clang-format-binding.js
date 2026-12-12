const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
const Status = { success: 0, error: 1, unchanged: 2 };
let wasm;

export function initialized() {
	return wasm !== undefined;
}

export function initSync(input) {
	if (initialized()) return;
	const module = input instanceof WebAssembly.Module ? input : new WebAssembly.Module(input);
	const { exports } = new WebAssembly.Instance(module, {});
	exports._initialize();
	wasm = exports;
}

export function assertInit() {
	if (!initialized()) throw new Error("clang-format has not been initialized");
}

function write(buffer, bytes) {
	const ptr = buffer(bytes.length);
	// Resizing a Wasm string may grow memory and detach old views.
	new Uint8Array(wasm.memory.buffer, ptr, bytes.length).set(bytes);
}

function read(ptr, length) {
	return decoder.decode(new Uint8Array(wasm.memory.buffer, ptr, length));
}

function output(binary = false) {
	const bytes = new Uint8Array(wasm.memory.buffer, wasm.output_data(), wasm.output_size());
	return binary ? bytes.slice() : decoder.decode(bytes);
}

function byteRanges(bytes, ranges) {
	return ranges.map(({ offset, length = bytes.length - offset }) => {
		if (!Number.isSafeInteger(offset) || offset < 0 || offset >= bytes.length) {
			throw new RangeError(`offset ${offset} is outside the file`);
		}
		if (!Number.isSafeInteger(length) || length < 0 || length > bytes.length - offset) {
			throw new RangeError(`invalid length ${length}, offset + length (${offset + length}) is outside the file.`);
		}
		return { offset, length };
	});
}

export function run(content, { ranges, ...options }) {
	assertInit();
	const bytes = typeof content === "string" ? encoder.encode(content) : content;
	if (!(bytes instanceof Uint8Array)) throw new TypeError("expected source text or UTF-8 bytes");
	if (ranges && bytes.length) options.ranges = byteRanges(bytes, ranges);

	const metadata = encoder.encode(JSON.stringify(options));
	write(wasm.source_buffer, bytes);
	write(wasm.options_buffer, metadata);
	const status = wasm.format();
	if (status === Status.error) {
		const diagnostics = read(wasm.diagnostics_data(), wasm.diagnostics_size());
		throw new Error(diagnostics + output());
	}
	return status === Status.unchanged ? content : output(content instanceof Uint8Array && !options.mode);
}

export function version() {
	assertInit();
	wasm.version();
	return output();
}
