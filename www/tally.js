(function (root) {
  "use strict";

  var SETTINGS_KEY = "simplescore.v1.tally";

  function validAmount(value) {
    return Number.isSafeInteger(value) && value >= 0;
  }

  function parseAmount(text) {
    text = String(text).trim();
    return /^\d{1,6}$/.test(text) ? Number(text) : null;
  }

  function create(saved, scores) {
    saved = saved || {};
    var tally = {};
    [1, 2].forEach(function (player) {
      var key = "p" + player;
      var turns = saved[key];
      var opening = saved["opening" + player];
      var total = validAmount(scores[key]) ? scores[key] : 0;
      var valid = Array.isArray(turns) && turns.every(validAmount) && validAmount(opening) &&
        turns.reduce(function (sum, amount) { return sum + amount; }, opening) === total;
      tally[key] = valid ? turns.slice() : [];
      // Older saves have totals but no turn history. Never invent those turns.
      tally["opening" + player] = valid ? opening : total;
    });
    return tally;
  }

  function add(tally, player, amount) {
    var next = Object.assign({}, tally);
    next["p" + player] = tally["p" + player].concat([amount]);
    return next;
  }

  function undo(tally, player) {
    var next = Object.assign({}, tally);
    next["p" + player] = tally["p" + player].slice(0, -1);
    return next;
  }

  function visible(storage) {
    try { return storage.getItem(SETTINGS_KEY) !== "false"; } catch (e) { return true; }
  }

  function render(table, tally, names, scores, numbersOnly) {
    table.textContent = "";
    if (numbersOnly) {
      var headings = table.createTHead();
      headings.className = "sr-only";
      var heading = headings.insertRow();
      [1, 2].forEach(function (player) {
        var th = document.createElement("th");
        th.scope = "col";
        th.textContent = names[player];
        heading.appendChild(th);
      });
      var turns = table.createTBody();
      function points(label, a, b) {
        var tr = turns.insertRow();
        [a, b].forEach(function (value, index) {
          var td = tr.insertCell();
          td.textContent = value === undefined ? "" : value;
          td.setAttribute("aria-label", label + ", " + names[index + 1] + ": " +
            (value === undefined ? "not played" : value));
        });
      }
      if (tally.opening1 || tally.opening2) points("Earlier points", tally.opening1, tally.opening2);
      for (var turn = 0; turn < Math.max(tally.p1.length, tally.p2.length); turn++) {
        points("Turn " + (turn + 1), tally.p1[turn], tally.p2[turn]);
      }
      return;
    }
    function row(parent, label, a, b, heading) {
      var tr = document.createElement("tr");
      [label, a, b].forEach(function (value, index) {
        var cell = document.createElement(heading || index === 0 ? "th" : "td");
        if (cell.tagName === "TH") cell.scope = heading ? "col" : "row";
        cell.textContent = value;
        tr.appendChild(cell);
      });
      parent.appendChild(tr);
    }
    var head = table.createTHead();
    row(head, "Turn", names[1], names[2], true);
    var body = table.createTBody();
    if (tally.opening1 || tally.opening2) row(body, "Earlier points", tally.opening1, tally.opening2);
    var count = Math.max(tally.p1.length, tally.p2.length);
    for (var i = 0; i < count; i++) {
      row(body, i + 1, tally.p1[i] === undefined ? "—" : tally.p1[i],
        tally.p2[i] === undefined ? "—" : tally.p2[i]);
    }
    if (!count && !tally.opening1 && !tally.opening2) {
      var cell = body.insertRow().insertCell();
      cell.colSpan = 3;
      cell.className = "tally-empty";
      cell.textContent = "Your turns will appear here";
    }
    row(table.createTFoot(), "Total", scores.p1, scores.p2);
  }

  var api = { create: create, add: add, undo: undo, parseAmount: parseAmount,
    visible: visible, settingsKey: SETTINGS_KEY, render: render };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SimpleScoreTally = api;
})(this);
