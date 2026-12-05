/**
 * Settings for Sub-Sub. Everything has a default; an optional JSON file
 * (~/.config/subsub/config.json, or SUBSUB_CONFIG) overrides it.
 *
 * {
 *   "userName": "Ana", "about": "a master's student in health informatics", "language": "English",
 *   "vault": "~/Documents/Sub-Sub",
 *   "models": { "librarian": "opencode-go/mimo-v2.6-flash", "researcher": "opencode-go/mimo-v2.6-pro" },
 *   "defaultMode": "researcher"
 * }
 *
 * "noteTypes" (1.4) maps the kinds of note that Sub-Sub writes in a flat folder to a type of
 * your own, for example { "synthesis": "idea" } (kinds and default: flat.ts).
 *
 * Two modes: the Librarian manages the library; the Researcher does that too,
 * and searches and writes notes. "model" (0.10) sets one model for both;
 * "libraryChanges" (0.10) is no longer used.
 *
 * `subsub init` writes this file. Without "serverDir" (or when that folder does
 * not exist), the Zotero servers run from PyPI with uv.
 *
 * Add-ons: "addons": ["starbuck"] starts Starbuck (reference checks) as a third
 * server, "verify". It runs from "starbuckDir" when that folder has a
 * pyproject.toml, otherwise from the pinned PyPI release (STARBUCK_SOURCE).
 * `subsub init` and the web view turn it on and off.
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DEFAULT_NOTE_TYPES, isNoteKind, isTypeValue } from "./flat.ts";
import { isObsidianVault, settingsFile } from "./layout.ts";
import { writeFileSafe } from "./write.ts";

export type Mode = "librarian" | "researcher";

/** The tested models, one per mode (model test, see bench-results). */
export const DEFAULT_MODELS: Record<Mode, string> = {
	librarian: "opencode-go/mimo-v2.6-flash",
	researcher: "opencode-go/mimo-v2.6-pro",
};
/** The tested free models (Google AI Studio free tier; see the Models page): enough to try Sub-Sub. */
export const FREE_MODELS: Record<Mode, string> = {
	librarian: "google/gemini-3.1-flash-lite",
	researcher: "google/gemini-3.1-flash-lite",
};
/** The tested EU-hosted models (Mistral, servers in the EU; see the Models page). */
export const EU_MODELS: Record<Mode, string> = {
	librarian: "mistral/mistral-medium-3.5",
	researcher: "mistral/mistral-medium-3.5",
};
/**
 * Models marked in the model dialog, from the model tests (see the Models page). `why` is a
 * key into the web view's strings: tested (a default), cheaper (tested, same quality, lower cost),
 * free (tested, works on a free tier), eu (tested, servers in the EU).
 */
export const RECOMMENDED_MODELS: Array<{ spec: string; modes: Mode[]; why: "tested" | "cheaper" | "free" | "eu" }> = [
	{ spec: DEFAULT_MODELS.librarian, modes: ["librarian"], why: "tested" },
	{ spec: DEFAULT_MODELS.researcher, modes: ["researcher"], why: "tested" },
	{ spec: "opencode-go/qwen3.8-flash", modes: ["researcher"], why: "cheaper" },
	{ spec: EU_MODELS.researcher, modes: ["librarian", "researcher"], why: "eu" },
	{ spec: FREE_MODELS.librarian, modes: ["librarian", "researcher"], why: "free" },
];
/** "pt" when the language setting is Portuguese, else "en": the language of the interface. */
export function uiLanguage(language: string | undefined): "pt" | "en" {
	return /portug|^pt\b|^pt-/i.test(language ?? "") ? "pt" : "en";
}

/** The Zotero server release that this Sub-Sub version runs when there is no local server folder. */
export const SERVER_VERSION = "0.10.0";

/** The Starbuck release (PyPI) that this Sub-Sub version runs when there is no local Starbuck folder. */
export const STARBUCK_VERSION = "0.4.2";
export const STARBUCK_SOURCE = `starbuck==${STARBUCK_VERSION}`;

