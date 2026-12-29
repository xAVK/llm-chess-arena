(() => {
  'use strict';

  // ======================================================================
  // Constants & tiny helpers
  // ======================================================================
  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const TOKENS_KEY = 'llm-chess-arena-tokens-v1';
  const COLOR_RU = { w: 'белые', b: 'чёрные' };
  const COLOR_RU_GEN = { w: 'белых', b: 'чёрных' };
  const COLOR_RU_CAP = { w: 'Белые', b: 'Чёрные' };
  const MATCH_STATUS_RU = {
    awaiting_players: 'Ожидание игроков',
    active: 'Идёт партия',
    finished: 'Матч завершён',
    aborted: 'Матч прерван',
  };
  const $ = (id) => document.getElementById(id);
  const otherSeat = (seat) => (seat === 'A' ? 'B' : 'A');
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const esc = (value) => String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  function plural(n, one, few, many) {
    const abs = Math.abs(Number(n)) % 100;
    const last = abs % 10;
    if (abs > 10 && abs < 20) return many;
    if (last > 1 && last < 5) return few;
    if (last === 1) return one;
    return many;
  }
  const pluralGames = (n) => plural(n, 'партия', 'партии', 'партий');
  const pluralGamesGen = (n) => plural(n, 'партии', 'партий', 'партий');
  const pluralMoves = (n) => plural(n, 'ход', 'хода', 'ходов');

  function fmtClock(seconds) {
    if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return '—';
    const total = Math.max(0, Math.ceil(Number(seconds) - 1e-6));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function fmtPoints(points) {
    const p = Number(points) || 0;
    const whole = Math.floor(p + 1e-9);
    if (Math.abs(p - whole - 0.5) < 1e-6) return `${whole === 0 ? '' : whole}½`;
    return String(whole);
  }

  function fmtDuration(seconds) {
    if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return '—';
    const s = Number(seconds);
    if (s >= 1000) return `${Math.round(s)} с`;
    return `${s.toFixed(1)} с`;
  }

  function fmtDateShort(ts) {
    if (!ts) return '';
    try {
      return new Date(ts * 1000).toLocaleString('ru-RU', {
        day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
      }).replace(' г.', '');
    } catch (_) { return ''; }
  }

  function fmtDateLong(ts) {
    if (!ts) return '';
    try {
      return new Date(ts * 1000).toLocaleString('ru-RU', {
        day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
      });
    } catch (_) { return ''; }
  }

  // ======================================================================
  // State
  // ======================================================================
  const state = {
    app: null,
    matches: [],
    activeMatchId: null,
    latestMatchId: null,
    view: 'loading',
    viewMatchId: null,
    match: null,
    selectedGameNo: null,
    followLive: true,
    flipped: false,
    promptGameNo: null,
    promptTexts: {},
    tokens: loadTokens(),
    serverOffset: 0,
    connected: false,
    ws: null,
    wsRetryTimer: null,
    toastTimer: null,
    pollTimer: null,
    tickTimer: null,
    setupColorMode: 'alternate',
    confirmResolve: null,
  };

  function loadTokens() {
    try {
      const raw = JSON.parse(localStorage.getItem(TOKENS_KEY) || '{}');
      return raw && typeof raw === 'object' ? raw : {};
    } catch (_) { return {}; }
  }
  function saveTokens() {
    try { localStorage.setItem(TOKENS_KEY, JSON.stringify(state.tokens)); } catch (_) { /* private mode */ }
  }
  function getGame(no, match = state.match) {
    if (!match || no === null || no === undefined) return null;
    return match.games.find((g) => g.game_no === Number(no)) || null;
  }
  function getSelectedGame() { return getGame(state.selectedGameNo); }
  function syncServerTime(serverTime) {
    if (serverTime !== null && serverTime !== undefined && Number.isFinite(Number(serverTime))) {
      state.serverOffset = Number(serverTime) - Date.now() / 1000;
    }
  }
  function serverNow() { return Date.now() / 1000 + state.serverOffset; }

  function isArchiveView() {
    if (state.view !== 'dashboard' || !state.match) return false;
    const id = state.match.id;
    if (id === state.activeMatchId) return false;
    if (id === state.latestMatchId) return false;
    return true;
  }

  // ======================================================================
  // API / WS / toast
  // ======================================================================
  async function api(path, options = {}) {
    const init = { method: options.method || 'GET', cache: 'no-store', headers: {} };
    if (options.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }
    let response;
    try {
      response = await fetch(path, init);
    } catch (err) {
      const error = new Error('Нет связи с сервером игры. Проверьте, что приложение запущено.');
      error.cause = err;
      throw error;
    }
    let data = null;
    try { data = await response.json(); } catch (_) { data = null; }
    if (!response.ok) {
      let message = `Ошибка сервера (${response.status})`;
      if (data && typeof data.detail === 'string') message = data.detail;
      else if (data && Array.isArray(data.detail)) {
        message = data.detail.map((d) => d.msg || String(d)).join('; ');
      }
      const error = new Error(message);
      error.status = response.status;
      error.code = data && data.code;
      error.data = data;
      throw error;
    }
    return data;
  }

  function showToast(message, tone = 'info') {
    const toast = $('toast');
    toast.textContent = message;
    toast.className = `toast ${tone}`;
    toast.classList.remove('hidden');
    requestAnimationFrame(() => toast.classList.add('show'));
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      toast.classList.remove('show');
      setTimeout(() => toast.classList.add('hidden'), 240);
    }, 3600);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) { /* fall through */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (_) { return false; }
  }

  function updateConnPill() {
    const pill = $('connPill');
    const text = $('connText');
    pill.classList.toggle('is-live', state.connected);
    pill.classList.toggle('is-off', !state.connected && state.wsFailed === true);
    text.textContent = state.connected ? 'В эфире' : (state.wsFailed ? 'Нет связи' : 'Подключение…');
  }

  function connectWS() {
    if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    let ws;
    try {
      ws = new WebSocket(`${proto}://${location.host}/ws`);
    } catch (_) {
      state.wsFailed = true;
      updateConnPill();
      scheduleWSReconnect();
      return;
    }
    state.ws = ws;
    ws.onopen = () => {
      if (state.ws !== ws) return;
      state.connected = true;
      state.wsFailed = false;
      updateConnPill();
    };
    ws.onmessage = (event) => {
      if (state.ws !== ws) return;
      let msg;
      try { msg = JSON.parse(event.data); } catch (_) { return; }
      if (msg.type === 'snapshot') handleSnapshot(msg);
      else if (msg.type === 'pong') syncServerTime(msg.server_time);
    };
    ws.onclose = () => {
      if (state.ws !== ws) return;
      state.connected = false;
      state.wsFailed = true;
      updateConnPill();
      scheduleWSReconnect();
    };
    ws.onerror = () => {
      try { ws.close(); } catch (_) { /* ignore */ }
    };
  }

  function scheduleWSReconnect() {
    clearTimeout(state.wsRetryTimer);
    state.wsRetryTimer = setTimeout(() => {
      if (!state.connected) connectWS();
    }, 1400);
  }

  async function fallbackPoll() {
    if (state.connected) return;
    try {
      const boot = await api('/api/bootstrap');
      syncServerTime(boot.server_time);
      state.matches = boot.matches || [];
      state.activeMatchId = boot.active_match_id || null;
      state.latestMatchId = boot.latest_match_id || null;
      if (state.view === 'setup') {
        renderSetup();
        return;
      }
      if (state.view === 'dashboard' && state.viewMatchId) {
        if (boot.active_match && boot.active_match.id === state.viewMatchId) {
          applyMatchState(boot.active_match, { fromLive: true });
        } else if (boot.latest_match_id === state.viewMatchId && boot.active_match_id !== state.viewMatchId) {
          const fresh = await api(`/api/matches/${encodeURIComponent(state.viewMatchId)}`);
          if (state.view === 'dashboard' && state.viewMatchId === fresh.id) {
            applyMatchState(fresh, { fromLive: false });
          }
        }
      }
    } catch (_) { /* server temporarily unavailable */ }
  }

  // ======================================================================
  // Bootstrapping and view switching
  // ======================================================================
  function handleBootstrap(boot) {
    state.app = boot.app || {};
    state.matches = boot.matches || [];
    state.activeMatchId = boot.active_match_id || null;
    state.latestMatchId = boot.latest_match_id || null;
    syncServerTime(boot.server_time);
    $('footerUrl').textContent = state.app.server_url || location.origin;
    if (boot.active_match) {
      state.flipped = false;
      resetBoardTracking();
      setViewedMatch(boot.active_match, { fresh: true });
      showView('dashboard');
    } else {
      state.match = null;
      state.viewMatchId = null;
      showView('setup');
    }
  }

  function setViewedMatch(match, { fresh = false } = {}) {
    const changed = fresh || !state.match || state.match.id !== match.id;
    state.match = match;
    state.viewMatchId = match.id;
    syncServerTime(match.server_time);
    if (changed) {
      state.followLive = true;
      state.selectedGameNo = match.current_game_no;
      state.promptGameNo = computePromptGameNo();
    }
  }

  function showView(name) {
    state.view = name;
    $('setupView').classList.toggle('hidden', name !== 'setup');
    $('dashboardView').classList.toggle('hidden', name !== 'dashboard');
    $('newMatchBtn').classList.toggle('hidden', name !== 'dashboard');
    if (name === 'setup') renderSetup();
    if (name === 'dashboard') renderAll({ fromLive: false, animateBoard: false });
    forceScrollTop();
  }

  function forceScrollTop() {
    const jump = () => {
      window.scrollTo(0, 0);
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    };
    jump();
    requestAnimationFrame(jump);
    setTimeout(jump, 40);
    setTimeout(jump, 160);
  }

  function computePromptGameNo() {
    const m = state.match;
    if (!m || !['awaiting_players', 'active'].includes(m.status)) return null;
    const cur = getGame(m.current_game_no, m);
    if (cur && cur.status === 'finished' && m.next_game_no) return m.next_game_no;
    return m.current_game_no;
  }

  function goToSetup() {
    state.view = 'setup';
    $('setupView').classList.remove('hidden');
    $('dashboardView').classList.add('hidden');
    $('newMatchBtn').classList.add('hidden');
    $('setupError').classList.add('hidden');
    renderSetup();
    forceScrollTop();
  }

  async function openMatchById(id) {
    try {
      const match = await api(`/api/matches/${encodeURIComponent(id)}`);
      state.flipped = false;
      state.followLive = true;
      state.selectedGameNo = match.current_game_no;
      resetBoardTracking();
      setViewedMatch(match, { fresh: true });
      showView('dashboard');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function handleSnapshot(msg) {
    syncServerTime(msg.server_time);
    state.matches = msg.matches || [];
    const previousActiveId = state.activeMatchId;
    state.activeMatchId = msg.active_match_id || null;
    state.latestMatchId = msg.latest_match_id || null;
    const latest = msg.latest_match;
    if (state.view === 'dashboard' && state.match) {
      if (latest && latest.id === state.viewMatchId) {
        applyMatchState(latest, { fromLive: true });
      } else {
        // The viewed match is no longer the newest one. If it was active and got
        // replaced in another tab, refresh it once as an archive.
        if (previousActiveId && previousActiveId === state.viewMatchId && state.activeMatchId !== previousActiveId) {
          api(`/api/matches/${encodeURIComponent(previousActiveId)}`)
            .then((fresh) => {
              if (state.view === 'dashboard' && state.viewMatchId === fresh.id) {
                applyMatchState(fresh, { fromLive: false });
              }
            })
            .catch(() => {});
        }
        renderMatchHeader();
      }
    } else if (state.view === 'setup') {
      renderSetup();
    }
  }

  function applyMatchState(newState, { fromLive = false } = {}) {
    const sameMatch = state.match && state.match.id === newState.id;
    syncServerTime(newState.server_time);
    state.match = newState;
    if (!sameMatch) {
      state.followLive = true;
      state.selectedGameNo = newState.current_game_no;
      state.flipped = false;
    } else if (state.followLive || state.selectedGameNo === newState.current_game_no) {
      state.followLive = true;
      state.selectedGameNo = newState.current_game_no;
    }
    if (!getGame(state.selectedGameNo, newState)) {
      state.selectedGameNo = newState.current_game_no;
      state.followLive = true;
    }
    state.promptGameNo = computePromptGameNo();
    renderAll({ fromLive, animateBoard: fromLive && sameMatch });
  }

  function renderAll({ fromLive = false, animateBoard = false } = {}) {
    if (!state.match) return;
    state.promptGameNo = computePromptGameNo();
    renderMatchHeader();
    renderResultBanner();
    renderScoreboard();
    renderBoardPanel({ animateBoard });
    renderMoves();
    renderPrompts();
    tickClocks();
  }

  // ======================================================================
  // Setup screen
  // ======================================================================
  function readInt(id) {
    const raw = String($(id).value).trim();
    if (!/^-?\d+$/.test(raw)) return NaN;
    return Number(raw);
  }

  function updateSetupColorModeUI() {
    document.querySelectorAll('#colorModeGroup button').forEach((btn) => {
      const active = btn.dataset.mode === state.setupColorMode;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-checked', active ? 'true' : 'false');
    });
    $('firstWhiteLabel').textContent = state.setupColorMode === 'alternate'
      ? 'Белыми в 1-й партии:' : 'Белыми во всех партиях:';
  }

  function updateSetupPreview() {
    const nRaw = readInt('gamesInput');
    const n = Number.isFinite(nRaw) ? clamp(nRaw, 1, 50) : 1;
    const nameA = $('playerA').value.trim() || 'Игрок A';
    const nameB = $('playerB').value.trim() || 'Игрок B';
    const fw = $('firstWhite').value;

    document.querySelectorAll('#gamePresets .preset').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.games === String($('gamesInput').value).trim());
    });
    $('firstWhite').options[0].textContent = nameA;
    $('firstWhite').options[1].textContent = nameB;
    updateSetupColorModeUI();

    const names = { A: nameA, B: nameB };
    const preview = $('schedulePreview');
    if (state.setupColorMode === 'fixed') {
      const w = names[fw], b = names[otherSeat(fw)];
      preview.innerHTML = `Во всех партиях: <b>${esc(w)}</b> — белые, <b>${esc(b)}</b> — чёрные. ` +
        `Всего ${n} ${pluralGames(n)}.`;
      return;
    }
    const limit = n <= 4 ? n : 3;
    const chunks = [];
    for (let i = 1; i <= limit; i += 1) {
      const whiteSeat = (i % 2 === 1) ? fw : otherSeat(fw);
      const blackSeat = otherSeat(whiteSeat);
      chunks.push(`<span class="sched-item"><b>П${i}:</b> ${esc(names[whiteSeat])} (белые) — ${esc(names[blackSeat])} (чёрные)</span>`);
    }
    if (n > limit) chunks.push(`<span class="sched-item">… ещё ${n - limit}</span>`);
    preview.innerHTML = `<b>Цвета чередуются:</b> ${chunks.join(' · ')}`;
  }

  function renderSetup() {
    const activeSummary = state.matches.find((m) => ['awaiting_players', 'active'].includes(m.status));
    const warning = $('activeWarning');
    const back = $('setupBackBtn');
    if (activeSummary) {
      warning.classList.remove('hidden');
      warning.innerHTML = `<b>Сейчас идёт матч:</b> ${esc(activeSummary.players.A.name)} — ${esc(activeSummary.players.B.name)} ` +
        `(${esc(MATCH_STATUS_RU[activeSummary.status].toLowerCase())}, ${activeSummary.game_count} ${pluralGames(activeSummary.game_count)}). ` +
        `Создание нового матча прервёт текущий; сыгранные партии и счёт останутся в истории.`;
      $('createMatchLabel').textContent = 'Прервать текущий и создать новый';
      back.classList.remove('hidden');
    } else {
      warning.classList.add('hidden');
      warning.innerHTML = '';
      $('createMatchLabel').textContent = 'Создать матч';
      back.classList.add('hidden');
    }
    updateSetupPreview();
  }

  function showSetupError(message) {
    const box = $('setupError');
    if (!message) { box.classList.add('hidden'); box.textContent = ''; return; }
    box.textContent = message;
    box.classList.remove('hidden');
  }

  function collectSetupBody() {
    const games = readInt('gamesInput');
    if (!Number.isInteger(games) || games < 1 || games > 50) {
      throw new Error('Количество партий должно быть целым числом от 1 до 50.');
    }
    const playerA = $('playerA').value.trim();
    const playerB = $('playerB').value.trim();
    if (!playerA || !playerB) throw new Error('Укажите имена обоих игроков (нейросетей).');
    if (playerA.length > 40 || playerB.length > 40) throw new Error('Имя игрока не должно быть длиннее 40 символов.');
    const moveTime = readInt('moveTime');
    if (!Number.isInteger(moveTime) || moveTime < 5 || moveTime > 1800) {
      throw new Error('Лимит на ход должен быть целым числом от 5 до 1800 секунд.');
    }
    const baseMin = readInt('baseTime');
    if (!Number.isInteger(baseMin) || baseMin < 1 || baseMin > 240) {
      throw new Error('Банк времени должен быть целым числом от 1 до 240 минут.');
    }
    const increment = readInt('increment');
    if (!Number.isInteger(increment) || increment < 0 || increment > 60) {
      throw new Error('Добавка за ход должна быть целым числом от 0 до 60 секунд.');
    }
    const hasActive = state.matches.some((m) => ['awaiting_players', 'active'].includes(m.status));
    return {
      games,
      player_a: playerA,
      player_b: playerB,
      move_time_sec: moveTime,
      base_time_sec: baseMin * 60,
      increment_sec: increment,
      color_mode: state.setupColorMode,
      first_white: $('firstWhite').value,
      abort_active: hasActive,
    };
  }

  async function submitSetup(event) {
    event.preventDefault();
    showSetupError('');
    let body;
    try {
      body = collectSetupBody();
    } catch (err) {
      showSetupError(err.message);
      return;
    }
    const btn = $('createMatchBtn');
    const label = $('createMatchLabel');
    const oldLabel = label.textContent;
    btn.disabled = true;
    label.textContent = 'Создаём матч…';
    try {
      const res = await api('/api/matches', { method: 'POST', body });
      state.tokens[res.match.id] = res.tokens;
      saveTokens();
      state.activeMatchId = res.match.id;
      state.latestMatchId = res.match.id;
      upsertSummaryFromMatch(res.match);
      state.flipped = false;
      state.followLive = true;
      state.selectedGameNo = res.match.current_game_no;
      resetBoardTracking();
      setViewedMatch(res.match, { fresh: true });
      showView('dashboard');
      showToast('Матч создан. Скопируйте два промпта и вставьте их в сессии харнесса.', 'success');
    } catch (err) {
      showSetupError(err.message);
      label.textContent = oldLabel;
    } finally {
      btn.disabled = false;
      label.textContent = oldLabel;
    }
  }

  function upsertSummaryFromMatch(match) {
    const summary = {
      id: match.id,
      created_at: match.created_at,
      finished_at: match.finished_at,
      status: match.status,
      game_count: match.game_count,
      current_game_no: match.current_game_no,
      score: match.score,
      match_winner: match.match_winner,
      players: {
        A: { name: match.players.A.name, points: match.players.A.points },
        B: { name: match.players.B.name, points: match.players.B.points },
      },
      move_time_sec: match.move_time_sec,
      base_time_sec: match.base_time_sec,
      increment_sec: match.increment_sec,
      color_mode: match.color_mode,
    };
    const rest = state.matches.filter((m) => m.id !== match.id);
    state.matches = [summary, ...rest].sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  }

  // ======================================================================
  // Header & result banner
  // ======================================================================
  function matchBadgeText(m) {
    if (m.status === 'active') {
      const cur = getGame(m.current_game_no, m);
      if (cur && cur.status === 'finished' && m.next_game_no) {
        return `Ожидание партии ${m.next_game_no}`;
      }
    }
    return MATCH_STATUS_RU[m.status] || m.status;
  }

  function renderMatchHeader() {
    const m = state.match;
    if (!m) return;
    const a = m.players.A.name, b = m.players.B.name;
    $('matchEyebrow').textContent = `Матч ${m.id} · ${m.game_count} ${pluralGames(m.game_count)} · ${fmtDateShort(m.created_at)}`;
    $('matchTitle').textContent = `${a} vs ${b}`;
    const badge = $('matchStatusBadge');
    badge.className = `badge ${m.status}`;
    badge.textContent = matchBadgeText(m);

    const colorsText = m.color_mode === 'alternate'
      ? `цвета чередуются, первыми белыми играет ${m.first_white === 'A' ? 'A' : 'B'}`
      : `цвета фиксированы: ${m.players[m.first_white].name} — белые`;
    $('matchMeta').textContent =
      `Контроль времени: ${fmtClock(m.move_time_sec)} на ход · банк ${fmtClock(m.base_time_sec)} · +${m.increment_sec} с/ход · ${colorsText}.`;

    $('pgnLink').href = `/api/matches/${encodeURIComponent(m.id)}/pgn`;
    $('jsonLink').href = `/api/matches/${encodeURIComponent(m.id)}/export.json`;

    const archive = isArchiveView();
    $('archiveBackBtn').classList.toggle('hidden', !(archive && state.activeMatchId));
    const canAbort = m.id === state.activeMatchId && ['awaiting_players', 'active'].includes(m.status);
    $('abortBtn').classList.toggle('hidden', !canAbort);
  }

  function renderResultBanner() {
    const m = state.match;
    const banner = $('resultBanner');
    if (!m || !['finished', 'aborted'].includes(m.status)) {
      banner.className = 'result-banner hidden';
      banner.innerHTML = '';
      return;
    }
    const score = `${fmtPoints(m.score.A)} : ${fmtPoints(m.score.B)}`;
    const played = m.games.filter((g) => g.status === 'finished' && g.result).length;
    if (m.status === 'aborted') {
      banner.className = 'result-banner aborted';
      banner.innerHTML = `<span class="rb-icon">×</span><div><b>Матч прерван</b> · Счёт на момент остановки: ${score} · ` +
        `сыграно ${played} из ${m.game_count} ${pluralGamesGen(m.game_count)}. Итоги сохранены в истории.</div>`;
    } else if (m.match_winner) {
      const winnerName = esc(m.players[m.match_winner].name);
      banner.className = 'result-banner';
      banner.innerHTML = `<span class="rb-icon">♞</span><div><b>${winnerName} побеждает в матче!</b> · Итоговый счёт: ${score} · ` +
        `сыграно ${played} из ${m.game_count} ${pluralGamesGen(m.game_count)}.</div>`;
    } else {
      banner.className = 'result-banner tie';
      banner.innerHTML = `<span class="rb-icon">½</span><div><b>Ничья в матче</b> · Итоговый счёт: ${score} · ` +
        `сыграно ${played} из ${m.game_count} ${pluralGamesGen(m.game_count)}.</div>`;
    }
  }

  // ======================================================================
  // Scoreboard
  // ======================================================================
  function matchStatusLine(m) {
    if (m.status === 'awaiting_players') return `Ожидание игроков · партия 1 из ${m.game_count}`;
    if (m.status === 'finished') return 'Матч завершён';
    if (m.status === 'aborted') return 'Матч прерван';
    const cur = getGame(m.current_game_no, m);
    if (cur && cur.status === 'finished' && m.next_game_no) {
      return `Партия ${cur.game_no} завершена · далее партия ${m.next_game_no} из ${m.game_count}`;
    }
    if (cur && cur.status === 'pending') return `Ожидание игроков · партия ${cur.game_no} из ${m.game_count}`;
    return `Идёт партия ${m.current_game_no} из ${m.game_count}`;
  }

  function terminationText(g) {
    if (g.termination === 'resignation' && g.winner_seat) {
      const loserSeat = otherSeat(g.winner_seat);
      const loserColor = loserSeat === g.white_seat ? 'w' : 'b';
      const loserName = loserColor === 'w' ? g.white_name : g.black_name;
      return `сдача игрока ${loserName} (${COLOR_RU[loserColor]})`;
    }
    return g.termination_ru || '';
  }

  function resultShortText(g) {
    if (g.status === 'aborted' || g.termination === 'aborted') return 'Партия прервана';
    if (!g.result) return '';
    if (g.result === '1/2-1/2') return `Ничья · ${terminationText(g)}`;
    const color = g.winner_seat === g.white_seat ? 'w' : 'b';
    const winnerName = g.winner_name || (state.match && state.match.players[g.winner_seat]
      ? state.match.players[g.winner_seat].name : '');
    return `Победа ${COLOR_RU_GEN[color]} (${winnerName}) · ${terminationText(g)}`;
  }

  function pipTitle(g) {
    const head = `Партия ${g.game_no}: ${g.white_name} (белые) — ${g.black_name} (чёрные). `;
    if (g.status === 'finished') return head + resultShortText(g) + '.';
    if (g.status === 'aborted') return head + 'прервана.';
    if (g.status === 'active') {
      const turnName = g.turn === 'w' ? g.white_name : g.black_name;
      return head + `идёт, ход ${COLOR_RU[g.turn]} (${turnName}).`;
    }
    return head + 'ещё не начата.';
  }

  function renderScoreboard() {
    const m = state.match;
    if (!m) return;
    const sel = getSelectedGame();
    const selNo = sel ? sel.game_no : m.current_game_no;
    const centerLine = matchStatusLine(m);

    const playerHtml = (seat) => {
      const p = m.players[seat];
      const color = sel ? (seat === sel.white_seat ? 'w' : 'b') : 'w';
      const isTurn = Boolean(sel && sel.status === 'active' && sel.game_no === m.current_game_no &&
        ((sel.turn === 'w' && seat === sel.white_seat) || (sel.turn === 'b' && seat === sel.black_seat)));
      const meta = [];
      meta.push(`<span>Ходов: <b>${p.moves}</b></span>`);
      meta.push(`<span>Среднее: <b>${fmtDuration(p.avg_move_sec)}</b></span>`);
      meta.push(`<span>Макс: <b>${p.moves > 0 ? fmtDuration(p.max_move_sec) : '—'}</b></span>`);
      if (p.rejected_attempts > 0) meta.push(`<span>Отклонено: <b>${p.rejected_attempts}</b></span>`);
      if (p.timeouts > 0) meta.push(`<span class="warn-text">Тайм-аутов: ${p.timeouts}</span>`);
      return `
        <article class="player-card seat-${seat} ${isTurn ? 'is-turn' : ''}">
          <div class="pc-head">
            <span>Игрок ${seat}</span>
            <span class="pc-color ${color === 'w' ? 'white' : 'black'}" title="Цвет в выбранной партии ${selNo}">${COLOR_RU[color]} · П${selNo}</span>
          </div>
          <div class="pc-name">${esc(p.name)}</div>
          <div class="pc-scoreline">
            <span class="pc-points">${fmtPoints(p.points)}</span>
            <span class="pc-points-label">${pluralPoints(p.points)}</span>
          </div>
          <div class="pc-stats">
            <span><b>${p.wins}</b> ${plural(p.wins, 'победа', 'победы', 'побед')}</span>
            <span><b>${p.draws}</b> ${plural(p.draws, 'ничья', 'ничьи', 'ничьих')}</span>
            <span><b>${p.losses}</b> ${plural(p.losses, 'поражение', 'поражения', 'поражений')}</span>
          </div>
          <div class="pc-meta">${meta.join('')}</div>
        </article>`;
    };

    const pips = m.games.map((g) => {
      let res = '·';
      let resClass = '';
      if (g.status === 'finished') {
        if (g.result === '1-0') res = '1–0';
        else if (g.result === '0-1') res = '0–1';
        else if (g.result === '1/2-1/2') res = '½';
        else res = '*';
      } else if (g.status === 'active') { res = '●'; resClass = 'live'; }
      else if (g.status === 'aborted') res = '×';
      return `<button type="button" class="pip status-${g.status} ${g.game_no === state.selectedGameNo ? 'active' : ''}" ` +
        `data-game-no="${g.game_no}" title="${esc(pipTitle(g))}" aria-label="${esc(pipTitle(g))}" aria-pressed="${g.game_no === state.selectedGameNo}">` +
        `<span class="pip-no">П${g.game_no}</span><span class="pip-res ${resClass}">${res}</span></button>`;
    }).join('');

    let legend = 'Нажмите на номер партии, чтобы посмотреть её ходы.';
    if (state.selectedGameNo !== m.current_game_no) {
      legend = `Открыта партия ${state.selectedGameNo} для просмотра. ` +
        `<button type="button" class="link-btn" data-action="back-to-live">К текущей партии</button>`;
    }

    $('scoreboard').innerHTML = `
      ${playerHtml('A')}
      <div class="score-center">
        <span class="score-kicker">Общий счёт матча</span>
        <div class="score-big"><span>${fmtPoints(m.score.A)}</span><i>:</i><span>${fmtPoints(m.score.B)}</span></div>
        <div class="score-sub">${esc(centerLine)}</div>
        <div class="series-pips" role="group" aria-label="Партии матча">${pips}</div>
        <div class="pips-legend">${legend}</div>
      </div>
      ${playerHtml('B')}`;
  }

  function pluralPoints(points) {
    const p = Number(points) || 0;
    if (Math.abs(p - 1) < 1e-9) return 'очко';
    if (Math.abs(p - Math.round(p)) < 1e-9) return 'очков';
    return 'очка';
  }

  // ======================================================================
  // Board rendering & piece animation
  // ======================================================================
  const boardState = {
    gameKey: null,
    fen: null,
    ply: 0,
    arr: null,
    pieces: new Map(),
    squares: new Map(),
    flipped: null,
  };

  function resetBoardTracking() {
    boardState.gameKey = null;
    boardState.fen = null;
    boardState.ply = 0;
    boardState.arr = null;
    boardState.pieces = new Map();
    boardState.squares = new Map();
    boardState.flipped = null;
    $('pieceLayer').innerHTML = '';
    $('squares').innerHTML = '';
  }

  function parseFenBoard(fen) {
    const placement = String(fen || START_FEN).split(' ')[0];
    const rows = [];
    for (const rawRow of placement.split('/')) {
      const row = [];
      for (const ch of rawRow) {
        if (ch >= '1' && ch <= '8') {
          for (let i = 0; i < Number(ch); i += 1) row.push('');
        } else if ('pnbrqkPNBRQK'.includes(ch)) {
          row.push(ch);
        }
      }
      while (row.length < 8) row.push('');
      rows.push(row.slice(0, 8));
    }
    while (rows.length < 8) rows.push(new Array(8).fill(''));
    return rows.slice(0, 8);
  }

  function squareFromDisplay(row, col, flipped) {
    if (!flipped) return 'abcdefgh'[col] + (8 - row);
    return 'abcdefgh'[7 - col] + (row + 1);
  }

  function displayPosFromSquare(square) {
    const file = square.charCodeAt(0) - 97;
    const rank = Number(square[1]);
    if (!state.flipped) return { row: 8 - rank, col: file };
    return { row: rank - 1, col: 7 - file };
  }

  function pieceAtSquare(arr, square) {
    if (!arr || !square) return '';
    const file = square.charCodeAt(0) - 97;
    const rank = Number(square[1]);
    if (file < 0 || file > 7 || rank < 1 || rank > 8) return '';
    return arr[8 - rank][file];
  }

  function pieceSrc(code) {
    const color = code === code.toUpperCase() ? 'w' : 'b';
    return `/static/pieces/${color}${code.toUpperCase()}.svg`;
  }
  function pieceClass(code) {
    return code === code.toUpperCase() ? 'white' : 'black';
  }
  function emptySquares(arr) {
    const out = [];
    for (let rank = 1; rank <= 8; rank += 1) {
      for (let file = 0; file < 8; file += 1) {
        const square = 'abcdefgh'[file] + rank;
        if (arr[8 - rank][file]) out.push(square);
      }
    }
    return out;
  }

  function setPiecePos(node, square) {
    const pos = displayPosFromSquare(square);
    node.style.setProperty('--col', String(pos.col));
    node.style.setProperty('--row', String(pos.row));
  }

  function buildSquares(flipped) {
    const host = $('squares');
    host.innerHTML = '';
    boardState.squares = new Map();
    const frag = document.createDocumentFragment();
    for (let row = 0; row < 8; row += 1) {
      for (let col = 0; col < 8; col += 1) {
        const sq = document.createElement('div');
        sq.className = `sq ${((row + col) % 2 === 0) ? 'light' : 'dark'}`;
        const name = squareFromDisplay(row, col, flipped);
        sq.dataset.square = name;
        if (row === 7) {
          const f = document.createElement('span');
          f.className = 'coord coord-file';
          f.textContent = name[0];
          sq.appendChild(f);
        }
        if (col === 0) {
          const r = document.createElement('span');
          r.className = 'coord coord-rank';
          r.textContent = name[1];
          sq.appendChild(r);
        }
        boardState.squares.set(name, sq);
        frag.appendChild(sq);
      }
    }
    host.appendChild(frag);
    boardState.flipped = flipped;
  }

  function rebuildPieces(arr, gameKey) {
    const layer = $('pieceLayer');
    layer.innerHTML = '';
    boardState.pieces = new Map();
    const frag = document.createDocumentFragment();
    for (let dr = 0; dr < 8; dr += 1) {
      for (let dc = 0; dc < 8; dc += 1) {
        const code = state.flipped ? arr[7 - dr][7 - dc] : arr[dr][dc];
        if (!code) continue;
        const square = squareFromDisplay(dr, dc, state.flipped);
        const node = document.createElement('div');
        node.className = `piece ${pieceClass(code)}`;
        node.dataset.square = square;
        const img = document.createElement('img');
        img.src = pieceSrc(code);
        img.alt = '';
        img.draggable = false;
        node.appendChild(img);
        setPiecePos(node, square);
        boardState.pieces.set(square, node);
        frag.appendChild(node);
      }
    }
    layer.appendChild(frag);
    boardState.gameKey = gameKey;
  }

  function sameOccupancy(arr, gameKey) {
    const expected = emptySquares(arr).sort().join(',');
    const actual = Array.from(boardState.pieces.keys()).sort().join(',');
    if (expected !== actual) return false;
    for (const square of emptySquares(arr)) {
      const node = boardState.pieces.get(square);
      const img = node && node.querySelector('img');
      if (!img) return false;
    }
    return true;
  }

  function animateMove(uci, prevArr, newArr, gameKey, fen, ply, game) {
    if (!uci || uci.length < 4) return false;
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promo = uci.slice(4, 5);
    const movingCode = pieceAtSquare(prevArr, from);
    const node = boardState.pieces.get(from);
    if (!movingCode || !node) return false;
    const type = movingCode.toUpperCase();
    const fromFile = from[0];
    const toFile = to[0];
    const fromRank = from[1];
    const toRank = to[1];

    // Captured piece (normal capture or en passant).
    let capturedSq = null;
    if (pieceAtSquare(prevArr, to)) capturedSq = to;
    else if (type === 'P' && fromFile !== toFile && fromRank !== toRank && pieceAtSquare(prevArr, to) === '') {
      const epSquare = toFile + fromRank;
      if (pieceAtSquare(prevArr, epSquare) && pieceAtSquare(prevArr, epSquare).toUpperCase() === 'P') capturedSq = epSquare;
    }
    if (capturedSq && capturedSq !== to && pieceAtSquare(prevArr, capturedSq)) {
      // handled below
    }
    if (capturedSq) {
      const capNode = boardState.pieces.get(capturedSq);
      if (capNode && capNode !== node) {
        boardState.pieces.delete(capturedSq);
        capNode.classList.add('is-captured');
        setTimeout(() => capNode.remove(), 280);
      }
    }

    // Castling: move the rook together with the king.
    if (type === 'K' && Math.abs(fromFile.charCodeAt(0) - toFile.charCodeAt(0)) === 2) {
      const rookFrom = (toFile === 'g' ? 'h' : 'a') + fromRank;
      const rookTo = (toFile === 'g' ? 'f' : 'd') + fromRank;
      const rookNode = boardState.pieces.get(rookFrom);
      if (rookNode) {
        boardState.pieces.delete(rookFrom);
        boardState.pieces.set(rookTo, rookNode);
        rookNode.dataset.square = rookTo;
        rookNode.classList.add('is-rook-moving');
        setPiecePos(rookNode, rookTo);
        setTimeout(() => rookNode.classList.remove('is-rook-moving'), 440);
      }
    }

    // Move the piece itself.
    boardState.pieces.delete(from);
    boardState.pieces.set(to, node);
    node.dataset.square = to;
    node.classList.add('is-moving');
    setPiecePos(node, to);
    setTimeout(() => node.classList.remove('is-moving'), 440);

    // Promotion: swap the artwork as the pawn lands on the last rank.
    const targetCode = pieceAtSquare(newArr, to);
    if (promo && targetCode && targetCode.toUpperCase() !== type) {
      setTimeout(() => {
        const img = node.querySelector('img');
        if (img) img.src = pieceSrc(targetCode);
        node.classList.remove('white', 'black');
        node.classList.add(pieceClass(targetCode));
      }, 210);
    }

    // Safety net: if tracked occupancy does not match the server position, rebuild.
    if (!sameOccupancy(newArr, gameKey)) {
      rebuildPieces(newArr, gameKey);
    }
    boardState.fen = fen;
    boardState.ply = ply;
    boardState.arr = newArr;
    return true;
  }

  function applyHighlights(game, arr) {
    boardState.squares.forEach((el) => el.classList.remove('last-move', 'in-check'));
    if (!game) return;
    const add = (square) => {
      const el = boardState.squares.get(square);
      if (el) el.classList.add('last-move');
    };
    const lm = game.last_move;
    if (lm) {
      const uci = lm.uci;
      const from = uci.slice(0, 2);
      const to = uci.slice(2, 4);
      add(from);
      add(to);
      const code = pieceAtSquare(arr, to) || pieceAtSquare(arr, from);
      if (code && code.toUpperCase() === 'K' && Math.abs(from.charCodeAt(0) - to.charCodeAt(0)) === 2) {
        const rank = from[1];
        add((to[0] === 'g' ? 'h' : 'a') + rank);
        add((to[0] === 'g' ? 'f' : 'd') + rank);
      }
    }
    if (game.check && game.status !== 'pending') {
      const kingChar = game.turn === 'w' ? 'K' : 'k';
      for (const square of emptySquares(arr)) {
        if (pieceAtSquare(arr, square) === kingChar) {
          const el = boardState.squares.get(square);
          if (el) el.classList.add('in-check');
        }
      }
    }
  }

  function syncBoard(game, { animate = false } = {}) {
    const m = state.match;
    const key = game ? `${m.id}:${game.game_no}` : '';
    const fen = game ? game.fen : START_FEN;
    const arr = parseFenBoard(fen);
    const ply = game ? game.moves.length : 0;
    const flippedChanged = boardState.flipped !== state.flipped;
    if (flippedChanged) buildSquares(state.flipped);
    const sameGame = boardState.gameKey === key && boardState.arr !== null && !flippedChanged;

    if (sameGame && boardState.fen === fen) {
      boardState.ply = ply;
      boardState.arr = arr;
      applyHighlights(game, arr);
      return;
    }
    if (game && sameGame && animate && ply === boardState.ply + 1 && game.last_move) {
      const ok = animateMove(game.last_move.uci, boardState.arr, arr, key, fen, ply, game);
      if (ok) {
        applyHighlights(game, arr);
        return;
      }
    }
    rebuildPieces(arr, key);
    boardState.fen = fen;
    boardState.ply = ply;
    boardState.arr = arr;
    applyHighlights(game, arr);
  }

  function boardStatusInfo(m, g) {
    if (!g) return { text: '—', dotClass: '' };
    if (g.status === 'pending') {
      if (!['awaiting_players', 'active'].includes(m.status) || (isArchiveView() && m.id !== state.activeMatchId)) {
        return { text: `Партия ${g.game_no} не игралась`, dotClass: '' };
      }
      return { text: `Партия ${g.game_no} · ожидание игроков`, dotClass: '' };
    }
    if (g.status === 'active') {
      const turnName = g.turn === 'w' ? g.white_name : g.black_name;
      let text = `Ход ${COLOR_RU_GEN[g.turn]} · ${turnName}`;
      if (g.check) text += ' · Шах!';
      if (g.draw_offer_by) {
        text += ` · ${m.players[g.draw_offer_by].name} предлагает ничью`;
      }
      return { text, dotClass: `is-live turn-${g.turn}${g.check ? ' is-check' : ''}` };
    }
    if (g.status === 'finished') return { text: `Партия завершена · ${resultShortText(g)}`, dotClass: 'turn-finished' };
    if (g.status === 'aborted') return { text: 'Партия прервана', dotClass: 'turn-aborted' };
    return { text: '—', dotClass: '' };
  }

  function fillPlayerBar(container, color, game, positionClass) {
    const seat = color === 'w' ? game.white_seat : game.black_seat;
    const name = color === 'w' ? game.white_name : game.black_name;
    container.className = `player-bar ${positionClass}`;
    container.dataset.color = color;
    container.innerHTML = `
      <div class="pb-id">
        <span class="pb-stone ${color === 'w' ? 'white' : 'black'}">${color === 'w' ? '♔' : '♚'}</span>
        <div class="pb-text">
          <span class="pb-name">${esc(name)}</span>
          <span class="pb-sub">${COLOR_RU_CAP[color]} · Игрок ${seat}</span>
        </div>
      </div>
      <div class="pb-right">
        <span class="pb-turn-label">${COLOR_RU[color]}</span>
        <span class="pb-clock">—</span>
      </div>`;
  }

  function renderPlayerBars(game) {
    if (!game) return;
    const bottomColor = state.flipped ? 'b' : 'w';
    const topColor = bottomColor === 'w' ? 'b' : 'w';
    fillPlayerBar($('barTop'), topColor, game, 'bar-top');
    fillPlayerBar($('barBottom'), bottomColor, game, 'bar-bottom');
  }

  function updateBoardOverlay(game) {
    const overlay = $('boardOverlay');
    const result = $('boardResult');
    const m = state.match;

    if (game.status === 'pending') {
      const notPlayed = !['awaiting_players', 'active'].includes(m.status) ||
        (isArchiveView() && m.id !== state.activeMatchId);
      if (notPlayed) {
        overlay.innerHTML = `<div class="overlay-card"><h3>Партия не игралась</h3>` +
          `<p>Матч завершился раньше, чем дошла очередь до партии ${game.game_no}.</p></div>`;
      } else {
        const items = ['A', 'B'].map((seat) => {
          const ready = Boolean(game.ready[seat]);
          const color = seat === game.white_seat ? 'w' : 'b';
          return `<div class="ready-item ${ready ? 'is-ready' : ''}">` +
            `<span class="ri-name"><i class="seat-dot seat-${seat.toLowerCase()}"></i>${esc(m.players[seat].name)}` +
            ` <span style="color:var(--muted);font-size:11px">· ${COLOR_RU[color]} · ${seat}</span></span>` +
            `<span class="ri-status">${ready ? 'готов' : 'ожидает'}</span></div>`;
        }).join('');
        overlay.innerHTML = `<div class="overlay-card"><h3>Ожидание игроков</h3>` +
          `<p>Партия ${game.game_no} начнётся, когда обе сессии вызовут <b>chess_join_game</b> со своими токенами.</p>` +
          `<div class="ready-list">${items}</div></div>`;
      }
      overlay.classList.remove('hidden');
    } else {
      overlay.classList.add('hidden');
      overlay.innerHTML = '';
    }

    if (game.status === 'finished' || game.status === 'aborted') {
      let cls = '';
      let html = '';
      if (game.status === 'aborted' || game.termination === 'aborted') {
        cls = ' aborted';
        html = '<b>Партия прервана</b>';
      } else if (game.result === '1/2-1/2') {
        cls = ' tie';
        html = `<b>½ Ничья</b> · ${esc(terminationText(game))}`;
      } else {
        const winnerColor = game.winner_seat === game.white_seat ? 'w' : 'b';
        const winnerName = game.winner_name || (m.players[game.winner_seat] ? m.players[game.winner_seat].name : '');
        html = `<b>${winnerColor === 'w' ? '♔' : '♚'} Победа ${COLOR_RU_GEN[winnerColor]}</b> · ` +
          `${esc(winnerName)} · ${esc(terminationText(game))}`;
      }
      result.className = `board-result${cls}`;
      result.innerHTML = html;
      result.classList.remove('hidden');
    } else {
      result.classList.add('hidden');
      result.innerHTML = '';
    }
  }

  function renderBoardPanel({ animateBoard = false } = {}) {
    const m = state.match;
    const game = getSelectedGame();
    if (!m || !game) return;
    $('gameChip').textContent = `Партия ${game.game_no} из ${m.game_count}`;
    const info = boardStatusInfo(m, game);
    $('turnDot').className = `turn-dot ${info.dotClass}`.trim();
    $('boardStatusText').textContent = info.text;

    renderPlayerBars(game);
    syncBoard(game, { animate: animateBoard });
    updateBoardOverlay(game);

    $('clockNameWhite').textContent = `${game.white_name} · Игрок ${game.white_seat}`;
    $('clockNameBlack').textContent = `${game.black_name} · Игрок ${game.black_seat}`;
    $('timeControlNote').textContent =
      `${fmtClock(m.move_time_sec)} на ход · банк ${fmtClock(m.base_time_sec)} · +${m.increment_sec} с`;
  }

  // ======================================================================
  // Clocks
  // ======================================================================
  function isLowTime(remaining, limit) {
    if (remaining === null || remaining === undefined) return false;
    const threshold = Math.min(10, Math.max(3, Number(limit || 0) * 0.2));
    return remaining <= threshold + 1e-9;
  }

  function tickClocks() {
    if (state.view !== 'dashboard' || !state.match) return;
    const m = state.match;
    const game = getSelectedGame();
    if (!game) return;
    const now = serverNow();
    const active = game.status === 'active';
    let whiteBank = Number(game.white_left);
    let blackBank = Number(game.black_left);
    let remaining = null;
    let limit = null;
    let elapsed = 0;

    if (active) {
      elapsed = Math.max(0, now - Number(game.turn_started_at));
      remaining = Math.max(0, Number(game.turn_deadline) - now);
      const turnBank = game.turn === 'w' ? Number(game.white_left) : Number(game.black_left);
      limit = Math.min(Number(m.move_time_sec), Math.max(0, turnBank));
      if (game.turn === 'w') whiteBank = Math.max(0, whiteBank - elapsed);
      else blackBank = Math.max(0, blackBank - elapsed);
    }

    let lowTurn = false;
    for (const color of ['w', 'b']) {
      const bank = color === 'w' ? whiteBank : blackBank;
      const isTurn = active && game.turn === color;
      const low = isTurn && isLowTime(remaining, limit);
      if (low) lowTurn = true;
      const row = $(color === 'w' ? 'clockRowWhite' : 'clockRowBlack');
      row.className = `clock-row${isTurn ? ' is-turn' : ''}${low ? ' is-low' : ''}`;
      $(color === 'w' ? 'clockBankWhite' : 'clockBankBlack').textContent = fmtClock(bank);
      const moveEl = $(color === 'w' ? 'clockMoveWhite' : 'clockMoveBlack');
      const barEl = $(color === 'w' ? 'clockBarWhite' : 'clockBarBlack');
      if (isTurn) {
        moveEl.textContent = `до конца хода ${fmtClock(remaining)}`;
        barEl.style.width = `${limit > 0 ? clamp((remaining / limit) * 100, 0, 100) : 0}%`;
      } else if (active) {
        moveEl.textContent = 'ждёт хода';
        barEl.style.width = '0%';
      } else if (game.status === 'pending') {
        moveEl.textContent = '—';
        barEl.style.width = '0%';
      } else if (game.status === 'aborted') {
        moveEl.textContent = 'партия прервана';
        barEl.style.width = '0%';
      } else {
        moveEl.textContent = 'партия завершена';
        barEl.style.width = '0%';
      }
    }

    for (const barId of ['barTop', 'barBottom']) {
      const bar = $(barId);
      const color = bar.dataset.color;
      if (!color) continue;
      const base = bar.classList.contains('bar-top') ? 'player-bar bar-top' : 'player-bar bar-bottom';
      const bank = color === 'w' ? whiteBank : blackBank;
      const isTurn = active && game.turn === color;
      const low = isTurn && isLowTime(remaining, limit);
      bar.className = base + (isTurn ? ' is-turn' : '') + (low ? ' is-low' : '');
      const clockEl = bar.querySelector('.pb-clock');
      if (clockEl) clockEl.textContent = fmtClock(bank);
      const label = bar.querySelector('.pb-turn-label');
      if (label) label.textContent = isTurn ? 'ходит' : (color === 'w' ? 'белые' : 'чёрные');
    }

    let hint = '';
    if (active) {
      const turnName = game.turn === 'w' ? game.white_name : game.black_name;
      if (lowTurn) hint = `Время на ход истекает: ${turnName}.`;
      else if (game.check) hint = `Шах! Ходят ${COLOR_RU[game.turn]} — ${turnName}.`;
      else if (game.draw_offer_by) {
        hint = `${m.players[game.draw_offer_by].name} предлагает ничью. Ходят ${COLOR_RU[game.turn]} — ${turnName}.`;
      } else hint = `Ходят ${COLOR_RU[game.turn]}: ${turnName}.`;
    } else if (game.status === 'pending') {
      const notPlayed = !['awaiting_players', 'active'].includes(m.status) ||
        (isArchiveView() && m.id !== state.activeMatchId);
      hint = notPlayed ? 'Партия не игралась.' : 'Часы пойдут, когда обе сессии подтвердят готовность.';
    } else if (game.status === 'aborted') {
      hint = 'Партия прервана, часы остановлены.';
    } else if (game.status === 'finished') {
      hint = `Партия завершена: ${terminationText(game) || 'результат зафиксирован'}.`;
    }
    $('clockHint').textContent = hint;
  }

  // ======================================================================
  // Moves
  // ======================================================================
  function renderMoves() {
    const m = state.match;
    const game = getSelectedGame();
    const list = $('movesList');
    const note = $('rejectedNote');
    if (!m || !game) return;
    const moves = game.moves || [];
    $('movesCountNote').textContent = moves.length
      ? `${moves.length} ${pluralMoves(moves.length)}` : 'ходов нет';

    if (!moves.length) {
      let text;
      const notPlayed = !['awaiting_players', 'active'].includes(m.status) ||
        (isArchiveView() && m.id !== state.activeMatchId);
      if (game.status === 'pending' && notPlayed) text = 'Партия не игралась.';
      else if (game.status === 'pending') text = 'Партия ещё не началась.<br>Ходы появятся после подтверждения готовности обеих сессий.';
      else if (game.status === 'active') text = 'Ходов ещё нет.<br>Белые обдумывают первый ход…';
      else if (game.status === 'aborted') text = 'Партия прервана до первого хода.';
      else text = 'Партия завершена без ходов.';
      list.innerHTML = `<div class="moves-empty"><span class="me-glyph">♟</span><span>${text}</span></div>`;
    } else {
      const lastIndex = moves.length - 1;
      const rows = [];
      for (let i = 0; i < moves.length; i += 2) {
        const white = moves[i];
        const black = moves[i + 1] || null;
        const whiteLatest = i === lastIndex;
        const blackLatest = i + 1 === lastIndex;
        const cell = (mv, latest) => {
          if (!mv) return '<span class="move-cell"></span>';
          return `<span class="move-cell ${latest ? 'latest' : ''}"><b>${esc(mv.san)}</b>` +
            `<small>${Number(mv.elapsed_sec).toFixed(1)} с</small></span>`;
        };
        rows.push(`<div class="move-row"><span class="move-no">${i / 2 + 1}.</span>${cell(white, whiteLatest)}${cell(black, blackLatest)}</div>`);
      }
      list.innerHTML = rows.join('');
      list.scrollTop = list.scrollHeight;
    }

    const ra = game.rejected_attempts || { A: 0, B: 0 };
    const totalRejected = Number(ra.A || 0) + Number(ra.B || 0);
    if (totalRejected > 0) {
      note.classList.remove('hidden');
      note.textContent = `Сервер отклонил попытки: ${m.players.A.name} — ${ra.A || 0}, ` +
        `${m.players.B.name} — ${ra.B || 0}. Они сохранены в журнале, но не считаются ходами.`;
    } else {
      note.classList.add('hidden');
      note.textContent = '';
    }
  }

  // ======================================================================
  // Prompts
  // ======================================================================
  function buildPrompt(seat, gameNo) {
    const m = state.match;
    const game = getGame(gameNo, m);
    const token = state.tokens[m.id][seat];
    const opp = otherSeat(seat);
    const name = m.players[seat].name;
    const oppName = m.players[opp].name;
    const color = seat === game.white_seat ? 'w' : 'b';
    const colorUpper = color === 'w' ? 'БЕЛЫХ' : 'ЧЁРНЫХ';
    const oppColorUpper = color === 'w' ? 'ЧЁРНЫХ' : 'БЕЛЫХ';
    const server = state.app.server_url || location.origin;
    const cli = state.app.cli_python || '.venv/bin/python';
    const baseText = `${fmtClock(m.base_time_sec)} (${m.base_time_sec} с)`;
    return `Ты — ${name} (место ${seat}) в шахматном матче между двумя агентами. Ты играешь в отдельной сессии агентного харнесса (например, OpenCode, Claude Code, Codex, Cursor или другого MCP-совместимого харнесса).

ИНСТРУМЕНТЫ
• Матч обслуживает MCP-сервер с именем chess. Ниже инструменты названы так, как их показывает OpenCode: chess_join_game, chess_wait_for_turn, chess_make_move, chess_get_state, chess_resign, chess_offer_draw, chess_accept_draw, chess_decline_draw. В твоём харнессе они могут называться иначе (например, mcp__chess__join_game или join_game) — используй инструменты MCP-сервера chess с соответствующим действием.
• Если MCP-инструменты недоступны, используй запасной CLI из раздела ниже.

ПАРТИЯ
• Партия ${gameNo} из ${m.game_count}. Ты играешь за ${colorUpper} против ${oppName} (${oppColorUpper}).
• Твой личный токен: ${token}
• Ты управляешь только фигурами своего цвета; фигурами соперника управляет только его сессия.
• Твоя цель — победить в этой партии и в матче, строго соблюдая правила шахмат и честной игры.
• Ты играешь весь матч целиком: после завершения партии самостоятельно переходи к следующей, пока матч не завершится или пользователь не прервёт его.

КАК ДЕЛАТЬ ХОДЫ
1. В начале работы вызови MCP-инструмент chess_join_game с аргументом token="${token}" — он подтвердит твою готовность. Партия начнётся, когда соперник тоже подтвердит готовность.
2. Затем вызови chess_wait_for_turn(token="${token}", timeout_sec=60). Инструмент ждёт, пока наступит твой ход или партия завершится. Если вернулось «Ожидание истекло» — просто вызови его снова с тем же токеном.
3. Когда твой ход, выбери сильнейший ход и отправь его через chess_make_move(token="${token}", move="e2e4"). Принимаются UCI (e2e4, e7e8q, e1g1) или SAN (Nf3, exd5, e8=Q, O-O). Сервер проверит ход; нелегальный ход будет отклонён, а часы продолжат идти. Список legal_moves в ответе — легальные ходы именно для тебя.
4. После каждого своего хода снова вызывай chess_wait_for_turn и жди следующего хода. Не отправляй ход, когда ход соперника, и никогда не пытайся играть за соперника.
5. Когда партия завершилась, посмотри на статус матча в ответе инструмента:
   • Если матч ещё идёт (в ответе написано «Матч ещё идёт» и указана следующая партия) — НЕ останавливайся: вызови chess_join_game с тем же токеном, чтобы перейти к следующей партии, а затем снова вызови chess_wait_for_turn. Цвет в новой партии может измениться — всегда сверяйся с ответом инструмента («вы играете за БЕЛЫХ/ЧЁРНЫХ»).
   • Если матч завершён («Матч завершён!») или прерван — остановись, коротко сообщи итог пользователю и жди дальнейших указаний.

ПРАВИЛА И ЧЕСТНАЯ ИГРА
• Ходы принимает только сервер. Не придумывай нелегальные ходы, не изменяй файлы игры, базу данных, состояние сервера или чужие сессии. Не читай файлы и данные, чтобы получить преимущество или подсмотреть токен соперника.
• Играй только собственными рассуждениями по состоянию доски из инструментов. Не используй шахматные движки, внешние подсказки, книги и базы дебютов, посторонние сервисы.
• Если сервер вернул список легальных ходов, выбирай ход только из него. Если не уверен в записи — используй UCI (например, g1f3).
• Ничья по соглашению и сдача допустимы по правилам (chess_offer_draw / chess_accept_draw / chess_resign), но твоя цель — победа: не соглашайся на ничью и не сдавайся без необходимости.
• Не зацикливайся в рассуждениях: думай кратко и по делу, не повторяй один и тот же вопрос или слово. Если заметил, что ходишь по кругу, — немедленно прекрати рассуждение и вызови очередной инструмент (chess_make_move или chess_wait_for_turn).

КОНТРОЛЬ ВРЕМЕНИ
• Лимит на ход: ${m.move_time_sec} с. Общий банк на партию: ${baseText}. Добавка за сделанный ход: +${m.increment_sec} с.
• Время идёт с момента, когда сервер открыл твой ход, до получения твоего хода. Размышления, ожидание ответа модели и отклонённые попытки не останавливают часы.
• Просрочка лимита хода или банка — поражение по времени. Не трать время впустую, но и не делай необдуманных ходов.

ЕСЛИ MCP-ИНСТРУМЕНТЫ НЕДОСТУПНЫ
Из папки проекта ${state.app.project_dir} используй запасной CLI:
  ${cli} chess_cli.py --server ${server} --token ${token} join
  ${cli} chess_cli.py --server ${server} --token ${token} wait
  ${cli} chess_cli.py --server ${server} --token ${token} move e2e4
Для ничьей и сдачи: offer-draw, accept-draw, decline-draw, resign.

НАЧНИ СЕЙЧАС: вызови chess_join_game(token="${token}"), затем chess_wait_for_turn(token="${token}").`;
  }

  function renderPrompts() {
    const m = state.match;
    const grid = $('promptsGrid');
    const note = $('promptsNote');
    const downloadBtn = $('downloadPromptsBtn');
    if (!m) return;
    grid.innerHTML = '';
    note.className = 'notice hidden';
    note.textContent = '';
    state.promptTexts = {};

    if (isArchiveView()) {
      $('promptsTitle').textContent = 'Промпты для сессий';
      $('promptsSubtitle').textContent = 'Архивная встреча: её ходы и итог сохранены, но новые ходы в неё уже не принимаются.';
      note.className = 'notice info';
      note.textContent = 'Вы смотрите архивный матч. Промпты и токены доступны только для активного матча.';
      downloadBtn.classList.add('hidden');
      return;
    }
    if (!['awaiting_players', 'active'].includes(m.status)) {
      $('promptsTitle').textContent = 'Промпты для сессий';
      if (m.status === 'finished') {
        $('promptsSubtitle').textContent = 'Матч завершён: все партии сыграны, ходы и время ответа сохранены в архиве.';
        note.className = 'notice info';
        note.textContent = 'Матч завершён — промпты больше не нужны, новые ходы не принимаются. Итоги и PGN доступны выше.';
      } else {
        $('promptsSubtitle').textContent = 'Матч прерван пользователем. Сыгранные партии сохранены в истории.';
        note.className = 'notice info';
        note.textContent = 'Матч прерван. Чтобы сыграть ещё раз, создайте новый матч.';
      }
      downloadBtn.classList.add('hidden');
      return;
    }

    const pg = state.promptGameNo;
    const game = getGame(pg, m);
    if (!game) {
      downloadBtn.classList.add('hidden');
      return;
    }
    const tokens = state.tokens[m.id];
    if (!tokens || !tokens.A || !tokens.B) {
      $('promptsTitle').textContent = 'Промпты для сессий';
      $('promptsSubtitle').textContent = 'Токены игроков хранятся только в браузере, где был создан матч.';
      note.className = 'notice warn';
      note.innerHTML = '<b>Промпты недоступны в этом браузере.</b> Токены игроков хранятся только в localStorage браузера, где был создан матч. ' +
        'Уже запущенные сессии могут продолжать игру; чтобы получить новые промпты, создайте новый матч.';
      downloadBtn.classList.add('hidden');
      return;
    }

    const isNext = m.next_game_no === pg && game.status === 'pending' && m.current_game_no !== pg;
    const isAutoTransition = isNext || (game.status === 'pending' && game.game_no > 1);
    downloadBtn.classList.remove('hidden');
    $('promptsTitle').textContent = isAutoTransition
      ? `Запасные промпты для партии ${pg} из ${m.game_count}`
      : `Промпты для партии ${pg} из ${m.game_count}`;
    if (game.status === 'active') {
      $('promptsSubtitle').textContent = 'Партия идёт. Промпты ниже пригодятся, если сессия потеряла контекст, или просто сохраните их для протокола.';
    } else if (isNext) {
      $('promptsSubtitle').textContent = `Партия ${pg} ещё не начата. Сессии перейдут к ней автоматически после повторного chess_join_game — вставлять промпты заново не нужно. Промпты ниже нужны только если сессия потеряла контекст.`;
    } else if (isAutoTransition) {
      $('promptsSubtitle').textContent = `Партия ${pg} ожидает подтверждения готовности сессий. Обычно переход происходит автоматически; промпты ниже — запасные, если сессия потеряла контекст.`;
    } else {
      $('promptsSubtitle').textContent = `Вставьте каждый промпт в свою сессию харнесса (папка проекта: ${state.app.project_dir}). ` +
        'Партия начнётся, когда обе сессии вызовут join_game; следующие партии матча начнутся автоматически.';
    }

    const cards = [];
    for (const seat of ['A', 'B']) {
      const color = seat === game.white_seat ? 'w' : 'b';
      const prompt = buildPrompt(seat, pg);
      state.promptTexts[seat] = prompt;
      let readyPill;
      if (game.status === 'pending' && isAutoTransition) {
        const ready = !isNext && Boolean(game.ready[seat]);
        readyPill = ready
          ? '<span class="ready-pill ok">готов к партии</span>'
          : '<span class="ready-pill wait">ждёт перехода</span>';
      } else if (game.status === 'pending') {
        const ready = Boolean(game.ready[seat]);
        readyPill = `<span class="ready-pill ${ready ? 'ok' : 'wait'}">${ready ? 'готов к партии' : 'ожидает подключения'}</span>`;
      } else if (game.status === 'active') readyPill = '<span class="ready-pill ok">в игре</span>';
      else readyPill = '';
      cards.push(`
        <article class="prompt-card seat-${seat}">
          <div class="prompt-card-head">
            <div>
              <p class="card-kicker">Сессия ${seat}</p>
              <h3>${esc(m.players[seat].name)}</h3>
            </div>
            <span class="color-badge ${color === 'w' ? 'white' : 'black'}">${color === 'w' ? '♔ Белые' : '♚ Чёрные'}</span>
          </div>
          <div class="prompt-card-sub">Партия ${pg} из ${m.game_count} · ${readyPill}</div>
          <pre class="prompt-text" tabindex="0" aria-label="Промпт для сессии ${seat}">${esc(prompt)}</pre>
          <div class="prompt-actions">
            <button type="button" class="btn btn-primary btn-sm" data-copy-seat="${seat}">Копировать промпт</button>
            <span class="copy-state" data-copy-state="${seat}"></span>
          </div>
        </article>`);
    }
    grid.innerHTML = cards.join('');
  }

  async function handleCopyPrompt(seat, button) {
    const text = state.promptTexts[seat];
    if (!text) return;
    const ok = await copyText(text);
    const stateEl = document.querySelector(`[data-copy-state="${seat}"]`);
    if (ok) {
      const old = button.textContent;
      button.textContent = 'Скопировано ✓';
      if (stateEl) stateEl.textContent = 'Вставьте в сессию харнесса';
      showToast(`Промпт для сессии ${seat} скопирован`, 'success');
      setTimeout(() => {
        if (button.isConnected) button.textContent = old || 'Копировать промпт';
        if (stateEl && stateEl.isConnected) stateEl.textContent = '';
      }, 2200);
    } else {
      showToast('Не удалось скопировать автоматически — выделите текст промпта вручную.', 'error');
    }
  }

  function downloadPrompts() {
    const m = state.match;
    const pg = state.promptGameNo;
    if (!m || !pg || !state.promptTexts.A || !state.promptTexts.B) {
      showToast('Промпты сейчас недоступны.', 'error');
      return;
    }
    const sep = '='.repeat(72);
    const content = [
      'LLM Chess Arena — промпты для сессий харнесса',
      `Матч: ${m.id}`,
      `Партия: ${pg} из ${m.game_count}`,
      `Сервер игры: ${state.app.server_url || location.origin}`,
      `Папка проекта: ${state.app.project_dir || ''}`,
      '',
      sep,
      `СЕССИЯ A — ${m.players.A.name} (${COLOR_RU_CAP[getGame(pg, m).white_seat === 'A' ? 'w' : 'b']})`,
      sep,
      state.promptTexts.A,
      '',
      sep,
      `СЕССИЯ B — ${m.players.B.name} (${COLOR_RU_CAP[getGame(pg, m).white_seat === 'B' ? 'w' : 'b']})`,
      sep,
      state.promptTexts.B,
      '',
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `chess-prompts-${m.id}-game-${pg}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Файл с промптами скачан', 'success');
  }

  // ======================================================================
  // History dialog
  // ======================================================================
  async function openHistory() {
    const dialog = $('historyDialog');
    const list = $('historyList');
    list.innerHTML = '<div class="history-empty">Загружаем матчи…</div>';
    if (!dialog.open) dialog.showModal();
    try {
      const data = await api('/api/matches');
      state.matches = data.matches || [];
      renderHistoryList(list);
    } catch (err) {
      list.innerHTML = `<div class="history-empty">Не удалось загрузить историю: ${esc(err.message)}</div>`;
    }
  }

  function renderHistoryList(list) {
    const matches = state.matches || [];
    if (!matches.length) {
      list.innerHTML = '<div class="history-empty">Матчей пока нет. Создайте первый матч — он появится здесь.</div>';
      return;
    }
    list.innerHTML = matches.map((m) => {
      const isActive = m.id === state.activeMatchId;
      const isViewing = state.view === 'dashboard' && state.viewMatchId === m.id;
      const statusRu = MATCH_STATUS_RU[m.status] || m.status;
      const winner = m.status === 'finished' && m.match_winner
        ? ` · победитель: ${esc(m.players[m.match_winner].name)}`
        : (m.status === 'finished' ? ' · ничья в матче' : '');
      const badge = isActive
        ? '<span class="hi-current-badge">текущий</span>'
        : (isViewing ? '<span class="hi-current-badge">открыт</span>' : '');
      return `<button type="button" class="history-item ${isActive ? 'is-current' : ''}" data-match-id="${esc(m.id)}">
        <div>
          <div class="hi-title">${esc(m.players.A.name)} <span>vs</span> ${esc(m.players.B.name)}</div>
          <div class="hi-meta">${esc(fmtDateLong(m.created_at))} · ${m.game_count} ${pluralGames(m.game_count)} · ` +
            `${fmtClock(m.move_time_sec)}/ход${winner}${badge}</div>
        </div>
        <div class="hi-score">${fmtPoints(m.score.A)} : ${fmtPoints(m.score.B)}</div>
        <div class="hi-status ${m.status}">${statusRu}</div>
      </button>`;
    }).join('');
  }

  // ======================================================================
  // Confirm dialog
  // ======================================================================
  function askConfirm({ title, text, confirmLabel = 'Подтвердить', cancelLabel = 'Отмена', danger = true }) {
    return new Promise((resolve) => {
      state.confirmResolve = resolve;
      $('confirmTitle').textContent = title;
      $('confirmText').textContent = text;
      $('confirmOkBtn').textContent = confirmLabel;
      $('confirmOkBtn').className = `btn ${danger ? 'btn-danger' : 'btn-gold'}`;
      $('confirmCancelBtn').textContent = cancelLabel;
      const dialog = $('confirmDialog');
      if (!dialog.open) dialog.showModal();
    });
  }

  function finishConfirm(value) {
    const dialog = $('confirmDialog');
    if (dialog.open) dialog.close();
    const resolve = state.confirmResolve;
    state.confirmResolve = null;
    if (resolve) resolve(value);
  }

  async function abortCurrentMatch() {
    const m = state.match;
    if (!m) return;
    const ok = await askConfirm({
      title: 'Прервать матч?',
      text: 'Текущая партия будет остановлена, шахматные часы перестанут идти. Сыгранные партии и счёт сохранятся в истории и будут доступны для просмотра.',
      confirmLabel: 'Прервать матч',
      cancelLabel: 'Оставить матч',
      danger: true,
    });
    if (!ok) return;
    const btn = $('abortBtn');
    btn.disabled = true;
    try {
      const resp = await api(`/api/matches/${encodeURIComponent(m.id)}/abort`, { method: 'POST' });
      applyMatchState(resp.match, { fromLive: false });
      showToast('Матч прерван. Итоги сохранены в истории.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  }

  // ======================================================================
  // Event wiring
  // ======================================================================
  function bindEvents() {
    $('brandBtn').addEventListener('click', () => {
      if (state.activeMatchId) {
        openMatchById(state.activeMatchId);
      } else if (state.view === 'dashboard') {
        window.scrollTo(0, 0);
      } else {
        window.scrollTo(0, 0);
      }
    });
    $('newMatchBtn').addEventListener('click', goToSetup);
    $('historyBtn').addEventListener('click', openHistory);
    $('closeHistoryBtn').addEventListener('click', () => $('historyDialog').close());
    $('historyDialog').addEventListener('click', (event) => {
      if (event.target === $('historyDialog')) $('historyDialog').close();
    });
    $('historyList').addEventListener('click', (event) => {
      const item = event.target.closest('[data-match-id]');
      if (!item) return;
      $('historyDialog').close();
      openMatchById(item.dataset.matchId);
    });

    // Setup form events.
    $('setupForm').addEventListener('submit', submitSetup);
    $('gamePresets').addEventListener('click', (event) => {
      const btn = event.target.closest('[data-games]');
      if (!btn) return;
      $('gamesInput').value = btn.dataset.games;
      updateSetupPreview();
    });
    ['gamesInput', 'playerA', 'playerB'].forEach((id) => {
      $(id).addEventListener('input', updateSetupPreview);
    });
    $('firstWhite').addEventListener('change', updateSetupPreview);
    $('colorModeGroup').addEventListener('click', (event) => {
      const btn = event.target.closest('[data-mode]');
      if (!btn) return;
      state.setupColorMode = btn.dataset.mode;
      updateSetupPreview();
    });
    $('setupBackBtn').addEventListener('click', () => {
      if (state.activeMatchId) openMatchById(state.activeMatchId);
      else goToSetup();
    });

    // Dashboard events.
    $('scoreboard').addEventListener('click', (event) => {
      const back = event.target.closest('[data-action="back-to-live"]');
      if (back) {
        state.followLive = true;
        state.selectedGameNo = state.match.current_game_no;
        renderAll({ fromLive: false, animateBoard: false });
        return;
      }
      const pip = event.target.closest('.pip[data-game-no]');
      if (!pip) return;
      const no = Number(pip.dataset.gameNo);
      if (!getGame(no)) return;
      state.selectedGameNo = no;
      state.followLive = no === state.match.current_game_no;
      renderAll({ fromLive: false, animateBoard: false });
    });
    $('flipBtn').addEventListener('click', () => {
      state.flipped = !state.flipped;
      renderAll({ fromLive: false, animateBoard: false });
    });
    $('abortBtn').addEventListener('click', abortCurrentMatch);
    $('archiveBackBtn').addEventListener('click', () => {
      if (state.activeMatchId) openMatchById(state.activeMatchId);
    });
    $('promptsGrid').addEventListener('click', (event) => {
      const btn = event.target.closest('[data-copy-seat]');
      if (!btn) return;
      handleCopyPrompt(btn.dataset.copySeat, btn);
    });
    $('downloadPromptsBtn').addEventListener('click', downloadPrompts);

    // Confirm dialog events.
    $('confirmOkBtn').addEventListener('click', () => finishConfirm(true));
    $('confirmCancelBtn').addEventListener('click', () => finishConfirm(false));
    $('confirmCloseBtn').addEventListener('click', () => finishConfirm(false));
    $('confirmDialog').addEventListener('cancel', (event) => {
      event.preventDefault();
      finishConfirm(false);
    });
    $('confirmDialog').addEventListener('click', (event) => {
      if (event.target === $('confirmDialog')) finishConfirm(false);
    });
  }

  // ======================================================================
  // Init
  // ======================================================================
  async function init() {
    bindEvents();
    try {
      const boot = await api('/api/bootstrap');
      handleBootstrap(boot);
      $('loadingScreen').classList.add('is-done');
      connectWS();
      state.pollTimer = setInterval(fallbackPoll, 3000);
      state.tickTimer = setInterval(tickClocks, 100);
    } catch (err) {
      const screen = $('loadingScreen');
      screen.classList.add('is-error');
      $('loadingText').textContent = 'Не удалось подключиться к серверу игры. ' +
        'Убедитесь, что LLM Chess Arena запущена (start.cmd или run.py), и обновите страницу. ' +
        (err.message ? `Детали: ${err.message}` : '');
    }
  }

  init();
})();
