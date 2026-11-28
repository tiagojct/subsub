/**
 * Turn a dry-run result from the Zotero servers into a short text that the user
 * reads in the approval dialog. Plain ASCII, at most about 20 lines.
 */

const MAX_LINES = 14;

export type Lang = "en" | "pt";

/** The words of the preview in English and European Portuguese; tags, titles and values stay as they are. */
const WORDS = {
	en: {
		more: (n: number) => `... and ${n} more`,
		moreChars: (n: number) => `[${n} more characters not shown]`,
		empty: "(empty)",
		change: "(change)",
		undo: "Undo",
		already: "ALREADY APPLIED",
		drift: (n: number) => `${n} item(s) changed after the note was written; the note overwrites them:`,
		now: "now",
		none: "(none)",
		wouldChange: (n: number) => `${n} item(s) would change.`,
		inShort: (listed: number, total: number) => (listed < total ? `In short (in the ${listed} items listed):` : "In short:"),
		items: "Items:",
		itemsN: (n: number) => `${n} item(s)`,
		changed: "changed",
		wouldImport: (n: number) => `${n} item(s) would be imported:`,
		noAbstract: "(no abstract)",
		wouldAttach: (n: number) => `${n} PDF(s) would be attached:`,
		wouldParent: (n: number) => `${n} file(s) or note(s) would get a parent item:`,
		newItem: "new",
		existingItem: "existing item",
		newCollection: "New collection",
		inside: "inside",
		noteOn: "Note on",
		link: "Link",
		skipped: "Skipped",
		errors: "Errors",
	},
	pt: {
		more: (n: number) => `... e mais ${n}`,
		moreChars: (n: number) => `[mais ${n} caracteres não mostrados]`,
		empty: "(vazio)",
		change: "(alteração)",
		undo: "Anular",
		already: "JÁ APLICADO",
		drift: (n: number) => `${n} item(ns) mudaram depois de a nota ser escrita; a nota substitui-os:`,
		now: "agora",
		none: "(nenhuma)",
		wouldChange: (n: number) => `${n} item(ns) vão mudar.`,
		inShort: (listed: number, total: number) => (listed < total ? `Em resumo (nos ${listed} itens listados):` : "Em resumo:"),
		items: "Itens:",
		itemsN: (n: number) => `${n} item(ns)`,
		changed: "alterado",
		wouldImport: (n: number) => `${n} item(ns) vão ser importados:`,
		noAbstract: "(sem resumo)",
		wouldAttach: (n: number) => `${n} PDF(s) vão ser anexados:`,
		wouldParent: (n: number) => `${n} ficheiro(s) ou nota(s) vão ter um item principal:`,
		newItem: "novo",
		existingItem: "item existente",
		newCollection: "Nova coleção",
		inside: "dentro de",
		noteOn: "Nota sobre",
		link: "Ligação",
		skipped: "Ignorados",
		errors: "Erros",
	},
};

type Obj = Record<string, unknown>;

/** The objects of a list from the server; anything else (a missing list, a null row) is left out, so a preview never fails on it. */
const objs = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter((x): x is Obj => Boolean(x) && typeof x === "object") : []);

function s(v: unknown, n = 90): string {
	const t = typeof v === "string" ? v : (JSON.stringify(v) ?? ""); // undefined: a field the server left out
	return t.length > n ? `${t.slice(0, n - 3)}...` : t;
}

/** The server cuts a title in its labels at this length, with no mark (label_of in zotero-local-mcp). */
const SERVER_TITLE_CUT = 80;

/**
 * A line of the import preview: the citekey and the title. The server's label ("Lai 2026: The title") repeats the author and year that the
 * citekey (lai2026) already shows, so it is left out; with no citekey, the label stays. The line is not cut here: the dialog wraps it.
 */
function importLabel(r: Obj): string {
	const label = typeof r.item === "string" ? r.item : s(r.item, 300);
	const m = typeof r.citekey === "string" && r.citekey ? label.match(/^.+? (?:\d{4}|n\.d\.): (.+)$/s) : null;
	if (!m) return r.citekey ? `${r.citekey}  ${label}` : label;
	return `${r.citekey}  ${m[1]}${m[1].length >= SERVER_TITLE_CUT ? "..." : ""}`;
}

function importLine(r: Obj, w: (typeof WORDS)[Lang]): string {
	return `${importLabel(r)}${r.has_abstract ? "" : `  ${w.noAbstract}`}`;
}

