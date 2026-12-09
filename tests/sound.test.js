"use strict";

var assert = require("node:assert/strict");
var test = require("node:test");
var createSound = require("../www/sound.js");
var Match = require("../www/match.js");
var AUDIO_KEY = "simplescore.v1.audio";

function deferred() {
  var resolve, reject;
  var promise = new Promise(function (yes, no) { resolve = yes; reject = no; });
  return { promise: promise, resolve: resolve, reject: reject };
}

function Param() { this.value = 0; this.events = []; }
["setValueAtTime", "linearRampToValueAtTime", "exponentialRampToValueAtTime",
  "cancelScheduledValues"].forEach(function (method) {
  Param.prototype[method] = function (value, time) {
    this.events.push({ method: method, value: value, time: time });
  };
});

function environment(options) {
  options = options || {};
  var nodes = [], oscillators = [], timers = {}, nextTimer = 0, clock = 0;
  var listeners = {}, storage = {}, writes = [], contexts = [], maxLive = 0;
  function dispatch(type, properties, action) {
    var event = { type: type, isTrusted: false, eventPhase: 1 };
    Object.keys(properties || {}).forEach(function (key) { event[key] = properties[key]; });
    var items = listeners[type] || [];
    items.forEach(function (item) { if (item.capture) item.fn(event); });
    event.eventPhase = 2;
    if (action) action(event);
    event.eventPhase = 3;
    items.forEach(function (item) { if (!item.capture) item.fn(event); });
    event.eventPhase = 0;
    return event;
  }
  if (options.saved !== undefined) storage[AUDIO_KEY] = options.saved;
  function Node(kind) {
    this.kind = kind;
    this.connections = [];
    this.disconnected = false;
    this.gain = new Param();
    this.frequency = new Param();
    this.Q = new Param();
    this.pan = new Param();
    nodes.push(this);
  }
  Node.prototype.connect = function (node) { this.connections.push(node); };
  Node.prototype.disconnect = function () { this.disconnected = true; this.connections = []; };
  Node.prototype.start = function (time) {
    assert.equal(this.startTime, undefined, "a source starts exactly once");
    this.startTime = time;
  };
  Node.prototype.stop = function (time) { this.stopTime = time; };

  function FakeAudioContext() {
    if (options.constructorError) throw new Error("Audio unavailable");
    this.currentTime = 0;
    this.state = options.state || "running";
    this.destination = {};
    this.resumeCalls = 0;
    this.suspendCalls = 0;
    if (options.noPan) this.createStereoPanner = undefined;
    contexts.push(this);
  }
  FakeAudioContext.prototype.createGain = function () { return new Node("gain"); };
  FakeAudioContext.prototype.createBiquadFilter = function () { return new Node("filter"); };
  FakeAudioContext.prototype.createStereoPanner = function () { return new Node("pan"); };
  FakeAudioContext.prototype.createDynamicsCompressor = function () {
    var node = new Node("compressor");
    ["threshold", "knee", "ratio", "attack", "release"].forEach(function (key) { node[key] = new Param(); });
    return node;
  };
  FakeAudioContext.prototype.createOscillator = function () {
    if (options.nodeError) throw new Error("Cannot allocate source");
    var node = new Node("oscillator");
    oscillators.push(node);
    maxLive = Math.max(maxLive, oscillators.filter(function (osc) { return !osc.disconnected; }).length);
    return node;
  };
  FakeAudioContext.prototype.resume = function () {
    this.resumeCalls++;
    if (options.resumeError === "throw") throw new Error("Cannot resume");
    if (options.resumeError === "reject") return Promise.reject(new Error("Cannot resume"));
    if (options.unlock) return options.unlock.promise;
    this.state = "running";
    return Promise.resolve();
  };
  FakeAudioContext.prototype.suspend = function () {
    this.suspendCalls++;
    if (options.suspendError) return Promise.reject(new Error("Cannot suspend"));
    this.state = "suspended";
    return Promise.resolve();
  };
  FakeAudioContext.prototype.close = function () { this.state = "closed"; return Promise.resolve(); };

  var host = {
    AudioContext: options.unsupported || options.webkit ? undefined : FakeAudioContext,
    webkitAudioContext: options.webkit ? FakeAudioContext : undefined,
    localStorage: {
      getItem: function (key) {
        if (options.storageError) throw new Error("Storage denied");
        return storage[key] || null;
      },
      setItem: function (key, value) {
        if (options.storageError) throw new Error("Storage denied");
        storage[key] = value;
        writes.push(key);
      }
    },
    document: {
      hidden: false,
      addEventListener: function (event, fn, capture) {
        if (!listeners[event]) listeners[event] = [];
        listeners[event].push({ fn: fn, capture: !!capture });
      },
      dispatchEvent: function (event) { return dispatch(event.type, event); }
    },
    setTimeout: function (fn, delay) {
      var id = ++nextTimer;
      timers[id] = { fn: fn, time: clock + delay };
      return id;
    },
    clearTimeout: function (id) { delete timers[id]; }
  };
  var sound = createSound(host);
  return {
    sound: sound, host: host, nodes: nodes, oscillators: oscillators, contexts: contexts,
    storage: storage, writes: writes,
    dispatch: dispatch,
    maxLive: function () { return maxLive; },
    timerCount: function () { return Object.keys(timers).length; },
    visibility: function (hidden) {
      host.document.hidden = hidden;
      dispatch("visibilitychange");
    },
    endSources: function () {
      oscillators.slice().forEach(function (node) { if (node.onended) node.onended(); });
    },
    advance: function (ms) {
      clock += ms;
      contexts.forEach(function (context) { context.currentTime += ms / 1000; });
      Object.keys(timers).forEach(function (id) {
        var timer = timers[id];
        if (timer && timer.time <= clock) { delete timers[id]; timer.fn(); }
      });
    }
  };
}

