(function (root) {
  "use strict";

  var Match = typeof module !== "undefined" && module.exports ? require("./match.js") : root.SimpleScoreMatch;
  var Tally = typeof module !== "undefined" && module.exports ? require("./tally.js") : root.SimpleScoreTally;
  var KEY = "simplescore.v1";
  var NAMES_KEY = "simplescore.v1.names";

  function playerName(value, player) {
    return typeof value === "string" && value.trim() && value !== "Player " + player ?
      value.trim().slice(0, 24) : player === 1 ? "Sasha" : "Mandy";
  }

  function loadNames(storage) {
    var saved = JSON.parse(storage.getItem(NAMES_KEY) || "null") || {};
    return { 1: playerName(saved.p1, 1), 2: playerName(saved.p2, 2) };
  }

  function validSession(session) {
    return session && typeof session === "object" &&
      Number.isSafeInteger(session.p1) && session.p1 >= 0 &&
      Number.isSafeInteger(session.p2) && session.p2 >= 0 &&
      (session.p1 > 0 || session.p2 > 0 ||
        (session.tally && (Tally.create(session.tally, session).p1.length > 0 ||
          Tally.create(session.tally, session).p2.length > 0))) &&
      typeof session.savedAt === "string" && isFinite(Date.parse(session.savedAt));
  }

  function load(storage) {
    var saved = JSON.parse(storage.getItem(KEY) || "null") || {};
    return {
      match: Match.create(saved),
      tally: Tally.create(saved.tally, Match.create(saved)),
      sessions: Array.isArray(saved.sessions) ? saved.sessions.filter(validSession) : []
    };
  }

  function write(storage, data) {
    // Keep the current match and archive in one write so a saved score can never
    // reload as an unfinished match and be counted a second time.
    var saved = Object.assign({}, data.match, { sessions: data.sessions,
      tally: Tally.create(data.tally, data.match) });
    storage.setItem(KEY, JSON.stringify(saved));
  }

  function saveAndReset(storage, data, names, date) {
    var tally = Tally.create(data.tally, data.match);
    if (!data.match.p1 && !data.match.p2 && !tally.p1.length && !tally.p2.length) return data;
    var session = {
      p1: data.match.p1,
      p2: data.match.p2,
      p1Name: playerName(names[1], 1),
      p2Name: playerName(names[2], 2),
      goal: data.match.goal,
      tally: tally,
      savedAt: (date || new Date()).toISOString()
    };
    var match = Match.reset(data.match);
    var next = { match: match, tally: Tally.create(null, match), sessions: data.sessions.concat([session]) };
    // Do not change the live match or archive if storage is full or unavailable.
    write(storage, next);
    return next;
  }

  function totals(sessions) {
    return sessions.reduce(function (sum, session) {
      sum.p1 += session.p1;
      sum.p2 += session.p2;
      return sum;
    }, { p1: 0, p2: 0 });
  }

  var api = { load: load, loadNames: loadNames, playerName: playerName,
    write: write, saveAndReset: saveAndReset, totals: totals };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SimpleScoreSessions = api;
})(this);
