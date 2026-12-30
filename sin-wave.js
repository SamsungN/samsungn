/* Sine-wave background, standalone.
   Draws onto <canvas id="wave">. Load with <script src="sin-wave.js"></script>
   AFTER theme.js, your main script, and trout.js.
   Every color here comes from theme.js through window.siteTheme; to change one, edit the
   PALETTE in theme.js, not this file.
   The lines just drift slowly. There is no hover, click, pulse, hum or glow behavior. */
(function () {
  var canvas = document.getElementById('wave');
  var ctx = canvas.getContext('2d');
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var w, h, dpr;
  var running = true;
  var frameId = null;

  // ---- Theme color, refreshed once per frame by updateTheme() ----
  var bgLineColor = '';     // faint background wave lines

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // ---- Background wave (10 lines, evenly spaced) ----
  var lines = [
    { y: 0.05, amp: 16, freq: 0.0022, speed: 0.0040, phase: 0.0, p: 0 },
    { y: 0.15, amp: 24, freq: 0.0016, speed: 0.0028, phase: 1.4, p: 0 },
    { y: 0.25, amp: 13, freq: 0.0028, speed: 0.0052, phase: 3.1, p: 0 },
    { y: 0.35, amp: 21, freq: 0.0018, speed: 0.0036, phase: 4.6, p: 0 },
    { y: 0.45, amp: 15, freq: 0.0024, speed: 0.0044, phase: 2.2, p: 0 },
    { y: 0.55, amp: 18, freq: 0.0020, speed: 0.0032, phase: 5.5, p: 0 },
    { y: 0.65, amp: 19, freq: 0.0021, speed: 0.0038, phase: 0.8, p: 0 },
    { y: 0.75, amp: 14, freq: 0.0026, speed: 0.0046, phase: 3.9, p: 0 },
    { y: 0.85, amp: 22, freq: 0.0017, speed: 0.0030, phase: 2.9, p: 0 },
    { y: 0.95, amp: 17, freq: 0.0019, speed: 0.0034, phase: 1.9, p: 0 }
  ];

  var WAVINESS = 3;  // 1 = original, higher = wavier
  var SAMPLE_STEP = 6;   // px between samples along each line

  function waveY(l, x) {
    return h * l.y
      + Math.sin(x * l.freq + l.p + l.phase) * l.amp * WAVINESS
      + Math.sin(x * l.freq * 2.3 - l.p * 0.6 + l.phase) * (l.amp * 0.3 * WAVINESS);
  }

  function advanceWave() {
    for (var i = 0; i < lines.length; i++) lines[i].p += lines[i].speed;
  }

  function updateTheme() {
    var bg = window.siteTheme.waveLine();
    bgLineColor = 'rgb(' + Math.round(bg[0]) + ',' + Math.round(bg[1]) + ',' + Math.round(bg[2]) + ')';
  }

  function drawWave() {
    ctx.strokeStyle = bgLineColor;
    ctx.lineWidth = 1;
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      ctx.beginPath();
      for (var x = 0; x <= w; x += SAMPLE_STEP) {
        var y = waveY(l, x);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  function draw() {
    updateTheme();
    ctx.clearRect(0, 0, w, h);
    drawWave();
  }

  function loop() {
    if (!running) { frameId = null; return; }
    advanceWave();
    draw();
    frameId = requestAnimationFrame(loop);
  }

  window.addEventListener('resize', function () {
    resize();
    if (reduceMotion) draw();
  });
  if (reduceMotion) {
    // no animation loop in this mode, so redraw on every step of the day/night fade
    window.addEventListener('themechange', draw);
  }

  document.addEventListener('visibilitychange', function () {
    running = document.visibilityState === 'visible' && !reduceMotion;
    if (running && frameId === null) frameId = requestAnimationFrame(loop);
  });

  resize();
  if (reduceMotion) {
    draw();
  } else {
    frameId = requestAnimationFrame(loop);
  }
})();
