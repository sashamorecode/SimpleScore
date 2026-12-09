(function () {
  "use strict";

  var Sessions = window.SimpleScoreSessions;

  function element(tag, className, text) {
    var el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
  }

  function render() {
    var data;
    try {
      data = Sessions.load(localStorage);
    } catch (e) {
      document.getElementById("history-error").hidden = false;
      document.querySelector(".totals-section").hidden = true;
      document.querySelector(".sessions-section").hidden = true;
      return;
    }
    document.getElementById("history-error").hidden = true;
    document.querySelector(".totals-section").hidden = false;
    document.querySelector(".sessions-section").hidden = false;

    var names = { 1: "Sasha", 2: "Mandy" };
    try { names = Sessions.loadNames(localStorage); } catch (e) {}
    var totals = Sessions.totals(data.sessions);
    [1, 2].forEach(function (player) {
      document.getElementById("total-name-" + player).textContent = names[player];
      document.getElementById("total-score-" + player).textContent = totals["p" + player].toLocaleString();
    });
    var count = data.sessions.length;
    document.getElementById("session-count").textContent = count === 0 ? "No saved sessions yet" :
      count + " saved session" + (count === 1 ? "" : "s");
    document.getElementById("history-empty").hidden = count > 0;
    var list = document.getElementById("session-list");
    list.textContent = "";
    data.sessions.slice().reverse().forEach(function (session, index) {
      var item = element("li", "session-card", "");
      var heading = element("div", "session-heading", "");
      heading.appendChild(element("span", "", "Session " + (count - index)));
      var date = element("time", "", new Date(session.savedAt).toLocaleString(undefined,
        { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }));
      date.dateTime = session.savedAt;
      heading.appendChild(date);
      item.appendChild(heading);
      [1, 2].forEach(function (player) {
        var row = element("div", "session-player session-p" + player, "");
        row.appendChild(element("span", "", Sessions.playerName(session["p" + player + "Name"], player)));
        row.appendChild(element("strong", "", session["p" + player].toLocaleString()));
        item.appendChild(row);
      });
      item.appendChild(element("div", "session-goal", "Goal: " + session.goal));
      if (window.SimpleScoreTally.visible(localStorage) && session.tally) {
        var details = element("details", "session-turns", "");
        details.appendChild(element("summary", "", "Turn tally"));
        var scroll = element("div", "tally-scroll", "");
        scroll.tabIndex = 0;
        scroll.setAttribute("role", "region");
        scroll.setAttribute("aria-label", "Saved turn scores");
        var table = element("table", "tally-table", "");
        table.setAttribute("aria-label", "Session " + (count - index) + " turn scores");
        window.SimpleScoreTally.render(table, window.SimpleScoreTally.create(session.tally, session),
          { 1: Sessions.playerName(session.p1Name, 1), 2: Sessions.playerName(session.p2Name, 2) }, session);
        scroll.appendChild(table);
        details.appendChild(scroll);
        item.appendChild(details);
      }
      list.appendChild(item);
    });
  }

  window.addEventListener("pageshow", render);
  window.addEventListener("storage", render);
  render();
})();
