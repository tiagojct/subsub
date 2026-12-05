/**
 * `subsub init`: set Sub-Sub up for a new user, or change the settings of an
 * existing one. Press Enter to keep the value in brackets.
 *
 * Writes:
 * - the settings file (~/.config/subsub/config.json): name, language,
 *   Sub-Sub folder, models;
 * - the server settings file (~/.config/zotero-local-mcp/env, or the one that
 *   already exists): the Sub-Sub folder, tag list, alerts file, contact email.
 *   Other lines stay;
 * - the Sub-Sub folder (see layout.ts): Inbox/, Literature/, Syntheses/,
 *   Research/, and Zotero/ with Zotero tags.md (a starter list) and Zotero
 *   agent.md (note formats). Existing files are never replaced. In the flat
 *   layout (--layout flat) there are no subfolders: the folder holds
 *   subsub-tags.md and subsub-agent.md (with front matter "subsub: settings"),
 *   and subsub-agent.md is what makes the folder flat.
 *
 * An Obsidian vault given as the folder becomes <vault>/Sub-Sub, except in the
 * flat layout, where the vault root is the folder. A flat folder stays flat: init
 * does not convert it. Files of the old layout (Systems/, or Sub-Sub's notes in the
 * Inbox/ of a whole vault) are moved when the user agrees.
 *
 * Flags (for scripts and tests): --yes (take every default), --setup
 * standard|fmup, --name, --about, --language, --folder (or --notes), --layout
 * folders|flat, --move yes|no, --tags health-sciences|health-informatics|any-field,
 * --email, --starbuck on|off, --models keep|later|opencode-go|mistral-eu|google-free|custom,
 * and for custom: --provider-url, --provider-key, --provider-model.
 */

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import {
	configPath,
	DEFAULT_MODELS,
	EU_MODELS,
	FREE_MODELS,
	expand,
	loadConfig,
	parseEnvFile,
	readConfigFile,
	saveConfig,
	starbuckEnabled,
	type SubsubConfig,
	withStarbuck,
} from "./config.ts";
import { defaultRunner, starbuckCheck } from "./doctor.ts";
import { flatProps, flatSettingsText, localDate, subsubKindOf, withFlatProps } from "./flat.ts";
import { applyMoves, dirName, FOLDER_NAME, layoutStyle, leftBehind, NOTE_DIRS, type NoteDir, planMoves, SETTINGS_DIR, SETTINGS_FILES, SETTINGS_FILES_FLAT, settingsTarget, SUBSUB_DIRS, subsubFolder } from "./layout.ts";
import { KEY_PROVIDERS, saveApiKey } from "./keys.ts";
import { CUSTOM_DEFAULT_NAME, type CustomProvider, saveCustomProvider } from "./providers.ts";
import { writeFileSafe } from "./write.ts";

const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), "..", "templates");

export const STARTER_TAGS: Record<string, string> = {
	"health-sciences": "Health sciences: clinical areas, public health, methods and study designs",
	"health-informatics": "Health informatics: information systems, data, AI, digital health",
	"any-field": "Any field: methods and document types only; Sub-Sub proposes topics from your library",
};

export const TESTED_MODELS = DEFAULT_MODELS;

/**
 * After a login in subsub web or subsub tui: when no models are set yet, OpenCode Go gets the tested models and
 * another provider (spec "<name>/<id>") its own model in both modes. Models already chosen stay.
 */
export function modelsAfterLogin(env: NodeJS.ProcessEnv, provider: string, spec?: string): void {
	if (Object.keys(loadConfig(env).models).length) return;
	if (spec) saveConfig({ models: { librarian: spec, researcher: spec }, model: undefined }, env);
	else if (provider === "opencode-go") saveConfig({ models: TESTED_MODELS, model: undefined }, env);
}

/**
 * The kind (WORK_KINDS in flat.ts) of a Markdown file that init moved into a flat folder, from its new name;
 * undefined for any other name, which is then left as it is.
 */
