/**
 * The Sub-Sub folder: everything Sub-Sub writes lives in one folder, by default
 * "Sub-Sub" (~/Documents/Sub-Sub, or <vault>/Sub-Sub inside an Obsidian vault):
 *
 *   Sub-Sub/
 *     Inbox/        tag review notes, the import queue, alerts, drafts
 *     Literature/   one note per item
 *     Syntheses/    notes on several items
 *     Research/     literature reviews, comparisons, digests (.plans/ for plans and logs)
 *     Zotero/       Zotero tags.md, Zotero agent.md, Literature alerts.md
 *
 * Before 0.9, the settings files were in Systems/ and the folder could be a whole
 * vault. Those files are still found there until they are moved (subsub init).
 *
 * The folder has one of three styles, read from the disk (layoutStyle):
 *
 *   title  TitleCase folders and names (Inbox/, "Zotero import queue.md").
 *   lower  lowercase folders and slugs (inbox/, zotero-import-queue.md).
 *   flat   no Sub-Sub subfolders. Everything is in the root of the folder. Working files and
 *          settings files start with subsub- (subsub-import-queue.md, subsub-tags.md,
 *          subsub-agent.md, subsub-alerts.md). Notes have plain lowercase names: the citekey, or
 *          YYYY-MM-DD-slug. Names have hyphens and no underscores.
 *
 * A folder is flat when it holds subsub-agent.md or subsub-tags.md (exact name) and no Sub-Sub
 * subfolder, and it is not the home folder. Subfolders win over the marker files. The Zotero
 * server (zotero_local_mcp/layout.py) follows the same rules: test/fixtures/layout-names.json is
 * an exact copy of its tests/fixtures/layout-names.json, and both programs must give those names.
 */

