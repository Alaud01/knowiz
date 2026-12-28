# Publishing Knowiz

## Before the first public build

- Check the MIT license, third-party notices, generated renderer licenses and Electron notices in the packaged app. Verify font and icon attribution.
- Confirm provider distribution rights for the build. Check the Claude Agent SDK terms before bundling it. Obtain any required permissions for the intended distribution.
- Verify that a fresh profile starts in Demo mode and that Settings shows the installed tools without initiating sign-in.
- Verify that the bundle ID belongs to your Apple developer team. Keep signing and notarization credentials in protected release secrets.

## Publish a version

1. Set `version` in `package.json` and merge it to `main`.
2. Tag that commit and push the tag: `git tag v1.0.0 && git push origin v1.0.0`. The Release workflow builds the four downloads, installs or mounts each one, checks that it opens, and drafts a GitHub release with the files and their `SHA256SUMS`. The Intel and Apple silicon builds each run on a matching Mac.
3. Edit the draft's notes and publish it. Installed copies then show a notice within about a day, and its Download button opens this release page, so keep the install steps from `.github/release-notes.md`. Pre-releases are not announced. The repository must be public, or visitors get a 404 from every download.
4. The Website release workflow then checks the published files against `SHA256SUMS` and that anyone can download them, updates `landing/src/data/release.json` on `main`, and waits until all four download links on knowiz.org reach the new version. If a file is missing or wrong, nothing is pushed and the website keeps its previous links. If the last step fails, the live links could not be confirmed: check the build in Cloudflare and where each `https://knowiz.org/get/<file>` link goes. In either case, run the workflow again from the Actions tab after fixing the cause. It deploys again if needed. To go back to an earlier version, mark that release as latest on GitHub and run the workflow.
5. Download a file from the website while signed out of GitHub and open it.

If GitHub has no free Apple silicon runner, the `mac-arm64` job is cancelled and no draft is made. Rerun it, or build that DMG on an Apple silicon Mac from a clean checkout of the tag, run `scripts/smoke-macos.sh` on it, and create the draft with the other files from the run.

To build locally instead, use `pnpm dist:mac` (add `--arm64 --x64` for both chips) and `pnpm dist:linux`. `scripts/smoke-macos.sh` and `pnpm smoke:linux` check the results.

## Mac signing

The Mac builds are signed ad hoc, not with an Apple Developer ID, and are not notarized. macOS blocks the first launch until the user chooses **Open Anyway** in System Settings › Privacy & Security. The Download page explains this.

To remove that step, join the Apple Developer Program and add a Developer ID Application certificate and notarization credentials as protected repository secrets (`CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`). Pass them to the Mac build step and remove `CSC_IDENTITY_AUTO_DISCOVERY`. `APPLE_API_KEY` must be a path to the key file, so write the secret to a file first. Electron Builder then signs and notarizes the app. Verify with `spctl --assess --type execute -vv Knowiz.app`, then remove the notes about **Open Anyway** from the website and README.

## Check by hand

- **Mac:** on a Mac without Node or pnpm, install from a DMG downloaded in a browser. Check the first launch, theme switching and data retention after an update.
- **Linux:** open Knowiz from the app menu. Check its icon, saving an API key, notifications, links that open the browser and data retention after an update. The packages are not signed and do not update themselves.

## macOS terminal install template

For signed and notarized builds only: the installer rejects ad-hoc signatures. Publish only after testing the release, and attach the reviewed `scripts/install-macos.sh` to it. Replace the tag and digest below with real values for the user's architecture. Provide separate commands for Apple silicon and Intel. The installer selects the DMG automatically, verifies the supplied checksum, checks the signature and Gatekeeper assessment, and installs to the current user's Applications folder. Existing installations must be updated manually.

```bash
tag=vX.Y.Z
digest=REPLACE_WITH_SHA256_FOR_THIS_MAC
curl -fsSL --proto '=https' --proto-redir '=https' "https://github.com/Alaud01/knowiz/releases/download/$tag/install-macos.sh" -o install-macos.sh
# Review the downloaded script before running it.
bash install-macos.sh "$tag" "$digest"
```
