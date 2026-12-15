// Sub-Sub web view. Talks only to the local Sub-Sub server (same origin).
// Every library change still goes through Sub-Sub's approval dialog; this page shows it and sends the answer.

import { marked } from "/vendor/marked.esm.js";
import { ACTIONS, STRINGS, SUGGESTIONS, TOOLS } from "/i18n.js";

// ---------------------------------------------------------------- state

let lang = "en";
let state = null; // Sub-Sub's own state: mode, model, library, down
let session = null; // pi's session state
let busy = false;
let commands = [];
let providers = [];
/** The login form's choice for a provider that pi does not include (src/providers.ts CUSTOM_DEFAULT_NAME). */
const OTHER_PROVIDER = "custom";
const dialogs = []; // waiting dialog requests, oldest first
let shownDialog = null;
let currentMsg = null; // assistant message being streamed
const toolRows = new Map(); // toolCallId -> element
let working = null;

const $ = (id) => document.getElementById(id);
const log = $("log");

function t(key, vars = {}) {
	const s = (STRINGS[lang] ?? STRINGS.en)[key] ?? STRINGS.en[key] ?? key;
	return s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
}

function el(tag, attrs = {}, ...children) {
	const e = document.createElement(tag);
	for (const [k, v] of Object.entries(attrs)) {
		if (v === undefined || v === null || v === false) continue;
		if (k === "class") e.className = v;
		else if (k === "text") e.textContent = v;
		else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
		else e.setAttribute(k, v === true ? "" : String(v));
	}
	for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
	return e;
}

async function api(path, body) {
	const res = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
	const data = await res.json().catch(() => ({}));
	// "busy": Sub-Sub is working; say so in the page's language.
	if (!res.ok) throw new Error(data.error === "busy" ? t("busy") : data.error || `${res.status}`);
	return data;
}

// ---------------------------------------------------------------- markdown (no raw HTML, safe links)

