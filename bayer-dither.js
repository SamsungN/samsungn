/* bayer-dither.js — unified Bayer ordered-dithering engine and canvas artwork across the site.
   Load AFTER theme.js, trout.js (if present), and sin-wave.js:
     <script src="bayer-dither.js"></script>

   Contains:
     1. Shared Bayer matrix & color utilities (exposed as window.bayerDither for future art)
     2. Footer procedural sideways trout:
        - Theme toggle on index.html (#themeToggle / #theme-trout-dither):
          Day = faces right, Night = faces left; hover shifts blue + shivers; click runs a
          real-time directional flip shiver wave, toggles theme, then returns to grey.
        - Home link on subpages (a[data-trout-home]):
          Faces left (pointing back); hover shifts blue + shivers; click runs a nose-to-tail
          shiver wave, then navigates to href (index.html).
     3. CAD V3 dithered figures (#fph-logo-dither on index.html, #cad-dither on fishing-pole-holder.html)
     4. Background swimming trout (replaces bg-trout.js on every page with <canvas id="wave">)
*/
(function () {
  'use strict';

  var PI = Math.PI;
  var TAU = PI * 2;
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function ss(x) { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); }
  function rand(a, b) { return a + Math.random() * (b - a); }

  /* ==================================================================
     1. SHARED BAYER ENGINE
     ================================================================== */
  var rankCache = {};

  // Bayer threshold matrix for an n x n cell, as ranks 0 .. n*n-1 (row-major)
  function bayerRanks(n) {
    if (rankCache[n]) return rankCache[n];
    var s = 1, m = [[0]], x, y, size, add = [[0, 2], [3, 1]];
    while (s < n) s *= 2;
    for (size = 1; size < s; size *= 2) {
      var m2 = [];
      for (y = 0; y < size * 2; y++) {
        m2.push([]);
        for (x = 0; x < size * 2; x++) {
          m2[y].push(4 * m[y % size][x % size] + add[Math.floor(y / size)][Math.floor(x / size)]);
        }
      }
      m = m2;
    }
    var list = [];
    for (y = 0; y < n; y++) for (x = 0; x < n; x++) list.push({ i: y * n + x, v: m[y][x] });
    list.sort(function (a, b) { return a.v - b.v; });
    var out = new Array(n * n);
    for (var r = 0; r < list.length; r++) out[list[r].i] = r;
    rankCache[n] = out;
    return out;
  }

  function themeColor(key, fallback) {
    if (window.siteTheme && window.siteTheme.color) return window.siteTheme.color(key);
    return fallback || [154, 154, 150];
  }

  function themeRGB(key, fallback) {
    if (window.siteTheme && window.siteTheme.rgb) return 'rgb(' + window.siteTheme.rgb(key) + ')';
    return fallback || '#dcd9d0';
  }

  window.bayerDither = {
    bayerRanks: bayerRanks
  };

  /* ==================================================================
     2. FOOTER PROCEDURAL SIDEWAYS TROUT (THEME TOGGLE & HOME LINK)
        Shared geometry and Bayer dithering pipeline for both:
        - mode === 'theme'  (#themeToggle on index.html)
        - mode === 'home'   (a[data-trout-home] on subpages)
     ================================================================== */
  var FOOTER_TROUT = {
    TILE_SIZE: 3,
    TILE_DOT: 1,
    TILE_ALPHA_CUT: 23,
    HOVER_SHIVER_MS: 380,  // nose-to-tail hover shiver duration
    FLIP_SHIVER_MS: 560,   // real-time directional flip wave duration (theme mode)
    NAV_SHIVER_MS: 420,    // nose-to-tail shiver before navigating home (home mode)
    BAND_HALF: 0.26,       // half-width of the active shiver wave band (0..1)
    SHUFFLE_MS: 36,        // how rapidly dots re-randomize inside the wave
    HOVER_MS: 180,         // smooth grey <-> blue hover tint duration
    RESET_GREY_MS: 500    // wait after theme flip before returning to grey
  };

  var ftN = Math.max(1, Math.floor(FOOTER_TROUT.TILE_SIZE / FOOTER_TROUT.TILE_DOT));
  var ftN2 = ftN * ftN;
  var ftRanks = bayerRanks(ftN);

  // Deterministic pseudo-random shuffle of 0..ftN2-1
  function shuffledSlots(seed) {
    var arr = [];
    for (var i = 0; i < ftN2; i++) arr.push(i);
    var s = seed >>> 0;
    for (var j = ftN2 - 1; j > 0; j--) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      var k = s % (j + 1);
      var tmp = arr[j]; arr[j] = arr[k]; arr[k] = tmp;
    }
    return arr;
  }

  // Side-profile trout dorsal & ventral curves (u = 0 snout .. 0.83 caudal peduncle)
  function dorsalV(u) {
    if (u <= 0) return -0.008;
    if (u <= 0.35) {
      var t = u / 0.35;
      return -(0.012 + 0.098 * Math.pow(Math.sin(t * PI / 2), 0.76));
    }
    var t2 = Math.min(1, (u - 0.35) / (0.83 - 0.35));
    return -(0.036 + 0.074 * Math.pow(Math.cos(t2 * PI / 2), 1.18));
  }

  function ventralV(u) {
    if (u <= 0) return 0.012;
    if (u <= 0.42) {
      var t = u / 0.42;
      return 0.016 + 0.096 * Math.pow(Math.sin(t * PI / 2), 0.80);
    }
    var t2 = Math.min(1, (u - 0.42) / (0.83 - 0.42));
    return 0.035 + 0.077 * Math.pow(Math.cos(t2 * PI / 2), 1.28);
  }

  function ftShade(d) {
    var v = Math.round(clamp(d, 0, 1) * 255);
    return 'rgb(' + v + ',' + v + ',' + v + ')';
  }

  function ftFillPoly(g, pts, d) {
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.closePath();
    g.fillStyle = ftShade(d);
    g.fill();
  }

  function ftStrokeLine(g, pts, d, lw) {
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    g.strokeStyle = ftShade(d);
    g.lineWidth = lw;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.stroke();
  }

  function rasterizeSideTrout(w, h, wc, hc, faceRight) {
    var S = 4;   // 4x oversample for crisp fin/body geometry before tile quantization
    var raw = document.createElement('canvas');
    raw.width = w * S;
    raw.height = h * S;
    var g = raw.getContext('2d');

    var padX = 3;
    var L = w - padX * 2;
    var cyMid = h * 0.51;

    function pt(u, v) {
      var x = faceRight ? (padX + L * (1 - u)) : (padX + L * u);
      var y = cyMid + L * v;
      return [x * S, y * S];
    }

    // 1. Fins (drawn behind body)
    // Dorsal fin
    ftFillPoly(g, [
      pt(0.39, dorsalV(0.39) + 0.01),
      pt(0.45, dorsalV(0.41) - 0.076),
      pt(0.555, dorsalV(0.51) - 0.062),
      pt(0.575, dorsalV(0.56) - 0.010),
      pt(0.54, dorsalV(0.54) + 0.012)
    ], 0.60);

    // Adipose fin (signature trout anatomy between dorsal and tail)
    ftFillPoly(g, [
      pt(0.71, dorsalV(0.71) + 0.008),
      pt(0.745, dorsalV(0.73) - 0.036),
      pt(0.79, dorsalV(0.77) - 0.026),
      pt(0.78, dorsalV(0.78) + 0.006)
    ], 0.70);

    // Caudal (tail) fin: broad subtly forked trout tail
    ftFillPoly(g, [
      pt(0.80, dorsalV(0.81) + 0.005),
      pt(0.995, -0.118),
      pt(0.985, -0.065),
      pt(0.942, 0.0),
      pt(0.985, 0.065),
      pt(0.995, 0.118),
      pt(0.80, ventralV(0.81) - 0.005)
    ], 0.62);
    ftFillPoly(g, [
      pt(0.81, dorsalV(0.82) + 0.008),
      pt(0.955, -0.082),
      pt(0.915, 0.0),
      pt(0.955, 0.082),
      pt(0.81, ventralV(0.82) - 0.008)
    ], 0.76);

    // Anal fin
    ftFillPoly(g, [
      pt(0.65, ventralV(0.65) - 0.008),
      pt(0.71, ventralV(0.69) + 0.056),
      pt(0.775, ventralV(0.75) + 0.044),
      pt(0.76, ventralV(0.76) - 0.006)
    ], 0.56);

    // Pelvic fin
    ftFillPoly(g, [
      pt(0.47, ventralV(0.47) - 0.01),
      pt(0.525, ventralV(0.51) + 0.050),
      pt(0.575, ventralV(0.55) + 0.036),
      pt(0.545, ventralV(0.545) - 0.01)
    ], 0.54);

    // Pectoral fin (tucked behind gill cover)
    ftFillPoly(g, [
      pt(0.215, ventralV(0.215) - 0.018),
      pt(0.285, ventralV(0.265) + 0.056),
      pt(0.345, ventralV(0.305) + 0.036),
      pt(0.295, ventralV(0.295) - 0.012)
    ], 0.60);

    // 2. Layered body shading (airy belly -> mid flank -> dense dorsal back)
    var K = 44;
    function bandPoly(topF, botF) {
      var pts = [], i, u, dv, vv;
      for (i = 0; i <= K; i++) {
        u = 0.83 * i / K; dv = dorsalV(u); vv = ventralV(u);
        pts.push(pt(u, dv + (vv - dv) * topF));
      }
      for (i = K; i >= 0; i--) {
        u = 0.83 * i / K; dv = dorsalV(u); vv = ventralV(u);
        pts.push(pt(u, dv + (vv - dv) * botF));
      }
      return pts;
    }

    ftFillPoly(g, bandPoly(0.0, 1.0), 0.34);
    ftFillPoly(g, bandPoly(0.0, 0.72), 0.54);
    ftFillPoly(g, bandPoly(0.0, 0.48), 0.76);
    ftFillPoly(g, bandPoly(0.0, 0.24), 0.94);

    // 3. Gill plate arc & mouth line
    ftStrokeLine(g, [
      pt(0.195, dorsalV(0.195) + 0.032),
      pt(0.218, 0.008),
      pt(0.20, ventralV(0.20) - 0.022)
    ], 0.20, S * 1.1);

    ftStrokeLine(g, [
      pt(0.005, 0.010),
      pt(0.075, 0.026)
    ], 0.18, S * 1.0);

    // 4. Eye (light ring + dark pupil)
    var eye = pt(0.088, -0.022);
    var er = 0.024 * L * S;
    g.beginPath();
    g.arc(eye[0], eye[1], er, 0, TAU);
    g.fillStyle = ftShade(0.10);
    g.fill();
    g.beginPath();
    g.arc(eye[0], eye[1], er * 0.48, 0, TAU);
    g.fillStyle = ftShade(0.98);
    g.fill();

    var fx = document.createElement('canvas');
    fx.width = wc;
    fx.height = hc;
    var fxctx = fx.getContext('2d', { willReadFrequently: true });
    fxctx.drawImage(raw, 0, 0, wc, hc);
    return fxctx.getImageData(0, 0, wc, hc).data;
  }

  function sampleSideTile(data, idx) {
    var a = data[idx + 3];
    if (a < FOOTER_TROUT.TILE_ALPHA_CUT) return { count: 0, rest: [] };
    var lit = (data[idx] / 255) * (a / 255) * ftN2;
    var count = 0;
    var rest = [];
    for (var ty = 0; ty < ftN; ty++) {
      for (var tx = 0; tx < ftN; tx++) {
        if (lit > ftRanks[ty * ftN + tx]) {
          count++;
          rest.push(tx * FOOTER_TROUT.TILE_DOT, ty * FOOTER_TROUT.TILE_DOT);
        }
      }
    }
    return { count: count, rest: rest };
  }

  // Build unified tile grid containing both right-facing and left-facing states
  function buildUnifiedSideCells(w, h) {
    var T = FOOTER_TROUT.TILE_SIZE;
    var wc = Math.max(1, Math.floor(w / T));
    var hc = Math.max(1, Math.floor(h / T));
    var dataR = rasterizeSideTrout(w, h, wc, hc, true);
    var dataL = rasterizeSideTrout(w, h, wc, hc, false);

    var ox = Math.floor((w - wc * T) / 2);
    var oy = Math.floor((h - hc * T) / 2);

    var cells = [];
    var minBx = 1e9, maxBx = -1e9;

    for (var cy = 0; cy < hc; cy++) {
      for (var cx = 0; cx < wc; cx++) {
        var p = (cy * wc + cx) * 4;
        var rTile = sampleSideTile(dataR, p);
        var lTile = sampleSideTile(dataL, p);
        if (!rTile.count && !lTile.count) continue;

        var bx = ox + cx * T;
        var by = oy + cy * T;
        if (bx < minBx) minBx = bx;
        if (bx > maxBx) maxBx = bx;

        cells.push({
          bx: bx,
          by: by,
          frac: 0,
          countR: rTile.count,
          restR: rTile.rest,
          countL: lTile.count,
          restL: lTile.rest,
          seed: (cx * 73856093) ^ (cy * 19349663)
        });
      }
    }

    var span = Math.max(1, maxBx - minBx);
    for (var i = 0; i < cells.length; i++) {
      cells[i].frac = (cells[i].bx - minBx) / span;   // 0 at left edge, 1 at right edge
    }

    return cells;
  }

  function mountFooterTrout(el, cv, mode) {
    if (!el || !cv) return;

    var cfg = FOOTER_TROUT;
    var w = 0, h = 0;
    var cells = [];
    var hovered = false;
    var hoverMix = 0;          // 0 = inkSoft grey .. 1 = accent blue
    var wave = null;           // { type: 'hover'|'flip'|'nav', start, duration, fromRight, toRight }
    var animRaf = 0;
    var lastFrame = 0;
    var resetTimer = 0;

    function restingRight() {
      if (mode === 'home') return false;   // Home trout always faces left (pointing back)
      return window.siteTheme ? window.siteTheme.isDay() : false;
    }

    function build() {
      var rect = cv.getBoundingClientRect();
      var nw = Math.round(rect.width) || 108;
      var nh = Math.round(rect.height) || 40;
      if (nw === w && nh === h && cells.length) { draw(performance.now()); return; }
      w = nw; h = nh;

      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);

      cells = buildUnifiedSideCells(w, h);
      draw(performance.now());
    }

    function draw(now) {
      if (!w || !h || !cells.length) return;
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var ctx = cv.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      var cIdle = themeColor('inkSoft', [154, 154, 150]);
      var cHover = themeColor('accent', [102, 160, 224]);
      var m = clamp(hoverMix, 0, 1);
      var r = Math.round(lerp(cIdle[0], cHover[0], m));
      var g = Math.round(lerp(cIdle[1], cHover[1], m));
      var b = Math.round(lerp(cIdle[2], cHover[2], m));
      ctx.fillStyle = 'rgb(' + r + ',' + g + ',' + b + ')';

      ctx.beginPath();

      if (!wave) {
        var faceRight = restingRight();
        for (var i = 0; i < cells.length; i++) {
          var c = cells[i];
          var rest = faceRight ? c.restR : c.restL;
          for (var k = 0; k < rest.length; k += 2) {
            ctx.rect(c.bx + rest[k], c.by + rest[k + 1], cfg.TILE_DOT, cfg.TILE_DOT);
          }
        }
        ctx.fill();
        return;
      }

      var elapsed = now - wave.start;
      var prog = clamp(elapsed / wave.duration, 0, 1);
      var eased = prog * prog * (3 - 2 * prog);
      var head = lerp(-cfg.BAND_HALF, 1 + cfg.BAND_HALF, eased);
      var tick = Math.floor(elapsed / cfg.SHUFFLE_MS) + 1;
      var isActiveClick = wave.type === 'flip' || wave.type === 'nav';
      var ampY = isActiveClick ? 1.45 : 1.05;
      var dirSign = wave.fromRight ? -1 : 1;

      for (var ci = 0; ci < cells.length; ci++) {
        var cell = cells[ci];
        var u = wave.fromRight ? (1 - cell.frac) : cell.frac;   // 0 = nose .. 1 = tail
        var dist = u - head;

        if (dist >= cfg.BAND_HALF) {
          var preRest = wave.fromRight ? cell.restR : cell.restL;
          for (var a = 0; a < preRest.length; a += 2) {
            ctx.rect(cell.bx + preRest[a], cell.by + preRest[a + 1], cfg.TILE_DOT, cfg.TILE_DOT);
          }
        } else if (dist <= -cfg.BAND_HALF) {
          var postRest = wave.toRight ? cell.restR : cell.restL;
          for (var d = 0; d < postRest.length; d += 2) {
            ctx.rect(cell.bx + postRest[d], cell.by + postRest[d + 1], cfg.TILE_DOT, cfg.TILE_DOT);
          }
        } else {
          var fromCount = wave.fromRight ? cell.countR : cell.countL;
          var toCount = wave.toRight ? cell.countR : cell.countL;
          var bandProg = ss(0.5 - dist / (2 * cfg.BAND_HALF));
          var cnt = Math.round(lerp(fromCount, toCount, bandProg));
          if (!cnt) continue;

          var q = Math.cos((dist / cfg.BAND_HALF) * (PI / 2));
          var env = q * q;
          var perm = shuffledSlots(cell.seed ^ Math.imul(tick, 2654435761));
          var jitterY = Math.round(Math.sin(u * 18 + tick * 1.9) * env * ampY);
          var jitterX = isActiveClick ? Math.round(dirSign * env * Math.sin(u * 12 + tick * 1.3) * 0.85) : 0;

          for (var j = 0; j < cnt; j++) {
            var slot = perm[j];
            var tx = slot % ftN;
            var ty = Math.floor(slot / ftN);
            ctx.rect(cell.bx + tx * cfg.TILE_DOT + jitterX, cell.by + ty * cfg.TILE_DOT + jitterY, cfg.TILE_DOT, cfg.TILE_DOT);
          }
        }
      }

      ctx.fill();
    }

    function step(now) {
      animRaf = 0;
      var dt = Math.min(50, now - (lastFrame || now));
      lastFrame = now;

      var targetHover = (hovered || (wave && (wave.type === 'flip' || wave.type === 'nav'))) ? 1 : 0;
      if (reduceMotion) {
        hoverMix = targetHover;
      } else if (hoverMix !== targetHover) {
        var delta = dt / cfg.HOVER_MS;
        hoverMix = targetHover > hoverMix
          ? Math.min(1, hoverMix + delta)
          : Math.max(0, hoverMix - delta);
      }

      var navHref = null;
      if (wave && (now - wave.start >= wave.duration)) {
        var finished = wave;
        wave = null;
        if (finished.type === 'flip' && window.siteTheme && window.siteTheme.toggle) {
          window.siteTheme.toggle();
          clearTimeout(resetTimer);
          resetTimer = setTimeout(function () {
            hovered = false;
            el.blur();
            kick();
          }, cfg.RESET_GREY_MS);
        } else if (finished.type === 'nav') {
          navHref = el.getAttribute('href') || 'index.html';
        }
      }

      draw(now);

      if (navHref) {
        window.location.href = navHref;
        return;
      }

      if (wave || hoverMix !== targetHover) {
        animRaf = requestAnimationFrame(step);
      }
    }

    function kick() {
      if (!animRaf) {
        lastFrame = performance.now();
        animRaf = requestAnimationFrame(step);
      }
    }

    function startHoverShiver() {
      if (reduceMotion || wave) return;
      var dir = restingRight();
      wave = {
        type: 'hover',
        start: performance.now(),
        duration: cfg.HOVER_SHIVER_MS,
        fromRight: dir,
        toRight: dir
      };
    }

    var hoverCapable = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (hoverCapable) {
      el.addEventListener('mouseenter', function () {
        clearTimeout(resetTimer);
        hovered = true;
        startHoverShiver();
        kick();
      });
      el.addEventListener('mouseleave', function () {
        hovered = false;
        kick();
      });
    }
    el.addEventListener('focus', function () {
      clearTimeout(resetTimer);
      hovered = true;
      startHoverShiver();
      kick();
    });
    el.addEventListener('blur', function () {
      hovered = false;
      kick();
    });

    if (mode === 'theme') {
      el.addEventListener('click', function () {
        if (wave && wave.type === 'flip') return;
        clearTimeout(resetTimer);
        if (reduceMotion) {
          if (window.siteTheme && window.siteTheme.toggle) window.siteTheme.toggle();
          hovered = false;
          el.blur();
          hoverMix = 0;
          draw(performance.now());
          return;
        }
        var curRight = restingRight();
        wave = {
          type: 'flip',
          start: performance.now(),
          duration: cfg.FLIP_SHIVER_MS,
          fromRight: curRight,
          toRight: !curRight
        };
        hoverMix = 1;
        kick();
      });
    } else if (mode === 'home') {
      el.addEventListener('click', function (e) {
        // Respect middle-click / Cmd+click / Ctrl+click for opening in a new tab
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
        if (reduceMotion) return;   // let native link navigate immediately
        e.preventDefault();
        if (wave && wave.type === 'nav') return;
        wave = {
          type: 'nav',
          start: performance.now(),
          duration: cfg.NAV_SHIVER_MS,
          fromRight: false,
          toRight: false
        };
        hoverMix = 1;
        kick();
      });

      // Reset visual state if the user returns via browser Back button (bfcache)
      window.addEventListener('pageshow', function () {
        wave = null;
        hovered = false;
        hoverMix = 0;
        el.blur();
        draw(performance.now());
      });
    }

    window.addEventListener('themechange', function () { draw(performance.now()); });
    window.addEventListener('resize', build);
    build();
  }

  function initFooterTrouts() {
    var themeBtn = document.getElementById('themeToggle');
    var themeCv = document.getElementById('theme-trout-dither');
    if (themeBtn && themeCv) {
      mountFooterTrout(themeBtn, themeCv, 'theme');
    }

    var homeLinks = document.querySelectorAll('a[data-trout-home]');
    for (var i = 0; i < homeLinks.length; i++) {
      var link = homeLinks[i];
      var cv = link.querySelector('canvas');
      if (cv) mountFooterTrout(link, cv, 'home');
    }
  }

  /* ==================================================================
     3. CAD V3 BAYER-DITHERED FIGURES
        Shared pipeline for:
        - #fph-logo-dither on index.html (TILE_SIZE 3, responsive square)
        - #cad-dither on fishing-pole-holder.html (TILE_SIZE 5, 200px wide)
     ================================================================== */
  var CAD_SILHOUETTE = [
    [0.508, 0.002], [0.928, 0.232], [0.942, 0.258], [0.942, 0.605],
    [0.908, 0.748], [0.802, 0.812], [0.682, 0.735], [0.688, 0.858],
    [0.482, 0.990], [0.435, 0.990], [0.025, 0.752], [0.025, 0.285],
    [0.048, 0.258]
  ];

  function inCadSilhouette(nx, ny) {
    var inside = false;
    for (var i = 0, j = CAD_SILHOUETTE.length - 1; i < CAD_SILHOUETTE.length; j = i++) {
      var xi = CAD_SILHOUETTE[i][0], yi = CAD_SILHOUETTE[i][1];
      var xj = CAD_SILHOUETTE[j][0], yj = CAD_SILHOUETTE[j][1];
      if (((yi > ny) !== (yj > ny)) && (nx < (xj - xi) * (ny - yi) / (yj - yi) + xi)) {
        inside = !inside;
      }
    }
    return inside;
  }

  function initCadDither(cfg) {
    var cv = document.getElementById(cfg.id);
    if (!cv) return;

    var img = new Image();
    img.src = cfg.src;

    var dots = [];
    var cw = 0, ch = 0;

    function draw() {
      if (!cw || !ch || !dots.length) return;
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      var ctx = cv.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);

      ctx.fillStyle = themeRGB('ink', getComputedStyle(document.body).getPropertyValue('--ink').trim() || '#dcd9d0');
      ctx.beginPath();
      for (var i = 0; i < dots.length; i += 2) {
        ctx.rect(dots[i], dots[i + 1], cfg.tileDot, cfg.tileDot);
      }
      ctx.fill();
    }

    function build() {
      if (!img.complete || !img.naturalWidth) return;

      var targetW, targetH, iw, ih;
      var aspect = img.naturalWidth / img.naturalHeight;

      if (cfg.square) {
        var size = Math.round(cv.getBoundingClientRect().width) || cfg.fallbackSize;
        targetW = size;
        targetH = size;
        iw = aspect >= 1 ? size : Math.round(size * aspect);
        ih = aspect >= 1 ? Math.round(size / aspect) : size;
      } else {
        targetW = cfg.displayWidth;
        targetH = Math.round(cfg.displayWidth / aspect);
        iw = targetW;
        ih = targetH;
      }

      if (targetW === cw && targetH === ch && dots.length) { draw(); return; }
      cw = targetW;
      ch = targetH;

      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      cv.width = Math.round(cw * dpr);
      cv.height = Math.round(ch * dpr);
      if (!cfg.square) {
        cv.style.width = cw + 'px';
        cv.style.height = ch + 'px';
      }

      var raw = document.createElement('canvas');
      raw.width = iw;
      raw.height = ih;
      var rctx = raw.getContext('2d', { willReadFrequently: true });
      rctx.drawImage(img, 0, 0, iw, ih);
      var rdata = rctx.getImageData(0, 0, iw, ih).data;

      for (var y = 0; y < ih; y++) {
        for (var x = 0; x < iw; x++) {
          var idx = (y * iw + x) * 4;
          var r = rdata[idx], g = rdata[idx + 1], b = rdata[idx + 2];
          var lum = 0.299 * r + 0.587 * g + 0.114 * b;
          var blueTint = b - r;

          if (!inCadSilhouette(x / iw, y / ih) || lum > 212 || (blueTint < 6 && lum > 150)) {
            rdata[idx + 3] = 0;
          } else {
            var norm = clamp((lum - 55) / (190 - 55), 0, 1);
            var val = Math.round((0.22 + (1 - norm) * 0.73) * 255);
            rdata[idx] = val;
            rdata[idx + 1] = val;
            rdata[idx + 2] = val;
            rdata[idx + 3] = 255;
          }
        }
      }
      rctx.putImageData(new ImageData(rdata, iw, ih), 0, 0);

      var T = cfg.tileSize;
      var Dt = Math.max(1, cfg.tileDot);
      var n = Math.max(1, Math.floor(T / Dt));
      var n2 = n * n;
      var tileRanks = bayerRanks(n);
      var wc = Math.max(1, Math.floor(iw / T));
      var hc = Math.max(1, Math.floor(ih / T));

      var fx = document.createElement('canvas');
      fx.width = wc;
      fx.height = hc;
      var fxctx = fx.getContext('2d', { willReadFrequently: true });
      fxctx.drawImage(raw, 0, 0, wc, hc);
      var d = fxctx.getImageData(0, 0, wc, hc).data;

      var ox = cfg.square ? Math.floor((cw - wc * T) / 2) : 0;
      var oy = cfg.square ? Math.floor((ch - hc * T) / 2) : 0;

      dots = [];
      for (var cy = 0; cy < hc; cy++) {
        for (var cx = 0; cx < wc; cx++) {
          var p = (cy * wc + cx) * 4, a = d[p + 3];
          if (a < cfg.alphaCut) continue;
          var lit = (d[p] / 255) * (a / 255) * n2;
          if (lit <= 0) continue;
          var bx = ox + cx * T, by = oy + cy * T;
          for (var ty = 0; ty < n; ty++) {
            for (var tx = 0; tx < n; tx++) {
              if (lit > tileRanks[ty * n + tx]) {
                dots.push(bx + tx * Dt, by + ty * Dt);
              }
            }
          }
        }
      }

      draw();
    }

    img.onload = build;
    if (img.complete) build();
    window.addEventListener('themechange', draw);
    if (cfg.square) window.addEventListener('resize', build);
  }

  /* ==================================================================
     4. BACKGROUND SWIMMING TROUT (migrated from bg-trout.js)
        One lone grey Bayer-dithered trout that occasionally swims across
        the background behind page content, steering clear of the hero box.
     ================================================================== */
  function initBgTrout() {
    if (!window.siteTheme) return;
    if (reduceMotion) return;
    var waveEl = document.getElementById('wave');
    if (!waveEl) return;

    var LENGTH = 120;
    var FIRST_S = 3;
    var GAP_MIN_S = 8;
    var GAP_MAX_S = 16;
    var PASS_S = 5;
    var SPEED_MIN = 140;
    var SPEED_MAX = 200;

    var OPACITY_NIGHT = 0.50;
    var OPACITY_DAY = 0.50;

    var TILE_SIZE = 5;
    var TILE_DOT = 1;
    var TILE_ALPHA_CUT = 23;
    var BODY_HALF = 0.075;
    var BAND_FRACS = [1.00, 0.74, 0.48, 0.24];
    var BAND_DENS  = [0.30, 0.48, 0.72, 0.92];
    var FIN_DENS = 0.90;
    var TAIL_DENS = 0.36;

    var WAVE_AMP = 0.065;
    var WAVE_LEN = 1.1;
    var FREQ_MIN = 2.0;
    var FREQ_MAX = 2.5;
    var MIN_TURN_RADIUS = 0.3;

    var BOX_FADE = 40;
    var BOX_CLEARANCE = 62;

    var NODES = 26;
    var BODY_END = 0.92;

    function bodyF(s) {
      if (s > BODY_END) return 0;
      if (s < 0.30) { var u = 1 - s / 0.30; return 0.36 + 0.64 * Math.sqrt(Math.max(0, 1 - u * u)); }
      var t = (s - 0.30) / (BODY_END - 0.30);
      return 0.17 + 0.83 * Math.pow(Math.cos(t * PI / 2), 1.15);
    }
    var HW = BODY_HALF * LENGTH;
    function hw(s) { return HW * bodyF(s); }

    var cv = document.createElement('canvas');
    cv.setAttribute('aria-hidden', 'true');
    cv.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;z-index:0;display:block;';
    if (waveEl.parentNode) waveEl.parentNode.insertBefore(cv, waveEl.nextSibling);
    else document.body.insertBefore(cv, document.body.firstChild);
    var ctx = cv.getContext('2d');

    var fx = document.createElement('canvas');
    var fxctx = fx.getContext('2d', { willReadFrequently: true });
    var FX_CELLS = Math.ceil((2 * LENGTH) / TILE_SIZE) + 6;
    fx.width = FX_CELLS; fx.height = FX_CELLS;

    var w = 0, h = 0, dpr = 1;
    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth; h = window.innerHeight;
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
      cv.style.width = w + 'px'; cv.style.height = h + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    window.addEventListener('resize', resize);
    resize();

    function clearMain() { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h); }

    function getBox() { return window.getTroutBox ? window.getTroutBox() : null; }
    function rectDist(x, y, b) {
      var dx = Math.max(b.l - x, 0, x - b.r), dy = Math.max(b.t - y, 0, y - b.b);
      return Math.sqrt(dx * dx + dy * dy);
    }

    var PATH_N = 140;
    var path = null;

    function edgePoint(e, margin) {
      var f = rand(0.12, 0.88);
      if (e === 0) return { x: w * f, y: -margin, nx: 0, ny: 1, tx: 1, ty: 0 };
      if (e === 1) return { x: w + margin, y: h * f, nx: -1, ny: 0, tx: 0, ty: 1 };
      if (e === 2) return { x: w * f, y: h + margin, nx: 0, ny: -1, tx: 1, ty: 0 };
      return { x: -margin, y: h * f, nx: 1, ny: 0, tx: 0, ty: 1 };
    }

    function planPath() {
      var margin = LENGTH + 60, box = getBox();
      for (var attempt = 0; attempt < 40; attempt++) {
        var e1 = Math.floor(Math.random() * 4);
        var e2 = (e1 + 1 + Math.floor(Math.random() * 3)) % 4;
        var A = edgePoint(e1, margin), B = edgePoint(e2, margin);
        var dist = Math.hypot(B.x - A.x, B.y - A.y);
        var k1 = dist * rand(0.25, 0.45), k2 = dist * rand(0.25, 0.45);
        var o1 = dist * rand(-0.25, 0.25), o2 = dist * rand(-0.25, 0.25);
        var P1x = A.x + A.nx * k1 + A.tx * o1, P1y = A.y + A.ny * k1 + A.ty * o1;
        var P2x = B.x + B.nx * k2 + B.tx * o2, P2y = B.y + B.ny * k2 + B.ty * o2;

        var xs = new Float64Array(PATH_N + 1), ys = new Float64Array(PATH_N + 1), cs = new Float64Array(PATH_N + 1);
        var i, ok = true, onScreen = 0;
        for (i = 0; i <= PATH_N; i++) {
          var t = i / PATH_N, u = 1 - t;
          xs[i] = u * u * u * A.x + 3 * u * u * t * P1x + 3 * u * t * t * P2x + t * t * t * B.x;
          ys[i] = u * u * u * A.y + 3 * u * u * t * P1y + 3 * u * t * t * P2y + t * t * t * B.y;
          if (i) cs[i] = cs[i - 1] + Math.hypot(xs[i] - xs[i - 1], ys[i] - ys[i - 1]);
          if (xs[i] > 0 && xs[i] < w && ys[i] > 0 && ys[i] < h) onScreen++;
          if (box && rectDist(xs[i], ys[i], box) < BOX_CLEARANCE) { ok = false; break; }
        }
        if (!ok) continue;
        if (onScreen < PATH_N * 0.3) continue;

        var total = cs[PATH_N], ds = total / PATH_N, minR = MIN_TURN_RADIUS * LENGTH;
        for (i = 2; i <= PATH_N; i++) {
          var a0 = Math.atan2(ys[i - 1] - ys[i - 2], xs[i - 1] - xs[i - 2]);
          var a1 = Math.atan2(ys[i] - ys[i - 1], xs[i] - xs[i - 1]);
          var da = Math.abs(a1 - a0); if (da > PI) da = TAU - da;
          if (da / ds > 1 / minR) { ok = false; break; }
        }
        if (!ok) continue;

        var t0 = Math.hypot(xs[1] - xs[0], ys[1] - ys[0]) || 1;
        var t1 = Math.hypot(xs[PATH_N] - xs[PATH_N - 1], ys[PATH_N] - ys[PATH_N - 1]) || 1;
        return {
          x: xs, y: ys, c: cs, total: total,
          t0x: (xs[1] - xs[0]) / t0, t0y: (ys[1] - ys[0]) / t0,
          t1x: (xs[PATH_N] - xs[PATH_N - 1]) / t1, t1y: (ys[PATH_N] - ys[PATH_N - 1]) / t1
        };
      }
      return null;
    }

    var tmp = { x: 0, y: 0 };
    function pathAt(s) {
      var p = path;
      if (s <= 0) { tmp.x = p.x[0] + p.t0x * s; tmp.y = p.y[0] + p.t0y * s; return tmp; }
      if (s >= p.total) { var e = s - p.total; tmp.x = p.x[PATH_N] + p.t1x * e; tmp.y = p.y[PATH_N] + p.t1y * e; return tmp; }
      var lo = 0, hi = PATH_N;
      while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (p.c[mid] <= s) lo = mid; else hi = mid; }
      var f = (s - p.c[lo]) / Math.max(p.c[hi] - p.c[lo], 1e-6);
      tmp.x = lerp(p.x[lo], p.x[hi], f); tmp.y = lerp(p.y[lo], p.y[hi], f);
      return tmp;
    }

    var N = NODES, D = LENGTH / (N - 1);
    var qx = new Float64Array(N), qy = new Float64Array(N);
    var nx = new Float64Array(N), ny = new Float64Array(N);
    var pass = null;

    function frames() {
      for (var i = 0; i < N; i++) {
        var a = i > 0 ? i - 1 : 0, b = i < N - 1 ? i + 1 : N - 1;
        var hx = qx[a] - qx[b], hy = qy[a] - qy[b], l = Math.sqrt(hx * hx + hy * hy) || 1;
        nx[i] = -hy / l; ny[i] = hx / l;
      }
    }

    function stepFish(dt) {
      var P = pass, i;
      P.t += dt;
      var sp = P.speed * (1 + 0.08 * Math.sin(P.t * 1.7));
      P.u += sp * dt;
      P.phase += dt * TAU * lerp(FREQ_MIN, FREQ_MAX, clamp((P.speed - SPEED_MIN) / (SPEED_MAX - SPEED_MIN), 0, 1));

      for (i = 0; i < N; i++) { var q = pathAt(P.u - i * D); qx[i] = q.x; qy[i] = q.y; }
      frames();
      var amp = WAVE_AMP * LENGTH;
      for (i = 0; i < N; i++) {
        var s = i / (N - 1), env = 0.12 + 0.88 * Math.pow(s, 1.8);
        var disp = amp * env * Math.sin(P.phase - s * TAU * WAVE_LEN);
        qx[i] += nx[i] * disp; qy[i] += ny[i] * disp;
      }
      frames();
    }

    function pt(s, lat) {
      var f = clamp(s, 0, 1) * (N - 1), i = Math.min(N - 2, Math.floor(f)), r = f - i;
      return [
        lerp(qx[i], qx[i + 1], r) + lerp(nx[i], nx[i + 1], r) * lat,
        lerp(qy[i], qy[i + 1], r) + lerp(ny[i], ny[i + 1], r) * lat
      ];
    }

    function shadeStr(d) { var v = Math.round(255 * d); return 'rgb(' + v + ',' + v + ',' + v + ')'; }
    function fillPoly(g, pts, dens) {
      g.beginPath();
      g.moveTo(pts[0][0], pts[0][1]);
      for (var i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
      g.closePath();
      g.fillStyle = shadeStr(dens);
      g.fill();
    }
    function bodyPoly(frac) {
      var pts = [], K = 34, i, s;
      for (i = 0; i <= K; i++) { s = BODY_END * i / K; pts.push(pt(s, hw(s) * frac)); }
      for (i = K; i >= 0; i--) { s = BODY_END * i / K; pts.push(pt(s, -hw(s) * frac)); }
      return pts;
    }

    function paintFish(g) {
      var sg, L = LENGTH;
      for (sg = -1; sg <= 1; sg += 2) {
        fillPoly(g, [pt(0.19, sg * hw(0.19) * 0.8), pt(0.265, sg * hw(0.265) * 0.8), pt(0.345, sg * (hw(0.26) + 0.07 * L))], FIN_DENS);
        fillPoly(g, [pt(0.47, sg * hw(0.47) * 0.7), pt(0.52, sg * hw(0.52) * 0.7), pt(0.575, sg * (hw(0.5) + 0.045 * L))], FIN_DENS);
      }
      var ped = hw(0.86), span = 0.09 * L;
      fillPoly(g, [pt(0.86, ped), pt(1, span), pt(0.945, 0), pt(1, -span), pt(0.86, -ped)], TAIL_DENS);
      for (var b = 0; b < BAND_FRACS.length; b++) fillPoly(g, bodyPoly(BAND_FRACS[b]), BAND_DENS[b]);
    }

    var n = Math.max(1, Math.floor(TILE_SIZE / Math.max(1, TILE_DOT)));
    var n2 = n * n;
    var tileRanks = bayerRanks(n);
    var PAD = 0.12 * LENGTH + 4;

    function drawFish(box) {
      var T = TILE_SIZE, Dt = Math.max(1, TILE_DOT), i;
      var minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9;
      for (i = 0; i < N; i++) {
        if (qx[i] < minx) minx = qx[i]; if (qx[i] > maxx) maxx = qx[i];
        if (qy[i] < miny) miny = qy[i]; if (qy[i] > maxy) maxy = qy[i];
      }
      minx -= PAD; miny -= PAD; maxx += PAD; maxy += PAD;
      var seenNow = maxx > 0 && minx < w && maxy > 0 && miny < h;
      if (seenNow) pass.seen = true;
      clearMain();
      if (!seenNow) return;

      var fade = 1;
      if (box) {
        var md = 1e9;
        for (i = 0; i < N; i++) md = Math.min(md, rectDist(qx[i], qy[i], box));
        fade = ss((md - PAD) / BOX_FADE);
        if (fade <= 0) return;
      }

      var ox = Math.floor(minx / T) * T, oy = Math.floor(miny / T) * T;
      var wc = Math.min(FX_CELLS, Math.ceil((maxx - ox) / T) + 1);
      var hc = Math.min(FX_CELLS, Math.ceil((maxy - oy) / T) + 1);
      fxctx.setTransform(1, 0, 0, 1, 0, 0);
      fxctx.clearRect(0, 0, fx.width, fx.height);
      fxctx.setTransform(1 / T, 0, 0, 1 / T, -ox / T, -oy / T);
      fxctx.lineJoin = 'round';
      paintFish(fxctx);
      fxctx.setTransform(1, 0, 0, 1, 0, 0);
      var d = fxctx.getImageData(0, 0, wc, hc).data;

      var st = window.siteTheme;
      ctx.globalAlpha = lerp(OPACITY_NIGHT, OPACITY_DAY, st.mix) * fade;
      ctx.fillStyle = 'rgb(' + st.rgb('inkSoft') + ')';
      ctx.beginPath();
      for (var cy = 0; cy < hc; cy++) {
        for (var cx = 0; cx < wc; cx++) {
          var p = (cy * wc + cx) * 4, a = d[p + 3];
          if (a < TILE_ALPHA_CUT) continue;
          var lit = (d[p] / 255) * (a / 255) * n2;
          if (lit <= 0) continue;
          var bx = ox + cx * T, by = oy + cy * T;
          for (var ty = 0; ty < n; ty++) {
            for (var tx = 0; tx < n; tx++) {
              if (lit > tileRanks[ty * n + tx]) ctx.rect(bx + tx * Dt, by + ty * Dt, Dt, Dt);
            }
          }
        }
      }
      ctx.fill();
      ctx.globalAlpha = 1;

      if (box) ctx.clearRect(box.l, box.t, box.r - box.l, box.b - box.t);
    }

    var timer = 0, raf = 0, last = 0;

    function schedule(ms) { clearTimeout(timer); timer = setTimeout(startPass, ms); }
    function scheduleGap() { schedule(rand(GAP_MIN_S, GAP_MAX_S) * 1000); }

    function startPass() {
      timer = 0;
      if (document.visibilityState !== 'visible') return;
      path = planPath();
      if (!path) { schedule(1000); return; }
      var speed = clamp((path.total + LENGTH) / PASS_S, SPEED_MIN, SPEED_MAX);
      pass = { u: 0, t: 0, phase: rand(0, TAU), speed: speed, seen: false };
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }

    function endPass() {
      pass = null; path = null;
      clearMain();
      scheduleGap();
    }

    function isVisibleNow() {
      for (var i = 0; i < N; i++) if (qx[i] > -PAD && qx[i] < w + PAD && qy[i] > -PAD && qy[i] < h + PAD) return true;
      return false;
    }

    function frame(now) {
      if (!pass) return;
      var dt = Math.min(0.05, (now - last) / 1000); last = now;
      stepFish(dt);
      drawFish(getBox());
      if (pass.u - LENGTH > path.total || (pass.seen && !isVisibleNow()) || pass.t > 30) { endPass(); return; }
      raf = requestAnimationFrame(frame);
    }

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') {
        clearTimeout(timer); timer = 0;
        cancelAnimationFrame(raf);
        pass = null; path = null;
        clearMain();
      } else if (!timer && !pass) {
        scheduleGap();
      }
    });

    schedule(FIRST_S * 1000);
  }

  /* ==================================================================
     BOOTSTRAP — each piece activates only when its canvas exists
     ================================================================== */
  function initAll() {
    initFooterTrouts();
    initCadDither({
      id: 'fph-logo-dither',
      src: 'images/cad-v3.jpg',
      tileSize: 3,
      tileDot: 1,
      alphaCut: 23,
      square: true,
      fallbackSize: 66
    });
    initCadDither({
      id: 'cad-dither',
      src: 'images/cad-v3.jpg',
      tileSize: 5,
      tileDot: 1,
      alphaCut: 23,
      square: false,
      displayWidth: 200
    });
    initBgTrout();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initAll);
  else initAll();
})();