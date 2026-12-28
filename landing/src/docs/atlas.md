---
title: Atlas
description: Explore papers, authors, methods, algorithms, datasets, and concepts on an interactive knowledge graph in Knowiz.
summary: Atlas maps your topic as a connected graph so you can see how papers, authors, methods, and concepts relate.
---

## What Atlas shows

Atlas places your research question at the center and connects six kinds of nodes around it:

- **Papers:** sized by citation count, with in-set citation links drawn when OpenAlex provides reference data.
- **Authors:** researchers who appear on multiple papers in your set, or lead authors of the most cited papers.
- **Methods**, **Algorithms & models**, and **Datasets:** extracted from abstracts and merged across spelling variants into canonical nodes with descriptions.
- **Concepts:** shared subject tags that link related papers.

Atlas also groups papers into **Research threads** and writes a short **Overview** with clickable citations.

## Navigate the map

- **Pan:** scroll with two fingers on a trackpad, or drag the background.
- **Zoom:** pinch on a trackpad, or hold `Ctrl` (Linux) or `⌘` (macOS) while scrolling.
- **Vertical pan:** use a mouse wheel.
- **Sideways pan:** hold `Shift` while scrolling with a mouse wheel.
- **Focus a node:** click any node to center on it and highlight its direct neighbors. Click the background to clear the focus.

The toolbar in the bottom-right corner provides buttons for **Zoom in**, **Zoom out**, **Fit graph**, **Enter fullscreen** (or **Exit fullscreen**), and **Navigation shortcuts**.

## Filter, search, and change layouts

Use the **Hide threads** / **Show threads** button in the top bar to toggle the left panel. Inside it, you can:

- **Find a node…:** type to highlight matching nodes by label.
- **Graph layout:** switch between **Web** (free force-directed layout), **Rings by type** (concentric rings by node kind), and **Timeline** (papers arranged left to right by publication year). Your choice is remembered.
- **Show:** click any node kind (**Papers**, **Authors**, **Methods**, **Algorithms & models**, **Datasets**, **Concepts**) to hide or show it. Each row displays the count of nodes in the map.
- **Research threads:** click a thread to highlight its papers and connected nodes. Click it again to clear the filter.

When Atlas is in fullscreen mode, these same controls move into the **Map tools** menu.

## Inspect nodes and papers

Use **Hide papers** / **Show papers** in the top bar to toggle the right panel. When nothing is selected, it shows the **Overview** and **Papers by citation count**.

Click a paper node to view its metadata, TL;DR, extracted methods, algorithms, datasets, metrics, findings, limitations, abstract, and full-text links. Below the paper details, Atlas lists **Cites (in this map)** and **Cited by (in this map)** so you can follow citation chains inside your topic. Click **View in Library** to open the paper in your [Library](/docs/library/).

Click an author, method, algorithm, dataset, or concept node to read its description and browse the papers connected to it.

You can resize both side panels by dragging their edges, or focus an edge and use the arrow keys. Double-click an edge to reset its width.

## Edit the map with Chat

In [Chat](/docs/chat/), you can ask Knowiz to focus a node, filter visible node kinds, or highlight a thread. Those view changes happen right away and do not alter your saved data.

You can also ask Chat to add papers on a subtopic, expand a paper's references or citations, remove nodes from Atlas, or group papers into a new research thread. Chat shows these as proposals that you confirm with **Apply** or reject with **Dismiss**. Removing nodes affects only Atlas and persists if the graph is rebuilt. Adding papers updates the shared paper set and automatically rebuilds [Brief](/docs/brief/) and [Matrix](/docs/matrix/).
