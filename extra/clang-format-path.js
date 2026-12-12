import { homedir } from "node:os";
import { win32 } from "node:path";

// LLVM's POSIX paths recognize //name/ as a single filesystem root. Use
// one such root for each Windows volume so parent traversal never leaves
// a drive or UNC share. Original argument spellings stay in diagnostics.
export function hostPaths(cwd, windows = process.platform === "win32", getHome = homedir) {
	// LLVM expands only an explicit inheritance directory. Keep ordinary
	// file arguments (including literal '~' directories) unchanged.
	function expandTilde(path) {
		if (path !== "~" && !path.startsWith("~/") && !(windows && path.startsWith("~\\"))) return path;
		const home = getHome();
		if (!home) return path;
		const expanded = home + path.slice(1);
		return windows ? absolute(expanded) : expanded;
	}

	if (!windows) {
		return {
			windows,
			expandTilde,
			display: text => text,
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

	// getStyle includes the resolved path in both the YAML buffer name and
	// errors returned to the driver. Decode only roots allocated above.
	function display(text) {
		return text.replace(/\/\/(?:[a-zA-Z]:|UNC:[^/]+)(?=\/|$)/g, key => {
			const root = volumes.get(key);
			return root ? root.slice(0, -1).replaceAll("\\", "/") : key;
		});
	}

	return { native, absolute, expandTilde, display, windows };
}
