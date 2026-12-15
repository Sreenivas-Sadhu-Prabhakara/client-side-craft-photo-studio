/* Client-side craft photo studio — pure image maths.
   No DOM, no canvas, no network: plain arrays and numbers only, so the same code
   runs in the browser and under `node --test`. Loaded as a classic script
   (window.PhotoMath) or required from Node. */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PhotoMath = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* Largest possible Euclidean distance between two 8-bit RGB colours. */
  var MAX_DIST = Math.sqrt(3 * 255 * 255);

  function clamp(v, lo, hi) {
    v = Number(v);
    if (!isFinite(v)) return lo;
    return v < lo ? lo : v > hi ? hi : v;
  }

  /* Export sizes. Square = marketplace main image; the taller/wider ones are the
     "lifestyle" crops social feeds and shop banners expect. */
  var PRESETS = [
    { id: "square", label: "Square 1:1", w: 2000, h: 2000, note: "marketplace main image" },
    { id: "portrait", label: "Portrait 4:5", w: 1600, h: 2000, note: "feed / lifestyle" },
    { id: "wide", label: "Wide 16:9", w: 1920, h: 1080, note: "shop banner / cover" }
  ];

  function presetById(id) {
    for (var i = 0; i < PRESETS.length; i++) if (PRESETS[i].id === id) return PRESETS[i];
    return null;
  }

  /* ---------- background detection ---------- */

  /* Per-channel median of one rectangular block of an RGBA buffer. */
  function blockMedian(data, w, h, x0, y0, bw, bh) {
    var rs = [], gs = [], bs = [];
    var x1 = Math.min(w, x0 + bw), y1 = Math.min(h, y0 + bh);
    for (var y = Math.max(0, y0); y < y1; y++) {
      for (var x = Math.max(0, x0); x < x1; x++) {
        var i = (y * w + x) * 4;
        rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]);
      }
    }
    if (!rs.length) return null;
    function med(a) { a.sort(function (p, q) { return p - q; }); return a[a.length >> 1]; }
    return [med(rs), med(gs), med(bs)];
  }

  /* Reference colours for "this is backdrop": the median of each corner block.
     Four refs instead of one global median so a vignetted or gently graded
     backdrop (bright near the window, darker at the far corner) still matches. */
  function backgroundRefs(data, w, h, band) {
    band = Math.max(2, Math.round(band || Math.max(2, Math.min(w, h) * 0.06)));
    var corners = [[0, 0], [w - band, 0], [0, h - band], [w - band, h - band]];
    var refs = [];
    for (var c = 0; c < corners.length; c++) {
      var m = blockMedian(data, w, h, corners[c][0], corners[c][1], band, band);
      if (!m) continue;
      var dup = false;
      for (var r = 0; r < refs.length; r++) {
        if (colorDistance(refs[r], m) < 6) { dup = true; break; }
      }
      if (!dup) refs.push(m);
    }
    return refs;
  }

  function colorDistance(a, b) {
    var dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
    return Math.sqrt(dr * dr + dg * dg + db * db);
  }

  /* Flood fill inward from the frame edges: a pixel is backdrop only if it both
     looks like a reference colour AND is connected to the border. That
     connectivity rule is what keeps a white highlight inside a pot, or the holes
     in a woven basket's weave, from being punched out of the product. */
  function backgroundMask(data, w, h, opts) {
    opts = opts || {};
    var tol = clamp(opts.tolerance === undefined ? 14 : opts.tolerance, 0, 100);
    var refs = opts.refs || backgroundRefs(data, w, h, opts.band);
    var mask = new Uint8Array(w * h);
    if (!refs.length || w <= 0 || h <= 0) return mask;

    var maxDist = (tol / 100) * MAX_DIST;
    var maxSq = maxDist * maxDist; // compare squared distances: same test, no sqrt per pixel
    var nref = refs.length;
    var rr = new Float64Array(nref), rg = new Float64Array(nref), rb = new Float64Array(nref);
    for (var k = 0; k < nref; k++) { rr[k] = refs[k][0]; rg[k] = refs[k][1]; rb[k] = refs[k][2]; }

    function isBg(px) {
      var i = px * 4, r = data[i], g = data[i + 1], b = data[i + 2];
      for (var j = 0; j < nref; j++) {
        var dr = r - rr[j], dg = g - rg[j], db = b - rb[j];
        if (dr * dr + dg * dg + db * db <= maxSq) return true;
      }
      return false;
    }

    var queue = new Int32Array(w * h);
    var head = 0, tail = 0;
    function seed(px) {
      if (mask[px]) return;
      if (!isBg(px)) return;
      mask[px] = 255;
      queue[tail++] = px;
    }
    for (var x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
    for (var y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }

    while (head < tail) {
      var p = queue[head++];
      var py = (p / w) | 0, px2 = p - py * w;
      if (px2 > 0) seed(p - 1);
      if (px2 < w - 1) seed(p + 1);
      if (py > 0) seed(p - w);
      if (py < h - 1) seed(p + w);
    }
    return mask;
  }

  /* ---------- edge softening ---------- */

  /* Separable box blur over a single-channel buffer. Returns a new Float32Array. */
  function boxBlur(src, w, h, radius) {
    radius = Math.max(0, Math.round(radius || 0));
    var out = new Float32Array(src.length);
    if (radius === 0) { out.set(src); return out; }
    var tmp = new Float32Array(src.length);
    var span = radius * 2 + 1, x, y, i, sum;
    function ci(v, hi) { return v < 0 ? 0 : v > hi ? hi : v; } // edge-clamped index, hot loop
    for (y = 0; y < h; y++) {
      sum = 0;
      for (i = -radius; i <= radius; i++) sum += src[y * w + ci(i, w - 1)];
      for (x = 0; x < w; x++) {
        tmp[y * w + x] = sum / span;
        sum -= src[y * w + ci(x - radius, w - 1)];
        sum += src[y * w + ci(x + radius + 1, w - 1)];
      }
    }
    for (x = 0; x < w; x++) {
      sum = 0;
      for (i = -radius; i <= radius; i++) sum += tmp[ci(i, h - 1) * w + x];
      for (y = 0; y < h; y++) {
        out[y * w + x] = sum / span;
        sum -= tmp[ci(y - radius, h - 1) * w + x];
        sum += tmp[ci(y + radius + 1, h - 1) * w + x];
      }
    }
    return out;
  }

  /* Backdrop mask -> product alpha. Blurring the mask before inverting gives the
     cutout a soft edge, which is what stops a hand-shot photo looking like it was
     cut out with scissors. radius 0 = hard edge. */
  function featherAlpha(mask, w, h, radius) {
    var blurred = boxBlur(mask, w, h, radius);
    var alpha = new Uint8ClampedArray(mask.length);
    for (var i = 0; i < mask.length; i++) alpha[i] = 255 - blurred[i];
    return alpha;
  }

  /* ---------- geometry ---------- */

  /* Tight box around everything at least `threshold` opaque. null when nothing is. */
  function trimBounds(alpha, w, h, threshold) {
    threshold = threshold === undefined ? 8 : threshold;
    var minX = w, minY = h, maxX = -1, maxY = -1;
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        if (alpha[y * w + x] >= threshold) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return null;
    return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  }

  /* Largest size with the source aspect ratio that fits inside the box. */
  function containRect(srcW, srcH, boxW, boxH) {
    if (srcW <= 0 || srcH <= 0 || boxW <= 0 || boxH <= 0) return { w: 0, h: 0, scale: 0 };
    var scale = Math.min(boxW / srcW, boxH / srcH);
    return { w: srcW * scale, h: srcH * scale, scale: scale };
  }

  /* Where the product sits on the backdrop: centred, with a margin of
     padFrac × the shorter canvas side kept clear on every side. Consistent
     padding across a batch is what makes a shop's grid look like one shop. */
  function placeContain(srcW, srcH, canvasW, canvasH, padFrac) {
    var pad = clamp(padFrac === undefined ? 0.08 : padFrac, 0, 0.45) * Math.min(canvasW, canvasH);
    var boxW = canvasW - pad * 2, boxH = canvasH - pad * 2;
    var fit = containRect(srcW, srcH, boxW, boxH);
    return {
      x: (canvasW - fit.w) / 2,
      y: (canvasH - fit.h) / 2,
      w: fit.w,
      h: fit.h,
      scale: fit.scale
    };
  }

  /* Source rectangle to crop so the photo fills a target frame without stretching
     (used when the artisan keeps the original background instead of a backdrop). */
  function coverRect(srcW, srcH, targetW, targetH) {
    if (srcW <= 0 || srcH <= 0 || targetW <= 0 || targetH <= 0) return { x: 0, y: 0, w: 0, h: 0 };
    var targetAspect = targetW / targetH;
    var w = srcW, h = srcH;
    if (srcW / srcH > targetAspect) w = srcH * targetAspect;
    else h = srcW / targetAspect;
    return { x: (srcW - w) / 2, y: (srcH - h) / 2, w: w, h: h };
  }

  /* ---------- scale reference ---------- */

  function pxPerMm(objectPxW, objectRealMm) {
    objectPxW = Number(objectPxW); objectRealMm = Number(objectRealMm);
    if (!isFinite(objectPxW) || !isFinite(objectRealMm)) return 0;
    if (objectPxW <= 0 || objectRealMm <= 0) return 0;
    return objectPxW / objectRealMm;
  }

  /* Largest 1 / 2 / 5 × 10^n value not exceeding maxMm — the lengths people read
     off a ruler without thinking. */
  function niceScaleLength(maxMm) {
    maxMm = Number(maxMm);
    if (!isFinite(maxMm) || maxMm < 1) return 0;
    var pow = Math.pow(10, Math.floor(Math.log(maxMm) / Math.LN10));
    // 10 heads the list because floor(log10) can land a decade low (log10(1000)
    // computes as 2.999…); 10 x pow is still a 1-2-5 value, so the test is safe.
    var steps = [10, 5, 2, 1];
    for (var i = 0; i < steps.length; i++) {
      if (steps[i] * pow <= maxMm + 1e-9) return steps[i] * pow;
    }
    return pow;
  }

  function formatMm(mm) {
    if (!(mm > 0)) return "";
    if (mm >= 10 && mm % 10 === 0) return (mm / 10) + " cm";
    return mm + " mm";
  }

  /* Scale bar for a product of known real width, drawn against the rendered
     product. maxFrac caps the bar at a fraction of the frame width. */
  function scaleBar(objectPxW, objectRealMm, canvasW, maxFrac) {
    var ppm = pxPerMm(objectPxW, objectRealMm);
    if (!ppm || !(canvasW > 0)) return null;
    var maxPx = clamp(maxFrac === undefined ? 0.35 : maxFrac, 0.05, 1) * canvasW;
    var mm = niceScaleLength(maxPx / ppm);
    if (!mm) return null;
    return { mm: mm, px: mm * ppm, pxPerMm: ppm, label: formatMm(mm) };
  }

  return {
    MAX_DIST: MAX_DIST,
    PRESETS: PRESETS,
    presetById: presetById,
    clamp: clamp,
    colorDistance: colorDistance,
    blockMedian: blockMedian,
    backgroundRefs: backgroundRefs,
    backgroundMask: backgroundMask,
    boxBlur: boxBlur,
    featherAlpha: featherAlpha,
    trimBounds: trimBounds,
    containRect: containRect,
    placeContain: placeContain,
    coverRect: coverRect,
    pxPerMm: pxPerMm,
    niceScaleLength: niceScaleLength,
    formatMm: formatMm,
    scaleBar: scaleBar
  };
});
