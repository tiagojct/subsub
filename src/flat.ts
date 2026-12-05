/**
 * The flat layout: note kinds, the front matter of a note, and the attachment folder.
 *
 * In a flat folder every note that Sub-Sub writes says what it is in its front matter:
 * `type` (the user's own word, from the noteTypes setting), `subsub` (the kind of note) and
 * `date` (YYYY-MM-DD). A note about one item (kind literature-note or reading-note) also has
 * `citekey`, `year` and `url`. Working files (subsub-*.md) are always `type: note`. A note that Sub-Sub's
 * code writes (/ai-statement, /feedback) gets these properties from codeNote.
 *
 * This file must not import paths.ts: the write gate (paths.ts) imports this file.
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { layoutStyle, type NoteDir, notePath } from "./layout.ts";
import { field, frontMatter } from "./notes.ts";

/** The kinds of note that the researcher writes. The user maps each to a type (noteTypes in config.json). */
export const NOTE_KINDS = [
	"literature-note",
	"reading-note",
	"synthesis",
	"review",
	"reading-list",
	"comparison",
	"digest",
	"extraction-sheet",
	"ai-statement",
	"gaps",
] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

/** The kinds of working file and settings file (subsub-*.md). They always get `type: note`. */
export const WORK_KINDS = [
	"settings",
	"tag-review",
	"import-queue",
	"alerts",
	"copy-request",
	"feedback",
	"topic-proposal",
	"tag-mapping",
	"plan",
	"screening",
	"model-test",
] as const;

/** A note about one item is a source. Every other kind is a note. */
export const DEFAULT_NOTE_TYPES: Record<NoteKind, string> = {
	"literature-note": "source",
	"reading-note": "source",
	synthesis: "note",
	review: "note",
	"reading-list": "note",
	comparison: "note",
	digest: "note",
	"extraction-sheet": "note",
	"ai-statement": "note",
	gaps: "note",
};

/** The kinds whose notes carry citekey, year and url. */
const SOURCE_KINDS: string[] = ["literature-note", "reading-note"];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const AGAIN = " Add it and write the note again.";

export function isNoteKind(kind: string): kind is NoteKind {
	return (NOTE_KINDS as readonly string[]).includes(kind);
}

export function isWorkKind(kind: string): boolean {
	return (WORK_KINDS as readonly string[]).includes(kind);
}

/**
 * The `type` of a kind. A working file is always a note. A note kind takes the user's mapping, and
 * the default when the mapping has no entry for it. A text that is not a kind gives "note".
 */
export function typeFor(kind: string, noteTypes: Record<string, string>): string {
	if (!isNoteKind(kind)) return "note";
	return (Object.hasOwn(noteTypes, kind) && noteTypes[kind]) || DEFAULT_NOTE_TYPES[kind];
}

/** The properties that a note of this kind has in a flat folder, one per line. */
export function flatProps(kind: string, date: string, noteTypes: Record<string, string>): string {
	return `type: ${typeFor(kind, noteTypes)}\nsubsub: ${kind}\ndate: ${date}\n`;
}

/**
 * The names of the folders layout and their flat names, as the flat paragraph of the prompt gives them
 * (src/prompt.ts flatParagraph). Longer names come first, so a short one never cuts into a longer one.
 */
const FLAT_NAMES: ReadonlyArray<readonly [string, string]> = [
	["Inbox/Zotero import queue.md", "subsub-import-queue.md"],
	["Inbox/Zotero tag review NN.md", "subsub-tag-review-NN.md"],
	["Inbox/Literature alerts YYYY-MM-DD.md", "subsub-alerts-YYYY-MM-DD.md"],
	["Inbox/Zotero topic proposal.md", "subsub-topic-proposal.md"],
	["Inbox/Zotero tag mapping.md", "subsub-tag-mapping.md"],
	["Zotero/Zotero tags.md", "subsub-tags.md"],
	["Zotero/Zotero agent.md", "subsub-agent.md"],
	["Zotero/Literature alerts.md", "subsub-alerts.md"],
	["[[Zotero tags]]", "[[subsub-tags]]"],
	["[[Zotero agent]]", "[[subsub-agent]]"],
	["[[Literature alerts]]", "[[subsub-alerts]]"],
	["- Folder: Literature/.", "- Folder: the root of this folder."],
	["- Folder: Syntheses/, unless the user names another.", "- Folder: the root of this folder (the flat layout has no subfolders)."],
];

