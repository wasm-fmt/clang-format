/* @ts-self-types="./clang-format.d.ts" */
// prettier-ignore
import source wasmModule from "./clang-format.wasm";
import { initSync } from "./clang-format-binding.js";

initSync(wasmModule);

export * from "./clang-format.js";
