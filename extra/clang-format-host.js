import fs from "node:fs";
import { randomBytes } from "node:crypto";
import tty from "node:tty";
import { hostPaths } from "./clang-format-path.js";

// The SDK uses WASI errno values even on hosts with different native codes.
const errno = {
	EACCES: 2, EAGAIN: 6, EBADF: 8, EBUSY: 10, EEXIST: 20, EFBIG: 22,
	EINTR: 27, EINVAL: 28, EIO: 29, EISDIR: 31, ELOOP: 32, EMFILE: 33,
	ENAMETOOLONG: 37, ENFILE: 41, ENOENT: 44, ENOMEM: 48, ENOSPC: 51,
	ENOTDIR: 54, ENOTEMPTY: 55, ENOTSUP: 58, EPERM: 63, EPIPE: 64, EROFS: 69,
};

function syscall(action) {
	try {
		return action();
	} catch (error) {
		if (!error.code) throw error;
		return -(errno[error.code] ?? errno.EIO);
	}
}

let memory, paths, args;
const open = new Map();
const temporary = new Set();
class Exit {
	constructor(status) {
		this.status = status;
	}
}

// Memory growth detaches old views. Never cache a view across Wasm calls.
function string(ptr) {
	const data = Buffer.from(memory.buffer);
	return data.toString("utf8", ptr, data.indexOf(0, ptr));
}

function writePath(path, out, capacity) {
	const size = Buffer.byteLength(path);
	if (size <= capacity) Buffer.from(memory.buffer, out, size).write(path);
	return size;
}

export function absolutePath(ptr, out, capacity) {
	return writePath(paths.absolute(string(ptr)), out, capacity);
}

export function expandTilde(ptr, out, capacity) {
	return syscall(() => writePath(paths.expandTilde(string(ptr)), out, capacity));
}

export function displayPaths(ptr, out, capacity) {
	return writePath(paths.display(string(ptr)), out, capacity);
}

export function statFile(ptr, fd, out) {
	return syscall(() => {
		const options = { bigint: true };
		const info = ptr ? fs.statSync(paths.native(string(ptr)), options) : fs.fstatSync(fd, options);
		new BigUint64Array(memory.buffer, out, 5).set([info.mode, info.dev, info.ino, info.size, info.mtimeMs]);
		return 0;
	});
}

// Corresponds to open_kind in src/cli/host.h.
const Temporary = 1;
const TextInput = 2;

export function openFile(ptr, kind, mode) {
	return syscall(() => {
		const path = paths.native(string(ptr));
		const fd = kind === Temporary ? fs.openSync(path, "wx+", mode) : fs.openSync(path, "r");
		open.set(fd, null);
		if (kind === Temporary) temporary.add(path);
		// Windows std::ifstream translates CRLF in --files and ignore lists.
		// Leave source bytes and byte offsets untouched.
		if (kind === TextInput && paths.windows) {
			open.set(fd, Buffer.from(fs.readFileSync(fd, "utf8").replaceAll("\r\n", "\n")));
		}
		return fd;
	});
}

export function closeFile(fd) {
	return syscall(() => {
		if (!open.delete(fd)) return -errno.EBADF;
		fs.closeSync(fd);
		return 0;
	});
}

export function readFile(fd, ptr, size, position) {
	if (fd !== 0 && !open.has(fd)) return -errno.EBADF;
	const data = new Uint8Array(memory.buffer, ptr, size);
	const text = open.get(fd);
	if (text) {
		const count = text.copy(data);
		open.set(fd, text.subarray(count));
		return count;
	}
	return syscall(() => fs.readSync(fd, data, 0, size, position < 0n ? null : Number(position)));
}

export function writeFile(fd, ptr, size) {
	if (fd !== 1 && fd !== 2 && !open.has(fd)) return -errno.EBADF;
	// Throw on write failure before the CLI can rename a partial file.
	return fs.writeSync(fd, new Uint8Array(memory.buffer, ptr, size));
}

export function removeFile(ptr) {
	return syscall(() => {
		const path = paths.native(string(ptr));
		if (!temporary.has(path)) return -errno.EPERM;
		fs.unlinkSync(path);
		temporary.delete(path);
		return 0;
	});
}

export function renameFile(from, to) {
	return syscall(() => {
		const path = paths.native(string(from));
		if (!temporary.has(path)) return -errno.EPERM;
		fs.renameSync(path, paths.native(string(to)));
		temporary.delete(path);
		return 0;
	});
}

export function random() {
	return randomBytes(4).readUInt32LE();
}

export function isWindows() {
	return paths.windows;
}

export function isTerminal(fd) {
	if (!tty.isatty(fd)) return 0;
	if (paths.windows) return 2;
	// Match LLVM's Unix/Process.inc. Node's hasColors() also consults
	// NO_COLOR and FORCE_COLOR, which clang-format does not use.
	const term = process.env.TERM ?? "";
	const color = /^(alacritty|ansi|cygwin|ghostty|kitty|linux)$|^(screen|xterm|vt100|rxvt)|color$/.test(term);
	return color ? 2 : 1;
}

// The command startup code only needs these three preview1 functions.
export function args_sizes_get(count, size) {
	const data = new DataView(memory.buffer);
	data.setUint32(count, args.length, true);
	data.setUint32(size, args.reduce((total, arg) => total + arg.length, 0), true);
	return 0;
}

export function args_get(argv, storage) {
	const data = Buffer.from(memory.buffer);
	for (const arg of args) {
		data.writeUInt32LE(storage, argv);
		data.set(arg, storage);
		argv += 4;
		storage += arg.length;
	}
	return 0;
}

export function proc_exit(status) {
	throw new Exit(status);
}

export function start(cli, argv, filesystem = hostPaths(process.cwd())) {
	memory = cli.memory;
	paths = filesystem;
	args = argv.map(arg => Buffer.from(arg + "\0"));
	try {
		cli._start();
		return 0;
	} catch (error) {
		if (error instanceof Exit) return error.status;
		// LLVM's one-shot broken pipe handler exits with EX_IOERR.
		if (error.code === "EPIPE") return 74;
		throw error;
	} finally {
		for (const fd of open.keys()) closeFile(fd);
		for (const path of temporary) fs.unlinkSync(path);
		temporary.clear();
	}
}
