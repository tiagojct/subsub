# Flat layout for the Sub-Sub folder

Date: 2026-12-04. Status: draft for approval.

## Intent

Today Sub-Sub writes into a Sub-Sub folder with subfolders (`Inbox/`, `Literature/`, `Syntheses/`, `Research/`, `Zotero/`), in a TitleCase or a lowercase style. Some users keep an Obsidian vault with no folders: every note is in the root, and what a note is lives in its front matter (a `type` property), not in its folder. The author's own vault (`~/Vault`) is one; its `AGENTS.md` states the rules.

`subsub init` offers a third layout, flat. Sub-Sub writes everything into the root of the folder (for an Obsidian vault, the vault root, with no `Sub-Sub` subfolder). Working and settings files have names that start with `subsub-`, so they sort together and a vault view can hide them. Notes have plain names and say what they are in their front matter, with values the user can map to the types of their vault.

## Goals

- A user can pick "folders" (today's layout, the default) or "flat" in `subsub init`, and with a flag (`--layout folders|flat`).
- In the flat layout, everything goes in the root:
  - Notes (literature and reading notes, syntheses, literature reviews, reading lists, comparisons, digests, extraction sheets, AI statements, gaps notes): plain names. A literature or reading note is named by its citekey, as today. A dated note is `YYYY-MM-DD-slug` (hyphen, not the underscore of the lowercase style).
  - Settings files: `subsub-tags.md`, `subsub-agent.md`, `subsub-alerts.md`.
  - Working files (today in `Inbox/`): `subsub-tag-review-NN.md`, `subsub-import-queue.md`, `subsub-alerts-YYYY-MM-DD.md`, `subsub-copy-request-<slug>.md`, `subsub-topic-proposal.md`, `subsub-tag-mapping.md`, feedback drafts.
  - `/lit` files (today in `Research/.plans/`): `subsub-plan-<slug>.md`, `subsub-screening-<slug>.md`, `subsub-screened-<slug>.ris`.
  - Figures cut from PDFs go in the vault's attachment folder (`attachmentFolderPath` in `.obsidian/app.json`), or the root when the folder is not a vault or the setting is absent.
  - All names: lowercase, hyphens, no accents, no underscores.
- Every note Sub-Sub writes in a flat folder has, in its front matter: `type` (from the mapping below), `subsub` (the kind of note) and `date` (YYYY-MM-DD, the day it was written). `created` stays where it is written today. Working files (`subsub-*`) get `type: note` and `subsub` with their kind, so they never appear in an Untyped view.
- A settings key `noteTypes` maps each kind of note to a `type` value. Default:
  - `literature-note` and `reading-note`: `source`
  - every other kind: `note`
  - Kinds: `literature-note`, `reading-note`, `synthesis`, `review`, `reading-list`, `comparison`, `digest`, `extraction-sheet`, `ai-statement`, `gaps`.
  - A `source` note also carries `citekey`, `year` and `url` (the DOI link, or the Zotero link when there is no DOI). Literature notes already carry `citekey` and `year`.
- The Zotero server (zotero-local-mcp) and Sub-Sub find the flat layout the same way, from the disk, so they cannot disagree.
- `subsub doctor` accepts a flat folder as a correct set-up.
- The browser notes pane and `/notes` list Sub-Sub's files in a flat folder (root files whose name starts with `subsub-` or whose front matter has `subsub`), not every note of the vault.

## Non-goals

- No change for users of the folder layouts. Their notes get no new properties; their paths do not change.
- No move between layouts. `subsub init` does not convert an existing Sub-Sub folder to flat, or back. A user who switches starts the new layout empty and moves old notes themselves.
- No change to Starbuck: its report stays in `_starbuck/` next to the manuscript, and `/review` writes next to the manuscript, as today.
- Sub-Sub still accepts only pi 1.5.

## Anti-goals

- Sub-Sub changes or overwrites a note it did not make without the user's Yes.
- Sub-Sub writes into the user's folders (`Templates/`, `Attachments/` apart from figures, any other subfolder) or into hidden folders (`.obsidian/`, `.git/`).
- The flat layout fills the vault's Untyped view: every file Sub-Sub writes must have a `type`.
- The two programs disagree on where the working files are, so tag reviews land where Sub-Sub does not look.

## Constraints

- Stability page (frozen in version 1): both current layouts and their names stay. Adding a third layout and a new settings key (`noteTypes`) is allowed in a minor version (1.4.0).
- The layout lives in two places: `src/layout.ts` (Sub-Sub) and `src/zotero_local_mcp/layout.py` (server). The server is released to PyPI first; Sub-Sub then pins that version in `SERVER_VERSION` (`src/config.ts`). Sub-Sub 1.3.x pins server 0.8.0; the server's latest tag is v0.9.2. The flat layout ships as server 0.10.0.
- The write gate (`src/paths.ts`) checks only where a path is. In a flat folder the root holds the user's own notes, so location alone cannot protect them. The gate must also look at the file: does it exist, and does its front matter have `subsub`.
- `~/.subsub` is Sub-Sub's install folder. A Sub-Sub folder equal to the home folder must never be read as flat.

## Approaches

1. Marker file (chosen). The layout is flat when the folder holds Sub-Sub's settings files with the `subsub-` prefix. Both programs already read the layout from the disk (TitleCase or lowercase subfolders), so this follows the pattern of the code and needs no new setting for the server.
2. Explicit setting. `layout: "flat"` in `config.json`, passed to the server as `ZOTERO_LAYOUT=flat`. Clearer to read, but the same fact is in two files, `subsub review` and the server's own command line need the variable too, and a mismatch sends tag reviews where Sub-Sub does not look.
3. Prompts only. Tell the model where to write and change no code. Does not work: the server writes working files itself, and the write gate checks paths in code.

The user picked 1.

## Decided

- Layout choice in `subsub init`, folders by default. Flat for the author's vault: the root of `~/Vault`.
- Working and settings files in the root with the `subsub-` prefix, visible in Obsidian. Notes keep plain names (the user picked this over a hidden `.subsub/` folder, and over a prefix on every note).
- Note types: a `noteTypes` mapping in `config.json`, with the default above, and a `subsub` property for the kind.
- Marker detection.
- Write gate, option A (never overwrite):
  - Sub-Sub may create a new file in the root.
  - Sub-Sub may edit a root file whose front matter has `subsub`, or whose name starts with `subsub-`.
  - To edit any other root note, Sub-Sub shows a preview and waits for the user's Yes, every time.
  - Sub-Sub refuses writes into subfolders (`Templates/` and all others) and hidden folders. The one exception is the attachment folder, for figures only (image files).
  - A citekey collision (the user already has `smith2021.md` with no `subsub`): Sub-Sub does not overwrite it. It proposes a dated section appended to that note, shown as a preview, and writes it only after Yes.

## Builder's calls (to confirm in the plan)

- Detection: flat when `<folder>/subsub-agent.md` or `<folder>/subsub-tags.md` exists, the folder has none of the Sub-Sub subfolders, and the folder is not the home folder. If both a flat marker and Sub-Sub subfolders exist, folders win and `subsub doctor` warns. `layoutStyle` returns `"flat"`; `dirName` maps every Sub-Sub folder to the root; `noteName` gives the flat names above (prefix for settings, working and `/lit` files; plain for notes). The server's `layout.py` gets the same rules, with tests that mirror Sub-Sub's.
- `subsubFolder(answer)`: in the flat layout, a vault root stays the root (today it becomes `<vault>/Sub-Sub`). `init` refuses "folders" for a folder that is already flat.
- Moving legacy files: the existing move of old `Systems/` files (`planMoves`) may target the flat names.
- Prompts and roles: keep the folder names in the prompt texts and add a layout paragraph in `src/prompt.ts`, as the lowercase style does today (line 73 to 77). It maps each folder path and Inbox file name to its flat name, gives the front matter rules (`type` from `noteTypes`, `subsub`, `date`) and the name rule, and states that it overrides any `type:` line in a prompt. `literature-review` maps to the kind `review`.
- Note checks (`src/notes.ts`): new root notes in a flat folder must have `type`, `date` and, for the listed kinds, `subsub`; `type` must equal the mapping for that kind. Edits of existing notes are not checked.
- Notes written by code (AI statement, feedback draft, extraction sheet in `src/read.ts:61`, server notes) use the layout functions and write the new properties in a flat folder.
- Figures: the server reads `attachmentFolderPath`. `"/"` and `"./"` mean the root; `"./sub"` means `sub/` next to the note, which is the root; any other value is a path from the vault root. The note links the figure with a relative Markdown image link.
- `listNotes` (`src/files.ts`): in a flat folder, the root `.md` files with the `subsub-` prefix or a `subsub` property.
- `subsub doctor`: a flat folder is ok; the "whole vault" NOTE stays for a vault with no Sub-Sub layout at all.
- Server: work from a clone of server main (0.9.2) in `~/Tools/zotero-local-mcp`. First task: check that Sub-Sub works with server 0.9.x (the pin is 0.8.0), then add the flat layout and release 0.10.0.
- Docs: Install, Guide, Stability and How it works pages, English and Portuguese; README; CHANGELOG. Stability lists the flat layout, its file names and `noteTypes` as frozen from 1.4.0.

## Left to the builder

- Test design (unit tests for both layout modules and the gate, an e2e case with a flat folder), the order of commits, wording of the init question, the preview text of the gate, and the docs.
- The release order: server 0.10.0 to PyPI, then Sub-Sub 1.4.0 with the server pin, then the site.
- After the release:
  - Install Sub-Sub on the author's Mac and run `subsub init` with the flat layout on `~/Vault`. The current `~/.config/zotero-local-mcp/env` points at all of `~/Vault` with a placeholder tag list path; `init` rewrites it.
  - With the author's Yes, add `!file.name.startsWith("subsub-")` to the filters of `~/Vault/Notes.base`.
