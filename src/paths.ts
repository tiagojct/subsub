/**
 * Path gate for pi's write and edit tools.
 *
 * Paths are normalised the way pi's file tools read them (leading "@", "~/",
 * file:// URLs), and symlinks are resolved through the nearest existing parent,
 * so a link inside the vault that points elsewhere is judged by its target.
 */

import { closeSync, existsSync, lstatSync, openSync, readdirSync, readSync, realpathSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { attachmentFolder, subsubKindOf } from "./flat.ts";
import { FLAT_PREFIX, flatGateOn, LEGACY_SETTINGS_DIR, NOTE_DIRS, SETTINGS_DIR, settingsPaths, SUBSUB_DIRS } from "./layout.ts";

export function normalizeToolPath(raw: string, cwd: string): string {
	let p = String(raw ?? "").trim();
	if (p.startsWith("@")) p = p.slice(1);
	if (p.startsWith("file://")) {
		try {
			p = fileURLToPath(p);
		} catch {
			/* keep as is */
		}
	}
	if (p === "~" || p.startsWith("~/")) p = join(homedir(), p.slice(1));
	return realish(resolve(cwd, p));
}

/** realpath of the nearest existing ancestor, plus the part that does not exist yet. */
export function realish(abs: string): string {
	let head = abs;
	const tail: string[] = [];
	while (!existsSync(head)) {
		const parent = dirname(head);
		if (parent === head) break;
		tail.unshift(basename(head));
		head = parent;
	}
	let real = head;
	try {
		real = realpathSync(head);
	} catch {
		/* keep */
	}
	return tail.length ? join(real, ...tail) : real;
}

/** macOS and Windows file systems ignore case: ~/.SSH is ~/.ssh. */
const FOLD_CASE = process.platform === "darwin" || process.platform === "win32";

export function within(child: string, parent: string | undefined): boolean {
	if (!parent) return false;
	// NFC: a name typed with combining accents is the same file as the precomposed one.
	const [c, p] = [child.normalize("NFC"), parent.normalize("NFC")];
	const rel = FOLD_CASE ? relative(p.toLowerCase(), c.toLowerCase()) : relative(p, c);
	return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

export interface PathPolicy {
	/** Folders where writes need no question. */
	allowed: string[];
	/** Files and folders that always need a question (rules, config, code). */
	protectedPaths: string[];
	/**
	 * A flat Sub-Sub folder (layout.ts): its root, which is also the user's vault with their own notes,
	 * and the attachment folder (the root when the vault has none). Both resolved like the targets.
	 */
	flat?: { root: string; attachments: string };
}

/**
 * `flat`: the flat-gate decision of the session (made once, when Sub-Sub starts). When it is given it wins over the
 * disk. Without it the disk decides with flatGateOn (layout.ts): a flat marker in the folder, and not the home
 * folder, whatever subfolders it has.
 */
export function buildPolicy(opts: { vault?: string; cwd: string; serverDir: string; starbuckDir?: string; packageDir: string; flat?: boolean }): PathPolicy {
	const home = realish(homedir());
	const cwd = realish(opts.cwd);
	const allowed: string[] = [];
	if (opts.vault) allowed.push(realish(opts.vault));
	// The working folder counts only if it is a specific folder, not the home folder or above it.
	if (cwd !== home && within(cwd, home) && !within(home, cwd)) allowed.push(cwd);
	const protectedPaths = [
		join(home, ".pi"),
		join(home, ".subsub"),
		join(home, ".config"),
		join(home, ".ssh"),
		join(home, ".zshrc"),
		join(home, ".bashrc"),
		realish(opts.serverDir),
		...(opts.starbuckDir ? [realish(opts.starbuckDir)] : []),
		realish(opts.packageDir),
	];
	if (opts.vault) {
		const v = realish(opts.vault);
		protectedPaths.push(
			join(v, ".claude"),
			join(v, ".opencode"),
			join(v, ".obsidian"),
			...settingsPaths(v),
		);
	}
	const isFlat = opts.vault ? (opts.flat ?? flatGateOn(opts.vault)) : false;
	const flat = opts.vault && isFlat ? { root: realish(opts.vault), attachments: realish(attachmentFolder(realish(opts.vault))) } : undefined;
	return { allowed, protectedPaths, ...(flat ? { flat } : {}) };
}

/**
 * ok, or why not. `refuse`: Sub-Sub does not write there, and asks nothing. `userNote`: the file is one of
 * the user's own notes in a flat folder; an edit needs the user's Yes after a preview, a write is refused.
 * Any other "not ok" asks the user as before.
 */
export type PathVerdict = { ok: true } | { ok: false; why: string; refuse?: true; userNote?: true };

/** The first hidden name of target below folder (.git, .obsidian, .hidden.md), else undefined. */
function hiddenPart(target: string, folder: string): string | undefined {
	return relative(folder, target).split(/[\\/]/).find((part) => part.startsWith(".") && part !== "." && part !== "..");
}

export function judgePath(target: string, policy: PathPolicy): PathVerdict {
	// Notes never live in hidden folders; .git/hooks, .obsidian/plugins or .vscode can run code.
	// Only the part inside the folder counts, so a vault under ~/.something still works.
	// In a flat folder Sub-Sub does not write into them at all, so this comes before the questions below.
	if (policy.flat && within(target, policy.flat.root)) {
		const hidden = hiddenPart(target, policy.flat.root);
		if (hidden) return { ok: false, refuse: true, why: `it is in a hidden folder or file (${hidden})` };
	}
	const hit = policy.protectedPaths.find((p) => within(target, p));
	if (hit) return { ok: false, why: `it changes a protected file or folder (${hit})` };
	const root = policy.allowed.find((a) => within(target, a));
	if (!root) return { ok: false, why: "it is outside the vault and the working folder" };
	const hidden = hiddenPart(target, root);
	if (hidden) return { ok: false, why: `it is in a hidden folder or file (${hidden})` };
	if (policy.flat && within(target, policy.flat.root)) return judgeFlat(target, policy.flat);
	return { ok: true };
}

/** The names of the Sub-Sub folders (layout.ts), lower case: one of them in a flat root makes the disk say "folders". */
const SUBSUB_FOLDER_NAMES = [...NOTE_DIRS, SETTINGS_DIR, LEGACY_SETTINGS_DIR].map((n) => n.toLowerCase());

function isSubsubFolderName(name: string): boolean {
	return SUBSUB_FOLDER_NAMES.includes(name.normalize("NFC").toLowerCase());
}

/**
 * The first name of target below the flat root when it is the name of a Sub-Sub folder (Inbox, Zotero, ...,
 * in any case), else undefined. A file or folder of that name would turn the flat folder into a folder layout.
 */
export function subsubFolderBelow(target: string, policy: PathPolicy): string | undefined {
	if (!policy.flat || !within(target, policy.flat.root)) return undefined;
	const first = namesBelow(target, policy.flat.root)[0];
	return first !== undefined && isSubsubFolderName(first) ? first : undefined;
}

/** The images that Sub-Sub may write into the attachment folder of a flat folder (figures cut from PDFs). */
const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"];

/**
 * The names of target below root, as written in target. Both are absolute and normalised (realish), and
 * target is within root, so root has as many names as the start of target (within ignores case where
 * the file system does).
 */
function namesBelow(target: string, root: string): string[] {
	const names = (p: string) => p.split(/[\\/]/).filter(Boolean);
	return names(target).slice(names(root).length);
}

/** The file system entry at path, without following a link; undefined when there is none, "unknown" when it cannot be read. */
function entry(path: string): Stats | undefined | "unknown" {
	try {
		return lstatSync(path);
	} catch (err) {
		const code = (err as NodeJS.ErrnoException).code;
		return code === "ENOENT" || code === "ENOTDIR" ? undefined : "unknown";
	}
}

/**
 * The exact name of the Sub-Sub folder (Inbox, literature, ... as the folder holds it) that `first` names in the
 * root, when that folder exists; else undefined. Where the file system ignores case, "research" finds Research/.
 * A folder whose own name is not a Sub-Sub name (RESEARCH/) is the user's.
 */
function subsubFolderIn(root: string, first: string): string | undefined {
	let names: string[];
	try {
		names = readdirSync(root);
	} catch {
		return undefined;
	}
	const same = (n: string) => (FOLD_CASE ? n.normalize("NFC").toLowerCase() === first.normalize("NFC").toLowerCase() : n === first);
	const found = names.find((n) => SUBSUB_DIRS.includes(n) && same(n));
	if (!found) return undefined;
	const e = entry(join(root, found));
	return e !== "unknown" && e?.isDirectory() ? found : undefined;
}

/**
 * Sub-Sub's rules for a file: a new file may be written, and so may its own files (a subsub- name, or a front
 * matter with a subsub kind); any other file is the user's. `shown` names the file in the reason.
 */
function judgeOwnership(target: string, shown: string, e: Stats | "unknown"): PathVerdict {
	if (basename(target).toLowerCase().startsWith(FLAT_PREFIX)) return { ok: true };
	// Only a regular file is read: opening a named pipe would wait for ever.
	if (e !== "unknown" && e.isFile() && ownedBySubsub(target)) return { ok: true };
	return { ok: false, userNote: true, why: `it is your own note (${shown}), not one Sub-Sub wrote` };
}

/**
 * The rules of a flat-gated folder (a flat marker in it; see flatGateOn), for a target in it. The root holds the
 * user's own notes, so the place alone does not protect them: Sub-Sub may create a file in the root and change
 * its own files; any other file in the root is the user's. A Sub-Sub folder that exists (Inbox/, Research/, ...:
 * then naming puts Sub-Sub's notes there) has the same rules as the root, at any depth. The attachment folder
 * takes new images; an image that is there is the user's. Every other subfolder is the user's (Templates/ and the rest). A new root entry with a Sub-Sub
 * folder name is refused: it would change the layout. A link that leads nowhere is refused: a write would follow
 * it and create the file wherever it points (a link that leads somewhere is already resolved).
 */
function judgeFlat(target: string, flat: { root: string; attachments: string }): PathVerdict {
	const names = namesBelow(target, flat.root);
	if (!names.length) return { ok: false, refuse: true, why: "it is the vault folder itself, not a file in it" };
	for (let i = 1; i <= names.length; i++) {
		const e = entry(join(flat.root, ...names.slice(0, i)));
		if (e !== "unknown" && e?.isSymbolicLink()) return { ok: false, refuse: true, why: `it goes through a link that leads nowhere (${names[i - 1]})` };
	}
	const subfolder: PathVerdict = { ok: false, refuse: true, why: `it is in a subfolder of the vault (${names[0]}); in the flat layout Sub-Sub writes only in the root` };
	const e = entry(target);
	if (names.length > 1) {
		if (subsubFolderIn(flat.root, names[0])) {
			if (e === undefined) return { ok: true };
			if (e !== "unknown" && e.isDirectory()) return { ok: false, refuse: true, why: `it is a folder (${names.join("/")}), not a file` };
			return judgeOwnership(target, names.join("/"), e);
		}
		const { root, attachments } = flat;
		// The attachment folder counts only when it is a folder inside the root (not the root, not a link out of it or above it).
		const hasAttachmentFolder = within(attachments, root) && !within(root, attachments);
		const inAttachments = hasAttachmentFolder && within(target, attachments) && !within(attachments, target);
		if (!inAttachments || !IMAGE_EXTENSIONS.includes(extname(target).toLowerCase())) return subfolder;
		// A new image only: an image that is there is the user's, like a note of theirs.
		if (e === undefined) return { ok: true };
		if (e !== "unknown" && e.isDirectory()) return { ok: false, refuse: true, why: `it is a folder (${names.join("/")}), not a file` };
		return { ok: false, userNote: true, why: `it is your own file (${names.join("/")}), not one Sub-Sub wrote` };
	}
	if (e === undefined) {
		if (isSubsubFolderName(names[0])) return { ok: false, refuse: true, why: `it would turn the flat folder into a folder layout (${names[0]})` };
		return { ok: true };
	}
	if (e !== "unknown" && e.isDirectory()) return subfolder;
	return judgeOwnership(target, names[0], e);
}

/**
 * True when the file's front matter has the subsub property with a kind of note (subsubKindOf in flat.ts).
 * Only the first 8 KB are read; a front matter longer than that, or a file that cannot be read, is not Sub-Sub's.
 */
export function ownedBySubsub(path: string): boolean {
	let fd: number | undefined;
	try {
		fd = openSync(path, "r");
		const buf = Buffer.alloc(8192);
		const n = readSync(fd, buf, 0, buf.length, 0);
		// A full buffer is the start of a longer file: subsubKindOf then drops its last, perhaps cut, line.
		return subsubKindOf(buf.subarray(0, n).toString("utf8"), n === buf.length) !== undefined;
	} catch {
		return false;
	} finally {
		if (fd !== undefined) closeSync(fd);
	}
}

/** Files with keys and passwords: the model may not read them, even when you ask. */
export function secretPaths(): string[] {
	const home = realish(homedir());
	const customAgents = [process.env.SUBSUB_AGENT_DIR, process.env.PI_CODING_AGENT_DIR]
		.filter((d): d is string => !!d)
		.map((d) => realish(d.replace(/^~(?=$|[\\/])/, home)));
	const agents = [join(home, ".subsub", "agent"), ...customAgents, join(home, ".pi", "agent")];
	return [
		...agents.flatMap((d) => [join(d, "auth.json"), join(d, "models.json")]),
		join(home, ".subsub", "web.json"),
		...(process.env.SUBSUB_AGENT_DIR ? [join(dirname(realish(process.env.SUBSUB_AGENT_DIR.replace(/^~(?=$|[\\/])/, home))), "web.json")] : []),
		join(home, ".config", "zotero-local-mcp", "env"),
		join(home, ".ssh"),
		join(home, ".aws"),
		join(home, ".netrc"),
	];
}

/** True if reading `target` would read a secret; for grep, also a folder that holds one. */
export function isSecret(target: string, recursive = false, envFile?: string): boolean {
	return [...secretPaths(), ...(envFile ? [realish(envFile)] : [])].some((p) => within(target, p) || (recursive && within(p, target)));
}
