/**
 * /feedback: a draft bug report or idea in the Sub-Sub folder (Inbox/ in the folder layouts), for the user to read and post on GitHub.
 * Sub-Sub sends nothing: the user decides what to share. The home and Sub-Sub folders, email
 * addresses and keys are taken out before the draft is written.
 */

import { codeNote } from "./flat.ts";

export const ISSUES_URL = "https://github.com/tiagojct/subsub/issues/new";

export interface FeedbackFacts {
	what: string;
	date: string;
	/** For example "Sub-Sub 0.17.0, pi 1.0.4, Node v24.1.0, darwin arm64". */
	versions: string;
	/** Mode, model, language, add-ons, Zotero. */
	setup: string[];
	/** The output of subsub doctor. */
	checks: string;
	lastError?: string;
	home: string;
	vault?: string;
}

/**
 * A folder as it can appear in a text: with / or \ between its parts, or \\ in JSON from the servers. Case does not
 * count on Windows and macOS, where the file system ignores it. The match stops at the end of a name, so /Users/ana
 * does not match /Users/anabela.
 */
function folderPattern(path: string, platform: NodeJS.Platform): RegExp | undefined {
	const parts = path.split(/[\\/]+/).filter(Boolean);
	if (!parts.length) return undefined;
	const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const sep = "[\\\\/]+";
	const lead = /^[\\/]/.test(path) ? sep : "";
	return new RegExp(`${lead}${parts.map(esc).join(sep)}(?![\\w-])`, platform === "win32" || platform === "darwin" ? "gi" : "g");
}

/** Text made safe to post: the Sub-Sub and home folders, email addresses and keys taken out. */
export function redact(text: string, home: string, vault?: string, platform: NodeJS.Platform = process.platform): string {
	let out = text;
	const v = vault ? folderPattern(vault, platform) : undefined;
	if (v) out = out.replace(v, "<Sub-Sub folder>");
	const h = home ? folderPattern(home, platform) : undefined;
	if (h) out = out.replace(h, "~");
	return out
		.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "<email>")
		.replace(/\b(?:sk-|AIza|ghp_|gho_|github_pat_|xox[bp]-)[\w-]{8,}/g, "<key>")
		.replace(/\b[A-Za-z0-9_-]{32,}\b/g, "<key>");
}

export function feedbackNote(f: FeedbackFacts): string {
	const clean = (s: string) => redact(s, f.home, f.vault);
	return [
		"---",
		"type: feedback",
		`created: ${f.date}`,
		"---",
		"",
		"# Sub-Sub feedback",
		"",
		`Read this draft, take out anything you do not want to share, then post it at ${ISSUES_URL}. Sub-Sub has sent nothing.`,
		"",
		"## What happened",
		"",
		clean(f.what.trim()) || "(what you did, and what you saw)",
		"",
		"## What you expected",
		"",
		"(what should have happened)",
		"",
		"## Set-up",
		"",
		`- ${clean(f.versions)}`,
		...f.setup.map((l) => `- ${clean(l)}`),
		"",
		"## subsub doctor",
		"",
		"```",
		clean(f.checks.trim()),
		"```",
		"",
		"## Last error",
		"",
		f.lastError ? ["```", clean(f.lastError.trim()).slice(0, 2000), "```"].join("\n") : "(none in this session)",
		"",
	].join("\n");
}

/**
 * Where /feedback writes the draft, and what it writes: the path (Inbox/<date> Sub-Sub feedback.md in the folder
 * layouts, subsub-<date>-feedback.md in the root of a flat folder; -2, -3 when it exists) and the text (with
 * `subsub: feedback` and `type: note` in a flat folder: a working file is always a note).
 */
export function feedbackFile(base: string, date: string, text = ""): { file: string; text: string } {
	return codeNote(base, "Inbox", `${date} Sub-Sub feedback`, "feedback", date, {}, text);
}
