---
title: Getting started
description: Install Knowiz on macOS or Linux, run your first research search in Demo mode, and choose an AI provider.
summary: Knowiz searches scholarly literature and turns one research question into a map, a cited survey, and a comparison table.
---

## What Knowiz does

Enter a research question once. Knowiz searches scholarly indexes, reads paper abstracts, and builds three views from the same set of papers:

- [Atlas](/docs/atlas/): an interactive map of papers, authors, methods, algorithms, datasets, concepts, and citation links.
- [Brief](/docs/brief/): a cited literature survey with key takeaways, an approach comparison, a timeline, open problems, and a reading path.
- [Matrix](/docs/matrix/): a comparison table where you can filter papers, ask custom question columns, and snowball citations.

You also get a shared [Chat](/docs/chat/) across all three views, a local [Library](/docs/library/) for PDFs and notes, and scheduled [Updates](/docs/updates/) for topics you want to follow. To see what finished topics look like, browse the [Examples](/examples/) page.

## Install Knowiz

Get Knowiz from the [Download](/download/) page. It runs on macOS 13 or later, and on 64-bit Intel or AMD Linux.

- **macOS:** open the `.dmg` for your chip and drag Knowiz to Applications. The first time, macOS blocks it because it isn't notarized by Apple yet. Click **Open Anyway** in **System Settings › Privacy & Security**.
- **Ubuntu or Debian:** install the `.deb` with `sudo apt install ./Knowiz-amd64.deb`. It sets up the AppArmor profile that Chromium's sandbox needs.
- **Other Linux distributions:** make the `.AppImage` executable with `chmod +x`, then run it.

The Download page also explains how to build Knowiz yourself. View the source on [GitHub](https://github.com/Alaud01/knowiz).

## Start in Demo mode

Knowiz starts in **Demo mode** with no account or API key required. Demo mode runs real literature searches against your enabled sources (OpenAlex and arXiv by default) and organizes the results using local keyword heuristics. Nothing is sent to an AI provider.

Demo mode lets you test all three views, try Chat, and import PDFs before connecting a model provider.

## Run your first search

1. Open Knowiz to the Home screen.
2. Type a topic or research question into the search box, or pick one of the suggestions under **Try a topic**.
3. Optional: choose a time range in the **Publication years** menu (defaults to **Any year**), or change **Run once** to **Weekly** or **Monthly** to [follow the topic](/docs/updates/).
4. Press Enter or click the send button.

Knowiz expands your question into search queries, retrieves and ranks papers, extracts structured fields from their abstracts, and starts generating Atlas, Brief, and Matrix in parallel. The first view that finishes opens automatically unless you pick another.

Switch views from the dropdown beside the topic title, or use keyboard shortcuts:

- **Atlas:** `⌘1` on macOS, `Ctrl+1` on Linux
- **Brief:** `⌘2` on macOS, `Ctrl+2` on Linux
- **Matrix:** `⌘3` on macOS, `Ctrl+3` on Linux
- **Updates:** `⌘4` on macOS, `Ctrl+4` on Linux

Opening a paper keeps it selected when you switch between Atlas, Brief, and Matrix. You can also return to Home while a search is running; active jobs continue while the Knowiz window stays open.

## Choose an AI provider

For model-generated summaries, Briefs, Matrix answers, and Chat replies, open **Settings** from the gear icon in the top bar (or click **Choose an AI provider** on Home). Under **AI**, you can choose:

- **ChatGPT:** sign in through your browser using an installed Codex CLI and an eligible plan.
- **Use existing Codex login:** reuse your local Codex CLI sign-in.
- **Claude Code:** reuse an installed Claude Code CLI.
- **Anthropic API key** or **OpenAI API key:** expand **Use an API key** to add your own key.

Each research topic triggers several model calls (extracting abstracts in batches of 8, plus synthesis for each view). If you are watching API usage, lower **Papers per search** in [Settings](/docs/settings/#research) before running a large topic. See [Settings](/docs/settings/#ai) for provider setup details and [Privacy](/docs/privacy/) for what data leaves your computer.
