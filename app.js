(function () {
  const DEFAULT_PLAYERS = [
    { id: "tomek", name: "Tomek" },
    { id: "karolina", name: "Karolina" },
  ];
  const MIN_PLAYERS = 2;
  const MAX_PLAYERS = 6;
  const DEFAULT_START_SEC = 40;
  const DEFAULT_DURATION_SEC = 12;
  const STORAGE_KEY = "zgadnij-tytul-scores-v1";
  const CATALOG_KEY = "zgadnij-tytul-catalog-v1";
  const CATALOG_BACKUP_KEY = "zgadnij-tytul-catalog-v1-backup";
  const PLAYERS_KEY = "zgadnij-tytul-players-v1";
  const PLACEHOLDER_THUMB =
    "data:image/svg+xml," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
        <rect width="640" height="360" fill="#1c1726"/>
        <circle cx="320" cy="170" r="54" fill="#3a2f4f"/>
        <text x="320" y="185" text-anchor="middle" fill="#c8ff5a" font-size="48" font-family="sans-serif">♪</text>
        <text x="320" y="270" text-anchor="middle" fill="#b0a8c0" font-family="sans-serif" font-size="22">YouTube</text>
      </svg>`
    );

  const screens = {
    home: document.getElementById("screen-home"),
    play: document.getElementById("screen-play"),
    end: document.getElementById("screen-end"),
    manage: document.getElementById("screen-manage"),
    editor: document.getElementById("screen-editor"),
    players: document.getElementById("screen-players"),
  };

  const els = {
    gameList: document.getElementById("game-list"),
    footerNote: document.getElementById("footer-note"),
    manageList: document.getElementById("manage-list"),
    restoreDefaultsBtn: document.getElementById("restore-defaults-btn"),
    songsEditor: document.getElementById("songs-editor"),
    editorTitle: document.getElementById("editor-title"),
    editorSubtitle: document.getElementById("editor-subtitle"),
    editorError: document.getElementById("editor-error"),
    editorHeading: document.getElementById("editor-heading"),
    editorProgress: document.getElementById("editor-progress"),
    progress: document.getElementById("progress"),
    songVisual: document.getElementById("song-visual"),
    songThumb: document.getElementById("song-thumb"),
    songTitleDisplay: document.getElementById("song-title-display"),
    songHint: document.getElementById("song-hint"),
    ytHost: document.getElementById("yt-host"),
    homeScoreboard: document.getElementById("home-scoreboard"),
    liveScore: document.getElementById("live-score"),
    playersList: document.getElementById("players-list"),
    playBtn: document.getElementById("play-btn"),
    stopBtn: document.getElementById("stop-btn"),
    revealTitleBtn: document.getElementById("reveal-title-btn"),
    awardGrid: document.getElementById("award-grid"),
    skipBtn: document.getElementById("skip-btn"),
    nextBtn: document.getElementById("next-btn"),
    result: document.getElementById("result"),
    revealedTitle: document.getElementById("revealed-title"),
    diff: document.getElementById("diff"),
    endTitle: document.getElementById("end-title"),
    endScore: document.getElementById("end-score"),
    endVerdict: document.getElementById("end-verdict"),
    endList: document.getElementById("end-list"),
  };

  const state = {
    game: null,
    index: 0,
    results: [],
    scored: false,
    titleRevealed: false,
    gamePoints: {},
    screen: "home",
    wakeLock: null,
    editorDraft: null,
    editingGameId: null,
    playersDraft: null,
    ytPlayer: null,
    audioEl: null,
    ytReady: false,
    ytApiLoading: false,
    stopTimer: null,
    playing: false,
  };

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function sanitizePlayerName(raw, fallback) {
    const cleaned = String(raw || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 24);
    return cleaned || fallback;
  }

  function clonePlayers(list) {
    return (list || []).map((p) => ({ id: p.id, name: p.name }));
  }

  function newPlayerId() {
    return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  }

  function loadPlayers() {
    try {
      const raw = localStorage.getItem(PLAYERS_KEY);
      if (!raw) return clonePlayers(DEFAULT_PLAYERS);

      const parsed = JSON.parse(raw);
      let list = [];
      if (Array.isArray(parsed)) {
        list = parsed
          .filter((p) => p && p.id)
          .map((p, i) => ({
            id: String(p.id),
            name: sanitizePlayerName(p.name, `Gracz ${i + 1}`),
          }));
      }

      if (list.length < MIN_PLAYERS) {
        const used = new Set(list.map((p) => p.id));
        DEFAULT_PLAYERS.forEach((p) => {
          if (list.length >= MIN_PLAYERS) return;
          if (!used.has(p.id)) {
            list.push({ id: p.id, name: p.name });
            used.add(p.id);
          }
        });
      }
      return list.slice(0, MAX_PLAYERS);
    } catch {
      return clonePlayers(DEFAULT_PLAYERS);
    }
  }

  function savePlayers(players) {
    localStorage.setItem(
      PLAYERS_KEY,
      JSON.stringify(
        players.map((p, i) => ({
          id: String(p.id),
          name: sanitizePlayerName(p.name, `Gracz ${i + 1}`),
        }))
      )
    );
  }

  function getPlayers() {
    return loadPlayers();
  }

  function playerName(id) {
    const found = getPlayers().find((p) => p.id === id);
    return found ? found.name : id;
  }

  function emptyPointsMap(players) {
    const map = {};
    (players || getPlayers()).forEach((p) => {
      map[p.id] = 0;
    });
    return map;
  }

  function applyPlayerLabels() {
    const players = getPlayers();
    const names = players.map((p) => p.name);
    const lead = document.getElementById("home-lead");
    if (lead) {
      lead.textContent =
        names.length <= 2
          ? `Wybierz grę. Puść fragment i jednym kliknięciem zaznacz, kto zgadł (${names.join(" / ")}).`
          : `Wybierz grę. Puść fragment i jednym kliknięciem zaznacz, kto zgadł (${names.join(", ")}).`;
    }
    renderScoreboards();
  }

  function renderScoreboards() {
    const players = getPlayers();
    const totals = loadTotals();
    if (els.homeScoreboard) {
      els.homeScoreboard.innerHTML = players
        .map(
          (p) => `<div class="score-pill" data-player="${escapeHtml(p.id)}">
          <span>${escapeHtml(p.name)}</span>
          <strong data-score-home="${escapeHtml(p.id)}">${totals[p.id] || 0}</strong>
        </div>`
        )
        .join("");
    }
    if (els.liveScore) {
      els.liveScore.innerHTML = players
        .map(
          (p) => `<span><b>${escapeHtml(p.name)}</b> <em data-score-live="${escapeHtml(p.id)}">${
            state.gamePoints[p.id] || 0
          }</em></span>`
        )
        .join("");
    }
  }

  function showPlayersError(msg) {
    const err = document.getElementById("players-error");
    if (!err) return;
    err.hidden = !msg;
    err.textContent = msg || "";
  }

  function renderPlayersEditor() {
    if (!els.playersList || !state.playersDraft) return;
    els.playersList.innerHTML = "";
    state.playersDraft.forEach((player, index) => {
      const row = document.createElement("div");
      row.className = "player-edit-row";
      const input = document.createElement("input");
      input.type = "text";
      input.maxLength = 24;
      input.placeholder = `Gracz ${index + 1}`;
      input.value = player.name || "";
      input.addEventListener("input", () => {
        state.playersDraft[index].name = input.value;
      });
      row.appendChild(input);
      if (state.playersDraft.length > MIN_PLAYERS) {
        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "ghost danger";
        removeBtn.textContent = "Usuń";
        removeBtn.addEventListener("click", () => {
          state.playersDraft.splice(index, 1);
          showPlayersError("");
          renderPlayersEditor();
        });
        row.appendChild(removeBtn);
      }
      els.playersList.appendChild(row);
    });
  }

  function openPlayersScreen() {
    state.playersDraft = clonePlayers(getPlayers());
    showPlayersError("");
    renderPlayersEditor();
    show("players");
  }

  function savePlayersFromForm() {
    if (!state.playersDraft || !state.playersDraft.length) return;
    const cleaned = [];
    for (let i = 0; i < state.playersDraft.length; i += 1) {
      const name = sanitizePlayerName(state.playersDraft[i].name, "");
      if (!name) {
        showPlayersError(`Podaj imię gracza ${i + 1}.`);
        return;
      }
      cleaned.push({
        id: state.playersDraft[i].id || newPlayerId(),
        name,
      });
    }
    if (cleaned.length < MIN_PLAYERS) {
      showPlayersError(`Potrzeba co najmniej ${MIN_PLAYERS} graczy.`);
      return;
    }
    if (cleaned.length > MAX_PLAYERS) {
      showPlayersError(`Maks. ${MAX_PLAYERS} graczy.`);
      return;
    }
    savePlayers(cleaned);
    state.playersDraft = null;
    state.gamePoints = emptyPointsMap(cleaned);
    applyPlayerLabels();
    refreshScoreDisplays();
    renderHome();
    show("home");
  }

  function normalizeCatalog(parsed) {
    if (!parsed || typeof parsed !== "object") return null;
    return {
      hiddenIds: Array.isArray(parsed.hiddenIds) ? parsed.hiddenIds.map(String) : [],
      custom: Array.isArray(parsed.custom) ? parsed.custom : [],
    };
  }

  function catalogHasData(meta) {
    return !!(
      meta &&
      ((meta.custom && meta.custom.length) || (meta.hiddenIds && meta.hiddenIds.length))
    );
  }

  function readCatalogFromKey(key) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      return normalizeCatalog(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  function loadCatalogMeta() {
    const primary = readCatalogFromKey(CATALOG_KEY);
    const backup = readCatalogFromKey(CATALOG_BACKUP_KEY);
    if (catalogHasData(primary)) return primary;
    if (catalogHasData(backup)) {
      try {
        localStorage.setItem(CATALOG_KEY, JSON.stringify(backup));
      } catch (_) {}
      return backup;
    }
    if (primary) return primary;
    if (backup) return backup;
    return { hiddenIds: [], custom: [] };
  }

  function saveCatalogMeta(meta) {
    const payload = JSON.stringify({
      hiddenIds: meta.hiddenIds || [],
      custom: meta.custom || [],
    });
    localStorage.setItem(CATALOG_KEY, payload);
    try {
      localStorage.setItem(CATALOG_BACKUP_KEY, payload);
    } catch (_) {}
  }

  function getGames() {
    const builtins = Array.isArray(window.GAMES) ? window.GAMES : [];
    const meta = loadCatalogMeta();
    const hidden = new Set(meta.hiddenIds);
    const visibleBuiltins = builtins.filter((g) => !hidden.has(g.id));
    return visibleBuiltins.concat(meta.custom);
  }

  function findGame(id) {
    return getGames().find((g) => g.id === id) || null;
  }

  function isBuiltin(id) {
    return (window.GAMES || []).some((g) => g.id === id);
  }

  function loadTotals() {
    let stored = {};
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) stored = JSON.parse(raw) || {};
    } catch {
      stored = {};
    }
    const totals = {};
    Object.keys(stored).forEach((key) => {
      totals[key] = Number(stored[key]) || 0;
    });
    getPlayers().forEach((p) => {
      if (totals[p.id] === undefined) totals[p.id] = 0;
    });
    return totals;
  }

  function saveTotals(totals) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(totals));
  }

  async function requestWakeLock() {
    if (!("wakeLock" in navigator)) return;
    try {
      if (state.wakeLock) {
        try {
          await state.wakeLock.release();
        } catch (_) {}
        state.wakeLock = null;
      }
      state.wakeLock = await navigator.wakeLock.request("screen");
      state.wakeLock.addEventListener("release", () => {
        state.wakeLock = null;
      });
    } catch (_) {}
  }

  async function releaseWakeLock() {
    if (!state.wakeLock) return;
    try {
      await state.wakeLock.release();
    } catch (_) {}
    state.wakeLock = null;
  }

  function syncWakeLock() {
    if (state.screen === "play" && document.visibilityState === "visible") {
      requestWakeLock();
    } else {
      releaseWakeLock();
    }
  }

  function show(name) {
    if (name !== "play") stopPlayback();
    Object.values(screens).forEach((el) => el && el.classList.remove("active"));
    screens[name].classList.add("active");
    state.screen = name;
    syncWakeLock();
  }

  function refreshScoreDisplays() {
    const totals = loadTotals();
    getPlayers().forEach((p) => {
      const home = Array.prototype.find.call(
        document.querySelectorAll("[data-score-home]"),
        (el) => el.getAttribute("data-score-home") === p.id
      );
      const live = Array.prototype.find.call(
        document.querySelectorAll("[data-score-live]"),
        (el) => el.getAttribute("data-score-live") === p.id
      );
      if (home) home.textContent = String(totals[p.id] || 0);
      if (live) live.textContent = String(state.gamePoints[p.id] || 0);
    });
  }

  function renderHome() {
    const games = getGames();
    els.gameList.innerHTML = "";
    refreshScoreDisplays();

    if (!games.length) {
      const empty = document.createElement("p");
      empty.className = "empty-manage";
      empty.textContent = "Brak gier. Wejdź w Zarządzaj grami i dodaj playlistę z linkami YouTube.";
      els.gameList.appendChild(empty);
    } else {
      games.forEach((game) => {
        const btn = document.createElement("button");
        btn.className = "game-card";
        btn.type = "button";
        const count = (game.songs || []).length;
        btn.innerHTML = `<strong>${escapeHtml(game.title)}</strong><span>${escapeHtml(
          game.subtitle || "Własna gra"
        )} · ${count} ${count === 1 ? "piosenka" : "piosenek"}</span>`;
        btn.addEventListener("click", () => startGame(game.id));
        els.gameList.appendChild(btn);
      });
    }

    const songCount = games.reduce((sum, g) => sum + (g.songs || []).length, 0);
    const gameWord =
      games.length === 1 ? "gra" : games.length >= 2 && games.length <= 4 ? "gry" : "gier";
    const songWord =
      songCount === 1
        ? "piosenka"
        : songCount % 10 >= 2 &&
            songCount % 10 <= 4 &&
            (songCount % 100 < 10 || songCount % 100 >= 20)
          ? "piosenki"
          : "piosenek";
    els.footerNote.textContent = games.length
      ? `${games.length} ${gameWord} · ${songCount} ${songWord}. Punkty i własne gry zapisują się na tym urządzeniu.`
      : "Punkty i własne gry zapisują się na tym urządzeniu.";
  }

  function renderManage() {
    const games = getGames();
    const meta = loadCatalogMeta();
    els.manageList.innerHTML = "";

    if (!games.length) {
      const empty = document.createElement("p");
      empty.className = "empty-manage";
      empty.textContent = "Lista jest pusta. Dodaj nową grę poniżej.";
      els.manageList.appendChild(empty);
    } else {
      games.forEach((game) => {
        const row = document.createElement("div");
        row.className = "manage-row";
        const kind = isBuiltin(game.id) ? "startowa" : "własna";
        const count = (game.songs || []).length;
        const songWord =
          count === 1
            ? "piosenka"
            : count % 10 >= 2 &&
                count % 10 <= 4 &&
                (count % 100 < 10 || count % 100 >= 20)
              ? "piosenki"
              : "piosenek";
        row.innerHTML = `
          <div class="meta">
            <strong>${escapeHtml(game.title)}</strong>
            <span>${escapeHtml(game.subtitle || kind)} · ${count} ${songWord} · ${kind}</span>
          </div>
        `;
        const actions = document.createElement("div");
        actions.className = "manage-actions";
        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "ghost";
        edit.textContent = "Edytuj";
        edit.addEventListener("click", () => openEditor(game.id));
        const del = document.createElement("button");
        del.type = "button";
        del.className = "ghost danger";
        del.textContent = "Usuń";
        del.addEventListener("click", () => deleteGame(game.id, game.title));
        actions.appendChild(edit);
        actions.appendChild(del);
        row.appendChild(actions);
        els.manageList.appendChild(row);
      });
    }

    els.restoreDefaultsBtn.hidden = meta.hiddenIds.length === 0;
  }

  function deleteGame(id, title) {
    if (!confirm(`Usunąć „${title}" z listy gier?`)) return;
    const meta = loadCatalogMeta();
    if (isBuiltin(id)) {
      if (!meta.hiddenIds.includes(id)) meta.hiddenIds.push(id);
    } else {
      meta.custom = meta.custom.filter((g) => g.id !== id);
    }
    saveCatalogMeta(meta);
    renderManage();
    renderHome();
  }

  function restoreDefaults() {
    const meta = loadCatalogMeta();
    meta.hiddenIds = [];
    saveCatalogMeta(meta);
    renderManage();
    renderHome();
  }

  function exportGamesBackup() {
    const meta = loadCatalogMeta();
    const payload = {
      app: "zgadnij-tytul",
      version: 1,
      exportedAt: new Date().toISOString(),
      catalog: {
        hiddenIds: meta.hiddenIds || [],
        custom: meta.custom || [],
      },
      players: getPlayers(),
      scores: loadTotals(),
    };
    const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `zgadnij-tytul-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function importGamesBackup(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ""));
        const catalog = normalizeCatalog(parsed.catalog || parsed);
        if (!catalog) throw new Error("bad catalog");
        const current = loadCatalogMeta();
        const byId = new Map();
        (current.custom || []).forEach((g) => byId.set(g.id, g));
        (catalog.custom || []).forEach((g) => {
          if (g && g.id) byId.set(g.id, g);
        });
        const merged = {
          hiddenIds: Array.from(
            new Set([...(current.hiddenIds || []), ...(catalog.hiddenIds || [])])
          ),
          custom: Array.from(byId.values()),
        };
        saveCatalogMeta(merged);

        if (Array.isArray(parsed.players) && parsed.players.length >= MIN_PLAYERS) {
          savePlayers(
            parsed.players.slice(0, MAX_PLAYERS).map((p, i) => ({
              id: String(p.id || newPlayerId()),
              name: sanitizePlayerName(p.name, `Gracz ${i + 1}`),
            }))
          );
        }
        if (parsed.scores && typeof parsed.scores === "object") {
          const totals = loadTotals();
          Object.keys(parsed.scores).forEach((key) => {
            totals[key] = Number(parsed.scores[key]) || 0;
          });
          saveTotals(totals);
        }

        state.gamePoints = emptyPointsMap();
        applyPlayerLabels();
        renderManage();
        renderHome();
        alert("Zaimportowano kopię zapasową gier.");
      } catch (_) {
        alert("Nie udało się wczytać pliku. Wybierz poprawny eksport z Zgadnij tytuł.");
      }
    };
    reader.readAsText(file);
  }

  function blankSong() {
    return {
      youtubeUrl: "",
      youtubeId: "",
      title: "",
      hint: "",
      thumbnail: PLACEHOLDER_THUMB,
      backupAudio: "",
      backupAudioName: "",
      startSec: DEFAULT_START_SEC,
      durationSec: DEFAULT_DURATION_SEC,
    };
  }

  function extractYoutubeId(raw) {
    const trimmed = String(raw || "").trim();
    if (!trimmed) return null;
    if (/^[\w-]{11}$/.test(trimmed)) return trimmed;
    try {
      const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const url = new URL(withProtocol);
      const host = url.hostname.replace(/^www\./, "").toLowerCase();
      if (host === "youtu.be") {
        const id = url.pathname.split("/").filter(Boolean)[0];
        return id && /^[\w-]{11}$/.test(id) ? id : null;
      }
      if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
        const v = url.searchParams.get("v");
        if (v && /^[\w-]{11}$/.test(v)) return v;
        const parts = url.pathname.split("/").filter(Boolean);
        if (parts[0] === "embed" || parts[0] === "shorts" || parts[0] === "live" || parts[0] === "v") {
          const id = parts[1];
          if (id && /^[\w-]{11}$/.test(id)) return id;
        }
      }
    } catch (_) {}
    const fallback = trimmed.match(/(?:v=|\/embed\/|\/shorts\/|youtu\.be\/)([\w-]{11})/);
    return fallback ? fallback[1] : null;
  }

  function youtubeThumb(id) {
    return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : PLACEHOLDER_THUMB;
  }

  function cleanSongTitle(name) {
    return String(name || "")
      .replace(/\s+/g, " ")
      .replace(/\s*[\|\-–—]\s*YouTube\s*$/i, "")
      .replace(/\s+on\s+YouTube\s*$/i, "")
      .trim()
      .slice(0, 160);
  }

  function withTimeout(ms) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    return {
      signal: controller.signal,
      done() {
        clearTimeout(timer);
      },
    };
  }

  async function fetchViaCardyb(pageUrl) {
    const t = withTimeout(18000);
    try {
      const res = await fetch(
        `https://cardyb.bsky.app/v1/extract?url=${encodeURIComponent(pageUrl)}`,
        { signal: t.signal }
      );
      if (!res.ok) throw new Error(`Cardyb HTTP ${res.status}`);
      const json = await res.json();
      if (json.error) throw new Error(String(json.error));
      const title = cleanSongTitle(json.title || "");
      if (!title) throw new Error("Cardyb: brak tytułu");
      return { title, image: json.image || "" };
    } finally {
      t.done();
    }
  }

  async function fetchViaNoembed(pageUrl) {
    const t = withTimeout(16000);
    try {
      const res = await fetch(
        `https://noembed.com/embed?url=${encodeURIComponent(pageUrl)}`,
        { signal: t.signal }
      );
      if (!res.ok) throw new Error(`noembed HTTP ${res.status}`);
      const json = await res.json();
      const title = cleanSongTitle(json.title || "");
      if (!title) throw new Error("noembed: brak tytułu");
      return { title, image: json.thumbnail_url || "" };
    } finally {
      t.done();
    }
  }

  async function fetchViaJina(pageUrl) {
    const t = withTimeout(22000);
    try {
      const res = await fetch(`https://r.jina.ai/${pageUrl}`, {
        signal: t.signal,
        headers: {
          Accept: "application/json",
          "X-Return-Format": "markdown",
        },
      });
      if (!res.ok) throw new Error(`Jina HTTP ${res.status}`);
      const json = await res.json();
      const data = json.data || json || {};
      const title = cleanSongTitle(data.title || "");
      if (!title) throw new Error("Jina: brak tytułu");
      return { title, image: "" };
    } finally {
      t.done();
    }
  }

  async function fetchSongFromUrl(rawUrl) {
    const youtubeId = extractYoutubeId(rawUrl);
    if (!youtubeId) throw new Error("To nie wygląda na link YouTube.");
    const pageUrl = `https://www.youtube.com/watch?v=${youtubeId}`;

    let parsed = null;
    try {
      parsed = await fetchViaCardyb(pageUrl);
    } catch (_) {
      parsed = null;
    }
    if (!parsed || !parsed.title) {
      try {
        parsed = await fetchViaNoembed(pageUrl);
      } catch (_) {}
    }
    if (!parsed || !parsed.title) {
      try {
        parsed = await fetchViaJina(pageUrl);
      } catch (_) {}
    }

    return {
      youtubeId,
      youtubeUrl: pageUrl,
      title: (parsed && parsed.title) || "",
      thumbnail: youtubeThumb(youtubeId),
      hint: "YouTube",
    };
  }

  function cloneSong(song) {
    const youtubeId = song && song.youtubeId ? String(song.youtubeId) : "";
    return {
      youtubeUrl:
        (song && song.youtubeUrl) ||
        (youtubeId ? `https://www.youtube.com/watch?v=${youtubeId}` : ""),
      youtubeId,
      title: (song && song.title) || "",
      hint: (song && song.hint) || "",
      thumbnail: (song && song.thumbnail) || youtubeThumb(youtubeId),
      backupAudio: (song && song.backupAudio) || "",
      backupAudioName: (song && song.backupAudioName) || "",
      startSec:
        song && song.startSec != null
          ? Number(song.startSec)
          : DEFAULT_START_SEC,
      durationSec:
        song && song.durationSec != null
          ? Number(song.durationSec)
          : DEFAULT_DURATION_SEC,
    };
  }

  function openEditor(gameId) {
    // Listener "click" przekazuje Event — bierzemy tylko prawdziwe id gry (string).
    const id = typeof gameId === "string" && gameId ? gameId : null;
    const existing = id ? findGame(id) : null;
    if (id && !existing) {
      alert("Nie znaleziono tej gry.");
      return;
    }

    if (existing) {
      state.editingGameId = existing.id;
      state.editorDraft = {
        title: existing.title || "",
        subtitle: existing.subtitle || "",
        songs: (existing.songs || []).map(cloneSong),
      };
      if (!state.editorDraft.songs.length) {
        state.editorDraft.songs = [blankSong()];
      }
      els.editorTitle.value = state.editorDraft.title;
      els.editorSubtitle.value = state.editorDraft.subtitle;
      els.editorHeading.textContent = "Edytuj grę";
      els.editorProgress.textContent = "Edycja";
    } else {
      state.editingGameId = null;
      state.editorDraft = {
        title: "",
        subtitle: "",
        songs: [blankSong()],
      };
      els.editorTitle.value = "";
      els.editorSubtitle.value = "";
      els.editorHeading.textContent = "Nowa gra";
      els.editorProgress.textContent = "Nowa gra";
    }

    els.editorError.hidden = true;
    els.editorError.textContent = "";
    renderSongsEditor();
    show("editor");
  }

  function parsePositiveInt(raw, fallback) {
    const n = Number(String(raw || "").replace(",", ".").trim());
    if (!Number.isFinite(n) || n < 0) return fallback;
    return Math.round(n);
  }

  function renderSongsEditor() {
    const draft = state.editorDraft;
    els.songsEditor.innerHTML = "";
    draft.songs.forEach((song, index) => {
      const card = document.createElement("div");
      card.className = "product-edit";

      const top = document.createElement("div");
      top.className = "product-edit-top";
      top.innerHTML = `<span class="label">Piosenka ${index + 1}</span>`;
      if (draft.songs.length > 1) {
        const removeBtn = document.createElement("button");
        removeBtn.type = "button";
        removeBtn.className = "ghost danger";
        removeBtn.textContent = "Usuń";
        removeBtn.addEventListener("click", () => {
          draft.songs.splice(index, 1);
          renderSongsEditor();
        });
        top.appendChild(removeBtn);
      }
      card.appendChild(top);

      const preview = document.createElement("div");
      preview.className = "product-preview";

      const thumbBtn = document.createElement("div");
      thumbBtn.className = "thumb-btn";
      const img = document.createElement("img");
      img.alt = "Miniaturka";
      img.src = song.thumbnail || PLACEHOLDER_THUMB;
      thumbBtn.appendChild(img);

      const previewMeta = document.createElement("div");
      previewMeta.className = "product-preview-meta";
      const urlRow = document.createElement("div");
      urlRow.className = "url-import";
      const urlInput = document.createElement("input");
      urlInput.type = "url";
      urlInput.inputMode = "url";
      urlInput.placeholder = "Wklej link YouTube";
      urlInput.value = song.youtubeUrl || "";
      urlInput.addEventListener("input", () => {
        draft.songs[index].youtubeUrl = urlInput.value;
      });
      const fetchBtn = document.createElement("button");
      fetchBtn.type = "button";
      fetchBtn.className = "primary";
      fetchBtn.textContent = "Załaduj";
      const fetchStatus = document.createElement("p");
      fetchStatus.className = "url-import-status";
      fetchStatus.hidden = true;
      urlRow.appendChild(urlInput);
      urlRow.appendChild(fetchBtn);
      previewMeta.appendChild(urlRow);
      previewMeta.appendChild(fetchStatus);
      preview.appendChild(thumbBtn);
      preview.appendChild(previewMeta);

      const nameInput = document.createElement("textarea");
      nameInput.className = "name-edit";
      nameInput.rows = 2;
      nameInput.placeholder = "Tytuł piosenki (możesz poprawić)";
      nameInput.maxLength = 160;
      nameInput.value = song.title || "";
      nameInput.addEventListener("input", () => {
        draft.songs[index].title = nameInput.value;
      });

      const clipRow = document.createElement("div");
      clipRow.className = "clip-row";
      const startField = document.createElement("label");
      startField.className = "clip-field";
      startField.innerHTML = "<span>Start fragmentu (s)</span>";
      const startInput = document.createElement("input");
      startInput.type = "number";
      startInput.min = "0";
      startInput.step = "1";
      startInput.value = String(song.startSec ?? DEFAULT_START_SEC);
      startInput.addEventListener("input", () => {
        draft.songs[index].startSec = parsePositiveInt(startInput.value, DEFAULT_START_SEC);
      });
      startField.appendChild(startInput);

      const durField = document.createElement("label");
      durField.className = "clip-field";
      durField.innerHTML = "<span>Długość (s)</span>";
      const durInput = document.createElement("input");
      durInput.type = "number";
      durInput.min = "3";
      durInput.max = "60";
      durInput.step = "1";
      durInput.value = String(song.durationSec ?? DEFAULT_DURATION_SEC);
      durInput.addEventListener("input", () => {
        draft.songs[index].durationSec = Math.min(
          60,
          Math.max(3, parsePositiveInt(durInput.value, DEFAULT_DURATION_SEC))
        );
      });
      durField.appendChild(durInput);
      clipRow.appendChild(startField);
      clipRow.appendChild(durField);

      const hintInput = document.createElement("input");
      hintInput.type = "text";
      hintInput.placeholder = "Podpowiedź dla prowadzącego (opcjonalnie)";
      hintInput.maxLength = 120;
      hintInput.value = song.hint || "";
      hintInput.addEventListener("input", () => {
        draft.songs[index].hint = hintInput.value;
      });

      const backupRow = document.createElement("div");
      backupRow.className = "backup-audio-row";
      const backupInput = document.createElement("input");
      backupInput.type = "file";
      backupInput.accept = "audio/*";
      backupInput.hidden = true;
      const backupPickBtn = document.createElement("button");
      backupPickBtn.type = "button";
      backupPickBtn.className = "ghost";
      backupPickBtn.textContent = "Wgraj backup audio";
      const backupClearBtn = document.createElement("button");
      backupClearBtn.type = "button";
      backupClearBtn.className = "ghost";
      backupClearBtn.textContent = "Usuń backup";
      const backupInfo = document.createElement("p");
      backupInfo.className = "url-import-status";
      backupInfo.hidden = false;
      const syncBackupInfo = () => {
        const name = draft.songs[index].backupAudioName || "";
        if (name) {
          backupInfo.className = "url-import-status ok";
          backupInfo.textContent = `Backup audio: ${name}`;
        } else {
          backupInfo.className = "url-import-status";
          backupInfo.textContent = "Brak backupu audio. Przy awarii YouTube runda może nie zagrać.";
        }
      };
      syncBackupInfo();
      backupPickBtn.addEventListener("click", () => backupInput.click());
      backupInput.addEventListener("change", async () => {
        const file = backupInput.files && backupInput.files[0];
        if (!file) return;
        try {
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(new Error("read"));
            reader.readAsDataURL(file);
          });
          draft.songs[index].backupAudio = String(dataUrl || "");
          draft.songs[index].backupAudioName = String(file.name || "plik-audio");
          syncBackupInfo();
        } catch (_) {
          backupInfo.className = "url-import-status error";
          backupInfo.textContent = "Nie udało się wczytać pliku audio.";
        } finally {
          backupInput.value = "";
        }
      });
      backupClearBtn.addEventListener("click", () => {
        draft.songs[index].backupAudio = "";
        draft.songs[index].backupAudioName = "";
        syncBackupInfo();
      });
      backupRow.appendChild(backupPickBtn);
      backupRow.appendChild(backupClearBtn);
      backupRow.appendChild(backupInput);

      fetchBtn.addEventListener("click", async () => {
        const raw = urlInput.value.trim() || draft.songs[index].youtubeUrl;
        if (!raw) {
          fetchStatus.hidden = false;
          fetchStatus.className = "url-import-status error";
          fetchStatus.textContent = "Wklej najpierw link do piosenki na YouTube.";
          return;
        }
        fetchBtn.disabled = true;
        urlInput.disabled = true;
        fetchStatus.hidden = false;
        fetchStatus.className = "url-import-status";
        fetchStatus.textContent = "Ładuję tytuł z YouTube…";
        try {
          const data = await fetchSongFromUrl(raw);
          draft.songs[index].youtubeId = data.youtubeId;
          draft.songs[index].youtubeUrl = data.youtubeUrl;
          draft.songs[index].thumbnail = data.thumbnail;
          urlInput.value = data.youtubeUrl;
          img.src = data.thumbnail;
          if (data.title) {
            draft.songs[index].title = data.title;
            nameInput.value = data.title;
          }
          if (data.hint && !String(hintInput.value || "").trim()) {
            draft.songs[index].hint = data.hint;
            hintInput.value = data.hint;
          }
          fetchStatus.className = data.title
            ? "url-import-status ok"
            : "url-import-status warn";
          fetchStatus.textContent = data.title
            ? "Tytuł gotowy. Ustaw start i długość fragmentu."
            : "ID wideo OK, ale tytuł wpisz ręcznie.";
          startInput.focus();
        } catch (err) {
          fetchStatus.className = "url-import-status error";
          fetchStatus.textContent =
            (err && err.message) || "Nie udało się załadować. Sprawdź link albo wpisz tytuł ręcznie.";
        } finally {
          fetchBtn.disabled = false;
          urlInput.disabled = false;
        }
      });

      card.appendChild(preview);
      card.appendChild(nameInput);
      card.appendChild(clipRow);
      card.appendChild(hintInput);
      card.appendChild(backupRow);
      card.appendChild(backupInfo);
      els.songsEditor.appendChild(card);
    });
  }

  function showEditorError(msg) {
    els.editorError.hidden = !msg;
    els.editorError.textContent = msg || "";
  }

  function saveGameFromEditor() {
    const draft = state.editorDraft;
    if (!draft) return;
    const title = els.editorTitle.value.trim();
    const subtitle = els.editorSubtitle.value.trim() || "Własna gra";
    if (!title) {
      showEditorError("Podaj nazwę gry.");
      els.editorTitle.focus();
      return;
    }
    if (!draft.songs.length) {
      showEditorError("Dodaj przynajmniej jedną piosenkę.");
      return;
    }

    const songs = [];
    for (let i = 0; i < draft.songs.length; i += 1) {
      const s = draft.songs[i];
      const youtubeId = s.youtubeId || extractYoutubeId(s.youtubeUrl);
      const hasBackup = !!s.backupAudio;
      const songTitle = String(s.title || "").trim();
      if (!youtubeId && !hasBackup) {
        showEditorError(
          `Piosenka ${i + 1} potrzebuje linku YouTube albo backupu audio.`
        );
        return;
      }
      if (!songTitle) {
        showEditorError(`Uzupełnij tytuł piosenki ${i + 1}.`);
        return;
      }
      songs.push({
        youtubeId: youtubeId || "",
        youtubeUrl: youtubeId ? `https://www.youtube.com/watch?v=${youtubeId}` : "",
        title: songTitle,
        hint: String(s.hint || "").trim(),
        thumbnail: s.thumbnail || youtubeThumb(youtubeId),
        backupAudio: String(s.backupAudio || ""),
        backupAudioName: String(s.backupAudioName || ""),
        startSec: Math.max(0, parsePositiveInt(s.startSec, DEFAULT_START_SEC)),
        durationSec: Math.min(
          60,
          Math.max(3, parsePositiveInt(s.durationSec, DEFAULT_DURATION_SEC))
        ),
      });
    }

    const editingId = state.editingGameId;
    const game = {
      id: editingId && !isBuiltin(editingId) ? editingId : `custom-${Date.now().toString(36)}`,
      title,
      subtitle,
      note: editingId ? "Gra zaktualizowana na urządzeniu" : "Gra dodana na urządzeniu",
      songs,
    };

    try {
      const meta = loadCatalogMeta();
      if (editingId && !isBuiltin(editingId)) {
        const idx = meta.custom.findIndex((g) => g.id === editingId);
        if (idx >= 0) meta.custom[idx] = game;
        else meta.custom.push(game);
      } else if (editingId && isBuiltin(editingId)) {
        if (!meta.hiddenIds.includes(editingId)) meta.hiddenIds.push(editingId);
        meta.custom.push(game);
      } else {
        meta.custom.push(game);
      }
      saveCatalogMeta(meta);
    } catch (_) {
      showEditorError("Za mało miejsca na urządzeniu. Usuń jakąś grę i spróbuj ponownie.");
      return;
    }

    showEditorError("");
    state.editorDraft = null;
    state.editingGameId = null;
    renderHome();
    renderManage();
    show("manage");
  }

  function ensureYoutubeApi() {
    if (state.ytReady) return Promise.resolve();
    if (window.YT && window.YT.Player) {
      state.ytReady = true;
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        if (typeof prev === "function") prev();
        state.ytReady = true;
        resolve();
      };
      if (!state.ytApiLoading) {
        state.ytApiLoading = true;
        const tag = document.createElement("script");
        tag.src = "https://www.youtube.com/iframe_api";
        tag.onerror = () => reject(new Error("Nie udało się wczytać odtwarzacza YouTube."));
        document.head.appendChild(tag);
      }
      setTimeout(() => {
        if (!state.ytReady) reject(new Error("Timeout odtwarzacza YouTube."));
      }, 20000);
    });
  }

  function clearStopTimer() {
    if (state.stopTimer) {
      clearTimeout(state.stopTimer);
      state.stopTimer = null;
    }
  }

  function setPlayingUi(playing) {
    state.playing = playing;
    if (els.songVisual) els.songVisual.classList.toggle("playing", playing);
    if (els.playBtn) {
      els.playBtn.textContent = playing ? "⟲ Od początku fragmentu" : "▶ Odtwórz fragment";
    }
    if (els.stopBtn) els.stopBtn.hidden = !playing;
  }

  function destroyYtPlayer() {
    clearStopTimer();
    if (state.ytPlayer) {
      try {
        state.ytPlayer.destroy();
      } catch (_) {}
      state.ytPlayer = null;
    }
    if (els.ytHost) els.ytHost.innerHTML = "";
    if (state.audioEl) {
      try {
        state.audioEl.pause();
        state.audioEl.currentTime = 0;
      } catch (_) {}
    }
    setPlayingUi(false);
  }

  function stopPlayback() {
    clearStopTimer();
    if (state.ytPlayer) {
      try {
        state.ytPlayer.pauseVideo();
      } catch (_) {}
    }
    if (state.audioEl) {
      try {
        state.audioEl.pause();
      } catch (_) {}
    }
    setPlayingUi(false);
  }

  function scheduleStop(durationSec) {
    clearStopTimer();
    state.stopTimer = setTimeout(() => {
      stopPlayback();
    }, Math.max(3, durationSec) * 1000);
  }

  async function playBackupClip(song, start, duration) {
    if (!song || !song.backupAudio) return false;
    if (!state.audioEl) {
      state.audioEl = new Audio();
      state.audioEl.preload = "auto";
    }
    const audio = state.audioEl;
    audio.pause();
    audio.src = song.backupAudio;

    try {
      await new Promise((resolve, reject) => {
        let settled = false;
        const onOk = () => {
          if (settled) return;
          settled = true;
          audio.removeEventListener("loadedmetadata", onOk);
          audio.removeEventListener("canplay", onOk);
          audio.removeEventListener("error", onErr);
          resolve(true);
        };
        const onErr = () => {
          if (settled) return;
          settled = true;
          audio.removeEventListener("loadedmetadata", onOk);
          audio.removeEventListener("canplay", onOk);
          audio.removeEventListener("error", onErr);
          reject(new Error("audio"));
        };
        audio.addEventListener("loadedmetadata", onOk);
        audio.addEventListener("canplay", onOk);
        audio.addEventListener("error", onErr);
        audio.load();
      });
      const maxStart = Number.isFinite(audio.duration) ? Math.max(0, audio.duration - 0.15) : start;
      audio.currentTime = Math.max(0, Math.min(start, maxStart));
      await audio.play();
      setPlayingUi(true);
      scheduleStop(duration);
      return true;
    } catch (_) {
      setPlayingUi(false);
      return false;
    }
  }

  async function playCurrentClip() {
    const song = currentSong();
    if (!song) return;
    const hasYoutube = !!song.youtubeId;
    const hasBackup = !!song.backupAudio;
    if (!hasYoutube && !hasBackup) {
      alert("Brak źródła audio: dodaj link YouTube albo backup audio.");
      return;
    }
    const start = Math.max(0, Number(song.startSec) || 0);
    const duration = Math.min(60, Math.max(3, Number(song.durationSec) || DEFAULT_DURATION_SEC));

    if (!hasYoutube) {
      const ok = await playBackupClip(song, start, duration);
      if (!ok) alert("Nie udało się odtworzyć backupu audio.");
      return;
    }

    if (!navigator.onLine && hasBackup) {
      const ok = await playBackupClip(song, start, duration);
      if (!ok) alert("Brak internetu i nie udało się odtworzyć backupu audio.");
      return;
    }

    try {
      await ensureYoutubeApi();
    } catch (err) {
      if (hasBackup) {
        const ok = await playBackupClip(song, start, duration);
        if (!ok) {
          alert((err && err.message) || "Nie można odtworzyć YouTube ani backupu audio.");
        }
      } else {
        alert((err && err.message) || "Nie można odtworzyć YouTube.");
      }
      return;
    }

    destroyYtPlayer();
    const mount = document.createElement("div");
    mount.id = "yt-player-mount";
    els.ytHost.appendChild(mount);

    state.ytPlayer = new window.YT.Player(mount, {
      height: "120",
      width: "160",
      videoId: song.youtubeId,
      playerVars: {
        autoplay: 1,
        start,
        controls: 0,
        rel: 0,
        modestbranding: 1,
        playsinline: 1,
        fs: 0,
        disablekb: 1,
      },
      events: {
        onReady: (event) => {
          try {
            event.target.seekTo(start, true);
            event.target.playVideo();
          } catch (_) {}
          setPlayingUi(true);
          scheduleStop(duration);
        },
        onStateChange: (event) => {
          if (event.data === window.YT.PlayerState.PLAYING) {
            setPlayingUi(true);
            if (!state.stopTimer) scheduleStop(duration);
          }
          if (
            event.data === window.YT.PlayerState.ENDED ||
            event.data === window.YT.PlayerState.PAUSED
          ) {
            if (event.data === window.YT.PlayerState.ENDED) setPlayingUi(false);
          }
        },
        onError: () => {
          setPlayingUi(false);
          if (hasBackup) {
            playBackupClip(song, start, duration).then((ok) => {
              if (!ok) {
                alert(
                  "YouTube nie pozwolił odtworzyć osadzenia, a backup audio też nie zadziałał."
                );
              }
            });
          } else {
            alert(
              "YouTube nie pozwolił odtworzyć tego wideo w osadzeniu (często blokada właściciela). Dodaj backup audio."
            );
          }
        },
      },
    });
  }

  function startGame(id) {
    const game = findGame(id);
    if (!game || !(game.songs || []).length) return;
    const players = getPlayers();
    state.game = game;
    state.index = 0;
    state.results = [];
    state.scored = false;
    state.titleRevealed = false;
    state.gamePoints = emptyPointsMap(players);
    destroyYtPlayer();
    renderScoreboards();
    show("play");
    refreshScoreDisplays();
    renderSong();
  }

  function currentSong() {
    return state.game.songs[state.index];
  }

  function renderAwardButtons() {
    const players = getPlayers();
    els.awardGrid.innerHTML = "";
    players.forEach((p) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "award-btn";
      btn.dataset.playerId = p.id;
      btn.textContent = p.name;
      btn.disabled = state.scored;
      btn.addEventListener("click", () => awardPoint(p.id));
      els.awardGrid.appendChild(btn);
    });
  }

  function renderSong() {
    const song = currentSong();
    state.scored = false;
    state.titleRevealed = false;
    destroyYtPlayer();

    els.progress.textContent = `${state.index + 1} / ${state.game.songs.length}`;
    els.songThumb.hidden = false;
    els.songThumb.src = song.thumbnail || youtubeThumb(song.youtubeId);
    els.songTitleDisplay.textContent = "???";
    els.songTitleDisplay.classList.add("hidden-title");
    const hintParts = [];
    if (song.hint) hintParts.push(`Podpowiedź: ${song.hint}`);
    hintParts.push(`Fragment ${song.durationSec || DEFAULT_DURATION_SEC} s od ${song.startSec || 0} s`);
    if (song.backupAudio) hintParts.push("backup audio gotowy");
    els.songHint.textContent = hintParts.join(" · ");

    els.result.classList.remove("show");
    els.revealedTitle.textContent = "";
    els.diff.textContent = "";
    els.nextBtn.hidden = true;
    els.revealTitleBtn.hidden = false;
    els.skipBtn.hidden = false;
    els.skipBtn.disabled = false;
    els.playBtn.disabled = false;

    renderAwardButtons();
  }

  function revealTitleOnly() {
    const song = currentSong();
    state.titleRevealed = true;
    els.songTitleDisplay.textContent = song.title;
    els.songTitleDisplay.classList.remove("hidden-title");
    els.revealedTitle.textContent = song.title;
    els.result.classList.add("show");
  }

  function awardPoint(playerId) {
    if (state.scored) return;
    const song = currentSong();
    const players = getPlayers();
    const totals = loadTotals();

    state.gamePoints[playerId] = (state.gamePoints[playerId] || 0) + 1;
    totals[playerId] = (totals[playerId] || 0) + 1;
    saveTotals(totals);
    refreshScoreDisplays();

    state.scored = true;
    state.results[state.index] = {
      title: song.title,
      winner: playerId,
      winners: [playerId],
    };

    revealTitleOnly();
    els.diff.textContent = `${playerName(playerId)} dostaje 1 punkt.`;
    els.awardGrid.querySelectorAll(".award-btn").forEach((btn) => {
      btn.disabled = true;
      if (btn.dataset.playerId === playerId) btn.classList.add("winner");
    });
    els.skipBtn.disabled = true;
    els.revealTitleBtn.hidden = true;
    els.nextBtn.hidden = false;
    els.nextBtn.textContent =
      state.index === state.game.songs.length - 1 ? "Podsumowanie" : "Następna piosenka";
    stopPlayback();
  }

  function skipRound() {
    if (state.scored) return;
    const song = currentSong();
    state.scored = true;
    state.results[state.index] = {
      title: song.title,
      winner: null,
      winners: [],
    };
    revealTitleOnly();
    els.diff.textContent = "Bez punktu — nikt nie zgadł.";
    els.awardGrid.querySelectorAll(".award-btn").forEach((btn) => {
      btn.disabled = true;
    });
    els.skipBtn.disabled = true;
    els.revealTitleBtn.hidden = true;
    els.nextBtn.hidden = false;
    els.nextBtn.textContent =
      state.index === state.game.songs.length - 1 ? "Podsumowanie" : "Następna piosenka";
    stopPlayback();
  }

  function next() {
    if (!state.scored) return;
    if (state.index >= state.game.songs.length - 1) {
      renderEnd();
      return;
    }
    state.index += 1;
    renderSong();
  }

  function renderEnd() {
    destroyYtPlayer();
    const players = getPlayers();
    els.endTitle.textContent = state.game.title;
    els.endScore.innerHTML = players
      .map(
        (p) =>
          `<span>${escapeHtml(p.name)} <b>${state.gamePoints[p.id] || 0}</b></span>`
      )
      .join("");

    let best = -1;
    players.forEach((p) => {
      const pts = state.gamePoints[p.id] || 0;
      if (pts > best) best = pts;
    });
    const leaders = players.filter((p) => (state.gamePoints[p.id] || 0) === best);
    if (best <= 0) {
      els.endVerdict.textContent = "Nikt nie zdobył punktów w tej grze.";
      els.endVerdict.className = "verdict ok";
    } else if (leaders.length > 1) {
      els.endVerdict.textContent = "Remis w tej grze!";
      els.endVerdict.className = "verdict ok";
    } else {
      els.endVerdict.textContent = `Wygrywa ${leaders[0].name}!`;
      els.endVerdict.className = "verdict good";
    }

    els.endList.innerHTML = state.results
      .map((r) => {
        const mark = r.winner ? playerName(r.winner) : "—";
        return `<li>
          <span class="name">${escapeHtml(r.title)}</span>
          <span class="pts">${escapeHtml(mark)}</span>
        </li>`;
      })
      .join("");
    show("end");
  }

  document.getElementById("back-home").addEventListener("click", () => {
    destroyYtPlayer();
    refreshScoreDisplays();
    renderHome();
    show("home");
  });
  document.getElementById("again-btn").addEventListener("click", () => {
    if (state.game) startGame(state.game.id);
  });
  document.getElementById("home-btn").addEventListener("click", () => {
    refreshScoreDisplays();
    renderHome();
    show("home");
  });
  document.getElementById("reset-scores").addEventListener("click", () => {
    const totals = loadTotals();
    getPlayers().forEach((p) => {
      totals[p.id] = 0;
    });
    saveTotals(totals);
    refreshScoreDisplays();
  });
  document.getElementById("manage-games-btn").addEventListener("click", () => {
    renderManage();
    show("manage");
  });
  document.getElementById("manage-back").addEventListener("click", () => {
    renderHome();
    show("home");
  });
  document.getElementById("players-btn").addEventListener("click", openPlayersScreen);
  document.getElementById("players-back").addEventListener("click", () => {
    state.playersDraft = null;
    renderHome();
    show("home");
  });
  document.getElementById("players-save").addEventListener("click", savePlayersFromForm);
  document.getElementById("players-add").addEventListener("click", () => {
    if (!state.playersDraft) return;
    if (state.playersDraft.length >= MAX_PLAYERS) {
      showPlayersError(`Maks. ${MAX_PLAYERS} graczy.`);
      return;
    }
    state.playersDraft.push({
      id: newPlayerId(),
      name: `Gracz ${state.playersDraft.length + 1}`,
    });
    showPlayersError("");
    renderPlayersEditor();
  });
  document.getElementById("players-reset").addEventListener("click", () => {
    state.playersDraft = clonePlayers(DEFAULT_PLAYERS);
    showPlayersError("");
    renderPlayersEditor();
  });
  document.getElementById("add-game-btn").addEventListener("click", () => openEditor());
  document.getElementById("export-games-btn").addEventListener("click", exportGamesBackup);
  document.getElementById("import-games-btn").addEventListener("click", () => {
    const input = document.getElementById("import-games-file");
    if (input) input.click();
  });
  document.getElementById("import-games-file").addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    importGamesBackup(file);
    e.target.value = "";
  });
  document.getElementById("editor-back").addEventListener("click", () => {
    state.editorDraft = null;
    state.editingGameId = null;
    renderManage();
    show("manage");
  });
  document.getElementById("add-song-btn").addEventListener("click", () => {
    if (!state.editorDraft) return;
    if (state.editorDraft.songs.length >= 20) {
      showEditorError("Maks. 20 piosenek w jednej grze.");
      return;
    }
    state.editorDraft.songs.push(blankSong());
    showEditorError("");
    renderSongsEditor();
  });
  document.getElementById("save-game-btn").addEventListener("click", saveGameFromEditor);
  document.getElementById("restore-defaults-btn").addEventListener("click", () => {
    if (!confirm("Przywrócić usunięte gry startowe?")) return;
    restoreDefaults();
  });

  els.playBtn.addEventListener("click", () => {
    playCurrentClip();
  });
  els.stopBtn.addEventListener("click", () => {
    stopPlayback();
  });
  els.revealTitleBtn.addEventListener("click", () => {
    if (state.scored) return;
    revealTitleOnly();
  });
  els.skipBtn.addEventListener("click", skipRound);
  els.nextBtn.addEventListener("click", next);

  document.addEventListener("visibilitychange", () => {
    syncWakeLock();
    if (document.visibilityState === "hidden") stopPlayback();
  });

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker
        .register("./sw.js?v=5")
        .then((reg) => reg.update())
        .catch(() => {});
    });
  }

  const installHint = document.getElementById("install-hint");
  if (
    installHint &&
    (window.matchMedia("(display-mode: standalone)").matches ||
      window.navigator.standalone === true)
  ) {
    installHint.hidden = true;
  }

  state.gamePoints = emptyPointsMap();
  applyPlayerLabels();
  renderHome();
  show("home");
})();