const SAFE_LINK = /^(https?:|mailto:|zotero:|obsidian:)/i;
/** A path or name that the notes pane can open: a .md file without a scheme. */
const NOTE_PATH = /^(?![a-z][\w+.-]*:)[^\n]*\.md$/i;
const noteLink = (target, inner) => `<a href="#" data-note="${escapeHtml(target)}">${inner}</a>`;
function escapeHtml(s) {
	return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
// [[citekey]] and [[name|label]], as in Obsidian: a link to the note in the notes pane.
marked.use({
	extensions: [
		{
			name: "wikilink",
			level: "inline",
			start: (src) => src.indexOf("[["),
			tokenizer(src) {
				const m = /^\[\[([^\]|\n#]+)(?:#[^\]|\n]*)?(?:\|([^\]\n]+))?\]\]/.exec(src);
				if (m) return { type: "wikilink", raw: m[0], target: m[1].trim(), label: (m[2] ?? m[1]).trim() };
			},
			renderer: (tok) => noteLink(tok.target, escapeHtml(tok.label)),
		},
	],
});
/** decodeURI that keeps the text as it is when it is not a valid encoding (a lone "%", as in "50%.md"). */
function safeDecode(s) {
	try {
		return decodeURI(s);
	} catch {
		return s;
	}
}

marked.use({
	gfm: true,
	breaks: false,
	renderer: {
		html(token) {
			return escapeHtml(token.text ?? token.raw ?? "");
		},
		link(token) {
			const text = this.parser.parseInline(token.tokens);
			const href = safeDecode(token.href ?? "");
			if (NOTE_PATH.test(href)) return noteLink(href, text);
			if (!SAFE_LINK.test(token.href ?? "")) return text;
			return `<a href="${escapeHtml(token.href)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
		},
		code(token) {
			return (token.lang === "mermaid" && flowHtml(token.text)) || false;
		},
		codespan(token) {
			const code = `<code>${escapeHtml(token.text)}</code>`;
			return NOTE_PATH.test(token.text) ? noteLink(token.text, code) : code;
		},
		image(token) {
			// In the notes pane, an image next to the note (a figure cut out of the PDF) is shown;
			// anywhere else, and for any other address, only its description.
			const href = safeDecode(token.href ?? "");
			if (noteDir && /^(?![a-z][\w+.-]*:|[\\/])[^?#]+\.(png|jpe?g|gif|webp)$/i.test(href)) {
				const src = `/api/note-file?path=${encodeURIComponent(`${noteDir}/${href}`)}`;
				return `<img class="note-img" src="${escapeHtml(src)}" alt="${escapeHtml(token.text ?? "")}" loading="lazy">`;
			}
			return escapeHtml(token.text || token.href || "");
		},
		table(token) {
			let headerHtml = "";
			for (let r = 0; r < token.header.length; r++) {
				headerHtml += this.tablecell(token.header[r]);
			}
			let t = this.tablerow({ text: headerHtml });
			let s = "";
			for (let r = 0; r < token.rows.length; r++) {
				let row = token.rows[r];
				let n = "";
				for (let o = 0; o < row.length; o++) {
					n += this.tablecell(row[o]);
				}
				s += this.tablerow({ text: n });
			}
			if (s) s = `<tbody>${s}</tbody>`;
			return `<div class="md-table-wrap"><table><thead>${t}</thead>${s}</table></div>`;
		},
	},
});
/**
 * The flow of works that /lit writes as Mermaid (a chain of boxes, with dotted branches to the side
 * for what was left out), drawn as boxes. Any other diagram stays as code; Obsidian draws it.
 */
function flowHtml(src) {
	const lines = String(src).split("\n").map((l) => l.trim()).filter(Boolean);
	if (!/^(flowchart|graph)\s+(TD|TB)\b/.test(lines.shift() ?? "")) return null;
	const label = {};
	const next = {};
	const side = {};
	const into = new Set();
	for (const line of lines) {
		const n = /^(\w+)\["([^"]*)"\]$/.exec(line);
		if (n) {
			label[n[1]] = n[2];
			continue;
		}
		const m = /^(\w+)(?:\["([^"]*)"\])?\s*(-->|-\.->)\s*(\w+)(?:\["([^"]*)"\])?$/.exec(line);
		if (!m) return null;
		const [, a, la, arrow, b, lb] = m;
		if (la !== undefined) label[a] = la;
		if (lb !== undefined) label[b] = lb;
		if (arrow === "-->") {
			if (next[a]) return null; // a branch of the main chain: not this kind of diagram
			next[a] = b;
			into.add(b);
		} else (side[a] ??= []).push(b);
	}
	const rows = [];
	const seen = new Set();
	for (let id = Object.keys(next).find((k) => !into.has(k)); id && !seen.has(id); id = next[id]) {
		seen.add(id);
		const sides = (side[id] ?? []).map((s) => `<div class="flow-side">${escapeHtml(label[s] ?? s)}</div>`).join("");
		rows.push(`<div class="flow-row"><div class="flow-box">${escapeHtml(label[id] ?? id)}</div>${sides}</div>`);
	}
	if (rows.length < 2) return null;
	return `<div class="flow">${rows.join("")}</div>`;
}

function md(text) {
	try {
		return marked.parse(String(text ?? ""));
	} catch {
		return `<p>${escapeHtml(text)}</p>`;
	}
}

// ---------------------------------------------------------------- theme, layout & language

/** The page's own settings in the browser. A browser that blocks site data throws on any access: the page then works with the defaults. */
const store = {
	get(key) {
		try {
			return localStorage.getItem(key);
		} catch {
			return null;
		}
	},
	set(key, value) {
		try {
			localStorage.setItem(key, value);
		} catch {
			/* not kept */
		}
	},
};
/** The narrow layout of app.css (max-width: 52rem): the sidebar is a drawer there, not a column. */
const narrow = () => window.matchMedia("(max-width: 52rem)").matches;

let currentTheme = store.get("subsub-theme") || "auto";
let currentLayout = store.get("subsub-layout") || "standard";

function updateLayoutUI() {
	const isWide = currentLayout === "wide";
	document.body.classList.toggle("layout-full", isWide);
	const textEl = $("width-btn-text");
	if (textEl) textEl.textContent = t("layoutWide");
	const btn = $("width-btn");
	if (btn) {
		btn.title = t("toggleWidth");
		btn.setAttribute("aria-pressed", String(isWide));
	}
}

function toggleLayout() {
	currentLayout = currentLayout === "wide" ? "standard" : "wide";
	store.set("subsub-layout", currentLayout);
	updateLayoutUI();
}

function themeLabel(theme) {
	if (theme === "light") return t("themeLight");
	if (theme === "dark") return t("themeDark");
	return t("themeAuto");
}

/** Stroke icons for the theme button: fixed markup, no user text. */
const THEME_ICONS = {
	light: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
	dark: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/>',
	auto: '<rect x="3" y="4.5" width="18" height="12" rx="1.5"/><path d="M8.5 20h7M12 16.5V20"/>',
};

function updateThemeUI() {
	const label = `${t("theme")}: ${themeLabel(currentTheme)}`;
	const btn = $("theme-btn");
	if (btn) {
		btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${THEME_ICONS[currentTheme] ?? THEME_ICONS.auto}</svg>`;
		btn.append(el("span", { class: "visually-hidden", text: label }));
		btn.title = `${label} (${t("themeToggle")})`;
	}
	const sideBtn = $("theme-btn-side");
	if (sideBtn) sideBtn.textContent = themeLabel(currentTheme);
}

function setTheme(theme) {
	currentTheme = theme;
	store.set("subsub-theme", theme);
	if (theme === "auto") {
		delete document.documentElement.dataset.theme;
	} else {
		document.documentElement.dataset.theme = theme;
	}
	updateThemeUI();
}

function toggleTheme() {
	if (currentTheme === "auto") setTheme("light");
	else if (currentTheme === "light") setTheme("dark");
	else setTheme("auto");
}

function applyLang() {
	document.documentElement.lang = lang === "pt" ? "pt-PT" : "en";
	for (const e of document.querySelectorAll("[data-i18n]")) e.textContent = t(e.dataset.i18n);
	for (const e of document.querySelectorAll("[data-i18n-placeholder]")) e.placeholder = t(e.dataset.i18nPlaceholder);
	for (const e of document.querySelectorAll("[data-i18n-title]")) e.title = t(e.dataset.i18nTitle);
	updateThemeUI();
	updateLayoutUI();
	if ($("refs-judge-status") && typeof renderRefsJudge === "function") renderRefsJudge();
}

function mode() {
	return state?.mode === "librarian" ? "librarian" : "researcher";
}

function renderHeader() {
	document.body.dataset.mode = mode();
	for (const b of document.querySelectorAll(".modes button")) {
		b.setAttribute("aria-pressed", String(b.dataset.mode === mode()));
		b.title = t(b.dataset.mode === "librarian" ? "librarianHint" : "researcherHint");
	}
	$("starbuck-toggle").checked = Boolean(state?.starbuck);
	$("starbuck-label").title = t("starbuckHint");
	const m = state?.model ?? session?.model;
	const none = !m || !m.id || m.id === "unknown";
	// With a cost limit in the settings, the conversation's cost and the limit follow the model.
	const c = state?.cost;
	const cost = c && typeof c.spent === "number" ? ` · $${c.spent.toFixed(2)}/$${c.limit.toFixed(2)}` : "";
	$("model-btn").textContent = $("model-btn-side").textContent = none ? t("noModel") : m.id + cost;
	for (const b of [$("model-btn"), $("model-btn-side")]) b.classList.toggle("needs", none);
	const lib = $("library");
	const txt = lib.querySelector(".library-text") ?? lib;
	const L = state?.library;
	lib.classList.remove("down", "reachable", "checking");
	if (!L || L.zotero === "checking") {
		txt.textContent = t("zoteroChecking");
		lib.classList.add("checking");
	} else if (L.zotero === "down") {
		txt.textContent = t("zoteroDown");
		lib.classList.add("down");
	} else {
		const num = (n) => (typeof n === "number" ? n.toLocaleString(lang === "pt" ? "pt-PT" : "en-GB") : (n ?? "?"));
		const parts = [t("items", { n: num(L.items) })];
		if (L.toReview) parts.push(t("toReview", { n: num(L.toReview) }));
		txt.textContent = `Zotero: ${parts.join(", ")}`;
		lib.classList.add("reachable");
	}
	if (state?.down?.length) {
		txt.textContent += ` · ${t("serversDown", { x: state.down.join(", ") })}`;
		lib.classList.add("down");
	}
	lib.title = L?.toReview ? `${txt.textContent}\n${t("toReviewHint")}` : txt.textContent;
	// On a phone the long hint does not fit in the box.
	const narrow = window.matchMedia("(max-width: 560px)").matches;
	$("input").placeholder = narrow ? t("placeholderShort") : mode() === "librarian" ? t("placeholderLibrarian") : t("placeholderResearcher");
	if (log.querySelector(".empty")) {
		clearEmpty();
		renderEmpty();
	}
	renderActions();
	renderBanner();
	updateThemeUI();
}

function hasCommand(name) {
	const base = name.split(" ")[0];
	return commands.length === 0 || commands.some((c) => c.name === base);
}

// Side panel sections and action groups fold at their heading; the folded ones are remembered on this computer.
const folded = new Set((store.get("subsub-folded") || "").split(" ").filter(Boolean));
function setFold(box, on) {
	box.classList.toggle("folded", on);
	box.querySelector(".fold").setAttribute("aria-expanded", String(!on));
	if (on) folded.add(box.dataset.fold);
	else folded.delete(box.dataset.fold);
	store.set("subsub-folded", [...folded].join(" "));
}

function renderActions() {
	const box = $("actions");
	box.replaceChildren();
	const shown = (a) =>
		hasCommand(a.cmd) && (!a.needs || state?.[a.needs]);
	const groups = mode() === "librarian" ? [["library", "groupLibrary"]] : [["research", "groupResearch"], ["library", "groupLibrary"]];
	for (const [group, label] of groups) {
		const list = ACTIONS[group].filter(shown);
		if (!list.length) continue;
		const g = el("div", { "data-fold": `actions-${group}` }, el("p", { class: "group" }, el("button", { type: "button", class: "fold", text: t(label) })), list.map(actionButton));
		setFold(g, folded.has(g.dataset.fold));
		box.append(g);
	}
}

function actionButton(a) {
	return el("button", {
		type: "button",
		text: a[lang] ?? a.en,
		onclick: () => {
			if (a.item) {
				setFold($("library-search").closest("[data-fold]"), false);
				return $("library-search").focus();
			}
			closeSide();
			if (a.send) sendMessage(`/${a.cmd}`);
			else {
				const input = $("input");
				input.value = `/${a.cmd} `;
				input.focus();
				autosize();
			}
		},
	});
}

function renderBanner() {
	const b = $("banner");
	b.replaceChildren();
	const m = state?.model ?? session?.model;
	if (!m && session) {
		b.append(el("span", { text: t("connectModel") }), el("button", { type: "button", class: "primary small", text: t("connect"), onclick: showModels }));
		b.hidden = false;
	} else b.hidden = true;
}

// ---------------------------------------------------------------- library search

let libraryTimer = 0;
let libraryQuery = "";

function renderItems(items, message) {
	const ul = $("items");
	ul.replaceChildren();
	if (message) return ul.append(el("li", { class: "muted", text: message }));
	const researcher = mode() === "researcher";
	for (const it of items) {
		// A group library's item says its library (keep in step with itemRef in src/screens.ts).
		const ref = it.library ? `${it.citekey || it.key} in ${it.library}` : it.citekey || it.key;
		const scope = it.library ? `groups/${it.library.split(":")[1]}` : "library";
		const run = (cmd) => () => {
			closeSide();
			sendMessage(`/${cmd} ${ref}`);
		};
		ul.append(
			el(
				"li",
				{},
				el("div", { class: "item-title", text: it.title || it.key }),
				el("div", { class: "item-meta", text: [it.authors, it.year, it.citekey, it.group].filter(Boolean).join(" · ") }),
				el(
					"div",
					{ class: "item-actions" },
					researcher ? el("button", { type: "button", text: t("readItem"), onclick: run("read") }) : null,
					researcher ? el("button", { type: "button", text: t("noteItem"), onclick: run("lit-note") }) : null,
					el("a", { href: `zotero://select/${scope}/items/${encodeURIComponent(it.key)}`, text: "Zotero" }),
				),
			),
		);
	}
}

function searchLibrary() {
	// Cut as the server cuts it (GET /api/library), so that the answer to a long query is recognised as this one.
	const q = [...$("library-search").value.replace(/\s+/g, " ").trim()].slice(0, 200).join("").trim();
	libraryQuery = q;
	clearTimeout(libraryTimer);
	if (!q) return renderItems([]);
	libraryTimer = setTimeout(async () => {
		renderItems([], t("searching"));
		try {
			const data = await api(`/api/library?q=${encodeURIComponent(q)}`);
			if (data.q !== libraryQuery) return; // an older search answered late
			if (data.error) renderItems([], data.error);
			else renderItems(data.items ?? [], data.items?.length ? "" : t("noItems"));
		} catch (err) {
			if (q === libraryQuery) renderItems([], err.message);
		}
	}, 350);
}

// ---------------------------------------------------------------- notes pane

let noteShown = null; // the note on screen, or null for the list
let noteDir = ""; // while a note is rendered: its folder, for the images next to it
let notesList = [];

function syncPaneLayout() {
	document.querySelector(".app").classList.toggle("note-open", !$("note-pane").hidden || !$("refs-pane").hidden);
}

function showPane(open) {
	if (open) {
		$("refs-pane").hidden = true;
		$("refs-btn")?.setAttribute("aria-expanded", "false");
	}
	$("note-pane").hidden = !open;
	$("notes-btn").setAttribute("aria-expanded", String(open));
	syncPaneLayout();
}

function showRefsPane(open) {
	if (open) {
		$("note-pane").hidden = true;
		$("notes-btn").setAttribute("aria-expanded", "false");
	}
	$("refs-pane").hidden = !open;
	$("refs-btn").setAttribute("aria-expanded", String(open));
	syncPaneLayout();
	if (open) loadRefsFiles();
}

function renderNoteList() {
	const body = $("note-body");
	const q = $("note-filter").value.trim().toLowerCase();
	const list = notesList.filter((n) => !q || n.rel.toLowerCase().includes(q));
	const fmt = new Intl.DateTimeFormat(lang === "pt" ? "pt-PT" : "en-GB", { day: "numeric", month: "short", year: "numeric" });
	// One group per folder (Inbox, Literature, ...), newest first inside each, as the server sorts them.
	const groups = new Map();
	for (const n of list) {
		const parts = n.rel.split(/[\\/]/);
		// A flat folder keeps its notes in the root: rel is a file name, with no folder, and the notes share one group with no heading.
		const [folder, name] = parts.length > 1 ? [parts[0], parts.slice(1).join("/")] : ["", parts[0]];
		if (!groups.has(folder)) groups.set(folder, []);
		groups.get(folder).push({ ...n, name: name.replace(/\.md$/i, "") });
	}
	body.replaceChildren(
		list.length
			? el(
					"div",
					{ class: "note-list" },
					[...groups].map(([folder, notes]) =>
						el(
							"section",
							{},
							folder ? el("h3", { text: folder }) : null,
							el(
								"ul",
								{},
								notes.map((n) =>
									el(
										"li",
										{},
										el("button", { type: "button", title: n.rel, onclick: () => openNote(n.path) }, el("span", { class: "rel", text: n.name }), el("span", { class: "when", text: fmt.format(new Date(n.modified)) })),
									),
								),
							),
						),
					),
				)
			: el("p", { class: "muted small", text: t("noNotes") }),
	);
}

async function showNoteList() {
	noteShown = null;
	$("note-name").textContent = t("notes");
	$("note-back").hidden = true;
	$("note-app").hidden = true;
	$("note-read").hidden = true;
	$("note-filter").hidden = false;
	showPane(true);
	try {
		notesList = (await api("/api/notes")).notes ?? [];
	} catch (err) {
		notesList = [];
		note(err.message, "warning");
	}
	renderNoteList();
}

/** Show a note in the pane; anything that is not a note in the Sub-Sub folder goes to the system, as before. */
async function openNote(path) {
	let data;
	try {
		data = await api(`/api/note?path=${encodeURIComponent(path)}`);
	} catch {
		return api("/api/open", { path }).catch((err) => note(err.message, "warning"));
	}
	noteShown = data;
	$("note-name").textContent = data.name;
	$("note-name").title = data.path;
	$("note-back").hidden = false;
	$("note-app").hidden = false;
	$("note-filter").hidden = true;
	const front = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(data.text);
	const content = el("div", { class: "md" });
	noteDir = data.path.replace(/[\\/][^\\/]*$/, "");
	content.innerHTML = md(front ? data.text.slice(front[0].length) : data.text);
	noteDir = "";
	attachCopyButtons(content);
	attachTableButtons(content, data.name.replace(/\.md$/i, ""));
	// The evidence line: what the note was written from, drawn solid, dashed or dotted.
	const rawEvidence = front && /^evidence:\s*(.+?)\s*$/m.exec(front[1])?.[1];
	const evidence = rawEvidence && rawEvidence.trim().replace(/^["']|["']$/g, "").trim();
	const kind = evidence && (/full/i.test(evidence) ? "ev-full" : /abstract/i.test(evidence) ? "ev-abstract" : /metadata|metadados/i.test(evidence) ? "ev-meta" : "");
	$("note-body").replaceChildren(
		evidence ? el("p", { class: `evidence ${kind}` }, t("evidenceLabel"), el("span", { text: evidence })) : "",
		front ? el("details", { class: "front" }, el("summary", { text: t("properties") }), el("pre", { text: front[1] })) : "",
		content,
	);
	$("note-read").hidden = false;
	$("note-body").scrollTop = 0;
	showPane(true);
}

// ---------------------------------------------------------------- reference check pane

let refsBusy = false;
let refsJudge = { configured: false, source: "none", url: "", model: "", hasKey: false };

function renderRefsJudge() {
	$("refs-judge-status").textContent = refsJudge.configured
		? t(refsJudge.source === "environment" ? "judgeStatusEnv" : "judgeStatus", { model: refsJudge.model })
		: t("judgeNone");
	$("refs-claims-row").hidden = !refsJudge.configured;
	if (!refsJudge.configured) $("refs-claims").checked = false;
}

function openJudgeDialog() {
	const env = refsJudge.source === "environment";
	$("judge-error").hidden = true;
	$("judge-url").value = refsJudge.url || "";
	$("judge-model").value = refsJudge.model || "";
	$("judge-key").value = "";
	$("judge-key-note").textContent = t(refsJudge.hasKey ? "judgeKeySaved" : "judgeKeyNew");
	$("judge-env-note").hidden = !env;
	for (const id of ["judge-url", "judge-model", "judge-key"]) $(id).disabled = env;
	$("judge-save").hidden = env;
	$("judge-remove").hidden = !(refsJudge.configured && refsJudge.source === "settings");
	$("judge-dialog").showModal();
	if (!env) $("judge-url").focus();
}

function setRefsJudge(status) {
	refsJudge = status;
	renderRefsJudge();
	if ($("judge-dialog").open) $("judge-dialog").close();
}

async function saveJudge(event) {
	event.preventDefault();
	const box = $("judge-error");
	box.hidden = true;
	try {
		const data = await api("/api/references/judge", {
			url: $("judge-url").value.trim(),
			model: $("judge-model").value.trim(),
			key: $("judge-key").value,
		});
		setRefsJudge(data.judge);
	} catch (err) {
		box.textContent = err.message;
		box.hidden = false;
	}
}

async function removeJudge() {
	const box = $("judge-error");
	box.hidden = true;
	try {
		const data = await api("/api/references/judge", { remove: true });
		setRefsJudge(data.judge);
	} catch (err) {
		box.textContent = err.message;
		box.hidden = false;
	}
}

async function loadRefsFiles() {
	try {
		const data = await api("/api/references");
		const list = $("refs-files");
		list.replaceChildren();
		for (const f of data.files ?? []) {
			list.append(el("option", { value: f.path, label: f.rel }));
		}
		refsJudge = data.judge ?? {
			configured: Boolean(data.claims), source: data.claims ? "environment" : "none", url: "", model: "", hasKey: false,
		};
		renderRefsJudge();
	} catch (err) {
		note(err.message, "warning");
	}
}

function refsVerdict(v) {
	return ({ fail: "verdictFail", error: "verdictError", warn: "verdictWarn", note: "verdictNote", pass: "verdictPass" }[v] ?? "verdictNote");
}

function refsOrder(v) {
	return ({ fail: 0, error: 1, warn: 2, note: 3, pass: 4 }[v] ?? 9);
}

function refsIdentifierLinks(ref) {
	const out = [];
	if (!ref) return out;
	if (ref.doi) out.push(el("a", { href: `https://doi.org/${encodeURI(ref.doi)}`, target: "_blank", rel: "noopener noreferrer", text: `doi:${ref.doi}` }));
	if (ref.pmid) out.push(el("a", { href: `https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(ref.pmid)}/`, target: "_blank", rel: "noopener noreferrer", text: `PMID ${ref.pmid}` }));
	if (ref.arxiv) out.push(el("a", { href: `https://arxiv.org/abs/${encodeURI(ref.arxiv)}`, target: "_blank", rel: "noopener noreferrer", text: `arXiv:${ref.arxiv}` }));
	if (ref.isbn) out.push(el("span", { text: `ISBN ${ref.isbn}` }));
	if (!out.length && ref.url) out.push(el("a", { href: ref.url, target: "_blank", rel: "noopener noreferrer", text: "link" }));
	return out;
}

function refsItem(r) {
	const item = el("article", { class: `refs-item verdict-${r.verdict}` });
	const head = el("div", { class: "refs-item-head" },
		el("span", { class: "refs-key", text: r.key }),
		el("span", { class: "refs-verdict", text: t(refsVerdict(r.verdict)) }));
	item.append(head);
	if (r.label) item.append(el("p", { class: "refs-label", text: r.label }));
	const findings = (r.findings ?? []).filter((f) => f.level !== "note");
	if (findings.length) {
		const ul = el("ul", { class: "refs-findings" });
		for (const f of findings) ul.append(el("li", { text: f.message }));
		item.append(ul);
	}
	for (const f of (r.findings ?? []).filter((x) => x.level === "note")) {
		item.append(el("p", { class: "refs-findings", text: `${t("verdictNote")}: ${f.message}` }));
	}
	const links = refsIdentifierLinks(r.reference);
	if (links.length) {
		const p = el("p", { class: "refs-findings" });
		links.forEach((x, i) => { if (i) p.append(" · "); p.append(x); });
		item.append(p);
	}
	for (const c of (r.cited_in ?? []).slice(0, 2)) {
		const q = el("p", { class: "refs-quote" });
		q.append(el("span", { class: "refs-key", text: `${t("lineLabel", { n: c.line })}: ` }));
		q.append(c.sentence || "");
		item.append(q);
	}
	return item;
}

function renderRefsResult(data) {
	const report = data.report ?? {};
	const summary = report.summary ?? {};
	const box = $("refs-result");
	box.replaceChildren();
	const refs = (report.references ?? []).slice().sort((a, b) => refsOrder(a.verdict) - refsOrder(b.verdict));
	const title = el("div", { class: "refs-meta" }, el("strong", { text: data.manuscript?.name || "" }));
	box.append(title);
	if (data.report_html) {
		const open = el("button", {
			type: "button", class: "secondary small", text: t("openReport"),
			onclick: () => api("/api/references/open", { path: data.manuscript.path }).catch((err) => note(err.message, "warning")),
		});
		box.append(el("div", { class: "refs-actions" }, open));
	}
	box.append(el("p", { class: "refs-meta", text: t("referencesChecked", { n: summary.references_checked ?? 0 }) }));
	const counts = el("ul", { class: "refs-summary" });
	for (const key of ["fail", "error", "warn", "note", "pass"]) {
		counts.append(el("li", {}, el("span", { class: "n", text: String(summary[key] ?? 0) }), " ", t(refsVerdict(key))));
	}
	box.append(counts);
	const run = report.claims_run;
	if (run?.run) {
		const v = run.verdicts ?? {};
		box.append(el("p", {
			class: "refs-meta",
			text: `${t("claimSupport")}: ${v.supported ?? 0} ${t("claimSupported")}, ${v.partly_supported ?? 0} ${t("claimPartly")}, ${v.not_supported ?? 0} ${t("claimNotSupported")}, ${v.cannot_assess ?? 0} ${t("claimCannotAssess")}.`,
		}));
	}
	const attention = refs.filter((r) => ["fail", "error", "warn"].includes(r.verdict));
	const notes = refs.filter((r) => r.verdict === "note");
	const passed = refs.filter((r) => r.verdict === "pass");
	if (attention.length) {
		const section = el("section", { class: "refs-section" }, el("h3", { text: `${t("needsAttention")} (${attention.length})` }));
		for (const r of attention) section.append(refsItem(r));
		box.append(section);
	} else if ((summary.references_checked ?? 0) > 0) {
		box.append(el("p", { class: "refs-meta", text: t("noProblems") }));
	}
	if (notes.length) {
		const section = el("section", { class: "refs-section" }, el("h3", { text: `${t("notes")} (${notes.length})` }));
		for (const r of notes) section.append(refsItem(r));
		box.append(section);
	}
	if (passed.length) {
		const details = el("details", { class: "refs-details" }, el("summary", { text: t("allReferences", { n: passed.length }) }));
		for (const r of passed) details.append(refsItem(r));
		box.append(details);
	}
	if (report.missing?.length) {
		const section = el("section", { class: "refs-section" }, el("h3", { text: t("missingEntries") }));
		for (const m of report.missing) section.append(el("p", { class: "refs-meta", text: `${m.key} (${m.lines.join(", ")})` }));
		box.append(section);
	}
	if (report.uncited?.length) {
		const section = el("section", { class: "refs-section" }, el("h3", { text: t("notCited") }));
		section.append(el("p", { class: "refs-meta", text: report.uncited.join(", ") }));
		box.append(section);
	}
	if (report.uncited_sentences?.length) {
		const total = summary.uncited_sentences ?? report.uncited_sentences.length;
		const details = el("details", { class: "refs-details" }, el("summary", { text: t("uncitedSentences", { n: total }) }));
		for (const s of report.uncited_sentences) details.append(el("p", { class: "refs-meta", text: `${t("lineLabel", { n: s.line })}: ${s.sentence}` }));
		box.append(details);
	}
	if (report.warnings?.length) {
		const details = el("details", { class: "refs-details" }, el("summary", { text: t("warningsHeading", { n: report.warnings.length }) }));
		for (const w of report.warnings) details.append(el("p", { class: "refs-meta", text: w }));
		box.append(details);
	}
}

async function runRefsCheck(event) {
	event.preventDefault();
	if (refsBusy) return;
	const path = $("refs-path").value.trim();
	const errBox = $("refs-error");
	const status = $("refs-status");
	errBox.hidden = true;
	if (!path) {
		errBox.textContent = t("chooseManuscript");
		errBox.hidden = false;
		return;
	}
	refsBusy = true;
	$("refs-run").disabled = true;
	status.textContent = t("checkingReferences");
	try {
		const data = await api("/api/references/check", { path, claims: $("refs-claims").checked });
		renderRefsResult(data);
	} catch (err) {
		$("refs-result").replaceChildren();
		errBox.textContent = err.message;
		errBox.hidden = false;
	} finally {
		refsBusy = false;
		$("refs-run").disabled = false;
		status.textContent = "";
	}
}

let loadedSessions = [];

function renderSessionsList(filterText = "") {
	const ul = $("sessions");
	ul.replaceChildren();
	const q = filterText.trim().toLowerCase();
	const filtered = q
		? loadedSessions.filter((s) => (s.name || s.first || "").toLowerCase().includes(q))
		: loadedSessions;
	if (!filtered.length) {
		ul.append(el("li", { class: "muted small", text: t("noConversations") }));
		return;
	}
	const fmt = new Intl.DateTimeFormat(lang === "pt" ? "pt-PT" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
	// shortcut: the browser's own prompt and confirm; move to the page's dialog if they look out of place.
	const rename = (s) => async () => {
		const name = window.prompt(t("renamePrompt"), s.name || s.first || "");
		if (!name?.trim()) return;
		await api("/api/session/name", { path: s.path, name }).catch((err) => note(err.message, "warning"));
		loadSessions();
	};
	const trash = (s) => async () => {
		if (!window.confirm(t("trashConfirm"))) return;
		await api("/api/session/trash", { path: s.path }).catch((err) => note(err.message, "warning"));
		loadSessions();
	};
	for (const s of filtered) {
		const current = session?.sessionFile === s.path;
		ul.append(
			el(
				"li",
				{ class: current ? "current" : "" },
				el(
					"span",
					{ class: "session-tools" },
					el("button", { type: "button", text: t("rename"), onclick: rename(s) }),
					current ? null : el("button", { type: "button", text: t("trash"), onclick: trash(s) }),
				),
				el(
					"button",
					{
						type: "button",
						"aria-current": current ? "true" : false,
						onclick: async () => {
							closeSide();
							if (busy) return note(t("busy"), "warning");
							try {
								await api("/api/session", { path: s.path });
							} catch (err) {
								note(err.message, "error");
							}
						},
					},
					el("span", { class: "what", text: s.name || s.first || "…" }),
					el(
						"span",
						{ class: "when" },
						el("span", { text: fmt.format(new Date(s.modified)) }),
						s.messages ? el("span", { class: "badge", text: `${s.messages}` }) : null,
					),
				),
			),
		);
	}
}

async function loadSessions() {
	try {
		loadedSessions = (await api("/api/sessions")).sessions ?? [];
	} catch {
		return;
	}
	renderSessionsList($("session-search")?.value ?? "");
}

function exportConversation() {
	const msgs = [];
	const items = log.querySelectorAll(".msg");
	if (!items.length) {
		note(t("noConversations"), "warning");
		return;
	}
	const fence = (x) => `\`\`\`text\n${x.length > 3000 ? `${x.slice(0, 3000)}\n...` : x}\n\`\`\``;
	for (const m of items) {
		if (m.classList.contains("user")) {
			const b = m.querySelector(".bubble");
			// A long message is folded: export its full text, not the summary line.
			const text = (b?.tagName === "DETAILS" ? b.querySelector("div")?.innerText : b?.innerText) ?? "";
			if (text && text !== "/subsub-refresh") msgs.push(`### ${t("exportUser")}\n\n${text}\n`);
		} else if (m.classList.contains("assistant")) {
			const parts = [];
			for (const c of m.children) {
				// The markdown as written: the rendered text would carry the Copy and Download CSV buttons and lose lists and links.
				if (c.classList.contains("md")) parts.push(c.dataset.md ?? c.innerText);
				else if (c.classList.contains("tool")) {
					const label = c.querySelector(".label")?.textContent ?? "";
					const args = c.querySelector(".args")?.textContent ?? "";
					const out = c.querySelector("pre")?.innerText;
					parts.push(`> ${label}${args ? `: ${args}` : ""}${out ? `\n\n${fence(out)}` : ""}`);
				}
			}
			if (parts.length) msgs.push(`### Sub-Sub\n\n${parts.join("\n\n")}\n`);
		}
	}
	if (!msgs.length) return;
	const date = new Date().toISOString().slice(0, 10);
	const content = `# ${t("exportHeading")} (${date})\n\n${t("exportMode")}: ${t(mode())}\n\n---\n\n${msgs.join("\n---\n\n")}`;
	download(content, `Sub-Sub-${date}.md`, "text/markdown;charset=utf-8");
}

/** Save text as a file in the downloads folder. */
function download(content, name, type) {
	const url = URL.createObjectURL(new Blob([content], { type }));
	const a = el("a", { href: url, download: name });
	document.body.append(a);
	a.click();
	a.remove();
	// Some browsers start the download after click() returns: free the file a moment later.
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A table as CSV for Excel, Rayyan or Covidence. Excel in Portuguese expects semicolons; the BOM keeps the accents. */
function tableCsv(table) {
	const sep = lang === "pt" ? ";" : ",";
	const cell = (c) => {
		let v = c.textContent.replace(/\s+/g, " ").trim(); // not innerText: the header is upper case only in CSS
		// A cell that Excel would run as a formula (text from a paper or the model) is kept as text; plain numbers stay numbers.
		if (/^[=+\-@]/.test(v) && !/^[+-]?\d[\d.,]*%?$/.test(v)) v = `'${v}`;
		return /[",;\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
	};
	return `\ufeff${[...table.rows].map((r) => [...r.cells].map(cell).join(sep)).join("\r\n")}\r\n`;
}

/** A "Download CSV" button under each table (evidence tables, extraction sheets, matrices). */
function attachTableButtons(root, name) {
	const wraps = [...root.querySelectorAll(".md-table-wrap")];
	wraps.forEach((wrap, i) => {
		if (wrap.nextElementSibling?.classList.contains("table-actions")) return;
		const file = `${name}${wraps.length > 1 ? `-${i + 1}` : ""}.csv`;
		const btn = el("button", { type: "button", class: "msg-action-btn", text: t("downloadCsv"), onclick: () => download(tableCsv(wrap.querySelector("table")), file, "text/csv;charset=utf-8") });
		wrap.after(el("div", { class: "table-actions" }, btn));
	});
}

function closeSide() {
	$("side").classList.remove("open");
	$("menu-btn").setAttribute("aria-expanded", "false");
}

// ---------------------------------------------------------------- conversation

function scrollDown(force = false) {
	const near = log.scrollHeight - log.scrollTop - log.clientHeight < 160;
	if (force || near) log.scrollTop = log.scrollHeight;
}

// A provider error in plain words (keep in step with providerTrouble in src/keys.ts), with the raw text below.
function troubleOf(text) {
	if (/requires Global regions|not available in your region|region.{0,40}not (supported|allowed)/i.test(text)) return "region";
	if (/RESOURCE_EXHAUSTED|\b429\b|quota|rate.?limit|too many requests|usage limit/i.test(text)) return "quota";
	if (/\b(503|529)\b|UNAVAILABLE|high demand|overloaded/i.test(text)) return "busy";
	if (/RECITATION|SAFETY|PROHIBITED_CONTENT/.test(text)) return "blocked";
	if (/\b(401|403)\b|API key not valid|invalid api key|PERMISSION_DENIED|UNAUTHENTICATED/i.test(text)) return "key";
	return null;
}

function errorNote(text) {
	const kind = troubleOf(text);
	if (!kind) return el("div", { class: "note error", text });
	return el("div", { class: "note error" }, el("p", { text: t(`trouble_${kind}`) }), el("details", {}, el("summary", { text: t("details") }), el("pre", { text })));
}

function note(text, kind = "info", mono = false) {
	clearEmpty();
	const n = el("div", { class: `note ${kind}${mono ? " mono" : ""}`, text });
	log.append(n);
	scrollDown(true);
	return n;
}

function clearEmpty() {
	log.querySelector(".empty")?.remove();
}

/** First run: what is still missing (Zotero, a model, the servers), each with its fix. Hidden when all is ready. */
function setupList() {
	const L = state?.library;
	const m = state?.model ?? session?.model;
	const steps = [
		{ ok: L?.zotero === "reachable", wait: !L || L.zotero === "checking", text: t("stepZotero") },
		{ ok: Boolean(m && m.id && m.id !== "unknown"), text: t("stepModel"), action: { label: t("connect"), run: openModels } },
		{ ok: !state?.down?.length, text: t("stepServers", { x: (state?.down ?? []).join(", ") }) },
	];
	if (steps.every((x) => x.ok || x.wait)) return null;
	return el(
		"div",
		{ class: "setup" },
		el("h2", { text: t("setupTitle") }),
		el(
			"ol",
			{},
			steps.map((x) =>
				el(
					"li",
					{ class: x.ok ? "ok" : x.wait ? "wait" : "todo" },
					el("span", { class: "mark", text: x.ok ? t("stepDone") : x.wait ? "…" : t("stepTodo") }),
					el("span", { class: "step-text", text: x.ok ? x.text.split(". ")[0] : x.text }),
					!x.ok && x.action ? el("button", { type: "button", class: "primary small-btn", text: x.action.label, onclick: x.action.run }) : null,
				),
			),
		),
	);
}

function renderEmpty() {
	if (log.children.length) return;
	const s = SUGGESTIONS[mode()].map((x) => x[lang] ?? x.en);
	log.append(
		el(
			"div",
			{ class: "empty" },
			el("p", { class: "runhead" }, el("span", { class: "nobr", text: "Sub-Sub" }), el("span", { class: "mid", text: t("tagline") }), el("span", { class: "mode", text: t(mode()) })),
			el("h1", { text: t("emptyTitle") }),
			el("p", { class: "lede", text: t(mode() === "librarian" ? "emptyLibrarian" : "emptyResearcher") }),
			setupList(),
			el(
				"div",
				{ class: "chips" },
				s.map((x) =>
					el("button", {
						type: "button",
						text: x.endsWith(" ") ? `${x.trim()}…` : x,
						onclick: () => {
							const input = $("input");
							input.value = x;
							input.focus();
							autosize();
						},
					}),
				),
			),
		),
	);
}

function textOf(content) {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
}

/**
 * Prompt templates arrive as their long, expanded text; show the command that was typed instead. The queue holds this page's
 * messages in the order sent: { message, isTemplate }.
 */
const sentTemplates = [];

/** The text to show for a user message from pi: the typed command for a template of this page, else the text itself. */
function shownText(txt) {
	const head = sentTemplates[0];
	if (!head) return txt;
	if (head.isTemplate) {
		sentTemplates.shift();
		return head.message;
	}
	// A plain message comes back as it was sent; another text is from elsewhere (another tab, an extension command).
	if (head.message === txt) sentTemplates.shift();
	return txt;
}

function userMessage(text) {
	if (String(text).trim() === "/subsub-refresh") return;
	clearEmpty();
	let bubble;
	if (text.length > 700) {
		const first = text.split("\n").find((l) => l.trim()) ?? "";
		bubble = el("details", { class: "bubble" }, el("summary", { text: first.length > 120 ? `${first.slice(0, 117)}...` : first }), el("div", { text }));
	} else bubble = el("div", { class: /^\/\S/.test(text) ? "bubble cmd" : "bubble", text });
	log.append(el("div", { class: "msg user" }, bubble));
	scrollDown(true);
}

function toolLabel(name) {
	const short = String(name).replace(/^(zotero|scholar)_/, "");
	return (TOOLS[lang] ?? TOOLS.en)[short] ?? (TOOLS.en[short] || name);
}

function summarizeArgs(args) {
	if (!args || typeof args !== "object") return "";
	const parts = [];
	for (const [k, v] of Object.entries(args)) {
		if (k === "dry_run" || v === "" || v === null || v === undefined) continue;
		let s;
		if (Array.isArray(v)) s = v.every((x) => typeof x !== "object") ? v.join(", ") : `${v.length}`;
		else s = typeof v === "string" ? v : JSON.stringify(v);
		if (s.length > 80) s = `${s.slice(0, 77)}...`;
		parts.push(`${k}: ${s}`);
		if (parts.join("  ").length > 160) break;
	}
	return parts.join("  ");
}

function toolRow(id, name, args) {
	let row = toolRows.get(id);
	if (row) return row;
	const summary = el("summary", {}, el("span", { class: "label", text: toolLabel(name) }), el("span", { class: "args", text: summarizeArgs(args) }));
	row = el("details", { class: "tool running" }, summary);
	row.dataset.name = name;
	toolRows.set(id, row);
	updateTool(row, name, args);
	return row;
}

/** Arguments arrive after the tool call starts; files that Sub-Sub writes get an Open button. */
function updateTool(row, name, args) {
	if (!args || !Object.keys(args).length) return;
	row.querySelector(".args").textContent = summarizeArgs(args);
	if (args.path && (name === "write" || name === "edit") && !row.querySelector(".open")) {
		row.querySelector("summary").append(
			el("button", {
				type: "button",
				class: "open",
				text: t("open"),
				onclick: (e) => {
					e.preventDefault();
					openNote(args.path);
				},
			}),
		);
	}
}

function finishTool(id, result, isError) {
	const row = toolRows.get(id);
	if (!row) return;
	row.classList.remove("running");
	row.classList.add(isError ? "error" : "done");
	const text = textOf(result?.content ?? result);
	row.querySelector("pre")?.remove();
	if (text) row.append(el("pre", { text: text.length > 6000 ? `${text.slice(0, 6000)}\n...` : text }));
	if (isError) row.querySelector(".label").textContent = `${toolLabel(row.dataset.name)} (${t("failed")})`;
	// An applied library change gets an Undo button; it runs /undo with its id, which previews first.
	const jid = !isError && !/undo/.test(row.dataset.name) && /"journal_id":\s*"(\d{8}-\d{6}-\d{2}-[a-z_]+)"/.exec(text ?? "")?.[1];
	if (jid && !row.querySelector(".undo")) {
		row.querySelector("summary").append(
			el("button", {
				type: "button",
				class: "open undo",
				text: t("undo"),
				title: t("undoTitle"),
				onclick: (e) => {
					e.preventDefault();
					if (busy) return note(t("busy"), "warning");
					sendMessage(`/undo ${jid}`);
				},
			}),
		);
	}
}

function attachCopyButtons(root) {
	for (const pre of root.querySelectorAll("pre")) {
		if (pre.parentElement?.classList.contains("pre-wrap")) continue;
		const wrap = el("div", { class: "pre-wrap" });
		pre.parentNode.insertBefore(wrap, pre);
		wrap.append(pre);
		const btn = el("button", {
			type: "button",
			class: "copy-btn",
			text: t("copy"),
			onclick: async () => {
				const code = pre.querySelector("code")?.innerText ?? pre.innerText;
				try {
					await navigator.clipboard.writeText(code);
					btn.textContent = t("copied");
					btn.classList.add("copied");
					setTimeout(() => {
						btn.textContent = t("copy");
						btn.classList.remove("copied");
					}, 2000);
				} catch {
					btn.textContent = t("error");
				}
			},
		});
		wrap.append(btn);
	}
}

/** A container for one assistant message; blocks are keyed by content index. */
function startAssistant() {
	clearEmpty();
	const box = el("div", { class: "msg assistant" });
	log.append(box);
	currentMsg = { box, blocks: new Map(), raf: 0 };
	return currentMsg;
}

function block(msg, index, kind) {
	let b = msg.blocks.get(index);
	if (!b) {
		b = { kind, text: "", node: kind === "text" ? el("div", { class: "md" }) : null };
		msg.blocks.set(index, b);
		if (b.node) msg.box.append(b.node);
	}
	return b;
}

function paint(msg) {
	if (msg.raf) return;
	msg.raf = requestAnimationFrame(() => {
		msg.raf = 0;
		for (const b of msg.blocks.values()) if (b.kind === "text" && b.dirty) {
			b.node.innerHTML = md(b.text);
			attachCopyButtons(b.node);
			b.dirty = false;
		}
		scrollDown();
	});
}

function renderAssistantFinal(message, msg = startAssistant()) {
	msg.box.replaceChildren();
	msg.blocks.clear();
	let fullText = "";
	for (const c of message.content ?? []) {
		if (c.type === "text" && c.text?.trim()) {
			fullText += (fullText ? "\n\n" : "") + c.text;
			const node = el("div", { class: "md" });
			node.innerHTML = md(c.text);
			node.dataset.md = c.text;
			attachCopyButtons(node);
			attachTableButtons(node, `Sub-Sub-${new Date().toISOString().slice(0, 10)}`);
			msg.box.append(node);
		} else if (c.type === "toolCall") {
			const row = toolRow(c.id, c.name, c.arguments);
			updateTool(row, c.name, c.arguments);
			msg.box.append(row);
		}
	}
	if (fullText.trim()) {
		const actions = el(
			"div",
			{ class: "msg-actions" },
			el("button", {
				type: "button",
				class: "msg-action-btn",
				text: t("copyNote"),
				onclick: async (e) => {
					const btn = e.currentTarget;
					try {
						await navigator.clipboard.writeText(fullText);
						btn.textContent = t("copied");
						btn.classList.add("copied");
						setTimeout(() => {
							btn.textContent = t("copyNote");
							btn.classList.remove("copied");
						}, 2000);
					} catch {
						btn.textContent = t("error");
					}
				},
			}),
		);
		msg.box.append(actions);
	}
	if (message.stopReason === "error" && message.errorMessage) msg.box.append(errorNote(message.errorMessage));
	if (message.stopReason === "aborted") msg.box.append(el("div", { class: "note", text: t("stopped") }));
	if (!msg.box.children.length) msg.box.remove();
	scrollDown();
}

function renderHistory(messages) {
	log.replaceChildren();
	toolRows.clear();
	for (const m of messages ?? []) {
		if (m.role === "user") {
			const txt = textOf(m.content).trim();
			if (txt === "/subsub-refresh") continue;
			userMessage(txt);
		}
		else if (m.role === "assistant") renderAssistantFinal(m);
		else if (m.role === "toolResult") finishTool(m.toolCallId, m, m.isError);
		else if (m.role === "custom" && m.display) note(textOf(m.content));
		else if (m.role === "compactionSummary" || m.role === "branchSummary") note(t("earlier"));
	}
	for (const row of toolRows.values()) if (row.classList.contains("running")) row.classList.replace("running", "done");
	// The history is finished: a reply that streams after it (a reload during a turn) gets a box of its own.
	currentMsg = null;
	renderEmpty();
	scrollDown(true);
}

function setBusy(b) {
	busy = b;
	$("stop").hidden = !b;
	if (b && !working) {
		working = el("div", { class: "working", text: t("working") });
		log.append(working);
		scrollDown();
	} else if (!b && working) {
		working.remove();
		working = null;
	}
	if (working) log.append(working); // keep it last
}

// A model request can hang at the provider: pi then waits with no limit and the page says "Working" for ever.
// After two minutes with no event, while no tool runs and no question is open, the page says what to do.
const QUIET_MS = 120_000;
let lastEvent = Date.now();
setInterval(() => {
	if (!working) return;
	const toolRunning = [...toolRows.values()].some((r) => r.classList.contains("running"));
	const quiet = busy && !toolRunning && !$("dialog").open && Date.now() - lastEvent > QUIET_MS;
	const text = quiet ? t("workingQuiet") : t("working");
	if (working.textContent !== text) {
		working.textContent = text;
		working.classList.toggle("quiet", quiet);
	}
}, 5000);

// ---------------------------------------------------------------- events from Sub-Sub

function onEvent(ev) {
	lastEvent = Date.now();
	switch (ev.type) {
		case "hello":
			lang = ev.lang === "pt" ? "pt" : "en";
			applyLang();
			state = ev.state ?? state;
			session = ev.session ?? null;
			commands = ev.commands ?? [];
			providers = ev.providers ?? [];
			$("version").textContent = ev.version ? `v${ev.version}` : "";
			renderHeader();
			renderHistory(ev.messages);
			if (ev.error) note(ev.error, "error");
			setBusy(!!ev.busy);
			dialogs.length = 0;
			for (const d of ev.dialogs ?? []) dialogs.push(d);
			dropStaleDialog();
			nextDialog();
			loadSessions();
			break;
		case "subsub_state":
			state = ev.state;
			renderHeader();
			break;
		case "agent_start":
			setBusy(true);
			break;
		case "agent_settled":
			setBusy(false);
			currentMsg = null;
			// A tool call that never ran (Stop while the model was still writing it) must not pulse for ever.
			for (const row of toolRows.values()) if (row.classList.contains("running")) row.classList.replace("running", "done");
			refreshSession();
			break;
		case "message_start":
			if (ev.message?.role === "user") {
				const txt = shownText(textOf(ev.message.content).trim());
				if (txt !== "/subsub-refresh") userMessage(txt);
			}
			else if (ev.message?.role === "assistant") startAssistant();
			else if (ev.message?.role === "custom" && ev.message.display) note(textOf(ev.message.content));
			if (working) log.append(working);
			break;
		case "message_update": {
			const a = ev.assistantMessageEvent;
			const msg = currentMsg ?? startAssistant();
			if (a.type === "text_delta") {
				const b = block(msg, a.contentIndex, "text");
				b.text += a.delta;
				b.dirty = true;
				paint(msg);
			} else if (a.type === "text_end") {
				const b = block(msg, a.contentIndex, "text");
				b.text = a.content ?? b.text;
				b.dirty = true;
				paint(msg);
			} else if (a.type === "toolcall_start") {
				const b = block(msg, a.contentIndex, "tool");
				b.id = a.id;
				msg.box.append(toolRow(a.id, a.toolName, {}));
			} else if (a.type === "toolcall_end" && a.toolCall) {
				const row = toolRow(a.toolCall.id, a.toolCall.name, a.toolCall.arguments);
				updateTool(row, a.toolCall.name, a.toolCall.arguments);
				if (!row.isConnected) msg.box.append(row);
			}
			if (working) log.append(working);
			break;
		}
		case "message_end":
			if (ev.message?.role === "assistant") {
				renderAssistantFinal(ev.message, currentMsg ?? startAssistant());
				currentMsg = null;
			}
			if (working) log.append(working);
			break;
		case "tool_execution_start": {
			const row = toolRow(ev.toolCallId, ev.toolName, ev.args);
			updateTool(row, ev.toolName, ev.args);
			if (!row.isConnected) (currentMsg?.box ?? log).append(row);
			break;
		}
		case "tool_execution_end":
			finishTool(ev.toolCallId, ev.result, ev.isError);
			break;
		case "extension_ui_request":
			if (ev.method === "notify") {
				// The mode buttons show the mode; these confirmations would only repeat it.
				if (/^Sub-Sub: (Librarian|Researcher) mode\./.test(ev.message)) break;
				note(ev.message, ev.notifyType === "error" ? "error" : ev.notifyType === "warning" ? "warning" : "info", /\n/.test(ev.message));
			} else if (ev.method === "set_editor_text") {
				input.value = String(ev.text ?? "");
				input.focus();
				autosize();
			} else {
				dialogs.push(ev);
				nextDialog();
			}
			break;
		case "dialog_closed": {
			const i = dialogs.findIndex((d) => d.id === ev.id);
			if (i >= 0) dialogs.splice(i, 1);
			if (shownDialog?.id === ev.id) {
				shownDialog = null;
				$("dialog").close();
				nextDialog();
			}
			break;
		}
		case "auto_retry_start":
			note(`${ev.errorMessage ?? ""} (${ev.attempt}/${ev.maxAttempts})`, "warning");
			break;
		case "extension_error":
			note(ev.error, "error");
			break;
		case "agent_exit":
			setBusy(false);
			dialogs.length = 0;
			dropStaleDialog();
			log.append(
				el(
					"div",
					{ class: "note error" },
					el("div", { text: t("agentExit") }),
					ev.stderr ? el("pre", { class: "small", text: ev.stderr }) : null,
					el("button", { type: "button", class: "primary small", text: t("startAgain"), onclick: () => api("/api/restart", {}).catch((e) => note(e.message, "error")) }),
				),
			);
			scrollDown(true);
			break;
	}
}

async function refreshSession() {
	// The session file exists only after the first message; then the list can mark it.
	try {
		session = await api("/api/state");
	} catch {
		/* the stream reconnects */
	}
	renderBanner();
	loadSessions();
}

// ---------------------------------------------------------------- dialogs (approvals)

function dialogTitle(d) {
	const all = String(d.title ?? "").replace(/^Sub-Sub:\s*/, "");
	// A note in brackets at the end ("(the library changed; ...)") stays after the friendly title. The terminal does the same (src/words.ts).
	const note = all.match(/^(.*\?)( \(.+\))$/);
	if (note) {
		const head = dialogTitle({ title: note[1] });
		return head === note[1] ? all : head + note[2];
	}
	const raw = all;
	let m;
	// The program sends the title in the user's language; both forms get the same friendly title.
	// The tool labels are actions ("tag items", "apply a tag review note"): the English title is the action itself.
	const upper = (s) => s.charAt(0).toUpperCase() + s.slice(1);
	if ((m = raw.match(/^(?:apply|aplicar) (\S+)\?$/))) return upper(t("apply", { x: toolLabel(m[1]) }));
	if ((m = raw.match(/^(?:run|executar) (\S+)\?$/))) return upper(t("run", { x: toolLabel(m[1]) }));
	if (raw === "undo?" || raw === "anular?") return t("undoAsk");
	if ((m = raw.match(/^(?:write the Starbuck report to|escrever o relatório do Starbuck em) (.+)\?$/))) return t("starbuckReport", { x: m[1] });
	if ((m = raw.match(/^(?:let Starbuck change the bibliography of|deixar o Starbuck alterar a bibliografia de) (.+)\?$/))) return t("starbuckFix", { x: m[1] });
	if ((m = raw.match(/^(write|edit) (.+)\?$/))) return t("write", { x: m[2] });
	return raw;
}

/** Colour "+ added" and "- removed" parts, as the terminal does. */
function paintPreview(pre, text) {
	pre.replaceChildren();
	const seg = /(^|: |; )([+-] [^;]+)/g;
	for (const line of String(text ?? "").split("\n")) {
		let last = 0;
		for (const m of line.matchAll(seg)) {
			const start = m.index + m[1].length;
			if (start > last) pre.append(line.slice(last, start));
			pre.append(el("span", { class: m[2].startsWith("+") ? "add" : "rem", text: m[2] }));
			last = start + m[2].length;
		}
		if (last < line.length) pre.append(line.slice(last));
		pre.append("\n");
	}
}

/** Close the dialog on screen if Sub-Sub no longer waits for it (pi restarted, or another tab answered). */
function dropStaleDialog() {
	if (shownDialog && !dialogs.some((d) => d.id === shownDialog.id)) {
		shownDialog = null;
		if ($("dialog").open) $("dialog").close();
	}
}

/**
 * An approval with a list: an import whose items can be left out one by one. pi has no such dialog, so Sub-Sub sends an editor dialog
 * whose text is this JSON (choosePrefill in src/dialogs.ts); the answer is the JSON list of the ids that are kept.
 */
function parseChoose(prefill) {
	if (typeof prefill !== "string" || !prefill.startsWith("{")) return null;
	try {
		const v = JSON.parse(prefill);
		if (v?.kind !== "subsub-choose" || !Array.isArray(v.items)) return null;
		const items = v.items.filter((i) => typeof i?.id === "string" && typeof i?.line === "string");
		return items.length ? { head: String(v.head ?? ""), items, tail: String(v.tail ?? "") } : null;
	} catch {
		return null;
	}
}

function nextDialog() {
	if (shownDialog || !dialogs.length) return;
	const d = dialogs[0];
	shownDialog = d;
	const dlg = $("dialog");
	const choose = d.method === "editor" ? parseChoose(d.prefill) : null;
	// An approval: yes or no for the whole preview, or a list whose items can be left out.
	const approval = d.method === "confirm" || Boolean(choose);
	$("dialog-kicker").textContent = approval ? t("previewKicker") : "";
	$("dialog-title").textContent = dialogTitle(d);
	const hint = $("dialog-hint");
	hint.textContent = choose ? t("chooseHint") : approval ? t("approveHint") : "";
	hint.hidden = !approval;
	const pre = $("dialog-message");
	pre.hidden = !d.message || Boolean(choose);
	if (d.message && !choose) paintPreview(pre, d.message);
	const body = $("dialog-body");
	body.replaceChildren();
	const buttons = $("dialog-buttons");
	buttons.replaceChildren();
	buttons.classList.toggle("choices", d.method === "select" && (d.options ?? []).some((o) => o.length > 24));
	// Keys typed and clicks made just before the dialog opened (a message being written, the second click of a double click
	// on the previous dialog) must not answer it.
	const openedAt = performance.now();
	const tooSoon = () => performance.now() - openedAt < 700;
	let sent = false;
	const answer = async (reply) => {
		if (sent) return; // one answer per dialog
		sent = true;
		try {
			await api("/api/dialog", { id: d.id, ...reply });
		} catch (err) {
			sent = false;
			note(err.message, "error");
		}
	};
	const click = (reply) => () => {
		if (!tooSoon()) answer(reply);
	};
	$("dialog-form").onsubmit = (e) => e.preventDefault();
	const kept = () => (choose ? [...body.querySelectorAll("input[type=checkbox]")].filter((b) => b.checked).map((b) => b.value) : []);
	const yesChosen = () => {
		const keep = kept();
		if (keep.length) answer({ value: JSON.stringify(keep) });
	};
	if (choose) {
		const yes = el("button", { type: "button", class: "primary", onclick: () => !tooSoon() && yesChosen() });
		const count = () => {
			const k = kept().length;
			yes.textContent = t("yesSome", { k, n: choose.items.length });
			yes.disabled = k === 0;
			for (const row of body.querySelectorAll("label")) row.classList.toggle("out", !row.querySelector("input").checked);
		};
		const box = el("div", { class: "preview pick" });
		if (choose.head) box.append(el("div", { class: "pick-head", text: choose.head }));
		for (const it of choose.items) box.append(el("label", {}, el("input", { type: "checkbox", value: it.id, checked: true, onchange: count }), el("span", { text: it.line })));
		if (choose.tail) box.append(el("div", { class: "pick-tail", text: choose.tail }));
		body.append(box);
		buttons.append(
			el("span", { class: "modal-shortcut-hint", text: t("chooseShortcutHint") }),
			el("button", { type: "button", class: "secondary", text: t("no"), onclick: click({ cancelled: true }) }),
			yes,
		);
		count();
	} else if (d.method === "confirm") {
		buttons.append(
			el("span", { class: "modal-shortcut-hint", text: t("confirmShortcutHint") }),
			el("button", { type: "button", class: "secondary", text: t("no"), onclick: click({ confirmed: false }) }),
			el("button", { type: "button", class: "primary", text: t("yes"), onclick: click({ confirmed: true }) }),
		);
	} else if (d.method === "select") {
		for (const o of d.options ?? []) buttons.append(el("button", { type: "button", class: "secondary", text: o, onclick: click({ value: o }) }));
		buttons.append(el("button", { type: "button", class: "ghost", text: t("cancel"), onclick: () => answer({ cancelled: true }) }));
	} else {
		const field = d.method === "editor" ? el("textarea", {}) : el("input", { type: "text", placeholder: d.placeholder ?? "" });
		field.value = d.prefill ?? "";
		body.append(field);
		$("dialog-form").onsubmit = (e) => {
			e.preventDefault();
			answer({ value: field.value });
		};
		buttons.append(
			el("button", { type: "button", class: "ghost", text: t("cancel"), onclick: () => answer({ cancelled: true }) }),
			el("button", { type: "button", class: "primary", text: t("ok"), onclick: () => !tooSoon() && answer({ value: field.value }) }),
		);
	}
	const yesKeys = lang === "pt" ? ["s", "S", "y", "Y"] : ["y", "Y"];
	dlg.onkeydown = (e) => {
		if (approval) {
			if (e.repeat || tooSoon()) {
				// Escape still declines (through oncancel); Enter and Space would press the focused button.
				if (e.key !== "Escape" && e.key !== "Tab") e.preventDefault();
				return;
			}
			if (yesKeys.includes(e.key) || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
				e.preventDefault();
				if (choose) yesChosen();
				else answer({ confirmed: true });
			} else if (e.key === "n" || e.key === "N") {
				e.preventDefault();
				answer(choose ? { cancelled: true } : { confirmed: false });
			}
		}
	};
	dlg.oncancel = (e) => {
		e.preventDefault();
		answer(d.method === "confirm" ? { confirmed: false } : { cancelled: true });
	};
	if (!dlg.open) dlg.showModal();
	// A list: the first item has the focus, so Space leaves it out and Tab goes on to the next.
	(choose ? body.querySelector("input") : buttons.querySelector(d.method === "confirm" ? ".secondary" : "button"))?.focus();
}

// ---------------------------------------------------------------- models and keys

/** Open the model dialog; a failure becomes a note, not an unhandled rejection. */
function showModels() {
	openModels().catch((err) => note(err.message, "warning"));
}

async function openModels() {
	const dlg = $("model-dialog");
	// Name the mode the choice is saved for; "both modes" is a choice for this time only.
	dlg.querySelector("h2").textContent = t(mode() === "librarian" ? "modelTitleLibrarian" : "modelTitleResearcher");
	$("model-both").checked = false;
	const ul = $("models");
	ul.replaceChildren(el("li", { class: "empty-models", text: "…" }));
	const sel = $("login-provider");
	sel.replaceChildren(...providers.map((p) => el("option", { value: p.id, text: p.label })), el("option", { value: OTHER_PROVIDER, text: t("otherProvider") }));
	const link = $("login-link");
	const setLink = () => {
		const p = providers.find((x) => x.id === sel.value);
		const other = sel.value === OTHER_PROVIDER;
		link.hidden = other;
		link.href = p?.url ?? "#";
		$("login-url-row").hidden = !other;
		$("login-model-row").hidden = !other;
		$("login-url").required = other;
		$("login-model").required = other;
		$("login-key").required = !other;
		const free = { google: "freeGoogle", openrouter: "freeOpenRouter", "mistral-plan": "planMistral" }[sel.value];
		$("login-free").hidden = !free;
		$("login-free").textContent = free ? t(free) : "";
		$("login-where").textContent = other ? t("otherNote") : p?.where ? t(`where_${p.where}`) : "";
	};
	sel.onchange = setLink;
	setLink();
	if (!dlg.open) dlg.showModal();
	let models = [];
	let recommended = [];
	try {
		const data = await api("/api/models");
		models = data.models ?? [];
		recommended = data.recommended ?? [];
	} catch (err) {
		note(err.message, "error");
	}
	const cur = state?.model ?? session?.model;
	const specOf = (m) => `${m.provider}/${m.id}`;
	const isCurrent = (m) => cur && cur.provider === m.provider && cur.id === m.id;
	const available = new Set(models.map(specOf));
	// Recommended for this mode first (also when the provider has no key yet), then the rest.
	const mine = recommended.filter((r) => r.modes.includes(mode()));
	const recSpecs = new Set(mine.map((r) => r.spec));
	const others = models
		.filter((m) => !recSpecs.has(specOf(m)))
		.sort((a, b) => Number(isCurrent(b)) - Number(isCurrent(a)) || specOf(a).localeCompare(specOf(b)));
	const choose = async (m) => {
		if (busy) return note(t("busy"), "warning");
		try {
			await api("/api/model", { provider: m.provider, id: m.id, both: $("model-both").checked });
			dlg.close();
		} catch (err) {
			note(err.message, "error");
		}
	};
	const row = (m, rec) => {
		const spec = specOf(m);
		const can = available.has(spec);
		const label = providers.find((p) => p.id === m.provider)?.label ?? m.provider;
		return el(
			"li",
			{ "data-spec": spec.toLowerCase() },
			el(
				"button",
				{
					type: "button",
					class: [isCurrent(m) ? "current" : "", rec ? "rec" : "", can ? "" : "needs-key"].join(" ").trim(),
					// Without a key, the click goes to the form below: that provider, and the key field.
					onclick: () => {
						if (can) return choose(m);
						if (providers.some((p) => p.id === m.provider)) {
							sel.value = m.provider;
							setLink();
						}
						$("login-key").focus();
					},
				},
				el("span", { class: "model-name", text: spec }),
				rec ? el("span", { class: "model-tag", text: t(`rec_${rec.why}`) }) : null,
				rec && !can ? el("span", { class: "model-why", text: t("needsKey", { x: label }) }) : null,
			),
		);
	};
	const search = $("model-search");
	const render = () => {
		const q = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
		const hit = (spec) => q.every((w) => spec.toLowerCase().includes(w));
		const recRows = mine.filter((r) => hit(r.spec)).map((r) => {
			const i = r.spec.indexOf("/");
			return row({ provider: r.spec.slice(0, i), id: r.spec.slice(i + 1) }, r);
		});
		const rest = others.filter((m) => hit(specOf(m))).map((m) => row(m, null));
		ul.replaceChildren();
		if (recRows.length) ul.append(el("li", { class: "models-group", text: t("recommended") }), ...recRows);
		if (rest.length) ul.append(el("li", { class: "models-group", text: t(recRows.length ? "otherModels" : "allModels") }), ...rest);
		if (!recRows.length && !rest.length) ul.append(el("li", { class: "empty-models", text: models.length ? t("noMatch") : t("noModels") }));
	};
	search.value = "";
	search.oninput = render;
	search.onkeydown = (e) => {
		if (e.key === "Enter") {
			e.preventDefault();
			ul.querySelector("button:not(.needs-key)")?.click();
		}
	};
	render();
	search.focus();
}

$("login-form")?.addEventListener("submit", async (e) => {
	e.preventDefault();
	const btn = $("login-save");
	btn.disabled = true;
	btn.textContent = t("saving");
	try {
		await api("/api/login", { provider: $("login-provider").value, key: $("login-key").value, baseUrl: $("login-url").value, model: $("login-model").value });
		$("login-key").value = "";
		note(t("saved"));
		await openModels();
	} catch (err) {
		note(err.message, "error");
	} finally {
		btn.disabled = false;
		btn.textContent = t("save");
	}
});

// ---------------------------------------------------------------- composer

const input = $("input");

function autosize() {
	input.style.height = "auto";
	input.style.height = `${Math.min(input.scrollHeight + 2, window.innerHeight * 0.4)}px`;
	suggest();
}

let lastSent = { message: "", at: 0 };
async function sendMessage(text) {
	const message = text.trim();
	if (!message) return false;
	// A double click on an action or library button, or a double Enter, sends the request once.
	const now = performance.now();
	if (message === lastSent.message && now - lastSent.at < 1000) return true;
	lastSent = { message, at: now };
	const name = message.startsWith("/") ? message.slice(1).split(/\s/)[0] : "";
	const isTemplate = name && commands.some((c) => c.name === name && c.source === "prompt");
	// Plain messages are kept too: a template sent while a plain message waits must not take the plain message's place.
	const entry = isTemplate || !name ? { message, isTemplate: Boolean(isTemplate) } : null;
	if (entry) sentTemplates.push(entry);
	try {
		const r = await api("/api/prompt", { message });
		// pi took the message without a turn (Sub-Sub stopped it, for example a Researcher command in the Librarian): it never comes back.
		const i = entry && r?.disposition === "handled" ? sentTemplates.indexOf(entry) : -1;
		if (i >= 0) sentTemplates.splice(i, 1);
		return true;
	} catch (err) {
		const i = entry ? sentTemplates.indexOf(entry) : -1;
		if (i >= 0) sentTemplates.splice(i, 1);
		if (err.message === "nomodel") {
			// Keep what the user wrote, and show where to connect a provider.
			if (!input.value.trim()) {
				input.value = message;
				autosize();
			}
			note(t("noModelSend"), "warning");
			showModels();
			return false;
		}
		note(err.message, "error");
		return false;
	}
}

let suggestIndex = 0;
function suggest() {
	const box = $("suggest");
	const v = input.value;
	// "/lit-note " (a command and a space): show what it needs.
	const chosen = /^\/(\S+) $/.exec(v) && commands.find((c) => c.name === v.slice(1, -1));
	if (chosen?.hint) {
		box.replaceChildren(el("div", { class: "hint-row" }, el("span", { class: "name", text: `/${chosen.name}` }), el("span", { class: "desc", text: chosen.hint })));
		box.hidden = false;
		box.list = null;
		return;
	}
	if (!/^\/\S*$/.test(v)) {
		box.hidden = true;
		return;
	}
	const q = v.slice(1).toLowerCase();
	const list = commands.filter((c) => !c.name.startsWith("subsub-") && c.name.toLowerCase().startsWith(q)).slice(0, 12);
	if (!list.length) {
		box.hidden = true;
		return;
	}
	suggestIndex = Math.min(suggestIndex, list.length - 1);
	box.replaceChildren(
		...list.map((c, i) =>
			el(
				"button",
				{
					type: "button",
					role: "option",
					"aria-selected": String(i === suggestIndex),
					onclick: () => pick(c),
				},
				el("span", { class: "name", text: c.hint ? `/${c.name} ${c.hint}` : `/${c.name}` }),
				el("span", { class: "desc", text: (c.description ?? "").replace(/^Sub-Sub:\s*/, "") }),
			),
		),
	);
	box.hidden = false;
	box.list = list;
}
function pick(c) {
	input.value = `/${c.name} `;
	input.focus();
	suggest();
}

input.addEventListener("input", () => {
	suggestIndex = 0;
	autosize();
});
input.addEventListener("keydown", (e) => {
	const box = $("suggest");
	if (!box.hidden && box.list) {
		if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			e.preventDefault();
			suggestIndex = (suggestIndex + (e.key === "ArrowDown" ? 1 : -1) + box.list.length) % box.list.length;
			suggest();
			return;
		}
		if (e.key === "Tab") {
			e.preventDefault();
			pick(box.list[suggestIndex]);
			return;
		}
		if (e.key === "Escape") {
			box.hidden = true;
			return;
		}
	}
	if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
		e.preventDefault();
		$("composer").requestSubmit();
	}
});
$("composer").addEventListener("submit", (e) => {
	e.preventDefault();
	const text = input.value;
	if (!text.trim()) return;
	input.value = "";
	autosize();
	// Not sent (pi stopped, an error): the text comes back, unless the user has started a new one.
	sendMessage(text).then((ok) => {
		if (!ok && !input.value.trim()) {
			input.value = text;
			autosize();
		}
	});
});
$("stop").addEventListener("click", () => api("/api/abort", {}).catch(() => {}));
$("new-btn").addEventListener("click", async () => {
	closeSide();
	if (busy) return note(t("busy"), "warning");
	try {
		await api("/api/new", {});
	} catch (err) {
		note(err.message, "error");
	}
});
for (const b of document.querySelectorAll(".modes button")) {
	b.addEventListener("click", () => {
		if (b.dataset.mode !== mode()) sendMessage(`/${b.dataset.mode}`);
	});
}
$("starbuck-toggle").addEventListener("change", async (e) => {
	const on = e.target.checked;
	e.target.disabled = true;
	try {
		await api("/api/addons", { starbuck: on });
		note(t(on ? "starbuckOn" : "starbuckOff"), "info");
	} catch (err) {
		e.target.checked = !on;
		note(err.message, "warning");
	} finally {
		e.target.disabled = false;
	}
});
$("model-btn").addEventListener("click", showModels);
$("model-btn-side").addEventListener("click", () => {
	closeSide();
	showModels();
});
$("model-close").addEventListener("click", () => $("model-dialog").close());
$("main").addEventListener("click", () => {
	if ($("side").classList.contains("open")) closeSide();
});
$("menu-btn").addEventListener("click", (e) => {
	e.stopPropagation();
	if (!narrow()) {
		const app = document.querySelector(".app");
		app.classList.toggle("side-collapsed");
		const collapsed = app.classList.contains("side-collapsed");
		$("menu-btn").setAttribute("aria-expanded", String(!collapsed));
		store.set("subsub-side-collapsed", String(collapsed));
	} else {
		const side = $("side");
		side.classList.toggle("open");
		$("menu-btn").setAttribute("aria-expanded", String(side.classList.contains("open")));
	}
});
$("width-btn")?.addEventListener("click", toggleLayout);
$("theme-btn")?.addEventListener("click", toggleTheme);
$("theme-btn-side")?.addEventListener("click", () => {
	closeSide();
	toggleTheme();
});
$("side").addEventListener("click", (e) => {
	const box = e.target.closest(".fold")?.closest("[data-fold]");
	if (box) setFold(box, !box.classList.contains("folded"));
});
for (const box of document.querySelectorAll(".side section[data-fold]")) setFold(box, folded.has(box.dataset.fold));
$("session-search")?.addEventListener("input", (e) => renderSessionsList(e.target.value));
$("library-search").addEventListener("input", searchLibrary);
$("notes-btn").addEventListener("click", () => ($("note-pane").hidden ? showNoteList() : showPane(false)));
$("note-back").addEventListener("click", showNoteList);
$("note-close").addEventListener("click", () => showPane(false));
$("refs-btn").addEventListener("click", () => ($("refs-pane").hidden ? showRefsPane(true) : showRefsPane(false)));
$("refs-close").addEventListener("click", () => showRefsPane(false));
$("refs-form").addEventListener("submit", runRefsCheck);
$("refs-judge-btn").addEventListener("click", openJudgeDialog);
$("judge-close").addEventListener("click", () => $("judge-dialog").close());
$("judge-form").addEventListener("submit", saveJudge);
$("judge-remove").addEventListener("click", removeJudge);
$("refs-pane").addEventListener("keydown", (e) => {
	if (e.key === "Escape") showRefsPane(false);
});
// Reading mode for notes: larger type and wider spacing, remembered on this computer.
function setReading(on) {
	$("note-pane").classList.toggle("reading", on);
	$("note-read").setAttribute("aria-pressed", String(on));
	store.set("subsub-reading", String(on));
}
$("note-read").addEventListener("click", () => setReading(!$("note-pane").classList.contains("reading")));
setReading(store.get("subsub-reading") === "true");
$("note-app").addEventListener("click", () => noteShown && api("/api/open", { path: noteShown.path }).catch((err) => note(err.message, "warning")));
$("note-filter").addEventListener("input", renderNoteList);
$("note-pane").addEventListener("keydown", (e) => {
	if (e.key === "Escape") showPane(false);
});
// Links to notes, in replies and in notes: [[wikilinks]], .md paths in code, relative .md links.
document.addEventListener("click", (e) => {
	const a = e.target.closest?.("a[data-note]");
	if (!a) return;
	e.preventDefault();
	openNote(a.dataset.note);
});
$("export-btn")?.addEventListener("click", exportConversation);
$("quit-btn").addEventListener("click", async () => {
	try {
		await api("/api/quit", {});
	} catch {
		/* closing */
	}
	stream?.close();
	document.body.replaceChildren(el("p", { class: "empty", text: t("quitDone") }));
});

// ---------------------------------------------------------------- the event stream

let stream = null;
let lostNote = null;
function connect() {
	stream = new EventSource("/api/events");
	stream.onmessage = (m) => {
		lostNote?.remove();
		lostNote = null;
		let ev;
		try {
			ev = JSON.parse(m.data);
		} catch {
			return;
		}
		onEvent(ev);
	};
	stream.onerror = () => {
		if (!lostNote) lostNote = note(t("disconnected"), "warning");
	};
}

setTheme(currentTheme);
updateLayoutUI();
if (store.get("subsub-side-collapsed") === "true" && !narrow()) {
	document.querySelector(".app")?.classList.add("side-collapsed");
	$("menu-btn")?.setAttribute("aria-expanded", "false");
}
applyLang();
connect();