function play(env, event, amount) {
  env.sound.play(event || "score", { player: 1, amount: amount || 1, score: 4, goal: 20 });
}

function duration(env) {
  return Math.max.apply(Math, env.oscillators.map(function (node) { return node.stopTime; })) -
    Math.min.apply(Math, env.oscillators.map(function (node) { return node.startTime; }));
}

test("startup, mute and enabled volume zero never construct an audio context", function () {
  [undefined, JSON.stringify({ enabled: false, volume: 0.5 }),
    JSON.stringify({ enabled: true, volume: 0 })].forEach(function (saved, index) {
    var env = environment({ saved: saved });
    assert.equal(env.contexts.length, 0, "startup is silent");
    if (!index) env.sound.setSettings({ enabled: false, volume: 0.5 });
    play(env, "win");
    env.sound.play("reset");
    env.sound.preview(env.sound.getSettings());
    ["touchend", "click", "keydown"].forEach(function (type) {
      env.dispatch(type, { isTrusted: true, key: "a" });
    });
    assert.equal(env.contexts.length, 0);
    assert.equal(env.timerCount(), 0);
  });
});

test("settings normalize corrupted saves and writes use only the separate audio key", function () {
  ["broken json", "null", "[]", JSON.stringify({ enabled: "false", volume: "0.9" })].forEach(function (saved) {
    assert.deepEqual(environment({ saved: saved }).sound.getSettings(), { enabled: true, volume: 0.5 });
  });
  var env = environment({ saved: JSON.stringify({ enabled: false, volume: 99 }) });
  assert.deepEqual(env.sound.getSettings(), { enabled: false, volume: 1 });
  env.sound.setSettings({ enabled: true, volume: -2 });
  assert.deepEqual(env.sound.getSettings(), { enabled: true, volume: 0 });
  env.sound.setSettings({ enabled: false, volume: NaN });
  assert.deepEqual(env.sound.getSettings(), { enabled: false, volume: 0.5 });
  assert.deepEqual(env.writes, [AUDIO_KEY, AUDIO_KEY]);
  var copy = env.sound.getSettings();
  copy.enabled = true;
  assert.equal(env.sound.getSettings().enabled, false);
  var blocked = environment({ storageError: true });
  assert.doesNotThrow(function () { blocked.sound.setSettings({ enabled: false, volume: 0.3 }); });
  assert.equal(blocked.sound.getSettings().volume, 0.3);
});

test("the first suspended gesture plays once after unlock and rapid gestures keep only the latest", async function () {
  var unlock = deferred();
  var env = environment({ state: "suspended", unlock: unlock, webkit: true });
  play(env, "win");
  assert.equal(env.oscillators.length, 0);
  for (var i = 0; i < 50; i++) play(env, "score", 7);
  assert.equal(env.contexts.length, 1);
  assert.equal(env.contexts[0].resumeCalls, 1);
  env.contexts[0].state = "running";
  unlock.resolve();
  await unlock.promise;
  assert.equal(env.oscillators.length, 6, "only the latest three-note score cue plays");
  env.contexts[0].onstatechange();
  assert.equal(env.oscillators.length, 6, "a running-state notification does not replay the cue");
  assert.ok(duration(env) < 0.26);
  assert.equal(env.nodes.filter(function (node) { return node.kind === "compressor"; }).length, 1);
});