function movedKind(name: string): string | undefined {
	const n = name.toLowerCase();
	if (!n.endsWith(".md")) return undefined;
	if ((Object.values(SETTINGS_FILES_FLAT) as string[]).includes(n)) return "settings";
	if (n.startsWith("subsub-tag-review-")) return "tag-review";
	if (n.startsWith("subsub-import-queue")) return "import-queue";
	if (/^subsub-alerts-\d{4}-\d{2}-\d{2}/.test(n)) return "alerts";
	if (n.startsWith("subsub-copy-request-")) return "copy-request";
	if (/^subsub-\d{4}-\d{2}-\d{2}-feedback/.test(n)) return "feedback";
	return undefined;
}

/**
 * The date of a file that init moved into a flat folder: the date in its name (subsub-alerts-YYYY-MM-DD,
 * subsub-YYYY-MM-DD-feedback), else the local day of its last change. Not the day of init: the file is older.
 */
function movedDate(file: string): string {
	return /^subsub-(?:alerts-)?(\d{4}-\d{2}-\d{2})/.exec(basename(file).toLowerCase())?.[1] ?? localDate(statSync(file).mtime);
}

export interface InitIO {
	ask(question: string, def: string): Promise<string>;
	choose(question: string, options: Array<{ value: string; label: string }>, def: string): Promise<string>;
	say(line: string): void;
}

export interface InitResult {
	configFile: string;
	envFile: string;
	notes: string;
	created: string[];
	moved: number;
	zotero: boolean;
}

/** Set KEY=VALUE lines in an env file text; other lines and comments stay. */
export function upsertEnv(text: string, values: Record<string, string | undefined>): string {
	const lines = text ? text.replace(/\n$/, "").split("\n") : [];
	for (const [key, value] of Object.entries(values)) {
		if (value === undefined || value === "") continue;
		const i = lines.findIndex((l) => l.trim().startsWith(`${key}=`));
		const line = `${key}=${value}`;
		if (i >= 0) lines[i] = line;
		else lines.push(line);
	}
	return `${lines.join("\n")}\n`;
}

/** True when pi's credentials (auth.json in the agent folder) name a provider that starts with prefix. */
export function hasProvider(agentDir: string, prefix: string): boolean {
	try {
		const data = JSON.parse(readFileSync(join(agentDir, "auth.json"), "utf8"));
		return Object.keys(data ?? {}).some((k) => k.startsWith(prefix));
	} catch {
		return false;
	}
}

export async function zoteroReachable(fetchFn: typeof fetch = fetch): Promise<boolean> {
	try {
		const res = await fetchFn("http://127.0.0.1:23119/api/", { signal: AbortSignal.timeout(2000) });
		return res.ok;
	} catch {
		return false;
	}
}

/** The options of the Layout question. */
const LAYOUT_OPTIONS = [
	{ value: "folders", label: "Folders: Inbox/, Literature/, Syntheses/, Research/, Zotero/ (recommended)" },
	{ value: "flat", label: "Flat: everything in the root of the folder; working files start with subsub-. For an Obsidian vault without folders" },
];

/** True when two paths are the same folder (a symlink counts); unresolved paths are compared as written. */
function sameFolder(a: string, b: string): boolean {
	try {
		return realpathSync(a) === realpathSync(b);
	} catch {
		return resolve(a) === resolve(b);
	}
}

