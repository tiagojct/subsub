/**
 * The Sub-Sub part of the system prompt: role text for the current mode, the
 * shared Zotero rules from the Sub-Sub folder, the vault
 * conventions when pi runs inside the Sub-Sub folder, and the language rule.
 *
 * Role texts use placeholders: {{user}} / {{User}} (the user's name,
 * or "the user"), {{about}} (one line about the user) and {{batch}}.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { localDate, NOTE_KINDS, typeFor } from "./flat.ts";
import { layoutStyle } from "./layout.ts";
import { fileURLToPath } from "node:url";
import { type Mode, type SubsubConfig, who } from "./config.ts";

const ROLE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "roles");

function readIf(path: string | undefined): string | undefined {
	if (!path || !existsSync(path)) return undefined;
	try {
		return readFileSync(path, "utf8").trim();
	} catch {
		return undefined;
	}
}

export function languageRule(language: string, user = "the user"): string {
	if (language.toLowerCase() === "auto") {
		return `Reply in the language ${user} writes in. Write notes in the language of ${user}'s other notes; if unsure, ask once. Keep quotations, titles of works and proper names in their original language.`;
	}
	return `Always reply in ${language}, even when ${user} writes in another language and even when the sources or notes you read are in another language. Write the notes you create in ${language} too, including their titles. Keep quotations, titles of works and proper names in their original language.`;
}

export function inside(child: string, parent: string | undefined): boolean {
	if (!parent) return false;
	const rel = relative(resolve(parent), resolve(child));
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function capital(s: string): string {
	return s.charAt(0).toUpperCase() + s.slice(1);
}

export function fill(text: string, cfg: Pick<SubsubConfig, "userName" | "about">): string {
	const user = who(cfg);
	const about = cfg.about ? `${capital(user)} is ${cfg.about}.` : "";
	return text
		.replaceAll("{{User}}", capital(user))
		.replaceAll("{{user}}", user)
		.replaceAll("{{about}}", about)
		.replaceAll("{{batch}}", "25")
		.replace(/[ \t]+\n/g, "\n");
}

export function roleText(mode: Mode, cfg?: Pick<SubsubConfig, "userName" | "about">): string {
	const raw = readIf(join(ROLE_DIR, `${mode}.md`)) ?? `You are Sub-Sub, the ${mode}.`;
	return cfg ? fill(raw, cfg) : raw;
}

/** What Sub-Sub knows now: `zoteroDown` when the last check found Zotero closed. */
export interface PromptState {
	zoteroDown?: boolean;
}

/**
 * The Folder names text of a flat folder: how to read the folder names of the prompts, the front matter of a new
 * file and today's date. systemAddition runs before each run (before_agent_start), so the date is the day of the run.
 */
function flatParagraph(noteTypes: Record<string, string>, today = localDate()): string {
	const mapping = NOTE_KINDS.map((kind) => `${kind}: ${typeFor(kind, noteTypes)}`).join("\n");
	return [
		"This Sub-Sub folder is flat: every file is in its root, with no subfolders. Read the folder names in the prompts this way:",
		"- Inbox/ and Zotero/: the root, and the file name starts with subsub- (Inbox/Zotero import queue.md is subsub-import-queue.md; Inbox/Zotero tag review NN.md is subsub-tag-review-NN.md; Inbox/Literature alerts YYYY-MM-DD.md is subsub-alerts-YYYY-MM-DD.md; Inbox/Copy request <x>.md is subsub-copy-request-<x>.md; Inbox/Zotero topic proposal.md is subsub-topic-proposal.md; Inbox/Zotero tag mapping.md is subsub-tag-mapping.md; Zotero/Zotero tags.md is subsub-tags.md; Zotero/Zotero agent.md is subsub-agent.md; Zotero/Literature alerts.md is subsub-alerts.md).",
		"- Literature/, Syntheses/ and Research/: the root, with a plain name.",
		"- Research/.plans/<slug>.md is subsub-plan-<slug>.md; Research/.plans/<slug>-screening.md is subsub-screening-<slug>.md; Research/.plans/<slug>-screened.ris is subsub-screened-<slug>.ris.",
		"Wikilinks follow the same names: [[Zotero tags]] is [[subsub-tags]], [[Zotero agent]] is [[subsub-agent]], [[Literature alerts]] is [[subsub-alerts]].",
		"When an instruction asks for the notes in Inbox/, Literature/, Syntheses/ or Research/, use only the files in the root whose front matter has subsub (or whose name starts with subsub-); the other files are the user's own notes.",
		"Name each new file in lowercase with hyphens, no accents and no underscores. A dated note is YYYY-MM-DD-slug.md. A literature or reading note is named by its citekey.",
		`Every new file has, in its front matter: type, subsub (the kind of note) and date (YYYY-MM-DD, today). Today is ${today}. The kinds and their type:`,
		mapping,
		"A literature review has the kind review.",
		"A manuscript review (/review) has the kind review too.",
		"Working files (subsub-...) have type: note and the kind tag-review, import-queue, alerts, copy-request, feedback, topic-proposal, tag-mapping, plan or screening. A literature-note or reading-note also has citekey, year and url (the DOI link, or the Zotero link when there is no DOI). These rules replace any type: line in the other instructions.",
		'Never replace a note that is already in the folder and was not written by Sub-Sub. To add to it, edit it and append a section headed "## YYYY-MM-DD Sub-Sub".',
	].join("\n");
}

