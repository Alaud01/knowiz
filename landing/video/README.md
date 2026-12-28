# Tour video

`tour.mp4` is 24s, 1920x1080 at 60fps, silent. Chapters: Ask 0s, Atlas 6s, Brief 12s, Matrix 18s. The last frame leads back into the first, so it can loop.

`src/film.js` draws every frame as a function of time. `src/screens/` holds 3x captures of the real renderer, fed by `src/data.json`.

From the repo root, with ffmpeg and cwebp installed:

```sh
npx electron landing/video/src/capture.cjs   # only when the app UI changes; needs a built out/renderer
npx electron landing/video/src/render.cjs    # about 2 minutes
```
