/**
 * The flat layout: note kinds, the front matter of a note, and the attachment folder.
 *
 * In a flat folder every note that Sub-Sub writes says what it is in its front matter:
 * `type` (the user's own word, from the noteTypes setting), `subsub` (the kind of note) and
 * `date` (YYYY-MM-DD). A note about one item (kind literature-note or reading-note) also has
 * `citekey`, `year` and `url`. Working files (subsub-*.md) are always `type: note`.
 *
 * This file must not import paths.ts: the write gate (paths.ts) imports this file.
 */

import { readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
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
 * The text with props at the end of its front matter, or with a front matter block at the start
 * when it has none. The line breaks of the text (LF or CRLF) stay.
 */
export function withFlatProps(text: string, props: string): string {
	const lines = props.replace(/\r?\n$/, "").split(/\r?\n/);
	const front = frontMatter(text);
	if (front === undefined) {
		const nl = text.includes("\r\n") ? "\r\n" : "\n";
		return `---${nl}${lines.join(nl)}${nl}---${nl}${text}`;
	}
	// The front matter starts after the line break of the opening --- line.
	const end = text.indexOf("\n") + 1 + front.length;
	const nl = text.startsWith("---\r\n") ? "\r\n" : "\n";
	return `${text.slice(0, end)}${nl}${lines.join(nl)}${text.slice(end)}`;
}

/**
 * Why a new note in the root of a flat folder cannot be written as it is, or undefined when it can.
 * The first rule that fails gives the reason: a front matter, a subsub kind, the type of that kind,
 * a date, and for a note about one item its citekey, year and url.
 */
export function checkFlatNote(text: string, noteTypes: Record<string, string>): string | undefined {
	const front = frontMatter(text);
	if (front === undefined) {
		return `This note has no front matter. A note in a flat Sub-Sub folder starts with front matter that has "type" (from noteTypes), "subsub" (the kind of note: ${NOTE_KINDS.join(", ")}) and "date" (YYYY-MM-DD).${AGAIN}`;
	}
	const kinds = `${NOTE_KINDS.join(", ")}. A working file whose name starts with subsub- uses one of: ${WORK_KINDS.join(", ")}`;
	const kind = field(front, "subsub");
	if (!kind) return `The front matter needs "subsub" with the kind of note: ${kinds}.${AGAIN}`;
	if (!isNoteKind(kind) && !isWorkKind(kind)) return `"subsub: ${kind}" is not a note kind. Use one of: ${kinds}.${AGAIN}`;
	const expected = typeFor(kind, noteTypes);
	const type = field(front, "type");
	if (!type) return `The front matter needs "type: ${expected}" for a note with "subsub: ${kind}".${AGAIN}`;
	if (type !== expected) return `The front matter has "type: ${type}", but a note with "subsub: ${kind}" needs "type: ${expected}".${AGAIN}`;
	const date = field(front, "date");
	if (!date) return `The front matter needs "date: YYYY-MM-DD", the day the note is written.${AGAIN}`;
	if (!DATE.test(date)) return `The front matter has "date: ${date}", but the date is written YYYY-MM-DD.${AGAIN}`;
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