export async function runInit(
	io: InitIO,
	flags: Record<string, string>,
	env: NodeJS.ProcessEnv = process.env,
	deps: { fetch?: typeof fetch; home?: string; prepareStarbuck?: (cfg: SubsubConfig) => string } = {},
): Promise<InitResult> {
	const home = deps.home ?? env.HOME ?? homedir();
	const initEnv: NodeJS.ProcessEnv = { ...env, HOME: home };
	const configFile = configPath(initEnv);
	const existing = readConfigFile(configFile) as Record<string, any>;
	const current = loadConfig(initEnv);
	const envFile = current.envFile ?? expand(initEnv.ZOTERO_MCP_ENV ?? join(home, ".config", "zotero-local-mcp", "env"), home);
	const envValues = existsSync(envFile) ? parseEnvFile(envFile) : {};
	const created: string[] = [];

	const first = !existsSync(configFile);
	io.say(
		first
			? "Sub-Sub setup. A few questions; press Enter to take the value in brackets. To change an answer later, type subsub init again."
			: `Sub-Sub settings (${configFile}). Press Enter to keep the value in brackets.`,
	);
	const explain = (title: string, text: string) => {
		io.say("");
		io.say(`${title}. ${text}`);
	};

	explain("About you", "Sub-Sub uses your name and one line about you in its replies. Both are optional and stay on this computer, except in the messages to the model provider.");
	const userName = (await io.ask("Your name (Enter for none)", flags.name ?? existing.userName ?? "")).trim();
	const about = (await io.ask('One line about you, e.g. "a master\'s student in health informatics" (optional)', flags.about ?? existing.about ?? "")).trim();
	const language = (await io.ask("Language for replies and notes (a language, or auto for the language you write in)", flags.language ?? existing.language ?? "English")).trim() || "English";

	explain(
		"Sub-Sub folder",
		`Sub-Sub keeps everything it writes in one folder: Inbox/ (review notes, the import queue, alerts), Literature/, Syntheses/, Research/, and ${SETTINGS_DIR}/ (your tag list and note formats). If you use Obsidian, give the vault folder: Sub-Sub then works in a ${FOLDER_NAME} folder inside the vault and leaves the rest of the vault alone.`,
	);
	const oldFolder = current.vault;
	// Without questions (--yes), an existing folder stays exactly as it is.
	const keepAsIs = Boolean(flags.yes) && !flags.folder && !flags.notes && oldFolder !== undefined;
	// A flat old folder is the folder itself: subsubFolder would send a vault root to <vault>/Sub-Sub.
	const folderDefault = flags.folder ?? flags.notes ?? (oldFolder ? (keepAsIs || layoutStyle(oldFolder) === "flat" ? oldFolder : subsubFolder(oldFolder)) : join(home, "Documents", FOLDER_NAME));
	const answer = expand(cleanPath(await io.ask("Sub-Sub folder (or an Obsidian vault)", folderDefault)) || folderDefault, home);
	// Where the layout "folders" puts the answer: a vault root becomes <vault>/Sub-Sub.
	const inFolders = keepAsIs && answer === oldFolder ? answer : subsubFolder(answer);

	// The layout. A folder that is already flat stays flat: Sub-Sub does not convert it, so there is no question.
	if (flags.layout !== undefined && !LAYOUT_OPTIONS.some((o) => o.value === flags.layout)) throw badChoice("Layout", LAYOUT_OPTIONS, flags.layout);
	// --layout flat means the answer itself, never <vault>/Sub-Sub.
	const flatNow = (flags.layout === "flat" ? [answer] : [answer, inFolders]).find((f) => layoutStyle(f) === "flat");
	let layout: "folders" | "flat";
	if (flatNow) {
		if (flags.layout === "folders") throw new Error(`${flatNow} uses the flat layout. Sub-Sub does not convert it. Choose --layout flat, or another folder.`);
		if (flags.layout === undefined) io.say(`${flatNow} uses the flat layout; Sub-Sub keeps it.`);
		layout = "flat";
	} else {
		explain(
			"Layout",
			"Sub-Sub can keep its notes in subfolders, or all in the root of the folder (flat). The flat layout suits an Obsidian vault without folders: Sub-Sub then starts each note with front matter, and its working files have names that start with subsub-.",
		);
		layout = (await io.choose("Layout", LAYOUT_OPTIONS, flags.layout ?? "folders")) as "folders" | "flat";
	}
	let notes = flatNow ?? (layout === "flat" ? subsubFolder(answer, "flat") : inFolders);
	if (layout === "flat" && [home, homedir()].some((h) => sameFolder(notes, h))) {
		throw new Error("Sub-Sub does not use your home folder as a flat folder. Choose a vault or another folder.");
	}
	// In a folder that has Sub-Sub's folder names, the subfolders win over the settings files: the folder would be mixed.
	if (layout === "flat" && !flatNow && existsSync(notes) && readdirSync(notes).some((n) => SUBSUB_DIRS.includes(n))) {
		throw new Error(`${notes} has a folder named like one of Sub-Sub's (Inbox, Literature, Syntheses, Research or Zotero). The flat layout needs a folder without them. Choose --layout folders, or another folder.`);
	}
	if (notes !== answer) io.say(`That is an Obsidian vault. Sub-Sub will use ${notes}.`);
	else if (notes !== folderDefault) io.say(`Sub-Sub folder: ${notes}`);

	// ---- files of the old layout
	const from = oldFolder && existsSync(oldFolder) ? oldFolder : notes;
	const moves = planMoves(from, notes, layout === "flat" ? "flat" : undefined);
	let move = "no";
	if (moves.length) {
		explain(
			"Earlier files",
			layout === "flat"
				? `${moves.length} file(s) from an earlier Sub-Sub layout can move into ${notes}: the settings files and Sub-Sub's review notes, alerts and import queue become files with names that start with subsub-. Nothing is replaced.`
				: `${moves.length} file(s) from an earlier Sub-Sub layout can move into ${notes}: the settings files go to ${SETTINGS_DIR}/, and Sub-Sub's review notes, alerts and import queue go to Inbox/. Nothing is replaced.`,
		);
		for (const m of moves.slice(0, 6)) io.say(`  ${m.from}`);
		if (moves.length > 6) io.say(`  and ${moves.length - 6} more`);
		move = await io.choose(
			"Move them",
			[
				{ value: "yes", label: "Move them (recommended)" },
				// In a new folder, files left behind would not be read: then "no" means keeping the old folder.
				{ value: "no", label: from === notes ? "Leave them; Sub-Sub still reads them from Systems/" : flags.folder || flags.notes ? "Leave them where they are" : `Leave them, and keep using ${from}` },
			],
			flags.move ?? (flags.yes ? "no" : "yes"),
		);
		// A folder given on the command line (--folder, --notes) is a deliberate choice and stays.
		if (move === "no" && from !== notes && !flags.folder && !flags.notes) {
			notes = from;
			layout = layoutStyle(notes) === "flat" ? "flat" : "folders";
			io.say(`Sub-Sub keeps using ${notes}.`);
		}
	}
	const flat = layout === "flat";
	const style = flat ? "flat" : undefined;

	// Asked here, not first: it only changes the default of the tag list question.
	explain("Faculty of Medicine, Porto", "Sub-Sub has a set-up for the Faculty of Medicine of the University of Porto (FMUP): health-sciences tags. Everyone else keeps the standard set-up.");
	const setup = await io.choose(
		"Set-up",
		[
			{ value: "standard", label: "Standard (any field, any institution)" },
			{ value: "fmup", label: "FMUP / U.Porto: health-sciences tags (the FMUP model service is coming soon)" },
		],
		flags.setup ?? existing.setup ?? "standard",
	);
	const fmup = setup === "fmup";

	// The tag list: a custom path in the server settings stays; otherwise Zotero/Zotero tags.md (moved, kept or new).
	const vocabTarget = settingsTarget(notes, "tags", style);
	const oldDefaults = new Set([join(from, "Systems", SETTINGS_FILES.tags), join(from, SETTINGS_DIR, SETTINGS_FILES.tags)]);
	if (layoutStyle(from) === "flat") oldDefaults.add(settingsTarget(from, "tags", "flat"));
	const envVocab = envValues.ZOTERO_VOCAB ? expand(envValues.ZOTERO_VOCAB, home) : undefined;
	const customVocab = envVocab && existsSync(envVocab) && !oldDefaults.has(envVocab) && envVocab !== vocabTarget ? envVocab : undefined;
	const movingVocab = move === "yes" && moves.some((m) => m.to === vocabTarget);
	// An old tag list counts only in the same folder; a new folder gets the moved list or a new one.
	const legacyVocab = !movingVocab && from === notes && [...oldDefaults].find((p) => existsSync(p));
	const vocab = customVocab ?? (movingVocab || existsSync(vocabTarget) ? vocabTarget : legacyVocab || vocabTarget);
	let tags = "keep";
	if (existsSync(vocab) || movingVocab) {
		io.say("");
		io.say(`Tag list: keeping ${vocab}.`);
	} else {
		explain("Tag list", `Sub-Sub tags items only with the tags in this list. Pick a start; you edit the list later in ${flat ? SETTINGS_FILES_FLAT.tags : `${SETTINGS_DIR}/${SETTINGS_FILES.tags}`}.`);
		tags = await io.choose(
			"Starter tag list",
			Object.entries(STARTER_TAGS).map(([value, label]) => ({ value, label })),
			flags.tags ?? (fmup ? "health-sciences" : "any-field"),
		);
	}

	explain("Contact email", "Unpaywall needs an email address to find open-access PDFs. Sub-Sub sends it with its requests to PubMed, Europe PMC, OpenAlex, Crossref and Unpaywall, as they ask, and to nobody else.");
	const email = (await io.ask("Email (optional)", flags.email ?? envValues.ZOTERO_CONTACT_EMAIL ?? "")).trim();

	explain(
		"Web search",
		"Optional. To identify files without a parent item, such as magazines and reports, Sub-Sub can search the web through Brave Search. Brave needs a key: https://brave.com/search/api/ (free tier; a card is asked at sign-up). Searches then go to Brave, in the United States. Without a key Sub-Sub uses Crossref, Google Books, Internet Archive, Open Library and Wikidata.",
	);
	const hadBrave = Boolean(envValues.BRAVE_API_KEY);
	const brave = (await io.ask(hadBrave ? "Brave Search key (Enter keeps the saved key)" : "Brave Search key (Enter for none)", flags.brave ?? "")).trim();

	explain("Reference checks (Starbuck)", "An optional add-on for manuscripts: it checks that each cited work exists, matches its citation and was not retracted. Sub-Sub then has /verify.");
	const starbuck = await io.choose(
		"Reference checks",
		[
			{ value: "off", label: "Off" },
			{ value: "on", label: "On (downloads Starbuck now; uses the email above)" },
		],
		flags.starbuck ?? (starbuckEnabled(current) ? "on" : "off"),
	);

	explain(
		"Usage log for the pilot",
		"If you take part in the Sub-Sub pilot, Sub-Sub can keep a log on this computer: when you used it, which commands, how long it worked and how many library changes you approved. Never what you wrote or what it replied. Nothing is sent; subsub usage shows the log, and you decide whether to send it.",
	);
	const usage = await io.choose(
		"Usage log",
		[
			{ value: "off", label: "Off" },
			{ value: "on", label: "On (for the pilot)" },
		],
		flags.usage ?? (existing.usageLog === true ? "on" : "off"),
	);

	explain(
		"Models",
		"Sub-Sub needs an account with a model provider. Each mode can use its own model: the Librarian a fast, cheap one for tags and imports, the Researcher a stronger one for reading. You can connect a provider later in Sub-Sub with the model button (or /login in the terminal).",
	);
	const hadModel = "model" in existing || "models" in existing;
	const show = (m: Partial<Record<string, string>>) => (Object.keys(m).length ? Object.entries(m).map(([k, v]) => `${k} ${v}`).join(", ") : "choose in Sub-Sub");
	const modelOptions = [
		...(hadModel ? [{ value: "keep", label: `Keep: ${show(current.models)}` }] : []),
		{ value: "later", label: "Choose later in Sub-Sub" },
		{ value: "opencode-go", label: `OpenCode Go, tested: ${TESTED_MODELS.librarian} for the Librarian, ${TESTED_MODELS.researcher} for the Researcher` },
		{ value: "mistral-eu", label: `Mistral, servers in the EU (GDPR): ${EU_MODELS.researcher} in both modes; about six times the cost of OpenCode Go` },
		{ value: "google-free", label: `Free, to try Sub-Sub: Google AI Studio, ${FREE_MODELS.researcher} in both modes (a free key, no card; limits per minute and per day; 18 or older)` },
		{ value: "custom", label: "Another provider that speaks the OpenAI API: your institution's server, or a local one (Ollama, LM Studio)" },
	];
	const agentDir = initEnv.SUBSUB_AGENT_DIR ? expand(initEnv.SUBSUB_AGENT_DIR, home) : join(home, ".subsub", "agent");
	const modelDefault = hadModel ? "keep" : hasProvider(agentDir, "opencode") ? "opencode-go" : "later";
	const models = await io.choose("Models", modelOptions, flags.models ?? modelDefault);
	let googleKey = "";
	if (models === "google-free" && !hasProvider(agentDir, "google")) {
		const url = KEY_PROVIDERS.find((p) => p.id === "google")?.url;
		explain(
			"Free Google key",
			`Open ${url}, sign in with a Google account, and select "Create API key". Copy the key and paste it here. Sub-Sub saves it in ${join(agentDir, "auth.json")}, readable only by you. In the EU, the UK and Switzerland, Google does not use your prompts to improve its products; elsewhere, on the free tier, it may. When a limit is reached, Sub-Sub says so.`,
		);
		googleKey = (await io.ask("Google API key (Enter to add it later with the model button or /login)", "")).trim();
	}

	let custom: CustomProvider | undefined;
	if (models === "custom") {
		explain(
			"Another provider",
			`Give the address of the server (it usually ends in /v1), the API key and the model id. Sub-Sub saves them in ${join(agentDir, "models.json")}, readable only by you, and uses the model in both modes. Your messages go to that server.`,
		);
		custom = {
			name: CUSTOM_DEFAULT_NAME,
			baseUrl: (await io.ask("Server address, e.g. https://llm.example.org/v1", flags["provider-url"] ?? "")).trim(),
			apiKey: (await io.ask("API key (Enter for none, for a local server)", flags["provider-key"] ?? "")).trim(),
			models: [(await io.ask("Model id", flags["provider-model"] ?? "")).trim()],
		};
	}

	// ---- write
	if (move === "yes") {
		applyMoves(moves);
		// In a flat folder every file of Sub-Sub's says what it is, so the moved files get the flat front matter too.
		if (flat) {
			// A file that already has a known subsub kind says what it is: it stays as it is.
			for (const m of moves) {
				const kind = movedKind(basename(m.to));
				if (!kind) continue;
				const text = readFileSync(m.to, "utf8");
				if (subsubKindOf(text) !== undefined) continue;
				writeFileSync(m.to, withFlatProps(text, flatProps(kind, movedDate(m.to), current.noteTypes)));
			}
		}
	}
	if (flat) {
		// No subfolders: the folder itself.
		if (!existsSync(notes)) {
			mkdirSync(notes, { recursive: true });
			created.push(notes);
		}
	} else {
		for (const dir of [notes, ...NOTE_DIRS.map((d) => dirName(notes, d as NoteDir)), dirName(notes, "Zotero")]) {
			if (!existsSync(dir)) {
				mkdirSync(dir, { recursive: true });
				created.push(dir);
			}
		}
	}
	// A flat folder gets the properties of a settings file (type, subsub, date) in the front matter of each copy,
	// and the flat names of the files, links and folders that the template names.
	const copyTemplate = (template: string, target: string) => {
		if (!flat) return copyFileSync(template, target);
		const text = flatSettingsText(readFileSync(template, "utf8"));
		writeFileSync(target, withFlatProps(text, flatProps("settings", localDate(), current.noteTypes)), { flag: "wx" });
	};
	if (tags !== "keep" && STARTER_TAGS[tags] && !existsSync(vocab)) {
		mkdirSync(dirname(vocab), { recursive: true });
		copyTemplate(join(TEMPLATES, "vocabularies", `${tags}.md`), vocab);
		created.push(vocab);
	}
	const rulesTarget = settingsTarget(notes, "rules", style);
	const legacyRules = join(notes, "Systems", SETTINGS_FILES.rules);
	// In a flat folder subsub-agent.md marks the folder as flat, so it is made even when a legacy rules file exists.
	if (!existsSync(rulesTarget) && (flat || !existsSync(legacyRules))) {
		copyTemplate(join(TEMPLATES, "Zotero agent.md"), rulesTarget);
		created.push(rulesTarget);
	}
	const alertsTarget = settingsTarget(notes, "alerts", style);
	const legacyAlerts = join(notes, "Systems", SETTINGS_FILES.alerts);
	const alerts = !existsSync(alertsTarget) && existsSync(legacyAlerts) ? legacyAlerts : alertsTarget;
	mkdirSync(dirname(envFile), { recursive: true });
	const before = existsSync(envFile) ? readFileSync(envFile, "utf8") : "# Settings for the Sub-Sub Zotero servers (zotero-local-mcp). Written by subsub init.\n";
	writeFileSafe(
		envFile,
		upsertEnv(before, { ZOTERO_VAULT: notes, ZOTERO_VOCAB: vocab, ZOTERO_ALERTS: alerts, ZOTERO_CONTACT_EMAIL: email || undefined, BRAVE_API_KEY: brave || undefined }),
		{ private: true }, // the file can hold keys (Brave, NCBI, OpenAlex), also ones added by hand later
	);

	const patch: Record<string, unknown> = {
		profile: undefined,
		userName: userName || undefined,
		about: about || undefined,
		language,
		setup: fmup ? "fmup" : undefined,
		vault: notes,
		envFile,
		libraryChanges: undefined,
		addons: withStarbuck(current.addons, starbuck === "on"),
		usageLog: usage === "on" ? true : undefined,
	};
	// A model per mode; "model" (0.10, one for both) is replaced.
	patch.model = undefined;
	if (models === "keep") patch.models = current.models;
	if (models === "later") patch.models = {};
	if (models === "opencode-go") patch.models = TESTED_MODELS;
	if (models === "google-free") patch.models = FREE_MODELS;
	if (models === "mistral-eu") patch.models = EU_MODELS;
	let keyNote = "";
	if (custom) {
		try {
			const [spec] = saveCustomProvider(agentDir, custom);
			patch.models = { librarian: spec, researcher: spec };
			keyNote = `Saved: the provider ${custom.name}, in ${join(agentDir, "models.json")}`;
		} catch (err) {
			patch.models = current.models;
			keyNote = `The provider was not saved: ${(err as Error).message} Type subsub init again, or choose a model in Sub-Sub.`;
		}
	}
	saveConfig(patch, initEnv);
	if (googleKey) {
		try {
			saveApiKey(agentDir, "google", googleKey);
			keyNote = `Saved: the Google key, in ${join(agentDir, "auth.json")}`;
		} catch (err) {
			keyNote = `The Google key was not saved (${(err as Error).message}). Add it in Sub-Sub with the model button or /login.`;
		}
	} else if (models === "mistral-eu" && !hasProvider(agentDir, "mistral")) {
		keyNote = `No Mistral key yet. Get one at ${KEY_PROVIDERS.find((p) => p.id === "mistral")?.url}, then add it in Sub-Sub with the model button (subsub web) or /login (in the terminal).`;
	} else if (models === "google-free" && !hasProvider(agentDir, "google")) {
		keyNote = "No Google key yet. Add it in Sub-Sub with the model button (subsub web) or /login (in the terminal), with the provider Google Gemini.";
	}

	const zotero = await zoteroReachable(deps.fetch);
	const starbuckNote = starbuck === "on" && deps.prepareStarbuck ? deps.prepareStarbuck(loadConfig(initEnv)) : "";
	io.say("");
	io.say(`Saved: ${configFile}`);
	io.say(`Saved: ${envFile}`);
	for (const c of created) io.say(`Created: ${c}`);
	if (keyNote) io.say(keyNote);
	if (move === "yes") io.say(`Moved: ${moves.length} file(s) into ${notes}`);
	for (const d of leftBehind(from, notes)) io.say(`Not moved: ${d}. If Sub-Sub wrote these notes, move them into ${notes} yourself.`);
	io.say(
		zotero
			? "Zotero: reachable."
			: "Zotero: not reachable. Start Zotero 10, then in Zotero open Settings > Advanced and turn on \"Allow other applications on this computer to communicate with Zotero\".",
	);
	if (starbuck === "on") io.say(starbuckNote || "Reference checks: on. The first start downloads Starbuck.");
	if (fmup) io.say("FMUP / U.Porto: the FMUP model service will come in a later version. Until then, connect a model provider yourself.");
	io.say("Next: type subsub web to open Sub-Sub in your browser (or subsub for the terminal). Connect a model provider with the model button (or /login in the terminal). To check the setup, type subsub doctor.");
	if (tags === "any-field") io.say('The tag list has no topics yet. Before you tag, ask Sub-Sub: "propose topics for my tag list".');
	return { configFile, envFile, notes, created, moved: move === "yes" ? moves.length : 0, zotero };
}

