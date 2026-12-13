export default {
	name: "clang-format",
	wasm: "build/wasm/dist/clang-format.wasm",
	bundleRuntime: true,
	adapter: "extra/clang-format-binding.js",
	types: { main: "extra/clang-format.d.ts" },
	// The existing Vite wrapper also accepts the custom inputs supported by /web.
	targets: ["node", "esm", "web"],
};