export interface SubsubConfig {
	/** The settings file (written by `subsub init`). */
	configFile: string;
	/** How the prompts name the user ("the user" when not set). */
	userName?: string;
	/** One line about the user, e.g. "a master's student in health informatics". */
	about?: string;
	/** Language of replies and notes. "auto": the language the user writes in. */
	language: string;
	/** "fmup" when set up with the FMUP / U.Porto option. */
	setup?: string;
	serverDir: string;
	envFile?: string;
	vault?: string;
	/** The model of each mode, as provider/id. Missing: pi's own choice (the user picks with /model). */
	models: Partial<Record<Mode, string>>;
	defaultMode: Mode;
	/** Extra context files added to the system prompt when pi runs inside the vault. */
	vaultContext: string[];
	/** The type of each kind of note in a flat folder (see flat.ts): the default map, changed by "noteTypes". */
	noteTypes: Record<string, string>;
	/** Shared rules file (tag system, citekeys, note formats). */
	sharedRules?: string;
	/** Seconds to wait for the Python servers to start. */
	startTimeout: number;
	/** Path to uv when it is not on PATH (for example when pi starts from a GUI). */
	uvPath?: string;
	/** Banner, status line and themes when Sub-Sub runs as its own command (default true). */
	look?: boolean;
	/** A line from Moby-Dick under the banner (default true). */
	quotes?: boolean;
	/** Theme, without -dark/-light; false keeps your pi theme. */
	themes?: string | false;
	/** Theme (without -dark/-light) for the Librarian; the default is subsub-try-works. */
	themesLibrarian?: string;
	/** Optional servers to start, e.g. ["starbuck"]. */
	addons?: string[];
	/** Local Starbuck folder (used when it has a pyproject.toml). */
	starbuckDir?: string;
	/** The pilot's usage log, kept on this computer only (see usage.ts). Off by default. */
	usageLog?: boolean;
	/** US dollars per session: a note at 80%, a question before each new request from 100% (see cost.ts). */
	costLimit?: number;
}

export function expand(p: string, home?: string): string {
	const base = home ?? process.env.HOME ?? homedir();
	// "~\" too, as Windows users type it.
	return resolve(p.replace(/^~(?=$|[\\/])/, base));
}

