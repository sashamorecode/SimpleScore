"use strict";
var assert = require("node:assert/strict");
var test = require("node:test");
var Match = require("../www/match.js");
var Tally = require("../www/tally.js");
var Sessions = require("../www/sessions.js");

function storage() {
  var values = {};
  return { getItem: function (key) { return values[key] || null; },
    setItem: function (key, value) { values[key] = value; } };
}
function add(data, player, amount) {
  return { match: Match.advance(data.match, player, amount).match,
    tally: Tally.add(data.tally, player, amount), sessions: data.sessions };
}

test("custom amounts accept zero and six-digit whole points only", function () {
  ["", "-1", "1.5", "1e3", "1000000", "NaN", "12x"].forEach(function (value) {
    assert.equal(Tally.parseAmount(value), null);
  });
  assert.equal(Tally.parseAmount("0"), 0);
  assert.equal(Tally.parseAmount(" 125 "), 125);
  assert.equal(Tally.parseAmount("999999"), 999999);
});

test("independent turns, including zero, persist and can be undone after reopening", function () {
  var store = storage();
  var data = Sessions.load(store);
  data = add(data, 1, 5);
  data = add(data, 1, 10);
  data = add(data, 2, 0);
  data = add(data, 2, 123);
  Sessions.write(store, data);
  data = Sessions.load(store);
  assert.deepEqual(data.tally, { p1: [5, 10], p2: [0, 123], opening1: 0, opening2: 0 });
  var before = data.tally;
  data.match = Match.correct(data.match, 1, data.match.p1 - data.tally.p1.at(-1));
  data.tally = Tally.undo(data.tally, 1);
  Sessions.write(store, data);
  assert.deepEqual(before.p1, [5, 10], "undo is immutable");
  data = Sessions.load(store);
  assert.equal(data.match.p1, 5);
  assert.deepEqual(data.tally.p1, [5]);
  assert.deepEqual(data.tally.p2, [0, 123]);
});

test("older and inconsistent saves retain totals without fabricating historical turns", function () {
  var scores = { p1: 24, p2: 18 };
  var tally = Tally.create(null, scores);
  assert.deepEqual(tally, { p1: [], p2: [], opening1: 24, opening2: 18 });
  tally = Tally.add(tally, 1, 10);
  assert.deepEqual(Tally.create(tally, { p1: 34, p2: 18 }), tally);
  [{ p1: [24, -1], opening1: 1 }, { p1: ["24"], opening1: 0 },
    { p1: [23], opening1: 0 }, { p1: [], opening1: NaN }].forEach(function (invalid) {
    assert.deepEqual(Tally.create(invalid, scores), Tally.create(null, scores));
  });
});

test("saving archives the tally and reset starts clean while preserving earlier points", function () {
  var store = storage();
  store.setItem("simplescore.v1", JSON.stringify({ p1: 24, p2: 18 }));
  var data = add(Sessions.load(store), 1, 5);
  data = add(data, 2, 10);
  var saved = Sessions.saveAndReset(store, data, { 1: "A", 2: "B" });
  assert.deepEqual(saved.sessions[0].tally, data.tally);
  assert.deepEqual(saved.tally, { p1: [], p2: [], opening1: 0, opening2: 0 });
  assert.deepEqual(Sessions.load(store), saved);
});

test("zero-point games can be saved once and stay in the archive", function () {
  var store = storage();
  var data = add(Sessions.load(store), 1, 0);
  var saved = Sessions.saveAndReset(store, data, { 1: "A", 2: "B" });
  assert.equal(saved.sessions.length, 1);
  assert.deepEqual(Sessions.load(store), saved);
  assert.equal(Sessions.saveAndReset(store, saved, { 1: "A", 2: "B" }), saved);
});

test("hiding the tally persists without discarding turns", function () {
  var store = storage();
  var data = add(Sessions.load(store), 1, 5);
  assert.equal(Tally.visible(store), true);
  store.setItem(Tally.settingsKey, "false");
  Sessions.write(store, data);
  assert.equal(Tally.visible(store), false);
  assert.deepEqual(Sessions.load(store).tally.p1, [5]);
  store.setItem(Tally.settingsKey, "true");
  assert.equal(Tally.visible(store), true);
});
