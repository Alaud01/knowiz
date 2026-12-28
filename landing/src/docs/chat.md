---
title: Chat
description: Ask follow-up questions across Atlas, Brief, and Matrix, inspect citations and linked PDFs, and approve proposed changes.
summary: Chat shares one conversation across Atlas, Brief, and Matrix so you can question your papers, search linked PDFs, and review proposed edits.
---

## Open and arrange Chat

Atlas, Brief, and Matrix share one conversation and one unsent draft while a topic is open. Click the **Ask about this topic…** box at the bottom to reveal previous messages.

Use the buttons in the chat header to change how Chat is displayed:

- **Open as sidebar** / **Dock chat:** pin Chat to the right side of the window or return it to the bottom bar. Drag the sidebar edge to resize it, or double-click the edge to reset its width.
- **Fullscreen chat:** expand Chat to fill the window (also available under **Chat** in the view dropdown). In fullscreen mode, hover over the small horizontal lines on the right edge to preview and jump to earlier questions.
- **Minimize chat:** collapse the thread back to the input box. Pressing `Escape` exits fullscreen or minimizes the docked panel.
- **Clear chat:** remove the saved messages for this topic.

## Choose a model for Chat

When you are using an AI provider, a model picker appears beside the **Send** button. You can select another available model for your current provider or enter a **Custom model ID** and click **Use**.

Chat uses your provider's default reasoning level. Changing the chat model applies only to Chat and does not change your research or update settings. Click **Reset** in the picker to return to your default model. In Demo mode, the model picker is hidden.

## Ask questions and inspect citations

Each message sends a short summary of the topic rather than the entire notebook: the topic and paper count, which views exist, the active view and current selection, the open paper, titles of papers you reference by key (such as `P3`), the last six messages, and a compact list of earlier questions.

The model looks up details as needed using notebook tools: searching papers, reading paper fields, reading Brief sections, querying and aggregating Matrix rows, listing Atlas nodes and relationships, checking in-notebook citations, and searching earlier chat messages.

Replies cite papers as clickable `[P#]` chips. Clicking a chip opens that paper's details drawer (and exits fullscreen chat if needed). Under each reply, an activity line lists the lookups performed. Hover over it to see the estimated context tokens, tool calls, rounds, and any token usage reported by your provider.

## Read linked PDFs in Chat

For saved topics, Chat can search and read pages from indexed PDFs in your [Library](/docs/library/) that are linked to papers in the current topic. Unsaved topics have no PDF access.

Before sending PDF text or saved quotes to an AI provider, Knowiz asks for confirmation (**Let the chat read your linked PDFs?**). Choose **Share** to allow it or **Don’t share** to decline. Approval applies to that provider and saved topic until you quit Knowiz. If the topic's saved papers or quotes change, Knowiz asks again. Demo mode does not ask because nothing leaves your computer.

## Proposed changes and approval

Chat can adjust what Atlas displays right away: focusing a node, filtering visible node kinds, or highlighting a research thread. These view changes do not alter your saved data.

Any change to your topic's data is proposed as a card under the reply. Nothing changes until you click **Apply** (or click **Dismiss** to reject it while keeping a record). Chat can propose:

- Searching for and adding new papers on a query
- Expanding a paper's references or citing papers (for OpenAlex-indexed papers)
- Removing nodes from Atlas
- Grouping papers into a new research thread
- Rewriting or adding to a [Brief](/docs/brief/#edit-sections-through-chat) section
- Adding a new [Matrix](/docs/matrix/#add-custom-question-columns) column

If a proposal finds nothing to change, it is marked **Not applied** with the reason. Accepted Brief edits apply only if the target section has not changed since the proposal was made, and are saved so Knowiz can reapply them if the Brief is rebuilt later.
