const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function byteRanges(size, ranges) {
	return ranges.map(({ offset, length = size - offset }) => {
		if (!Number.isSafeInteger(offset) || offset < 0 || offset >= size) {
			throw new RangeError(`offset ${offset} is outside the file`);
		}
		if (!Number.isSafeInteger(length) || length < 0 || length > size - offset) {
			throw new RangeError(`invalid length ${length}, offset + length (${offset + length}) is outside the file.`);
		}
		return { start: offset, end: offset + length };
	});
}

function create(wasm, host) {
	const runtime = host.createRuntime(wasm, {
		encodeConfig: options => encoder.encode(JSON.stringify(options)),
	});

	function run(content, { filename, ranges, ...config }) {
		const binary = content instanceof Uint8Array;
		if (!binary && typeof content !== "string") throw new TypeError("expected source text or UTF-8 bytes");
		const source = binary ? decoder.decode(content) : content;
		const request = { filename, config };
		if (ranges && source.length) {
			request.ranges = byteRanges(binary ? content.length : encoder.encode(source).length, ranges);
		}
		const result = runtime.invoke("format", source, request);
		if (!binary || config.mode) return result;
		return result === source ? content : encoder.encode(result);
	}

	function version() {
		return run("", { mode: "version" });
	}

	function dump_config({ style = "file", filename = "<stdin>", code = "" } = {}) {
		return run(code, { style, filename, mode: "config" });
	}

	class ClangFormat {
		#options = { style: "file", fallback: "LLVM" };

		#getOptions() {
			if (!this.#options) throw new Error("ClangFormat has been disposed");
			return this.#options;
		}

		with_style(style) {
			this.#getOptions().style = style;
			return this;
		}

		with_fallback_style(style) {
			this.#getOptions().fallback = style;
			return this;
		}

		format(content, filename = "<stdin>") {
			return run(content, { ...this.#getOptions(), filename });
		}

		format_range(content, offset, length, filename = "<stdin>") {
			const ranges = [{ offset, length: length === 0 ? undefined : length }];
			return run(content, { ...this.#getOptions(), filename, ranges });
		}

		format_line(content, from, to, filename = "<stdin>") {
			return run(content, { ...this.#getOptions(), filename, lines: [{ from, to }] });
		}

		static version() {
			return version();
		}

		static dump_config(options) {
			return dump_config(options);
		}

		[Symbol.dispose]() {
			this.#options = null;
		}
	}

	function format(content, filename = "<stdin>", style = "LLVM") {
		return run(content, { filename, style });
	}

	function format_line_range(content, from, to, filename = "<stdin>", style = "LLVM") {
		return new ClangFormat().with_style(style).format_line(content, from, to, filename);
	}

	function format_byte_range(content, offset, length, filename = "<stdin>", style = "LLVM") {
		return new ClangFormat().with_style(style).format_range(content, offset, length, filename);
	}

	return { format, format_byte_range, format_line_range, dump_config, version, ClangFormat };
}

export default { create };
