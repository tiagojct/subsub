---
alt: /pt/guia/
layout: base.njk
title: Guide
eyebrow: The first half hour
lead: Tag your first items, import a paper, read a paper with guidance, write a literature note and undo a change. Start Zotero before Sub-Sub.
---

## Start

1. Open Sub-Sub from its shortcut (or type `subsub web`). It opens in your browser.
2. Select Library overview. The result shows the Zotero connection and your library: items, items without tags, items that wait for review.
3. Talk to Sub-Sub in plain language. Type `/` in the message box to see all commands.

Sub-Sub has two modes. The Researcher is the default. It reads your library, searches the literature, writes notes and also changes the library. The Librarian manages the library only: tags, imports, metadata, PDFs and collections. To change the mode, select Researcher or Librarian at the top. Each mode can have its own model. In both modes, every library change shows a preview first and runs only after you select Yes.

The Notes button and the model button are at the top right. The panel on the left has a library search, the most used commands and your earlier conversations. In the Researcher, the commands are in two groups, Research and Library. In the Librarian, only the Library group shows. To fold a section or a group, select its heading. Select it again to open it. With the other sections folded, your conversations fill the panel. The browser remembers what you folded.

This guide gives the commands that you type. In the browser, most of them are also buttons.

More in the browser:

- Library: type in the search box at the top of the left panel to find items in Zotero. In the Researcher, each result has Read (`/read`) and Note (`/lit-note`). Each result also has a link that opens the item in Zotero. The Literature note button puts the cursor in this search box.
- Notes: select Notes at the top to see the notes in your Sub-Sub folder, newest first. Select a note to read it next to the conversation. Note paths in replies, `[[links]]` and the Open button on a written file also open the note there. Open in app opens it in Obsidian or your Markdown editor.
- References: select References at the top to check a manuscript with Starbuck without a chat turn. See [Check references](#check-references).
- Commands: after you type a command and a space, the box shows what the command needs, for example `<citekey or title words>`.
- Conversations: point to a conversation in the list to rename it or delete it. You cannot delete the open conversation. Delete moves the file to `~/.subsub/trash`, so you can get it back. Export saves the open conversation as a Markdown file in your downloads folder, with the tools that Sub-Sub used and their results.

For a map of the parts (the apps, the servers, the modes and the folders), see [How it works](/how-it-works/).

### In the terminal

Type `subsub`. It starts in the Researcher. To start in the Librarian, type `subsub --librarian`. To change the mode, type `/librarian` or `/researcher`. When you start Sub-Sub from your home folder, it works in your Sub-Sub folder. From another folder (for example a manuscript folder), it works in that folder. To stay in the home folder, type `subsub --here`.

The terminal has its own look. The footer shows the mode, the library, the model, how much of the context is used and the cost. Sub-Sub's tools show in plain words. A library change opens an approval screen: press `y` to apply it, or `n` or Esc to leave the library as it is. Enter does nothing. `/notes` lists your notes, `/library` searches your library as you type, and `/actions` lists the actions of the browser view. F2, F3 and F4 open them, and F5 switches the mode. Alt+N, Alt+L, Alt+A and Alt+M do the same where your terminal sends Alt; in macOS Terminal and iTerm2, Option types a symbol unless you turn on "Use Option as Meta key", and a Mac needs Fn with the F key unless the F keys are set as standard. If your terminal cannot draw box glyphs, set `SUBSUB_ASCII=1`. To use the whole terminal, type `subsub tui`: the conversation scrolls, a side panel shows from 110 columns, and every question that Sub-Sub asks is answered on screen. `/sessions` (or `/resume`), `/new`, `/model`, `/login` and `/restart` are commands of this screen, and Ctrl+C twice leaves it. `/login` takes an API key, or the address of another provider that speaks the OpenAI API. It does not have pi's other screens, such as `/settings`, or sign-in through a provider's website; use `subsub` or `subsub web` for those.

## Tag your first items

Sub-Sub tags only with the tags in your tag list. The starter list for any field has no topics yet, because your topics depend on your library. The health-sciences list has some. If your list has no `topic/` tags, start here:

1. Type: `propose topics for my tag list`. Sub-Sub reads the titles of your items and writes `Inbox/Zotero topic proposal.md` with 15 to 30 topics.
2. Copy the topics you want into `Zotero/Zotero tags.md`, in the format of that file.

Then tag:

1. Type `/librarian` (or stay in the Researcher: it can tag too).
2. Type `/tag-batch 10`. Sub-Sub reads ten items without a topic and writes a review note: `Inbox/Zotero tag review 01.md`.
3. Open the note. Each row has the item, its current tags, the proposed tags and a reason.
4. Edit the Proposed tags column. To leave an item as it is, write `skip`.
5. Type: `apply the tag review Inbox/Zotero tag review 01.md`.
6. Read the preview. To apply it, select Yes. To stop, select No and say what to change.

The tags must be in your tag list, `Zotero/Zotero tags.md`. Sub-Sub refuses other tags. To add a tag, edit that file.

To apply many review notes at once, type this in a terminal: `subsub review apply 1-5` (the note numbers).

## Undo a change

In the browser view, each applied change has an Undo button on its line. Select it, read the preview, then select Yes.

Or type the commands:

1. Type `/history`. You see the recent changes, each with an ID.
2. Type `/undo` to revert the last change, or `/undo <ID>` for an earlier one.
3. Read the preview, then select Yes.

Undo skips items that you changed in Zotero after the change. A new collection goes to the Zotero trash; the items in it stay in the library.

## Import a paper

1. In either mode, type `import` and an identifier: a DOI (for example `import 10.1038/s41591-018-0300-7`), `pmid:` and a PubMed ID, or `isbn:` and an ISBN.
2. Read the preview. It shows the new citekey and says if the work is already in your library.
3. Select Yes. The item gets the review marker `_agent`, so the next tag batch includes it.

## Files without a parent item

A PDF or a note that you added to Zotero on its own has no parent item: no title, authors or date in the library, and no citekey. Sub-Sub can make the parent item for you.

1. In either mode, type `give my files without a parent item a proper parent item`. To start with a few, name them or say "the first five".
2. Sub-Sub reads each file. It looks the work up in Crossref, Google Books, Internet Archive, Open Library and Wikidata, and on the web if you saved a Brave Search key in `subsub init`. It keeps a result only when it agrees with the file.
3. Read the preview. For each file it shows a new item (type, citekey, publication, date, issue) or an item that is already in your library.
4. Select Yes. The file moves under its parent item; a new item takes the file's collections and gets the review marker `_agent`.

Undo puts the files back where they were and moves the new items to the Zotero trash. A scan without a text layer cannot be read: Sub-Sub then uses the file name, and says so. In Zotero, right-click a file and choose Reindex Item if it has text that Zotero has not indexed yet.


## Read a paper

`/read` teaches you to read a paper. Sub-Sub finds the passages and asks questions. You read them and write the answers. Sub-Sub does not write results or summaries in this note. Use the Researcher.

1. Type `/read` and a citekey, DOI, PMID or title words, for example `/read smith2021`. In the browser, select Read a paper, or search your library in the left panel and select Read. If the work is not in your library, Sub-Sub reads the open-access text or the abstract and offers to import it.
2. Select why you read it:
   - Background: the title and the abstract only. You decide to keep or drop the paper.
   - One fact: Sub-Sub asks which fact, then shows the passages that give it.
   - Extraction: the question, design, population, setting, outcome and main finding, each with its passage. Sub-Sub asks which extraction sheet in `Research/` to use, or the question of your review for a new sheet (`Research/<slug> extraction.md`). It adds a row for the paper to the sheet. The row tells you where to find each value; you fill in the values.
   - Critique: the whole paper, section by section, with questions on the risk of bias and the reporting guideline to check it against. Sub-Sub also cuts the table or figure with the main result out of the PDF and shows it in the note. If Sub-Sub can read only the abstract, it says so and offers `/request-copy`.
3. Open `Literature/smith2021.md` and write your answers under the questions. If the note exists (for example from `/lit-note`), Sub-Sub adds a new section at the end and does not change the rest.

To skip the question, put the reason first: `/read extract smith2021`. Read most papers at the background level, and read closely only the few that need it.

## Write a literature note

Use the Researcher for this part. The Librarian does not search or write notes.

1. Ask: `What do I have on home spirometry?`. The answer lists citekeys from your library. Items that only a synonym of your words found are under their own head: check that they are on the topic.
2. Type `/lit-note smith2021`, or search your library in the left panel and select Note. Sub-Sub reads the full text (or the abstract, and says so) and writes `Literature/smith2021.md` in your Sub-Sub folder.
3. Type `/synthesis <topic>` for a note on several items, or `/gaps <topic>` to search PubMed and OpenAlex for works you do not have.

Each literature note says what Sub-Sub read: the full text, the abstract or only the metadata. Page numbers come only from the full text. Sub-Sub refuses a note that breaks this rule. In a note from the full text, the page after each quote is a link: it opens the PDF in Zotero at the page where Sub-Sub found the quote.

Sub-Sub drafts text for a manuscript or a thesis only when you ask, and marks the drafted text. It does not draft text for assignments, even when you ask. The note formats are in `Zotero/Zotero agent.md`. You can edit them.

## Review the literature

1. Type `/lit` and your question, for example `/lit home spirometry in children with asthma`.
2. Sub-Sub searches your library first. Then it does one merged search of PubMed, Europe PMC and OpenAlex, with terms that pre-screen the results.
3. It screens each work and keeps a screening log in `Research/.plans/`.
4. It reads the works before it summarises them. The evidence table says for each source if Sub-Sub read the full text, the abstract or only the metadata.
5. It looks for gaps, checks the references and writes one note in `Research/`.
6. It lists the works worth adding. Say which ones, and it imports them in the same conversation: one preview for all. Then it offers to tag them.

`/lit` is a rapid review, not a systematic review: one AI screens, with no second reviewer, no registered protocol and no formal risk-of-bias assessment. Each note says so in a section, "What this review is". Use it to scope a question, for a background section or as a first search. For a systematic review, start from its searches and screening log, then screen in duplicate, assess the risk of bias and report to PRISMA. The note's flow diagram counts the duplicates removed and the works already in your library. At the end, Sub-Sub offers a RIS file of the screened works, which Rayyan and Covidence import for a second screening.

To get a reading list in place of a review, type `/lit reading list:` and your topic, for example `/lit reading list: home spirometry in children with asthma`. In the browser, select Reading list. Sub-Sub searches and screens in the same way. Then it writes the works to read, the order to read them in and questions to read each one with. It states no results.

Other research commands:

- `/compare <question or citekeys>` writes a source matrix: the claim, the type of evidence, the caveats and the confidence for each source.
- `/review <file>` comments on your own manuscript against the reporting guideline that applies: CONSORT, STROBE, PRISMA, STARD, TRIPOD, CHEERS, or SRQR or COREQ. It writes comments only, next to the manuscript in `<name>-review.md`, and does not change the manuscript.
- `/digest [days] [topic]` summarises the alerts and notes of the last days (7 by default).
- `/ai-statement [what you used it for]` writes a draft of the statement on the use of AI that journals ask for, with the Sub-Sub version, its DOI and your models, in `Research/`. Complete the parts in brackets. In both modes.
- `/request-copy <citekey, DOI or PMID>` drafts an email to the corresponding author to ask for a copy of a paper that is not open access. The address comes from the PubMed record. Sub-Sub writes the draft in `Inbox/`; you send it.

For the commands of each mode, see [Modes and commands](/profiles/).

## Check references

Reference checks use Starbuck, an add-on. It is off by default. To turn it on, answer On to the question "Reference checks (Starbuck)" in `subsub init` (or type `subsub init --starbuck on`). In the browser, use the switch "Reference checks (Starbuck)" in the panel on the left. Sub-Sub restarts.

In the browser view, select References at the top. Choose a manuscript from the working folder or your Sub-Sub folder, or type its path (Word, LaTeX, Markdown or Quarto), and select Check references. Sub-Sub runs Starbuck on the file and lists the references that failed or need attention, citations without an entry, entries not cited, sentences without a citation, and warnings. Open report opens the HTML report in `_starbuck`. The check does not change the manuscript.

For claim support in the browser, select Judge settings in the References pane and enter an OpenAI-compatible endpoint (hosted or local, such as Ollama), a model and an optional API key. Sub-Sub saves them in `~/.config/starbuck/config.json`, readable only by you, and shares them with Starbuck. `STARBUCK_JUDGE_URL`, `STARBUCK_JUDGE_MODEL` and `STARBUCK_JUDGE_KEY` take precedence. Use https for a server on another computer. Then select Check claim support before Check references.

1. Type `/verify <file>`, for example `/verify draft.qmd`. Starbuck reads Word (`.docx`), LaTeX (`.tex`), Markdown and Quarto. In Word, citations inserted with Zotero, Mendeley, EndNote or Citavi are read directly.
2. Starbuck checks each cited work: does it exist, does it match the citation, and does it still stand (retractions, corrections). A Check with "not found by search" means "not confirmed", not "wrong": books, theses, reports, archives and works in Portuguese are often missing from Crossref and PubMed.
3. Starbuck also lists the sentences that state a finding without a citation.
4. To check whether each source supports the sentence that cites it, type `/verify <file> claims`. The model must quote the passage that it relies on. Starbuck checks that the quote is in the source, word for word. Read a verdict as a sentence to check, not as a ruling: it can miss a changed size, direction or scope.

5. To correct the references, ask for it, for example "correct the references of draft.qmd". Starbuck proposes the corrections that the records support (a missing DOI, a wrong year, the published version of a preprint) as a diff. Sub-Sub changes the bibliography file only after you answer Yes, and Starbuck keeps a `.bak` copy.

Sub-Sub does not change the manuscript text. Starbuck writes an HTML report in a `_starbuck` folder next to the manuscript. Starbuck has its own site, with the rules it applies and its test results: [starbuck.tiagojacinto.eu](https://starbuck.tiagojacinto.eu).

## Commands

| Command | What it does |
|---|---|
| `/librarian`, `/researcher` | Change the mode (each mode can have its own model) |
| `/subsub` | Zotero connection and library overview |
| `/history`, `/undo` | Recent changes; revert one |
| `/notes`, `/library`, `/actions` | Terminal screens: your notes, a library search, the actions of the browser view |
| `/sessions`, `/new`, `/model`, `/restart`, `/quit` | In `subsub tui`: earlier conversations; a new one; the model; pi again in the same conversation; leave |
| `/feedback [what happened]` | A draft bug report in `Inbox/` to post on GitHub yourself |
| `/ai-statement [uses]` | A draft statement on the use of AI for a manuscript |
| `/read [reason] <citekey>` | Guided reading of one paper: Sub-Sub finds the passages and asks, you write the answers (Researcher) |
| `/tag-batch [size]`, `/clean-tags`, `/import-queue` | Library templates (both modes) |
| `/check-library` | Duplicates, retracted or corrected works and files without a parent item, in one report; then one preview to tag retracted works (both modes) |
| `/lit-note <citekey>`, `/synthesis <topic>`, `/gaps <topic>`, `/manuscript <file>`, `/alert` | Research templates (Researcher) |
| `/lit <question>`, `/compare <question>`, `/review <file>`, `/digest [days]`, `/request-copy <citekey>` | Research templates (Researcher) |
| `/lit reading list: <topic>` | A reading list with questions to read with, and no results (Researcher) |
| `/verify <file> [claims]` | Reference checks (Researcher, needs Starbuck) |
| `subsub -c`, `subsub -r` | Continue the last session; select an older one (terminal) |
| `subsub web` | Open Sub-Sub in the browser |
| `subsub shortcut` | Add the Sub-Sub shortcut again, for example after a move |

## Your Sub-Sub folder

Sub-Sub keeps its notes and settings in one folder, `Sub-Sub`. By default this folder is in your Documents folder. If you use Obsidian, `subsub init` puts it inside your vault, and Sub-Sub leaves the rest of the vault alone. Two things go elsewhere: a manuscript review (`/review`) goes next to the manuscript, and a Starbuck report goes in a `_starbuck` folder next to it. In the flat layout, Sub-Sub writes in the root of the folder that you chose, which can be the root of your vault: see [The flat layout](#the-flat-layout). It makes no subfolders there, with two exceptions: the vault's attachment folder, which Sub-Sub creates for figures when it is absent, and the `_starbuck` folder of a Starbuck report, next to the manuscript.

| Path | Contents |
|---|---|
| `Inbox/` | Review notes, the import queue, alerts, proposals, email drafts (`/request-copy`) |
| `Literature/` | One note per item, named after the citekey: literature notes (`/lit-note`) and reading notes (`/read`) |
| `Syntheses/` | Notes on several items |
| `Research/` | Literature reviews, reading lists, comparisons, digests, extraction sheets (`/read extract`), AI statements; plans and screening logs in `Research/.plans/` |
| `Zotero/Zotero tags.md` | Your tag list |
| `Zotero/Zotero agent.md` | Note formats and shared rules |
| `Zotero/Literature alerts.md` | The searches for weekly alerts (optional) |

Before version 0.9, the files of `Zotero/` were in `Systems/`, and the folder could be a whole vault. Type `subsub init` to move them. It moves only the files that Sub-Sub made, and never replaces a file.

### The flat layout

If you chose the flat layout in `subsub init` (see [Install](/install/#the-flat-layout)), Sub-Sub writes every file in the root of the folder. In an Obsidian vault, the root is the vault itself. The paths in this guide then change:

| Folder layout | Flat layout |
|---|---|
| `Zotero/Zotero tags.md` | `subsub-tags.md` |
| `Zotero/Zotero agent.md` | `subsub-agent.md` |
| `Zotero/Literature alerts.md` | `subsub-alerts.md` |
| `Inbox/Zotero tag review 01.md` | `subsub-tag-review-01.md` |
| `Inbox/Zotero import queue.md` | `subsub-import-queue.md` |
| `Inbox/Zotero topic proposal.md` | `subsub-topic-proposal.md` |
| Other files in `Inbox/` (alerts, email drafts, `/feedback` drafts) | `subsub-` and the name, for example `subsub-alerts-YYYY-MM-DD.md` |
| `Research/.plans/` (plans and screening logs of `/lit`) | `subsub-plan-<slug>.md`, `subsub-screening-<slug>.md`, `subsub-screened-<slug>.ris` |
| `Literature/smith2021.md` | `smith2021.md` |
| Notes in `Syntheses/` and `Research/` | A name in lowercase with hyphens. A dated note is `YYYY-MM-DD-slug.md` |

Names in the flat layout have no capitals, no accents and no underscores. The Notes pane and `/notes` show only Sub-Sub's files: the files whose name starts with `subsub-`, and the notes whose front matter has a `subsub` property with a known kind of note (see below). Figures that Sub-Sub cuts from a PDF go in the attachment folder of the vault (`attachmentFolderPath` in `.obsidian/app.json`), or in the root when the vault has none.

Each Markdown file that Sub-Sub writes in a flat folder starts with front matter with three properties:

- `type`: the type of the note, from the setting `noteTypes`.
- `subsub`: the kind of note. The kinds are `literature-note`, `reading-note`, `synthesis`, `review`, `reading-list`, `comparison`, `digest`, `extraction-sheet`, `ai-statement` and `gaps`. Working files (the `subsub-` files) have kinds such as `tag-review` or `import-queue`.
- `date`: the day Sub-Sub wrote the file, as YYYY-MM-DD.

A literature note and a reading note also have `citekey`, `year` and `url` (the DOI link, or the Zotero link when there is no DOI). Sub-Sub does not write a new note without these properties.

The setting `noteTypes` in `~/.config/subsub/config.json` gives the `type` of each kind. By default, `literature-note` and `reading-note` are `source`, and every other kind is `note`. Working files are always `note`. To use the types of your vault, add the kinds that you want to change. For example:

```json
"noteTypes": { "synthesis": "idea", "review": "idea" }
```

Each key must be one of the kinds above. Each value is a type on one line, without quotes.

The `subsub-` files sort together. To hide them in an Obsidian Base, add this filter to the Base:

```
!file.name.startsWith("subsub-")
```

Sub-Sub does not change a note of yours without your Yes: the model cannot write over one, and to add to one, Sub-Sub shows you the change first. Sub-Sub does not write into the subfolders of the vault, with two exceptions: figures that Sub-Sub cuts from a PDF go in the attachment folder of the vault, and a Starbuck report goes in a `_starbuck` folder next to the manuscript. See [How it works](/how-it-works/#flat-layout).
