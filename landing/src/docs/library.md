---
title: Library
description: Manage saved papers and local PDFs in Knowiz, add papers by DOI or arXiv, run PDF analysis with quotes, and export citations.
summary: Library gathers papers from your saved topics along with PDFs and links you add yourself, with local text indexing, notes, full-text links, and exports.
---

## Browse, filter, and organize papers

Open **Library** from the book icon in the top bar, or click **View in Library** inside any paper panel. Papers from your saved topics appear automatically.

- **Star papers:** click the star icon on any row (or **Save paper** in the details panel). With the default **Favorites first** sort, starred papers stay at the top of the list, including in search and filtered results.
- **New status:** unread papers show a **New** badge, which clears when you open their details panel. This tracks opening the record in Library, not reading a PDF. Toggle it with **Mark as new** or **Mark as opened**.
- **Search and filter:** search by title, author, DOI, or keyword. Click **Filters** to combine **Favorites**, **Status**, **Full-text access**, **Analysis**, **Source**, **Notes**, **Research topic** (including **Unassigned** for papers outside any topic), publication year range, and **Added in the last 7 days**. Remove individual filter chips or click **Clear filters**.
- **Sort:** choose **Favorites first**, **Recently added**, **Newest year**, **Most cited**, or **Title A–Z**. Exports follow the same order.
- **Bulk selection:** click **Select** to pick individual papers or **Select page** (up to 10,000 records). Selections stay active across pages and filters so you can **Mark as opened**, **Mark as new**, or export them. Click **Done** to hide checkboxes while keeping your selection.
- **Edit and remove:** under **Local details** in the right panel, correct a paper's title or add **Private notes** and click **Save details**.

Library records and saved topics are separate. Deleting a topic keeps its papers in Library. Clicking **Remove from Library** deletes the record, its managed PDFs, notes, and Library analysis, while leaving original files on disk and saved topic snapshots intact.

## Add papers and PDFs

1. Click **Add papers** in the top-right corner of Library, or drag and drop PDF files directly onto the Library window.
2. To add by identifier or link, paste a DOI, an arXiv ID prefixed with `arXiv:`, an arXiv link, or a public HTTPS link, then click **Import**.

DOI and arXiv lookups contact OpenAlex for metadata. Generic HTTPS links are saved as bookmarks; use only public links. To attach a PDF to an existing record, open the paper and click **Attach PDF**. Identical PDF files share one managed copy.

If a paper has a direct PDF link, click **Download PDF** to fetch it on demand (up to 32 MB, without institutional login). Repositories that return a web page instead of a direct PDF must be opened in your browser and imported manually. Click **Read PDF** to open a local copy in your default PDF viewer.

## Index and analyze PDFs

When you import or download a PDF, Knowiz indexes selectable text by page locally. Limits per document are 32 MB, 500 pages, 50,000 characters per page, and 3 million characters overall. Scanned PDFs need external OCR before import.

Click **Storage** in the Library footer to view file and text sizes or click **Clear text index** to clear extracted text while keeping PDFs, notes, and analyses. You can click **Re-index PDF** in a paper's details panel later.

To run an analysis on an indexed PDF:

1. Open the paper in Library and select a version under **Document** if more than one PDF is attached.
2. Edit the question in the text box (default: "What are the main methods, results and limitations?").
3. Click **Analyze PDF** (or **Extract locally · Demo** in Demo mode).
4. Review the confirmation dialog and click **Analyze**. Demo mode skips this step, since nothing leaves your computer.

Knowiz ranks passages for your question and sends the title, question, and up to 18,000 characters of PDF text to your selected AI provider. Results include up to four exact quotes checked against the extracted page text. Always verify conclusions against the PDF, as passage retrieval can miss relevant evidence.

To bring a Library paper or its PDF analysis into a topic, choose a topic under **Research topics** and click **Add to topic** or **Apply analysis**. Knowiz confirms before rebuilding Atlas, Brief, and Matrix. Applied findings and quotes are copied into the topic and may be sent in future topic requests; reanalyzing the paper in Library later does not alter previously saved topics.

## Full-text access

You can enable **Unpaywall** and **Institutional access via LibKey** independently in [Settings](/docs/settings/#full-text-access). Both start off, and searches never trigger lookups automatically.

When you open a paper with a valid DOI in Atlas, Brief, Matrix, or Library:

- **Check Unpaywall:** sends the DOI and your saved contact email to Unpaywall. If an open copy is found, click **Open copy** to open it in your browser, or click **Try PDF download** in Library.
- **Library via LibKey:** opens the DOI on LibKey in your browser using your saved institution ID or your browser's library selection. Your institution handles sign-in.

Opening a browser link does not import or analyze the paper, and Knowiz never reads browser sessions.

## Export from Library

Click **Export** to save references locally. Choose **Entire Library**, **Current results**, or **Selected papers**, then select a format:

- **CSV:** for spreadsheets, including opened status, local PDF indicator, and analysis indicator. Formula-like cells are prefixed with an apostrophe.
- **BibTeX (`.bib`):** for LaTeX.
- **RIS (`.ris`):** for Zotero, EndNote, and Mendeley.

All formats include available abstracts. You can opt in to **Include research topic names** (CSV only), **Include private notes**, and **Include saved summaries and findings** (combining saved results from linked topics and the latest Library PDF analysis, with no new AI calls). Exports never include PDF files or extracted page text.