/** A settings template of the folders layout with the file names, links and folders of a flat folder. */
export function flatSettingsText(text: string): string {
	return FLAT_NAMES.reduce((out, [from, to]) => out.split(from).join(to), text);
}

/** The local day as YYYY-MM-DD (not the UTC day: a note written at 00:30 is dated that day). */
export function localDate(now = new Date()): string {
	return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/**
 * The date of a note that Sub-Sub's code writes (/ai-statement, /feedback, /read). In a flat folder it is the
 * local day, because the date goes into the `date` property and the name. In the folder layouts it stays the
 * UTC day, as it was before the flat layout.
 */
export function noteDate(folder: string, now = new Date()): string {
	return layoutStyle(folder) === "flat" ? localDate(now) : now.toISOString().slice(0, 10);
}

/**
 * The path and the text of a note that Sub-Sub's code writes. The path is notePath(folder, dir, title) and, when
 * a file of that name exists, the same title with -2, -3, ... (never over an existing file). In a flat folder
 * the text gets the properties of its kind (type, subsub, date); in the folder layouts it stays as it is.
 */
export function codeNote(folder: string, dir: NoteDir, title: string, kind: string, date: string, noteTypes: Record<string, string>, text: string): { file: string; text: string } {
	let file = notePath(folder, dir, title);
	for (let n = 2; existsSync(file); n++) file = notePath(folder, dir, `${title}-${n}`);
	return { file, text: layoutStyle(folder) === "flat" ? withFlatProps(text, flatProps(kind, date, noteTypes)) : text };
}

/**
 * True when text can be the type of a kind of note: one line, written as it is after "type:" in a
 * front matter line. No quote at its ends, no ": " or " #" (YAML reads them as syntax), no [ or {
 * at the start (YAML reads a list or a map), no leading or trailing blanks.
 */
export function isTypeValue(text: string): boolean {
	return text === text.trim() && /^[^\r\n]+$/.test(text) && !/^["'“”‘’[{]|["'“”‘’]$/.test(text) && !/(?:^|\s)#|:(?:\s|$)/.test(text);
}

/** An empty front matter block: the opening --- line and the closing --- line, nothing between. */
const EMPTY_FRONT = /^---\r?\n---(?:\r?\n|$)/;

/**
 * The front matter of a text: where its lines start (after the opening --- line) and its lines.
 * An empty block (---, ---) is a front matter with no lines. Undefined when the text has none.
 * The empty block is tested first: a text that starts ---, --- and has a rule (---) further down
 * has an empty front matter, not one that runs to the rule.
 */
function frontOf(text: string): { at: number; front: string; empty: boolean } | undefined {
	if (EMPTY_FRONT.test(text)) return { at: text.indexOf("\n") + 1, front: "", empty: true };
	const front = frontMatter(text);
	return front !== undefined ? { at: text.indexOf("\n") + 1, front, empty: false } : undefined;
}

/**
 * The kind of note in the subsub property of the text's front matter: one of NOTE_KINDS or WORK_KINDS, or
 * undefined (no front matter, no subsub, or a value that is not a kind). This is the one rule for "Sub-Sub
 * wrote this": the write gate reads it from a file (ownedBySubsub) and from the text an edit would leave.
 * `cut`: the text is only the start of the file. Then its last line, which may be cut short, is dropped, so a
 * closing --- must have a line break after it: a "-----" line cut after three dashes does not close the block.
 */
export function subsubKindOf(text: string, cut = false): string | undefined {
	let t = text.replace(/^\uFEFF/, "");
	if (cut) t = t.slice(0, t.lastIndexOf("\n") + 1);
	const found = frontOf(t);
	const kind = found ? field(found.front, "subsub") : undefined;
	return kind && (isNoteKind(kind) || isWorkKind(kind)) ? kind : undefined;
}

/**
 * The text with the properties of props in its front matter, or with a front matter block at the
 * start when it has none. A property that the front matter already has (its line, and the lines of
 * its value) is replaced where it stands, so the key is never there twice; the others are added at
 * the end. A second call changes nothing. The line breaks of the text (LF or CRLF) stay.
 */
export function withFlatProps(text: string, props: string): string {
	const lines = props.replace(/\r?\n$/, "").split(/\r?\n/);
	const found = frontOf(text);
	if (!found) {
		const nl = text.includes("\r\n") ? "\r\n" : "\n";
		return `---${nl}${lines.join(nl)}${nl}---${nl}${text}`;
	}
	const nl = text.startsWith("---\r\n") ? "\r\n" : "\n";
	const wanted = new Map(lines.map((line) => [/^([^\s:]+):/.exec(line)?.[1] ?? line, line]));
	const old = found.front ? found.front.split(/\r?\n/) : [];
	const out: string[] = [];
	const done = new Set<string>();
	for (let i = 0; i < old.length; i++) {
		const key = /^([^\s:]+):/.exec(old[i])?.[1];
		if (key === undefined || !wanted.has(key)) {
			out.push(old[i]);
			continue;
		}
		// The lines of a value that goes on (indented, or a list) leave with it.
		while (i + 1 < old.length && /^(?:[ \t]|- )/.test(old[i + 1])) i++;
		if (!done.has(key)) out.push(wanted.get(key)!);
		done.add(key);
	}
	for (const [key, line] of wanted) if (!done.has(key)) out.push(line);
	const rest = text.slice(found.at + found.front.length);
	return `${text.slice(0, found.at)}${out.join(nl)}${found.empty ? nl : ""}${rest}`;
}

/** Each kind of note with its type from noteTypes, the working kinds, and a block to copy. */
function kindsHelp(noteTypes: Record<string, string>): string {
	const pairs = NOTE_KINDS.map((kind) => `${kind}: ${typeFor(kind, noteTypes)}`).join(", ");
	return [
		`Kinds of note and their types: ${pairs}. A working file whose name starts with subsub- uses one of: ${WORK_KINDS.join(", ")} (type: note).`,
		"A literature-note or reading-note also has citekey, year and url. Example of a synthesis:",
		"---",
		`type: ${typeFor("synthesis", noteTypes)}`,
		"subsub: synthesis",
		"date: YYYY-MM-DD",
		"---",
	].join("\n");
}

/** The ending of a reason about a value that is there and wrong. */
const setTo = (value: string) => ` Set it to ${value} and write the note again.`;

/**
 * Why a new note in the root of a flat folder cannot be written as it is, or undefined when it can.
 * The first rule that fails gives the reason: a front matter, a subsub kind, the type of that kind,
 * a date, and for a note about one item its citekey, year and url. A missing property ends with
 * "Add it and write the note again."; a wrong value ends with "Set it to ... and write the note again."
 */
export function checkFlatNote(text: string, noteTypes: Record<string, string>): string | undefined {
	const found = frontOf(text);
	if (!found) {
		if (/^---\r?\n/.test(text)) return `The front matter of this note has no closing ---: the line after the last property must be ---.${AGAIN}`;
		return `This note has no front matter. A note in a flat Sub-Sub folder starts with front matter that has "type" (from noteTypes), "subsub" (the kind of note) and "date" (YYYY-MM-DD).\n${kindsHelp(noteTypes)}\n${AGAIN.trim()}`;
	}
	const front = found.front;
	const kind = field(front, "subsub");
	if (!kind) return `The front matter needs "subsub", the kind of note.\n${kindsHelp(noteTypes)}\n${AGAIN.trim()}`;
	if (!isNoteKind(kind) && !isWorkKind(kind)) {
		return `"subsub: ${kind}" is not a note kind.\n${kindsHelp(noteTypes)}\n${setTo("one of these kinds").trim()}`;
	}
	const expected = typeFor(kind, noteTypes);
	const type = field(front, "type");
	if (!type) return `The front matter needs "type: ${expected}" for a note with "subsub: ${kind}".${AGAIN}`;
	if (type !== expected) return `The front matter has "type: ${type}", but a note with "subsub: ${kind}" needs "type: ${expected}".${setTo(`"type: ${expected}"`)}`;
	const date = field(front, "date");
	if (!date) return `The front matter needs "date: YYYY-MM-DD", the day the note is written.${AGAIN}`;
	if (!DATE.test(date)) return `The front matter has "date: ${date}", but the date is written YYYY-MM-DD.${setTo("the day the note is written, as YYYY-MM-DD,")}`;
	if (SOURCE_KINDS.includes(kind)) {
		const missing = ["citekey", "year", "url"].filter((name) => !field(front, name));
		if (missing.length) {
			return `A ${kind} needs citekey, year and url in its front matter (url is the DOI link, or the Zotero link when there is no DOI). Missing: ${missing.join(", ")}.${AGAIN}`;
		}
	}
	return undefined;
}

/**
 * The folder for new attachments (figures cut from PDFs) in a vault: Obsidian's attachmentFolderPath
 * in <vault>/.obsidian/app.json. The same rules as attachment_dir in the Zotero server
 * (zotero_local_mcp/attachments.py). The vault itself when app.json is missing or cannot be read, has
 * no attachmentFolderPath, or names a folder outside the vault. "", "/" and "./" are the vault. "./sub"
 * is sub/ next to the note, and in a flat folder the notes are in the root: <vault>/sub. Any other value is
 * a path from the vault.
 */
export function attachmentFolder(vault: string): string {
	let value: unknown;
	try {
		value = JSON.parse(readFileSync(join(vault, ".obsidian", "app.json"), "utf8")).attachmentFolderPath;
	} catch {
		return vault;
	}
	if (typeof value !== "string") return vault;
	const sub = (value.startsWith("./") ? value.slice(2) : value).replace(/^\/+|\/+$/g, "");
	if (!sub) return vault;
	// The folder must be inside the vault ("../x" or "a/../../x" is not). The check is on the
	// normalised paths, not on the disk, so a folder that does not exist yet passes.
	const root = resolve(vault);
	const target = resolve(vault, sub);
	if (target === root || !target.startsWith(root + sep)) return vault;
	return join(vault, sub);
}

/** The lines of a text for a preview: the line breaks of the text, without the empty line after a final break. */
function linesOf(text: string): string[] {
	const lines = text.split(/\r?\n/);
	if (lines.at(-1) === "") lines.pop();
	return lines;
}

/** Each line with its sign (- or +), at most `max` lines, then a line that counts the rest. */
function signed(sign: "-" | "+", text: string, max: number): string[] {
	const lines = linesOf(text);
	const out = lines.slice(0, max).map((line) => (line ? `${sign} ${line}` : sign));
	if (lines.length > max) out.push(`${sign} ... (${lines.length - max} more lines)`);
	return out;
}

/**
 * What a write or an edit changes, for the question to the user before Sub-Sub changes a note of theirs.
 * An edit: each replacement as its old lines (-) and its new lines (+), each side cut to 20 lines, with a
 * blank line between replacements. A write: the first 40 lines of the content.
 */
export function changePreview(name: "write" | "edit", input: Record<string, unknown>): string {
	if (name === "write") {
		const lines = linesOf(String(input.content ?? ""));
		const shown = lines.slice(0, 40);
		if (lines.length > 40) shown.push(`... (${lines.length - 40} more lines)`);
		return shown.join("\n");
	}
	// pi turns the one-edit form (oldText and newText at the top) into edits before the hook; both are read here.
	const edits = Array.isArray(input.edits) ? [...input.edits] : [];
	if (typeof input.oldText === "string" && typeof input.newText === "string") edits.push({ oldText: input.oldText, newText: input.newText });
	return edits
		.map((e) => {
			const edit = (e ?? {}) as { oldText?: unknown; newText?: unknown };
			return [...signed("-", String(edit.oldText ?? ""), 20), ...signed("+", String(edit.newText ?? ""), 20)].join("\n");
		})
		.join("\n\n");
}
