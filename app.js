(() => {
  "use strict";

  const STORAGE_KEY = "tennisScoreProMatchV3";
  const SETTINGS_KEY = "tennisScoreProSettingsV3";
  const $ = (id) => document.getElementById(id);
  const other = (p) => p === "p1" ? "p2" : "p1";
  const clone = (obj) => JSON.parse(JSON.stringify(obj));

  const views = {
    setup: $("setupView"),
    match: $("matchView"),
    winner: $("winnerView")
  };

  let match = null;
  let history = [];
  let watchMessage = "Sin conectar";
  const watchLink = new Watch4Link({
    bluetooth: navigator.bluetooth,
    onPoint: receiveWatchPoint,
    getScore: watchScore,
    onStatus: (message, connected) => {
      watchMessage = message;
      renderWatchStatus();
    }
  });

  function renderWatchStatus() {
    $("watchStatus").textContent = watchMessage;
    $("watchStatus").classList.toggle("active", watchLink.connected);
    $("activateWatch").textContent = watchLink.connected ? "DESCONECTAR" : "CONECTAR WATCH4";
    $("activateWatch").disabled = watchLink.connecting;
  }

  function watchScore() {
    if (!match) return null;
    const phase = { game: 1, tiebreak: 2, stb: 3, finished: 4 }[match.phase];
    const indicator = (phase === 4 ? match.winner : match.server) === "p2" ? 2 : 1;
    return {
      phase, indicator, canUndo: history.length > 0,
      sets: [match.setsWon.p1, match.setsWon.p2],
      games: [match.games.p1, match.games.p2],
      points: [0, 0].map((_, i) => {
        const player = i ? "p2" : "p1";
        return phase === 1 ? Number(pointLabel(match.points[player])) : match.tiePoints[player];
      }),
    };
  }

  function receiveWatchPoint(event) {
    if (!match) return false;
    if ((match.watchReceipts || []).includes(event.id)) return true;
    const isUndo = event.action === "undo";
    if (document.hidden || (isUndo ? !history.length : match.phase === "finished")) return false;
    const previous = clone(match);
    const previousHistory = history.slice();
    try {
      match.watchReceipts = [...(match.watchReceipts || []), event.id];
      if (isUndo) undo();
      else addPoint(event.player);
      return true;
    } catch (error) {
      // A UI failure after persistence must not make a saved point look unaccepted.
      try {
        const persisted = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
        if (persisted?.watchReceipts?.includes(event.id)) return true;
      } catch (_) { /* Storage unavailable: restore the in-memory score below. */ }
      match = previous;
      history = previousHistory;
      if (match.phase === "finished") showWinner();
      else render();
      throw error;
    }
  }
  let metadataTimer = null;
  let liveTimer = null;

  function cleanName(value, fallback) {
    const text = (value || "").trim().toUpperCase().replace(/\s+/g, " ");
    return text || fallback;
  }

  function newMatch(settings) {
    const now = Date.now();
    const firstServer = settings.firstServer === "p2" ? "p2" : "p1";
    return {
      version: 3,
      tournament: cleanName(settings.tournament, "TORNEO"),
      round: settings.round || "Primera ronda",
      matchDate: new Date(now).toISOString(),
      players: {
        p1: cleanName(settings.p1, "JUGADOR 1"),
        p2: cleanName(settings.p2, "RIVAL")
      },
      firstServer,
      server: firstServer,
      startedAt: now,
      finishedAt: null,
      currentSegmentStartedAt: now,
      setsWon: { p1: 0, p2: 0 },
      completedSets: [],
      stbDurationMs: null,
      games: { p1: 0, p2: 0 },
      points: { p1: 0, p2: 0 },
      phase: "game",
      tiePoints: { p1: 0, p2: 0 },
      tieStartServer: null,
      winner: null
    };
  }

  let scoreboardFocused = false;
  let nativeScoreboardFullscreen = false;
  let scoreboardScrollY = 0;

  function fullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement;
  }

  function exitNativeFullscreen() {
    if (fullscreenElement() !== views.match) return;
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    if (exit) {
      try { Promise.resolve(exit.call(document)).catch(() => {}); } catch (_) { }
    }
  }

  async function enterScoreboardFullscreen() {
    if (!match || match.phase === "finished" || scoreboardFocused) return;
    closeMenu();
    scoreboardScrollY = window.scrollY || 0;
    scoreboardFocused = true;
    nativeScoreboardFullscreen = false;
    document.body.classList.add("scoreboard-focus");
    $("enterFullscreen").setAttribute("aria-pressed", "true");
    $("exitFullscreen").focus({ preventScroll: true });
    // Keep the same scoreboard DOM, match state and live BLE link in both modes.
    const request = views.match.requestFullscreen || views.match.webkitRequestFullscreen;
    if (request) {
      try {
        await request.call(views.match);
        // An exit may have happened while the browser was asking for fullscreen.
        if (!scoreboardFocused) exitNativeFullscreen();
      } catch (_) { /* The viewport-filling CSS view remains available. */ }
    }
  }

  function leaveScoreboardFullscreen(restoreFocus = true) {
    if (!scoreboardFocused) return;
    scoreboardFocused = false;
    nativeScoreboardFullscreen = false;
    document.body.classList.remove("scoreboard-focus");
    $("enterFullscreen").setAttribute("aria-pressed", "false");
    exitNativeFullscreen();
    if (restoreFocus) {
      $("enterFullscreen").focus({ preventScroll: true });
      window.scrollTo(0, scoreboardScrollY);
    }
  }

  function syncScoreboardFullscreen() {
    if (fullscreenElement() === views.match) {
      if (!scoreboardFocused) {
        // WebKit can complete a void-returning request after the user pressed Salir.
        exitNativeFullscreen();
        return;
      }
      nativeScoreboardFullscreen = true;
    } else if (scoreboardFocused && nativeScoreboardFullscreen) {
      // Escape, browser UI, or the system Back action exited native fullscreen.
      leaveScoreboardFullscreen();
    }
  }

  function showView(name) {
    if (name !== "match") leaveScoreboardFullscreen(false);
    Object.values(views).forEach(v => v.classList.add("hidden"));
    views[name].classList.remove("hidden");
  }

  function saveMatch() {
    if (match) localStorage.setItem(STORAGE_KEY, JSON.stringify(match));
    watchLink.queueScore();
  }

  function saveSettings() {
    if (!match) return;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({
      tournament: match.tournament,
      round: match.round,
      p1: match.players.p1,
      p2: match.players.p2,
      firstServer: match.firstServer
    }));
  }

  function loadSaved() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (saved && saved.players && saved.phase) {
        match = saved;
        history = [];
        if (match.phase === "finished") showWinner();
        else {
          showView("match");
          render();
        }
        return true;
      }
    } catch (_) {}
    return false;
  }

  function preloadSetup() {
    try {
      const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null");
      if (!s) return;
      $("tournamentInput").value = s.tournament || "";
      $("roundInput").value = s.round || "Primera ronda";
      $("player1Input").value = s.p1 || "";
      $("player2Input").value = s.p2 || "";
      const radio = document.querySelector(`input[name="firstServer"][value="${s.firstServer || "p1"}"]`);
      if (radio) radio.checked = true;
    } catch (_) {}
  }

  function pushHistory() {
    history.push(clone(match));
    if (history.length > 400) history.shift();
  }

  function pointLabel(n) {
    return ["0", "15", "30", "40"][Math.min(n, 3)] || "40";
  }

  function currentSetNumber() {
    return Math.min(match.completedSets.length + 1, 2);
  }

  function isPressurePoint() {
    return match.phase === "game" && match.points.p1 === 3 && match.points.p2 === 3;
  }

  function elapsedMs() {
    return (match.finishedAt || Date.now()) - match.startedAt;
  }

  function currentSegmentElapsedMs() {
    if (!match.currentSegmentStartedAt) return 0;
    return (match.finishedAt || Date.now()) - match.currentSegmentStartedAt;
  }

  function formatDuration(ms) {
    const totalSec = Math.max(0, Math.floor(ms / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    return hrs > 0
      ? `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
      : `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }

  function updateTieServer() {
    const total = match.tiePoints.p1 + match.tiePoints.p2;
    const start = match.tieStartServer;
    if (!start) return;

    if (total === 0) {
      match.server = start;
      return;
    }

    const block = Math.floor((total - 1) / 2);
    match.server = block % 2 === 0 ? other(start) : start;
  }

  function winGame(player) {
    match.games[player] += 1;
    match.points = { p1: 0, p2: 0 };
    match.server = other(match.server);

    const mine = match.games[player];
    const theirs = match.games[other(player)];

    if (mine >= 6 && mine - theirs >= 2) {
      finishSet(player, match.games.p1, match.games.p2, false);
      return;
    }

    if (match.games.p1 === 6 && match.games.p2 === 6) {
      match.phase = "tiebreak";
      match.tiePoints = { p1: 0, p2: 0 };
      match.tieStartServer = match.server;
      updateTieServer();
    }
  }

  function finishSet(player, p1Games, p2Games, fromTiebreak) {
    const durationMs = currentSegmentElapsedMs();

    match.completedSets.push({
      p1: p1Games,
      p2: p2Games,
      tiebreak: fromTiebreak,
      durationMs
    });

    match.setsWon[player] += 1;

    if (fromTiebreak && match.tieStartServer) {
      match.server = other(match.tieStartServer);
    }

    match.games = { p1: 0, p2: 0 };
    match.points = { p1: 0, p2: 0 };
    match.tiePoints = { p1: 0, p2: 0 };
    match.tieStartServer = null;

    if (match.setsWon[player] === 2) {
      finishMatch(player);
      return;
    }

    match.currentSegmentStartedAt = Date.now();

    if (match.setsWon.p1 === 1 && match.setsWon.p2 === 1) {
      match.phase = "stb";
      match.tiePoints = { p1: 0, p2: 0 };
      match.tieStartServer = match.server;
      updateTieServer();
      return;
    }

    match.phase = "game";
  }

  function finishMatch(player) {
    if (match.phase === "stb") match.stbDurationMs = currentSegmentElapsedMs();
    match.phase = "finished";
    match.winner = player;
    match.finishedAt = Date.now();
    saveMatch();
    showWinner();
    scheduleMediaMetadataUpdate(true);
  }

  function addPoint(player) {
    if (!match || match.phase === "finished") return;
    pushHistory();

    if (match.phase === "game") {
      if (match.points[player] === 3) {
        winGame(player);
      } else {
        match.points[player] += 1;
      }
    } else {
      match.tiePoints[player] += 1;
      const target = match.phase === "tiebreak" ? 7 : 10;
      const mine = match.tiePoints[player];
      const theirs = match.tiePoints[other(player)];

      if (mine >= target && mine - theirs >= 2) {
        if (match.phase === "tiebreak") {
          const setP1 = player === "p1" ? 7 : 6;
          const setP2 = player === "p2" ? 7 : 6;
          finishSet(player, setP1, setP2, true);
        } else {
          match.setsWon[player] += 1;
          finishMatch(player);
        }
      } else {
        updateTieServer();
      }
    }

    saveMatch();
    if (match.phase !== "finished") render();
    if (navigator.vibrate) navigator.vibrate(35);
  }

  function addGame(player) {
    if (!match || match.phase !== "game") return;
    pushHistory();
    winGame(player);
    saveMatch();
    if (match.phase !== "finished") render();
    if (navigator.vibrate) navigator.vibrate(35);
  }

  function tapLedSet(player, index) {
    if (!match) return;
    if (match.phase === "stb" && index === 2) addPoint(player);
    else if (match.phase === "game" && index === match.completedSets.length) addGame(player);
  }

  function undo() {
    if (!history.length) return;
    const receipts = match.watchReceipts || [];
    match = history.pop();
    match.watchReceipts = receipts; // Undo must not allow replaying an accepted BLE event.
    saveMatch();

    if (match.phase === "finished") showWinner();
    else {
      showView("match");
      render();
    }

    if (navigator.vibrate) navigator.vibrate([25, 35, 25]);
  }

  function completedSetValue(player, index) {
    const set = match.completedSets[index];
    if (!set) return "–";
    return set[player];
  }

  const LAYOUT_KEY = "tennisScoreProLayout";
  let ledSelected = false;
  try { ledSelected = localStorage.getItem(LAYOUT_KEY) === "led"; } catch (_) {}
  const ledSegments = [
    "4,1 20,1 23,4 20,7 4,7 1,4", "20,8 23,5 26,8 26,21 23,24 20,21",
    "20,29 23,26 26,29 26,42 23,45 20,42", "4,43 20,43 23,46 20,49 4,49 1,46",
    "0,29 3,26 6,29 6,42 3,45 0,42", "0,8 3,5 6,8 6,21 3,24 0,21",
    "4,22 20,22 23,25 20,28 4,28 1,25"
  ];
  const ledGlyphs = {
    0:"012345", 1:"12", 2:"01643", 3:"01236", 4:"5612",
    5:"05623", 6:"056234", 7:"012", 8:"0123456", 9:"012356", "–":"6"
  };

  function showDigits(id, value) {
    const el = $(id);
    const chars = String(value).replace(/[^0-9:–]/g, "–");
    if (el.dataset.value === chars) return;
    el.dataset.value = chars;
    el.setAttribute("aria-label", chars);
    el.innerHTML = [...chars].map(char => char === ":"
      ? '<svg class="led-colon" viewBox="0 0 9 50" aria-hidden="true"><circle cx="4.5" cy="17" r="2.5"/><circle cx="4.5" cy="33" r="2.5"/></svg>'
      : '<svg viewBox="0 0 26 50" aria-hidden="true">' + ledSegments.map((segment, index) =>
        '<polygon points="' + segment + '" opacity="' + (ledGlyphs[char].includes(String(index)) ? "1" : ".10") + '"/>'
      ).join("") + "</svg>").join("");
  }

  function renderLedClock() {
    const seconds = Math.floor(elapsedMs() / 1000);
    showDigits("ledClock", [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map(value => String(value).padStart(2, "0")).join(":"));
  }

  function renderLedBoard() {
    if (!match || !ledSelected) return;
    const stb = match.phase === "stb";
    $("ledThirdHeader").textContent = stb ? "STB" : "SET 3";
    for (const n of [1, 2]) {
      const player = "p" + n;
      const serving = match.server === player;
      const point = stb ? "–" : match.phase === "tiebreak" ? match.tiePoints[player] : pointLabel(match.points[player]);
      const sets = [0, 1, 2].map(index => {
        if (stb && index === 2) return match.tiePoints[player];
        return match.completedSets[index]?.[player] ??
          (!stb && index === match.completedSets.length ? match.games[player] : "–");
      });
      $("ledName" + n).textContent = match.players[player];
      $("ledServe" + n).classList.toggle("is-serving", serving);
      const name = match.players[player] + (serving ? ", al saque" : "");
      const pointId = "ledPoint" + n;
      showDigits(pointId, point);
      $(pointId).disabled = stb;
      $(pointId).setAttribute("aria-label", name + (stb ? ": los puntos se anotan en STB" : ": " + point + " puntos. Sumar punto"));
      sets.forEach((value, index) => {
        const id = "ledSet" + n + "-" + (index + 1);
        const cell = $(id);
        const liveGame = match.phase === "game" && index === match.completedSets.length;
        const liveStb = stb && index === 2;
        showDigits(id, value);
        cell.disabled = !liveGame && !liveStb;
        cell.classList.toggle("score-hit-game", liveGame);
        cell.setAttribute("aria-label", name + (liveStb
          ? ": " + value + " puntos de súper tie-break. Sumar punto"
          : ", set " + (index + 1) + ": " + value + " games." + (liveGame ? " Sumar game" : "")));
      });
    }
    renderLedClock();
  }

  function applyLayout(useLed, save = true) {
    ledSelected = useLed;
    if (useLed) document.body.classList.add("scoreboard-led");
    else document.body.classList.remove("scoreboard-led");
    $("layoutClassic").setAttribute("aria-pressed", String(!useLed));
    $("layoutLed").setAttribute("aria-pressed", String(useLed));
    if (save) {
      try { localStorage.setItem(LAYOUT_KEY, useLed ? "led" : "classic"); } catch (_) {}
    }
    if (match && match.phase !== "finished") render();
  }

  function renderTimersOnly() {
    if (!match || match.phase === "finished") return;
    $("totalTime").textContent = formatDuration(elapsedMs());
    $("currentSetTime").textContent = formatDuration(currentSegmentElapsedMs());
    if (ledSelected) renderLedClock();
  }

  function renderSetTimes() {
    const list = $("setTimesList");
    const items = [];

    match.completedSets.forEach((set, i) => {
      items.push(`<div class="set-time-item"><strong>Set ${i + 1}: ${set.p1}-${set.p2}</strong><span>${formatDuration(set.durationMs)}</span></div>`);
    });

    if (match.phase === "stb") {
      items.push(`<div class="set-time-item"><strong>STB en curso</strong><span>${formatDuration(currentSegmentElapsedMs())}</span></div>`);
    } else if (match.phase === "tiebreak" || match.phase === "game") {
      items.push(`<div class="set-time-item"><strong>Set ${currentSetNumber()} en curso</strong><span>${formatDuration(currentSegmentElapsedMs())}</span></div>`);
    }

    list.innerHTML = items.length ? items.join("") : `<div class="empty-small">Aún no termina ningún set.</div>`;
  }

  function render() {
    if (!match) return;

    $("matchTournament").textContent = match.tournament;
    $("matchRound").textContent = match.round;
    $("nameP1").textContent = match.players.p1;
    $("nameP2").textContent = match.players.p2;

    $("setsP1").textContent = match.setsWon.p1;
    $("setsP2").textContent = match.setsWon.p2;
    $("s1P1").textContent = completedSetValue("p1", 0);
    $("s1P2").textContent = completedSetValue("p2", 0);
    $("s2P1").textContent = completedSetValue("p1", 1);
    $("s2P2").textContent = completedSetValue("p2", 1);

    // Games stay at 6–6 during a tie-break; tie-break points have their own column.
    // A deciding super tie-break has points and sets, but no games.
    $("gamesP1").textContent = match.phase === "stb" ? "–" : match.games.p1;
    $("gamesP2").textContent = match.phase === "stb" ? "–" : match.games.p2;

    $("serveP1").classList.toggle("hidden", match.server !== "p1");
    $("serveP2").classList.toggle("hidden", match.server !== "p2");

    renderWatchStatus();

    const banner = $("specialBanner");

    if (match.phase === "game") {
      $("phaseLabel").textContent = `SET ${currentSetNumber()}`;
      $("currentTimeLabel").textContent = "Tiempo set actual";
      $("pointValueP1").textContent = pointLabel(match.points.p1);
      $("pointValueP2").textContent = pointLabel(match.points.p2);

      if (isPressurePoint()) {
        banner.textContent = "PRESSURE POINT · EL PRÓXIMO PUNTO GANA EL GAME";
        banner.classList.remove("hidden");
      } else {
        banner.classList.add("hidden");
      }
    }

    if (match.phase === "tiebreak") {
      $("phaseLabel").textContent = `SET ${currentSetNumber()} · TIE-BREAK`;
      $("currentTimeLabel").textContent = "Tiempo tie-break";
      $("pointValueP1").textContent = match.tiePoints.p1;
      $("pointValueP2").textContent = match.tiePoints.p2;
      banner.textContent = "TIE-BREAK · A 7 PUNTOS · DIFERENCIA DE 2";
      banner.classList.remove("hidden");
    }

    if (match.phase === "stb") {
      $("phaseLabel").textContent = "SUPER TIE-BREAK";
      $("currentTimeLabel").textContent = "Tiempo STB";
      $("pointValueP1").textContent = match.tiePoints.p1;
      $("pointValueP2").textContent = match.tiePoints.p2;
      banner.textContent = "STB · A 10 PUNTOS · DIFERENCIA DE 2";
      banner.classList.remove("hidden");
    }

    $("totalTime").textContent = formatDuration(elapsedMs());
    $("currentSetTime").textContent = formatDuration(currentSegmentElapsedMs());
    for (const [n, player] of [[1, "p1"], [2, "p2"]]) {
      const name = match.players[player] + (match.server === player ? ", al saque" : "");
      $("pointP" + n).setAttribute("aria-label", name + ": " + $("pointValueP" + n).textContent + " puntos. Sumar punto");
      const gameButton = $("gameP" + n);
      gameButton.disabled = match.phase !== "game";
      gameButton.setAttribute("aria-label", name + ": " + $("gamesP" + n).textContent + " games." +
        (gameButton.disabled ? "" : " Sumar game"));
    }
    $("scoreboardHint").textContent = ledSelected
      ? "Toca GAME para sumar un punto o la casilla resaltada del set activo para adjudicar un game. En STB, toca la última columna."
      : "Toca Puntos para sumar un punto o Games para adjudicar el game completo. ● indica quién sirve.";
    renderSetTimes();
    renderLedBoard();
    scheduleMediaMetadataUpdate();
  }

  function scoreSummaryString() {
    const parts = match.completedSets.map(s => `${s.p1}-${s.p2}`);
    if (match.stbDurationMs !== null) parts.push(`STB ${match.tiePoints.p1}-${match.tiePoints.p2}`);
    return parts.join(" · ");
  }

  function setsSummary() {
    return `${match.setsWon.p1}-${match.setsWon.p2}`;
  }

  function buildFinalBreakdownHTML() {
    const lines = [];
    match.completedSets.forEach((set, i) => {
      lines.push(`<div class="final-line"><strong>Set ${i + 1}: ${match.players.p1} ${set.p1} - ${set.p2} ${match.players.p2}</strong><span>${formatDuration(set.durationMs)}</span></div>`);
    });

    if (match.stbDurationMs !== null) {
      lines.push(`<div class="final-line"><strong>STB: ${match.players.p1} ${match.tiePoints.p1} - ${match.tiePoints.p2} ${match.players.p2}</strong><span>${formatDuration(match.stbDurationMs)}</span></div>`);
    }

    lines.push(`<div class="final-line"><strong>Tiempo total</strong><span>${formatDuration(elapsedMs())}</span></div>`);
    return lines.join("");
  }

  function showWinner() {
    showView("winner");
    if (!match || !match.winner) return;

    $("winnerUndo").disabled = !history.length;
    $("winnerTournament").textContent = match.tournament;
    $("winnerRound").textContent = match.round;
    $("winnerName").textContent = match.players[match.winner];
    $("winnerScore").textContent = scoreSummaryString() || `${match.players.p1} vs ${match.players.p2}`;
    $("winnerTotalTime").textContent = formatDuration(elapsedMs());
    $("winnerSetsSummary").textContent = setsSummary();
    $("finalBreakdown").innerHTML = buildFinalBreakdownHTML();
    drawSummaryCanvas();
  }

  function metadataText() {
    if (!match) return { title: "Tennis Score Pro", artist: "Marcador" };
    const p1 = match.players.p1;
    const p2 = match.players.p2;
    const sets = `${match.setsWon.p1}-${match.setsWon.p2}`;

    if (match.phase === "game") {
      return {
        title: `${p1} ${pointLabel(match.points.p1)} - ${pointLabel(match.points.p2)} ${p2}`,
        artist: `${isPressurePoint() ? "PRESSURE POINT · " : ""}Games ${match.games.p1}-${match.games.p2} · Sets ${sets}`,
        album: `Serve: ${match.players[match.server]} · ${formatDuration(elapsedMs())}`
      };
    }

    if (match.phase === "tiebreak") {
      return {
        title: `${p1} ${match.tiePoints.p1}-${match.tiePoints.p2} ${p2}`,
        artist: `TIE-BREAK · Sets ${sets}`,
        album: `Serve: ${match.players[match.server]} · ${formatDuration(elapsedMs())}`
      };
    }

    if (match.phase === "stb") {
      return {
        title: `STB ${p1} ${match.tiePoints.p1}-${match.tiePoints.p2} ${p2}`,
        artist: `Sets 1-1 · A 10`,
        album: `Serve: ${match.players[match.server]} · ${formatDuration(elapsedMs())}`
      };
    }

    return {
      title: `Ganador: ${match.players[match.winner]}`,
      artist: scoreSummaryString(),
      album: `Tiempo total ${formatDuration(elapsedMs())}`
    };
  }

  function updateMediaMetadata() {
    if (!("mediaSession" in navigator)) return;
    try {
      const m = metadataText();
      navigator.mediaSession.metadata = new MediaMetadata({
        title: m.title,
        artist: m.artist,
        album: m.album || "Tennis Score Pro",
        artwork: [
          { src: "icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icon-512.png", sizes: "512x512", type: "image/png" }
        ]
      });
    } catch (_) {}
  }

  function scheduleMediaMetadataUpdate(immediate = false) {
    if (metadataTimer) clearTimeout(metadataTimer);
    if (immediate) {
      metadataTimer = null;
      updateMediaMetadata();
      return;
    }
    metadataTimer = setTimeout(() => {
      metadataTimer = null;
      updateMediaMetadata();
    }, 650);
  }

  async function activateWatch() {
    await watchLink.connect();
    renderWatchStatus();
  }

  function confirmNewMatch() {
    if (!match || confirm("¿Iniciar un nuevo partido? Se perderá el marcador actual.")) {
      match = null;
      history = [];
      watchLink.disconnect();
      localStorage.removeItem(STORAGE_KEY);
      closeMenu();
      preloadSetup();
      showView("setup");
    }
  }

  function openMenu() {
    $("menuSheet").classList.remove("hidden");
    $("sheetBackdrop").classList.remove("hidden");
  }

  function closeMenu() {
    $("menuSheet").classList.add("hidden");
    $("sheetBackdrop").classList.add("hidden");
  }

  function ensureLiveTimer() {
    if (liveTimer) clearInterval(liveTimer);
    liveTimer = setInterval(() => {
      if (!match) return;
      if (match.phase === "finished") return;
      renderTimersOnly();
      renderSetTimes();
    }, 1000);
  }

  function drawSummaryCanvas() {
    if (!match || !match.winner) return;

    const canvas = $("summaryCanvas");
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;

    const NAVY = "#09284A";
    const DARK = "#16324B";
    const GREEN = "#78B800";
    const LIGHT = "#F7FAF8";
    const LINE = "#D9E1E4";
    const MUTED = "#667789";
    const WHITE = "#FFFFFF";

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = LIGHT;
    ctx.fillRect(0, 0, w, h);

    function text(value, x, y, size, weight = 700, color = DARK, align = "left") {
      ctx.fillStyle = color;
      ctx.font = `${weight} ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      ctx.textAlign = align;
      ctx.textBaseline = "alphabetic";
      ctx.fillText(String(value), x, y);
    }

    function fitText(value, x, y, maxWidth, startSize, minSize, weight = 900, color = NAVY, align = "left") {
      let size = startSize;
      while (size > minSize) {
        ctx.font = `${weight} ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
        if (ctx.measureText(String(value)).width <= maxWidth) break;
        size -= 2;
      }
      text(value, x, y, size, weight, color, align);
    }

    function line(x1, y1, x2, y2, color = LINE, width = 2) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    function roundRect(x, y, ww, hh, rr, fill, stroke = null, strokeWidth = 2) {
      ctx.beginPath();
      ctx.roundRect(x, y, ww, hh, rr);
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = strokeWidth;
        ctx.stroke();
      }
    }

    function formatDate(iso) {
      const d = iso ? new Date(iso) : new Date();
      return new Intl.DateTimeFormat("es-GT", {
        day: "2-digit",
        month: "short",
        year: "numeric"
      }).format(d).toUpperCase().replace(".", "");
    }

    const p1 = match.players.p1;
    const p2 = match.players.p2;
    const winner = match.players[match.winner];

    // Header
    text("TENNIS SCORE PRO", w / 2, 70, 26, 900, GREEN, "center");
    fitText(match.tournament, w / 2, 140, w - 140, 66, 34, 950, NAVY, "center");
    text("REPORTE DE PARTIDO", w / 2, 192, 34, 900, DARK, "center");

    line(80, 225, w - 80, 225, NAVY, 3);

    // Metadata
    text("RONDA", 130, 270, 18, 800, MUTED, "center");
    fitText(match.round.toUpperCase(), 130, 306, 220, 27, 18, 900, NAVY, "center");

    line(w / 2, 250, w / 2, 320, LINE, 2);

    text("FECHA", w - 130, 270, 18, 800, MUTED, "center");
    text(formatDate(match.matchDate), w - 130, 306, 27, 900, NAVY, "center");

    // Score table
    const tx = 55, ty = 360, tw = w - 110, headerH = 72, rowH = 150;
    roundRect(tx, ty, tw, headerH + rowH * 2, 18, WHITE, LINE, 2);

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(tx, ty, tw, headerH, 18);
    ctx.clip();
    ctx.fillStyle = NAVY;
    ctx.fillRect(tx, ty, tw, headerH);
    ctx.restore();

    const set1 = match.completedSets[0] || null;
    const set2 = match.completedSets[1] || null;
    const hasSTB = match.stbDurationMs !== null;

    const colPlayer = tx + 28;
    const colS1 = tx + tw * 0.52;
    const colS2 = tx + tw * 0.68;
    const colSTB = tx + tw * 0.84;
    const colSets = tx + tw - 38;

    text("JUGADORES", colPlayer, ty + 46, 20, 900, WHITE);
    text("S1", colS1, ty + 46, 20, 900, WHITE, "center");
    text("S2", colS2, ty + 46, 20, 900, WHITE, "center");
    text("STB", colSTB, ty + 46, 20, 900, WHITE, "center");
    text("SETS", colSets, ty + 46, 20, 900, WHITE, "right");

    line(tx, ty + headerH + rowH, tx + tw, ty + headerH + rowH, LINE, 2);

    const row1Y = ty + headerH + 88;
    const row2Y = ty + headerH + rowH + 88;

    fitText(p1, colPlayer, row1Y, tw * 0.40, 38, 24, 950, NAVY);
    fitText(p2, colPlayer, row2Y, tw * 0.40, 38, 24, 950, NAVY);

    text(set1 ? set1.p1 : "–", colS1, row1Y, 42, 950, NAVY, "center");
    text(set1 ? set1.p2 : "–", colS1, row2Y, 42, 950, NAVY, "center");

    text(set2 ? set2.p1 : "–", colS2, row1Y, 42, 950, NAVY, "center");
    text(set2 ? set2.p2 : "–", colS2, row2Y, 42, 950, NAVY, "center");

    text(hasSTB ? match.tiePoints.p1 : "–", colSTB, row1Y, 42, 950, NAVY, "center");
    text(hasSTB ? match.tiePoints.p2 : "–", colSTB, row2Y, 42, 950, NAVY, "center");

    text(match.setsWon.p1, colSets, row1Y, 42, 950, match.winner === "p1" ? GREEN : NAVY, "right");
    text(match.setsWon.p2, colSets, row2Y, 42, 950, match.winner === "p2" ? GREEN : NAVY, "right");

    // Set duration block
    const dy = 775, dh = 300;
    roundRect(tx, dy, tw, dh, 18, WHITE, LINE, 2);

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(tx, dy, tw, 66, 18);
    ctx.clip();
    ctx.fillStyle = NAVY;
    ctx.fillRect(tx, dy, tw, 66);
    ctx.restore();

    text("DURACIÓN DE CADA SET", w / 2, dy + 43, 21, 900, WHITE, "center");

    const segmentLabels = ["SET 1", "SET 2", "STB"];
    const segmentTimes = [
      set1 ? formatDuration(set1.durationMs) : "–",
      set2 ? formatDuration(set2.durationMs) : "–",
      hasSTB ? formatDuration(match.stbDurationMs) : "–"
    ];
    const segmentScores = [
      set1 ? `${set1.p1}-${set1.p2}` : "–",
      set2 ? `${set2.p1}-${set2.p2}` : "–",
      hasSTB ? `${match.tiePoints.p1}-${match.tiePoints.p2}` : "–"
    ];

    const segW = tw / 3;
    for (let i = 0; i < 3; i++) {
      const cx = tx + segW * i + segW / 2;
      if (i > 0) line(tx + segW * i, dy + 88, tx + segW * i, dy + dh - 28, LINE, 2);
      text(segmentLabels[i], cx, dy + 124, 18, 850, MUTED, "center");
      text(segmentScores[i], cx, dy + 178, 32, 950, NAVY, "center");
      text(segmentTimes[i], cx, dy + 224, 24, 850, DARK, "center");
    }

    // Final summary
    const fy = 1115, fh = 165;
    roundRect(tx, fy, tw, fh, 18, WHITE, LINE, 2);
    line(w / 2, fy + 28, w / 2, fy + fh - 28, LINE, 2);

    text("TIEMPO TOTAL", tx + tw * 0.25, fy + 53, 18, 850, MUTED, "center");
    text(formatDuration(elapsedMs()), tx + tw * 0.25, fy + 112, 38, 950, NAVY, "center");

    text("GANADOR", tx + tw * 0.75, fy + 53, 18, 850, MUTED, "center");
    fitText(winner, tx + tw * 0.75, fy + 112, tw * 0.40, 38, 22, 950, GREEN, "center");

    text("Tennis Score Pro", w / 2, h - 30, 17, 700, MUTED, "center");
  }

  function downloadSummaryImage() {
    drawSummaryCanvas();
    const canvas = $("summaryCanvas");
    const link = document.createElement("a");
    const p1 = match ? match.players.p1 : "P1";
    const p2 = match ? match.players.p2 : "P2";
    link.download = `${match.tournament}-${match.round}-${p1}-vs-${p2}.png`.replace(/[^a-z0-9._-]+/gi, "-");
    link.href = canvas.toDataURL("image/png");
    link.click();
  }

  $("setupForm").addEventListener("submit", (event) => {
    event.preventDefault();
    const firstServer = document.querySelector('input[name="firstServer"]:checked')?.value || "p1";
    match = newMatch({
      tournament: $("tournamentInput").value,
      round: $("roundInput").value,
      p1: $("player1Input").value,
      p2: $("player2Input").value,
      firstServer
    });
    history = [];
    saveMatch();
    saveSettings();
    showView("match");
    render();
    ensureLiveTimer();
  });

  $("enterFullscreen").addEventListener("click", enterScoreboardFullscreen);
  $("exitFullscreen").addEventListener("click", () => leaveScoreboardFullscreen());
  document.addEventListener("fullscreenchange", syncScoreboardFullscreen);
  document.addEventListener("webkitfullscreenchange", syncScoreboardFullscreen);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && scoreboardFocused) leaveScoreboardFullscreen();
  });

  $("layoutClassic").addEventListener("click", () => applyLayout(false));
  $("layoutLed").addEventListener("click", () => applyLayout(true));
  for (const [n, player] of [[1, "p1"], [2, "p2"]]) {
    $("ledPoint" + n).addEventListener("click", () => addPoint(player));
    $("gameP" + n).addEventListener("click", () => addGame(player));
    for (const index of [0, 1, 2]) {
      $("ledSet" + n + "-" + (index + 1)).addEventListener("click", () => tapLedSet(player, index));
    }
  }

  $("pointP1").addEventListener("click", () => addPoint("p1"));
  $("pointP2").addEventListener("click", () => addPoint("p2"));
  $("undoBtn").addEventListener("click", undo);
  $("winnerUndo").addEventListener("click", undo);
  $("activateWatch").addEventListener("click", activateWatch);
  $("newMatchBtn").addEventListener("click", confirmNewMatch);
  $("winnerNewMatch").addEventListener("click", confirmNewMatch);
  $("downloadImageBtn").addEventListener("click", downloadSummaryImage);

  $("menuBtn").addEventListener("click", openMenu);
  $("closeMenu").addEventListener("click", closeMenu);
  $("sheetBackdrop").addEventListener("click", closeMenu);
  $("menuUndo").addEventListener("click", () => { undo(); closeMenu(); });
  $("menuWatch").addEventListener("click", async () => { closeMenu(); await activateWatch(); });
  $("menuExport").addEventListener("click", () => { closeMenu(); if (match && match.phase === "finished") downloadSummaryImage(); else alert("La imagen final se genera al terminar el partido."); });
  $("menuNew").addEventListener("click", confirmNewMatch);

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && match) {
      watchLink.queueScore();
      if (match.phase === "finished") showWinner();
      else render();
    }
  });

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }

  applyLayout(ledSelected, false);
  renderWatchStatus();
  preloadSetup();
  if (!loadSaved()) showView("setup");
  ensureLiveTimer();
})();