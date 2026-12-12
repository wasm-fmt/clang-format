/* @ts-self-types="./clang-format-web.d.ts" */
import { initialized, initSync } from "./clang-format-binding.js";

async function compile(input) {
	if (input instanceof WebAssembly.Module) return input;
	if (
		typeof input === "string" ||
		(typeof Request === "function" && input instanceof Request) ||
		(typeof URL === "function" && input instanceof URL)
	) {
		input = await fetch(input);
	}
	if (typeof Response === "function" && input instanceof Response) {
		if (!input.ok) throw new Error(`Failed to fetch clang-format.wasm (HTTP ${input.status})`);
		if (WebAssembly.compileStreaming && input.headers.get("Content-Type") === "application/wasm") {
			return WebAssembly.compileStreaming(input);
		}
		input = await input.arrayBuffer();
	}
	return WebAssembly.compile(input);
}

let pending;

export default function init(input = new URL("./clang-format.wasm", import.meta.url)) {
	if (initialized()) return Promise.resolve();
	pending ??= Promise.resolve(input).then(compile).then(initSync).finally(() => {
		pending = undefined;
	});
	return pending;
}

export { initSync };
export * from "./clang-format.js";
