# Publishing Knowiz

## Before the first public build

- Check the MIT license, third-party notices, generated renderer licenses and Electron notices in the packaged app. Verify font and icon attribution.
- Confirm provider distribution rights for the build. Check the Claude Agent SDK terms before bundling it. Obtain any required permissions for the intended distribution.
- Verify that a fresh profile starts in Demo mode and that Settings shows the installed tools without initiating sign-in.
- Verify that the bundle ID belongs to your Apple developer team. Keep signing and notarization credentials in protected release secrets.

## macOS checklist

1. Tag a reviewed commit with a stable version such as `v1.0.0`. Run `pnpm typecheck`, `node --test scripts/*.test.mjs` and `pnpm build`.
2. Build each supported architecture on macOS with Developer ID signing and notarization configured. Use `pnpm exec electron-builder --mac dmg --arm64 --x64` for both architectures. Verify the signatures and notarization tickets on the final builds.
3. Run `shasum -a 256 release/Knowiz-*.dmg` after signing and stapling. Publish the hashes in the release notes beside their architecture names. Attach the DMGs and the reviewed installer script to the same GitHub release.
4. Test on a clean Mac without Node or pnpm. Check the Finder install, terminal install, first launch, theme switching and data retention after an update.

## Linux checklist

1. On a 64-bit Intel or AMD Linux machine, check out the same tag and run `pnpm dist:linux`. It writes `Knowiz-amd64.deb` and `Knowiz-x86_64.AppImage` to `release/`.
2. Install the `.deb` on Ubuntu 24.04 or later with `sudo apt install ./release/Knowiz-amd64.deb`, then run `pnpm smoke:linux /opt/Knowiz/knowiz`. Repeat for the AppImage on a distribution that allows unprivileged user namespaces, such as Fedora. On Ubuntu, `pnpm smoke:linux --expect-refusal release/Knowiz-x86_64.AppImage` must pass. The Checks workflow covers the Ubuntu steps.
3. Open Knowiz from the app menu. Check its icon, saving an API key, notifications, links that open the browser and data retention after an update.
4. Run `sha256sum release/Knowiz-amd64.deb release/Knowiz-x86_64.AppImage`. Attach both files to the GitHub release and publish the hashes in its notes. The packages are not signed and do not update themselves.

## macOS terminal install template

Publish only after testing the release. Replace the tag and digest below with real values for the user's architecture. Provide separate commands for Apple silicon and Intel. The installer selects the DMG automatically, verifies the supplied checksum, checks the signature and Gatekeeper assessment, and installs to the current user's Applications folder. Existing installations must be updated manually.

```bash
tag=vX.Y.Z
digest=REPLACE_WITH_SHA256_FOR_THIS_MAC
curl -fsSL --proto '=https' --proto-redir '=https' "https://github.com/Alaud01/knowiz/releases/download/$tag/install-macos.sh" -o install-macos.sh
# Review the downloaded script before running it.
bash install-macos.sh "$tag" "$digest"
```
