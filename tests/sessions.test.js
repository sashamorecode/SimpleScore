"use strict";

var assert = require("node:assert/strict");
var test = require("node:test");
var Match = require("../www/match.js");
var Sessions = require("../www/sessions.js");
var KEY = "simplescore.v1";
var NAMES_KEY = "simplescore.v1.names";

function storage() {
  var values = {};
  return {
    writes: 0,
    getItem: function (key) { return values[key] || null; },
    setItem: function (key, value) { this.writes++; values[key] = value; }
  };
}

test("defaults map Sasha to player 1 and Mandy to player 2 while preserving custom names", function () {
  var store = storage();
  assert.deepEqual(Sessions.loadNames(store), { 1: "Sasha", 2: "Mandy" });
  store.setItem(NAMES_KEY, JSON.stringify({ p1: "Player 1", p2: "Player 2" }));
  assert.deepEqual(Sessions.loadNames(store), { 1: "Sasha", 2: "Mandy" });
  store.setItem(NAMES_KEY, JSON.stringify({ p1: "Alex", p2: "  Robin  " }));
  assert.deepEqual(Sessions.loadNames(store), { 1: "Alex", 2: "Robin" });
  store.setItem(NAMES_KEY, JSON.stringify({ p1: {}, p2: " " }));
  assert.deepEqual(Sessions.loadNames(store), { 1: "Sasha", 2: "Mandy" });
});

test("legacy current scores and goals survive without being counted as saved sessions", function () {
  var store = storage();
  store.setItem(KEY, JSON.stringify({ p1: 24, p2: 18, goal: 21 }));
  var data = Sessions.load(store);
  assert.equal(data.match.p1, 24);
  assert.equal(data.match.p2, 18);
  assert.equal(data.match.goal, 21);
  assert.equal(data.match.winner, 1);
  assert.deepEqual(data.sessions, []);
  assert.deepEqual(Sessions.totals(data.sessions), { p1: 0, p2: 0 });
});

test("saving atomically archives exact scores and resets scores and winner while keeping the goal", function () {
  var store = storage();
  var data = { match: Match.create({ p1: 31, p2: 14, goal: 30, winner: 1 }), sessions: [] };
  var names = Sessions.loadNames(store);
  var date = new Date("2026-11-01T12:30:00.000Z");
  var saved = Sessions.saveAndReset(store, data, names, date);
  assert.equal(store.writes, 1, "archive and reset use the same storage write");
  assert.deepEqual(saved.match, Match.reset(data.match));
  assert.deepEqual(saved.sessions, [{ p1: 31, p2: 14, p1Name: "Sasha", p2Name: "Mandy",
    goal: 30, tally: { p1: [], p2: [], opening1: 31, opening2: 14 }, savedAt: date.toISOString() }]);
  assert.equal(data.match.p1, 31);
  assert.equal(data.sessions.length, 0, "the caller changes live state only after a successful write");
  assert.deepEqual(Sessions.load(store), saved);
  assert.equal(Sessions.saveAndReset(store, saved, names), saved);
  assert.equal(store.writes, 1, "an empty match cannot create duplicate sessions");
});

test("multiple sessions accumulate across restarts and later scoring, corrections and options retain the archive", function () {
  var store = storage();
  var names = Sessions.loadNames(store);
  var data = Sessions.load(store);
  data.match = Match.advance(data.match, 1, 7).match;
  data.match = Match.advance(data.match, 2, 5).match;
  data = Sessions.saveAndReset(store, data, names);
  data = Sessions.load(store);
  data.match = Match.advance(data.match, 1, 4).match;
  data.match = Match.correct(data.match, 1, 3);
  data.match = Match.advance(data.match, 2, 3).match;
  data.match = Match.setGoal(data.match, 40);
  Sessions.write(store, data);
  data = Sessions.load(store);
  assert.deepEqual(Sessions.totals(data.sessions), { p1: 7, p2: 5 }, "unfinished points are excluded");
  data = Sessions.saveAndReset(store, data, { 1: "Alex", 2: "Robin" });
  data = Sessions.load(store);
  assert.deepEqual(Sessions.totals(data.sessions), { p1: 10, p2: 8 });
  assert.equal(data.sessions.length, 2);
  assert.equal(data.sessions[0].p1Name, "Sasha", "renaming never rewrites historical names");
  assert.equal(data.sessions[1].p1Name, "Alex");
  assert.equal(data.match.goal, 40);
  assert.equal(data.match.p1, 0);
});

test("a session with points on only one side can be saved before reaching the goal", function () {
  var store = storage();
  var data = { match: Match.create({ p2: 2 }), sessions: [] };
  var saved = Sessions.saveAndReset(store, data, Sessions.loadNames(store));
  assert.deepEqual(Sessions.totals(saved.sessions), { p1: 0, p2: 2 });
});

test("a failed save leaves the existing match and archive intact and a retry saves once", function () {
  var store = storage();
  var data = { match: Match.create({ p1: 12, p2: 9 }), sessions: [] };
  var names = Sessions.loadNames(store);
  Sessions.write(store, data);
  var before = store.getItem(KEY);
  var setItem = store.setItem;
  store.setItem = function () { throw new Error("Storage full"); };
  assert.throws(function () { Sessions.saveAndReset(store, data, names); }, /Storage full/);
  assert.equal(store.getItem(KEY), before);
  assert.equal(data.match.p1, 12);
  assert.equal(data.match.p2, 9);
  assert.deepEqual(data.sessions, []);
  store.setItem = setItem;
  var saved = Sessions.saveAndReset(store, data, names);
  assert.equal(saved.sessions.length, 1);
  assert.deepEqual(Sessions.totals(saved.sessions), { p1: 12, p2: 9 });
});

test("malformed archive entries cannot poison totals and read failures are reported to the caller", function () {
  var store = storage();
  var valid = { p1: 3, p2: 5, savedAt: "2026-11-01T12:30:00.000Z" };
  store.setItem(KEY, JSON.stringify({ p1: 7, sessions: [valid, null, {},
    { p1: "3", p2: 2, savedAt: valid.savedAt },
    { p1: -3, p2: 2, savedAt: valid.savedAt },
    { p1: 3, p2: 2, savedAt: "invalid" }] }));
  var data = Sessions.load(store);
  assert.deepEqual(data.sessions, [valid]);
  assert.deepEqual(Sessions.totals(data.sessions), { p1: 3, p2: 5 });
  assert.equal(data.match.p1, 7);
  store.setItem(KEY, "invalid json");
  assert.throws(function () { Sessions.load(store); });
  assert.throws(function () {
    Sessions.load({ getItem: function () { throw new Error("Storage denied"); } });
  }, /Storage denied/);
});
