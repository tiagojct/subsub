# Flat layout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A third layout, flat, in which Sub-Sub and its Zotero server write everything into the root of one folder (the author's folderless vault `~/Vault`), with `subsub-` names for working and settings files, front matter types for notes, and a write gate that never overwrites the user's own notes.

**Architecture:** Both programs read the layout from the disk: a folder is flat when it holds `subsub-agent.md` or `subsub-tags.md` and no Sub-Sub subfolders. The layout modules (`src/layout.ts`, `src/zotero_local_mcp/layout.py`) gain the flat style and one path function per program (`notePath` / `note_path`) that callers use instead of joining folder and name. A new `src/flat.ts` holds the note kinds, the `noteTypes` mapping, the front matter check and the attachment folder. The write gate (`src/paths.ts`) learns about the flat root: new files and Sub-Sub's own files pass, subfolders are refused, a user's note can only be edited after a preview and Yes.

**Tech Stack:** TypeScript on Node (pi extension, `node --test`), Python 3 (MCP server, pytest, uv).

**Spec:** `docs/superpowers/specs/2026-12-04-flat-layout-design.md`

## Global Constraints

- Work on a branch `flat-layout` in both repos. Sub-Sub `main` holds the unreleased 1.3.1 (commits 186ba4c, bf05e78, 248e874, 93c1d98); do not push `main`, do not release 1.3.1, do not publish the server, until the user says so.
- No change for the folder layouts: same paths, same names, no new properties. Every existing test passes unchanged.
- Flat names: lowercase, hyphens, no accents, no underscores. Dated: `YYYY-MM-DD-slug`. Literature and reading notes: the citekey.
- Settings files in a flat folder: `subsub-tags.md`, `subsub-agent.md`, `subsub-alerts.md`.
- Note kinds: `literature-note`, `reading-note`, `synthesis`, `review`, `reading-list`, `comparison`, `digest`, `extraction-sheet`, `ai-statement`, `gaps`. Default `noteTypes`: `literature-note` and `reading-note` map to `source`; every other kind to `note`. Working files always get `type: note`.
- Front matter added in a flat folder: `type`, `subsub` (the kind), `date` (YYYY-MM-DD). `created` stays where it is written today.
- The home folder is never flat.
- Both layout modules follow the same rules; a shared fixture file of name cases is copied byte for byte into both repos.
- Server version for the flat layout: 0.10.0. Sub-Sub version: 1.4.0. The version bump is its own commit, at release time, not in this plan.
- Commits: identity Tiago Jacinto <tiagojct@icloud.com>, no Claude lines. Ask before a commit that changes more than 10 files.

## Review Focus

1. The user already has a root note with the name Sub-Sub wants (`smith2021.md`, or a dated name). Expected: a `write` over it is refused with a reason that tells the model to append a section with `edit`; an `edit` asks with a preview. Tests in Task 7.
2. The home folder holds a stray `subsub-agent.md`. Expected: not flat, and init does not treat `~` as a flat folder. Tests in Task 2 and Task 5.
3. A folder has both `subsub-agent.md` and `Inbox/`. Expected: folders win in both programs; doctor warns. Tests in Task 2, Task 5 and Task 10.
4. `.obsidian/app.json` is missing, unreadable, has no `attachmentFolderPath`, or has `"/"`, `"./"`, `"./assets"` or `"Attachments"`. Expected: figures go to the root, the root, the root, the root, `assets/` under the root (notes are in the root), and `Attachments/`. Tests in Task 3 and Task 6.
5. A case variant on macOS: `SUBSUB-TAGS.md`, `Subsub-Agent.md`. Expected: the gate treats them as the protected settings files; detection reads exact names from `readdir` (as today), so the wrong case does not make a folder flat. Tests in Task 5 and Task 7.

---

## Part A: the Zotero server (`~/Tools/zotero-local-mcp`)

### Task 1: Check Sub-Sub against server 0.9.2

Sub-Sub 1.3.x pins server 0.8.0. The flat layout ships on top of 0.9.2, so first confirm that 0.9.x changes nothing Sub-Sub relies on.

**Files:** none changed unless a check fails.

- [ ] **Step 1:** In `~/Tools/zotero-local-mcp`, `git checkout -b flat-layout` and `uv sync`.
- [ ] **Step 2:** `git log --oneline v0.8.0..v0.9.2` and read each commit message; list any change to a tool name, a tool argument, a result field or a file path that Sub-Sub uses (`grep -n "zotero_\|scholar_" /Users/tiagojct/Tools/subsub/src/*.ts` gives the names Sub-Sub calls).
- [ ] **Step 3:** Run Sub-Sub's e2e suite against this clone: `cd /Users/tiagojct/Tools/subsub && ZLM_DIR=$HOME/Tools/zotero-local-mcp npm run test:e2e`. Expected: same pass count as against 0.8.0 (record both counts; run against the scratchpad 0.8.0 clone too if it still exists).
- [ ] **Step 4:** If Step 2 or 3 shows a break, stop and report it to the user before Task 2. Otherwise record "0.9.2 compatible: <counts>" in the Task 4 release notes.

