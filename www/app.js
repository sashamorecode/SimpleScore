(function () {
  "use strict";

  var NAMES_KEY = "simplescore.v1.names";
  var Tally = window.SimpleScoreTally;
  var Match = window.SimpleScoreMatch;
  var Sound = window.SimpleScoreSound;
  var Sessions = window.SimpleScoreSessions;

  /* ==========================================================
     FX ENGINE — canvas particles, fireworks, lightning, beams
     ========================================================== */
  var FX = (function () {
    var P1 = "#60a5fa";
    var P2 = "#fb7185";
    var EMOJI = ["🎉", "🔥", "⚡", "💥", "⭐", "✨", "🏆", "🚀", "💯", "🎯",
      "🍕", "👑", "💫", "🌈", "🍾", "🥳", "🤯", "👽", "🦄", "🐉", "💰",
      "🎸", "🕹️", "🧨", "🍩", "🦖", "🌮", "🧃", "🛸", "🐙"];
    var EMOJI_SIZES = [22, 27, 32, 37, 42];

    var canvas, ctx, W = 0, H = 0, dpr = 1;
    var parts = [], rings = [], bolts = [], embers = [];
    var raf = 0, last = 0, started = false, paused = false;
    var flashEl, bannerEl, boardEl;
    var rect1 = null, rect2 = null;
    var game = { p1: 0, p2: 0, goal: 20 };
    var celebrationTimers = [];
    var beamMix = 0.5, beamTarget = 0.5, beamSag = 0, beamSagTarget = 10;
    var tieTimer = 0, sparkTimer = 0, emberTimer = 0;

    function rnd(a, b) { return a + Math.random() * (b - a); }
    function pick(a) { return a[(Math.random() * a.length) | 0]; }
    function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
    function dragF(base, f) { return Math.abs(f - 1) < 0.01 ? base : Math.pow(base, f); }

    var emojiCache = {};
    var emojiCacheKeys = [];
    var EMOJI_CACHE_MAX = 256;
    function emojiSprite(p) {
      var s = emojiCache[p.cacheKey];
      if (s) return s;
      var rs = p.rs;
      var box = Math.ceil(rs * 1.6);
      var px = Math.max(1, Math.round(box * dpr));
      var c = document.createElement("canvas");
      c.width = px;
      c.height = px;
      var cx = c.getContext("2d");
      cx.font = rs + "px serif";
      cx.textAlign = "center";
      cx.textBaseline = "middle";
      cx.fillText(p.text, px / 2, px / 2);
      s = { c: c, w: px };
      if (emojiCacheKeys.length >= EMOJI_CACHE_MAX) {
        delete emojiCache[emojiCacheKeys.shift()];
      }
      emojiCache[p.cacheKey] = s;
      emojiCacheKeys.push(p.cacheKey);
      return s;
    }

    function init() {
      canvas = document.getElementById("fx");
      if (!canvas || !canvas.getContext) return;
      ctx = canvas.getContext("2d");
      flashEl = document.getElementById("flash");
      bannerEl = document.getElementById("banner");
      boardEl = document.getElementById("board");
      resize();
      window.addEventListener("resize", resize);
      window.addEventListener("orientationchange", function () {
        setTimeout(resize, 250);
      });
      document.addEventListener("visibilitychange", onVisibility);
      started = true;
      wake();
    }

    function resize() {
      if (!canvas) return;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = window.innerWidth;
      H = window.innerHeight;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      canvas.style.width = W + "px";
      canvas.style.height = H + "px";
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      emojiCache = {};
      emojiCacheKeys = [];
      measure();
    }

    function measure() {
      var a = document.querySelector('[data-score="1"]');
      var b = document.querySelector('[data-score="2"]');
      if (a) {
        var r = a.getBoundingClientRect();
        rect1 = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
      if (b) {
        var r2 = b.getBoundingClientRect();
        rect2 = { x: r2.left + r2.width / 2, y: r2.top + r2.height / 2 };
      }
    }

    function tick(now) {
      if (paused || document.hidden) { raf = 0; return; }
      var dt = now - last;
      last = now;
      if (dt > 48) dt = 48;
      if (dt < 0) dt = 16;
      var f = dt / 16.6667;
      update(f, dt, now);
      draw(now);
      raf = shouldRun() ? requestAnimationFrame(tick) : 0;
    }

    function shouldRun() {
      if (paused || document.hidden) return false;
      return parts.length > 0 || rings.length > 0 || bolts.length > 0 ||
        embers.length > 0 || (game.p1 + game.p2) > 0;
    }

    function wake() {
      if (raf || paused || document.hidden) return;
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }

    function onVisibility() {
      if (!document.hidden) wake();
    }

    function setPaused(v) {
      paused = !!v;
      if (!paused) wake();
    }

    function update(f, dt, now) {
      beamMix += (beamTarget - beamMix) * clamp(0.1 * f, 0, 1);
      beamSag += (beamSagTarget - beamSag) * clamp(0.08 * f, 0, 1);
      if (parts.length) updateParts(f, dragF(0.97, f), dragF(0.985, f), dragF(0.99, f));
      updateRings(f);
      updateBolts(f);
      updateEmbers(f);
    }

    function draw(now) {
      if (!ctx) return;
      ctx.clearRect(0, 0, W, H);
      drawBeam(now);
      if (embers.length) drawEmbers();
      if (rings.length) drawRings();
      drawParts();
      if (bolts.length) drawBolts();
    }

    /* ---- emitters ---- */
    function addPart(p) { if (parts.length < 900) { parts.push(p); wake(); } }

    function spark(x, y, color, o) {
      o = o || {};
      var ang = o.ang != null ? o.ang : rnd(0, Math.PI * 2);
      var sp = o.speed != null ? o.speed : rnd(2, 7);
      addPart({
        t: "spark", x: x, y: y, px: x, py: y,
        vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
        life: o.life || rnd(24, 50), age: 0,
        size: o.size || rnd(1.5, 4), color: color,
        grav: o.grav != null ? o.grav : 0.12,
        drag: o.drag || 0.97
      });
    }

    function confetti(x, y, color, o) {
      o = o || {};
      var s = o.spread || 1;
      addPart({
        t: "conf", x: x, y: y,
        vx: rnd(-6, 6) * s, vy: rnd(-13, -3) * s,
        life: rnd(55, 95), age: 0,
        w: rnd(5, 11), h: rnd(8, 16),
        rot: rnd(0, 6.28), vr: rnd(-0.3, 0.3),
        color: color, grav: 0.28, drag: 0.99
      });
    }

    function emojiP(x, y, o) {
      o = o || {};
      var sp = o.speed != null ? o.speed : rnd(3, 7);
      var ang = rnd(-Math.PI, 0);
      var rs = EMOJI_SIZES[(Math.random() * EMOJI_SIZES.length) | 0];
      var size = rs;
      var text = pick(EMOJI);
      addPart({
        t: "emoji", x: x, y: y, text: text,
        vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - rnd(1, 4),
        life: rnd(45, 80), age: 0,
        size: size, rs: rs, rot: rnd(-0.6, 0.6), vr: rnd(-0.12, 0.12),
        font: size + "px serif", cacheKey: text + "|" + rs
      });
    }

    function ring(x, y, color, o) {
      o = o || {};
      var r0 = o.r0 != null ? o.r0 : 4;
      rings.push({
        x: x, y: y, r0: r0, r1: o.r1 != null ? o.r1 : 90,
        r: r0, color: color, life: o.life || 34, age: 0, w: o.w || 4
      });
      wake();
    }

    function makeBolt(x1, y1, x2, y2, color, jag) {
      var pts = [];
      var seg = 10;
      for (var i = 0; i <= seg; i++) {
        var t = i / seg;
        pts.push({
          x: x1 + (x2 - x1) * t + (i && i !== seg ? rnd(-jag, jag) : 0),
          y: y1 + (y2 - y1) * t + (i && i !== seg ? rnd(-jag, jag) : 0)
        });
      }
      bolts.push({ pts: pts, color: color, life: rnd(8, 16), age: 0, w: rnd(1.5, 3) });
      wake();
    }

    /* ---- updates ---- */
    function updateParts(f, d97, d985, d99) {
      for (var i = parts.length - 1; i >= 0; i--) {
        var p = parts[i];
        p.age += f;
        if (p.age >= p.life) { parts.splice(i, 1); continue; }
        if (p.t === "spark") {
          p.px = p.x; p.py = p.y;
          var df = p.drag === 0.985 ? d985 : d97;
          p.vx *= df;
          p.vy = p.vy * df + p.grav * f;
          p.x += p.vx * f; p.y += p.vy * f;
        } else if (p.t === "conf") {
          p.vy += p.grav * f; p.vx *= d99;
          p.x += p.vx * f; p.y += p.vy * f; p.rot += p.vr * f;
        } else if (p.t === "emoji") {
          p.vy += 0.18 * f; p.vx *= d99;
          p.x += p.vx * f; p.y += p.vy * f; p.rot += p.vr * f;
        }
      }
    }

    function updateRings(f) {
      for (var i = rings.length - 1; i >= 0; i--) {
        var r = rings[i];
        r.age += f;
        if (r.age >= r.life) { rings.splice(i, 1); continue; }
        var t = r.age / r.life;
        var u = 1 - t;
        r.r = r.r0 + (r.r1 - r.r0) * (1 - u * u * u);
      }
    }

    function updateBolts(f) {
      for (var i = bolts.length - 1; i >= 0; i--) {
        bolts[i].age += f;
        if (bolts[i].age >= bolts[i].life) bolts.splice(i, 1);
      }
    }

    function updateEmbers(f) {
      emberTimer -= f;
      var target = Math.min(70, Math.floor((game.p1 + game.p2) / game.goal * 30));
      if (target > 0 && emberTimer <= 0 && embers.length < target + 6) {
        emberTimer = rnd(3, 11);
        embers.push({
          x: rnd(0, W), y: H + 10,
          vx: rnd(-0.35, 0.35), vy: rnd(-0.5, -1.5),
          size: rnd(1, 2.8), phase: rnd(0, 6.28),
          color: Math.random() < 0.5 ? P1 : P2
        });
      }
      for (var i = embers.length - 1; i >= 0; i--) {
        var e = embers[i];
        e.x += e.vx * f; e.y += e.vy * f; e.phase += 0.05 * f;
        if (e.y < -20) embers.splice(i, 1);
      }
    }

    /* ---- drawing ---- */
    function drawBeam(now) {
      if (!rect1 || !rect2) return;
      var total = game.p1 + game.p2;
      if (total <= 0) return;
      var diff = game.p1 - game.p2;
      var close = Math.abs(diff) <= Math.max(1, Math.ceil(game.goal * 0.15));
      var tie = diff === 0;
      beamSagTarget = tie ? 26 + Math.sin(now / 220) * 8 : 10;

      var baseY = (rect1.y + rect2.y) / 2;
      var x1 = rect1.x, x2 = rect2.x;
      var mx = x1 + (x2 - x1) * beamMix;
      var my = baseY + beamSag + 8;

      if (tie) {
        tieTimer -= 1;
        if (tieTimer <= 0) {
          tieTimer = rnd(6, 14);
          makeBolt(x1, baseY, mx, my, "#ffffff", 34);
          makeBolt(mx, my, x2, baseY, "#ffffff", 34);
          for (var i = 0; i < 10; i++) spark(mx, my, "#ffffff", { speed: rnd(2, 6) });
        }
      } else if (close) {
        sparkTimer -= 1;
        if (sparkTimer <= 0) {
          sparkTimer = rnd(2, 6);
          spark(mx, my, diff > 0 ? P1 : P2, { speed: rnd(1, 4) });
        }
      }
    }

    function drawEmbers() {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (var i = 0; i < embers.length; i++) {
        var e = embers[i];
        var tw = 0.5 + 0.5 * Math.sin(e.phase);
        ctx.globalAlpha = 0.22 + 0.4 * tw;
        ctx.fillStyle = e.color;
        ctx.beginPath();
        ctx.arc(e.x + Math.sin(e.phase) * 6, e.y, e.size, 0, 6.283);
        ctx.fill();
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    function drawRings() {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (var i = 0; i < rings.length; i++) {
        var r = rings[i];
        var a = 1 - r.age / r.life;
        ctx.globalAlpha = a * 0.9;
        ctx.strokeStyle = r.color;
        ctx.lineWidth = r.w * (0.5 + a);
        ctx.beginPath();
        ctx.arc(r.x, r.y, Math.max(0.1, r.r), 0, 6.283);
        ctx.stroke();
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    function drawParts() {
      var i, p, a2, cos, sin, spr, lastCol;
      var hasSparks = false, hasChars = false;
      for (i = 0; i < parts.length; i++) {
        var tp = parts[i].t;
        if (tp === "spark") hasSparks = true;
        else if (tp === "conf" || tp === "emoji") hasChars = true;
        if (hasSparks && hasChars) break;
      }
      if (!hasSparks && !hasChars) return;
      if (hasSparks) {
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.lineCap = "round";
        lastCol = null;
        for (i = 0; i < parts.length; i++) {
          p = parts[i];
          if (p.t !== "spark") continue;
          ctx.globalAlpha = clamp(1 - p.age / p.life, 0, 1);
          ctx.lineWidth = p.size;
          if (p.color !== lastCol) {
            lastCol = p.color;
            ctx.strokeStyle = p.color;
            ctx.fillStyle = p.color;
          }
          ctx.beginPath();
          ctx.moveTo(p.px, p.py);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * 0.7, 0, 6.283);
          ctx.fill();
        }
        ctx.restore();
      }
      if (!hasChars) return;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (i = 0; i < parts.length; i++) {
        p = parts[i];
        if (p.t !== "conf" && p.t !== "emoji") continue;
        a2 = clamp(1 - p.age / p.life, 0, 1);
        ctx.globalAlpha = a2;
        cos = Math.cos(p.rot); sin = Math.sin(p.rot);
        ctx.setTransform(dpr * cos, dpr * sin, -dpr * sin, dpr * cos, dpr * p.x, dpr * p.y);
        if (p.t === "conf") {
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        } else {
          spr = emojiSprite(p);
          if (spr) {
            var half = (spr.w / dpr) / 2;
            ctx.drawImage(spr.c, -half, -half, spr.w / dpr, spr.w / dpr);
          } else {
            ctx.font = p.font;
            ctx.fillText(p.text, 0, 0);
          }
        }
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
    }

    function traceBolt(b) {
      ctx.beginPath();
      ctx.moveTo(b.pts[0].x, b.pts[0].y);
      for (var i = 1; i < b.pts.length; i++) ctx.lineTo(b.pts[i].x, b.pts[i].y);
    }

    function drawBolts() {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.lineJoin = "round";
      for (var i = 0; i < bolts.length; i++) {
        var b = bolts[i];
        var a = 1 - b.age / b.life;
        if (Math.random() < 0.35) a *= 0.4;
        ctx.globalAlpha = a;
        ctx.strokeStyle = b.color;
        ctx.lineWidth = b.w * 3;
        traceBolt(b);
        ctx.stroke();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = b.w;
        traceBolt(b);
        ctx.stroke();
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    /* ---- public effects ---- */
    function setGame(p1, p2, goal) {
      game.p1 = p1;
      game.p2 = p2;
      game.goal = goal;
      var total = p1 + p2;
      if (total > 0) {
        var share = p1 / total;
        beamTarget = clamp(0.5 + (share - 0.5) * 1.7, 0.14, 0.86);
      } else {
        beamTarget = 0.5;
      }
      if (!rect1) measure();
      wake();
    }

    function hit(player, amount) {
      var r = player === 1 ? rect1 : rect2;
      var color = player === 1 ? P1 : P2;
      var x = r ? r.x : (player === 1 ? W * 0.25 : W * 0.75);
      var y = r ? r.y : H * 0.5;
      var progress = clamp(game[player === 1 ? "p1" : "p2"] / game.goal, 0, 1);
      var big = Math.min(8, 1 + progress * 3 + amount / game.goal * 8);
      var i, n = 16 + big * 7;
      for (i = 0; i < n; i++) {
        spark(x, y, Math.random() < 0.5 ? color : "#ffffff",
          { speed: rnd(2, 5 + big * 1.4) });
      }
      var en = 2 + Math.floor(big / 2) + (Math.random() < 0.3 ? 2 : 0);
      for (i = 0; i < en; i++) emojiP(x, y, { speed: rnd(3, 6 + big) });
      if (big >= 4) {
        for (i = 0; i < big * 3; i++) confetti(x, y, color, { spread: 1 });
      }
      ring(x, y, color, { r1: 70 + big * 14, w: 3, life: 30 });
      ring(x, y, "rgba(255,255,255,.9)", { r1: 40 + big * 10, w: 2, life: 22 });
      shake(big >= 6 ? "lg" : big >= 3 ? "md" : "sm");
    }

    function subtract(player) {
      var r = player === 1 ? rect1 : rect2;
      var x = r ? r.x : W / 2, y = r ? r.y : H / 2;
      for (var i = 0; i < 14; i++) {
        spark(x, y, "#94a3b8", { speed: rnd(1, 4), grav: 0.2, life: rnd(16, 30) });
      }
      ring(x, y, "#94a3b8", { r1: 40, w: 2, life: 18 });
      shake("sm");
    }

    function fireworks(x, y, color) {
      var colors = [color, "#ffffff", "#fbbf24", "#a855f7", "#22d3ee"];
      for (var k = 0; k < 5; k++) {
        (function (k) {
          celebrationTimers.push(setTimeout(function () {
            var bx = clamp(x + rnd(-W * 0.36, W * 0.36), 20, W - 20);
            var by = clamp(y + rnd(-H * 0.34, H * 0.12), 40, H - 40);
            var c = pick(colors);
            ring(bx, by, c, { r1: rnd(60, 150), w: 3, life: 40 });
            for (var i = 0; i < 60; i++) {
              spark(bx, by, c, { speed: rnd(1, 9), life: rnd(30, 70), grav: 0.06, drag: 0.985 });
            }
            for (var j = 0; j < 8; j++) emojiP(bx, by, { speed: rnd(2, 7) });
          }, k * 230));
        })(k);
      }
    }

    function confettiStorm(color) {
      var colors = [color, "#fbbf24", "#a855f7", "#22d3ee", "#ffffff", "#34d399"];
      for (var i = 0; i < 150; i++) {
        confetti(rnd(0, W), rnd(-H * 0.25, 0), pick(colors), { spread: 1 });
      }
    }

    function boom(text, player) {
      clearFeedback();
      var color = player === 1 ? P1 : P2;
      bannerText(text, color);
      flash(player === 1 ? "p1" : "p2");
      shake("lg");
      confettiStorm(color);
      var r = player === 1 ? rect1 : rect2;
      fireworks(r ? r.x : W / 2, r ? r.y : H / 2, color);
    }

    function reset() {
      clearFeedback();
      bannerText("RESET!", "#e7ecf3");
      flash("white");
      shake("lg");
      var big = Math.max(W, H);
      ring(W / 2, H / 2, "#ffffff", { r0: big, r1: 0, w: 6, life: 34 });
      ring(W / 2, H / 2, "#a855f7", { r0: big * 0.8, r1: 0, w: 4, life: 40 });
      for (var i = 0; i < 90; i++) {
        spark(W / 2, H / 2, pick([P1, P2, "#ffffff", "#a855f7"]),
          { speed: rnd(3, 14), life: rnd(30, 70), grav: 0.05, drag: 0.97 });
      }
      for (i = 0; i < 40; i++) emojiP(W / 2, H * 0.5, { speed: rnd(4, 12) });
      celebrationTimers.push(setTimeout(function () { confettiStorm("#a855f7"); }, 220));
    }

    function shake(level) {
      if (!boardEl) return;
      var cls = "shake-" + (level || "sm");
      boardEl.classList.remove("shake-sm", "shake-md", "shake-lg");
      void boardEl.offsetWidth;
      boardEl.classList.add(cls);
      clearTimeout(shake._t);
      shake._t = setTimeout(function () { boardEl.classList.remove(cls); }, 660);
    }

    function flash(kind) {
      if (!flashEl) return;
      flashEl.className = "";
      void flashEl.offsetWidth;
      flashEl.classList.add(kind || "white");
      clearTimeout(flash._t);
      flash._t = setTimeout(function () { flashEl.className = ""; }, 540);
    }

    function bannerText(text, color) {
      if (!bannerEl) return;
      bannerEl.textContent = text;
      bannerEl.style.color = color || "#fff";
      bannerEl.classList.remove("show");
      void bannerEl.offsetWidth;
      bannerEl.classList.add("show");
      clearTimeout(bannerText._t);
      bannerText._t = setTimeout(function () { bannerEl.classList.remove("show"); }, 1550);
    }

    function clearFeedback() {
      celebrationTimers.forEach(function (timer) { clearTimeout(timer); });
      celebrationTimers = [];
      clearTimeout(bannerText._t);
      if (bannerEl) bannerEl.classList.remove("show");
      parts = []; rings = []; bolts = [];
    }

    function notice(text, player) {
      var color = player === 1 ? P1 : player === 2 ? P2 : "#ffffff";
      bannerText(text, color);
      var r = player === 1 ? rect1 : rect2;
      ring(r ? r.x : W / 2, r ? r.y : H / 2, color, { r1: 110, w: 3, life: 32 });
    }

    return {
      init: init,
      measure: measure,
      setGame: setGame,
      hit: hit,
      subtract: subtract,
      boom: boom,
      reset: reset,
      shake: shake,
      flash: flash,
      banner: bannerText,
      notice: notice,
      clearFeedback: clearFeedback,
      setPaused: setPaused
    };
  })();

  var state = Match.create();
  var names = { 1: "Sasha", 2: "Mandy" };
  var savedSessions = [];
  var tally = Tally.create(null, state);
  var showTally = true;
  try { showTally = Tally.visible(localStorage); } catch (e) {}

  try {
    var saved = Sessions.load(localStorage);
    state = saved.match;
    tally = saved.tally;
    savedSessions = saved.sessions;
  } catch (e) {}

  try {
    names = Sessions.loadNames(localStorage);
  } catch (e) {}

  var els = {
    1: {
      root: document.querySelector(".p1"),
      mid: document.querySelector(".p1 .mid"),
      score: document.querySelector('[data-score="1"]'),
      name: document.querySelector('[data-name="1"]'),
      undo: document.querySelector('[data-undo="1"]'),
      status: document.querySelector('[data-status="1"]'),
    },
    2: {
      root: document.querySelector(".p2"),
      mid: document.querySelector(".p2 .mid"),
      score: document.querySelector('[data-score="2"]'),
      name: document.querySelector('[data-name="2"]'),
      undo: document.querySelector('[data-undo="2"]'),
      status: document.querySelector('[data-status="2"]'),
    },
  };

  var goalLabel = document.getElementById("goal-label");

  function persistNames() {
    localStorage.setItem(
      NAMES_KEY,
      JSON.stringify({ p1: names[1], p2: names[2] })
    );
  }

  function render(i) {
    els[i].score.textContent = state["p" + i];
    els[i].score.style.setProperty("--score-digits", String(state["p" + i]).length);
    els[i].name.textContent = names[i];
    els[i].root.setAttribute("aria-label", names[i]);
    els[i].root.querySelector(".custom-amount").setAttribute("aria-label", "Custom amount for " + names[i]);
    els[i].name.setAttribute("aria-label", "Rename " + names[i]);
  }

  function updateUndo(i) {
    els[i].undo.disabled = tally["p" + i].length === 0;
  }

  function buzz(ms) {
    if (navigator.vibrate) navigator.vibrate(ms);
  }

  function bump(i) {
    var root = els[i].root;
    root.classList.remove("pop");
    void root.offsetWidth;
    root.classList.add("pop");
    setTimeout(function () {
      root.classList.remove("pop");
    }, 130);
  }

  function slam(i) {
    var root = els[i].root;
    root.classList.remove("slam");
    void root.offsetWidth;
    root.classList.add("slam");
    setTimeout(function () {
      root.classList.remove("slam");
    }, 380);
  }

  function updateLeader() {
    var a = state.p1, b = state.p2;
    els[1].root.classList.remove("leading", "trailing");
    els[2].root.classList.remove("leading", "trailing");
    if (Math.max(a, b) >= state.goal * 0.8 && Math.max(a, b) > 0) document.body.classList.add("overdrive");
    else document.body.classList.remove("overdrive");
    if (a === b) return;
    var lead = a > b ? 1 : 2;
    var other = lead === 1 ? 2 : 1;
    els[lead].root.classList.add("leading");
    els[other].root.classList.add("trailing");
  }

  function hasTurns() {
    return state.p1 || state.p2 || tally.p1.length || tally.p2.length;
  }

  function positionTally() {
    if (!showTally) return;
    var rect = els[1].mid.getBoundingClientRect();
    var panel = document.getElementById("turn-tally");
    panel.style.top = (rect.top + rect.height / 2) + "px";
    panel.style.maxHeight = Math.max(0, rect.height - 16) + "px";
  }

  function renderTally() {
    document.getElementById("turn-tally").hidden = !showTally;
    document.body.classList.toggle("show-tally", showTally);
    if (showTally) Tally.render(document.getElementById("tally-table"), tally, names, state);
    positionTally();
    FX.measure();
  }

  function updateMatch() {
    renderTally();
    document.getElementById("reset").disabled = !hasTurns();
    var goalText = "Goal: " + state.goal;
    if (goalLabel.textContent !== goalText) goalLabel.textContent = goalText;
    [1, 2].forEach(function (i) {
      var remaining = Math.max(0, state.goal - state["p" + i]);
      var status = state.winner === i ? "Winner · keep playing" :
        remaining === 0 ? "Goal reached" :
        remaining === 1 && state.goal >= 2 ? (state.settled ? "1 to goal" : "Match point") : "";
      if (els[i].status.textContent !== status) els[i].status.textContent = status;
      els[i].status.classList.toggle("winner", state.winner === i);
      els[i].root.classList.toggle("near-goal", remaining === 1 && state.goal >= 2);
    });
    updateLeader();
    FX.setGame(state.p1, state.p2, state.goal);
  }

  function celebrate(event, i) {
    if (!event) return;
    if (event === "win") {
      FX.boom(names[i] + " wins!", i);
      return;
    }
    var labels = { goal: "Goal reached!", comeback: "What a comeback!",
      tie: "All tied up!", lead: "Takes the lead!", matchpoint: "Match point!",
      near: "Goal in sight!", halfway: "Halfway there!" };
    // Once a match has a winner, this is a point to reach the goal, not to win.
    var text = event === "matchpoint" && state.settled ? "1 to goal!" : labels[event];
    FX.notice(text, event === "tie" ? 0 : i);
  }

  function ripple(host, clientX, clientY) {
    var rect = host.getBoundingClientRect();
    var size = Math.max(rect.width, rect.height) * 2;
    var s = document.createElement("span");
    s.className = "ripple";
    s.style.width = s.style.height = size + "px";
    s.style.left = clientX - rect.left + "px";
    s.style.top = clientY - rect.top + "px";
    if (getComputedStyle(host).position === "static") host.style.position = "relative";
    host.style.overflow = "hidden";
    host.appendChild(s);
    setTimeout(function () { s.remove(); }, 580);
  }

  function floatPlus(i, amount) {
    var span = document.createElement("span");
    span.className = "plus";
    span.textContent = (amount > 0 ? "+" : "") + amount;
    span.style.color = i === 1 ? "var(--p1)" : "var(--p2)";
    els[i].root.appendChild(span);
    setTimeout(function () {
      span.remove();
    }, 700);
  }

  function saveScore(next, nextTally) {
    try {
      Sessions.write(localStorage, { match: next, sessions: savedSessions, tally: nextTally });
    } catch (e) {
      document.getElementById("session-notice").textContent = "Could not save your score. Please free up storage and try again.";
      return false;
    }
    state = next;
    tally = nextTally;
    document.getElementById("session-notice").textContent = "";
    return true;
  }

  function change(i, delta) {
    if (!Number.isSafeInteger(delta) || delta < 0 || delta > 999999) return;
    var result = Match.advance(state, i, delta);
    // Record the actual addition if the total reaches JavaScript's integer limit.
    var amount = result.match["p" + i] - state["p" + i];
    if (delta > 0 && amount === 0) return;
    if (!saveScore(result.match, Tally.add(tally, i, amount))) return;
    render(i);
    updateUndo(i);
    updateMatch();
    slam(i);
    floatPlus(i, amount);
    buzz(12);
    if (amount > 0) FX.hit(i, amount);
    celebrate(result.event, i);
    Sound.play(result.event || "score", { player: i, amount: amount,
      score: state["p" + i], goal: state.goal });
    var scroll = document.querySelector(".tally-scroll");
    scroll.scrollTop = scroll.scrollHeight;
  }

  function undo(i) {
    var turns = tally["p" + i];
    if (!turns.length) return;
    var next = Match.correct(state, i, state["p" + i] - turns[turns.length - 1]);
    if (!saveScore(next, Tally.undo(tally, i))) return;
    render(i);
    updateUndo(i);
    slam(i);
    updateMatch();
    FX.clearFeedback();
    FX.flash(i === 1 ? "p1" : "p2");
    buzz(8);
    Sound.play("undo", { player: i, score: state["p" + i], goal: state.goal });
  }

  var dialog = document.getElementById("dialog");
  var sessionError = document.getElementById("session-error");

  function openReset() {
    if (!hasTurns()) return;
    Sound.cancel();
    sessionError.hidden = true;
    sessionError.textContent = "";
    document.getElementById("session-summary").textContent =
      names[1] + ": " + state.p1 + " · " + names[2] + ": " + state.p2;
    dialog.hidden = false;
    pinDialogs();
    FX.setPaused(true);
    document.getElementById("dialog-cancel").focus({ preventScroll: true });
  }

  function closeReset() {
    dialog.hidden = true;
    FX.setPaused(false);
    document.getElementById("reset").focus({ preventScroll: true });
  }

  function performReset() {
    if (dialog.hidden || !hasTurns()) return;
    var saved;
    try {
      saved = Sessions.saveAndReset(localStorage,
        { match: state, sessions: savedSessions, tally: tally }, names);
    } catch (e) {
      sessionError.textContent = "Could not save this session. Your scores are still here. Free up device storage or allow storage, then try again.";
      sessionError.hidden = false;
      return;
    }
    closeReset();
    state = saved.match;
    tally = saved.tally;
    savedSessions = saved.sessions;
    render(1);
    render(2);
    updateUndo(1);
    updateUndo(2);
    updateMatch();
    FX.reset();
    buzz(20);
    Sound.play("reset");
    document.getElementById("session-notice").textContent = "Session saved. Scores reset.";
    optionsButton.focus({ preventScroll: true });
  }

  var nameDialog = document.getElementById("name-dialog");
  var nameInput = document.getElementById("name-input");
  var editingName = null;

  function openName(i) {
    Sound.cancel();
    editingName = i;
    nameInput.value = names[i];
    nameDialog.hidden = false;
    pinDialogs();
    FX.setPaused(true);
    setTimeout(function () {
      nameInput.focus({ preventScroll: true });
      nameInput.select();
      pinDialogs();
    }, 0);
  }

  function closeName() {
    nameDialog.hidden = true;
    editingName = null;
    FX.setPaused(false);
  }

  function saveName() {
    if (editingName !== null) {
      var value = nameInput.value.trim();
      if (value) {
        names[editingName] = value;
        render(editingName);
        persistNames();
        renderTally();
      }
    }
    closeName();
  }

  var optionsDialog = document.getElementById("options-dialog");
  var optionsButton = document.getElementById("options");
  var goalInput = document.getElementById("goal-input");
  var goalError = document.getElementById("goal-error");
  var tallyInput = document.getElementById("tally-input");
  var soundInput = document.getElementById("sound-input");
  var volumeInput = document.getElementById("volume-input");
  var volumeLabel = document.getElementById("volume-label");
  var volumeValue = document.getElementById("volume-value");
  var soundTest = document.getElementById("sound-test");

  function audioDraft() {
    return { enabled: soundInput.checked, volume: Number(volumeInput.value) / 100 };
  }

  function updateAudioControls() {
    var draft = audioDraft();
    volumeInput.disabled = !draft.enabled;
    soundTest.disabled = !draft.enabled || draft.volume === 0;
    volumeLabel.classList.toggle("muted", !draft.enabled);
    volumeValue.textContent = volumeInput.value + "%";
    volumeInput.setAttribute("aria-valuetext", volumeInput.value + " percent");
  }

  function clearGoalError() {
    goalError.hidden = true;
    goalError.textContent = "";
    goalInput.removeAttribute("aria-invalid");
  }

  function openOptions() {
    Sound.cancel();
    tallyInput.checked = showTally;
    var audio = Sound.getSettings();
    soundInput.checked = audio.enabled;
    volumeInput.value = Math.round(audio.volume * 100);
    updateAudioControls();
    goalInput.value = state.goal;
    clearGoalError();
    optionsDialog.hidden = false;
    pinDialogs();
    optionsDialog.scrollTop = 0;
    optionsDialog.querySelector(".dialog-card").scrollTop = 0;
    FX.setPaused(true);
    setTimeout(function () {
      if (optionsDialog.hidden) return;
      goalInput.focus({ preventScroll: true });
      goalInput.select();
      pinDialogs();
    }, 0);
  }

  function closeOptions() {
    Sound.cancel();
    optionsDialog.hidden = true;
    FX.setPaused(false);
    optionsButton.focus({ preventScroll: true });
  }

  function saveOptions() {
    var goal = Match.parseGoal(goalInput.value);
    if (goal === null) {
      goalError.textContent = "Enter a whole number from 1 to 999999.";
      goalError.hidden = false;
      goalInput.setAttribute("aria-invalid", "true");
      goalInput.focus({ preventScroll: true });
      return;
    }
    var next = Match.setGoal(state, goal);
    try {
      Sessions.write(localStorage, { match: next, sessions: savedSessions, tally: tally });
      localStorage.setItem(Tally.settingsKey, String(tallyInput.checked));
    } catch (e) {
      goalError.textContent = "Could not save settings. Please free up storage and try again.";
      goalError.hidden = false;
      return;
    }
    showTally = tallyInput.checked;
    var changed = goal !== state.goal;
    Sound.setSettings(audioDraft());
    state = next;
    updateMatch();
    closeOptions();
    if (changed) {
      FX.clearFeedback();
      FX.banner("Goal set to " + goal, "#e7ecf3");
    }
  }

  var amountDialog = document.getElementById("amount-dialog");
  var amountDisplay = document.getElementById("amount-display");
  var amountSave = document.getElementById("amount-save");
  var amountPlayer = null;
  var amountDigits = "";

  function updateAmount() {
    amountDisplay.textContent = amountDigits || "0";
    amountSave.textContent = "Add " + (amountDigits || "0") + " points";
  }

  function openAmount(i) {
    Sound.cancel();
    amountPlayer = i;
    amountDigits = "";
    amountDialog.dataset.player = i;
    document.getElementById("amount-player").textContent = names[i] + " · Turn " + (tally["p" + i].length + 1);
    updateAmount();
    amountDialog.hidden = false;
    pinDialogs();
    FX.setPaused(true);
    amountDialog.querySelector('[data-key="1"]').focus({ preventScroll: true });
  }

  function closeAmount() {
    var player = amountPlayer;
    amountDialog.hidden = true;
    amountPlayer = null;
    FX.setPaused(false);
    if (player) els[player].root.querySelector(".custom-amount").focus({ preventScroll: true });
  }

  function enterAmount(key) {
    if (key === "clear") amountDigits = "";
    else if (key === "back") amountDigits = amountDigits.slice(0, -1);
    else if (/^\d$/.test(key) && amountDigits.length < 6) amountDigits = (amountDigits + key).replace(/^0+(?=\d)/, "");
    updateAmount();
  }

  function saveAmount() {
    if (amountPlayer === null) return;
    var player = amountPlayer;
    var amount = Tally.parseAmount(amountDigits || "0");
    if (amount === null) return;
    closeAmount();
    change(player, amount);
  }

  amountDialog.querySelectorAll("[data-key]").forEach(function (button) {
    button.addEventListener("click", function () { enterAmount(button.dataset.key); });
  });
  amountSave.addEventListener("click", saveAmount);
  document.getElementById("amount-cancel").addEventListener("click", closeAmount);
  amountDialog.addEventListener("click", function (e) {
    if (e.target === amountDialog) closeAmount();
  });

  function activeDialog() {
    if (!amountDialog.hidden) return amountDialog;
    if (!optionsDialog.hidden) return optionsDialog;
    if (!nameDialog.hidden) return nameDialog;
    if (!dialog.hidden) return dialog;
    return null;
  }

  function containFocus(e, modal) {
    if (e.key !== "Tab") return;
    var items = modal.querySelectorAll("input:not(:disabled), button:not(:disabled)");
    var first = items[0], last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || !modal.contains(document.activeElement))) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !modal.contains(document.activeElement))) {
      e.preventDefault(); first.focus();
    }
  }

  var vv = window.visualViewport;

  function pinDialogs() {
    if (!vv) return;
    var box = { top: vv.offsetTop, height: vv.height };
    [dialog, nameDialog, optionsDialog, amountDialog].forEach(function (d) {
      d.style.top = box.top + "px";
      d.style.height = box.height + "px";
      d.style.bottom = "auto";
    });
  }

  if (vv) {
    vv.addEventListener("resize", pinDialogs);
    vv.addEventListener("scroll", pinDialogs);
  }


  function playerIndex(player) {
    if (player.classList.contains("p1")) return 1;
    if (player.classList.contains("p2")) return 2;
    return 0;
  }

  function resolveControl(el) {
    if (!el || !el.closest) return null;
    if (el.closest("#reset")) return { kind: "reset" };
    if (el.closest("#options")) return { kind: "options" };
    var player = el.closest(".player");
    if (!player) return null;
    var i = playerIndex(player);
    if (!i) return null;
    var add = el.closest(".add");
    if (add) {
      return { kind: "add", i: i, delta: parseInt(add.getAttribute("data-add"), 10) };
    }
    if (el.closest(".custom-amount")) return { kind: "custom", i: i };
    if (el.closest(".undo")) return { kind: "undo", i: i };
    if (el.closest(".name")) return { kind: "name", i: i };
    return null;
  }

  function runControl(c) {
    if (!c) return;
    if (c.kind === "reset") openReset();
    else if (c.kind === "options") openOptions();
    else if (c.kind === "add") change(c.i, c.delta);
    else if (c.kind === "custom") openAmount(c.i);
    else if (c.kind === "undo") undo(c.i);
    else if (c.kind === "name") openName(c.i);
  }

  var RIPPLE_HOSTS = ".add, .custom-amount, .undo, #reset, #options";

  function press(el, fn) {
    el.addEventListener("pointerdown", function (e) {
      if (activeDialog()) return;
      if (e.pointerType === "touch") return; // touch is handled by touchstart
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      var host = el.closest && el.closest(RIPPLE_HOSTS);
      if (host) ripple(host, e.clientX, e.clientY);
      fn(e);
    });
    el.addEventListener("click", function (e) {
      if (activeDialog()) return;
      if (e.detail !== 0) return; // real pointer click; keyboard/AT only
      e.stopPropagation();
      fn(e);
    });
  }

  function onTouchStart(e) {
    if (activeDialog()) return;
    var touches = e.changedTouches || [];
    var handled = false;
    for (var k = 0; k < touches.length; k++) {
      if (activeDialog()) break;
      var t = touches[k];
      var el = document.elementFromPoint(t.clientX, t.clientY);
      var c = resolveControl(el);
      if (!c) continue;
      var host = el.closest && el.closest(RIPPLE_HOSTS);
      if (host) ripple(host, t.clientX, t.clientY);
      runControl(c);
      handled = true;
    }
    if (handled) e.preventDefault();
  }

  [1, 2].forEach(function (i) {
    press(els[i].root.querySelector(".custom-amount"), function () {
      openAmount(i);
    });

    els[i].root.querySelectorAll(".add").forEach(function (btn) {
      press(btn, function () {
        change(i, parseInt(btn.getAttribute("data-add"), 10));
      });
    });

    press(els[i].undo, function () {
      undo(i);
    });

    press(els[i].name, function () {
      openName(i);
    });
  });

  press(document.getElementById("reset"), function () {
    openReset();
  });
  press(optionsButton, openOptions);
  document.getElementById("options-save").addEventListener("click", saveOptions);
  document.getElementById("options-cancel").addEventListener("click", closeOptions);
  goalInput.addEventListener("input", clearGoalError);
  soundInput.addEventListener("change", function () {
    Sound.cancel();
    updateAudioControls();
  });
  volumeInput.addEventListener("input", function () {
    Sound.cancel();
    updateAudioControls();
  });
  soundTest.addEventListener("click", function () { Sound.preview(audioDraft()); });
  optionsDialog.addEventListener("click", function (e) {
    if (e.target === optionsDialog) closeOptions();
  });

  document.getElementById("dialog-confirm").addEventListener("click", performReset);
  document.getElementById("dialog-cancel").addEventListener("click", closeReset);
  dialog.addEventListener("click", function (e) {
    if (e.target === dialog) closeReset();
  });

  document.getElementById("name-save").addEventListener("click", saveName);
  document.getElementById("name-cancel").addEventListener("click", closeName);
  nameDialog.addEventListener("click", function (e) {
    if (e.target === nameDialog) closeName();
  });

  document.addEventListener("keydown", function (e) {
    var modal = activeDialog();
    if (modal) containFocus(e, modal);
    if (!amountDialog.hidden) {
      if (/^\d$/.test(e.key)) { e.preventDefault(); enterAmount(e.key); }
      else if (e.key === "Backspace" || e.key === "Delete") { e.preventDefault(); enterAmount("back"); }
      else if (e.key === "Escape") { e.preventDefault(); closeAmount(); }
      else if (e.key === "Enter" && document.activeElement.tagName !== "BUTTON") { e.preventDefault(); saveAmount(); }
      return;
    }
    if (!optionsDialog.hidden) {
      if (e.key === "Escape") { e.preventDefault(); closeOptions(); }
      else if (e.key === "Enter") {
        // Let buttons activate normally (including Test sound); Enter in a field saves.
        if (document.activeElement.tagName === "BUTTON") return;
        e.preventDefault();
        saveOptions();
      }
      return;
    }
    if (!nameDialog.hidden) {
      if (e.key === "Escape") closeName();
      else if (e.key === "Enter") saveName();
      return;
    }
    if (!dialog.hidden) {
      if (e.key === "Escape") closeReset();
      else if (e.key === "Enter" && document.activeElement.tagName !== "BUTTON") {
        e.preventDefault();
        performReset();
      }
      return;
    }
    if (e.key === "a" || e.key === "ArrowLeft") change(1, 5);
    else if (e.key === "l" || e.key === "ArrowRight") change(2, 5);
    else if (e.key === "Backspace") openReset();
  });

  render(1);
  render(2);
  updateUndo(1);
  updateUndo(2);
  updateMatch();

  document.addEventListener("touchstart", onTouchStart, { passive: false });

  window.addEventListener("resize", positionTally);
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(positionTally).observe(els[1].mid);
  }
  FX.init();
  FX.setGame(state.p1, state.p2, state.goal);
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () { positionTally(); FX.measure(); });
  }
})();