/** The skipped identifiers and the errors of a preview, as lines. */
function problems(p: Obj, w: (typeof WORDS)[Lang]): string[] {
	const lines: string[] = [];
	const skipped = p.skipped as Obj | undefined;
	if (skipped && typeof skipped === "object" && Object.keys(skipped).length) {
		lines.push(`${w.skipped}: ${Object.keys(skipped).length}`);
		lines.push(...list(Object.entries(skipped).map(([k, v]) => `  ${k}: ${s(v, 70)}`), w).slice(0, 5));
	}
	const errors = p.errors as Obj | undefined;
	if (errors && typeof errors === "object" && Object.keys(errors).length) {
		lines.push(`${w.errors}: ${Object.keys(errors).length}`);
		lines.push(...Object.entries(errors).slice(0, 5).map(([k, v]) => `  ${k}: ${s(v, 70)}`));
	}
	return lines;
}

/** One item of a preview that the user can leave out: the value that names it in the tool's input, and its line in the preview. */
export interface Choice {
	id: string;
	line: string;
}

/** A preview whose items can be left out one by one: the line above the items, the items, and the lines below them. */
export interface Choosable {
	head: string;
	items: Choice[];
	tail: string;
}

/**
 * The items of a preview that the user can leave out before it is applied, or null. For now only an import of two items or more: each
 * row of the preview names the identifier it came from, and that identifier is an entry of the tool's `identifiers`.
 */
export function choosable(tool: string, preview: unknown, lang: Lang = "en"): Choosable | null {
	if (tool !== "zotero_import_identifiers" || !preview || typeof preview !== "object") return null;
	const p = preview as Obj;
	if (!Array.isArray(p.would_import)) return null;
	const rows = objs(p.would_import);
	// Every row must name its identifier, once: otherwise what is left out could not be told apart, and nothing is offered.
	if (rows.length < 2 || rows.length !== p.would_import.length) return null;
	const ids = rows.map((r) => r.identifier);
	if (!ids.every((id): id is string => typeof id === "string" && id.length > 0) || new Set(ids).size !== ids.length) return null;
	const w = WORDS[lang];
	return { head: w.wouldImport(rows.length), items: rows.map((r, i) => ({ id: ids[i], line: importLine(r, w) })), tail: problems(p, w).join("\n") };
}

/**
 * The preview that the kept items alone should give: their rows, in the same order, and no skipped identifiers or errors (those came from
 * the identifiers that are no longer in the call). Applying is allowed only when the server's preview of the smaller call is the same.
 */
export function keptPreview(preview: unknown, keep: string[]): unknown {
	const p = preview as Obj;
	const set = new Set(keep);
	return { ...p, would_import: objs(p.would_import).filter((r) => set.has(r.identifier as string)), skipped: {}, errors: {} };
}

/** What will be written: shown whole up to a large limit, and the rest is counted, never silently cut. */
function whole(v: unknown, w: (typeof WORDS)[Lang], n = 3000): string {
	const t = typeof v === "string" ? v : (JSON.stringify(v) ?? ""); // undefined: a field the server left out
	return t.length > n ? `${t.slice(0, n)} ${w.moreChars(t.length - n)}` : t;
}

function list(rows: string[], w: (typeof WORDS)[Lang], total?: number): string[] {
	const out = rows.slice(0, MAX_LINES);
	const rest = (total ?? rows.length) - out.length;
	if (rest > 0) out.push(w.more(rest));
	return out;
}

function describeChange(c: Obj, w: (typeof WORDS)[Lang]): string {
	const parts: string[] = [];
	if (Array.isArray(c.added) && c.added.length) parts.push(`+ ${c.added.join(", ")}`);
	if (Array.isArray(c.removed) && c.removed.length) parts.push(`- ${c.removed.join(", ")}`);
	for (const [k, v] of Object.entries(c)) {
		if (["key", "item", "added", "removed", "tags_after"].includes(k)) continue;
		if (v && typeof v === "object" && "after" in (v as Obj)) {
			const b = (v as Obj).before;
			parts.push(`${k}: ${s(b || w.empty, 40)} -> ${whole((v as Obj).after, w)}`);
		}
	}
	return `${s(c.item ?? c.key, 60)}: ${parts.join("; ") || w.change}`;
}

/** For a large batch: each tag and field with the number of items it changes, so the whole is readable at once. */
function tally(changes: Obj[], total: number, w: (typeof WORDS)[Lang]): string[] {
	const count = new Map<string, number>();
	const add = (k: string) => count.set(k, (count.get(k) ?? 0) + 1);
	for (const c of changes) {
		for (const tag of Array.isArray(c.added) ? c.added : []) add(`+ ${tag}`);
		for (const tag of Array.isArray(c.removed) ? c.removed : []) add(`- ${tag}`);
		for (const [k, v] of Object.entries(c)) if (v && typeof v === "object" && "after" in (v as Obj)) add(`${k} ${w.changed}`);
	}
	if (!count.size) return [];
	const rank = (k: string) => (k.startsWith("+") ? 0 : k.startsWith("-") ? 1 : 2);
	const rows = [...count].sort((a, b) => rank(a[0]) - rank(b[0]) || b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => `  ${k}: ${w.itemsN(n)}`);
	return [w.inShort(changes.length, total), ...list(rows, w), w.items];
}

