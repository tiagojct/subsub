/**
 * Files that the web view and the terminal screens open: which file a link may point to, which notes exist, and the system's
 * default program. Moved out of web.ts so that the terminal does not import the web server.
 */

import { spawn, type ChildProcess } from "node:child_process";
import { type Dirent, existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { expand } from "./config.ts";
import { dirName, FLAT_PREFIX, layoutStyle, NOTE_DIRS, type NoteDir, obsidianRoot, SETTINGS_DIR } from "./layout.ts";
import { isSecret, ownedBySubsub, realish, within } from "./paths.ts";

/** Files that the Open button may hand to the system (never programs or scripts). */
export const OPENABLE = new Set([".md", ".markdown", ".txt", ".pdf", ".bib", ".csv", ".qmd"]);

/** A file inside the working folder or the Sub-Sub folder, judged by its real path, so a link cannot point outside. */
export function allowedFile(raw: string, cwd: string, vault?: string, envFile?: string): string | undefined {
	// expand() resolves against the process folder: use it for "~" only.
	const target = resolve(cwd, raw.startsWith("~") ? expand(raw) : raw);
	const real = realish(target);
	if (isSecret(real, false, envFile)) return undefined;
	const realCwd = realish(cwd);
	// As in paths.ts: the home folder itself, or a folder above it (/), is not a working folder.
	const inCwd = !within(realish(homedir()), realCwd) && within(real, realCwd);
	const inside = inCwd || Boolean(vault && within(real, realish(vault)));
	return inside && existsSync(target) && statSync(target).isFile() ? target : undefined;
}

/**
 * The note a [[wikilink]] names: the first <folder>/<name>.md in the Sub-Sub folder, as Obsidian would find it.
 * In a flat folder: <name>.md in the root, when it exists (a name with a path in it is not a link name).
 */
export function wikilinkTarget(name: string, root: string): string | undefined {
	const file = name.endsWith(".md") ? name : `${name}.md`;
	if (layoutStyle(root) === "flat") {
		const flat = join(root, file);
		return !/[\\/]/.test(name) && existsSync(flat) ? flat : undefined;
	}
	return ["", ...[...NOTE_DIRS, SETTINGS_DIR].map((d) => basename(dirName(root, d as NoteDir)))].map((d) => join(root, d, file)).find((f) => existsSync(f));
}

interface NoteEntry {
	path: string;
	rel: string;
	modified: number;
}

/**
 * The notes of a flat folder: the .md files in the root (no subfolders) whose name starts with subsub- (any case)
 * or whose front matter has a Sub-Sub kind (ownedBySubsub, a read of the first 8 KB). The names are checked first,
 * and the front matter only of files that are still needed to fill `max`, newest first. A link that points outside
 * the root, a link that leads nowhere and anything that is not a regular file (folders, pipes) are left out.
 */
function listFlatNotes(root: string, max: number): NoteEntry[] {
	let entries: Dirent[];
	try {
		entries = readdirSync(root, { withFileTypes: true });
	} catch {
		return [];
	}
	const realRoot = realish(root);
	const found: Array<NoteEntry & { named: boolean }> = [];
	for (const e of entries) {
		if (!e.name.endsWith(".md") || e.name.startsWith(".") || e.isDirectory()) continue;
		const path = join(root, e.name);
		try {
			if (e.isSymbolicLink() && !within(realish(path), realRoot)) continue;
			const st = statSync(path);
			if (st.isFile()) found.push({ path, rel: e.name, modified: st.mtimeMs, named: e.name.toLowerCase().startsWith(FLAT_PREFIX) });
		} catch {
			// A link that leads nowhere, or a file removed while the list is made: not a note to show.
		}
	}
	found.sort((a, b) => b.modified - a.modified);
	const out: NoteEntry[] = [];
	for (const f of found) {
		if (out.length >= max) break;
		if (f.named || ownedBySubsub(f.path)) out.push({ path: f.path, rel: f.rel, modified: f.modified });
	}
	return out;
}

/**
 * The notes in the Sub-Sub folders, newest first (dot folders such as Research/.plans left out). In a flat folder
 * the notes are the Sub-Sub files in the root (listFlatNotes); rel is the file name.
 */
export function listNotes(root: string, max = 300): NoteEntry[] {
	if (layoutStyle(root) === "flat") return listFlatNotes(root, max);
	const out: NoteEntry[] = [];
	for (const d of [...NOTE_DIRS, SETTINGS_DIR].map((x) => basename(dirName(root, x as NoteDir)))) {
		let names: string[] = [];
		try {
			names = readdirSync(join(root, d), { recursive: true }) as string[];
		} catch {
			continue;
		}
		for (const n of names) {
			if (!n.endsWith(".md") || n.split(/[\\/]/).some((x) => x.startsWith("."))) continue;
			const path = join(root, d, n);
			try {
				out.push({ path, rel: join(d, n), modified: statSync(path).mtimeMs });
			} catch {
				// A link to a note that is gone, or a file removed while the list is made: not a note to show.
			}
		}
	}
	return out.sort((a, b) => b.modified - a.modified).slice(0, max);
}

/** Open a URL or a file with the system's default program. */
export function openExternal(target: string): void {
	const opts = { detached: true, stdio: "ignore" as const, windowsHide: true };
	let child: ChildProcess;
	if (process.platform === "darwin") child = spawn("open", [target], opts);
	// rundll32 hands the target to the default program without cmd.exe parsing it.
	else if (process.platform === "win32") child = spawn("rundll32", ["url.dll,FileProtocolHandler", target], opts);
	else child = spawn("xdg-open", [target], opts);
	child.on("error", () => {});
	child.unref();
}

/** Open a note or document: in Obsidian when it is in an Obsidian vault, otherwise with the system's default program. */
export function openFile(target: string, vault?: string): void {
	if (vault && within(target, vault) && obsidianRoot(vault)) openExternal(`obsidian://open?path=${encodeURIComponent(target)}`);
	else openExternal(target);
}