test("resume errors, absent Web Audio, constructor and node failures never escape", async function () {
  for (var i = 0; i < 2; i++) {
    var env = environment({ state: "suspended", resumeError: i ? "reject" : "throw" });
    assert.doesNotThrow(function () { play(env, "win"); });
    await Promise.resolve();
    assert.equal(env.oscillators.length, 0);
    assert.doesNotThrow(function () { play(env); });
    await Promise.resolve();
  }
  var options = { state: "suspended", resumeError: "reject" };
  var recovered = environment(options);
  play(recovered);
  await Promise.resolve();
  options.resumeError = null;
  play(recovered);
  await Promise.resolve();
  assert.equal(recovered.oscillators.length, 2, "a later gesture can recover from a rejected resume");
  [{ unsupported: true }, { constructorError: true }, { nodeError: true }].forEach(function (options) {
    var failed = environment(options);
    assert.doesNotThrow(function () { play(failed); play(failed, "reset"); failed.sound.cancel(); });
    assert.equal(failed.timerCount(), 0);
  });
});

test("returning during an unsettled unlock retries immediately on the next authorized gesture", async function () {
  var old = deferred(), fresh = deferred();
  var options = { state: "suspended", unlock: old };
  var env = environment(options);
  play(env, "win");
  env.visibility(true);
  env.visibility(false);
  play(env, "score", 7);
  for (var i = 0; i < 50; i++) play(env, "score", 2);
  options.unlock = fresh;
  env.dispatch("touchend", { isTrusted: true });
  assert.equal(env.contexts[0].resumeCalls, 3, "returning does not wait for either earlier resume");
  env.contexts[0].state = "running";
  fresh.resolve();
  await fresh.promise;
  assert.equal(env.oscillators.length, 4, "only the latest returning gesture plays");
  old.reject(new Error("Late interrupted resume"));
  await old.promise.catch(function () {});
  play(env);
  assert.equal(env.contexts[0].resumeCalls, 3, "late failures cannot restore needsGesture after success");
  env.endSources();
  assert.equal(env.timerCount(), 0);
});

test("first touchend retries an unresolved touchstart resume synchronously and plays that point once", async function () {
  var old = deferred(), authorized = deferred();
  var options = { state: "suspended", unlock: old };
  var env = environment(options);
  play(env);
  assert.equal(env.contexts[0].resumeCalls, 1);
  assert.equal(env.oscillators.length, 0);
  options.unlock = authorized;
  env.host.document.dispatchEvent({ type: "touchend", isTrusted: true });
  assert.equal(env.contexts[0].resumeCalls, 2, "retry happens inside touchend before the original settles");
  assert.equal(env.contexts.length, 1);
  env.contexts[0].state = "running";
  authorized.resolve();
  await authorized.promise;
  assert.equal(env.oscillators.length, 2, "one body/overtone pair for the original point");
  env.contexts[0].onstatechange();
  old.resolve();
  await old.promise;
  env.dispatch("click", { isTrusted: true });
  assert.equal(env.oscillators.length, 2, "statechange, stale promise and compatibility click cannot replay it");
  assert.equal(env.contexts[0].resumeCalls, 2);
});

test("trusted click and keydown recover a hung resume with latest-only scheduling and stale-result isolation", async function () {
  for (var i = 0; i < 2; i++) {
    var old = deferred(), authorized = deferred();
    var options = { state: "suspended", unlock: old };
    var env = environment(options);
    play(env, "win");
    for (var j = 0; j < 50; j++) play(env, "score", 7);
    assert.equal(env.contexts[0].resumeCalls, 1, "ordinary queued requests do not build a resume backlog");
    options.unlock = authorized;
    var type = i ? "keydown" : "click";
    env.dispatch(type, { isTrusted: false, key: "a" });
    assert.equal(env.contexts[0].resumeCalls, 1, "synthetic events cannot unlock");
    env.host.navigator = { userActivation: { isActive: false } };
    env.dispatch(type, { isTrusted: true, key: "a" });
    assert.equal(env.contexts[0].resumeCalls, 1, "trusted events without activation cannot unlock");
    env.host.navigator.userActivation.isActive = true;
    env.dispatch(type, { isTrusted: true, key: "a" }, function () { play(env, "score", 2); });
    assert.equal(env.contexts[0].resumeCalls, 2, "a fresh authorized event retries a still-pending promise");
    env.contexts[0].state = "running";
    // The running-state event may beat either resume completion.
    env.contexts[0].onstatechange();
    authorized.resolve();
    await authorized.promise;
    assert.equal(env.oscillators.length, 4, "only the latest two-note point plays, not the older win");
    if (i) old.reject(new Error("Late original failure"));
    else old.resolve();
    await old.promise.catch(function () {});
    assert.equal(env.oscillators.length, 4, "a stale completion cannot duplicate a cue");
    play(env);
    assert.equal(env.contexts[0].resumeCalls, 2, "a stale rejection cannot re-lock a successful context");
    assert.equal(env.oscillators.length, 6);
  }
});