export function formatPreview(tool: string, preview: unknown, lang: Lang = "en"): string {
	const w = WORDS[lang];
	if (!preview || typeof preview !== "object") return s(preview, 1500);
	const p = preview as Obj;
	const lines: string[] = [];
	if (p.undoing && typeof p.undoing === "object") {
		const u = p.undoing as Obj;
		lines.push(`${w.undo} ${u.op}: ${s(u.summary, 80)}`);
	}
	if (Array.isArray(p.already_applied) && p.already_applied.length) {
		lines.push(`${w.already}: ${p.already_applied.join(", ")}`);
	}
	const drift = p.changed_since_note as Obj | undefined;
	if (drift && typeof drift === "object" && typeof drift.count === "number") {
		lines.push(w.drift(drift.count));
		const items = Object.entries((drift.items as Obj) ?? {}).map(
			([k, v]) => {
				const now = (v as Obj | null)?.now;
				return `  ${k} ${w.now}: ${(Array.isArray(now) ? now.join(", ") : "") || w.none}`;
			},
		);
		lines.push(...items.slice(0, 4));
	}
	if (typeof p.would_change === "number") {
		lines.push(w.wouldChange(p.would_change));
		const changes = objs(p.changes);
		if (p.would_change > 10) lines.push(...tally(changes, p.would_change as number, w));
		lines.push(...list(changes.map((c) => describeChange(c, w)), w, p.would_change as number));
	}
	if (Array.isArray(p.would_import)) {
		lines.push(w.wouldImport(p.would_import.length));
		lines.push(
			...list(
				objs(p.would_import).map((r) => importLine(r, w)),
				w,
			),
		);
	}
	if (Array.isArray(p.would_attach)) {
		lines.push(w.wouldAttach(p.would_attach.length));
		lines.push(
			...list(
				objs(p.would_attach).map(
					(r) => `${s(r.item, 60)}  [${r.host_type ?? "?"}, ${r.version ?? "?"}${r.license ? `, ${r.license}` : ""}]`,
				),
				w,
			),
		);
	}
	if (Array.isArray(p.would_set_parent)) {
		lines.push(w.wouldParent(p.would_set_parent.length));
		const rows: string[] = [];
		for (const r of objs(p.would_set_parent).slice(0, 6)) {
			rows.push(`${s(r.file, 60)}`);
			if (r.parent === "new") {
				const f = (r.fields as Obj | undefined) ?? {};
				const where = ["publicationTitle", "date", "issue", "volume", "pages", "publisher", "ISBN", "DOI"]
					.filter((k) => f[k])
					.map((k) => `${k}: ${s(f[k], 40)}`)
					.join(", ");
				rows.push(`  -> ${w.newItem} ${r.type} ${r.citekey}: ${s(r.item, 80)}`);
				if (where) rows.push(`     ${where}`);
			} else {
				rows.push(`  -> ${w.existingItem} ${r.parent_key}: ${s(r.item, 70)}`);
			}
		}
		lines.push(...rows);
		if (p.would_set_parent.length > 6) lines.push(w.more(p.would_set_parent.length - 6));
	}
	if (p.would_create && typeof p.would_create === "object") {
		const nc = p.would_create as Obj;
		lines.push(`${w.newCollection}: ${nc.name}${nc.parent ? ` (${w.inside} ${nc.parent})` : ""}`);
	}
	if (tool.endsWith("attach_note") || tool.endsWith("create_note")) {
		if (p.item || p.parent) lines.push(`${w.noteOn}: ${s(p.item ?? p.parent, 90)}`);
		if (p.summary || p.note_preview) lines.push(whole(p.summary ?? p.note_preview, w));
		if (p.link) lines.push(`${w.link}: ${p.link}`);
	}
	lines.push(...problems(p, w));
	if (!lines.length) lines.push(s(p, 1500));
	return lines.join("\n");
}

/**
 * True when a preview has nothing to apply: every count it gives is zero and it creates,
 * writes or undoes nothing. Such a change is not offered for approval.
 */
export function isEmptyPreview(preview: unknown): boolean {
	if (!preview || typeof preview !== "object") return false;
	const p = preview as Obj;
	const counts = ["would_import", "would_attach", "would_set_parent"].filter((k) => Array.isArray(p[k]));
	if (typeof p.would_change !== "number" && !counts.length) return false;
	if (typeof p.would_change === "number" && p.would_change > 0) return false;
	if (counts.some((k) => (p[k] as unknown[]).length > 0)) return false;
	return !["would_create", "undoing", "summary", "note_preview"].some((k) => p[k]);
}

export function describeArgs(input: Record<string, unknown>): string {
	return Object.entries(input)
		.map(([k, v]) => `${k}: ${s(v, 120)}`)
		.join("\n");
}