export function systemAddition(mode: Mode, cfg: SubsubConfig, cwd: string, state: PromptState = {}): string {
	const user = who(cfg);
	const parts = [`# Sub-Sub: ${mode === "librarian" ? "Librarian" : "Researcher"} mode`, roleText(mode, cfg)];
	if (cfg.vault) {
		parts.push(
			"# The Sub-Sub folder",
			`The Sub-Sub folder is ${cfg.vault}. Folder names in these instructions (Inbox/, Literature/, Syntheses/, Research/, Zotero/) are inside it. Write notes there with absolute paths, even when the working folder is somewhere else.`,
		);
		const style = layoutStyle(cfg.vault);
		if (style === "lower") {
			parts.push(
				"# Folder names",
				"This Sub-Sub folder uses lowercase names. Read Inbox/, Literature/, Syntheses/, Research/ and Zotero/ in the prompts as inbox/, literature/, syntheses/, research/ and zotero/. Name each new note as a slug: lowercase, hyphens, no accents. A dated note is YYYY-MM-DD_slug.md.",
			);
		} else if (style === "flat") {
			parts.push("# Folder names", flatParagraph(cfg.noteTypes));
		}
	}
	const shared = readIf(cfg.sharedRules);
	if (shared) {
		parts.push(
			"# Shared Zotero rules (from the Sub-Sub folder)",
			shared,
			`Sub-Sub note: in Sub-Sub you do not need a separate dry run before a change. Call the write tool with dry_run=false; Sub-Sub shows ${user} the server's preview and applies it only on approval. This replaces the dry-run steps above.`,
		);
	}
	if (inside(cwd, cfg.vault)) {
		for (const f of cfg.vaultContext) {
			const t = readIf(f);
			if (t) parts.push(`# Vault conventions (${f})`, t);
		}
	}
	if (cfg.setup === "fmup") {
		parts.push(
			"# U.Porto",
			`${capital(user)} works at the University of Porto. Papers that are not open access often open through the university's subscriptions when ${user} uses Sub-Sub on the U.Porto network: say so when a work is not open access.`,
		);
	}
	if (state.zoteroDown) {
		parts.push(
			"# Zotero is closed",
			mode === "librarian"
				? `Zotero is not running now, so the zotero_ tools fail. The Librarian needs Zotero: tell ${user} to start Zotero and type /subsub. In the Researcher, searches in PubMed, Europe PMC and OpenAlex work without Zotero.`
				: `Zotero is not running now, so the zotero_ tools fail. The scholar_ tools work: search PubMed, Europe PMC and OpenAlex, read open-access full texts, and write notes in the Sub-Sub folder. When a request needs ${user}'s library, say that Zotero is closed and ask ${user} to start it and type /subsub. Do not say whether a work is in the library.`,
		);
	}
	// The language rule comes last, so it wins over the shared rules and the vault conventions.
	parts.push("# Language", languageRule(cfg.language, user));
	return parts.join("\n\n");
}