### Task 2: Flat style in `layout.py`

**Files:**
- Modify: `src/zotero_local_mcp/layout.py`
- Create: `tests/fixtures/layout-names.json` (the same bytes as Sub-Sub's `test/fixtures/layout-names.json`, Task 5)
- Test: `tests/test_layout.py`

**Interfaces:**
- Produces:
  - `Style = Literal["title", "lower", "flat"]`
  - `SETTINGS_FLAT = {"tags": "subsub-tags.md", "rules": "subsub-agent.md", "alerts": "subsub-alerts.md"}`
  - `layout_style(vault: Path) -> Style`: "lower" or "title" from subfolders as today (folders win); else "flat" when the exact names of `os.listdir` include `SETTINGS_FLAT["rules"]` or `SETTINGS_FLAT["tags"]` and `vault.resolve() != Path.home().resolve()`; else today's fallback.
  - `has_flat_marker(vault: Path) -> bool`: one of the two marker names is present (for the mixed-folder warning; ignores subfolders and home).
  - `dir_path(vault, name) -> Path`: flat returns `vault` for every name.
  - `note_name(vault, title) -> str`: flat rule for notes (below).
  - `work_name(vault, title) -> str`: flat rule for working files; in other styles it equals `note_name`.
  - `note_path(vault: Path, folder: str, title: str, ext: str = ".md") -> Path`: `folder` is one of "Inbox", "Literature", "Syntheses", "Research", "Zotero". Flat: `vault / (work_name(...) if folder in ("Inbox", "Zotero") else note_name(...)) + ext`. Other styles: `dir_path(vault, folder) / f"{note_name(vault, title)}{ext}"`.
  - `settings_path(vault, which) -> Path | None`: flat returns `vault / SETTINGS_FLAT[which]` for all three.
  - `flat_props(vault: Path, kind: str, today: str) -> str`: flat returns `"type: note\nsubsub: {kind}\ndate: {today}\n"`; other styles `""`. (Server notes are all working files.)

Name rules (flat):
- `note_name`: a leading date `YYYY-MM-DD` followed by text gives `YYYY-MM-DD-<slug of the rest, max 69>`; otherwise `<slug, max 80>`. The slug is today's `_slug` with `_` also turned into `-`.
- `work_name`: take an optional leading date; strip one leading word "Zotero ", "Literature " or "Sub-Sub " (case-insensitive) from the rest; result `subsub-<date->?<slug of the rest>`.

- [ ] **Step 1: Write the shared fixture** `tests/fixtures/layout-names.json`: a list of `{"style", "fn", "title", "expected"}` with at least these rows (style "flat"):

```json
[
  {"style": "flat", "fn": "work", "title": "Zotero tags", "expected": "subsub-tags"},
  {"style": "flat", "fn": "work", "title": "Zotero agent", "expected": "subsub-agent"},
  {"style": "flat", "fn": "work", "title": "Literature alerts", "expected": "subsub-alerts"},
  {"style": "flat", "fn": "work", "title": "Literature alerts 2026-12-04", "expected": "subsub-alerts-2026-12-04"},
  {"style": "flat", "fn": "work", "title": "Zotero import queue", "expected": "subsub-import-queue"},
  {"style": "flat", "fn": "work", "title": "Zotero tag review 32", "expected": "subsub-tag-review-32"},
  {"style": "flat", "fn": "work", "title": "Zotero topic proposal", "expected": "subsub-topic-proposal"},
  {"style": "flat", "fn": "work", "title": "Copy request 10.1000/xyz", "expected": "subsub-copy-request-10-1000-xyz"},
  {"style": "flat", "fn": "work", "title": "2026-12-04 Sub-Sub feedback", "expected": "subsub-2026-12-04-feedback"},
  {"style": "flat", "fn": "work", "title": "Model test results", "expected": "subsub-model-test-results"},
  {"style": "flat", "fn": "note", "title": "smith2021", "expected": "smith2021"},
  {"style": "flat", "fn": "note", "title": "2026-12-04 Home spirometry review", "expected": "2026-12-04-home-spirometry-review"},
  {"style": "flat", "fn": "note", "title": "2026-12-04 AI use statement", "expected": "2026-12-04-ai-use-statement"},
  {"style": "flat", "fn": "note", "title": "Função pulmonar_e α", "expected": "funcao-pulmonar-e-alpha"},
  {"style": "lower", "fn": "note", "title": "2026-12-04 Home spirometry review", "expected": "2026-12-04_home-spirometry-review"},
  {"style": "lower", "fn": "work", "title": "Zotero tag review 32", "expected": "zotero-tag-review-32"},
  {"style": "title", "fn": "work", "title": "Zotero tag review 32", "expected": "Zotero tag review 32"}
]
```

- [ ] **Step 2: Write the failing tests** in `tests/test_layout.py`:
  - `test_names_fixture`: for each row, build a folder of the style (flat: `tmp/"subsub-agent.md"` touched; lower: `inbox/`; title: `Inbox/`), call `note_name` or `work_name`, assert `== expected`.
  - `test_flat_detection`: a folder with `subsub-tags.md` only is "flat"; with `subsub-agent.md` and `Inbox/` is "title" and `has_flat_marker` is True; an empty folder is "title"; a folder with `SUBSUB-AGENT.md` (exact name differs) is not "flat".
  - `test_home_is_never_flat`: monkeypatch `Path.home` to return `tmp_path`, touch `tmp_path/"subsub-agent.md"`, assert `layout_style(tmp_path) != "flat"`.
  - `test_flat_paths`: in a flat folder `note_path(v, "Inbox", "Zotero import queue") == v/"subsub-import-queue.md"`, `note_path(v, "Research", "2026-12-04 Review") == v/"2026-12-04-review.md"`, `dir_path(v, "Literature") == v`, `settings_path(v, "tags") == v/"subsub-tags.md"`, `flat_props(v, "tag-review", "2026-12-04") == "type: note\nsubsub: tag-review\ndate: 2026-12-04\n"`; in a lower folder `flat_props(...) == ""` and `note_path(v, "Inbox", "Zotero import queue") == v/"inbox"/"zotero-import-queue.md"`.
- [ ] **Step 3:** `uv run pytest tests/test_layout.py -q`. Expected: the new tests fail (no "flat").
- [ ] **Step 4:** Implement the interfaces above in `layout.py`. Update the module docstring with the flat layout.
- [ ] **Step 5:** `uv run pytest -q`. Expected: all pass.
- [ ] **Step 6:** Commit `layout.py`, the fixture and the test: "Flat layout in layout.py: detection, names, note_path, flat_props".

### Task 3: Server callers in the flat layout

**Files:**
- Modify: `src/zotero_local_mcp/config.py:54-60` (queue_path), `alerts.py:150-165`, `review.py:46`, `library.py:470-480` (get_figure) and `:805-816` (write_tag_review) and `:855-862` (its front matter), `bakeoff.py:60-70, 95-101, 190-196, 300-303`, `scholar.py:633-640` (queue header), and the queue header constant it uses.
- Create: `src/zotero_local_mcp/attachments.py`
- Test: `tests/test_layout.py`, `tests/test_figures.py`

**Interfaces:**
- Consumes: Task 2 (`note_path`, `work_name`, `flat_props`, `layout_style`, `dir_path`).
- Produces: `attachments.attachment_dir(vault: Path) -> Path`: reads `<vault>/.obsidian/app.json` `attachmentFolderPath`. Missing file, bad JSON, missing key, `""`, `"/"`, `"./"` give `vault`; `"./sub"` gives `vault/"sub"` (notes are in the root); any other value `v` gives `vault / v.strip("/")`. The result must be inside `vault`, else `vault`.

- [ ] **Step 1: Write the failing tests:**
  - `test_flat_queue_and_review_paths` (test_layout.py): flat folder; `Settings(vault=v, ...).queue_path == v/"subsub-import-queue.md"`; `review.expand(["3"], v)` finds `v/"subsub-tag-review-03.md"` when it exists.
  - `test_flat_tag_review_note` (test_layout.py, follow the fake-Zotero pattern of the existing write_tag_review tests): `write_tag_review("Zotero tag review 03", rows)` in a flat folder writes `v/"subsub-tag-review-03.md"` whose front matter has `type: note`, `subsub: tag-review`, `date: <today>` and still `created:`; the same call in a title folder writes no `subsub:` line.
  - `test_flat_alerts_note`: an alerts run in a flat folder writes `v/"subsub-alerts-<today>.md"` with `subsub: alerts`, and a second run the same day writes `subsub-alerts-<today>-2.md`; the link in its text is `[[subsub-alerts]]`.
  - `test_attachment_dir` (parametrised): the six cases of Review Focus 4, plus `"../outside"` gives `vault`.
  - `test_flat_figure` (test_figures.py): with a flat folder and `app.json` `{"attachmentFolderPath": "Attachments"}`, `get_figure` writes into `v/"Attachments"/` and returns `markdown` starting `![` with link `Attachments/<file>`; with no app.json the image is in `v` and the link is `<file>`. The existing title-layout test stays as it is.
- [ ] **Step 2:** `uv run pytest -q`. Expected: the new tests fail.
- [ ] **Step 3:** Change each caller to the Task 2 functions:
  - `queue_path`: `note_path(vault, "Inbox", "Zotero import queue")`.
  - `alerts.py`: note path from `note_path(vault, "Inbox", f"Literature alerts {today}")`; the numbered retry in flat style is `<stem>-<n>.md` (as lower); the link name is `work_name(vault, "Literature alerts")`; insert `flat_props(vault, "alerts", today)` into the front matter.
  - `review.expand`: candidates from `note_path(vault, "Inbox", f"Zotero tag review {x}")`.
  - `write_tag_review`: a bare name goes to `note_path(vault, "Inbox", stem)`; a path with folders in a flat vault keeps only the file name (`note_path(vault, "Inbox", stem)`); front matter gets `flat_props(vault, "tag-review", today)`.
  - `bakeoff.py`: notes through `note_path(..., "Inbox", ...)`, link via `work_name`; front matter gets `flat_props(..., "model-test", ...)`.
  - queue header: when the queue file is new, its front matter gets `flat_props(vault, "import-queue", today)` (add a front matter block when the header has none and the layout is flat).
  - `get_figure`: in a flat vault the image path is `attachment_dir(vault) / name`, and `markdown` links the path relative to the vault root with forward slashes; other styles unchanged.
- [ ] **Step 4:** `uv run pytest -q`. Expected: all pass.
- [ ] **Step 5:** Commit: "Flat layout in the server: queue, tag reviews, alerts, model test notes and figures".

### Task 4: Server 0.10.0, ready to release

**Files:** `README.md` (layout section), `docs/` page that describes the vault layout if one exists (`grep -rln "Inbox/" docs`).

- [ ] **Step 1:** Document the flat layout where the README describes `ZOTERO_VAULT` and the folders: detection, the `subsub-` names, the attachment folder for figures.
- [ ] **Step 2:** `uv run pytest -q` and the lint the repo uses (`grep -n "ruff\|lint" pyproject.toml`). Expected: all pass, record the counts.
- [ ] **Step 3:** Commit: "README: the flat layout". Do not change the version, tag, push or publish: the release skill does that after the user's yes. Report the branch and the counts.

---

## Part B: Sub-Sub (`/Users/tiagojct/Tools/subsub`)

Start with `git checkout -b flat-layout` (from `main` at 93c1d98). Unit tests: `npm test`. Type check: `npx tsc --noEmit -p .`.

### Task 5: Flat style in `layout.ts`

**Files:**
- Modify: `src/layout.ts`
- Create: `test/fixtures/layout-names.json` (the same bytes as the server's, Task 2)
- Test: `test/unit.test.ts`

**Interfaces:**
- Produces (exact mirror of Task 2):
  - `type LayoutStyle = "title" | "lower" | "flat"`
  - `SETTINGS_FILES_FLAT = { tags: "subsub-tags.md", rules: "subsub-agent.md", alerts: "subsub-alerts.md" } as const`
  - `FLAT_PREFIX = "subsub-"`
  - `layoutStyle(folder: string): LayoutStyle`, `hasFlatMarker(folder: string): boolean`, `dirName(folder, dir): string` (flat: `folder`), `noteName(folder, title): string`, `workName(folder, title): string`, `notePath(folder: string, dir: NoteDir, title: string, ext = ".md"): string`, all with the rules of Task 2. Home check: `realpathSync(folder) === realpathSync(homedir())` (guard both with try).
  - `settingsTarget(folder: string, which: SettingsFile, style: LayoutStyle = layoutStyle(folder)): string`: flat gives `join(folder, SETTINGS_FILES_FLAT[which])`.
  - `settingsPaths(folder)`: also `join(folder, name)` for each flat name.
  - `subsubFolder(answer: string, layout: "folders" | "flat" = "folders"): string`: flat returns `answer`.
  - `planMoves(from: string, to: string, toStyle: LayoutStyle = layoutStyle(to)): Move[]`: settings go to `settingsTarget(to, key, toStyle)`; Inbox files moved into a flat folder are renamed `workName`-style (`<stem>` through the flat work rule) + `.md`.

- [ ] **Step 1:** Copy `~/Tools/zotero-local-mcp/tests/fixtures/layout-names.json` to `test/fixtures/layout-names.json` (`cmp` both after).
- [ ] **Step 2: Write the failing tests** in `test/unit.test.ts`, mirroring Task 2 Step 2: `layout names fixture`, `flat detection`, `home is never flat` (pass a temp folder as `HOME`: set `process.env.HOME` in the test and restore it; `os.homedir()` reads it on macOS and Linux), `flat paths` (with `notePath`, `dirName`, `settingsTarget`), plus:
  - `subsubFolder keeps a vault root in the flat layout`: a temp folder with `.obsidian/`; `subsubFolder(v, "flat") === v`; `subsubFolder(v) === join(v, "Sub-Sub")`.
  - `settingsPaths lists the flat names`: includes `join(v, "subsub-tags.md")`.
  - `planMoves into a flat folder`: old title folder with `Systems/Zotero tags.md` and `Inbox/Zotero tag review 3.md`; `planMoves(old, v, "flat")` targets `v/subsub-tags.md` and `v/subsub-tag-review-3.md`.
- [ ] **Step 3:** `npm test`. Expected: the new tests fail.
- [ ] **Step 4:** Implement. Update the top comment of `layout.ts` with the flat layout.
- [ ] **Step 5:** `npm test` and `npx tsc --noEmit -p .`. Expected: all pass, no type errors.
- [ ] **Step 6:** Commit: "Flat layout in layout.ts: detection, names, notePath, settings and moves".

### Task 6: Note kinds, `noteTypes` and the front matter check (`src/flat.ts`)

**Files:**
- Create: `src/flat.ts`
- Modify: `src/config.ts` (the `SubsubConfig` interface at line 72 and the parse at lines 168-220)
- Test: `test/unit.test.ts`

**Interfaces:**
- Consumes: `frontMatter`, `field` from `src/notes.ts`.
- Produces:
  - `NOTE_KINDS` (the ten kinds, readonly tuple), `type NoteKind`.
  - `WORK_KINDS = ["settings", "tag-review", "import-queue", "alerts", "copy-request", "feedback", "topic-proposal", "tag-mapping", "plan", "screening", "model-test"] as const`.
  - `DEFAULT_NOTE_TYPES: Record<NoteKind, string>` (the spec's default).
  - `typeFor(kind: string, noteTypes: Record<string, string>): string`: a work kind gives `"note"`; a note kind gives `noteTypes[kind]`.
  - `flatProps(kind: string, date: string, noteTypes: Record<string, string>): string`: `"type: <typeFor>\nsubsub: <kind>\ndate: <date>\n"`.
  - `withFlatProps(text: string, props: string): string`: inserts `props` at the end of an existing front matter block, or adds a block when there is none.
  - `checkFlatNote(text: string, noteTypes: Record<string, string>): string | undefined`: the reason a new root file cannot be written, or undefined. Rules, in this order: front matter present; `subsub` is a note kind or a work kind; `type` equals `typeFor(subsub)`; `date` matches `^\d{4}-\d{2}-\d{2}$`; for `literature-note` and `reading-note`, `citekey`, `year` and `url` are present. Each reason names the missing or wrong property and the value to use, and ends "Add it and write the note again."
  - `attachmentFolder(vault: string): string`: the same rules as the server's `attachment_dir` (Task 3).
  - `SubsubConfig.noteTypes: Record<string, string>`: `DEFAULT_NOTE_TYPES` merged with the user's `noteTypes` from `config.json`. A value that is not an object of strings, or a key that is not a note kind, throws `Sub-Sub: in <file>, "noteTypes" maps note kinds (literature-note, reading-note, ...) to a type, for example {"synthesis": "note"}.`
- [ ] **Step 1: Write the failing tests:** `typeFor and flatProps` (default and a user mapping `{"synthesis": "idea"}`; `typeFor("tag-review", ...) === "note"`), `withFlatProps` (with and without front matter), `checkFlatNote` (one test per rule, plus a valid literature note and a valid synthesis returning undefined), `attachmentFolder` (the cases of Review Focus 4), `noteTypes in config.json` (merge, and the error for `{"notes": "x"}` and for `"x"`).
- [ ] **Step 2:** `npm test`. Expected: fail.
- [ ] **Step 3:** Implement `src/flat.ts` and the config key. `flat.ts` must not import `paths.ts` (Task 7 imports `flat.ts`).
- [ ] **Step 4:** `npm test`, `npx tsc --noEmit -p .`. Expected: pass.
- [ ] **Step 5:** Commit: "Note kinds, the noteTypes setting and the front matter check for the flat layout".

### Task 7: The write gate in a flat folder (option A)

**Files:**
- Modify: `src/paths.ts` (`PathPolicy`, `buildPolicy`, `PathVerdict`, `judgePath`), `src/subsub.ts:731-775` (the `path` branch of the `tool_call` hook) and `:868-895` (`literatureNoteProblem`)
- Test: `test/unit.test.ts`, `test/paths.property.test.ts`

**Interfaces:**
- Consumes: `layoutStyle`, `settingsPaths`, `FLAT_PREFIX` (Task 5); `attachmentFolder`, `checkFlatNote`, `frontMatter`/`field` (Task 6).
- Produces:
  - `PathPolicy.flat?: { root: string; attachments: string }`, set by `buildPolicy` when `opts.vault` is flat (both through `realish`).
  - `PathVerdict = { ok: true } | { ok: false; why: string; refuse?: true; userNote?: true }`.
  - `judgePath(target, policy)`: after today's protected, allowed and hidden checks, when `policy.flat` and `within(target, flat.root)`:
    - a target in a subfolder of the root: ok when it is inside `flat.attachments`, `flat.attachments !== flat.root`, and its extension is `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp` or `.svg`; otherwise `{ ok: false, refuse: true, why: "it is in a subfolder of the vault (<first part>); in the flat layout Sub-Sub writes only in the root" }`.
    - a root file that does not exist: ok.
    - a root file whose name starts with `subsub-` (case-insensitive), or whose front matter has `subsub`: ok.
    - any other root file: `{ ok: false, userNote: true, why: "it is your own note (<name>), not one Sub-Sub wrote" }`.
  - `ownedBySubsub(path: string): boolean` in `paths.ts`: reads at most the first 8 KB and checks the `subsub` property.
  - `changePreview(name: "write" | "edit", input: Record<string, unknown>): string` in `src/flat.ts`: for `edit`, each edit as `- <old>` / `+ <new>` lines (each side cut to 20 lines); for `write`, the first 40 lines of the content.
- Hook behaviour (`subsub.ts`, `kind === "path"`):
  - `verdict.refuse`: block with `Sub-Sub does not write there: <why>.` and no question.
  - `verdict.userNote` with `write`: block with `<name> is <user>'s own note. Do not replace it. To add to it, use edit and append a section at the end headed "## <today> Sub-Sub"; <user> sees the change and decides.`
  - `verdict.userNote` with `edit`: without UI, block; with UI, `approve(ctx, "Sub-Sub: change your note <name>?", changePreview("edit", input))`; No blocks with `<user> did not allow the change to that note.`
  - Everything else as today.
  - `literatureNoteProblem`: when the vault is flat, the tool is `write`, the target is a direct child of the flat root, ends in `.md` and does not exist, run `checkFlatNote(content, cfg.noteTypes)` first and return its reason.
- [ ] **Step 1: Write the failing tests** (unit, with a temp flat folder that has `.obsidian/app.json` `{"attachmentFolderPath": "Attachments"}`, a user note `smith2021.md` without `subsub`, a Sub-Sub note `2026-12-01-review.md` with `subsub: review`, `subsub-agent.md`, and `Templates/`):
  - `flat gate: a new root note is allowed`
  - `flat gate: Sub-Sub's own files are allowed` (`2026-12-01-review.md`, `subsub-import-queue.md`)
  - `flat gate: the settings files stay protected`, including `SUBSUB-TAGS.md` on darwin (skip the case variant elsewhere, with the reason)
  - `flat gate: a user note needs a preview` (`userNote: true`)
  - `flat gate: subfolders are refused` (`Templates/x.md`, `Attachments/x.md`), `Attachments/fig.png` allowed
  - `flat gate: hidden folders keep today's verdict` (`.obsidian/x.json` is protected)
  - `folder layouts: verdicts unchanged` (the existing gate tests pass as they are)
  - `changePreview` for write and edit
  - In `paths.property.test.ts`: for random relative paths under a flat root, a verdict is never `ok` for a path with a subfolder outside the attachment folder.
- [ ] **Step 2:** `npm test`. Expected: fail.
- [ ] **Step 3:** Implement `paths.ts` and `flat.ts` parts, then the hook changes in `subsub.ts`.
- [ ] **Step 4:** `npm test`, `npx tsc --noEmit -p .`. Expected: pass.
- [ ] **Step 5:** Commit: "Write gate for the flat layout: new and own files pass, subfolders refused, a user's note only after a preview".

### Task 8: Notes written by code, the notes list and wikilinks

**Files:**
- Modify: `src/subsub.ts:1100-1106` (AI use statement), `:1145-1160` (extraction sheets list), `:1194-1199` (feedback draft); `src/read.ts:55-65`; `src/files.ts` (`wikilinkTarget`, `listNotes`)
- Test: `test/unit.test.ts`

**Interfaces:**
- Consumes: `notePath`, `layoutStyle` (Task 5); `flatProps`, `withFlatProps`, `typeFor` (Task 6).
- Produces: `listNotes(root, max)`: in a flat folder, the root `.md` files whose name starts with `subsub-` or that `ownedBySubsub` (Task 7), newest first, `rel` = the file name; other layouts unchanged. `wikilinkTarget(name, root)`: in a flat folder, `join(root, file)` when it exists.
- [ ] **Step 1: Write the failing tests:** `listNotes in a flat folder` (lists `subsub-import-queue.md` and an owned note, leaves out a user note and `Templates/t.md`); `wikilinkTarget in a flat folder`; `extraction sheet instruction in a flat folder` (the text from `read.ts` names `<slug>-extraction.md` in the root and `subsub: extraction-sheet`, `type: note`, `date:`); for the AI statement and the feedback draft, extract the path-and-text building into small exported functions (`aiStatementFile(base, date, noteTypes)` and `feedbackFile(base, date)` in `src/subsub.ts` or a helper module) and test: flat gives `2026-12-04-ai-use-statement.md` with `subsub: ai-statement` and `subsub-2026-12-04-feedback.md` with `subsub: feedback`; title layout gives today's paths and no new properties.
- [ ] **Step 2:** `npm test`. Expected: fail.
- [ ] **Step 3:** Implement: callers use `notePath(base, "Research" | "Inbox", title)`; in a flat folder the written text goes through `withFlatProps(text, flatProps(kind, date, cfg.noteTypes))`. The extraction sheet list reads the root and keeps names ending `-extraction.md`.
- [ ] **Step 4:** `npm test`, `npx tsc --noEmit -p .`. Expected: pass.
- [ ] **Step 5:** Commit: "Flat layout: notes written by Sub-Sub's code, the notes list and wikilinks".

### Task 9: The layout paragraph in the prompt

**Files:**
- Modify: `src/prompt.ts:68-79`
- Test: `test/unit.test.ts` (and `test/snapshots/` if prompt snapshots exist there: update them only for the flat case)

**Interfaces:** Consumes `layoutStyle` (Task 5), `typeFor`, `NOTE_KINDS` (Task 6), `cfg.noteTypes`.

The paragraph (exact copy; `<mapping>` is one `kind: type` per line from `cfg.noteTypes`, `<today>` is not used: the model writes the date of the day):

```
# Folder names
This Sub-Sub folder is flat: every file is in its root, with no subfolders. Read the folder names in the prompts this way:
- Inbox/ and Zotero/: the root, and the file name starts with subsub- (Inbox/Zotero import queue.md is subsub-import-queue.md; Inbox/Zotero tag review NN.md is subsub-tag-review-NN.md; Inbox/Literature alerts YYYY-MM-DD.md is subsub-alerts-YYYY-MM-DD.md; Inbox/Copy request <x>.md is subsub-copy-request-<x>.md; Inbox/Zotero topic proposal.md is subsub-topic-proposal.md; Inbox/Zotero tag mapping.md is subsub-tag-mapping.md; Zotero/Zotero tags.md is subsub-tags.md; Zotero/Zotero agent.md is subsub-agent.md; Zotero/Literature alerts.md is subsub-alerts.md).
- Literature/, Syntheses/ and Research/: the root, with a plain name.
- Research/.plans/<slug>.md is subsub-plan-<slug>.md; Research/.plans/<slug>-screening.md is subsub-screening-<slug>.md; Research/.plans/<slug>-screened.ris is subsub-screened-<slug>.ris.
Name each new file in lowercase with hyphens, no accents and no underscores. A dated note is YYYY-MM-DD-slug.md. A literature or reading note is named by its citekey.
Every new file has, in its front matter: type, subsub (the kind of note) and date (YYYY-MM-DD, today). The kinds and their type:
<mapping>
Working files (subsub-...) have type: note and the kind tag-review, import-queue, alerts, copy-request, feedback, topic-proposal, tag-mapping, plan or screening. A literature-note or reading-note also has citekey, year and url (the DOI link, or the Zotero link when there is no DOI). These rules replace any type: line in the other instructions.
Never replace a note that is already in the folder and was not written by Sub-Sub. To add to it, edit it and append a section headed "## YYYY-MM-DD Sub-Sub".
```

- [ ] **Step 1: Write the failing test** `systemAddition: flat layout paragraph`: with a flat vault and `noteTypes` default, the text contains `This Sub-Sub folder is flat`, `literature-note: source`, `synthesis: note`, `subsub-import-queue.md`; with a title vault it does not contain `flat`.
- [ ] **Step 2:** `npm test`. Expected: fail.
- [ ] **Step 3:** Implement: the `lower` branch stays; add the `flat` branch with the paragraph above. Also map `literature-review` (the name in the `/lit` prompts) to the kind `review` by adding the line `A literature review has the kind review.` after `<mapping>`.
- [ ] **Step 4:** `npm test`. Expected: pass.
- [ ] **Step 5:** Commit: "Prompt: the flat layout paragraph".

### Task 10: `subsub init --layout` and `subsub doctor`

**Files:**
- Modify: `src/init.ts` (header comment flags list, lines 149-187 folder and moves, 201-209 tag list target, 297-325 writes), `src/doctor.ts:215-229` (`folderCheck`)
- Test: `test/unit.test.ts` (init tests run `runInit` with a fake `InitIO`; follow the existing ones)

**Interfaces:**
- Consumes: Task 5 (`layoutStyle`, `hasFlatMarker`, `subsubFolder`, `settingsTarget`, `planMoves`), Task 6 (`withFlatProps`, `flatProps`).
- Behaviour:
  - Flag `--layout folders|flat`. Question "Layout", asked after the folder answer, with options `folders` ("Folders: Inbox/, Literature/, Syntheses/, Research/, Zotero/ (recommended)") and `flat` ("Flat: everything in the root of the folder; working files start with subsub-. For an Obsidian vault without folders"). Default: `flat` when the answer folder is already flat, else `folders`.
  - When the answer folder is already flat and `--layout folders` was given: throw `Error("<folder> uses the flat layout. Sub-Sub does not convert it. Choose --layout flat, or another folder.")`. Without the flag, say `<folder> uses the flat layout; Sub-Sub keeps it.` and do not ask.
  - Flat: `notes = subsubFolder(answer, "flat")`; no subfolders are created; every settings target uses `settingsTarget(notes, which, "flat")`; `planMoves(from, notes, "flat")`; the copied templates (tag list, `Zotero agent.md`) get `withFlatProps(text, flatProps("settings", <today from new Date()>, noteTypes))`; `subsub-agent.md` is always created when absent (it is the marker), even when a legacy rules file exists.
  - The env file gets `ZOTERO_VAULT=<notes>` and the flat settings paths, as today.
  - The home folder as the answer with flat: refuse with `Error("Sub-Sub does not use your home folder as a flat folder. Choose a vault or another folder.")`.
  - `folderCheck(folder)`: flat gives `{ ok: true, detail: "<folder> (flat layout)" }`, checked before the whole-vault warning; a folder with Sub-Sub subfolders and `hasFlatMarker` gives `{ ok: true, warn: true, detail: "<folder> has Sub-Sub subfolders and subsub- settings files; Sub-Sub uses the subfolders", fix: "Move or remove one of the two." }`.
- [ ] **Step 1: Write the failing tests:** `init --layout flat on a vault root` (temp vault with `.obsidian/`: notes is the root; `subsub-agent.md` and `subsub-tags.md` exist with `subsub: settings`; no `Inbox/`; env has `ZOTERO_VAULT=<root>`, `ZOTERO_VOCAB=<root>/subsub-tags.md`, `ZOTERO_ALERTS=<root>/subsub-alerts.md`); `init keeps a flat folder flat` (second run, no `--layout`); `init refuses folders for a flat folder`; `init refuses the home folder as flat`; `init default layout is folders` (existing behaviour, a vault root becomes `<vault>/Sub-Sub`); `doctor: flat folder ok`; `doctor: mixed folder warns`.
- [ ] **Step 2:** `npm test`. Expected: fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test`, `npx tsc --noEmit -p .`. Expected: pass.
- [ ] **Step 5:** Commit: "subsub init --layout flat, and doctor accepts a flat folder".

### Task 11: End-to-end in a flat folder

**Files:** `test/e2e.test.ts`

- [ ] **Step 1: Write the test** `flat layout: init, a tag review from the server, the notes list and the gate`, following the `subsub init and subsub doctor from the command line` test at line 436 for the setup and the first test at line 199 for a server call:
  - `subsub init --yes --layout flat --folder <tmp vault with .obsidian/app.json>`; assert `subsub doctor` prints `(flat layout)`.
  - Call `zotero_write_tag_review` (approved) with one row; assert `<vault>/subsub-tag-review-*.md` exists with `subsub: tag-review`.
  - Ask the model (or call `write` directly through the hook, as the bench test does) to write `Templates/x.md`: assert it is refused without a question; write `smith2021.md` over a user note: assert the block reason contains `Do not replace it`.
- [ ] **Step 2:** `ZLM_DIR=$HOME/Tools/zotero-local-mcp npm run test:e2e`. Expected: all pass, including the new test, with the server on the `flat-layout` branch.
- [ ] **Step 3:** Commit: "e2e: the flat layout".

### Task 12: Docs and changelog

**Files:** `site/src/install.md`, `guide.md`, `how-it-works.njk`, `stability.md`; `site/src/pt/instalar.md`, `guia.md`, `como-funciona.njk`, `estabilidade.md`; `README.md`; `CHANGELOG.md`; `templates/Zotero agent.md` only if it names paths that need a flat note.

- [ ] **Step 1:** Install and Guide (EN, PT): the layout question, `--layout flat`, the `subsub-` names, the `noteTypes` setting with its default and an example, and the line for an Obsidian Base filter `!file.name.startsWith("subsub-")`.
- [ ] **Step 2:** How it works (EN, PT): the write gate in a flat folder (new files, own files, a user's note only after a preview, subfolders refused).
- [ ] **Step 3:** Stability (EN, PT): the flat layout, its file names and `noteTypes` frozen from 1.4.0.
- [ ] **Step 4:** README: one paragraph under the folder description. CHANGELOG: a `## 1.4.0 (TODO: release date)` entry; the date is set by the release skill from `date +%F` on the release day.
- [ ] **Step 5:** `cd site && npm run build`. Expected: build passes. Portuguese is European Portuguese; check accents.
- [ ] **Step 6:** Commit (more than 10 files: ask the user first): "Docs: the flat layout".

### After the plan (not tasks; each needs the user's yes)

1. Release 1.3.1 from `main` when the user says so.
2. Server 0.10.0: release skill in `~/Tools/zotero-local-mcp`, merge `flat-layout`, publish to PyPI.
3. Sub-Sub: set `SERVER_VERSION = "0.10.0"` in `src/config.ts`, merge `flat-layout` onto `main`, release 1.4.0 with the release skill.
4. Install Sub-Sub on the Mac, run `subsub init --layout flat --folder ~/Vault`, and with the user's yes add `!file.name.startsWith("subsub-")` to `~/Vault/Notes.base`.