import { existsSync, mkdirSync, readdirSync, realpathSync, renameSync, rmdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";

export const FOLDER_NAME = "Sub-Sub";
export const SETTINGS_DIR = "Zotero";
export const LEGACY_SETTINGS_DIR = "Systems";
export const NOTE_DIRS = ["Inbox", "Literature", "Syntheses", "Research"];

/** The files in Zotero/ that Sub-Sub and the Zotero server read. */
export const SETTINGS_FILES = { tags: "Zotero tags.md", rules: "Zotero agent.md", alerts: "Literature alerts.md" } as const;
type SettingsFile = keyof typeof SETTINGS_FILES;

export const SETTINGS_FILES_LOWER = { tags: "zotero-tags.md", rules: "zotero-agent.md", alerts: "literature-alerts.md" } as const;

/** The settings files in the root of a flat folder. subsub-agent.md and subsub-tags.md mark the folder as flat. */
export const SETTINGS_FILES_FLAT = { tags: "subsub-tags.md", rules: "subsub-agent.md", alerts: "subsub-alerts.md" } as const;

/** The start of every working file and settings file name in a flat folder. */
export const FLAT_PREFIX = "subsub-";

export type LayoutStyle = "title" | "lower" | "flat";
export type NoteDir = "Inbox" | "Literature" | "Syntheses" | "Research" | "Zotero";

const LOWER_DIRS = ["inbox", "literature", "syntheses", "research", "zotero"];
const TITLE_DIRS = ["Inbox", "Literature", "Syntheses", "Research", "Zotero"];
const FLAT_MARKERS: string[] = [SETTINGS_FILES_FLAT.rules, SETTINGS_FILES_FLAT.tags];
/** In a flat folder the notes of these folders are working files (subsub- names); the rest are notes. */
const WORK_DIRS: NoteDir[] = ["Inbox", "Zotero"];

/** The exact names in a folder (readdirSync): macOS finds Inbox/ for inbox/ with existsSync. No folder: none. */
function readNames(folder: string): string[] {
	try {
		return readdirSync(folder);
	} catch {
		return [];
	}
}

/**
 * True when the folder is the home folder (a symlink to it counts). When a path cannot be resolved,
 * the absolute paths are compared; when the home folder is not known, nothing is home.
 */
function isHome(folder: string): boolean {
	let home: string;
	try {
		home = homedir();
	} catch {
		return false;
	}
	if (!home) return false;
	try {
		return realpathSync(folder) === realpathSync(home);
	} catch {
		return resolve(folder) === resolve(home);
	}
}

function styleOf(folder: string, names: string[]): LayoutStyle {
	if (LOWER_DIRS.some((n) => names.includes(n))) return "lower";
	if (TITLE_DIRS.some((n) => names.includes(n))) return "title";
	if (FLAT_MARKERS.some((n) => names.includes(n)) && !isHome(folder)) return "flat";
	// No known subfolder (the folder can be new or empty): its own name decides.
	return basename(folder) === FOLDER_NAME.toLowerCase() ? "lower" : "title";
}

/**
 * The style of a Sub-Sub folder: "lower" when it holds a subfolder with an exact lowercase name
 * (inbox, literature, syntheses, research, zotero), "title" when it holds one with a TitleCase name
 * (subfolders win). With no known subfolder: "flat" when it holds subsub-agent.md or subsub-tags.md
 * and is not the home folder; else "lower" for a folder named sub-sub, and "title" for any other.
 * The comparison is on the names that readdirSync returns, because macOS finds Inbox/ for inbox/
 * with existsSync.
 */
export function layoutStyle(folder: string): LayoutStyle {
	return styleOf(folder, readNames(folder));
}

/**
 * True when the folder holds subsub-agent.md or subsub-tags.md (exact name). It ignores subfolders and
 * the home folder: it serves the warning for a folder that has both the marker and subfolders.
 */
export function hasFlatMarker(folder: string): boolean {
	const names = readNames(folder);
	return FLAT_MARKERS.some((n) => names.includes(n));
}

/** The exact names of the Sub-Sub note folders in both styles (Inbox, inbox, ..., Zotero, zotero). */
export const SUBSUB_DIRS: readonly string[] = [...TITLE_DIRS, ...LOWER_DIRS];

/**
 * True when the write gate treats the folder as flat: it holds a flat marker (subsub-agent.md or subsub-tags.md,
 * exact names) and is not the home folder, whatever subfolders it has. Naming is another matter (layoutStyle:
 * folders win). A folder that was flat keeps the flat gate when a folder with a Sub-Sub name appears in it.
 */
export function flatGateOn(folder: string): boolean {
	return hasFlatMarker(folder) && !isHome(folder);
}

function dirIn(folder: string, dir: NoteDir, names: string[], style: LayoutStyle): string {
	if (style === "flat") return folder;
	if (names.includes(dir)) return join(folder, dir);
	if (names.includes(dir.toLowerCase())) return join(folder, dir.toLowerCase());
	return join(folder, style === "lower" ? dir.toLowerCase() : dir);
}

/**
 * The full path of a Sub-Sub subfolder: the folder that exists with the exact name (X or lowercase X),
 * so a mixed folder works; when neither exists, the name of the style. A flat folder has no
 * subfolders: every name is the folder itself.
 */
export function dirName(folder: string, dir: NoteDir): string {
	const names = readNames(folder);
	return dirIn(folder, dir, names, styleOf(folder, names));
}

const GREEK: Record<string, string> = { "α": "alpha", "β": "beta", "γ": "gamma", "δ": "delta", "κ": "kappa", "μ": "mu" };

/** A name slug. flat turns every _ into - after the NFKD step (it makes _ from U+FF3F and U+FE4D), so a flat name has no underscore. */
function slug(text: string, max: number, flat = false): string {
	let s = text.replace(/[αβγδκμ]/g, (c) => GREEK[c]).replace(/[º\u00AA'\u2019\u2018`]/g, "");
	s = s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
	if (flat) s = s.replace(/_/g, "-");
	const lead = s.startsWith("_") ? "_" : "";
	s = s.replace(/[^a-z0-9_]+/g, "-").replace(/^[-_]+|[-_]+$/g, "").replace(/-{2,}/g, "-");
	if (s.length > max) {
		const cut = s.lastIndexOf("-", max);
		s = (cut > 0 ? s.slice(0, cut) : s.slice(0, max)).replace(/[-_]+$/g, "");
	}
	return lead + s;
}

// The next three patterns mirror DATED, FLAT_PREFIX and WORK_PREFIX of the server (layout.py). The u flag makes
// \d and the case folding the same as in Python's re; (?=\n?$) is Python's $ (the end, or before a final newline).
/** A leading date YYYY-MM-DD, then nothing or a separator and the rest (the whole title). */
const DATED_FLAT = /^(\p{Nd}{4}-\p{Nd}{2}-\p{Nd}{2})(?:[\s_-]+(.+))?$/su;
/** A title that is already a flat name (subsub-tag-review-05) keeps one prefix; "subsub" alone is the prefix only. */
const FLAT_PREFIX_AT_START = /^subsub(?:-+|(?=\n?$))/iu;
/** One leading word that the subsub- prefix replaces. */
const WORK_WORD_AT_START = /^(?:zotero|literature|sub-sub)\s+/iu;

/** The name of a note in a flat folder: a slug with hyphens only; a leading date becomes YYYY-MM-DD-slug. */
function flatNoteName(title: string): string {
	const m = DATED_FLAT.exec(title);
	if (m) {
		const rest = m[2] ? slug(m[2], 69, true) : "";
		return rest ? `${m[1]}-${rest}` : m[1];
	}
	return slug(title, 80, true);
}

/**
 * The name of a working file in a flat folder: subsub-<date->?<slug>. One leading word Zotero, Literature
 * or Sub-Sub is dropped (after a leading date), because the subsub- prefix replaces it. A title that
 * already starts with subsub- (any case) keeps one prefix; "subsub" or "subsub-" alone gives "subsub".
 */
function flatWorkName(title: string): string {
	let date = "";
	let rest = title;
	const m = DATED_FLAT.exec(title);
	if (m) {
		date = m[1];
		rest = m[2] ?? "";
	}
	rest = rest.replace(FLAT_PREFIX_AT_START, "").replace(WORK_WORD_AT_START, "");
	return ["subsub", date, slug(rest, date ? 69 : 80, true)].filter(Boolean).join("-");
}

/**
 * The name (without extension) of a note that Sub-Sub writes. In the "title" style the title stays as it is.
 * In the "lower" style it is a slug; a leading date YYYY-MM-DD becomes YYYY-MM-DD_slug. In the "flat"
 * style it is a slug with hyphens only; a leading date becomes YYYY-MM-DD-slug.
 */
export function noteName(folder: string, title: string): string {
	const style = layoutStyle(folder);
	if (style === "title") return title;
	if (style === "flat") return flatNoteName(title);
	const m = /^(\d{4}-\d{2}-\d{2})(?:[\s_-]+(.+))?$/.exec(title);
	if (m) {
		const rest = m[2] ? slug(m[2].replace(/^[\s_-]+/, ""), 69) : "";
		return rest ? `${m[1]}_${rest}` : m[1];
	}
	return slug(title, 80);
}

/**
 * The name (without extension) of a working file (tag review, import queue, alerts, requests). In a flat
 * folder: subsub-<date->?<slug>, with one leading word Zotero, Literature or Sub-Sub dropped. In the
 * other styles: as noteName.
 */
export function workName(folder: string, title: string): string {
	return layoutStyle(folder) === "flat" ? flatWorkName(title) : noteName(folder, title);
}

/**
 * The path of a note that Sub-Sub writes. dir is Inbox, Literature, Syntheses, Research or Zotero. In a flat
 * folder: in the root; Inbox and Zotero hold working files (subsub- names), the others hold notes. In the
 * other styles: in the folder of the style, named by noteName.
 */
export function notePath(folder: string, dir: NoteDir, title: string, ext = ".md"): string {
	if (layoutStyle(folder) === "flat") return join(folder, `${(WORK_DIRS.includes(dir) ? flatWorkName : flatNoteName)(title)}${ext}`);
	return join(dirName(folder, dir), `${noteName(folder, title)}${ext}`);
}

/** The settings file names of a style. */
function settingsNames(style: LayoutStyle) {
	return style === "flat" ? SETTINGS_FILES_FLAT : style === "lower" ? SETTINGS_FILES_LOWER : SETTINGS_FILES;
}

/**
 * The path where a settings file is written: the settings folder of the style, with the name of the style;
 * in a flat folder, subsub-<name> in the root. A style that is given decides the names (the folder may not
 * exist yet).
 */
export function settingsTarget(folder: string, which: SettingsFile, style: LayoutStyle = layoutStyle(folder)): string {
	if (style === "flat") return join(folder, SETTINGS_FILES_FLAT[which]);
	return join(dirIn(folder, "Zotero", readNames(folder), style), settingsNames(style)[which]);
}

/** True when the folder is the root of an Obsidian vault. */
export function isObsidianVault(dir: string): boolean {
	return existsSync(join(dir, ".obsidian"));
}

/** The Obsidian vault that holds a folder: the folder itself or the nearest parent with .obsidian/. */
export function obsidianRoot(dir: string): string | undefined {
	for (let d = dir; ; d = dirname(d)) {
		if (isObsidianVault(d)) return d;
		if (dirname(d) === d) return undefined;
	}
}

/**
 * The folder that a user's answer means: a vault root becomes <vault>/Sub-Sub. In the flat layout the
 * answer is the folder (a vault root stays the vault root).
 */
export function subsubFolder(answer: string, layout: "folders" | "flat" = "folders"): string {
	if (layout === "flat") return answer;
	if (!isObsidianVault(answer) || basename(answer).toLowerCase() === FOLDER_NAME.toLowerCase()) return answer;
	return join(answer, lowerVaultFolder(answer) ? FOLDER_NAME.toLowerCase() : FOLDER_NAME);
}

/** True when the vault holds a folder named exactly sub-sub. */
function lowerVaultFolder(vault: string): boolean {
	try {
		return readdirSync(vault).includes(FOLDER_NAME.toLowerCase());
	} catch {
		return false;
	}
}

/** The path of a settings file: Zotero/<file>, or Systems/<file> while only the old one exists. */
export function settingsFile(folder: string, which: SettingsFile): string {
	const current = settingsTarget(folder, which);
	const legacy = join(folder, LEGACY_SETTINGS_DIR, SETTINGS_FILES[which]);
	return !existsSync(current) && existsSync(legacy) ? legacy : current;
}

/** Every place a settings file may be, for the write gate. */
export function settingsPaths(folder: string): string[] {
	// Every folder name with every file name: a mixed folder (Zotero/ next to inbox/) writes Zotero/zotero-agent.md,
	// and on a file system that tells case apart that is another path.
	const dirs = [SETTINGS_DIR, SETTINGS_DIR.toLowerCase(), LEGACY_SETTINGS_DIR];
	const names = [...Object.values(SETTINGS_FILES), ...Object.values(SETTINGS_FILES_LOWER)];
	// A flat folder keeps the settings files in the root.
	return [...dirs.flatMap((d) => names.map((n) => join(folder, d, n))), ...Object.values(SETTINGS_FILES_FLAT).map((n) => join(folder, n))];
}

export interface Move {
	from: string;
	to: string;
}

/** Inbox notes that Sub-Sub and the Zotero server write. */
const SUBSUB_INBOX = /^(Zotero |Literature alerts|Copy request )/;

/**
 * What to move from the old layout (`from`: the old notes folder) to the new one
 * (`to`: the Sub-Sub folder). Only files that Sub-Sub made, and never over an
 * existing file:
 * - the settings files, from Systems/ to Zotero/;
 * - when the Sub-Sub folder is new (the old folder was a whole vault): Sub-Sub's
 *   notes in Inbox/. Literature/, Syntheses/ and Research/ of a vault may hold the
 *   user's own notes, so they stay; the user moves them.
 */
export function planMoves(from: string, to: string, toStyle: LayoutStyle = layoutStyle(to)): Move[] {
	const moves: Move[] = [];
	const add = (src: string, dest: string) => {
		if (existsSync(src) && !existsSync(dest) && !moves.some((m) => m.to === dest)) moves.push({ from: src, to: dest });
	};
	// A flat old folder is never converted: nothing leaves it for another style, and its root is not an Inbox/
	// to sweep (its working files are already in place). Its settings files may move into another flat folder.
	const fromFlat = from !== to && layoutStyle(from) === "flat";
	if (fromFlat && toStyle !== "flat") return moves;
	for (const key of Object.keys(SETTINGS_FILES) as SettingsFile[]) {
		const target = settingsTarget(to, key, toStyle);
		add(join(from, LEGACY_SETTINGS_DIR, SETTINGS_FILES[key]), target);
		if (from !== to) add(settingsTarget(from, key), target);
	}
	if (from !== to && !fromFlat) {
		const inbox = dirName(from, "Inbox");
		if (existsSync(inbox)) {
			const toInbox = dirIn(to, "Inbox", readNames(to), toStyle);
			for (const f of readdirSync(inbox).sort()) {
				if (!SUBSUB_INBOX.test(f) || !statSync(join(inbox, f)).isFile()) continue;
				// A flat folder gets flat working names: Zotero tag review 3.md becomes subsub-tag-review-3.md.
				const ext = extname(f) || ".md";
				add(join(inbox, f), toStyle === "flat" ? join(to, `${flatWorkName(basename(f, extname(f)))}${ext}`) : join(toInbox, f));
			}
		}
	}
	return moves;
}

/** Folders of the old layout that may hold Sub-Sub's notes but are left for the user. */
export function leftBehind(from: string, to: string): string[] {
	// In a flat folder dirName gives the root for every name: nothing is left behind, the notes are in place.
	if (from === to || layoutStyle(from) === "flat") return [];
	return (["Literature", "Syntheses", "Research"] as const).map((d) => dirName(from, d)).filter((d) => existsSync(d) && readdirSync(d).length > 0);
}

/** Do the moves. An old Systems/ folder that is now empty is removed. */
export function applyMoves(moves: Move[]): void {
	for (const m of moves) {
		mkdirSync(dirname(m.to), { recursive: true });
		renameSync(m.from, m.to);
	}
	for (const dir of new Set(moves.map((m) => dirname(m.from)))) {
		if (basename(dir) === LEGACY_SETTINGS_DIR && existsSync(dir) && readdirSync(dir).length === 0) rmdirSync(dir);
	}
}
