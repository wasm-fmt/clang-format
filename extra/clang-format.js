/* @ts-self-types="./clang-format.d.ts" */
import { assertInit, run, version } from "./clang-format-binding.js";

export { version };

export function dump_config({ style = "file", filename = "<stdin>", code = "" } = {}) {
	return run(code, { style, filename, mode: "config" });
}

export class ClangFormat {
	#options = { style: "file", fallback: "LLVM" };

	constructor() {
		assertInit();
	}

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

export function format(content, filename = "<stdin>", style = "LLVM") {
	return run(content, { filename, style });
}

export function format_line_range(content, from, to, filename = "<stdin>", style = "LLVM") {
	return new ClangFormat().with_style(style).format_line(content, from, to, filename);
}

export function format_byte_range(content, offset, length, filename = "<stdin>", style = "LLVM") {
	return new ClangFormat().with_style(style).format_range(content, offset, length, filename);
}
