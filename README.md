# Sub-Sub

[![npm](https://img.shields.io/npm/v/@tiagojct/subsub.svg?style=flat-square&color=2c5d87)](https://www.npmjs.com/package/@tiagojct/subsub)
[![Tests](https://img.shields.io/github/actions/workflow/status/tiagojct/subsub/tests.yml?branch=main&style=flat-square&label=tests)](https://github.com/tiagojct/subsub/actions/workflows/tests.yml)
[![DOI](https://img.shields.io/badge/DOI-10.5281%2Fzenodo.23238602-5f5c55.svg?style=flat-square)](https://doi.org/10.5281/zenodo.23238602)
[![Website](https://img.shields.io/badge/website-subsub.tiagojacinto.eu-a33b14.svg?style=flat-square)](https://subsub.tiagojacinto.eu)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-5f5c55.svg?style=flat-square)](LICENSE)

Your research assistant, working from your own Zotero library.

Sub-Sub reads what you already have, finds what you are missing in PubMed, Europe PMC and OpenAlex, and writes notes in Markdown. It also keeps the library in order: it imports, tags and repairs references, and shows you each change before it happens. It runs on your computer, in the browser or in the terminal. It is built on the [pi](https://pi.dev) agent and talks to Zotero through Zotero's local API.

![Sub-Sub in the browser. The Researcher lists the library items on home spirometry in a table, then three recent works from PubMed that are not in the library, and offers to import them with a preview.](https://raw.githubusercontent.com/tiagojct/subsub/main/workshop/assets/img/web-view-light.webp)

Sub-Sub in the browser. The papers in the screenshots are invented.

[Install](#install) · [Use](#use) · [Commands](#commands) · [Settings](#settings) · [Privacy](#privacy) · [FAQ](#faq) · [Website and guide](https://subsub.tiagojacinto.eu)

> "This mere painstaking burrower and grub-worm of a poor devil of a Sub-Sub appears to have gone through the long Vaticans and street-stalls of the earth, picking up whatever random allusions to whales he could anyways find in any book whatsoever."
> Herman Melville, Moby-Dick (1851), the Extracts

## What it does

Sub-Sub has two modes.

- The Researcher (the default) reads items in your library, searches PubMed, Europe PMC and OpenAlex in one merged search, finds gaps, checks the citations in a manuscript, and writes notes in your Sub-Sub folder. It also does everything the Librarian does, so you can find papers and import and tag them in the same conversation.
- The Librarian only manages the library: it tags items, imports by DOI, PMID or ISBN, repairs metadata, finds duplicates, attaches open-access PDFs and checks retractions. It has no search tools. Give it a fast, cheap model for long tagging sessions.

Each mode can have its own model. Switch with `/researcher` and `/librarian`, or with the buttons in the browser view.

## How a library change happens

Every library change works the same way in both modes: you see a preview, and nothing changes until you select Yes.

<img src="https://raw.githubusercontent.com/tiagojct/subsub/main/workshop/assets/img/web-approval.webp" width="560" alt="The approval dialog in the browser. Its title is Apply tag items? It lists two items with the tags that the change adds and the tag that it removes, above the buttons No and Yes.">

- The Zotero server computes the change first. Sub-Sub shows it to you (the tags it adds and the tags it removes) and applies it only when you select Yes. The check is in the program, so the model cannot skip it.
- If you edit an item in Zotero while the preview is open, Sub-Sub shows you the new preview before it changes anything. Each change also sends the item's version, so a field you edit at the moment of writing is not overwritten.
- Every change is journaled, including new collections. `/undo` reverts the last one, and the browser view shows an Undo button under each change.
- Nothing is deleted: items go to the Zotero trash. Only tags from your tag list can be added.

## What Sub-Sub writes

Sub-Sub writes literature notes, syntheses and reviews from what it read, with a source for every claim. It drafts text for your manuscript or thesis only when you ask, and marks the drafted text so that you can check it. It does not draft text for assignments, even when you ask.

To learn to read papers yourself, use `/read`: Sub-Sub finds the passages and asks questions, and you write the answers. `/lit reading list: <topic>` gives a reading list with questions to read with, and no results.

## Requirements

- Zotero 10 or later, running, with Settings > Advanced > "Allow other applications on this computer to communicate with Zotero" on. Sub-Sub starts without Zotero, but then only the search tools work (see [FAQ](#faq)).
- Node.js 22.19 or later, and [uv](https://docs.astral.sh/uv/). The installers add both if they are missing.
- An account with a model provider that pi supports (for example OpenCode Go, OpenRouter, Anthropic, OpenAI, Mistral, Google), or a local model. To try Sub-Sub without paying, a free Google AI Studio key is enough (see [Use Sub-Sub for free](https://subsub.tiagojacinto.eu/models/#use-sub-sub-for-free)).
- macOS, Linux or Windows.

## Install

macOS and Linux:

```sh
curl -fsSL https://subsub.tiagojacinto.eu/install.sh | sh
```

Windows (PowerShell):

```powershell
powershell -ExecutionPolicy ByPass -c "irm https://subsub.tiagojacinto.eu/install.ps1 | iex"
```

The installers put everything in your user folder (`~/.subsub`), run `subsub init`, and add a Sub-Sub shortcut. You do not need administrator rights.

With npm:

```sh
npm install -g @tiagojct/subsub
subsub init
subsub doctor
```

`subsub init` asks a few questions. Press Enter to accept the default. It creates the Sub-Sub folder (`~/Documents/Sub-Sub`, or a `Sub-Sub` folder inside your Obsidian vault) with `Inbox/`, `Literature/`, `Syntheses/`, `Research/` and `Zotero/`, a starter tag list (`Zotero/Zotero tags.md`) and the note formats (`Zotero/Zotero agent.md`). `subsub doctor` checks the set-up; each line marked FIX says what to do.

For an Obsidian vault without folders, `subsub init --layout flat` (or Flat at the question Layout) puts everything in the root of the folder; a vault root stays the root. The settings files are `subsub-tags.md`, `subsub-agent.md` and `subsub-alerts.md`, and the working files (tag reviews, the import queue, alerts, copy requests, the plans and screening logs of `/lit`) also have names that start with `subsub-`. Notes keep plain names: the citekey for literature and reading notes, `YYYY-MM-DD-slug` for dated notes. Each new note gets `type`, `subsub` (the kind of note) and `date` in its front matter; the `noteTypes` setting maps kinds to types. Sub-Sub does not change a note of yours without your Yes, and does not write into the vault's subfolders. In an Obsidian Base, the filter `!file.name.startsWith("subsub-")` hides the settings and working files. See [The flat layout](https://subsub.tiagojacinto.eu/guide/#the-flat-layout).

If you already use pi, you can add Sub-Sub to it: `pi install npm:@tiagojct/subsub`. Sub-Sub then adds its tools and keeps pi's tools and the tools of your other extensions.

Sub-Sub runs its Zotero server, [zotero-local-mcp](https://github.com/tiagojct/zotero-local-mcp), from PyPI with uv.

To update, run the install command again. If you installed with npm, type `npm install -g @tiagojct/subsub`. To remove Sub-Sub, follow [Remove](https://subsub.tiagojacinto.eu/install/#remove). The [Install page](https://subsub.tiagojacinto.eu/install/) also says what the installers do, and has a section for the IT service of a managed computer.

## Use

```sh
subsub web           # in the browser
subsub               # in the terminal
subsub --librarian   # in the terminal, in the Librarian
subsub tui           # on the whole terminal (full screen)
subsub -c            # continue the last conversation
subsub -r            # select an earlier conversation
subsub --here        # work in the current folder, not in the Sub-Sub folder
subsub --help        # all commands
```

For a first session, follow the [Guide](https://subsub.tiagojacinto.eu/guide/).

### In the browser

`subsub web` opens Sub-Sub in your browser, and so does the Sub-Sub shortcut. Connect a model provider with the model button. Next to the conversation, the browser view has:

- A library search. Each result can start `/read` or `/lit-note`.
- A notes pane, which shows the notes of your Sub-Sub folder. Note paths and `[[links]]` in replies open there.
- A references pane, which runs Starbuck on a manuscript and shows the results without a chat turn.
- Item checkboxes on an import of two items or more, so you can clear any item before you select Yes.
- Argument hints for the commands.
- Rename, delete (to `~/.subsub/trash`) and export for conversations.

### In the terminal

Type `subsub`, then `/login` to connect a model provider.

The terminal has its own look, drawn like the website:

- A footer shows the mode, the library, the model, the context in use and the cost.
- Sub-Sub's tools show in plain words (`search the library: asthma`).
- A library change opens an approval screen.
- Nothing is red: a failure is ink with a hollow mark and a word, and a removal is struck through.

| Key | What it does |
|---|---|
| `y` | On the approval screen, applies the change |
| `n` or Esc | On the approval screen, leaves the library as it is |
| Enter | On the approval screen, does nothing |
| Space | In an import of two items or more, leaves the current item out; `y` then imports the rest |
| F2 or Alt+N | Opens `/notes` |
| F3 or Alt+L | Opens `/library` |
| F4 or Alt+A | Opens `/actions` |
| F5 or Alt+M | Switches the mode |

The Alt keys work where your terminal sends Alt. In macOS Terminal and iTerm2, Option types a symbol unless you turn on "Use Option as Meta key". A Mac needs Fn with the F key unless the F keys are set as standard.

To change the look:

- `SUBSUB_ASCII=1` is for terminals that cannot draw box glyphs.
- `SUBSUB_REDUCE_MOTION=1` stops the working indicator from moving.
- `"look": false` in the settings brings back the plain screen.

### On the whole terminal

`subsub tui` puts Sub-Sub on the whole terminal, as the browser view puts it in the browser: a conversation that scrolls, a side panel from 110 columns, the editor and the footer, with the same colours and screens. `--light` or `--dark` set the colours when your terminal does not say.

Besides the commands of the next section, it has these:

| Command | What it does |
|---|---|
| `/sessions` (or `/resume`), `/new` | Earlier conversations; a new one |
| `/model` | Chooses the model |
| `/login` | Connects a provider (an API key, or another provider that speaks the OpenAI API) |
| `/restart` | Starts pi again in the same conversation |
| `/quit` | Leaves. Ctrl+C twice also quits |

It does not have pi's other screens (`/settings`, `/tree`, `/fork`) or sign-in through a provider's website: use `subsub` or `subsub web` for them.

### Commands

In both modes:

| Command | What it does |
|---|---|
| `/researcher`, `/librarian` | Switch the mode |
| `/subsub` | Zotero connection, mode, model and library counts |
| `/history`, `/undo [id]` | Recent library changes; undo the last one or one by its id |
| `/notes`, `/library`, `/actions` | Terminal screens: the notes in your Sub-Sub folder (the chosen note beside the list from 100 columns); a library search as you type (Enter starts `/read`, Ctrl+N `/lit-note`); the actions of the browser view as a list |
| `/tag-batch [size]` | Tag items that have no topic, with your tag list |
| `/clean-tags` | Find tags that are not in your tag list and propose fixes |
| `/check-library` | Check the whole library: duplicates, retracted or corrected works, files without a parent item. One report, then one preview to tag retracted works `_retracted` |
| `/import-queue [path]` | Import the references in the import queue note |
| `/ai-statement [uses]` | A draft statement on the use of AI for a manuscript, with the Sub-Sub version, its DOI and your models |
| `/feedback [what happened]` | A draft bug report in `Inbox/` (in the flat layout, `subsub-<date>-feedback.md` in the root), with versions, `subsub doctor` and the last error, and without your folders, emails or keys. You post it on GitHub; Sub-Sub sends nothing |

In the Researcher only:

| Command | What it does |
|---|---|
| `/read [reason] <citekey>` | Guided reading of one paper. Sub-Sub asks why you read it (background, one fact, extraction for a review, critique), finds the passages and asks questions; you write the answers. For extraction it adds a row to your extraction sheet in `Research/` |
| `/lit <question>` | Literature review: the library first, then one merged search; an evidence table, agreement, disagreement and open questions; one note in `Research/`, with a flow of the counts (duplicates removed, already in the library, screened, read, used). On request, a RIS file of the screened works for Rayyan or Covidence |
| `/lit reading list: <topic>` | A reading list with questions to read with, and no results |
| `/compare <question or citekeys>` | A matrix of sources: claim, evidence, caveats, confidence |
| `/lit-note <citekey>` | A literature note on one item, from its full text |
| `/synthesis <topic>` | A synthesis of what the library says on a topic |
| `/gaps <topic>` | Open questions and gaps in the literature |
| `/manuscript <path>` | Check a manuscript's citations against the library |
| `/review <path>` | Comments on your own manuscript against the reporting guideline that applies (CONSORT, STROBE, PRISMA, STARD, TRIPOD, CHEERS, SRQR, COREQ). Comments only, next to the manuscript |
| `/verify <path> [claims]` | Check that each cited work exists, matches its citation and was not retracted; with `claims`, also whether each source supports its sentence (Starbuck add-on) |
| `/alert` | New publications for your saved searches |
| `/digest [days] [topic]` | What changed in the last days: new notes, alerts, works worth reading |
| `/request-copy <citekey, DOI or PMID>` | A draft email to the corresponding author for a paper that is not open access. You send it yourself |

The [Commands page](https://subsub.tiagojacinto.eu/profiles/) lists the tools and commands of each mode.

To check or apply a tag review note from `Inbox/` outside Sub-Sub:

```sh
subsub review preview 13-31
subsub review apply 13-31
```

## Settings

`subsub init` writes `~/.config/subsub/config.json` (or the file in `$SUBSUB_CONFIG`). You can also edit it.

| Setting | Meaning | Default |
|---|---|---|
| `userName`, `about` | Your name and one line about you, for the replies | none |
| `language` | Language of replies and notes, or `auto` for the language you write in | `English` |
| `vault` | The Sub-Sub folder | from the server settings |
| `models` | The model for each mode, as provider/id: `{"librarian": "...", "researcher": "..."}`. `{}` means you choose in Sub-Sub. The free choice in `subsub init` sets `google/gemini-3.1-flash-lite` for both | `opencode-go/mimo-v2.6-flash` and `opencode-go/mimo-v2.6-pro` |
| `defaultMode` | `researcher` or `librarian` | `researcher` |
| `addons` | `["starbuck"]` adds reference checks | `[]` |
| `usageLog` | `true` keeps the pilot's usage log on this computer (`subsub usage`) | off |
| `costLimit` | US dollars for one conversation, for example `2`. At 80% Sub-Sub says so; from the limit on, it asks before each new request to the model. A running answer is not stopped. The browser view then shows the cost next to the model | none |
| `noteTypes` | In the flat layout, the `type` of each kind of note, for example `{"synthesis": "idea"}` | `literature-note` and `reading-note`: `source`; every other kind: `note` |
| `serverDir` | A local copy of zotero-local-mcp, for development | the PyPI release |
| `starbuckDir` | A local copy of Starbuck, for development | the pinned release |
| `look`, `quotes`, `themes` | The terminal look (header, footer, approval screen, tool lines), the Moby-Dick quotations, and the terminal colours (`subsub-glauca`, `subsub-try-works`, or `false` for your pi theme). `themes` can be `{"researcher": "...", "librarian": "..."}`: the Librarian uses `subsub-try-works` unless you say otherwise | on, on, `subsub-glauca` |

The settings of the Zotero server (Sub-Sub folder, tag list, alerts file, contact email) are in `~/.config/zotero-local-mcp/env`.

## Privacy

Your library stays in Zotero; Sub-Sub uses Zotero's local API and never your zotero.org account. The model provider you choose receives your messages and what the tools return (titles, abstracts, tags, and passages of full texts when you ask for them). PubMed, Europe PMC, OpenAlex, Crossref, Unpaywall and Open Library receive identifiers and search terms, with your contact email if you gave one. Sub-Sub sends no usage data. The browser view listens only on 127.0.0.1 and needs the random key in the address that `subsub web` opens. Details: https://subsub.tiagojacinto.eu/privacy/

## Papers that are not open access

Sub-Sub finds open-access copies through Unpaywall and Europe PMC. For other papers, use Sub-Sub on your institution's network, where the DOI link opens the publisher's version through the library's subscriptions, or use `/request-copy`. Sub-Sub does not use unlicensed sources.

## Reference checks (Starbuck)

[Starbuck](https://github.com/tiagojct/starbuck) is an optional add-on. It checks that each cited work exists, that its title, first author and year match the citation, and that it was not retracted or corrected. On request, it also checks whether the source supports the sentence that cites it; Sub-Sub's model judges, and Starbuck checks that every quoted passage is in the source.

Turn it on in `subsub init`, with the switch in the browser view, or with `"addons": ["starbuck"]` in the settings. Then `subsub doctor` must show Starbuck ok. Starbuck writes its report in a `_starbuck` folder next to the manuscript.

In the browser view, select References to check a manuscript without a chat turn. Choose a file in the working folder or the Sub-Sub folder (Word, LaTeX, Markdown or Quarto), or type its path, and select Check references. The pane lists references that failed or need attention, citations without an entry, entries not cited, sentences without a citation and warnings, and Open report opens the HTML report in `_starbuck`.

For claim support, select Judge settings in the References pane and enter an OpenAI-compatible endpoint (hosted or local, such as Ollama), a model and an optional API key. Sub-Sub saves them in `~/.config/starbuck/config.json`, readable only by you (`STARBUCK_CONFIG` changes the path), and shares them with Starbuck's CLI and web view. `STARBUCK_JUDGE_URL`, `STARBUCK_JUDGE_MODEL` and `STARBUCK_JUDGE_KEY` in the environment or env file take precedence and lock the dialog. A server on another computer must use https; http is accepted only on this computer.

## FAQ

### Do I need a Zotero library?

Sub-Sub is made to start from your Zotero library: it reads what you already have, and it finds, imports and tags only what is missing. Use it with Zotero when you can, even if the library is empty at first.

Sub-Sub also starts when Zotero is not running. The library line then says "Zotero is closed: search only". In the Researcher, Sub-Sub can search PubMed, Europe PMC and OpenAlex, read open-access full texts and write notes in the Sub-Sub folder. It cannot search, read, import, tag or undo in the library, and it cannot attach notes to items. The Librarian needs Zotero. `subsub doctor` shows a NOTE for Zotero, not a FIX. Start Zotero and type `/subsub` to connect.

### Can Sub-Sub use group libraries?

Yes, for reading. The library search covers your own library and the group libraries in your Zotero, and marks each item from a group with the group's name. Sub-Sub can read, quote and write notes on items in a group, but it cannot change them (tags, fields, imports): change them in the Zotero window.

## Report a problem

Start with `subsub doctor` and the [Help page](https://subsub.tiagojacinto.eu/help/). If the problem continues, type `/feedback` and what happened, or select Report a problem in the browser. Sub-Sub writes a draft report in `Inbox/`, or in the root of the folder in the flat layout. Read the draft, add what you expected, then post it as an issue on [GitHub](https://github.com/tiagojct/subsub/issues).

## Stability

From version 1.0, the commands, the settings keys, the folder layouts, the tool names and the safety rules do not change inside version 1. A change that breaks them needs version 2. The full list is on the [Stability page](https://subsub.tiagojacinto.eu/stability/).

## Model test

`subsub-bench` runs several models on the same tasks against your own library and scores them. Nothing in the library changes. See [docs/model-test.md](https://github.com/tiagojct/subsub/blob/main/docs/model-test.md) and the [Models page](https://subsub.tiagojacinto.eu/models/) for the latest results.

## Development

```sh
git clone https://github.com/tiagojct/subsub.git
cd subsub
npm install
npm test
npm run build
```

End-to-end tests (real pi and Python servers, a fake Zotero, a scripted model): `ZLM_DIR=/path/to/zotero-local-mcp npm run test:e2e`.

## Changes

See [CHANGELOG.md](CHANGELOG.md).

## Cite

Jacinto T. Sub-Sub: a research assistant for Zotero [software]. Porto: Faculdade de Medicina da Universidade do Porto; 2026. doi:[10.5281/zenodo.23238602](https://doi.org/10.5281/zenodo.23238602)

This DOI always points to the latest version; each version also has its own DOI on [Zenodo](https://doi.org/10.5281/zenodo.23238602). `CITATION.cff` has the same reference for citation managers.

## Licence

[MIT](LICENSE), Tiago Jacinto. The `/lit`, `/compare` and `/review` prompts adapt text from [Feynman](https://github.com/Companion-Inc/feynman) (MIT); see [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES). Literata and Atkinson Hyperlegible fonts: SIL Open Font License.
