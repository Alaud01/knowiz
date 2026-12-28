<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="src/renderer/src/assets/knowiz-wordmark-dark.svg">
    <img alt="Knowiz" width="210" src="src/renderer/src/assets/knowiz-wordmark-light.svg">
  </picture>
</h1>

Type a topic or a specific research problem. Knowiz searches the scholarly literature, analyzes paper abstracts, and turns the results into something you can explore. It is an Electron + React + TypeScript + Tailwind v4 desktop app.

To read a saved topic in Claude Code, see the [optional local MCP connector](CLAUDE-MCP.md).

## Install

Download Knowiz for Mac or Linux from [knowiz.org](https://knowiz.org/download/) or [GitHub releases](https://github.com/Alaud01/knowiz/releases). The Mac app isn't notarized by Apple yet, so the first time you open it, click **Open Anyway** in **System Settings › Privacy & Security**.

Knowiz tells you when a new version is out. It asks GitHub for the latest version number when it opens and about once a day, and never downloads or installs anything itself. Turn this off under **Settings → Updates**.

## Run from source

Knowiz runs on macOS 13 or later and 64-bit Intel or AMD Linux. Start in **Demo mode** to try all three views with live literature searches and keyword analysis. For model-generated results, choose a provider in **Settings**.

Use Node.js 22.13+ and pnpm 12.27.0. Clone the repository and run the following commands.

```bash
git clone https://github.com/Alaud01/knowiz.git
cd knowiz
npm install --global pnpm@12.27.0  # if needed
pnpm install --frozen-lockfile --filter knowiz
pnpm dev
```

`--filter knowiz` installs only the desktop app. Leave it out to work on [the website](landing/README.md) too, which needs Node.js 22.23.4+.

On Ubuntu 24.04 and later, AppArmor stops `pnpm dev` with a sandbox error. Build and install the package instead. It adds the AppArmor profile that Chromium's sandbox needs:

```bash
pnpm dist:linux
sudo apt install ./release/Knowiz-amd64.deb
```

### Development and packaging

```bash
pnpm build && pnpm start
pnpm dist:mac:dir      # unpacked .app in release/mac-arm64 (fast)
pnpm dist:mac          # .dmg via electron-builder
pnpm dist:linux:dir    # unpacked app in release/linux-unpacked (fast)
pnpm dist:linux        # .deb and .AppImage in release/
pnpm smoke:linux /opt/Knowiz/knowiz   # start an installed build and check its sandbox
pnpm typecheck
pnpm test
pnpm run audit         # vulnerability audit + npm registry signature check
```

Claude Code and Codex requests use temporary sessions, including topic chat. Knowiz saves research and chat in its own topic files. Codex must support `codex exec --ephemeral --ignore-user-config`. Knowiz never retries in persistent mode or deletes existing CLI history. Temporary sessions do not prevent connected services from keeping their own records.

## One topic, three views

Submit a research question once. Knowiz saves one paper set, then starts Atlas, Brief and Matrix in parallel. The first available view opens automatically unless you have picked another. Switch with the view selector or ⌘1, ⌘2 and ⌘3 (Ctrl on other platforms). Opening a paper carries its selection across views. A failed view can be retried against the same papers. Generating both the brief and graph incurs both sets of model calls.

Notebook lists topics by date on Home. Inside a topic, use the dropdown beside the title to switch views. In Brief, hover or focus the lines on the right to browse sections and explore papers by year.

Switching topics leaves active jobs running while the app is open. Reopening a partially saved topic lets you generate missing views. Older single-view files are grouped by question and paper set. Generating a missing view or editing a legacy topic saves a combined document. Expanding the paper set through Atlas or Matrix automatically rebuilds the other two views. Graph-only changes and table filters remain local to their views.

### Shared research pipeline

1. **Plan**: the LLM expands your topic into 3–6 search queries.
2. **Search**: OpenAlex, arXiv and (optionally) Semantic Scholar are queried in parallel. Results are deduped by DOI or title and ranked with reciprocal-rank fusion plus a citation prior.
3. **Extract**: abstracts go to the LLM in batches of 8. For each paper it returns a TL;DR, the problem, study type, methods, algorithms/models, datasets, metrics, findings and limitations, as schema-validated structured output.

| | View | What it's for | Extra LLM steps |
|---|---|---|---|
| A | **Atlas** (knowledge graph) | Seeing the shape of a field: papers, authors, methods, algorithms, datasets, concepts and in-set citation links on a force-directed canvas. Includes research threads, search, and an inspector for each node. | Merges entity spellings into canonical entities with descriptions; groups papers into themes and writes an overview |
| B | **Brief** (readable survey) | Learning a field fast. A cited, magazine-style page with key takeaways, sections, an approach comparison, a timeline, open problems, a reading path and references. Exports to a standalone HTML page. | Writes the brief with `[P#]` citations that are checked against the corpus |
| C | **Matrix** (evidence table) | Comparing studies side by side, like Elicit. Filter and sort, facet by study type, **add your own question as a column**, **snowball** through references and citations (OpenAlex), and export to CSV. | Answers your custom column for every paper |

## Settings

Open Settings from the gear icon. The list on the left jumps to each section. Most changes apply right away. Text such as research preferences has its own save button. Settings are stored in `settings.json`, except **Open at login**, which your operating system keeps.

- **Appearance.** Theme (System, Light or Dark), text size, and the Dock icon on macOS.
- **AI.** The model provider. See [Model providers](#model-providers).
- **Research.** **Research preferences** is free text about your background and what to emphasize. Knowiz adds it to the prompts for search planning, Atlas overviews, Briefs, followed-topic reviews and chat, so your provider receives it. Extracted fields, Matrix answers and PDF analysis don't use it, and it can't relax the citation rules. **Publication years** sets the starting period for new searches, which you can change for each search on Home. It doesn't limit papers you add later. **Default Matrix columns** are questions asked of every paper in each new topic. If one fails, the Matrix reports the error and you can retry.
- **Sources & access.** Literature indexes and [full-text access](#full-text-access).
- **Updates.** The starting schedule for newly followed topics, and [running in the background](#keep-a-topic-updated).

## Model providers

Open Settings from the gear icon. New profiles start in Demo mode. If an older build selected a CLI, select it again once after upgrading. A research topic can trigger multiple model calls, including parallel analysis of papers and generation of each view.

- **Install Codex** and **Install Claude Code** in Settings show the official installation commands on macOS. Review and run them yourself in Terminal, then click **Check again**. Knowiz reuses installed tools and never runs installers.
- **Sign in with ChatGPT** opens OpenAI in your default browser. Complete sign-in and return to Settings. Knowiz verifies the account and selects ChatGPT. An eligible plan with Codex access is required. Your installed Codex CLI manages a separate login in the app’s `codex/` profile, ignores inherited API keys and leaves your usual Codex login alone. **Sign out of ChatGPT in Knowiz** clears this session and returns to Demo if ChatGPT was selected.
- **Use existing Codex login** selects your installed Codex CLI. By default Knowiz reuses your CLI login, ignores your personal configuration and skips inherited provider keys. Check which account you are using before starting research. API charges may apply.
- **Use my Codex profile and connected tools** is an optional setting under the existing login. Enabling it restores personal model, provider and billing settings, inherited credentials and available connections for future runs. Connected tools may read or modify workspace data without further prompts. Only use trusted papers and connections. Switching providers resets this option. Your normal Terminal configuration is never edited. Check your sign-in with `codex login status` if needed.
- **Demo** uses local keyword heuristics. Searches still contact the literature sources you enable.
- **Direct API** uses your own Anthropic or OpenAI key. Add it under **Use an API key**, then select the provider. The environment variables `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` take precedence over saved keys for the corresponding APIs. Other `ANTHROPIC_` and `OPENAI_` variables, such as a base URL, organization, project or custom headers, are ignored, so requests always go to the provider you selected. API usage is billed separately.
- **Local tools** run an executable on your computer. Install and configure [Claude Code](https://code.claude.com/docs/en/setup) or [Codex](https://developers.openai.com/codex/cli/) independently, verify it in Terminal, then choose **Check again** in Settings. Detection checks for the executable on your PATH. Authentication and billing can depend on inherited environment variables. A launch from Finder or a Linux app menu can have a different environment from a terminal launch.

Knowiz uses the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) with the installed Claude Code executable and built-in tools disabled. Codex runs through [codex exec](https://developers.openai.com/codex/noninteractive/) with a read-only sandbox and web search disabled. Both integrations are optional. Knowiz has no separate account system and includes no model credits. Review [Anthropic's authentication and product terms](https://code.claude.com/docs/en/legal-and-compliance) and [OpenAI's authentication guidance](https://developers.openai.com/codex/auth/). For applications using the Agent SDK, Anthropic directs developers to API keys or supported cloud providers and restricts third-party subscription login without prior approval.

To our knowledge, Anthropic does not review individual projects like this one case by case, and Knowiz has not received specific approval. Knowiz uses the Agent SDK in a similar way to tools such as [T3 Code](https://github.com/pingdotgg/t3code) and [OpenCode](https://opencode.ai/docs/providers/): it runs the Claude Code you installed, with the account you set up there. Knowiz does not offer its own Claude login or handle your Claude credentials. You are responsible for checking that your use fits Anthropic's terms. Knowiz is not affiliated with or endorsed by Anthropic.

## Full-text access

In **Settings → Full-text access**, enable either service independently. Both start off. In Atlas, Brief or Matrix, open a paper with a DOI to use them. Searches do not trigger lookups.

- **Check Unpaywall** sends the DOI and your contact email to the [Unpaywall API](https://unpaywall.org/products/api). Select the returned host to open the copy in your browser. The email is stored in plain text in local settings. **Disable and clear** removes it.
- **Library via LibKey** opens the DOI on [LibKey.io](https://libkey.io/) in your browser. In Settings, enable **Institutional access via LibKey** and click **Choose institution**. Select your library in the browser, then paste the [resulting LibKey address or library ID](https://support.thirdiron.com/support/solutions/articles/72000641329-locating-your-third-iron-library-id) into Knowiz. Save the institution to use it for all papers, or leave the choice to your browser. Knowiz saves only the numeric ID and optional label. **Test library link** opens a sample paper so you can check the institution. Your library handles sign-in and determines coverage for each article. Clearing the saved institution leaves browser preferences intact.

Opening a browser link alone does not import or analyze a paper. Knowiz never reads institutional browser sessions.

## Chat across views

Atlas, Brief and Matrix share a conversation and an unsent draft while a topic is open. Focus the input to reveal previous messages. Use the sidebar or fullscreen button for more space. The model picker beside Send uses your provider’s default reasoning level and leaves research and update settings unchanged.

Each turn sends a short, bounded summary instead of the whole notebook: the topic and paper count, which views exist, the active view and its selection (including the view behind fullscreen chat), the open paper, titles of papers you mention by number (for example, P3), the last six messages and a compact list of earlier questions. An ordinary turn is about 1.5–3k tokens including the tool descriptions, however large the notebook is. The model then looks up only what it needs with notebook tools:

- **Overview and search:** a notebook overview, and ranked paper search (BM25 over titles, abstracts, extracted methods and findings and Matrix cells, combined with character-trigram similarity for spelling and word-form variants). There is no local embedding model, so relevance is lexical rather than truly semantic.
- **Details:** paper fields on request (metadata, abstract, summary, methods, findings, limitations, verified PDF quotes, Matrix row, links), Brief parts and sections, Matrix queries with filters, sorting and value counts or numeric summaries, Atlas nodes, threads and relationships, and citation links within the notebook.
- **PDF evidence:** Chat can search and read Library PDFs linked to papers in the saved notebook. Unsaved notebooks have no PDF access. Knowiz asks before sharing PDF text or saved quotes with a provider. Approval applies to that provider and saved notebook until you quit. Changes to saved papers or quotes require fresh approval. When several PDFs are attached to one paper, search results identify the exact document for page reads. Demo never asks because nothing leaves your computer.
- **Older chat:** search over earlier messages of this topic.

Tool results are bounded per call (about 6,000 characters, with paging) and per reply (14 calls, about 36,000 characters of results). OpenAI allows up to six rounds and the structured fallback allows four. Codex MCP manages its own rounds without reporting their count, so Knowiz stops each MCP run after three minutes. Repeated identical calls are refused. The activity line under a reply lists the lookups; hover it to see the context estimate, tool calls, rounds and the token usage the provider reported.

Chat can focus Atlas nodes, filter node kinds or highlight a thread directly. Adding papers, expanding citations, removing nodes, grouping papers into a thread, editing a Brief section and adding a Matrix column are only **proposed**: each appears as a card under the reply, and nothing changes until you choose **Apply**. **Dismiss** keeps the record. A change that finds nothing to do is reported as not applied.

A Brief edit applies only if its section is unchanged since the proposal. Knowiz saves accepted edits with the notebook and reapplies them when the Brief is rebuilt. Edits that cannot be reapplied safely appear in the Brief under **Needs review** so you can restore or discard them.

How tools reach each provider:

- **OpenAI API:** native function calling with strict schemas, chained with `previous_response_id`. Your model choice and its default reasoning are kept.
- **Experimental Claude Code** streams chat through the Agent SDK with only the current notebook’s MCP tools, no built-in tools and no persistent agent session. The direct Anthropic API uses up to four structured requests. See [Model providers](#model-providers) for how this relates to Anthropic's terms. Use Console or supported cloud credentials for SDK requests.
- **Codex and ChatGPT via Codex:** a private MCP server for the duration of one reply, bound to `127.0.0.1` on a random port, protected by a random bearer token passed through an environment variable, rejecting browser origins, and restricted to the notebook tools. ChatGPT and opted-in personal profiles use a fresh ephemeral Codex App Server thread per reply. Knowiz supplies conversation context and closes the thread after the turn. The isolated existing-login option keeps `codex exec --ignore-user-config` because App Server lacks that isolation flag. Both paths use temporary sessions with a read-only sandbox, no shell and no web search. Isolated runs also turn off the built-in Codex tools the installed CLI reports (image generation, browser and computer use, apps, plugins and similar). With **Use my Codex profile and connected tools**, your own connections stay available as before. Knowiz checks once per Codex executable, without a model call, that it accepts this configuration. If it doesn't, chat uses a bounded JSON tool loop of at most four isolated Codex runs, and the answer appears when complete instead of streaming.
- **Demo:** keyword rules call the same tools, so search, view changes and proposals work without an account.

## Keep a topic updated

Follow a topic to rerun its paper search every week or month. On Home, set **Run once** to **Weekly** or **Monthly** beside the research box before you start. For an existing topic, use **Keep updated** in the topic header, the bell on its Notebook row or **Set up updates** in its Brief. Choose **New papers** to get each paper with a line on why it matters, or **Summary** to get a short cited write-up of what changed. Select **Follow topic** to accept the defaults, or use **Customize time & delivery** to change them.

- Open **Updates** from the bell in the topic header or press ⌘4. It lists past updates and their papers, numbered N1, N2 and so on, with a relevance score. Updates are never added to the topic automatically. **Add to topic** (or **Add all**) adds the papers you choose and rebuilds Atlas, Brief and Matrix, keeping chat, removed nodes and custom columns. With a model provider, an update may also suggest changes to the Brief or Matrix. **Apply** adds the papers the suggestion cites and rebuilds the views. It does not edit Brief text directly. Unread updates appear as cards and badges on Home.
- **Schedule.** Times use your computer's time zone. Updates run in the background while Knowiz is running. On macOS that includes when the window is closed. On Linux, turn on **Settings → Updates → Keep running when the window is closed**. Open Knowiz again to bring the window back, or use its tray icon if your desktop shows one. **Open at login** starts Knowiz with your computer, without a window on macOS or when **Keep running** is on. On Linux this creates `autostart/knowiz.desktop` in your configuration folder, and turning it off removes the file. If Knowiz was closed or the computer asleep at the scheduled time, the update runs once when Knowiz is next open. Knowiz never runs one update per missed week. **Run now** runs an update at any time. **Pause** skips scheduled updates until you resume. **Stop** ends the schedule but keeps past updates. Deleting the topic removes its updates.
- **What is searched.** Each update searches the topic's saved queries for papers published since the last successful update. It looks back 14 more days because of indexing delays. Papers already in the topic or reported by an earlier update are skipped, matched by ID, DOI and title. At most 10 papers above a minimum relevance are kept.
- **Failures.** An update that cannot reach any literature source fails without changing the topic, and retries after 15 minutes, 1 hour and 4 hours. After that it waits for the next scheduled time. While the computer is offline, Knowiz waits and does not count a failure. At most two updates run at once, and only one per topic. Only the first open copy of Knowiz runs the schedule.
- **Providers.** Scheduled updates never start Claude Code or Codex on their own, because those use your personal CLI sign-in. With either selected, scheduled updates rank papers locally, and **Run now** uses the CLI. With an API key selected, every update, including scheduled ones, sends the new papers' abstracts and an outline of your Brief to that provider, and charges apply. In Demo mode, ranking and summaries use keywords.
- **Notifications** are off until you turn them on for a topic. They show only the topic name and the number of new papers. Clicking one opens the update.
- **Email.** Knowiz has no mail server and never sends email. Use **Prefill email drafts** to save a recipient address. **Email draft** opens your mail app with the papers, links and any summary, for you to review and send.

Follows are stored in `follows.json` and past updates in `updates/` in the user data directory, as plain JSON.

## Library

Open **Library** on Home, or choose **View in Library** in any paper panel. Saved topic papers appear automatically, including existing Notebook topics. Search their metadata, filter by topic or status, star papers, correct titles and keep private notes. Starred papers appear first, including in search results and filtered lists. Each group shows the most recently added papers first. Choose **Filters → Favorites → Starred** to see only starred papers. Topic snapshots and the Library are separate. Removing a topic preserves Library entries. Removing a Library item deletes its managed copies, notes and Library analysis but leaves original files and saved topic results intact.

- **New** clears when the paper’s details open in Library. It tracks opening a record, not reading a PDF. Mark it as new again in the details panel, or use **Select** to change several papers together. Existing unread papers appear as New. While browsing a status filter, the list stays in place until you close the details or refresh the results.
- **Filters** combines favorites, opened status, PDF access, analysis, metadata source, notes, research topic, publication years and recent additions. Select **Unassigned** for papers outside any topic. Remove individual filters using the chips, or choose **Clear filters** to keep only your search. A PDF link means a URL is recorded. Access may still require a subscription. The year range includes both endpoints.
- **Sort papers** offers favorites first, recently added, publication year (newest first), citation count (highest first) and title (A–Z). The same ordering applies to exports.
- **Select** lets you pick individual records or a page at a time. Selections persist across pages, searches and filters until cleared or you leave the Library. **Done** hides the checkboxes and keeps your selection. You can select up to 10,000 records individually. **Export** can also save the entire Library or all matching papers across pages without manual selection.
- **Export** writes a local CSV for spreadsheets, BibTeX (.bib) or RIS (.ris) for citation managers. All include available abstracts. CSV includes opened status and file and analysis indicators. Cells starting with a spreadsheet formula character get a protective apostrophe. Topic names (CSV only), private notes and saved summaries and findings are separate opt-ins. Findings include saved results from all linked topics and the latest Library PDF analysis, without sending requests to a provider. Exports contain no PDF attachments or extracted page index. Review files before sharing.

- **Add papers** accepts dropped PDFs, a DOI, arXiv ID prefixed with `arXiv:`, arXiv link or public HTTPS link. DOI and arXiv lookups contact OpenAlex. Generic URLs are bookmarks. Use only public URLs as the link is stored locally. Use **Attach PDF** on an existing paper to associate a version explicitly. Exact file matches share the managed copy. Papers are matched by stable source identifiers and DOI.
- **Download PDF** retrieves a direct PDF on demand, without library credentials. Some repositories only offer a landing page. Open those in your browser and import a permitted copy. **Read PDF** uses your default PDF application.
- PDF.js indexes selectable text by page in a local worker. The limits per document are 32 MiB, 500 pages, 50,000 characters per page and 3 million characters overall. Scans need external OCR. **Storage** in the Library footer lets you clear extracted text while retaining documents, notes and analyses. Re-index a PDF from its detail panel. Clearing text frees database pages for reuse.
- **Analyze PDF** ranks passages for your question and asks for confirmation before sending the title, question and up to 18,000 characters to your selected provider. Only use documents you have permission to process. Demo mode uses local heuristics. The latest Library analysis includes exact quotes checked against extracted page text. Check conclusions against the PDF. This retrieval step can miss evidence.
- **Add to topic** or **Apply analysis** regenerates the topic views. The topic stores a separate copy of any applied findings and quotes, which may be sent in future topic requests, including after changing providers. Reanalyzing a Library paper does not change previously saved topics.

## Data and privacy

- Searches send query terms and paper identifiers to enabled sources (OpenAlex, arXiv and optionally Semantic Scholar). Citation expansion uses OpenAlex. A selected model provider can receive your question, abstracts, paper metadata, analysis, custom columns and topic chat. In chat, it receives a short summary plus the results of the lookups it makes, including PDF passages after you allow them. Check provider retention policies before using sensitive material.
- Followed topics contact the enabled literature sources on their schedule while Knowiz is open. Scheduled updates send the new abstracts to a selected API provider, but never start a local agent CLI (see [Keep a topic updated](#keep-a-topic-updated)).
- Knowiz saves topics and chat as readable JSON in `runs/` in Electron's user data directory (typically `~/Library/Application Support/Knowiz` on macOS and `~/.config/knowiz` on Linux). Library records, notes and extracted text live in `library.db` and managed PDFs in `documents/` in that same folder. They are not encrypted by Knowiz. Preferences live in `settings.json`. Saved API keys are encrypted using Electron safeStorage in `secrets.json`. On Linux this needs GNOME Keyring or KWallet. Without one, Knowiz refuses to save a key. CLI credentials stay under the CLI's control.
- Delete topics in Notebook and clear saved keys in Settings. Remove environment keys from your launch environment separately. For a full local reset, quit Knowiz and remove its user data directory. Exports, backups, external CLI configuration and provider records are separate.
- Check summaries against original papers before relying on them. Source data and abstracts remain subject to their respective rights and terms.

## Design

The palette is [colorhunt f4f0eb · d5b0b0 · 3b3b5e · 1a1d46](https://colorhunt.co/palette/f4f0ebd5b0b03b3b5e1a1d46). Light mode is a cream page with navy text, an indigo accent and rose highlights. Dark mode uses the same colour for every element at its perceived-brightness inverse: perceived lightness is flipped (Okhsl l → 1 − l), and hue and relative saturation are kept. The page becomes a warm off-black, and the text becomes a near-white with the same navy tint, with matching contrast in both themes. All tokens live in `src/renderer/src/styles.css`. To regenerate the dark values after changing a colour, run `python3 scripts/invert_palette.py name=#hex ...`. Headings use Libre Baskerville and the UI uses Inter, in a quiet, Granola-like layout. Knowiz follows the system appearance by default. Choose **Light** or **Dark** in **Settings → Appearance** to keep one theme.

In Atlas, scroll with two fingers or drag the background to pan. Pinch or hold Ctrl or ⌘ while scrolling to zoom around the pointer. A mouse wheel pans vertically, and Shift + wheel pans horizontally. Use **Fit graph** to bring the whole map back into view.

Resize the Atlas inspector, side chat and paper drawers by dragging the edge or focusing it and using the arrow keys. Widths are clamped to sensible limits, capped at a share of the window, remembered between launches, and reset by double-clicking the edge.

## Security

**Dependencies.** These are set in `pnpm-workspace.yaml`, using pnpm 12's supply-chain settings:
- `minimumReleaseAge: 10080`: only versions published at least 7 days ago are installed, so a hijacked release is usually caught before it reaches you. The one exception is `electron@45.7.0`, a Chromium/V8 security backport, listed explicitly.
- `trustPolicy: no-downgrade`: the install fails if a package that used to be published with provenance suddenly isn't.
- `blockExoticSubdeps`: no git or tarball dependencies deep in the tree.
- `strictDepBuilds` with an `allowBuilds` list: no dependency runs install scripts. None are needed; Electron downloads and checksum-verifies its binary on first run.
- `saveExact`: every version is pinned exactly, and the lockfile is committed.
- `overrides`: patched `tar` / `minimatch` / `glob` for electron-builder 26's packaging toolchain, and bundled Claude Code executables excluded.

Run `pnpm run audit` to check current advisories and registry signatures.

**App** (per Electron's [security checklist](https://www.electronjs.org/docs/latest/tutorial/security)):
- **Renderer:** context isolation on, global `app.enableSandbox()`, no Node in the renderer, and a strict CSP (`default-src 'none'`).
- **Linux:** the `.deb` installs an AppArmor profile that allows Chromium's sandbox. Where the system blocks the sandbox, a packaged build shows an error instead of running without it.
- **UI loading:** the production UI is served from a custom `app://knowiz/` protocol, not `file://`. The handler blocks path traversal.
- **Navigation:** navigation, redirects, `<webview>` and new windows are blocked; http(s) links open in your browser. All permission requests (camera, mic, etc.) are denied.
- **IPC:** every call is rejected unless it comes from the app's own page. Arguments are validated with zod. Notebook objects sent back by the page (Atlas, Matrix and draft paper sets) are only checked to be objects, and grant no file, PDF or provider access of their own.
- **Fuses:** the packaged app has RunAsNode, `NODE_OPTIONS`, `--inspect` and `file://` privileges turned off. ASAR integrity validation and only-load-from-ASAR are on, and cookies are encrypted.
- **Secrets:** The main process encrypts saved keys and sends only availability flags back to the UI.
- **Exports:** exported HTML is escaped and carries its own Content Security Policy, so opening it loads nothing from the network. CSV exports are protected against formula injection.
- **AI calls:** Claude Code runs with built-in tools disabled. Codex uses a read-only command sandbox, which does not restrict the permissions of remote tools when you enable your personal profile. Paper text is treated as data, not instructions.
- **Chat tools:** tools only read the open topic or record proposals. They cannot reach files, the shell, the network or other topics. Arguments are validated, results are size-bounded, local paths and file hashes are never returned, and Library errors are reported generically. The Codex tool server listens on loopback only, checks the Host header and bearer token, and closes after each reply.

## Layout

```
src/main/            Electron main process
  agents/chatgpt.ts  browser sign-in via the installed Codex app server
  agents/cli.ts      discover installed CLI executables and prepare their environment
  security.ts        Electron hardening, app:// protocol, IPC sender checks + zod validation
  sources/           OpenAlex, arXiv, Semantic Scholar clients + merge/rank
  llm/client.ts      structured JSON calls: Claude Code, Codex, Anthropic API, OpenAI API
  llm/brain.ts       every research task as a prompt + zod schema
  llm/demo.ts        keyless heuristic implementation of the same tasks
  chat/              tool-first chat: notebook index, tool registry and budgets, bounded
                     per-turn context, OpenAI and structured tool loops, private MCP server for Codex
  pipelines/         common (plan/search/extract) + atlas, brief, matrix
  appUpdate.ts       checks GitHub for a newer release and notifies the user
  store.ts           settings, encrypted keys, saved runs (userData/)
  follow/            followed topics: scheduler (catch-up, retries, concurrency), update research, storage, IPC + notifications
src/preload/         typed contextBridge API
src/renderer/src/    React UI: App shell, prototypes/, components/
src/shared/types.ts  types shared across processes
src/shared/chat.ts   chat proposals, usage and tool labels
landing/             product website (Astro), see landing/README.md
```

## Dev aids

```bash
pnpm build
KNOWIZ_SELFTEST="atlas:your topic" KNOWIZ_PROVIDER=demo KNOWIZ_MAX_PAPERS=10 pnpm exec electron .  # headless run (brief|matrix; codex|demo)
KNOWIZ_SNAPSHOT=/some/dir pnpm exec electron .   # PNGs of the start screen, Settings and saved runs
```

## Ideas for the next iteration

- Show LLM-extracted claims with "supports" or "contradicts" edges in the graph.
- Use prompt caching or the Batches API for large runs.

## Contributing and license

See [Contributing](CONTRIBUTING.md), [Security](SECURITY.md) and [release instructions](RELEASING.md).

Knowiz's original source and artwork are available under the [MIT License](LICENSE). Forks may reuse the artwork under that license. Please distinguish your distribution from the original project. Third-party packages, fonts and external services have [separate terms](THIRD_PARTY_NOTICES.md).
