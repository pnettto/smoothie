# Smoothie

Create smooth 4K backgrounds from images, entirely in your browser. A minimal
dark interface with two controls: Softness and Depth.

### [Open Smoothie →](https://pnettto.github.io/smoothie/)

Drop an image, adjust **Softness** and **Depth**, and download a lossless **3840
× 2160 PNG**. Defaults reproduce the coastal-cliffs HQ recipe. Downloads always
use the full-quality render, not the scaled preview.

## Private by design

No image uploads, analytics, accounts, remote fonts, or runtime dependencies.
Image decoding and tiny colour-field extraction happen locally on the page;
floating-point processing and PNG encoding run in a dedicated Web Worker. Images
and settings are not persisted. GitHub Pages serves the app itself; it never
receives your image.

Use a current Edge, Chrome, Firefox, or Safari with module workers,
OffscreenCanvas and createImageBitmap support. PNG, JPEG, WebP and other formats
your browser decodes work; animated images use a single frame. Maximum input: 50
MB / 80 megapixels. HEIC support depends on your browser. Large images can be
memory-intensive on phones.

## The recipe

1. Extract the image's colour field: 6 × 6 → 24 × 24 → 128 × 128 with
   high-quality canvas interpolation.
2. Apply Crate's enlarged crop and sample at 480 × 270.
3. Smooth using a separable Gaussian with floating-point buffers (default sigma:
   10).
4. Interpolate into 4K, applying image-aware darkness and a soft vignette.
5. Add deterministic, triangular ±1-level dithering before the final 8-bit
   quantization to reduce banding; encode losslessly as PNG.

The image-derived veil, vignette and crop follow the Crate Screen colour-field
approach. Softness adjusts Gaussian sigma (0–24); Depth adjusts the veil (-0.20
to +0.20). Browser decoding and colour management may produce tiny differences
across browsers. Displays or wallpaper systems that compress images can
reintroduce banding.

## Run locally

No build step:

```sh
python3 -m http.server 8000
```

Open `http://localhost:8000`. Serve over HTTP(S), rather than opening
`index.html` directly, so module workers load correctly. Once the files are
served, processing requires no network calls. There is no service
worker/offline-install cache.

## Tests

```sh
npm ci
npx playwright install chromium # standard platforms only; or supply CHROMIUM_PATH
npm test
```

On systems with an existing Chromium:
`CHROMIUM_PATH=/path/to/chromium npm test`.

Tests cover smoothing, settings validation, upload/export, deterministic output,
controls/reset, invalid files, rapid changes, replacement images, mobile
overflow, and zero outbound requests during processing.

## Publish

GitHub Pages deploys the six static app assets using
`.github/workflows/pages.yml` on pushes to `main`. Select **GitHub Actions** as
the Pages source in repository settings. No secrets or build service are needed.

## License

MIT.
