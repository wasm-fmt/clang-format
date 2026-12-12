import { win32 } from "node:path";

// LLVM's POSIX paths recognize //name/ as a single filesystem root. Use
// one such root for each Windows volume so parent traversal never leaves
// a drive or UNC share. Original argument spellings stay in diagnostics.
export function hostPaths(cwd, windows = process.platform === "win32") {
	if (!windows) {
		return {
			windows,
			native: path => path,
			absolute: path => path.startsWith("/") ? path : (cwd === "/" ? "/" : cwd + "/") + path,
		};
	}

	const volumes = new Map();

	function native(path) {
		const split = path.indexOf("/", 2);
		const key = split < 0 ? path : path.slice(0, split);
		const root = volumes.get(key);
		if (root) return win32.resolve(root, split < 0 ? "" : path.slice(split + 1));
		return win32.resolve(cwd, path);
	}

	function absolute(path) {
		const full = native(path);
		const root = win32.parse(full).root;
		// ':' cannot occur in a UNC server name, so these aliases cannot
		// shadow host UNC paths passed in argv or a response file.
		const key = root.startsWith("\\\\")
			? "//UNC:" + encodeURIComponent(root)
			: "//" + root.slice(0, 2);
		volumes.set(key, root);
		return key + "/" + full.slice(root.length).replaceAll("\\", "/");
	}

	return { native, absolute, windows };
}
