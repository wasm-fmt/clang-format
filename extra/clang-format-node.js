/* @ts-self-types="./clang-format.d.ts" */
import { readFileSync } from "node:fs";
import { initSync } from "./clang-format-binding.js";

initSync(readFileSync(new URL("./clang-format.wasm", import.meta.url)));

export * from "./clang-format.js";
