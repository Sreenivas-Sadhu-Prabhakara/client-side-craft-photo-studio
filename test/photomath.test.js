/* node --test  — exercises the image maths with synthetic pixel buffers. */
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const PM = require("../assets/photomath.js");

/* Build an RGBA buffer from a per-pixel colour function. */
function image(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = fn(x, y);
      const i = (y * w + x) * 4;
      data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
    }
  }
  return data;
}

const WHITE = [255, 255, 255];
const RED = [200, 30, 30];

/* 12x12 white backdrop, red product at x,y in [3..8], with one white speck
   enclosed inside the product at (5,5). */
function potteryOnWhite() {
  return image(12, 12, (x, y) => {
    if (x === 5 && y === 5) return WHITE;
    if (x >= 3 && x <= 8 && y >= 3 && y <= 8) return RED;
    return WHITE;
  });
}

const at = (mask, w, x, y) => mask[y * w + x];

test("backgroundRefs picks the backdrop colour from the corners", () => {
  const refs = PM.backgroundRefs(potteryOnWhite(), 12, 12, 3);
  assert.equal(refs.length, 1, "four identical corners collapse to one reference");
  assert.deepEqual(Array.from(refs[0]), WHITE);
});

test("backgroundRefs keeps distinct corners apart (graded backdrop)", () => {
  // Bright at the top, dark at the bottom, as in window light falling off.
  const data = image(20, 20, (x, y) => (y < 10 ? [250, 250, 250] : [120, 120, 120]));
  const refs = PM.backgroundRefs(data, 20, 20, 4);
  assert.equal(refs.length, 2);
});

test("backgroundMask removes the backdrop and keeps the product", () => {
  const w = 12;
  const mask = PM.backgroundMask(potteryOnWhite(), w, 12, { tolerance: 10, band: 3 });
  assert.equal(at(mask, w, 0, 0), 255, "corner is backdrop");
  assert.equal(at(mask, w, 11, 11), 255, "far corner is backdrop");
  assert.equal(at(mask, w, 2, 6), 255, "backdrop beside the product");
  assert.equal(at(mask, w, 3, 3), 0, "product edge kept");
  assert.equal(at(mask, w, 6, 6), 0, "product centre kept");
});

test("backgroundMask keeps backdrop-coloured pixels enclosed by the product", () => {
  // The connectivity rule: a white speck inside the pot is not reachable from the
  // frame edge, so it stays opaque instead of punching a hole in the product.
  const w = 12;
  const mask = PM.backgroundMask(potteryOnWhite(), w, 12, { tolerance: 20, band: 3 });
  assert.equal(at(mask, w, 5, 5), 0);
});

test("tolerance decides how much backdrop variation counts as backdrop", () => {
  const w = 10;
  // Uniform 240 backdrop, except a band of 210 running in from the left edge.
  const data = image(w, 10, (x, y) => (y === 5 && x < 4 ? [210, 210, 210] : [240, 240, 240]));
  const strict = PM.backgroundMask(data, w, 10, { tolerance: 0, band: 3 });
  assert.equal(at(strict, w, 0, 5), 0, "at zero tolerance only an exact match is backdrop");
  assert.equal(at(strict, w, 0, 0), 255, "the exact backdrop colour still goes");

  const loose = PM.backgroundMask(data, w, 10, { tolerance: 15, band: 3 });
  assert.equal(at(loose, w, 0, 5), 255, "a 30-level difference is inside 15% tolerance");
});

test("backgroundMask is safe on degenerate input", () => {
  assert.equal(PM.backgroundMask(new Uint8ClampedArray(0), 0, 0, {}).length, 0);
  const one = PM.backgroundMask(image(1, 1, () => WHITE), 1, 1, { tolerance: 5 });
  assert.equal(one[0], 255);
});

test("featherAlpha inverts the mask, hard at radius 0", () => {
  const mask = new Uint8Array([0, 255, 255, 0]);
  const alpha = PM.featherAlpha(mask, 2, 2, 0);
  assert.deepEqual(Array.from(alpha), [255, 0, 0, 255]);
});

test("featherAlpha softens the cutout edge", () => {
  const w = 12;
  const mask = PM.backgroundMask(potteryOnWhite(), w, 12, { tolerance: 10, band: 3 });
  const alpha = PM.featherAlpha(mask, w, 12, 1);
  const edge = at(alpha, w, 3, 6);
  assert.ok(edge > 0 && edge < 255, `edge pixel should be partly transparent, got ${edge}`);
  assert.equal(at(alpha, w, 6, 6), 255, "deep inside the product stays fully opaque");
  assert.equal(at(alpha, w, 0, 0), 0, "deep in the backdrop stays fully transparent");
});

test("boxBlur conserves a flat field", () => {
  const flat = new Uint8Array(25).fill(100);
  const out = PM.boxBlur(flat, 5, 5, 2);
  for (let i = 0; i < out.length; i++) assert.ok(Math.abs(out[i] - 100) < 1e-6);
});