/** The options of subsub init. Each takes a value, except --yes. */
const VALUE_FLAGS = ["name", "about", "language", "folder", "notes", "layout", "move", "setup", "tags", "email", "brave", "starbuck", "usage", "models", "provider-url", "provider-key", "provider-model"];
const SWITCH_FLAGS = ["yes"];

/** `--key value` or `--key=value`. An unknown option, or an option without its value, is an error: it must not become a folder or a key named "true". */
export function parseFlags(args: string[]): Record<string, string> {
	const out: Record<string, string> = {};
	for (let i = 0; i < args.length; i++) {
		const a = args[i];
		if (!a.startsWith("--")) continue;
		const eq = a.indexOf("=");
		const key = eq > 2 ? a.slice(2, eq) : a.slice(2);
		if (SWITCH_FLAGS.includes(key)) {
			out[key] = "true";
			continue;
		}
		if (!VALUE_FLAGS.includes(key)) throw new Error(`unknown option --${key}. The options are: ${[...VALUE_FLAGS, ...SWITCH_FLAGS].map((f) => `--${f}`).join(", ")}.`);
		if (eq > 2) {
			out[key] = a.slice(eq + 1);
			continue;
		}
		const next = args[i + 1];
		if (next === undefined || next.startsWith("--")) throw new Error(`--${key} needs a value, for example --${key} <value> or --${key}=<value>.`);
		out[key] = next;
		i++;
	}
	return out;
}

