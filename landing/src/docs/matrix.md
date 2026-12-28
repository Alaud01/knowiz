---
title: Matrix
description: Compare papers side by side in Knowiz, filter by study type, add custom question columns, snowball citations, and export to CSV.
summary: Matrix organizes every paper in your topic into a comparison table with extracted fields, custom question columns, and citation snowballing.
---

## Built-in columns

Each row in Matrix represents one paper, showing its title, first author, publication year, and citation count on the left. Nine built-in columns are populated from the extracted abstracts:

- **TL;DR**
- **Study type**
- **Problem** (hidden by default)
- **Methodology**
- **Algorithms / models**
- **Data**
- **Metrics** (hidden by default)
- **Key findings**
- **Limitations**

Click any row to open the paper drawer on the right, where you can read the full extracted details, abstract, custom column answers, and full-text links. Drag the drawer edge to resize it, or double-click to reset its width.

## Filter, sort, and show columns

Click **Table tools** in the top bar to adjust what the table displays:

- **Filter rows…:** match text across paper titles and table cells.
- **Sort papers:** choose **Sort: relevance**, **Sort: newest**, or **Sort: most cited**.
- **Study type:** filter to a single study type (each option shows how many papers match).
- **Columns:** check or uncheck built-in columns to show or hide them.

When a filter is active, a bar above the table shows how many papers match and provides a **Clear filters** button. Filters, sort order, and hidden built-in columns stay local to Matrix and do not affect Atlas or Brief.

## Add custom question columns

You can ask your own question of every paper in the table and save the answers as a new column.

1. Click **Add column** in the top bar.
2. Pick one of the suggested questions (**Sample size**, **Open source?**, **Compute cost**, or **Real-world use**), or enter your own **Column name** and question.
3. Click **Add column** to run it.

Knowiz sends papers to your selected AI provider in batches of 10 (or uses local heuristics in Demo mode). While it runs, progress appears above the table with a **Cancel** button.

To remove a custom column, hover over its header and click the `×` button. If you want certain questions answered automatically on every new topic, add them under **Default Matrix columns** in [Settings](/docs/settings/#research). You can also ask [Chat](/docs/chat/) to propose a new Matrix column.

## Snowball from a paper

To pull in related papers through citations:

1. Click a paper row to open its drawer.
2. Scroll to **Snowball from this paper**.
3. Click **What it cites** (references) or **Who cites it** (citing papers).

Snowballing uses OpenAlex, so the buttons are enabled only for OpenAlex-indexed papers. Knowiz fetches up to 12 new papers with abstracts, extracts their built-in fields and answers any existing custom columns, and automatically rebuilds [Atlas](/docs/atlas/) and [Brief](/docs/brief/) with the expanded paper set.

## Export to CSV

Click **CSV** in the top bar to save the table as `evidence-matrix.csv`. The export includes Title, Authors, Year, Citations, Venue, URL, and all built-in and custom columns for every paper in the topic. Any text cell that starts with a spreadsheet formula character is prefixed with an apostrophe so spreadsheets do not execute it.
