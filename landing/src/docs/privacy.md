---
title: Privacy
description: See what Knowiz stores locally on your computer and what data is sent to literature sources, AI providers, and access services.
summary: Knowiz stores your research topics, Library, PDFs, and preferences on your computer and contacts external services only for the features you use.
---

## What is stored locally

Knowiz keeps its files in Electron's user data directory:

- **macOS:** `~/Library/Application Support/Knowiz`
- **Linux:** `~/.config/knowiz` (or `$XDG_CONFIG_HOME/knowiz` if `XDG_CONFIG_HOME` is set)

Most files in this directory are stored in plain, readable formats without app-level encryption:

- `runs/`: saved topics, generated views, and topic chat history as JSON files.
- `library.db`: Library paper records, private notes, and extracted PDF text.
- `documents/`: managed copies of PDFs you imported or downloaded in Library.
- `settings.json`: your preferences, **Research preferences**, and your Unpaywall contact email (in plain text) if enabled.
- `follows.json` and `updates/`: followed-topic schedules and past update editions as JSON files.
- `codex/`: a separate Codex profile if you use **Sign in with ChatGPT** inside Knowiz.

Saved API keys are stored separately:

- `secrets.json`: Anthropic and OpenAI API keys, encrypted using your operating system's secure storage (macOS Keychain, or GNOME Keyring / KWallet on Linux). If OS encryption is unavailable on Linux, Knowiz refuses to save a key.

Two items live outside the user data directory:

- **Open at login** is managed by macOS Login Items or `~/.config/autostart/knowiz.desktop` on Linux.
- External CLI logins (Claude Code and your personal Codex CLI) remain in those tools' own directories.

## What goes to external services

### Literature sources

When you run a search or an update, Knowiz sends query terms and paper identifiers to the sources enabled in [Settings](/docs/settings/#literature-sources) (OpenAlex, arXiv, and optionally Semantic Scholar). Citation snowballing, expanding citations in Chat, and DOI or arXiv lookups in Library contact OpenAlex.

### AI providers

In **Demo mode**, nothing is sent to an AI provider.

When you select an AI provider (ChatGPT, Codex, Claude Code, Anthropic API, or OpenAI API), it can receive your research question, paper abstracts, metadata, extracted insights, custom Matrix questions, **Research preferences** (for planning, Atlas overviews, Briefs, updates, and Chat), and topic Chat messages.

- In [Chat](/docs/chat/), Knowiz sends a bounded summary plus the results of notebook tool lookups rather than your whole notebook.
- PDF passages are sent only after you confirm: up to 18,000 characters for Library PDF analysis, or selected passages and pages in Chat. Once you apply a Library PDF analysis to a topic, those findings and quotes are copied into the topic and may be sent in future requests for that topic.
- Claude Code and Codex run in temporary sessions with built-in tools disabled (or a read-only sandbox for Codex). Enabling **Use my Codex profile and connected tools** restores your personal Codex settings and connections, which may read or modify data without further prompts.

Check your provider's retention and privacy policies before working with sensitive material.

### Followed-topic updates

Followed topics contact your enabled literature sources on schedule while Knowiz is running. Scheduled updates never start Claude Code, Codex, or ChatGPT unattended. With an Anthropic or OpenAI API key selected, scheduled updates send new abstracts and a Brief outline to that provider.

### Full-text access and PDF downloads

- **Unpaywall** and **LibKey** start off and never run during searches. Clicking **Check Unpaywall** sends the paper's DOI and your saved contact email to Unpaywall. Clicking **Library via LibKey** opens the DOI (and your optional numeric library ID) on LibKey in your browser. Knowiz never sends your Unpaywall email to LibKey and never reads browser sessions.
- Clicking **Download PDF** in Library requests the PDF directly from its public HTTPS host without institutional credentials.

### New versions of Knowiz

Installed builds ask GitHub for the latest version number when Knowiz opens and about once a day. The request contains no account, identifier or research data, but GitHub sees your IP address, as with any website. Turn it off with **Check automatically** in [Settings](/docs/settings/#new-versions-of-knowiz).

### Optional MCP connector

The local [MCP connector](/docs/mcp/) talks to Claude Code directly on your computer, without opening a network port. Tool results returned to Claude Code may be sent to Claude Code's model provider under your Claude account.

## Deleting your data

- Delete individual topics from Home (this also removes their updates, while keeping Library records).
- Remove papers from Library, or clear extracted PDF text under **Storage** in the Library footer.
- Remove saved API keys with **Disconnect** in [Settings](/docs/settings/#ai), and clear `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` from your shell environment separately.
- For a complete local reset, quit Knowiz and delete its user data directory.

Exported HTML, CSV, BibTeX, and RIS files, external CLI configurations, and records kept by AI providers are stored separately and are not deleted by Knowiz.
