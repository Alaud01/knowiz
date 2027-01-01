# Knowiz website

A static site built with [Astro](https://astro.build). It needs Node.js 22.23.4 or later. From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm --filter knowiz-landing dev      # local preview with live reload
pnpm --filter knowiz-landing build    # writes landing/dist and checks every internal link
pnpm --filter knowiz-landing typecheck
```

`pnpm --filter knowiz-landing test` checks the download counter and release updates.

The site runs on Cloudflare (see [Hosting](#hosting)). These variables matter only when building for another address:

| Variable | Example | Purpose |
|---|---|---|
| `SITE_URL` | `https://knowiz.example` | Canonical links, social preview images and the sitemap. Without it, these are left out. |
| `BASE_PATH` | `/knowiz` | Only when the site is not at the root of its domain, such as a GitHub Pages project site. |

## Layout

- `src/pages/`: Home, Download, Docs, Examples and 404
- `src/docs/`: the docs, one Markdown file per page. Add a new page to `src/data/docs.ts`, which sets the order. Link to other pages as `/docs/matrix/`
- `src/data/site.ts`: repository link and the files in a release
- `src/data/release.json`: the release the site links to
- `src/data/examples.ts`: published examples
- `src/pages/examples/reader.js.ts` bundles the app’s citation chips, contents rail and paper drawer from `../src/renderer/src/exampleBrief.tsx`. The static Brief supplies the article and app CSS. The browser adapter opens source links without Electron.
- `src/components/demos/`: the Atlas, Brief and Matrix demos on Home. Timing is in `src/scripts/demos.js` and the papers come from the urban heat example's `matrix.csv`
- `src/scripts/hero.js`: the moving print at the top of Home. `src/assets/hero-mask.svg` marks what moves, in the same layout as `dream.avif`, so redraw it if the artwork changes
- `src/scripts/fonts.js`: waits up to a second for the preloaded fonts, then keeps either those or the fallbacks for the whole page view. Text reveals start after it, so late fonts never move text that has landed
- `src/scripts/reveal.js`: text and screenshots that animate in as they are scrolled to, on every page. Screenshots wait until they have loaded. The table at the top picks an effect for each kind of text, and the effects are the `.rv` rules in `src/styles/site.css`. With reduced motion or without JavaScript, everything is simply there
- `src/data/examples/` and `public/examples/`: exported Briefs and Matrix files as Knowiz wrote them. The capture script adds the app's dark colours to each Brief, so it follows the reader's appearance

## Hosting

Pushing to `main` builds and deploys https://knowiz.org through Cloudflare Workers Builds. `wrangler.jsonc` holds the domain, files and database. The Git connection is under **Workers & Pages › knowiz › Settings › Build**:

| Setting | Value |
|---|---|
| Repository and branch | `Alaud01/knowiz`, `main` |
| Root directory | `landing` |
| Build command | empty |
| Deploy command | `pnpm run deploy` |
| Preview command | `pnpm build && pnpm exec wrangler preview` |
| Build variables | `NODE_VERSION=22.23.4`, `PNPM_VERSION=12.27.0` |

The `knowiz-downloads` database already exists. To recreate it in another account, run these from `landing/` and put the `database_id` it prints in `wrangler.jsonc`. The ID is not a secret.

```sh
pnpm exec wrangler d1 create knowiz-downloads
pnpm exec wrangler d1 execute knowiz-downloads --remote --file worker/schema.sql
```

## Count downloads

Download buttons link to `/get/<file>`, such as `/get/arm64`. Without `?v=`, a link always goes to the current release. `worker/index.ts` adds one to that day's total for the version and file, then redirects to the file on GitHub. It stores no IP address, cookie or other visitor information.

There are two numbers, and they answer different questions:

- **Website downloads by day:** `pnpm --filter knowiz-landing downloads`, or open `knowiz-downloads` under **D1** in Cloudflare. Counts clicks from the site, including repeat clicks and cancelled downloads. Obvious bots and browser prefetches are skipped.
- **All downloads of each file:** GitHub's own running total, which also includes the terminal installer and direct links. It has no dates.

```sh
gh api --paginate repos/Alaud01/knowiz/releases --jq '.[] | .tag_name as $tag | .assets[] | [$tag, .name, .download_count] | @tsv'
```

Neither number is unique people or installs. Running from source is not counted.

## Publish a release

Publishing a GitHub release updates the site by itself. The Website release workflow checks the files, writes `src/data/release.json` with `scripts/update-release.mjs` and pushes it to `main`, which deploys. The version, hashes and links change together. If someone clicks Download on a page that was opened before the change, the page opens again with the new version. See [the release instructions](../RELEASING.md).

## Add an example

This runs the real app in a separate profile inside `EXAMPLE_DIR`, so your own notebooks are not read or changed. Use a new, empty directory for each question. Running the same command again retakes the pictures without repeating the research. With `EXAMPLE_PROVIDER=codex` it uses your Codex login and its quota.

```sh
pnpm build
EXAMPLE_PROVIDER=codex EXAMPLE_PAPERS=24 \
EXAMPLE_TOPIC="How can cities reduce urban heat islands?" \
EXAMPLE_DIR=/tmp/knowiz-example/urban-heat \
pnpm exec electron -r ./landing/scripts/capture-examples.cjs .
```

Read the Brief before publishing it. Copy `brief.html` to `src/data/examples/<slug>/` and `matrix.csv` to `public/examples/<slug>/`, convert the six screenshots (light and `-dark`) to WebP with `cwebp -q 86` in `src/data/examples/<slug>/`, and add an entry to `src/data/examples.ts`. Leave out `run.json`, which contains full abstracts, and `profile/`.

## Product film

The silent film uses the question “Why do we dream?” and sample results from three studies. The FAQ links to each paper. Chapter start times are set by `data-start` on the links beneath the player, in seconds. Keep their media fragments in sync if the film is recut. See [the video notes](video/README.md).

The player starts once as it comes into view, pauses offscreen and respects reduced motion. Seeking needs byte ranges, which Cloudflare's static files do not support, so `worker/range.ts` serves the film. Test chapter seeking with `pnpm build && pnpm exec wrangler dev`, since `pnpm dev` does not use the Worker, and test the Watch tour link in both color schemes.
