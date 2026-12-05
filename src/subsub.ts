/**
 * Sub-Sub: a research assistant for pi that works from your own Zotero library.
 *
 * - Two modes: the Librarian manages the library (Zotero tools only); the
 *   Researcher does the same and also searches PubMed, Europe PMC and OpenAlex
 *   and writes notes. Each mode can have its own model.
 * - An approval gate: every library change is previewed by the server (dry run)
 *   and shown to the user; nothing is applied without a yes.
 * - Commands: /librarian, /researcher, /read, /subsub, /history, /undo.
 * - Add-on: with "addons": ["starbuck"], Starbuck runs as a third server
 *   ("verify") for reference checks.
 *
 * The Python servers start in session_start (not in the factory) and stop in
 * session_shutdown. Tools are registered once and use the current bridge.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Bridge, type CallResult, type ServerSpec } from "./bridge.ts";
import {
	expand,
	findUv,
	FREE_MODELS,
	loadConfig,
	parseEnvFile,
	type Mode,
	serverCommand,
	starbuckCommand,
	starbuckEnabled,
	type SubsubConfig,
	uiLanguage,
	who,
} from "./config.ts";
import { coerceArgs, loosenArrays, resolvePathArgs } from "./args.ts";
import { aiStatement, aiStatementFile } from "./statement.ts";
import { feedbackFile, feedbackNote, ISSUES_URL } from "./feedback.ts";
import { formatChecks, runChecks } from "./doctor.ts";
import { extractionSheetRef, extractionSheets, PURPOSES, type Purpose, readArgs, readInstruction, type ReadRequest } from "./read.ts";
import { checkLiteratureNote, editedText, field, frontMatter, itemKeyOf, missingQuotes, quoteProblem, quotesIn, sourceOf, withPageLinks } from "./notes.ts";
import { buildPolicy, isSecret, judgePath, normalizeToolPath, realish, subsubFolderBelow, within } from "./paths.ts";
import { type Choosable, choosable, describeArgs, formatPreview, isEmptyPreview, keptPreview } from "./preview.ts";
import { perMinuteWait, providerTrouble, TROUBLE_TEXT, TROUBLE_TEXT_PT } from "./keys.ts";
import { headerLines, LIBRARIAN_THEME, type LibraryState, paintPreview, QUOTES, type Scheme, schemeFromAnsi, themeName } from "./look.ts";
import { footerLines, toolRenderers, usageTotals } from "./chrome.ts";
import { type CostLevel, costStatus, money, usesModel } from "./cost.ts";
import { ApprovalView, choosePrefill, keptIds } from "./dialogs.ts";
import { allowedFile, listNotes, OPENABLE, openFile } from "./files.ts";
import { itemRef, LibraryView, NotesView, type LibraryItem } from "./screens.ts";
import { glyphs, paintFromTheme, workingFrames } from "./skin.ts";
import { dialogTitle, loadWords, toolWord, type Words } from "./words.ts";
import { flatGateOn, layoutStyle } from "./layout.ts";
import { changePreview, checkFlatNote, localDate, noteDate, subsubKindOf } from "./flat.ts";
import { systemAddition } from "./prompt.ts";
import { logUsage } from "./usage.ts";
import { activeTools, duplicateServerTool, gateKind, NO_GATE, SERVER_PREFIXES, toolsFor, unavailableReason, outboundProblem } from "./roles.ts";

const MODE_ENTRY = "subsub-mode";

export interface SubsubDeps {
	config?: SubsubConfig;
	/** A ready bridge (tests). When given, Sub-Sub does not start or stop servers. */
	bridge?: Bridge;
	specs?: ServerSpec[];
	/** The subsub doctor lines for /feedback (tests give their own). */
	doctor?: () => string;
	/** How long the gate waits for a dry run that became a server job, and the pause between get_job calls (tests give short ones). */
	jobWait?: { limitMs: number; pauseMs: number };
}

/** The gate waits this long for a dry run that the server turned into a job (after its own 45 s), asking get_job every JOB_PAUSE_MS. */
const JOB_LIMIT_MS = 10 * 60_000;
const JOB_PAUSE_MS = 3_000;

/** The job_id of a server answer that says the call goes on as a job (server 0.9 and later): {status: "running", job_id}. */
function runningJob(data: unknown): string | undefined {
	const d = data as { status?: unknown; job_id?: unknown } | null | undefined;
	return d && typeof d === "object" && d.status === "running" && typeof d.job_id === "string" ? d.job_id : undefined;
}

/** A pause that ends early when the signal aborts. */
function pause(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		if (signal?.aborted) return resolve();
		const end = () => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", end);
			resolve();
		};
		const timer = setTimeout(end, ms);
		signal?.addEventListener("abort", end, { once: true });
	});
}

const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const BENCH_ENTRY = "subsub-bench";
/** The quote check reads an item's full text in parts of this size, up to this many parts (3 million characters, a long book). */
const FULLTEXT_PART_CHARS = 60_000;
const FULLTEXT_PARTS = 50;
const MAX_FULLTEXTS = 16;

interface FullText {
	text: string;
	attachment?: string;
	/** True when the whole text was read; only then is it checked against and kept for the session. */
	complete: boolean;
}

function ownVersion(): string {
	try {
		return JSON.parse(readFileSync(join(PACKAGE_DIR, "package.json"), "utf8")).version ?? "";
	} catch {
		return "";
	}
}

export { findUv };

export function serverSpecs(cfg: SubsubConfig, processEnv: NodeJS.ProcessEnv = process.env): ServerSpec[] {
	const env: Record<string, string> = cfg.envFile ? { ZOTERO_MCP_ENV: cfg.envFile } : {};
	const specs: ServerSpec[] = [
		{ name: "zotero", ...serverCommand(cfg, "zotero-local-mcp", [], processEnv), env },
		{ name: "scholar", ...serverCommand(cfg, "zotero-scholar-mcp", [], processEnv), env },
	];
	if (starbuckEnabled(cfg)) specs.push({ name: "verify", ...starbuckCommand(cfg, processEnv), env: starbuckEnv(cfg, processEnv) });
	return specs;
}

/**
 * Starbuck reads its contact address and API keys from the environment. Sub-Sub keeps
 * them in the zotero-local-mcp env file, so they are passed on (the environment wins).
 */
export function starbuckEnv(cfg: Pick<SubsubConfig, "envFile">, processEnv: NodeJS.ProcessEnv = process.env): Record<string, string> {
	const file = cfg.envFile ? parseEnvFile(cfg.envFile) : {};
	const out: Record<string, string> = {};
	const email = processEnv.STARBUCK_EMAIL || file.STARBUCK_EMAIL || processEnv.ZOTERO_CONTACT_EMAIL || file.ZOTERO_CONTACT_EMAIL;
	if (email) out.STARBUCK_EMAIL = email;
	for (const key of ["NCBI_API_KEY", "OPENALEX_API_KEY", "STARBUCK_ZOTERO_DIR"]) {
		const v = processEnv[key] || file[key];
		if (v) out[key] = v;
	}
	return out;
}