test("opening Test sound after a stuck touch unlock cancels gameplay and retries within its trusted click", async function () {
  var old = deferred(), authorized = deferred();
  var options = { state: "suspended", unlock: old };
  var env = environment(options);
  play(env, "win");
  env.sound.cancel(); // Opening Options discards the queued gameplay cue.
  options.unlock = authorized;
  env.dispatch("click", { isTrusted: true }, function () {
    env.sound.preview({ enabled: true, volume: 0.7 });
    assert.equal(env.contexts[0].resumeCalls, 2, "Test retries inside its own click handler");
  });
  env.contexts[0].state = "running";
  authorized.resolve();
  await authorized.promise;
  old.reject(new Error("Original resume failed after Test unlocked"));
  await old.promise.catch(function () {});
  assert.equal(env.oscillators.length, 4, "Test plays once; the cancelled victory cannot return");
  assert.equal(env.contexts.length, 1);
  assert.deepEqual(env.sound.getSettings(), { enabled: true, volume: 0.5 });
  assert.deepEqual(env.writes, []);
});

test("cancel, mute and background invalidate late unlocks without replay on foreground or reload", async function () {
  for (var i = 0; i < 3; i++) {
    var old = deferred();
    var env = environment({ state: "suspended", unlock: old });
    play(env, "win");
    if (i === 0) env.sound.cancel();
    else if (i === 1) env.sound.setSettings({ enabled: false, volume: 0.5 });
    else { env.visibility(true); env.visibility(false); }
    env.contexts[0].state = "running";
    old.resolve();
    await old.promise;
    env.contexts[0].onstatechange();
    env.dispatch("touchend", { isTrusted: true });
    assert.equal(env.oscillators.length, 0);
    assert.equal(env.contexts[0].resumeCalls, 1, "no pending cue means no gesture-only resume");
    var reload = environment({ saved: env.storage[AUDIO_KEY] });
    reload.dispatch("click", { isTrusted: true });
    assert.equal(reload.contexts.length, 0, "reloading saved settings does not unlock or replay anything");
  }
});

test("rapid overlapping victories have bounded source nodes, timers and complete cleanup", function () {
  var env = environment();
  for (var i = 0; i < 50; i++) play(env, "win");
  assert.ok(env.maxLive() <= 24, "the live oscillator cap includes scheduled future notes");
  assert.ok(env.timerCount() <= 24);
  env.oscillators.forEach(function (node) {
    assert.ok(isFinite(node.stopTime), "every source has an automatic finite stop");
  });
  env.endSources();
  assert.equal(env.timerCount(), 0, "onended clears fallback timers");
  assert.ok(env.nodes.filter(function (node) { return node.kind !== "compressor"; }).slice(1)
    .every(function (node) { return node.disconnected; }));
  play(env, "win");
  env.advance(1500);
  assert.equal(env.timerCount(), 0, "fallback cleanup works without onended");
  assert.ok(env.oscillators.every(function (node) { return node.disconnected; }));
});

test("corrections cancel scheduled victory notes and replace a pending unlock cue", async function () {
  ["subtract", "undo", "reset"].forEach(function (event) {
    var env = environment();
    play(env, "win");
    var victory = env.oscillators.slice();
    env.contexts[0].currentTime = 0.12;
    play(env, event);
    victory.forEach(function (node) {
      assert.ok(node.stopTime <= 0.14, "no old victory note can start later");
    });
    env.advance(70);
    assert.ok(victory.every(function (node) { return node.disconnected; }));
    assert.ok(env.oscillators.length > victory.length, "the correction has its own cue");
  });
  var unlock = deferred();
  var pending = environment({ state: "suspended", unlock: unlock });
  play(pending, "win");
  play(pending, "undo");
  pending.contexts[0].state = "running";
  unlock.resolve();
  await unlock.promise;
  assert.equal(pending.oscillators.length, 4, "only the descending correction is scheduled");
});