export function parseEnvFile(path: string): Record<string, string> {
	const out: Record<string, string> = {};
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch {
		return out;
	}
	for (const raw of text.split("\n")) {
		const line = raw.trim();
		if (!line || line.startsWith("#") || !line.includes("=")) continue;
		const i = line.indexOf("=");
		out[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^['"]|['"]$/g, "");
	}
	return out;
}

export function configPath(env: NodeJS.ProcessEnv = process.env): string {
	return expand(env.SUBSUB_CONFIG ?? "~/.config/subsub/config.json", env.HOME);
}

export function readConfigFile(file: string): Record<string, unknown> {
	if (!existsSync(file)) return {};
	let data: unknown;
	try {
		data = JSON.parse(readFileSync(file, "utf8"));
	} catch (err) {
		throw new Error(`Sub-Sub: cannot read ${file}: ${(err as Error).message}`);
	}
	if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error(`Sub-Sub: ${file} must hold one JSON object ({ ... }).`);
	return data as Record<string, unknown>;
}

/** Merge settings into the settings file; other settings stay. */
export function saveConfig(patch: Record<string, unknown>, env: NodeJS.ProcessEnv = process.env): string {
	const file = configPath(env);
	const merged = { ...readConfigFile(file), ...patch };
	for (const [k, v] of Object.entries(merged)) if (v === undefined) delete merged[k];
	writeFileSafe(file, `${JSON.stringify(merged, null, 2)}\n`);
	return file;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): SubsubConfig {
	const home = env.HOME;
	const file = configPath(env);
	const user: Record<string, any> = readConfigFile(file);
	// A path setting of another type stops with a message that names it (not a TypeError later).
	for (const key of ["envFile", "vault", "serverDir", "sharedRules", "uvPath", "starbuckDir"]) {
		const v = user[key];
		if (v !== undefined && v !== null && typeof v !== "string") throw new Error(`Sub-Sub: in ${file}, "${key}" must be a path in quotes, not ${JSON.stringify(v)}.`);
		if (v === null) delete user[key];
	}
	if (user.vaultContext !== undefined && !(Array.isArray(user.vaultContext) && user.vaultContext.every((p: unknown) => typeof p === "string"))) {
		throw new Error(`Sub-Sub: in ${file}, "vaultContext" must be a list of paths, for example ["~/Notes/.claude/CLAUDE.md"].`);
	}
	// "noteTypes" changes the type of a kind of note. A type is a plain one-line value that can be written into a front matter (isTypeValue).
	const noteTypes: Record<string, string> = { ...DEFAULT_NOTE_TYPES };
	if (user.noteTypes !== undefined) {
		const given: unknown = user.noteTypes;
		const entries = given && typeof given === "object" && !Array.isArray(given) ? Object.entries(given) : undefined;
		if (!entries || !entries.every(([kind, type]) => isNoteKind(kind) && typeof type === "string" && isTypeValue(type.trim()))) {
			throw new Error(`Sub-Sub: in ${file}, "noteTypes" maps note kinds (literature-note, reading-note, ...) to a type, for example {"synthesis": "note"}. A type is one line of plain text: it does not start with [ or { (YAML would read a list or a map), has no quote at its ends, and has no ": " or " #".`);
		}
		for (const [kind, type] of entries) noteTypes[kind] = String(type).trim();
	}
	const explicitEnv = user.envFile ?? env.ZOTERO_MCP_ENV;
	const envFile = explicitEnv
		? expand(explicitEnv, home)
		: [
				"~/.config/zotero-local-mcp/env",
				"~/.config/opencode/zotero.env",
		  ]
				.map((p) => expand(p, home))
				.find((p) => existsSync(p));
	const envValues = envFile && existsSync(envFile) ? parseEnvFile(envFile) : {};
	const vaultRaw = user.vault ?? env.ZOTERO_VAULT ?? envValues.ZOTERO_VAULT;
	const vault = vaultRaw ? expand(vaultRaw, home) : undefined;
	// "models" per mode; "model" (0.10) for both; {} or "" means: the user chooses in pi (/login, /model).
	const one = typeof user.model === "string" ? user.model : undefined;
	const given = user.models && typeof user.models === "object" ? (user.models as Record<string, string>) : undefined;
	// Without a settings file (no subsub init yet), the user chooses in pi: no default that may lack a key.
	const fallback = existsSync(file) ? { ...DEFAULT_MODELS } : {};
	const models: Partial<Record<Mode, string>> = given ?? (one !== undefined ? { librarian: one || undefined, researcher: one || undefined } : fallback);
	// Only "provider/id" texts count; anything else is left to pi's own choice.
	for (const k of Object.keys(models) as Mode[]) if (!models[k] || typeof models[k] !== "string") delete models[k];
	const themes = user.themes === false ? false : typeof user.themes === "string" ? user.themes : user.themes?.researcher;
	const themesLibrarian = user.themes && typeof user.themes === "object" ? user.themes.librarian : undefined;
	return {
		configFile: file,
		userName: typeof user.userName === "string" && user.userName.trim() ? user.userName.trim() : undefined,
		about: typeof user.about === "string" && user.about.trim() ? user.about.trim() : undefined,
		language: typeof user.language === "string" && user.language.trim() ? user.language.trim() : "English",
		setup: user.setup,
		serverDir: expand(user.serverDir ?? "~/Projects/zotero-local-mcp", home),
		envFile,
		vault,
		models,
		defaultMode: user.defaultMode === "librarian" ? "librarian" : "researcher",
		// A Sub-Sub folder inside an Obsidian vault also reads the vault's context file.
		vaultContext: (
			user.vaultContext ??
			(vault ? [join(vault, ".claude", "CLAUDE.md"), ...(isObsidianVault(dirname(vault)) ? [join(dirname(vault), ".claude", "CLAUDE.md")] : [])] : [])
		).map((p: string) => expand(p, home)),
		noteTypes,
		sharedRules: user.sharedRules
			? expand(user.sharedRules, home)
			: vault
				? settingsFile(vault, "rules")
				: undefined,
		startTimeout: typeof user.startTimeout === "number" && user.startTimeout > 0 ? user.startTimeout : 45,
		costLimit: typeof user.costLimit === "number" && user.costLimit > 0 ? user.costLimit : undefined,
		uvPath: user.uvPath ? expand(user.uvPath, home) : undefined,
		look: user.look,
		quotes: user.quotes,
		themes,
		themesLibrarian,
		addons: Array.isArray(user.addons) ? user.addons.filter((a): a is string => typeof a === "string") : [],
		starbuckDir: expand(user.starbuckDir ?? "~/Projects/starbuck", home),
		usageLog: user.usageLog === true,
	};
}

/** uv is often missing from PATH when pi is started outside a login shell. */
export function findUv(cfg: Pick<SubsubConfig, "uvPath">, env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): string {
	const home = env.HOME;
	const unix = ["~/.local/bin/uv", "/opt/homebrew/bin/uv", "/usr/local/bin/uv", "~/.cargo/bin/uv"];
	const windows = ["~/.local/bin/uv.exe", "~/.cargo/bin/uv.exe", env.LOCALAPPDATA ? join(env.LOCALAPPDATA, "uv", "uv.exe") : ""];
	const candidates = [cfg.uvPath, env.SUBSUB_UV, ...(platform === "win32" ? windows : unix)]
		.filter((x): x is string => Boolean(x))
		.map((p) => expand(p, home));
	return candidates.find((p) => existsSync(p)) ?? "uv";
}

/**
 * How to start one of the Python programs (zotero-local-mcp, zotero-scholar-mcp,
 * zotero-review): from the local server folder when it exists, otherwise the
 * pinned release from PyPI through `uv tool run`.
 */
export function serverCommand(
	cfg: Pick<SubsubConfig, "serverDir" | "uvPath">,
	program: string,
	args: string[] = [],
	env: NodeJS.ProcessEnv = process.env,
): { command: string; args: string[] } {
	const uv = findUv(cfg, env);
	if (existsSync(join(cfg.serverDir, "pyproject.toml"))) {
		return { command: uv, args: ["run", "--quiet", "--directory", cfg.serverDir, program, ...args] };
	}
	return { command: uv, args: ["tool", "run", "--quiet", "--from", `zotero-local-mcp==${SERVER_VERSION}`, program, ...args] };
}

/**
 * uv caches the PyPI index; right after a release it may not know the pinned version yet
 * ("there is no version of zotero-local-mcp==0.5.2"). Then the same command runs again with
 * the index for that package refreshed. Returns undefined when a retry would not help.
 */
export function refreshedArgs(args: string[], stderr: string): string[] | undefined {
	if (!/there is no version of|no solution found/i.test(stderr)) return undefined;
	const i = args.indexOf("--from");
	if (args[0] !== "tool" || args[1] !== "run" || i < 0 || args.includes("--refresh-package")) return undefined;
	const pkg = args[i + 1].split(/[=<>!~]/)[0];
	return [...args.slice(0, 2), "--refresh-package", pkg, ...args.slice(2)];
}

export function starbuckEnabled(cfg: Pick<SubsubConfig, "addons">): boolean {
	return (cfg.addons ?? []).includes("starbuck");
}

/** How to start Starbuck's MCP server: from the local folder when it exists, otherwise the pinned release. */
export function starbuckCommand(
	cfg: Pick<SubsubConfig, "starbuckDir" | "uvPath">,
	env: NodeJS.ProcessEnv = process.env,
): { command: string; args: string[] } {
	const uv = findUv(cfg, env);
	if (cfg.starbuckDir && existsSync(join(cfg.starbuckDir, "pyproject.toml"))) {
		return { command: uv, args: ["run", "--quiet", "--directory", cfg.starbuckDir, "starbuck-mcp"] };
	}
	return { command: uv, args: ["tool", "run", "--quiet", "--from", STARBUCK_SOURCE, "starbuck-mcp"] };
}

/** The addons setting with Starbuck turned on or off; other add-ons stay. Undefined (no setting) when empty. */
export function withStarbuck(addons: string[] | undefined, on: boolean): string[] | undefined {
	const rest = (addons ?? []).filter((a) => a !== "starbuck");
	const out = on ? [...rest, "starbuck"] : rest;
	return out.length ? out : undefined;
}

/** How prompts name the user. */
export function who(cfg: Pick<SubsubConfig, "userName">): string {
	return cfg.userName ?? "the user";
}
