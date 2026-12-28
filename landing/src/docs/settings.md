---
title: Settings
description: Configure Appearance, AI providers, Research preferences, Literature sources, Full-text access, and Updates in Knowiz.
summary: Open Settings from the gear icon in the top bar to configure appearance, model providers, research defaults, literature sources, and update schedules.
---

Use the navigation list on the left to jump to any section. Most settings apply immediately. Text fields such as **Research preferences** have their own save button. All preferences are stored locally, except **Open at login**, which your operating system manages.

## Appearance

- **Theme:** choose **System** (follows your computer's light or dark appearance), **Light**, or **Dark**.
- **Text size:** choose **Small**, **Default**, or **Large** to scale text and controls together.
- **Dock icon** (macOS only): choose **Navy on cream**, **Lavender on black**, **Black on white**, or **White on black**. This changes the Dock icon while Knowiz is running; Finder keeps the default icon.

## AI

Click **Check again** to check whether Codex or Claude Code is available on your `PATH`.

- **ChatGPT:** appears once Codex is installed. Click **Sign in with ChatGPT** to authenticate in your browser with an eligible plan that includes Codex access. Knowiz keeps this sign-in in its own profile and leaves your Terminal Codex login untouched. Click **Sign out of ChatGPT in Knowiz** to clear it and switch back to Demo mode.
- **Use existing Codex login** (labeled **ChatGPT and Codex** before Codex is installed): uses your installed Codex CLI. By default, Knowiz ignores your personal Codex configuration and connected tools. When selected, you can check **Use my Codex profile and connected tools** (after confirming a warning) to restore your personal configuration and connections; switching providers turns this option off.
- **Claude Code:** uses your installed Claude Code CLI, with a model selector (**Your Claude Code default**, **Opus (best quality)**, **Sonnet (faster)**, **Haiku**).
- **Install / Sign in guides:** expand **Install Codex** / **Sign in to Codex** or **Install Claude Code** / **Sign in to Claude Code** for setup steps. On macOS, Knowiz shows copyable installation commands; on Linux, it links to the official installation guides. Knowiz never runs installers itself.
- **Demo mode:** uses local keyword heuristics only, with no account required.
- **Use an API key:** expand this section to connect an **Anthropic API key** (choose **Claude Opus 5.5**, **Claude Sonnet 5.5**, or **Claude Haiku 5.5**) or an **OpenAI API key** (enter a model ID, default `gpt-5`). Click **Connect** to validate and save the key, or **Disconnect** to remove it. Saved keys are encrypted using your OS keychain (macOS Keychain, or GNOME Keyring / KWallet on Linux). If OS encryption is unavailable on Linux, Knowiz refuses to save the key. Environment variables `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` take precedence over saved keys; other `ANTHROPIC_` and `OPENAI_` variables are ignored.

## Research

- **Research preferences:** up to 1,000 characters describing your background and what to emphasize. Click **Save preferences** or **Discard changes**. Knowiz adds this text to prompts for search planning, Atlas overviews, Briefs, followed-topic updates, and Chat. It does not change abstract extraction, Matrix answers, PDF analysis, or citation rules. Your AI provider receives this text; Demo mode ignores it.
- **Papers per search:** slider from 10 to 100 in steps of 5 (default 40). Extracting abstracts takes roughly one model call per 8 papers, plus synthesis calls for each view.
- **Publication years:** starting time range for new searches (**Any year**, **Last year**, **Last 3 years**, **Last 5 years**, or **Last 10 years**). You can override it per search on Home, and it does not limit papers added later.
- **Default Matrix columns:** up to 6 questions automatically added to each new topic's [Matrix](/docs/matrix/). Click **Add a column**, choose a suggestion or enter a **Column name** and **Question for every paper**, then click **Add column**. Existing topics are not changed.

## Sources & access

### Literature sources

Enable or disable each scholarly index independently:

- **OpenAlex** (on by default): 250M+ works, authors, and citation links. Required for snowballing in Matrix and expanding citations in Chat.
- **arXiv** (on by default): preprints in computer science, physics, mathematics, and quantitative biology.
- **Semantic Scholar** (off by default): broad coverage, heavily rate-limited without a key.

### Full-text access

Both services start off and run only when you click them on a paper with a valid DOI.

- **Unpaywall:** enter any contact email and click **Enable** (or **Save email**). Knowiz stores the email in plain text locally and sends it with the DOI to Unpaywall when you click **Check Unpaywall**. Click **Disable and clear** to remove it.
- **Institutional access via LibKey:** check to enable. Click **Choose institution** (or **Change institution**) to pick your library in the browser, paste the resulting `libkey.io/libraries/…` link or numeric library ID along with an optional **Institution name (optional)**, and click **Save institution**. Click **Test library link** to open a sample paper, or **Clear saved institution** to rely on your browser's library selection.

## Updates

### Defaults for followed topics

Set the starting schedule used when you follow a new topic: **Repeat** (**Weekly** or **Monthly**), **Day and time**, **Show** (**New papers** or **Summary**), and **Mac notification** (macOS) / **Desktop notification** (Linux). Topics you already follow keep their existing schedule.

### Running in the background

- **Keep running when the window is closed** (Linux only): lets scheduled updates continue after you close the window. On macOS, Knowiz always stays running in the Dock when you close its window.
- **Open at login:** available in installed builds. Starts Knowiz with your computer so scheduled updates can run. See [Updates](/docs/updates/#run-in-the-background-and-open-at-login) for details.

### New versions of Knowiz

- **Check now:** asks GitHub for the latest version of Knowiz. If there is a newer one, click **Download** to open its release page.
- **Check automatically** (on by default in installed builds): checks when Knowiz opens and about once a day, and shows a notice on Home when a new version is out. Click **Skip this version** to hide the notice until the next one. Knowiz never downloads or installs a new version itself. See [Privacy](/docs/privacy/#new-versions-of-knowiz) for what is sent.
