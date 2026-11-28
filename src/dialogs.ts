/**
 * The approval dialog of the terminal look: a preview between two dashed rules (dashed means "not done yet"), and keys that answer it.
 * It replaces pi's confirm dialog when the look is on, and takes the place of the input box under the conversation. Nothing is applied unless the answer is the yes key: Enter does nothing, Esc, n and
 * Ctrl+C say no, and keys pressed in the first half second are ignored, so a letter typed just before the dialog opened cannot answer it.
 * When the items of the preview can be left out one by one (an import, see choosable in preview.ts), the dialog is a list: up and down
 * move, Space leaves an item out or takes it back, and the yes key applies the items that are kept.
 */

import { matchesKey, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { cut, fill, rule } from "./chrome.ts";
import type { Paint } from "./look.ts";
import type { Choosable } from "./preview.ts";
import { type Glyphs, UNICODE } from "./skin.ts";

type Lang = "en" | "pt";

export const APPROVAL_WORDS = {
	en: { yes: "y apply", no: "n or Esc: leave it as it is", scroll: "up and down: scroll", above: "more lines above", below: "more lines below", some: (k: number, n: number) => `y apply ${k} of ${n}`, toggle: "Space: leave out or take back" },
	pt: { yes: "s aplicar", no: "n ou Esc: deixar como está", scroll: "cima e baixo: deslocar", above: "linhas acima", below: "linhas abaixo", some: (k: number, n: number) => `s aplicar ${k} de ${n}`, toggle: "Espaço: excluir ou incluir" },
};

/**
 * The approval with a list over pi's RPC protocol, for the two clients of Sub-Sub (subsub tui and the web view): pi has no such dialog, so
 * it travels as an `editor` dialog whose prefilled text is this JSON. The answer is the JSON list of the ids that are kept; a cancel is a no.
 */
export const CHOOSE_KIND = "subsub-choose";

export function choosePrefill(c: Choosable): string {
	return JSON.stringify({ kind: CHOOSE_KIND, head: c.head, items: c.items, tail: c.tail });
}

/** The list of a choose dialog, or null when the prefilled text is not one. */
export function parseChoose(prefill: unknown): Choosable | null {
	if (typeof prefill !== "string" || !prefill.startsWith("{")) return null;
	try {
		const v = JSON.parse(prefill);
		if (v?.kind !== CHOOSE_KIND || !Array.isArray(v.items)) return null;
		const items = v.items.filter((i: any) => typeof i?.id === "string" && typeof i?.line === "string").map((i: any) => ({ id: i.id, line: i.line }));
		return items.length ? { head: String(v.head ?? ""), items, tail: String(v.tail ?? "") } : null;
	} catch {
		return null;
	}
}

/** The ids of an answer to a choose dialog that were offered, in the order offered; null when the answer is not a list of ids. */
export function keptIds(answer: unknown, offered: string[]): string[] | null {
	let v: unknown = answer;
	if (typeof answer === "string") {
		try {
			v = JSON.parse(answer);
		} catch {
			return null;
		}
	}
	if (!Array.isArray(v)) return null;
	const set = new Set(v.filter((x) => typeof x === "string"));
	return offered.filter((id) => set.has(id));
}

/** The same keys as the web view: y, and s in Portuguese. */
export const YES_KEYS: Record<Lang, string[]> = { en: ["y"], pt: ["s", "y"] };

export interface ApprovalLines {
	lines: string[];
	/** Lines of the preview in all. */
	total: number;
	/** The largest scroll offset. */
	maxScroll: number;
	/** The scroll offset used (it follows the current item of a list). */
	scroll: number;
}

/**
 * The preview wrapped to the width. A line that does not fit goes on below with a hanging indent (its own indent and two more spaces), so
 * that each entry of a list starts where the reader expects it.
 */
export function wrapBody(body: string, width: number): string[] {
	return body.split("\n").flatMap((line) => {
		if (visibleWidth(line) <= width) return [line];
		const lead = (line.replace(/\x1b\[[0-9;]*m/g, "").match(/^ */)?.[0].length ?? 0) + 2;
		const ind = Math.min(lead, Math.floor(width / 3));
		const parts = wrapTextWithAnsi(line, width - ind);
		return parts.map((p, i) => (i ? " ".repeat(ind) + p.replace(/^ +/, "") : p));
	});
}

/** The list of a choose dialog, wrapped: each item starts with the pointer (on the current item) and its box; where each item starts and ends. */
export function choiceLines(c: Choosable, kept: ReadonlySet<string>, cursor: number, width: number, paint: Paint, g: Glyphs = UNICODE): { lines: string[]; spans: Array<[number, number]> } {
	const lines = c.head ? wrapBody(c.head, width) : [];
	const spans: Array<[number, number]> = [];
	const pad = 6; // pointer, space, [x], space
	c.items.forEach((it, i) => {
		const on = kept.has(it.id);
		const start = lines.length;
		const parts = wrapTextWithAnsi(it.line, Math.max(10, width - pad));
		parts.forEach((part, k) => {
			const text = on ? paint.text(part.replace(/^ +/, "")) : paint.dim(part.replace(/^ +/, ""));
			if (k) return lines.push(" ".repeat(pad) + text);
			const pointer = i === cursor ? paint.mark(g.pointer) : " ";
			lines.push(`${pointer} ${on ? "[x]" : paint.dim("[ ]")} ${text}`);
		});
		spans.push([start, lines.length - 1]);
	});
	if (c.tail) lines.push(...wrapBody(c.tail, width));
	return { lines, spans };
}

/**
 * The dialog as lines: rule, title, preview (scrolled), rule, keys. Every line fits the width. With `choose`, the preview is the list, and
 * the scroll follows the current item.
 */
export function approvalLines(o: { title: string; body: string; lang: Lang; width: number; paint: Paint; glyphs?: Glyphs; scroll?: number; bodyRows?: number; choose?: { list: Choosable; kept: ReadonlySet<string>; cursor: number } }): ApprovalLines {
	const g = o.glyphs ?? UNICODE;
	const w = Math.max(20, o.width);
	const words = APPROVAL_WORDS[o.lang];
	const listed = o.choose ? choiceLines(o.choose.list, o.choose.kept, o.choose.cursor, w - 2, o.paint, g) : undefined;
	const all = listed ? listed.lines : wrapBody(o.body, w - 2);
	const rows = Math.max(3, o.bodyRows ?? 14);
	const maxScroll = Math.max(0, all.length - rows);
	let scroll = Math.min(Math.max(0, o.scroll ?? 0), maxScroll);
	const span = listed?.spans[o.choose!.cursor];
	if (span) {
		// The current item stays in view, and so does the line above the list when the first item is current.
		if (o.choose!.cursor === 0) scroll = 0;
		if (span[1] >= scroll + rows) scroll = Math.min(maxScroll, span[1] - rows + 1);
		if (span[0] < scroll) scroll = span[0];
	}
	const shown = all.slice(scroll, scroll + rows).map((l) => `  ${l}`);
	const below = all.length - scroll - shown.length;
	const lines = [rule(w, "dashed", o.paint.pend, g), o.paint.text(cut(` ${o.title}`, w)), ""];
	if (scroll > 0) lines.push(o.paint.dim(cut(`  ... ${scroll} ${words.above}`, w)));
	lines.push(...shown);
	if (below > 0) lines.push(o.paint.dim(cut(`  ... ${below} ${words.below} (${words.scroll})`, w)));
	lines.push("", rule(w, "dashed", o.paint.pend, g));
	const keys = o.choose ? `${words.some(o.choose.kept.size, o.choose.list.items.length)}   ${words.toggle}   ${words.no}` : `${words.yes}   ${words.no}`;
	lines.push(...wrapTextWithAnsi(keys, w - 1).map((l) => o.paint.muted(` ${l.replace(/^ +/, "")}`)));
	return { lines, total: all.length, maxScroll, scroll };
}

export interface ApprovalOptions {
	title: string;
	body: string;
	lang: Lang;
	paint: Paint;
	glyphs?: Glyphs;
	/** The answer; with `choose`, a yes also gives the ids that are kept, in the order of the list. */
	done: (yes: boolean, keep?: string[]) => void;
	/** The items that can be left out one by one; all are kept at the start. */
	choose?: Choosable;
	/** Rows of the terminal, for the height of the preview. */
	rows?: () => number;
	/** Called after a key changed what the dialog shows. */
	redraw?: () => void;
	/** Milliseconds during which keys are ignored. */
	ignoreMs?: number;
	now?: () => number;
}

/** The pi-tui component of the dialog (see ExtensionUIContext.custom). */
export class ApprovalView {
	private scroll = 0;
	private answered = false;
	private cursor = 0;
	private readonly kept: Set<string>;
	private readonly o: ApprovalOptions;
	private readonly opened: number;
	constructor(o: ApprovalOptions) {
		this.o = o;
		this.opened = (o.now ?? Date.now)();
		this.kept = new Set(o.choose?.items.map((i) => i.id) ?? []);
	}

	/** The ids that are kept, in the order of the list. */
	keep(): string[] {
		return (this.o.choose?.items ?? []).filter((i) => this.kept.has(i.id)).map((i) => i.id);
	}

	/** The dialog sits under the conversation, in place of the input box: two thirds of the terminal at most, so the end of the conversation stays in view. */
	private bodyRows(): number {
		return Math.max(3, Math.floor(((this.o.rows?.() ?? 24) * 2) / 3) - 8);
	}

	render(width: number): string[] {
		const choose = this.o.choose ? { list: this.o.choose, kept: this.kept, cursor: this.cursor } : undefined;
		const view = approvalLines({ ...this.o, width, scroll: this.scroll, bodyRows: this.bodyRows(), choose });
		this.scroll = view.scroll;
		return fill(view.lines, width);
	}

	invalidate(): void {}

	private answer(yes: boolean): void {
		if (this.answered) return;
		if (yes && this.o.choose) {
			const keep = this.keep();
			// Everything left out: there is nothing to apply, which is a no.
			this.answered = true;
			return keep.length ? this.o.done(true, keep) : this.o.done(false);
		}
		this.answered = true;
		this.o.done(yes);
	}

	handleInput(data: string): void {
		if ((this.o.now ?? Date.now)() - this.opened < (this.o.ignoreMs ?? 500)) return;
		if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c") || data === "n" || data === "N") return this.answer(false);
		if (data.length === 1 && YES_KEYS[this.o.lang].includes(data.toLowerCase())) return this.answer(true);
		const page = this.bodyRows() - 1;
		const list = this.o.choose?.items;
		if (list) {
			const last = list.length - 1;
			const step = Math.max(1, Math.floor(page / 2));
			if (matchesKey(data, "down")) this.cursor = Math.min(last, this.cursor + 1);
			else if (matchesKey(data, "up")) this.cursor = Math.max(0, this.cursor - 1);
			else if (matchesKey(data, "pageDown")) this.cursor = Math.min(last, this.cursor + step);
			else if (matchesKey(data, "pageUp")) this.cursor = Math.max(0, this.cursor - step);
			else if (matchesKey(data, "space") || data === " ") {
				const id = list[this.cursor].id;
				if (!this.kept.delete(id)) this.kept.add(id);
			} else return;
			this.o.redraw?.();
			return;
		}
		if (matchesKey(data, "down")) this.scroll += 1;
		else if (matchesKey(data, "up")) this.scroll = Math.max(0, this.scroll - 1);
		else if (matchesKey(data, "pageDown")) this.scroll += page;
		else if (matchesKey(data, "pageUp")) this.scroll = Math.max(0, this.scroll - page);
		else return;
		this.o.redraw?.();
	}
}