/** A default that is not one of the choices comes from a wrong option value (for example --tags health). */
function badChoice(question: string, options: Array<{ value: string }>, value: string): Error {
	return new Error(`"${value}" is not a choice for "${question}". Use one of: ${options.map((o) => o.value).join(", ")}.`);
}

function defaultsIO(say: (l: string) => void): InitIO {
	return {
		ask: async (_q, def) => def,
		choose: async (q, options, def) => {
			if (!options.some((o) => o.value === def)) throw badChoice(q, options, def);
			return def;
		},
		say,
	};
}

function terminalIO(): InitIO & { close(): void } {
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	return {
		async ask(q, def) {
			const a = await rl.question(`${q}${def ? ` [${def}]` : ""}: `);
			return a.trim() === "" ? def : a.trim();
		},
		async choose(q, options, def) {
			if (!options.some((o) => o.value === def)) throw badChoice(q, options, def);
			console.log(`\n${q}`);
			options.forEach((o, i) => console.log(`  ${i + 1}. ${o.label}${o.value === def ? "  (default)" : ""}`));
			for (;;) {
				const a = (await rl.question(`Number [${options.findIndex((o) => o.value === def) + 1}]: `)).trim();
				if (a === "") return def;
				const n = Number(a);
				if (Number.isInteger(n) && n >= 1 && n <= options.length) return options[n - 1].value;
				const byName = options.find((o) => o.value === a.toLowerCase());
				if (byName) return byName.value;
				console.log(`Type a number from 1 to ${options.length}.`);
			}
		},
		say: (l) => console.log(l),
		close: () => rl.close(),
	};
}