test("trimBounds finds the product box", () => {
  const w = 12;
  const alpha = PM.featherAlpha(PM.backgroundMask(potteryOnWhite(), w, 12, { tolerance: 10, band: 3 }), w, 12, 0);
  assert.deepEqual(PM.trimBounds(alpha, w, 12, 8), { x: 3, y: 3, w: 6, h: 6 });
});

test("trimBounds returns null when nothing is opaque", () => {
  assert.equal(PM.trimBounds(new Uint8ClampedArray(16), 4, 4, 8), null);
});

test("containRect preserves aspect and fits the box", () => {
  const r = PM.containRect(400, 200, 100, 100);
  assert.deepEqual([r.w, r.h], [100, 50]);
  const up = PM.containRect(50, 100, 300, 300);
  assert.deepEqual([up.w, up.h], [150, 300], "small cutouts scale up to a consistent size");
  assert.equal(PM.containRect(0, 10, 100, 100).scale, 0);
});

test("placeContain centres the product and honours the padding margin", () => {
  const p = PM.placeContain(100, 100, 2000, 2000, 0.1);
  assert.equal(p.w, 1600, "10% of 2000 clear on each side");
  assert.equal(p.h, 1600);
  assert.equal(p.x, 200);
  assert.equal(p.y, 200);

  const wide = PM.placeContain(300, 100, 1920, 1080, 0.08);
  assert.ok(Math.abs(wide.w / wide.h - 3) < 1e-9, "aspect ratio survives");
  assert.ok(Math.abs(wide.x - (1920 - wide.w) / 2) < 1e-9, "horizontally centred");
  assert.ok(wide.w <= 1920 - 2 * 0.08 * 1080 + 1e-9, "inside the margin");
});

test("placeContain clamps a nonsense padding instead of inverting the frame", () => {
  const p = PM.placeContain(100, 100, 1000, 1000, 5);
  assert.ok(p.w > 0 && p.w <= 100, "padding capped at 45%");
});

test("coverRect crops to the target aspect, centred", () => {
  const c = PM.coverRect(4000, 3000, 2000, 2000);
  assert.deepEqual(c, { x: 500, y: 0, w: 3000, h: 3000 });
  const tall = PM.coverRect(1000, 2000, 1920, 1080);
  assert.ok(Math.abs(tall.w / tall.h - 1920 / 1080) < 1e-9);
  assert.equal(tall.x, 0);
  assert.ok(tall.y > 0 && tall.y + tall.h <= 2000 + 1e-9);
});

test("pxPerMm rejects impossible measurements", () => {
  assert.equal(PM.pxPerMm(500, 100), 5);
  assert.equal(PM.pxPerMm(500, 0), 0);
  assert.equal(PM.pxPerMm(500, -20), 0);
  assert.equal(PM.pxPerMm(500, NaN), 0);
});

test("niceScaleLength returns ruler-friendly lengths", () => {
  assert.equal(PM.niceScaleLength(37), 20);
  assert.equal(PM.niceScaleLength(60), 50);
  assert.equal(PM.niceScaleLength(9), 5);
  assert.equal(PM.niceScaleLength(1), 1);
  assert.equal(PM.niceScaleLength(499), 200);
  assert.equal(PM.niceScaleLength(1000), 1000);
  assert.equal(PM.niceScaleLength(0.4), 0, "under a millimetre: no bar");
});

test("formatMm switches to centimetres on round tens", () => {
  assert.equal(PM.formatMm(5), "5 mm");
  assert.equal(PM.formatMm(50), "5 cm");
  assert.equal(PM.formatMm(100), "10 cm");
  assert.equal(PM.formatMm(25), "25 mm");
  assert.equal(PM.formatMm(0), "");
});

test("scaleBar sizes a bar against the rendered product", () => {
  // 500 px of frame covers 100 mm of pot => 5 px/mm; a 2000 px frame allows 700 px.
  const bar = PM.scaleBar(500, 100, 2000, 0.35);
  assert.equal(bar.mm, 100);
  assert.equal(bar.px, 500);
  assert.equal(bar.label, "10 cm");
  assert.ok(bar.px <= 0.35 * 2000);
  assert.equal(PM.scaleBar(500, 0, 2000), null, "no stated width, no bar");
  assert.equal(PM.scaleBar(0, 100, 2000), null);
});

test("export presets carry the aspect ratios they claim", () => {
  assert.equal(PM.presetById("square").w, PM.presetById("square").h);
  assert.ok(Math.abs(PM.presetById("portrait").w / PM.presetById("portrait").h - 4 / 5) < 1e-9);
  assert.ok(Math.abs(PM.presetById("wide").w / PM.presetById("wide").h - 16 / 9) < 1e-9);
  assert.equal(PM.presetById("nope"), null);
});
