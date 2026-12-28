---
title: Updates
description: Follow saved topics on a weekly or monthly schedule, review new papers and summaries, and run updates in the background.
summary: Follow a topic to rerun its paper search every week or month, review new papers or cited summaries, and choose what to add to your views.
---

## Follow a topic

You can follow a topic before you run it or after it is saved:

- **Before searching on Home:** change **Run once** to **Weekly** or **Monthly** beside the search box, adjust the schedule sentence that appears, and start your search.
- **From an open topic:** click **Keep updated** in the top bar.
- **From Home:** hover over a saved topic row and click the bell icon.
- **From a Brief:** click **Set up updates** on the card below **Key takeaways**.

Choose **New papers** to receive each matching paper with a short explanation of why it matters, or **Summary** to receive a cited write-up of what changed. Click **Follow topic** to use your defaults, or click **Customize time & delivery** to change the day, time, **Mac notification** (macOS) / **Desktop notification** (Linux), and **Prefill email drafts**.

## Review and apply updates

When an update finds new papers, unread cards and badges appear on Home. Inside a topic, open past updates by clicking the schedule button in the header and choosing **See N past updates**, or press `⌘4` (macOS) / `Ctrl+4` (Linux) when past updates exist.

Each update lists matching papers as `N1`, `N2`, and so on, with a tag and a relevance percentage. Updates never alter your topic automatically:

- Click **Add to topic** on a single paper, or **Add all N to topic** to add every unadded paper in the update. Knowiz adds the papers and rebuilds Atlas, Brief, and Matrix while preserving your chat, removed Atlas nodes, and custom Matrix columns.
- When an update includes a **Suggested Brief change** or **Suggested Matrix change**, click **Apply to Brief** or **Apply to Matrix** to add the cited papers and rebuild the views, or click **Dismiss**. Applying a suggestion rebuilds the views rather than editing Brief prose directly.
- Click **Email draft** to open a prefilled draft in your mail app with the papers, links, and any summary. Knowiz has no mail server and never sends email on its own.

## Schedules, catch-ups, and retries

Schedules use your computer's local time zone. Each update reruns the topic's saved queries for papers published since the last successful update, looking back 14 extra days to allow for indexing delays. Papers already in the topic or reported by earlier updates are skipped. Up to 10 papers above a minimum relevance threshold are kept.

- **Catch-ups:** if Knowiz was closed or your computer was asleep at the scheduled time, Knowiz runs one catch-up update the next time it is open. It never runs one update per missed week or month.
- **Retries:** if an update cannot reach any literature source, it fails without changing the topic and retries after 15 minutes, 1 hour, and 4 hours, then waits for the next regular slot. While offline, Knowiz waits without counting a failure.
- **Limits:** at most two updates run at once, and only one per topic. Only the first open copy of Knowiz runs the schedule.

Open the schedule popover from the topic header to click **Run now**, **Pause** (or **Resume**), **Edit**, or **Stop**. **Stop** ends the schedule while keeping past updates readable. Deleting a topic removes its updates.

## AI providers for updates

Scheduled updates never start Claude Code, Codex, or ChatGPT unattended. When one of those tools is selected, scheduled runs rank papers locally instead; click **Run now** to analyze an update with that tool.

When an Anthropic or OpenAI API key is selected, every update (including scheduled runs) sends the new papers' abstracts and a Brief outline to that provider, and API charges apply. In Demo mode, ranking and summaries use local keywords.

## Run in the background and open at login

Updates run in the background while Knowiz is running:

- **macOS:** closing the window keeps Knowiz running in the Dock so scheduled updates continue until you quit.
- **Linux:** turn on **Keep running when the window is closed** under **Updates** in [Settings](/docs/settings/#updates). Reopen Knowiz or use its tray icon (if your desktop shows one) to bring the window back. To quit, use the tray icon or press `Ctrl+Q` in the window.

In installed builds, you can also turn on **Open at login** in [Settings](/docs/settings/#updates). On macOS, or on Linux when **Keep running when the window is closed** is on, Knowiz starts without opening a window so scheduled updates can run. On Linux, this creates `autostart/knowiz.desktop` in your configuration folder and removes it when turned off.