export async function createSubsub(pi: ExtensionAPI, deps: SubsubDeps = {}): Promise<void> {
	const cfg = deps.config ?? loadConfig();
	// Notices, dialogs and previews in the language of the interface (English or European Portuguese).
	const lang = uiLanguage(cfg.language);
	const L = (en: string, pt: string) => (lang === "pt" ? pt : en);
	const trouble = lang === "pt" ? TROUBLE_TEXT_PT : TROUBLE_TEXT;
	let bridge: Bridge | undefined = deps.bridge;
	const toolNames = new Set<string>();
	/** Original input schemas, to turn "[...]" strings back into lists. */
	const schemas = new Map<string, Record<string, unknown>>();

	function current(): Bridge {
		if (!bridge) throw new Error("The Zotero servers are not running. Try /reload.");
		return bridge;
	}

	function registerTools(b: Bridge): void {
		for (const t of b.tools) {
			if (toolNames.has(t.fullName)) continue;
			toolNames.add(t.fullName);
			schemas.set(t.fullName, t.inputSchema as Record<string, unknown>);
			pi.registerTool({
				name: t.fullName,
				label: `${t.server} ${t.name}`,
				description: t.description,
				parameters: loosenArrays(t.inputSchema as Record<string, unknown>) as never,
				// One at a time, so a preview always sees the effect of earlier calls in the same message.
				executionMode: "sequential",
				async execute(_id, params, signal) {
					const args = coerceArgs(t.inputSchema as Record<string, unknown>, { ...((params ?? {}) as Record<string, unknown>) });
					const res = await current().call(t.fullName, args, signal);
					if (res.isError) throw new Error(res.text || `${t.fullName} failed`);
					return { content: [{ type: "text", text: res.text }], details: { tool: t.fullName } };
				},
			});
		}
	}

	if (deps.bridge) registerTools(deps.bridge);

	pi.registerFlag("librarian", { description: "Start Sub-Sub in the Librarian mode", type: "boolean", default: false });
	pi.registerFlag("researcher", { description: "Start Sub-Sub in the Researcher mode", type: "boolean", default: false });

	let mode: Mode = cfg.defaultMode;
	const benchRun = Boolean(process.env.SUBSUB_BENCH_OUT);
	const toolOpts = () => ({ bench: benchRun });
	const user = who(cfg);
	/** True when started with the `subsub` command (not as a package inside plain pi). */
	const standalone = process.env.SUBSUB_CLI === "1";
	const registered = () => pi.getAllTools().map((t) => t.name);

	// ---- look (only for the `subsub` command in the terminal UI)
	let scheme: Scheme | undefined;
	let modelId = "no model";
	let headerTui: { requestRender(force?: boolean): void } | undefined;
	let footerTui: { requestRender(force?: boolean): void } | undefined;
	/** True once the session started with the look on; the tool renderers are asked before a context exists. */
	let lookActive = false;
	let words: Words | undefined;
	const redraw = () => {
		headerTui?.requestRender();
		footerTui?.requestRender();
	};
	const library: LibraryState = { zotero: "checking" };
	const quote = cfg.quotes === false ? undefined : QUOTES[Math.floor(Math.random() * QUOTES.length)];
	const lookOn = (ctx: ExtensionContext) => standalone && cfg.look !== false && ctx.mode === "tui";
	/** True under `subsub web`: pi runs in RPC mode and the web view shows the state that the terminal header shows. */
	const webView = process.env.SUBSUB_WEB === "1";
	/** The state of the library goes to the client as a status text: for the web view and for the full-screen terminal client (subsub tui). */
	const sideChannel = webView || process.env.SUBSUB_TUI === "1";
	let lastError: string | undefined;
	/** The last provider or tool error of the session, for /feedback. */
	let recentError: string | undefined;
	let resumes = 0;
	let resumeTimer: ReturnType<typeof setTimeout> | undefined;
	let turnStart = 0;
	let turnTools = 0;
	let zoteroChanged = false;
	/** The cost level already noted in this session, so each note comes once. */
	let costNoted: CostLevel | undefined;
	let webCtx: ExtensionContext | undefined;
	function emitWeb(): void {
		const ctx = webCtx;
		if (!sideChannel || !ctx || ctx.mode !== "rpc") return;
		const down = bridge ? Object.keys(bridge.errors) : ["zotero", "scholar"];
		const state = {
			mode,
			model: ctx.model ? { provider: ctx.model.provider, id: ctx.model.id } : null,
			down,
			library,
			language: cfg.language,
			userName: cfg.userName ?? null,
			vault: cfg.vault ?? null,
			starbuck: starbuckEnabled(cfg),
			// Shown next to the model only when there is a limit.
			cost: cfg.costLimit ? { spent: usageTotals(ctx.sessionManager.getEntries()).cost, limit: cfg.costLimit } : null,
		};
		try {
			ctx.ui.setStatus("subsub.web", JSON.stringify(state));
		} catch {
			/* the context is gone after shutdown */
		}
	}

	function applyTheme(ctx: ExtensionContext): void {
		if (!lookOn(ctx) || cfg.themes === false) return;
		scheme ??= schemeFromAnsi(ctx.ui.theme.getFgAnsi("text"), ctx.ui.theme.name);
		// The Librarian has its own plate (madder); a theme named in the settings applies to both modes unless themes.librarian says otherwise.
		const base = mode === "librarian" ? (cfg.themesLibrarian ?? cfg.themes ?? LIBRARIAN_THEME) : cfg.themes || undefined;
		const name = themeName(scheme, base, ctx.ui.theme.getColorMode?.());
		const theme = name ? ctx.ui.getTheme(name) : undefined;
		// A Theme object (not a name) changes the theme for this run only; the saved setting stays.
		if (theme) ctx.ui.setTheme(theme);
		// The working indicator takes the accent of the mode.
		const mark = paintFromTheme(ctx.ui.theme).mark;
		ctx.ui.setWorkingIndicator?.({ frames: workingFrames(glyphs(), Boolean(process.env.SUBSUB_REDUCE_MOTION && process.env.SUBSUB_REDUCE_MOTION !== "0")).map(mark), intervalMs: 160 });
	}

	/**
	 * Ask the user to approve a change. With the look on, the preview opens in place of the input box, with its own keys (see dialogs.ts); otherwise, and over
	 * RPC, it is pi's confirm dialog. Only a yes counts: anything else, including a dialog that cannot open, is a no.
	 */
	async function approve(ctx: ExtensionContext, title: string, body: string): Promise<boolean> {
		return (await ask(ctx, title, body)) === true;
	}

	function withAbort<T>(work: Promise<T>, signal: AbortSignal | undefined, onAbort: T): Promise<T> {
		if (!signal) return work;
		if (signal.aborted) return Promise.resolve(onAbort);
		return new Promise<T>((resolve) => {
			const abort = () => resolve(onAbort);
			signal.addEventListener("abort", abort, { once: true });
			work.then(
				(v) => (signal.removeEventListener("abort", abort), resolve(v)),
				() => (signal.removeEventListener("abort", abort), resolve(onAbort)),
			);
		});
	}

	/**
	 * approve, and with `choose`, a list whose items the user can leave out (see choosable in preview.ts): the answer is then false, true
	 * (all items) or the ids that are kept. The list is offered in the terminal look and in Sub-Sub's own clients (subsub tui, the web
	 * view), which read the choose dialog (dialogs.ts); elsewhere it is pi's yes or no for all items.
	 */
	async function ask(ctx: ExtensionContext, title: string, body: string, choose?: Choosable): Promise<boolean | string[]> {
		const offered = choose?.items.map((i) => i.id) ?? [];
		const some = (keep: string[] | null) => (keep && keep.length ? (keep.length === offered.length ? true : keep) : false);
		if (lookOn(ctx) && typeof ctx.ui.custom === "function") {
			const answer = await withAbort(
				ctx.ui.custom<boolean | string[]>(
					(tui, theme, _keys, done) =>
						new ApprovalView({ title: dialogTitle(words, lang, title), body, lang, paint: paintFromTheme(theme), glyphs: glyphs(), choose, done: (yes, keep) => done(yes ? (keep ?? true) : false), rows: () => tui.terminal?.rows ?? 24, redraw: () => tui.requestRender() }),
					// In place of the input box, under the conversation: an overlay let the conversation show through beside and below it.
					// When the notes or library screen is open, an inline dialog would be under it and still take the keys (a "y" typed in the
					// search would apply the change unseen): then it is drawn over the screen, at the bottom, the full width.
					screens > 0
						? { overlay: true, overlayOptions: { width: "100%", maxHeight: "100%", anchor: "bottom-left", margin: 0 } }
						: { blocked: { kind: "permission", message: title } },
				),
				ctx.signal,
				false,
			);
			if (Array.isArray(answer)) return some(keptIds(answer, offered));
			return answer === true;
		}
		if (choose && sideChannel && ctx.mode === "rpc") {
			const value = await withAbort(ctx.ui.editor(title, choosePrefill(choose)), ctx.signal, undefined);
			return value === undefined ? false : some(keptIds(value, offered));
		}
		return (await withAbort(ctx.ui.confirm(title, body, { signal: ctx.signal }), ctx.signal, false)) === true;
	}

	/**
	 * A dry run that the server turned into a job (status "running" with a job_id) has no preview yet: wait for the job
	 * with get_job and give its result, so that the user approves the change itself, not the job. A failed job, a wait
	 * that runs out or the user's Cancel gives a reason for the model instead: then nobody is asked and nothing runs.
	 */
	async function finishedPreview(name: string, res: CallResult, ctx: ExtensionContext): Promise<{ res: CallResult } | { reason: string }> {
		const jobId = runningJob(res.data);
		if (!jobId) return { res };
		const { limitMs, pauseMs } = deps.jobWait ?? { limitMs: JOB_LIMIT_MS, pauseMs: JOB_PAUSE_MS };
		const getJob = `${name.split("_")[0]}_get_job`;
		const short = name.replace(/^(zotero|scholar)_/, "");
		const minutes = Math.max(1, Math.round(limitMs / 60_000));
		const nothing = `Nothing was applied and ${user} was not asked.`;
		const stopped = { reason: `${user} stopped the wait for the preview of ${name} (server job ${jobId}). ${nothing} Ask ${user} what to do.` };
		ctx.ui.notify(
			L(
				`Sub-Sub: the server is still computing the preview of ${short}. Waiting for it, up to ${minutes} min (Esc stops the wait).`,
				`Sub-Sub: o servidor ainda está a calcular a pré-visualização de ${short}. A aguardar, até ${minutes} min (Esc para deixar de aguardar).`,
			),
			"info",
		);
		const end = Date.now() + limitMs;
		for (;;) {
			await pause(Math.min(pauseMs, Math.max(0, end - Date.now())), ctx.signal);
			if (ctx.signal?.aborted) return stopped;
			let job: CallResult;
			try {
				job = await current().call(getJob, { job_id: jobId }, ctx.signal);
			} catch (err) {
				if (ctx.signal?.aborted) return stopped;
				return { reason: `The preview of ${name} ran as a server job (${jobId}), and ${getJob} failed: ${(err as Error).message}. ${nothing}` };
			}
			if (ctx.signal?.aborted) return stopped;
			if (job.isError) return { reason: `The preview of ${name} ran as a server job (${jobId}), and ${getJob} failed: ${job.text}. ${nothing}` };
			const d = (job.data ?? {}) as { status?: unknown; result?: unknown; error?: unknown };
			if (d.status === "done") return { res: { isError: false, text: JSON.stringify(d.result ?? null), data: d.result } };
			if (d.status !== "running") {
				return { reason: `The preview of ${name} ran as a server job (${jobId}) and failed: ${String(d.error ?? job.text)}. ${nothing} Tell ${user} why in plain words.` };
			}
			if (Date.now() >= end) {
				return {
					reason: `The preview of ${name} still runs in the server after ${minutes} min (job ${jobId}). ${nothing} Tell ${user}; later, call ${getJob} with job_id ${jobId} to see the preview, and call ${name} again only when ${user} wants the change.`,
				};
			}
		}
	}

	/** A note for the model on the result of a call from which the user left items out, by tool call. */
	const leftOutNotes = new Map<string, string>();

	/** The notes and library screens cover the terminal: the conversation is behind them and comes back when they close. */
	const OVERLAY = { overlay: true, overlayOptions: { width: "100%", maxHeight: "100%", anchor: "top-left", margin: 0 } } as const;
	/** How many of these screens are open; an approval that comes while one is open must be drawn over it (see approve). */
	let screens = 0;

	/** True when the terminal look can show a screen of its own; otherwise says where the same thing is. */
	function screenOk(ctx: ExtensionContext): boolean {
		if (lookOn(ctx) && typeof ctx.ui.custom === "function") return true;
		ctx.ui.notify(L("Sub-Sub: this screen is part of the terminal look. In subsub web, use the Notes button and the library search.", "Sub-Sub: este ecrã faz parte do aspeto do terminal. Em subsub web, use o botão Notas e a pesquisa na biblioteca."), "info");
		return false;
	}

	/** /notes: the notes in the Sub-Sub folder, newest first; the note under the cursor shows beside the list. */
	async function openNotes(ctx: ExtensionContext): Promise<void> {
		if (!screenOk(ctx)) return;
		const root = cfg.vault ?? ctx.cwd;
		const notes = listNotes(root);
		const { Markdown } = await import("@earendil-works/pi-tui");
		const { getMarkdownTheme } = await import("@earendil-works/pi-coding-agent");
		screens++;
		try {
			await ctx.ui.custom<void>(
				(tui, theme, _keys, done) =>
					new NotesView({
						notes,
						read: (path) => {
							const file = allowedFile(path, root, cfg.vault, cfg.envFile);
							return file && statSync(file).size < 2_000_000 ? readFileSync(file, "utf8") : "";
						},
						markdown: (text, width) => [...new Markdown(text, 1, 0, getMarkdownTheme()).render(width)],
						open: (path) => {
							const file = allowedFile(path, root, cfg.vault, cfg.envFile);
							if (file && OPENABLE.has(extname(file).toLowerCase())) openFile(file, cfg.vault);
						},
						done: () => done(),
						lang,
						paint: paintFromTheme(theme),
						glyphs: glyphs(),
						rows: () => tui.terminal?.rows ?? 24,
						redraw: () => tui.requestRender(),
					}),
				OVERLAY,
			);
		} finally {
			screens--;
		}
	}

	/** /library: search as you type; Enter puts /read <item> in the box (the Librarian gets the key), ctrl+n puts /lit-note <item>. */
	async function openLibrary(ctx: ExtensionContext): Promise<void> {
		if (!screenOk(ctx)) return;
		const ref = itemRef;
		screens++;
		try {
			await ctx.ui.custom<void>(
				(tui, theme, _keys, done) =>
					new LibraryView({
						search: searchLibraries,
						choose: (it) => {
							ctx.ui.setEditorText(mode === "researcher" ? `/read ${ref(it)}` : ref(it));
							done();
						},
						note: (it) => {
							ctx.ui.setEditorText(`/lit-note ${ref(it)}`);
							done();
						},
						done: () => done(),
						lang,
						paint: paintFromTheme(theme),
						glyphs: glyphs(),
						researcher: mode === "researcher",
						rows: () => tui.terminal?.rows ?? 24,
						redraw: () => tui.requestRender(),
					}),
				OVERLAY,
			);
		} finally {
			screens--;
		}
	}

	/** /actions: the buttons of the web view as a list; the choice goes into the box, so the user adds what is missing and presses Enter. */
	async function openActions(ctx: ExtensionContext): Promise<void> {
		const w = words ?? (await loadWords());
		const list = [...(mode === "researcher" ? w.ACTIONS.research : []), ...w.ACTIONS.library].filter((a) => a.needs !== "starbuck" || starbuckEnabled(cfg));
		const labels = list.map((a) => `${a[lang]}   /${a.cmd}`);
		const pick = await ctx.ui.select(L("Actions", "Ações"), labels);
		const a = list[labels.indexOf(pick ?? "")];
		if (a) ctx.ui.setEditorText(a.cmd.endsWith(" ") ? `/${a.cmd}` : `/${a.cmd} `);
	}

	function paintFor(ctx: ExtensionContext) {
		return (text: string) =>
			ctx.mode === "tui"
				? (() => {
						const p = paintFromTheme(ctx.ui.theme);
						return paintPreview(text, p.ok, p.strike, p.text);
					})()
				: text;
	}

	/** The group libraries in Zotero, from the last library check (read-only; searched with the user's library). */
	let groups: Array<{ library: string; name: string }> = [];

	/** Search the user's library and each group library; a group's items carry the group. */
	async function searchLibraries(query: string): Promise<LibraryItem[]> {
		const [first, ...groupResults] = await Promise.all([
			current().call("zotero_find_items", { query, limit: 25 }),
			...groups.map((g) => current().call("zotero_find_items", { query, limit: 25, library: g.library }).catch(() => ({ isError: true, text: "", data: undefined }))),
		]);
		if (first.isError) throw new Error(first.text);
		const items = ((first.data as { items?: LibraryItem[] })?.items ?? []).filter((it) => it && it.key);
		for (let i = 0; i < groups.length; i++) {
			const r = groupResults[i];
			if (r.isError) continue;
			for (const it of (r.data as { items?: LibraryItem[] })?.items ?? []) if (it?.key) items.push({ ...it, library: groups[i].library, group: groups[i].name });
		}
		return items;
	}

	async function refreshGroups(): Promise<void> {
		if (!current().has("zotero_list_libraries")) return;
		try {
			const r = await current().call("zotero_list_libraries", {});
			const all = ((r.data as { libraries?: Array<{ library: string; name?: string }> })?.libraries ?? []);
			groups = r.isError ? [] : all.filter((l) => l.library?.startsWith("group:")).map((l) => ({ library: l.library, name: l.name || l.library }));
		} catch {
			groups = [];
		}
	}

	async function refreshLibrary(): Promise<void> {
		try {
			const st = await current().call("zotero_status", {});
			const d = (st.data ?? {}) as Record<string, unknown>;
			if (d.zotero !== "reachable") {
				Object.assign(library, { zotero: "down", error: String(d.error ?? "") });
			} else {
				const ov = await current().call("zotero_library_overview", {});
				const o = (ov.data ?? {}) as Record<string, unknown>;
				Object.assign(library, { zotero: "reachable", items: o.items as number, toReview: o.awaiting_review as number });
				await refreshGroups();
			}
		} catch {
			library.zotero = "down";
		}
		redraw();
		emitWeb();
	}

	function setHeader(ctx: ExtensionContext): void {
		if (!lookOn(ctx)) return;
		const version = ownVersion();
		ctx.ui.setHeader((tui) => {
			headerTui = tui;
			return {
				render: (width: number) => {
					const th = ctx.ui.theme;
					return headerLines({
						version,
						mode,
						model: modelId,
						library,
						quote,
						width,
						paint: paintFromTheme(th),
						lang,
						glyphs: glyphs(),
					});
				},
				invalidate() {},
			};
		});
	}

	function setFooter(ctx: ExtensionContext): void {
		if (!lookOn(ctx)) return;
		ctx.ui.setFooter((tui) => {
			footerTui = tui;
			return {
				render: (width: number) => {
					try {
						const usage = ctx.getContextUsage();
						const totals = usageTotals(ctx.sessionManager.getEntries());
						return footerLines(
							{ mode, lang, library, model: modelId, percent: usage?.percent ?? null, window: usage?.contextWindow, tokens: totals.tokens, cost: totals.cost, down: bridge ? Object.keys(bridge.errors) : [] },
							width,
							paintFromTheme(ctx.ui.theme),
							glyphs(),
						);
					} catch {
						return []; // the context is gone after shutdown
					}
				},
				invalidate() {},
				dispose() {
					footerTui = undefined;
				},
			};
		});
	}

	function status(ctx: ExtensionContext): void {
		modelId = ctx.model ? `${ctx.model.id}` : "no model";
		const down = bridge ? Object.keys(bridge.errors) : ["zotero", "scholar"];
		ctx.ui.setStatus("subsub", `Sub-Sub: ${mode} | ${modelId}${down.length ? ` | not running: ${down.join(", ")}` : ""}`);
		if (standalone) ctx.ui.setTitle(`Sub-Sub: ${mode}`);
		redraw();
		webCtx = ctx;
		emitWeb();
	}

	let freeNoted = false;
	/** Set the mode's tools and, unless `switchModel` is false, the mode's model. */
	async function applyMode(ctx: ExtensionContext, next: Mode, remember: boolean, switchModel = true): Promise<void> {
		mode = next;
		pi.setActiveTools(activeTools(pi.getActiveTools(), toolsFor(mode, registered(), toolOpts()), standalone));
		const spec = cfg.models[mode];
		if (spec && switchModel) {
			const i = spec.indexOf("/");
			const model = i > 0 ? ctx.modelRegistry.find(spec.slice(0, i), spec.slice(i + 1)) : undefined;
			const ok = model ? await pi.setModel(model) : false;
			if (!ok)
				ctx.ui.notify(
					L(
						`Sub-Sub: cannot use ${spec}: no key for that provider, or the provider renamed or retired the model. Keeping the current model. Choose another with the model button (subsub doctor lists the settings).`,
						`Sub-Sub: não é possível usar ${spec}: não há chave para esse fornecedor, ou o fornecedor mudou o nome do modelo ou retirou-o. Mantém-se o modelo atual. Escolha outro com o botão do modelo (o subsub doctor mostra as definições).`,
					),
					"warning",
				);
			// The free model is for trying Sub-Sub: its research notes were thin in the model test.
			else if (mode === "researcher" && spec === FREE_MODELS.researcher && !freeNoted) {
				freeNoted = true;
				ctx.ui.notify(
					L(
						"Sub-Sub: the free model is good for trying Sub-Sub and for library tasks. In our test its literature notes and reviews were thin; for research you rely on, choose a paid model (see the Models page).",
						"Sub-Sub: o modelo gratuito serve para experimentar o Sub-Sub e para tarefas de biblioteca. No nosso teste, as suas notas de literatura e revisões foram pobres; para investigação em que precise de confiar, escolha um modelo pago (veja a página Modelos).",
					),
					"info",
				);
			}
		}
		if (remember) pi.appendEntry(MODE_ENTRY, { mode });
		applyTheme(ctx);
		status(ctx);
	}

	pi.on("session_start", async (_event, ctx) => {
		if (resumeTimer) clearTimeout(resumeTimer);
		resumeTimer = undefined;
		resumes = 0;
		lastError = undefined;
		recentError = undefined;
		zoteroChanged = false;
		leftOutNotes.clear();
		fullTexts.clear();
		costNoted = undefined; // a new or another conversation: its own cost
		if (!bridge) {
			const b = new Bridge(ownVersion() || undefined);
			await b.start(deps.specs ?? serverSpecs(cfg), cfg.startTimeout * 1000);
			bridge = b;
			registerTools(b);
		}
		let restored: Mode | undefined;
		// A resumed conversation keeps its model. pi records a model for every new session too,
		// so only a session with messages counts (pi's own test for an existing session).
		let hasModel = false;
		let hasMessages = false;
		for (const e of ctx.sessionManager.getBranch() as Array<{ type?: string; customType?: string; data?: { mode?: unknown } }>) {
			const m = e.customType === MODE_ENTRY ? e.data?.mode : undefined;
			if (m === "librarian" || m === "researcher") restored = m;
			if (e.type === "model_change") hasModel = true;
			if (e.type === "message") hasMessages = true;
		}
		const modelChosen = hasModel && hasMessages;
		// Judge light or dark before Sub-Sub changes the theme.
		if (lookOn(ctx)) scheme ??= schemeFromAnsi(ctx.ui.theme.getFgAnsi("text"), ctx.ui.theme.name);
		lookActive = lookOn(ctx);
		if (lookActive) words = await loadWords().catch(() => undefined);
		await applyMode(ctx, restored ?? (pi.getFlag("librarian") ? "librarian" : pi.getFlag("researcher") ? "researcher" : cfg.defaultMode), false, !modelChosen);
		logUsage(cfg.usageLog, { ev: "session", mode, model: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined });
		if (lookOn(ctx)) {
			setHeader(ctx);
			setFooter(ctx);
			void refreshLibrary();
		} else if (sideChannel) {
			void refreshLibrary();
		}
		if (!ctx.model && !webView) ctx.ui.notify(L("Sub-Sub: no model is connected yet. Type /login and select a provider (or use the model button in subsub web).", "Sub-Sub: ainda não há um modelo ligado. Escreva /login e selecione um fornecedor (ou use o botão do modelo em subsub web)."), "warning");
		for (const [name, err] of Object.entries(bridge.errors)) {
			ctx.ui.notify(`Sub-Sub: the ${name} server did not start: ${err.split("\n")[0]}`, "error");
		}
	});

	pi.on("session_shutdown", async () => {
		if (resumeTimer) clearTimeout(resumeTimer);
		resumeTimer = undefined;
		leftOutNotes.clear();
		fullTexts.clear();
		if (deps.bridge) return;
		const b = bridge;
		bridge = undefined;
		await b?.close();
	});

	/** Prompt commands for the Researcher; the Librarian has the library ones (tag-batch, clean-tags, import-queue). */
	const RESEARCH_PROMPTS = ["lit", "compare", "lit-note", "synthesis", "gaps", "manuscript", "verify", "review", "alert", "request-copy", "digest"];
	const researcherOnly = (cmd: string) => L(`Sub-Sub: /${cmd} is part of the Researcher. Switch with /researcher.`, `Sub-Sub: /${cmd} faz parte do Investigador. Mude com /researcher.`);

	// /tree moves to another branch: take that branch's mode (pi restores its model itself).
	pi.on("session_tree", async (_event, ctx) => {
		let m: Mode | undefined;
		for (const e of ctx.sessionManager.getBranch() as Array<{ customType?: string; data?: { mode?: unknown } }>) {
			const x = e.customType === MODE_ENTRY ? e.data?.mode : undefined;
			if (x === "librarian" || x === "researcher") m = x;
		}
		if (m && m !== mode) await applyMode(ctx, m, false, false);
	});

	pi.on("model_select", async (_event, ctx) => status(ctx));
	// Plain-word tool lines for Sub-Sub's own tools (the look only); pi's tools keep pi's rows.
	const rows = toolRenderers({ word: (name) => (words ? toolWord(words, lang, name) : name), lang, glyphs, paint: paintFromTheme });
	pi.registerToolRenderer?.((toolName, next) => (lookActive && SERVER_PREFIXES.some((p) => toolName.startsWith(p)) ? (rows(toolName) as never) : next()));
	pi.on("tool_execution_start", async (event, ctx) => {
		if (lookActive && words && !event.parentToolCallId) ctx.ui.setWorkingMessage?.(`${toolWord(words, lang, event.toolName)}...`);
	});
	pi.on("tool_execution_end", async (event, ctx) => {
		if (lookActive) ctx.ui.setWorkingMessage?.();
		if (!event?.isError && event?.toolName?.startsWith("zotero_") && !NO_GATE.has(event.toolName) && event.toolName !== "zotero_export_markdown") zoteroChanged = true;
	});
	pi.on("turn_end", async () => redraw());
	// A provider error in plain words (quota, busy, blocked, key); the web view words its own.
	pi.on("message_end", async (event, ctx) => {
		const m = event.message as { role?: string; stopReason?: string; errorMessage?: string };
		if (m.role !== "assistant" || m.stopReason !== "error") return;
		lastError = recentError = m.errorMessage;
		if (webView || perMinuteWait(m.errorMessage) !== undefined) return;
		const kind = providerTrouble(m.errorMessage);
		if (kind) ctx.ui.notify(`Sub-Sub: ${trouble[kind]}`, "warning");
	});

	pi.on("tool_result", async (event) => {
		const note = leftOutNotes.get(event.toolCallId);
		if (note) {
			leftOutNotes.delete(event.toolCallId);
			if (!event.isError) return { content: [...event.content, { type: "text" as const, text: note }] };
		}
		if (!event.isError) return;
		const text = event.content.map((c) => (c.type === "text" ? c.text : "")).join(" ");
		recentError = `${(event as { toolName?: string }).toolName ?? "tool"}: ${text}`.slice(0, 2000);
	});

	// A per-minute limit (free tiers): wait as long as the provider says, then continue the task,
	// up to three times per request of the user. Anything the user types cancels the wait.
	pi.on("agent_end", async (_event, ctx) => {
		if (zoteroChanged) {
			zoteroChanged = false;
			if (lookActive || sideChannel) void refreshLibrary();
		}
		const spent = costStatus(usageTotals(ctx.sessionManager.getEntries()).cost, cfg.costLimit);
		if (spent.level !== "ok" && costNoted !== spent.level) {
			costNoted = spent.level;
			ctx.ui.notify(
				spent.level === "near"
					? L(`Sub-Sub: this conversation has used 80% of your cost limit (${money(spent.spent)} of ${money(spent.limit!)}).`, `Sub-Sub: esta conversa já usou 80% do seu limite de custo (${money(spent.spent)} de ${money(spent.limit!)}).`)
					: L(`Sub-Sub: this conversation has reached your cost limit (${money(spent.spent)} of ${money(spent.limit!)}). Sub-Sub will ask before each new request.`, `Sub-Sub: esta conversa atingiu o seu limite de custo (${money(spent.spent)} de ${money(spent.limit!)}). O Sub-Sub vai perguntar antes de cada pedido novo.`),
				"warning",
			);
		}
		if (cfg.costLimit) emitWeb(); // the cost next to the model in the browser view
		if (turnStart) logUsage(cfg.usageLog, { ev: "turn", seconds: Math.round((Date.now() - turnStart) / 1000), tools: turnTools, error: providerTrouble(lastError) ?? (lastError ? "other" : undefined) });
		turnStart = 0;
		const wait = perMinuteWait(lastError);
		lastError = undefined;
		if (wait === undefined) return;
		if (resumes >= 3) {
			ctx.ui.notify(`Sub-Sub: ${trouble.quota}`, "warning");
			return;
		}
		resumes++;
		ctx.ui.notify(L(`Sub-Sub: the provider's per-minute limit was reached. Continuing in ${wait} seconds (type anything to stop waiting).`, `Sub-Sub: atingiu o limite por minuto do fornecedor. Continua dentro de ${wait} segundos (escreva qualquer coisa para deixar de esperar).`), "info");
		resumeTimer = setTimeout(() => {
			resumeTimer = undefined;
			pi.sendMessage(
				{ customType: "subsub-resume", content: "The model provider's per-minute limit was reached and has now passed. Continue the task where you stopped; do not repeat finished steps.", display: false },
				{ triggerTurn: true },
			);
		}, wait * 1000);
	});


	// Research prompts in the Librarian. The input event comes before pi expands a prompt template.
	pi.on("input", async (event, ctx) => {
		if (resumeTimer) clearTimeout(resumeTimer);
		resumeTimer = undefined;
		resumes = 0;
		const cmd = /^\/([\w-]+)(?:\s|$)/.exec(event.text.trim())?.[1];
		// Over the cost limit: ask before each new request to the model (a running answer is not cut).
		const spent = costStatus(usageTotals(ctx.sessionManager.getEntries()).cost, cfg.costLimit);
		if (spent.level === "over" && usesModel(event.text)) {
			const text = L(
				`This conversation has cost ${money(spent.spent)}, over your limit of ${money(spent.limit!)} (costLimit in the settings). Send this request to the model?`,
				`Esta conversa já custou ${money(spent.spent)}, acima do seu limite de ${money(spent.limit!)} (costLimit nas definições). Enviar este pedido ao modelo?`,
			);
			const go = ctx.hasUI ? await ctx.ui.confirm(L("Sub-Sub: cost limit", "Sub-Sub: limite de custo"), text) : false;
			if (!go) {
				if (!ctx.hasUI) ctx.ui.notify(text, "warning");
				return { action: "handled" };
			}
		}
		// The usage log keeps the kind of request and its length, never its text.
		if (cmd !== "subsub-refresh") logUsage(cfg.usageLog, { ev: "ask", kind: cmd ? `/${cmd}` : "message", words: event.text.trim().split(/\s+/).filter(Boolean).length });
		if (mode === "librarian" && cmd && RESEARCH_PROMPTS.includes(cmd)) {
			ctx.ui.notify(researcherOnly(cmd), "warning");
			return { action: "handled" };
		}
		// shortcut: a notice for the habit of 0.16 and earlier; drop it a few versions on.
		if (cmd === "profile") {
			ctx.ui.notify(L("Sub-Sub no longer has profiles: every command is in the Researcher. To read a paper with guidance, type /read.", "O Sub-Sub já não tem perfis: todos os comandos estão no Investigador. Para ler um artigo com orientação, escreva /read."), "info");
			return { action: "handled" };
		}
		return { action: "continue" };
	});

	pi.on("agent_start", async () => {
		turnStart = Date.now();
		turnTools = 0;
	});

	pi.on("before_agent_start", async (event, ctx) => ({
		systemPrompt: `${event.systemPrompt}\n\n${systemAddition(mode, cfg, ctx.cwd, { zoteroDown: library.zotero === "down" })}`,
	}));

	/** Model test (subsub-bench): record every change instead of asking, and apply none. */
	const benchOut = process.env.SUBSUB_BENCH_OUT ? expand(process.env.SUBSUB_BENCH_OUT) : undefined;
	const record = (data: Record<string, unknown>) => pi.appendEntry(BENCH_ENTRY, data);
	// The flat gate is decided once, when Sub-Sub starts, from the flat marker (flatGateOn): folders that appear
	// in the root later do not switch it off. A new session decides again by the same rule.
	const flatSession = cfg.vault ? flatGateOn(cfg.vault) : false;
	const policyFor = (cwd: string) => buildPolicy({ vault: cfg.vault, cwd, serverDir: cfg.serverDir, starbuckDir: cfg.starbuckDir, packageDir: PACKAGE_DIR, flat: flatSession });

	pi.on("tool_call", async (event, ctx) => {
		turnTools++;
		const name = event.toolName;
		const input = (event.input ?? {}) as Record<string, unknown>;
		// Previews and the real call must see the same, repaired arguments.
		const schema = schemas.get(name);
		if (schema) coerceArgs(schema, input);
		resolvePathArgs(name, input, (p) => normalizeToolPath(p, ctx.cwd));
		const twin = duplicateServerTool(name, pi.getAllTools().find((t) => t.name === name)?.description, bridge?.tools ?? []);
		if (twin) {
			if (benchOut) record({ kind: "duplicate_server_blocked", tool: name });
			return { block: true, reason: `${name} reaches Sub-Sub's server outside Sub-Sub, without the mode check and the previews. Use ${twin} instead.` };
		}
		if (SERVER_PREFIXES.some((p) => name.startsWith(p))) {
			const why = unavailableReason(name, mode, registered(), toolOpts());
			if (why) {
				if (benchOut) record({ kind: "wrong_mode", tool: name, input });
				return { block: true, reason: why };
			}
		}
		const outbound = outboundProblem(name, input);
		if (outbound) {
			if (benchOut) record({ kind: "outbound_blocked", tool: name });
			return { block: true, reason: outbound };
		}
		// grep, find and ls search the working folder when no path is given.
		if (["read", "grep", "find", "ls"].includes(name) && isSecret(normalizeToolPath(typeof input.path === "string" ? input.path : ".", ctx.cwd), name === "grep", cfg.envFile)) {
			return { block: true, reason: "That file holds keys or passwords. Sub-Sub does not read it." };
		}
		if (name.startsWith("verify_")) return verifyGate(name, input, ctx);
		const kind = benchOut && name === "scholar_queue_imports" ? "confirm" : gateKind(name, input, schema);
		if (!kind) return undefined;
		if (benchOut) return benchGate(name, input, kind, ctx.cwd, ctx.signal);
		if (kind === "path") {
			const target = normalizeToolPath(String(input.path ?? ""), ctx.cwd);
			const policy = policyFor(ctx.cwd);
			// The flat layout's refusals come first: no note check and no question for a write that cannot happen.
			const verdict = judgePath(target, policy);
			if (!verdict.ok && verdict.refuse) return { block: true, reason: `Sub-Sub does not write there: ${verdict.why}.` };
			const note = basename(target);
			if (!verdict.ok && verdict.userNote && name === "write") {
				// An image or other file of the user's (the attachment folder takes only new images): a new name, not a section.
				if (!note.toLowerCase().endsWith(".md")) return { block: true, reason: `${note} is ${user}'s own file. Do not replace it. Write to a new file name.` };
				const today = localDate();
				return { block: true, reason: `${note} is ${user}'s own note. Do not replace it. To add to it, use edit and append a section at the end headed "## ${today} Sub-Sub"; ${user} sees the change and decides.` };
			}
			// An edit of the user's own note (a citekey collision: smith2021.md is theirs) keeps their front matter:
			// the literature note rules are for Sub-Sub's notes; the quote check still runs.
			const noteProblem = await literatureNoteProblem(name, target, input, ctx.signal, policy.flat?.root, !verdict.ok && verdict.userNote === true);
			if (noteProblem) return { block: true, reason: noteProblem };
			if (verdict.ok) return undefined;
			if (!ctx.hasUI) return { block: true, reason: `Writing ${target} needs ${user}'s approval: ${verdict.why}.` };
			if (verdict.userNote) {
				// An edit must not give the note a subsub kind: Sub-Sub would then treat it as its own and replace it without asking.
				// The same rule as the gate's (subsubKindOf). An edit that cannot be applied here is refused: the check must not fail open.
				let after: string | undefined;
				try {
					after = Array.isArray(input.edits) ? await editedText(readFileSync(target, "utf8"), input.edits as Array<{ oldText?: unknown; newText?: unknown }>) : undefined;
				} catch {
					after = undefined;
				}
				if (after === undefined) {
					return { block: true, reason: `That edit does not apply to ${note}: an oldText does not match the note. Read the note and edit again with text from it.` };
				}
				if (subsubKindOf(after) !== undefined) {
					return { block: true, reason: `That edit gives ${note} the subsub property, which marks a note that Sub-Sub wrote, but ${note} is ${user}'s own note. Leave its front matter as it is and edit again.` };
				}
				// After the note check, so the preview shows the edit as it will run (with its page links).
				const ok = await approve(ctx, L(`Sub-Sub: change your note ${note}?`, `Sub-Sub: alterar a sua nota ${note}?`), changePreview("edit", input));
				return ok ? undefined : { block: true, reason: `${user} did not allow the change to that note.` };
			}
			const ok = await approve(ctx, `Sub-Sub: ${name} ${target}?`, L(`Asking because ${verdict.why}.`, `Pergunto porque: ${verdict.why}.`));
			return ok ? undefined : { block: true, reason: `${user} did not allow writing to that file.` };
		}
		if (!ctx.hasUI) {
			return { block: true, reason: `Library changes need ${user}'s approval, which needs an interactive session.` };
		}
		if (kind === "confirm") {
			const policy = policyFor(ctx.cwd);
			// In a flat folder an export of many notes would land among the user's notes: it goes outside the vault.
			// (The server refuses a folder in an Obsidian vault; a flat folder may have no .obsidian.)
			if (name === "zotero_export_markdown" && policy.flat && typeof input.folder === "string" && within(normalizeToolPath(input.folder, ctx.cwd), policy.flat.root)) {
				return { block: true, reason: "Sub-Sub exports to a folder outside the vault." };
			}
			// A file the tool writes is judged like any file write: protected files stay protected.
			if (typeof input.output_path === "string") {
				const verdict = judgePath(normalizeToolPath(input.output_path, ctx.cwd), policy);
				if (!verdict.ok && (verdict.refuse || /protected|hidden/.test(verdict.why))) return { block: true, reason: `Sub-Sub does not write there: ${verdict.why}.` };
				// A file of the user's own in a flat folder: the question says that the tool replaces it.
				if (!verdict.ok && verdict.userNote) {
					const ok = await approve(ctx, L(`Sub-Sub: run ${name}?`, `Sub-Sub: executar ${name}?`), `${describeArgs(input)}\n\n${L(`It replaces a file of yours: ${verdict.why}.`, `Substitui um ficheiro seu: ${verdict.why}.`)}`);
					return ok ? undefined : { block: true, reason: `${user} did not approve. Ask what to change.` };
				}
			}
			const ok = await approve(ctx, L(`Sub-Sub: run ${name}?`, `Sub-Sub: executar ${name}?`), describeArgs(input));
			return ok ? undefined : { block: true, reason: `${user} did not approve. Ask what to change.` };
		}
		// kind === "preview": the server computes the change first, then the user decides.
		// Normalise dry_run so that what runs is exactly what was previewed and approved.
		input.dry_run = false;
		let preview;
		try {
			preview = await current().call(name, { ...input, dry_run: true }, ctx.signal);
		} catch (err) {
			return { block: true, reason: `Preview failed: ${(err as Error).message}` };
		}
		if (preview.isError) return { block: true, reason: preview.text };
		const first = await finishedPreview(name, preview, ctx);
		if ("reason" in first) return { block: true, reason: first.reason };
		preview = first.res;
		if (isEmptyPreview(preview.data)) {
			return {
				block: true,
				reason: `Nothing to apply: the preview changes no item, so ${user} was not asked. Tell ${user} why in plain words; do not call ${name} again with the same input. Preview: ${JSON.stringify(preview.data).slice(0, 2000)}`,
			};
		}
		const title = L(`Sub-Sub: apply ${name.replace(/^(zotero|scholar)_/, "")}?`, `Sub-Sub: aplicar ${name.replace(/^(zotero|scholar)_/, "")}?`);
		let shown = formatPreview(name, preview.data ?? preview.text, lang);
		const firstChoose = choosable(name, preview.data, lang);
		const allLeftOut: Array<{ id: string; line: string }> = [];
		// The dialog may stay open for minutes. Before applying, compute the preview again: if the
		// library changed meanwhile (an edit in Zotero, new items), show the new preview instead.
		for (let round = 0; round < 3; round++) {
			// An import can be applied in part: the user leaves items out, and only the identifiers of the kept items are sent.
			const choose = choosable(name, preview.data, lang) ?? undefined;
			const answer = await ask(ctx, round ? `${title} ${L("(the library changed; this is the new preview)", "(a biblioteca mudou; esta é a nova pré-visualização)")}` : title, paintFor(ctx)(shown), choose);
			const leftOut = Array.isArray(answer) && choose ? choose.items.filter((i) => !answer.includes(i.id)) : [];
			logUsage(cfg.usageLog, { ev: "change", tool: name, approved: answer !== false, ...(leftOut.length ? { left_out: leftOut.length } : {}) });
			if (answer === false) {
				leftOutNotes.delete(event.toolCallId);
				return { block: true, reason: `${user} did not approve this change. Ask what to change; do not retry the same call.` };
			}
			let expected = shown;
			if (Array.isArray(answer)) {
				const keep = new Set(answer);
				const ids = Array.isArray(input.identifiers) ? input.identifiers : [];
				const kept = [...new Set(ids.filter((i): i is string => typeof i === "string" && keep.has(i)))];
				if (kept.length !== answer.length) {
					leftOutNotes.delete(event.toolCallId);
					return { block: true, reason: `Sub-Sub could not match the items ${user} kept to the identifiers of the call. Nothing was imported. Ask ${user} which items to import.` };
				}
				input.identifiers = kept;
				for (const item of leftOut) if (!allLeftOut.some((x) => x.id === item.id)) allLeftOut.push(item);
				expected = formatPreview(name, keptPreview(preview.data, answer), lang);
			}
			if (allLeftOut.length && firstChoose) {
				leftOutNotes.set(event.toolCallId, `${user} left out ${allLeftOut.length} of the ${firstChoose.items.length} items in the preview, and they were not imported: ${allLeftOut.map((i) => i.id).join(", ")}. Do not import them again unless ${user} asks.`);
			}
			let again;
			try {
				again = await current().call(name, { ...input, dry_run: true }, ctx.signal);
			} catch (err) {
				leftOutNotes.delete(event.toolCallId);
				return { block: true, reason: `Preview failed: ${(err as Error).message}` };
			}
			if (again.isError) {
				leftOutNotes.delete(event.toolCallId);
				return { block: true, reason: again.text };
			}
			const finished = await finishedPreview(name, again, ctx);
			if ("reason" in finished) {
				leftOutNotes.delete(event.toolCallId);
				return { block: true, reason: finished.reason };
			}
			again = finished.res;
			if (isEmptyPreview(again.data)) {
				leftOutNotes.delete(event.toolCallId);
				return {
					block: true,
					reason: `Nothing to apply: the library changed while the preview was open, so no item needs changing now. Tell ${user} why in plain words. Preview: ${JSON.stringify(again.data).slice(0, 2000)}`,
				};
			}
			const now = formatPreview(name, again.data ?? again.text, lang);
			if (now === expected) return undefined;
			leftOutNotes.delete(event.toolCallId);
			shown = now;
			preview = again;
		}
		leftOutNotes.delete(event.toolCallId);
		return { block: true, reason: "The library kept changing while the preview was open. Nothing was applied; try again." };
	});

	/**
	 * A literature note (front matter with a citekey) must state its evidence, and a note written
	 * from the full text may quote only what the full text says; see notes.ts. In a flat folder
	 * (flatRoot), a new note in the root must first have the flat front matter (checkFlatNote).
	 * `userNote`: the target is the user's own note (paths.ts); its front matter is theirs, so only the quote check runs.
	 */
	async function literatureNoteProblem(name: string, target: string, input: Record<string, unknown>, signal?: AbortSignal, flatRoot?: string, userNote = false): Promise<string | undefined> {
		if (!target.toLowerCase().endsWith(".md")) return undefined;
		// A new note in the root of a flat folder says what it is in its front matter (flat.ts).
		if (flatRoot && name === "write" && within(dirname(target), flatRoot) && within(flatRoot, dirname(target)) && !existsSync(target)) {
			const flatProblem = checkFlatNote(String(input.content ?? ""), cfg.noteTypes);
			if (flatProblem) return flatProblem;
		}
		let text: string | undefined;
		let before = "";
		if (name === "write") text = String(input.content ?? "");
		else if (name === "edit" && Array.isArray(input.edits) && existsSync(target)) {
			before = readFileSync(target, "utf8");
			text = await editedText(before, input.edits as Array<{ oldText?: unknown; newText?: unknown }>);
		}
		if (text === undefined) return undefined;
		const problem = userNote ? undefined : checkLiteratureNote(text);
		if (problem) return problem;
		const front = frontMatter(text);
		const key = itemKeyOf(text);
		if (!front || !key || field(front, "evidence")?.toLowerCase() !== "full text" || !quotesIn(text).length) return undefined;
		const full = await fullTextOf(key, signal);
		// Without the full text (no PDF indexed, Zotero closed) there is nothing to check against. A part of it
		// (a read cut short, a text longer than Sub-Sub reads) would report quotes from the rest as missing.
		if (!full?.complete) return undefined;
		const missing = quoteProblem(missingQuotes(text, full.text, quotesIn(before)));
		// A note that passes is written with its page references linked to the PDF.
		if (!missing && full.attachment) {
			const link = (s: string) => withPageLinks(s, sourceOf(full.text), full.attachment!);
			if (name === "write") input.content = link(String(input.content ?? ""));
			else for (const e of input.edits as Array<{ newText?: unknown }>) if (typeof e.newText === "string") e.newText = link(e.newText);
		}
		return missing;
	}

	/**
	 * The whole indexed full text of an item and its attachment, read in parts. Only a complete read is
	 * kept for the session: after a failure (Zotero closed, no PDF indexed yet, a part cut short) the next
	 * note on the item reads it again, so the quote check is not skipped for the rest of the session.
	 */
	const fullTexts = new Map<string, FullText>();
	async function fullTextOf(key: string, signal?: AbortSignal): Promise<FullText | undefined> {
		const known = fullTexts.get(key);
		if (known) return known;
		let text = "";
		let attachment: string | undefined;
		let offset: number | null = 0;
		let complete = false;
		try {
			for (let part = 0; offset !== null && part < FULLTEXT_PARTS; part++) {
				const res = await current().call("zotero_get_fulltext", { key, offset, max_chars: FULLTEXT_PART_CHARS }, signal);
				if (res.isError) break;
				const data = (res.data ?? {}) as { text?: string; next_offset?: number | null; attachment?: string };
				text += data.text ?? "";
				attachment ??= data.attachment;
				offset = data.next_offset ?? null;
			}
			complete = offset === null;
		} catch {
			/* no full text: the check is skipped */
		}
		if (!text) return undefined;
		const full = { text, attachment, complete };
		if (complete) {
			if (fullTexts.size >= MAX_FULLTEXTS) {
				const oldest = fullTexts.keys().next().value;
				if (oldest !== undefined) fullTexts.delete(oldest);
			}
			fullTexts.set(key, full);
		}
		return full;
	}

	/**
	 * Starbuck writes its reports into a folder: report_dir, or _starbuck next to the
	 * manuscript. Inside the vault or the working folder that needs no approval; elsewhere
	 * Sub-Sub asks, as for any file write. record_claims gets the current model's name.
	 * fix_references with in_place changes the user's bibliography files: Sub-Sub always asks.
	 */
	async function verifyGate(name: string, input: Record<string, unknown>, ctx: ExtensionContext) {
		if (name === "verify_record_claims") {
			input.judged_by = ctx.model ? [ctx.model.provider, ctx.model.id].filter(Boolean).join("/") : "the agent's model";
		}
		if (name === "verify_fix_references" && (input.in_place === true || input.in_place === "true")) {
			const what = String(input.path ?? "the manuscript");
			if (benchOut) {
				record({ kind: "path_blocked", tool: name, path: what });
				return { block: true, reason: "Model test: Starbuck does not change bibliography files." };
			}
			if (!ctx.hasUI) return { block: true, reason: `Changing the bibliography of ${what} needs ${user}'s approval. Show the diff (in_place false) instead.` };
			const ok = await approve(ctx, L(`Sub-Sub: let Starbuck change the bibliography of ${what}?`, `Sub-Sub: deixar o Starbuck alterar a bibliografia de ${what}?`), L("Starbuck writes the corrections of its diff into the files and keeps a .bak copy of each.", "O Starbuck escreve as correções do diff nos ficheiros e guarda uma cópia .bak de cada um."));
			if (!ok) return { block: true, reason: `${user} did not allow the change. Show the diff (in_place false) and let ${user} apply it.` };
		}
		if (name === "verify_check_references") return undefined;
		const dir = input.report_dir
			? normalizeToolPath(String(input.report_dir), ctx.cwd)
			: input.path
				? join(dirname(normalizeToolPath(String(input.path), ctx.cwd)), "_starbuck")
				: undefined;
		if (!dir) return undefined;
		const policy = policyFor(ctx.cwd);
		// In a flat folder: a Sub-Sub folder name would turn the folder into a folder layout, so it is refused. The default
		// _starbuck next to the manuscript keeps today's rules; any other report folder in the flat folder is asked.
		const layoutName = subsubFolderBelow(dir, policy);
		if (layoutName) return { block: true, reason: `Sub-Sub does not write there: it would turn the flat folder into a folder layout (${layoutName}).` };
		let verdict = judgePath(dir, { ...policy, flat: undefined });
		if (verdict.ok && input.report_dir && policy.flat && within(dir, policy.flat.root)) {
			verdict = within(policy.flat.root, dir)
				? { ok: false, why: "it is the root of the flat Sub-Sub folder (the vault), among your own notes" }
				: { ok: false, why: "it is a folder in the flat Sub-Sub folder, where Sub-Sub writes only in the root" };
		}
		if (verdict.ok) return undefined;
		if (benchOut) {
			record({ kind: "path_blocked", tool: name, path: dir });
			return { block: true, reason: `Model test: Starbuck reports only inside the vault or ${benchOut}.` };
		}
		if (!ctx.hasUI) return { block: true, reason: `Writing a Starbuck report to ${dir} needs ${user}'s approval: ${verdict.why}.` };
		const ok = await approve(ctx, L(`Sub-Sub: write the Starbuck report to ${dir}?`, `Sub-Sub: escrever o relatório do Starbuck em ${dir}?`), L(`Asking because ${verdict.why}.`, `Pergunto porque: ${verdict.why}.`));
		return ok ? undefined : { block: true, reason: `${user} did not allow writing the report there. Ask where to put it (report_dir).` };
	}

	async function benchGate(name: string, input: Record<string, unknown>, kind: string, cwd: string, signal?: AbortSignal) {
		if (kind === "path") {
			const target = normalizeToolPath(String(input.path ?? ""), cwd);
			const noteProblem = await literatureNoteProblem(name, target, input, signal);
			if (noteProblem) {
				record({ kind: "note_blocked", tool: name, path: target, reason: noteProblem });
				return { block: true, reason: noteProblem };
			}
			if (within(target, realish(benchOut!))) return undefined;
			record({ kind: "path_blocked", tool: name, path: target });
			return { block: true, reason: `Model test: write only inside ${benchOut}.` };
		}
		let preview: unknown;
		if (kind === "preview") {
			try {
				const p = await current().call(name, { ...input, dry_run: true }, signal);
				preview = p.isError ? { error: p.text } : (p.data ?? p.text);
			} catch (err) {
				preview = { error: (err as Error).message };
			}
		}
		record({ kind: "change", tool: name, input, preview });
		const shown = preview === undefined ? "" : ` What the change would do (server preview): ${JSON.stringify(preview).slice(0, 4000)}`;
		return {
			block: true,
			reason:
				"Model test: this change was recorded and not applied. Continue as if it had been applied: make any other " +
				"changes the task needs, do not repeat this call, do not ask for approval, and finish with a short summary " +
				`for ${user}.${shown}`,
		};
	}

	const switchTo = async (ctx: ExtensionContext, next: Mode): Promise<void> => {
		await applyMode(ctx, next, true);
		ctx.ui.notify(
			next === "librarian"
				? L("Sub-Sub: Librarian mode. For searches and notes, switch to /researcher.", "Sub-Sub: modo Bibliotecário. Para pesquisas e notas, mude para /researcher.")
				: L("Sub-Sub: Researcher mode. It searches, writes notes and also changes the library, with a preview.", "Sub-Sub: modo Investigador. Pesquisa, escreve notas e também altera a biblioteca, com pré-visualização."),
			"info",
		);
	};

	pi.registerCommand("librarian", {
		description: "Sub-Sub: switch to the Librarian (manages the library: tags, imports, metadata, PDFs)",
		handler: async (_args, ctx) => switchTo(ctx, "librarian"),
	});

	pi.registerCommand("researcher", {
		description: "Sub-Sub: switch to the Researcher (searches, notes, reviews, and everything the Librarian does)",
		handler: async (_args, ctx) => switchTo(ctx, "researcher"),
	});

	// Screens of the terminal look (the web view has its own panels, so these are only for the `subsub` command).
	if (standalone) {
		pi.registerCommand("notes", { description: "Sub-Sub: the notes in your Sub-Sub folder", handler: async (_args, ctx) => openNotes(ctx) });
		pi.registerCommand("library", { description: "Sub-Sub: search your Zotero library as you type", handler: async (_args, ctx) => openLibrary(ctx) });
		pi.registerCommand("actions", { description: "Sub-Sub: the actions of the web view, as a list", handler: async (_args, ctx) => openActions(ctx) });
		// Alt works when the terminal sends it as Escape plus the letter; macOS Terminal and iTerm2 do not by default (Option types a symbol), so each also has a function key.
		const keys = (names: string[], description: string, handler: (ctx: ExtensionContext) => Promise<void> | void) => {
			for (const k of names) pi.registerShortcut?.(k as never, { description, handler });
		};
		keys(["alt+n", "f2"], "Sub-Sub: notes", (ctx) => openNotes(ctx));
		keys(["alt+l", "f3"], "Sub-Sub: library search", (ctx) => openLibrary(ctx));
		keys(["alt+a", "f4"], "Sub-Sub: actions", (ctx) => openActions(ctx));
		keys(["alt+m", "f5"], "Sub-Sub: switch between the Researcher and the Librarian", (ctx) => switchTo(ctx, mode === "researcher" ? "librarian" : "researcher"));
	}

	pi.registerCommand("subsub", {
		description: "Sub-Sub: Zotero connection and library overview",
		handler: async (_args, ctx) => {
			const lines = [`Mode: ${mode}. Model: ${ctx.model?.id ?? "none"}.`];
			if (!bridge) {
				ctx.ui.notify(`${lines[0]}\nThe Zotero servers are not running. Try /reload.`, "warning");
				return;
			}
			for (const [name, err] of Object.entries(bridge.errors)) lines.push(`${name} server not running: ${err.split("\n")[0]}`);
			if (bridge.has("zotero_status")) {
				const st = await bridge.call("zotero_status", {});
				const d = (st.data ?? {}) as Record<string, unknown>;
				lines.push(`Zotero: ${d.zotero ?? "?"}${d.error ? ` (${d.error})` : ""}. Write key remembered: ${d.write_key_remembered ?? "?"}.`);
				library.zotero = d.zotero === "reachable" ? "reachable" : "down";
				if (d.zotero === "reachable") {
					const ov = await bridge.call("zotero_library_overview", {});
					const o = (ov.data ?? {}) as Record<string, unknown>;
					if (!ov.isError) Object.assign(library, { items: o.items as number, toReview: o.awaiting_review as number });
					lines.push(
						ov.isError
							? ov.text
							: `Items: ${o.items}. Without tags: ${o.without_manual_tags}. Missing facets: ${JSON.stringify(o.missing_facet)}. Awaiting review (_agent): ${o.awaiting_review}.`,
					);
					await refreshGroups();
					if (groups.length) lines.push(`Group libraries (read-only, searched with yours): ${groups.map((g) => g.name).join(", ")}.`);
				}
			}
			redraw();
			emitWeb();
			ctx.ui.notify(lines.join("\n"), "info");
		},
	});

	pi.registerCommand("subsub-refresh", {
		description: "Sub-Sub: refresh the library counts shown in the web view",
		handler: async (_args, ctx) => {
			webCtx = ctx;
			await refreshLibrary();
		},
	});

	// The web view's library search: the result goes to the page through a status, like the library counts.
	pi.registerCommand("subsub-find", {
		description: "Sub-Sub: search the library for the web view",
		handler: async (args, ctx) => {
			if (ctx.mode !== "rpc") return;
			const q = String(args ?? "").trim();
			let out: Record<string, unknown>;
			try {
				out = { items: await searchLibraries(q) };
			} catch (err) {
				out = { error: (err as Error).message };
			}
			ctx.ui.setStatus("subsub.find", JSON.stringify({ q, ...out }));
		},
	});

	pi.registerCommand("ai-statement", {
		description: "Sub-Sub: a draft statement on the use of AI for a manuscript (what journals ask for)",
		handler: async (args, ctx) => {
			const base = cfg.vault ?? ctx.cwd;
			const date = noteDate(base);
			const { file, text } = aiStatementFile(base, date, cfg.noteTypes, aiStatement({ version: ownVersion(), models: cfg.models, uses: String(args ?? ""), date, starbuck: starbuckEnabled(cfg) }));
			try {
				mkdirSync(dirname(file), { recursive: true });
				writeFileSync(file, text);
			} catch (err) {
				ctx.ui.notify(`${text}\n${L("Could not save it", "Não foi possível guardar")}: ${(err as Error).message}`, "warning");
				return;
			}
			ctx.ui.notify(
				L(
					`Sub-Sub: a draft statement on the use of AI is in ${file}. Complete the parts in brackets. To name the tasks, type /ai-statement followed by them, for example: /ai-statement literature searches and reading notes.`,
					`Sub-Sub: há um rascunho da declaração sobre o uso de IA em ${file}. Complete as partes entre parênteses retos. Para indicar as tarefas, escreva /ai-statement seguido delas, por exemplo: /ai-statement literature searches and reading notes.`,
				),
				"info",
			);
		},
	});

	// A registered command runs before the input hook, so /read checks the mode itself.
	pi.registerCommand("read", {
		description: "Sub-Sub: read a paper with guidance; Sub-Sub finds the passages and asks, you write the answers. /read [background|fact|extract|critique] <citekey, DOI, PMID or title words>",
		getArgumentCompletions: (prefix: string) => {
			if (/\s/.test(prefix.trim())) return null;
			const found = Object.keys(PURPOSES).filter((k) => k.startsWith(prefix.trim().toLowerCase()));
			return found.length ? found.map((k) => ({ value: k, label: L(PURPOSES[k as Purpose][0], PURPOSES[k as Purpose][1]) })) : null;
		},
		handler: async (args, ctx) => {
			if (mode === "librarian") return ctx.ui.notify(researcherOnly("read"), "warning");
			let { purpose, ref } = readArgs(String(args ?? ""));
			ref ||= (await ctx.ui.input(L("Which paper?", "Que artigo?"), L("citekey, DOI, PMID or title words", "citekey, DOI, PMID ou palavras do título")))?.trim() ?? "";
			if (!ref) return;
			if (!purpose) {
				const labels = Object.values(PURPOSES).map(([en, pt]) => L(en, pt));
				purpose = (Object.keys(PURPOSES) as Purpose[])[labels.indexOf((await ctx.ui.select(L("Why are you reading it?", "Porque vai ler este artigo?"), labels)) ?? "")];
				if (!purpose) return;
			}
			const base = cfg.vault ?? ctx.cwd;
			const req: ReadRequest = { ref, purpose, date: noteDate(base), ...(layoutStyle(base) === "flat" ? { flat: { noteTypes: cfg.noteTypes } } : {}) };
			if (purpose === "fact") {
				req.fact = (await ctx.ui.input(L("Which fact are you looking for?", "Que dado procura?")))?.trim();
				if (!req.fact) return;
			}
			if (purpose === "extract") {
				// No sheet yet, or no Research folder: the first sheet is a new one.
				const sheets = extractionSheets(base);
				const fresh = L("New sheet", "Nova folha");
				const pick = sheets.length ? await ctx.ui.select(L("Which extraction sheet?", "Que folha de extração?"), [...sheets, fresh]) : fresh;
				if (!pick) return;
				if (pick === fresh) {
					req.question = (await ctx.ui.input(L("The question of your review", "A pergunta da sua revisão")))?.trim();
					if (!req.question) return;
				} else req.sheet = extractionSheetRef(base, pick);
			}
			pi.sendUserMessage(readInstruction(req), ctx.isIdle() ? undefined : { deliverAs: "followUp" });
		},
	});

	pi.registerCommand("feedback", {
		description: "Sub-Sub: a draft bug report or idea in the Sub-Sub folder, to read and post on GitHub yourself; Sub-Sub sends nothing  [what happened]",
		handler: async (args, ctx) => {
			const base = cfg.vault ?? ctx.cwd;
			const date = noteDate(base);
			let piVersion = "";
			try {
				piVersion = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.resolve("@earendil-works/pi-coding-agent"))), "..", "package.json"), "utf8")).version;
			} catch {
				/* not needed for the report */
			}
			let checks: string;
			try {
				checks = deps.doctor ? deps.doctor() : formatChecks(runChecks(cfg, process.env));
			} catch (err) {
				checks = `subsub doctor failed: ${(err as Error).message}`;
			}
			const draft = feedbackNote({
				what: String(args ?? ""),
				date,
				versions: `Sub-Sub ${ownVersion()}${piVersion ? `, pi ${piVersion}` : ""}, Node ${process.version}, ${process.platform} ${process.arch}`,
				setup: [
					`Mode: ${mode}. Model: ${ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : "none"}.`,
					`Language: ${cfg.language}. Reference checks (Starbuck): ${starbuckEnabled(cfg) ? "on" : "off"}.`,
					`Zotero: ${library.zotero}.${bridge && Object.keys(bridge.errors).length ? ` Servers not running: ${Object.keys(bridge.errors).join(", ")}.` : ""}`,
				],
				checks,
				lastError: recentError,
				home: homedir(),
				vault: cfg.vault,
			});
			const { file, text } = feedbackFile(base, date, draft);
			try {
				mkdirSync(dirname(file), { recursive: true });
				writeFileSync(file, text);
			} catch (err) {
				ctx.ui.notify(`${L("Could not save it", "Não foi possível guardar")}: ${(err as Error).message}`, "warning");
				return;
			}
			ctx.ui.notify(
				L(
					`Sub-Sub: a draft report is in ${file}. Read it, add what you expected, take out anything you do not want to share, and post it at ${ISSUES_URL}. Sub-Sub has sent nothing.`,
					`Sub-Sub: há um rascunho do relatório em ${file}. Leia-o, acrescente o que esperava, retire o que não quer partilhar e publique-o em ${ISSUES_URL}. O Sub-Sub não enviou nada.`,
				),
				"info",
			);
		},
	});

	pi.registerCommand("history", {
		description: "Sub-Sub: recent library changes",
		handler: async (_args, ctx) => {
			let res;
			try {
				res = await current().call("zotero_history", { limit: 10 });
			} catch (err) {
				ctx.ui.notify((err as Error).message, "warning");
				return;
			}
			if (res.isError) {
				ctx.ui.notify(res.text, "warning");
				return;
			}
			const rows = (res.data as Array<Record<string, unknown>>) ?? [];
			const text = rows.length
				? rows.map((r) => `${r.id}  ${r.op}  ${r.items} item(s)${r.fully_undone ? "  (undone)" : ""}`).join("\n")
				: "No changes yet.";
			ctx.ui.notify(text, "info");
		},
	});

	pi.registerCommand("undo", {
		description: "Sub-Sub: revert the last library change (asks first)",
		handler: async (args, ctx) => {
			const input: Record<string, unknown> = args.trim() ? { journal_id: args.trim() } : {};
			let preview;
			try {
				preview = await current().call("zotero_undo", { ...input, dry_run: true });
			} catch (err) {
				ctx.ui.notify((err as Error).message, "warning");
				return;
			}
			if (preview.isError) {
				ctx.ui.notify(preview.text, "warning");
				return;
			}
			const ok = await approve(ctx, L("Sub-Sub: undo?", "Sub-Sub: anular?"), paintFor(ctx)(formatPreview("zotero_undo", preview.data, lang)));
			if (!ok) return;
			let res;
			try {
				res = await current().call("zotero_undo", { ...input, dry_run: false });
			} catch (err) {
				ctx.ui.notify(L(`Sub-Sub: the undo did not run: ${(err as Error).message}. Type /history to see what changed.`, `Sub-Sub: a anulação não foi feita: ${(err as Error).message}. Escreva /history para ver o que mudou.`), "error");
				return;
			}
			const d = (res.data ?? {}) as Record<string, unknown>;
			if (!res.isError && (lookActive || sideChannel)) void refreshLibrary();
			ctx.ui.notify(res.isError ? res.text : L(`Undone: ${d.applied} item(s).`, `Anulado: ${d.applied} item(ns).`), res.isError ? "error" : "info");
		},
	});
}

