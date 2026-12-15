# Client-side craft photo studio

Turn phone shots of your craft into marketplace-ready product photos: lift the piece off
its backdrop, drop it on a clean backdrop of your choice, add a scale bar, and export
square and lifestyle crops for a whole batch — **entirely inside your browser**.

No upload. No server. No account. No per-image fee. Part of the **Open MSME** family of
free tools for micro and small businesses in **India and the Philippines**.

👉 **[Open the tool](https://sreenivas-sadhu-prabhakara.github.io/client-side-craft-photo-studio/)**

## What it does

1. **Load photos** — up to 12 at a time, from the camera roll or by dragging them in.
   Each is decoded by the browser and scaled to 2000 px on its long edge. EXIF rotation is
   honoured, so a photo shot in portrait comes in upright.
2. **Cut out the product** — the tool reads the median colour of each of the four corners
   as its idea of "backdrop", then floods inwards from the edges of the frame, marking
   every pixel that is both close enough to one of those colours **and connected to the
   edge of the frame**. Connectivity is the point: a white highlight inside a pot, or the
   gaps in a basket's weave, cannot be reached from the frame edge, so they stay part of
   the product instead of being punched into holes. The mask is then blurred and inverted,
   which gives the cutout a soft edge rather than a scissor line.
3. **Place it on a backdrop** — pure white, warm linen, soft grey, clay, charcoal or any
   colour you pick. The product's bounding box is scaled to fill the frame while keeping a
   fixed margin — *the same share of the frame on every photo* — and centred, with an
   optional soft contact shadow. That is what makes twelve photos look like one shop.
4. **Add a scale reference** — type the real width of the piece in millimetres and the
   tool works out pixels per millimetre for the rendered frame, then draws the longest
   ruler-friendly length (1, 2 or 5 × a power of ten) that fits in about a third of the
   frame: 2 cm, 5 cm, 10 cm.
5. **Export the batch** — every selected photo at every selected size, saved straight from
   the canvas as JPEG or PNG.

| Export size | Pixels | Usually for |
|---|---|---|
| Square 1:1 | 2000 × 2000 | the main marketplace listing image |
| Portrait 4:5 | 1600 × 2000 | social feeds and lifestyle shots |
| Wide 16:9 | 1920 × 1080 | shop banners and cover images |

If the cutout cannot cope — a cluttered room, a cream shawl on a cream sheet — switch to
**Keep photo as shot** and the tool still gives you consistent, correctly cropped sizes.

## Who it's for

Any artisan shooting their own product photos on a phone: potters, weavers, jewellery
makers, leather workers, soap and candle makers, anyone listing handmade goods on a
marketplace, a social shop or their own site. Background-removal services charge per image
and want your photos uploaded to their servers; this charges nothing and uploads nothing.

## The rules it implements

There is no statute governing product photography. The one rule that matters here is
privacy — an artisan's unreleased designs are a commercially sensitive asset, and a photo
sent to a free background-removal site has left their control.

| Rule | How this tool holds to it |
|---|---|
| No image leaves the device | There is no `fetch`, no `XMLHttpRequest`, no form post and no server in this tool. Photos are read with `createImageBitmap` from the local `File`, processed on a `<canvas>`, and saved back out with `canvas.toBlob`. |
| …and no future edit can change that quietly | The page ships a strict Content Security Policy: `default-src 'none'; connect-src 'none'`. The browser itself blocks any network connection this page might try to open. Nothing is loaded from a CDN either — every script, style and font is local or a system font. |
| Nothing is stored, either | No cookies, no uploads, no analytics. The only thing kept between visits is your light/dark theme choice, in `localStorage`. Close the tab and the photos are gone. |
| Colours are not altered | The cutout changes only the alpha channel. The product's own pixels are copied through untouched, so the colour a buyer sees is the colour your camera recorded. |
| Measurements are the user's, not invented | The scale bar is derived from a width you measure and type. The tool never guesses a size. |

You can verify the first two yourself: open your browser's developer tools, switch to the
Network tab, and use the tool. Nothing appears after the page itself loads.

## Install and run

It's a static page — no build step, no dependencies, no network calls.

```sh
git clone https://github.com/Sreenivas-Sadhu-Prabhakara/client-side-craft-photo-studio.git
cd client-side-craft-photo-studio
python3 -m http.server 8249
```

Then visit <http://localhost:8249/>. Or just use the
[hosted page](https://sreenivas-sadhu-prabhakara.github.io/client-side-craft-photo-studio/)
— it is the same static files, and it still does all the work on your device.

Tests cover the image maths (background detection, feathering, bounding box, fit and crop
geometry, scale-bar rounding) with no browser needed:

```sh
node --test
```

## Scope and accuracy

**This is colour-based background removal, not an AI matting model.** It separates a
product from a *plain, contrasting* backdrop — a sheet, a cloth, a painted wall, a sweep
of paper. Shoot that way and it works well. It will not cut a product out of a cluttered
room, and it struggles where the product is close in colour to the backdrop, or where the
edges are fine and wispy (loose fibre, frizzy wool, hair, tulle, fine chain).

What it does **not** do:

- **No retouching.** No colour grading, no dust removal, no object removal, no beautifying.
  A cutout cannot fix a badly lit or wrong-coloured photo — check the export against the
  piece in daylight before you list it.
- **No holes through a piece.** A gap enclosed by the product — the middle of a bangle, the
  space under a basket handle — is not reachable from the frame edge, so it keeps the
  backdrop it was shot against rather than the new one. Shoot ring-shaped pieces against a
  sheet close in colour to the backdrop you will export onto.
- **No transparency in JPEG.** JPEG has no alpha channel, so a JPEG always carries the
  backdrop colour you picked. Choose PNG if you need a transparent cutout.
- **No real lighting.** The contact shadow is a soft ellipse under the piece, not a traced
  silhouette or a simulated light source.
- **No angle correction.** The scale bar assumes the widest point of the piece is what the
  cutout's bounding box measures, which holds when the piece is shot square-on.
- **No ZIP.** Exports are saved as individual files; your browser may ask once for
  permission to save several.
- **No more than 12 photos at a time**, because every photo stays in the tab's memory.
- **Nothing above 2000 px.** Photos are scaled down on load, which is also the largest
  export size.

MIT licensed. Part of [Open MSME](https://sreenivas-sadhu-prabhakara.github.io/openmsme/).