export async function initMain(args: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
	let flags: Record<string, string>;
	try {
		flags = parseFlags(args);
	} catch (err) {
		console.error(`Sub-Sub init: ${(err as Error).message}`);
		return 1;
	}
	if (!process.stdin.isTTY && flags.yes === undefined) {
		flags.yes = "true";
		console.log("Not a terminal: Sub-Sub takes the default answers (as with --yes).");
	}
	const io = flags.yes ? defaultsIO((l) => console.log(l)) : terminalIO();
	try {
		await runInit(io, flags, env, { prepareStarbuck: (cfg) => {
			// Download Starbuck now, so that the first start of Sub-Sub does not wait for it.
			const c = starbuckCheck(cfg, env, defaultRunner);
			return c.ok ? `Reference checks: on (${c.detail}).` : `Reference checks: on, but ${c.detail}. ${c.fix ?? ""}`.trim();
		} });
		return 0;
	} catch (err) {
		console.error(`Sub-Sub init: ${(err as Error).message}`);
		return 1;
	} finally {
		(io as { close?: () => void }).close?.();
	}
}

/** A path as typed, dragged from Finder (spaces escaped) or copied from Explorer (in quotes). */
export function cleanPath(raw: string): string {
	let p = raw.trim();
	if (p.length > 1 && (p[0] === '"' || p[0] === "'") && p.at(-1) === p[0]) return p.slice(1, -1);
	if (process.platform !== "win32") p = p.replace(/\\([ '"()&])/g, "$1");
	return p;
}
