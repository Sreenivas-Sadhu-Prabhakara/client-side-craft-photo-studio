/* Client-side craft photo studio — canvas and DOM glue.
   The image maths lives in photomath.js; this file only moves pixels between a
   File, a canvas and the user's downloads folder. There is no fetch, no
   XMLHttpRequest and no form post anywhere in this tool, and the page's CSP
   (connect-src 'none') blocks them even if one were added by mistake. */
(function () {
  "use strict";

  var PM = window.PhotoMath;
  var MAX_EDGE = 2000;   // longest edge kept; also the largest export dimension
  var MAX_PHOTOS = 12;   // every photo stays in this tab's memory
  var FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

  var state = {
    photos: [], sel: -1,
    mode: "cut", tolerance: 14, feather: 2,
    bg: "#ffffff", pad: 0.08, shadow: true,
    scale: false, realMm: 120,
    preview: "square", sizes: { square: true, portrait: true, wide: false },
    format: "image/jpeg", busy: false
  };

  function $(id) { return document.getElementById(id); }

  function canvasOf(w, h) {
    var c = document.createElement("canvas");
    c.width = w; c.height = h;
    return c;
  }

  function say(msg, bad) {
    var s = $("status");
    s.textContent = msg || "";
    s.classList.toggle("bad", !!bad);
  }

  /* Perceived brightness, to decide whether the scale bar is drawn dark or light. */
  function luminance(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
    if (!m) return 255;
    var v = parseInt(m[1], 16);
    return 0.2126 * ((v >> 16) & 255) + 0.7152 * ((v >> 8) & 255) + 0.0722 * (v & 255);
  }

  /* ---------- loading ---------- */

  function loadPhoto(file) {
    // imageOrientation: phone photos carry EXIF rotation; without this a portrait
    // shot comes in on its side and every crop is wrong.
    return createImageBitmap(file, { imageOrientation: "from-image" }).then(function (bmp) {
      var k = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
      var w = Math.max(1, Math.round(bmp.width * k));
      var h = Math.max(1, Math.round(bmp.height * k));
      var c = canvasOf(w, h);
      var cx = c.getContext("2d", { willReadFrequently: true });
      cx.drawImage(bmp, 0, 0, w, h);
      if (bmp.close) bmp.close();
      return { name: file.name, w: w, h: h, src: c, data: cx.getImageData(0, 0, w, h), cut: null, key: "", bounds: null };
    });
  }

  function addFiles(fileList) {
    var files = [];
    for (var i = 0; i < fileList.length; i++) {
      if (String(fileList[i].type).indexOf("image/") === 0) files.push(fileList[i]);
    }
    if (!files.length) { say("Those files are not images.", true); return; }

    var room = MAX_PHOTOS - state.photos.length;
    if (room <= 0) { say("That is the 12-photo limit — remove one before adding more.", true); return; }
    var dropped = files.length - room;
    if (dropped > 0) files = files.slice(0, room);

    say("Reading " + files.length + " photo" + (files.length === 1 ? "" : "s") + "…");
    var chain = Promise.resolve();
    var failed = [];
    files.forEach(function (f) {
      chain = chain.then(function () {
        return loadPhoto(f).then(function (p) {
          state.photos.push(p);
        }, function () {
          failed.push(f.name);
        });
      });
    });
    chain.then(function () {
      if (state.sel < 0 && state.photos.length) state.sel = 0;
      paintList();
      schedule(0);
      if (failed.length) say("Could not read: " + failed.join(", ") + ". The browser does not recognise those as images.", true);
      else if (dropped > 0) say("Loaded " + files.length + "; " + dropped + " skipped at the 12-photo limit.", true);
      else say(state.photos.length + " photo" + (state.photos.length === 1 ? "" : "s") + " ready — nothing was uploaded.");
    });
  }

  /* ---------- cutout ---------- */

  function ensureCut(p) {
    var key = state.tolerance + ":" + state.feather;
    if (p.cut && p.key === key) return;
    var mask = PM.backgroundMask(p.data.data, p.w, p.h, { tolerance: state.tolerance });
    var alpha = PM.featherAlpha(mask, p.w, p.h, state.feather);
    var out = new ImageData(p.w, p.h);
    var src = p.data.data, dst = out.data;
    for (var i = 0, n = p.w * p.h; i < n; i++) {
      var j = i * 4;
      dst[j] = src[j]; dst[j + 1] = src[j + 1]; dst[j + 2] = src[j + 2]; dst[j + 3] = alpha[i];
    }
    var c = canvasOf(p.w, p.h);
    c.getContext("2d").putImageData(out, 0, 0);
    p.cut = c;
    p.key = key;
    p.bounds = PM.trimBounds(alpha, p.w, p.h, 8);
  }

  /* ---------- drawing ---------- */

  function drawShadow(ctx, place) {
    var ry = Math.max(2, place.h * 0.035);
    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.filter = "blur(" + Math.max(2, Math.round(ry * 0.9)) + "px)";
    ctx.fillStyle = "#000";
    ctx.beginPath();
    ctx.ellipse(place.x + place.w / 2, place.y + place.h - ry * 0.3, place.w * 0.45, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawScaleBar(ctx, W, H, productPxW) {
    var bar = PM.scaleBar(productPxW, state.realMm, W, 0.35);
    if (!bar) return;
    var pad = Math.max(14, Math.min(W, H) * 0.045);
    var fs = Math.max(12, Math.round(Math.min(W, H) * 0.028));
    var ink = luminance(state.bg) > 140 ? "#17161a" : "#f3f1ef";
    var y = H - pad, x = pad, tick = fs * 0.42;
    ctx.save();
    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    ctx.lineWidth = Math.max(2, Math.round(Math.min(W, H) * 0.004));
    ctx.beginPath();
    ctx.moveTo(x, y); ctx.lineTo(x + bar.px, y);
    ctx.moveTo(x, y - tick); ctx.lineTo(x, y + tick);
    ctx.moveTo(x + bar.px, y - tick); ctx.lineTo(x + bar.px, y + tick);
    ctx.stroke();
    ctx.font = "600 " + fs + "px " + FONT;
    ctx.textBaseline = "alphabetic";
    ctx.fillText(bar.label, x, y - tick - fs * 0.35);
    ctx.restore();
  }

  /* Paint one photo at one frame size. Returns a warning string, or null. */
  function drawInto(ctx, W, H, p) {
    ctx.save();
    ctx.fillStyle = state.bg;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
    if (!p) return null;
    ctx.imageSmoothingQuality = "high";

    if (state.mode === "keep") {
      var c = PM.coverRect(p.w, p.h, W, H);
      ctx.drawImage(p.src, c.x, c.y, c.w, c.h, 0, 0, W, H);
      return null;
    }

    ensureCut(p);
    if (!p.bounds) return "The whole photo was read as backdrop — lower the tolerance.";
    var place = PM.placeContain(p.bounds.w, p.bounds.h, W, H, state.pad);
    if (state.shadow) drawShadow(ctx, place);
    ctx.drawImage(p.cut, p.bounds.x, p.bounds.y, p.bounds.w, p.bounds.h, place.x, place.y, place.w, place.h);
    if (state.scale) drawScaleBar(ctx, W, H, place.w);
    return null;
  }

  /* ---------- preview ---------- */

  var timer = null;
  function schedule(ms) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(function () { timer = null; paintPreview(); }, ms || 0);
  }

  function paintPreview() {
    var pr = PM.presetById(state.preview) || PM.PRESETS[0];
    var cv = $("preview");
    cv.width = pr.w;
    cv.height = pr.h;
    var p = state.photos[state.sel] || null;
    var warn = drawInto(cv.getContext("2d"), pr.w, pr.h, p);
    cv.classList.toggle("live", !!p);
    document.querySelector(".stage").classList.toggle("has-photo", !!p);
    $("export-one").disabled = !p || state.busy;
    $("export-all").disabled = !state.photos.length || state.busy;
    if (warn) say(warn, true);
  }

  /* Small contain-fitted thumbnail for the photo list. */
  function thumb(p) {
    var size = 92;
    var c = canvasOf(size, size);
    var cx = c.getContext("2d");
    var fit = PM.containRect(p.w, p.h, size, size);
    cx.drawImage(p.src, (size - fit.w) / 2, (size - fit.h) / 2, fit.w, fit.h);
    return c;
  }

  function paintList() {
    var ul = $("shots");
    ul.textContent = "";
    state.photos.forEach(function (p, idx) {
      var li = document.createElement("li");
      if (idx === state.sel) li.className = "on";
      li.appendChild(thumb(p));

      var pick = document.createElement("button");
      pick.type = "button";
      pick.className = "pick";
      var b = document.createElement("b");
      b.textContent = p.name;
      var dim = document.createElement("span");
      dim.textContent = p.w + " × " + p.h;
      pick.appendChild(b);
      pick.appendChild(dim);
      pick.addEventListener("click", function () { state.sel = idx; paintList(); schedule(0); });
      li.appendChild(pick);

      var kill = document.createElement("button");
      kill.type = "button";
      kill.className = "kill";
      kill.textContent = "×";
      kill.setAttribute("aria-label", "Remove " + p.name);
      kill.addEventListener("click", function () {
        state.photos.splice(idx, 1);
        if (state.sel >= state.photos.length) state.sel = state.photos.length - 1;
        paintList();
        schedule(0);
        say(state.photos.length ? state.photos.length + " photo(s) loaded." : "");
      });
      li.appendChild(kill);
      ul.appendChild(li);
    });
    $("empty").hidden = state.photos.length > 0;
  }

  /* ---------- export ---------- */

  function toBlob(cv, type) {
    return new Promise(function (resolve) {
      cv.toBlob(function (b) { resolve(b); }, type, type === "image/jpeg" ? 0.92 : undefined);
    });
  }

  function saveBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function baseName(name) {
    return String(name).replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "photo";
  }

  function busy(on) {
    state.busy = on;
    $("export-one").disabled = on || state.sel < 0;
    $("export-all").disabled = on || !state.photos.length;
  }

  function exportPhotos(list) {
    var sizes = PM.PRESETS.filter(function (pr) { return state.sizes[pr.id]; });
    if (!list.length) { say("Load a photo first.", true); return; }
    if (!sizes.length) { say("Pick at least one export size.", true); return; }
    var ext = state.format === "image/png" ? "png" : "jpg";
    var total = list.length * sizes.length;
    var done = 0;
    busy(true);
    say("Rendering " + total + " file" + (total === 1 ? "" : "s") + "…");

    var chain = Promise.resolve();
    list.forEach(function (p) {
      sizes.forEach(function (pr) {
        chain = chain.then(function () {
          var cv = canvasOf(pr.w, pr.h);
          drawInto(cv.getContext("2d"), pr.w, pr.h, p);
          return toBlob(cv, state.format).then(function (blob) {
            if (!blob) throw new Error("encode failed");
            saveBlob(blob, baseName(p.name) + "-" + pr.id + "." + ext);
            done++;
            say("Saved " + done + " of " + total + "…");
            // A burst of downloads gets throttled; space them out.
            return new Promise(function (r) { setTimeout(r, 220); });
          });
        });
      });
    });
    chain.then(function () {
      busy(false);
      say("Saved " + done + " file" + (done === 1 ? "" : "s") + " to your downloads folder. Nothing was uploaded.");
    }, function () {
      busy(false);
      say("The browser could not encode the images after " + done + " file(s).", true);
    });
  }

  /* ---------- wiring ---------- */

  function segGroup(selector, attr, apply) {
    var btns = document.querySelectorAll(selector);
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener("click", (function (node) {
        return function () {
          for (var j = 0; j < btns.length; j++) btns[j].setAttribute("aria-pressed", btns[j] === node ? "true" : "false");
          apply(node.getAttribute(attr));
        };
      })(btns[i]));
    }
  }

  function rangeField(id, apply, delay) {
    var input = $(id), out = $(id + "-out");
    input.addEventListener("input", function () {
      if (out) out.textContent = input.value;
      apply(parseFloat(input.value));
      schedule(delay);
    });
  }

  function init() {
    // Export size checkboxes and preview tabs, both from the one preset list.
    var box = $("presets"), tabs = $("previewtabs");
    PM.PRESETS.forEach(function (pr, i) {
      var lab = document.createElement("label");
      var cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = !!state.sizes[pr.id];
      cb.addEventListener("change", function () { state.sizes[pr.id] = cb.checked; });
      var txt = document.createElement("span");
      txt.textContent = pr.label + " · " + pr.w + "×" + pr.h;
      var em = document.createElement("em");
      em.textContent = pr.note;
      lab.appendChild(cb); lab.appendChild(txt); lab.appendChild(em);
      box.appendChild(lab);

      var t = document.createElement("button");
      t.type = "button";
      t.textContent = pr.label;
      t.setAttribute("aria-pressed", i === 0 ? "true" : "false");
      t.addEventListener("click", function () {
        var all = tabs.querySelectorAll("button");
        for (var j = 0; j < all.length; j++) all[j].setAttribute("aria-pressed", all[j] === t ? "true" : "false");
        state.preview = pr.id;
        schedule(0);
      });
      tabs.appendChild(t);
    });

    $("files").addEventListener("change", function (e) {
      addFiles(e.target.files);
      e.target.value = ""; // so the same file can be picked again after removing it
    });

    var drop = $("drop");
    ["dragenter", "dragover"].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add("over"); });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove("over"); });
    });
    drop.addEventListener("drop", function (e) {
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
    });

    segGroup("[data-mode]", "data-mode", function (v) {
      state.mode = v;
      var cutOnly = v === "cut";
      $("cutopts").hidden = !cutOnly;
      // The scale bar is measured off the cutout's bounding box, so it cannot be
      // drawn on an uncropped photo — say so instead of silently doing nothing.
      $("usescale").disabled = !cutOnly;
      $("realmm").disabled = !cutOnly;
      if (!cutOnly) say("Keeping the photo as shot: it is only cropped and resized, so no cutout and no scale bar.");
      schedule(0);
    });

    segGroup(".sw", "data-bg", function (v) {
      state.bg = v;
      $("bgcustom").value = v;
      schedule(0);
    });
    $("bgcustom").addEventListener("input", function () {
      state.bg = $("bgcustom").value;
      var sws = document.querySelectorAll(".sw");
      for (var i = 0; i < sws.length; i++) sws[i].setAttribute("aria-pressed", "false");
      schedule(0);
    });

    // The two cutout sliders rebuild the mask, so they wait for a pause in dragging.
    rangeField("tolerance", function (v) { state.tolerance = v; }, 140);
    rangeField("feather", function (v) { state.feather = v; }, 140);
    rangeField("pad", function (v) { state.pad = v / 100; }, 0);

    $("shadow").addEventListener("change", function () { state.shadow = $("shadow").checked; schedule(0); });
    $("usescale").addEventListener("change", function () { state.scale = $("usescale").checked; schedule(0); });
    $("realmm").addEventListener("input", function () {
      state.realMm = parseFloat($("realmm").value) || 0;
      schedule(0);
    });
    $("format").addEventListener("change", function () { state.format = $("format").value; });

    $("export-one").addEventListener("click", function () {
      var p = state.photos[state.sel];
      exportPhotos(p ? [p] : []);
    });
    $("export-all").addEventListener("click", function () { exportPhotos(state.photos.slice()); });

    paintList();
    paintPreview();
  }

  init();
})();
