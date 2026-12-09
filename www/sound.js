(function (root) {
  "use strict";

  function createSound(host) {
    var KEY = "simplescore.v1.audio";
    var MAX_VOICES = 24;
    var SCALE = [0, 2, 4, 7, 9]; // A major pentatonic: every cue shares a musical home.
    var settings = normalize(null);
    var context = null, master = null, limiter = null;
    var voices = [], pending = null, resuming = false, needsGesture = false;
    var resumeGeneration = 0;
    var unavailable = false;
    var doc = host.document;

    function normalize(value) {
      value = value && typeof value === "object" ? value : {};
      return {
        enabled: typeof value.enabled === "boolean" ? value.enabled : true,
        volume: typeof value.volume === "number" && isFinite(value.volume) ?
          Math.max(0, Math.min(1, value.volume)) : 0.5
      };
    }

    try { settings = normalize(JSON.parse(host.localStorage.getItem(KEY))); } catch (e) {}

    function hidden() { return !!(doc && doc.hidden); }

    function ignorePromise(result) {
      if (result && typeof result.then === "function") result.then(function () {}, function () {});
    }

    function disconnect(node) {
      if (node) { try { node.disconnect(); } catch (e) {} }
    }

    function dispose(voice) {
      if (voice.done) return;
      voice.done = true;
      host.clearTimeout(voice.timer);
      if (voice.osc) voice.osc.onended = null;
      disconnect(voice.osc);
      disconnect(voice.gain);
      disconnect(voice.filter);
      disconnect(voice.pan);
      var index = voices.indexOf(voice);
      if (index !== -1) voices.splice(index, 1);
    }

    function stop(voice, immediate) {
      if (voice.done) return;
      if (voice.cancelled && !immediate) return;
      voice.cancelled = true;
      var now = context.currentTime;
      try {
        if (immediate || voice.start > now) {
          voice.gain.gain.cancelScheduledValues(now);
          voice.gain.gain.setValueAtTime(0, now);
          voice.osc.stop(now);
        } else {
          // Hold the actual envelope level, then release gently to avoid a click.
          var elapsed = now - voice.start;
          var level = elapsed < 0.006 ? voice.peak * elapsed / 0.006 :
            voice.peak * Math.pow(0.001,
              Math.min(1, (elapsed - 0.006) / (voice.duration - 0.021)));
          voice.gain.gain.cancelScheduledValues(now);
          voice.gain.gain.setValueAtTime(Math.max(0, level), now);
          voice.gain.gain.linearRampToValueAtTime(0, now + 0.018);
          voice.osc.stop(now + 0.02);
        }
      } catch (e) {}
      host.clearTimeout(voice.timer);
      if (immediate) dispose(voice);
      else voice.timer = host.setTimeout(function () { dispose(voice); }, 60);
    }

    function cancel() {
      pending = null;
      resumeGeneration++;
      resuming = false;
      voices.slice().forEach(function (voice) { stop(voice, false); });
    }

    function suspend() {
      if (!context || !context.suspend || context.state === "closed") return;
      try { ignorePromise(context.suspend()); } catch (e) {}
    }

    function init() {
      if (context) return context.state !== "closed" && !unavailable;
      if (unavailable) return false;
      var AudioContext = host.AudioContext || host.webkitAudioContext;
      if (!AudioContext) { unavailable = true; return false; }
      try {
        context = new AudioContext();
        master = context.createGain();
        limiter = context.createDynamicsCompressor();
        master.gain.value = 0.75;
        limiter.threshold.value = -18;
        limiter.knee.value = 18;
        limiter.ratio.value = 8;
        limiter.attack.value = 0.003;
        limiter.release.value = 0.12;
        master.connect(limiter);
        limiter.connect(context.destination);
        context.onstatechange = function () {
          if (hidden()) { cancel(); if (context.state === "running") suspend(); }
          else if (!needsGesture) flush();
        };
        return true;
      } catch (e) {
        unavailable = true;
        disconnect(master);
        disconnect(limiter);
        try { if (context && context.close) ignorePromise(context.close()); } catch (err) {}
        return false;
      }
    }

    function pitch(step, player) {
      var octave = Math.floor(step / SCALE.length);
      var degree = step - octave * SCALE.length;
      // Tiny player-specific tuning and pan remain subtle on speakers or mono output.
      return 220 * Math.pow(2, (SCALE[degree] + octave * 12) / 12) * (player === 2 ? 1.004 : 1);
    }

    function voice(frequency, start, offset, duration, peak, pan, overtone, pop) {
      while (voices.length >= MAX_VOICES) stop(voices[0], true);
      var v = { start: start + offset,
        duration: duration, peak: peak, done: false };
      voices.push(v);
      try {
        v.osc = context.createOscillator();
        v.gain = context.createGain();
        v.filter = context.createBiquadFilter();
        v.osc.type = overtone ? "triangle" : "sine";
        v.filter.type = "lowpass";
        v.filter.frequency.value = overtone ? 1700 : 2400;
        v.filter.Q.value = 0.4;
        v.osc.frequency.setValueAtTime(frequency * (pop ? 1.42 : 1.035), v.start);
        v.osc.frequency.exponentialRampToValueAtTime(frequency, v.start + (pop ? 0.032 : 0.018));
        if (pop) v.osc.frequency.exponentialRampToValueAtTime(frequency * 0.92, v.start + duration);
        v.gain.gain.setValueAtTime(0, v.start);
        v.gain.gain.linearRampToValueAtTime(peak, v.start + 0.006);
        v.gain.gain.exponentialRampToValueAtTime(peak * 0.001, v.start + duration - 0.015);
        v.gain.gain.linearRampToValueAtTime(0, v.start + duration);
        v.osc.connect(v.filter);
        v.filter.connect(v.gain);
        if (context.createStereoPanner) {
          v.pan = context.createStereoPanner();
          v.pan.pan.value = pan;
          v.gain.connect(v.pan);
          v.pan.connect(master);
        } else v.gain.connect(master);
        v.osc.onended = function () { dispose(v); };
        v.osc.start(v.start);
        v.osc.stop(v.start + duration + 0.012);
        // Wall-clock fallback also cleans up when a suspended context cannot emit onended.
        v.timer = host.setTimeout(function () { stop(v, true); }, (offset + duration + 0.15) * 1000);
      } catch (e) { stop(v, true); }
    }

    function schedule(cue) {
      var data = cue.data;
      var player = data.player;
      var pan = player === 1 ? -0.16 : player === 2 ? 0.16 : 0;
      var volume = cue.settings.volume;
      var start = context.currentTime + 0.008;
      var progress = typeof data.score === "number" && data.goal > 0 ?
        Math.max(0, Math.min(1, data.score / data.goal)) : 0;
      var step = Math.min(4, Math.floor(progress * 5));
      // One rounded body plus a much quieter, filtered octave gives a tactile pluck.
      function pluck(note, offset, duration, strength, pop) {
        var frequency = pitch(note, player);
        voice(frequency, start, offset, duration, 0.14 * volume * strength, pan, false, pop);
        voice(frequency * 2, start, offset, Math.min(duration, 0.10),
          0.018 * volume * strength, pan, true, pop);
      }
      function phrase(notes, spacing, duration, strength) {
        notes.forEach(function (note, i) {
          pluck(note, i * spacing, i === notes.length - 1 ? duration : 0.14, strength, false);
        });
      }
      switch (cue.event) {
        case "win":
          phrase([0, 2, 3, 5], 0.095, 0.26, 0.8);
          [5, 7, 8].forEach(function (note) { pluck(note, 0.38, 0.60, 0.48, false); });
          break;
        case "goal": phrase([0, 2, 3, 5], 0.07, 0.30, 0.75); break;
        case "comeback": phrase([-1, 0, 2, 3, 5], 0.075, 0.20, 0.8); break;
        case "tie":
          pluck(0, 0, 0.25, 0.65, false);
          pluck(3, 0, 0.25, 0.55, false);
          break;
        case "lead": pluck(5, 0, 0.19, 0.85, false); break;
        case "halfway": phrase([2, 3], 0.075, 0.18, 0.65); break;
        case "near": phrase([3, 4, 5], 0.065, 0.16, 0.65); break;
        case "matchpoint":
          pluck(3, 0, 0.16, 0.65, false);
          pluck(5, 0.10, 0.24, 0.7, false);
          break;
        case "subtract": case "undo":
          pluck(step + 1, 0, 0.18, 0.6, true);
          pluck(step - 1, 0.065, 0.17, 0.45, false);
          break;
        case "reset": phrase([3, 2, 0], 0.075, 0.20, 0.6); break;
        default:
          var amount = typeof data.amount === "number" ? data.amount : 1;
          var count = amount > 3 ? 3 : amount > 1 ? 2 : 1;
          for (var i = 0; i < count; i++) pluck(step + i, i * 0.045, 0.15, count > 1 ? 0.8 : 1, true);
      }
    }

    function flush() {
      if (!pending || hidden() || needsGesture || unavailable || context.state !== "running") return;
      var cue = pending;
      pending = null;
      resumeGeneration++;
      resuming = false;
      try { schedule(cue); } catch (e) { cancel(); }
    }

    function resumeContext() {
      var generation = ++resumeGeneration;
      resuming = true;
      function finished(ok) {
        if (generation !== resumeGeneration) return;
        resuming = false;
        if (hidden()) { cancel(); suspend(); return; }
        if (ok) flush();
        else needsGesture = true; // Keep the latest cue available for a real gesture retry.
      }
      try {
        var result = context.resume();
        if (result && typeof result.then === "function") {
          result.then(function () { finished(true); }, function () { finished(false); });
        } else finished(true);
      } catch (e) { finished(false); }
    }

    function unlock(e) {
      // Chromium grants first-touch activation at touchend, not touchstart.
      // A pre-activation resume promise can stay pending forever: retry inside
      // the trusted event itself, never wait for that earlier promise to settle.
      if (e.isTrusted !== true || e.key === "Escape" || hidden() || !context || !pending || unavailable) return;
      if (!pending.settings.enabled || pending.settings.volume === 0 || context.state === "closed") return;
      var activation = host.navigator && host.navigator.userActivation;
      if (activation && activation.isActive === false) return;
      if (context.state === "running" && !needsGesture) return;
      needsGesture = false;
      resumeContext();
    }

    function request(event, data, config) {
      try {
        // Corrections interrupt even a pending first-gesture victory.
        if (event === "subtract" || event === "undo" || event === "reset") cancel();
        if (!config.enabled || config.volume === 0 || hidden()) return;
        if (!init()) return;
        // Keep only the latest interaction while unlocking; never accumulate a backlog.
        pending = { event: event, data: data || {}, settings: config };
        if (context.state === "running" && !needsGesture) { flush(); return; }
        if (resuming) return;
        needsGesture = false;
        resumeContext();
      } catch (e) { pending = null; }
    }

    function play(event, data) { request(event, data, settings); }

    function preview(draft) {
      cancel();
      request("score", { player: 1, amount: 3, score: 5, goal: 20 }, normalize(draft));
    }

    function getSettings() { return normalize(settings); }

    function setSettings(value) {
      cancel();
      settings = normalize(value);
      try { host.localStorage.setItem(KEY, JSON.stringify(settings)); } catch (e) {}
    }

    if (doc && doc.addEventListener) {
      // Capture also reaches controls whose click handlers stop propagation.
      doc.addEventListener("touchend", unlock, true);
      doc.addEventListener("click", unlock, true);
      doc.addEventListener("keydown", unlock, true);
      doc.addEventListener("visibilitychange", function () {
        if (!hidden()) return; // Showing the app never resumes audio on its own.
        needsGesture = true;
        cancel();
        suspend();
      });
    }

    return { play: play, preview: preview, cancel: cancel,
      getSettings: getSettings, setSettings: setSettings };
  }

  if (typeof module !== "undefined" && module.exports) module.exports = createSound;
  else root.SimpleScoreSound = createSound(root);
})(this);