test("backgrounding clears queued and future notes; visibility alone cannot resume", async function () {
  var env = environment();
  play(env, "win");
  env.visibility(true);
  assert.equal(env.contexts[0].suspendCalls, 1);
  env.advance(70);
  assert.ok(env.oscillators.every(function (node) { return node.disconnected; }));
  var count = env.oscillators.length;
  play(env, "win");
  env.visibility(false);
  assert.equal(env.contexts[0].resumeCalls, 0);
  assert.equal(env.oscillators.length, count);
  play(env);
  await Promise.resolve();
  assert.equal(env.contexts[0].resumeCalls, 1);
  assert.equal(env.oscillators.length, count + 2);

  var unlock = deferred();
  var pending = environment({ state: "suspended", unlock: unlock });
  play(pending, "win");
  pending.visibility(true);
  pending.contexts[0].state = "running";
  unlock.resolve();
  await unlock.promise;
  pending.visibility(false);
  assert.equal(pending.oscillators.length, 0, "the first-gesture victory cannot leak after backgrounding");
  var rejected = environment({ suspendError: true });
  play(rejected);
  rejected.visibility(true);
  await Promise.resolve();
});

test("draft previews can override mute without altering live or persisted settings", function () {
  var env = environment({ saved: JSON.stringify({ enabled: false, volume: 0.2 }) });
  env.sound.preview({ enabled: true, volume: 0.8 });
  assert.equal(env.oscillators.length, 4);
  assert.deepEqual(env.sound.getSettings(), { enabled: false, volume: 0.2 });
  assert.deepEqual(env.writes, []);
  env.sound.cancel();
  env.advance(70);
  play(env);
  assert.equal(env.oscillators.length, 4, "cancelled draft cannot change gameplay mute");
  var stored = createSound(env.host);
  assert.deepEqual(stored.getSettings(), { enabled: false, volume: 0.2 });
});

test("win supersedes an overshooting point cue with a longer consonant finish", function () {
  var result = Match.advance(Match.create({ p1: 9, goal: 10, winner: 0 }), 1, 7);
  var win = environment();
  win.sound.play(result.event || "score", { player: 1, amount: 7, score: result.match.p1, goal: 10 });
  var point = environment();
  play(point, "score", 7);
  assert.ok(duration(win) > 0.9 && duration(win) < 1.1);
  assert.ok(duration(point) < 0.26);
  var chord = win.oscillators.filter(function (node) { return node.type === "sine" && node.startTime > 0.38; });
  assert.equal(chord.length, 3);
  var frequencies = chord.map(function (node) { return node.frequency.events[1].value; });
  assert.ok(Math.abs(frequencies[2] / frequencies[0] - Math.pow(2, 7 / 12)) < 0.001);
  var count = win.oscillators.length;
  var another = environment();
  play(another, "win", 1);
  assert.equal(count, another.oscillators.length, "a multi-point win is one victory, not extra score pops");
  var recovery = environment();
  play(recovery, "comeback");
  assert.ok(duration(recovery) > 0.48 && duration(recovery) < 0.55);
});

test("multi-point cues rise quickly, player pan is subtle, and volume scales the envelope", function () {
  [2, 3, 4, 5, 6, 7].forEach(function (amount) {
    var env = environment();
    play(env, "score", amount);
    var bodies = env.oscillators.filter(function (node) { return node.type === "sine"; });
    assert.ok(bodies.length >= 2 && bodies.length <= 3);
    assert.ok(duration(env) < 0.26);
    for (var i = 1; i < bodies.length; i++) {
      assert.ok(bodies[i].startTime > bodies[i - 1].startTime);
      assert.ok(bodies[i].frequency.events[1].value > bodies[i - 1].frequency.events[1].value);
    }
  });
  function peak(volume, player, score) {
    var env = environment();
    env.sound.setSettings({ enabled: true, volume: volume });
    env.sound.play("score", { player: player, amount: 1, score: score, goal: 20 });
    var gain = env.nodes.filter(function (node) { return node.kind === "gain"; })[1];
    var pan = env.nodes.filter(function (node) { return node.kind === "pan"; })[0];
    assert.ok(Math.abs(pan.pan.value) <= 0.2);
    return { gain: gain.gain.events[1].value, frequency: env.oscillators[0].frequency.events[1].value };
  }
  var quiet = peak(0.25, 1, 1), full = peak(1, 2, 19);
  assert.equal(full.gain, quiet.gain * 4);
  assert.ok(full.frequency > quiet.frequency, "goal progress raises the pentatonic pitch");
});

test("older Web Audio without stereo panning still plays and cleans up", function () {
  var env = environment({ webkit: true, noPan: true });
  play(env, "win");
  assert.ok(env.oscillators.length > 0);
  assert.equal(env.nodes.filter(function (node) { return node.kind === "pan"; }).length, 0);
  env.endSources();
  assert.equal(env.timerCount(), 0);
  assert.ok(env.oscillators.every(function (node) { return node.disconnected; }));
});
