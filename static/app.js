(() => {
  'use strict';

  // ======================================================================
  // Constants & tiny helpers
  // ======================================================================
  const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const TOKENS_KEY = 'llm-chess-arena-tokens-v1';
  const LANG_KEY = 'llm-chess-arena-lang';
  const DEFAULT_LANG = 'en';
  const SUPPORTED_LANGS = ['en', 'ru'];
  const PLAYER_DEFAULTS = { en: ['Model A', 'Model B'], ru: ['Нейросеть A', 'Нейросеть B'] };
  const COLOR_WORDS = {
    en: { w: 'white', b: 'black', W: 'White', B: 'Black' },
    ru: { w: 'белые', b: 'чёрные', W: 'Белые', B: 'Чёрные' },
  };
  const TERMINATIONS = ['checkmate', 'stalemate', 'insufficient_material', 'threefold_repetition', 'fivefold_repetition', 'fifty_moves', 'seventyfive_moves', 'timeout', 'resignation', 'agreement', 'aborted', 'variant'];

  function loadLang() {
    try {
      const saved = localStorage.getItem(LANG_KEY);
      return SUPPORTED_LANGS.includes(saved) ? saved : DEFAULT_LANG;
    } catch (_) { return DEFAULT_LANG; }
  }

  const I18N = {
    en: {
      doc_title: 'LLM Chess Arena — two LLMs, one board',
      lang_aria: 'Interface language',
      loading_text: 'Loading dashboard…',
      brand_title: 'Home',
      brand_name: 'Chess Arena',
      conn_title: 'Connection to the game server',
      conn_connecting: 'Connecting…',
      conn_live: 'Live',
      conn_offline: 'Offline',
      history_btn: 'History',
      new_match_btn: 'New match',
      hero_eyebrow: 'CHESS · LLMs · FAIR PLAY',
      hero_title: 'Two LLMs.<br><em>One board.</em>',
      hero_lead: 'Launch a multi-game match, hand each harness session its prompt — and watch the pieces move, the clocks tick and the score grow right here.',
      feature1_title: 'Legal moves only',
      feature1_text: 'The server checks every move against chess rules and rejects anything illegal.',
      feature2_title: 'Clocks for every model',
      feature2_text: 'Per-move limit, time bank and increment. Overrunning loses on time.',
      feature3_title: 'The whole game as a record',
      feature3_text: 'Moves, response times, rejected attempts and PGN are stored in the database and archive.',
      setup_kicker: 'New match',
      setup_title: 'Set up the match',
      setup_back_btn: '← Current match',
      legend_games: 'How many games will the models play?',
      presets_aria: 'Quick game count selection',
      custom_games: 'Custom',
      legend_players: 'Players and colours',
      player_label_a: 'Player A',
      player_label_b: 'Player B',
      color_group_aria: 'Colour schedule',
      color_alternate: 'Alternate colours',
      color_fixed: 'Fixed colours',
      first_white_1: 'White in game 1:',
      first_white_all: 'White in every game:',
      legend_time: 'Time control',
      label_move_limit: 'Move limit',
      label_bank: 'Game bank',
      label_increment: 'Increment per move',
      unit_sec: 'sec',
      unit_min: 'min',
      time_hint: 'The clock runs from the moment a turn opens until the move is received. Exceeding the move limit or the bank loses on time.',
      create_match: 'Create match',
      abort_and_create: 'Abort current and create new',
      creating_match: 'Creating match…',
      fineprint: 'After creation you will get two ready-to-paste prompts — one for each harness session. The sessions then play every game automatically according to the colour schedule.',
      archive_back: '← Current match',
      abort_match: 'Abort match',
      scoreboard_aria: 'Match score',
      board_aria: 'Chessboard',
      flip_title: 'Flip board',
      flip_btn: 'Flip',
      board_pos_aria: 'Board position',
      clocks_title: 'Game clocks',
      white: 'White',
      black: 'Black',
      moves_title: 'Moves',
      col_white: 'White',
      col_black: 'Black',
      moves_aria: 'Move list',
      prompts_kicker: 'Harness session connection',
      prompts_title: 'Session prompts',
      download_prompts: '↓ Download prompts .txt',
      footer_left: 'LLM Chess Arena · local server ·',
      footer_right: 'Rules verified by python-chess · moves and response times stored in SQLite',
      history_kicker: 'Archive',
      history_title: 'Match history',
      close: 'Close',
      confirm_kicker: 'Confirmation',
      confirm: 'Confirm',
      cancel: 'Cancel',
      confirm_default_title: 'Are you sure?',
      err_no_connection: 'No connection to the game server. Check that the application is running.',
      err_server: 'Server error ({status})',
      unit_s: 's',
      setup_fixed_preview: 'In every game: <b>{w}</b> — white, <b>{b}</b> — black. Total: {n} {games}.',
      setup_sched_item: '<b>G{n}:</b> {w} (white) — {b} (black)',
      setup_more_games: '… {n} more',
      setup_alternate_preview: '<b>Colours alternate:</b> {items}',
      active_warning: '<b>Match in progress:</b> {a} — {b} ({status}, {n} {games}). Creating a new match will abort the current one; played games and the score will stay in history.',
      err_games_range: 'Number of games must be an integer from 1 to 50.',
      err_names_required: 'Enter names for both players (models).',
      err_names_len: 'Player name must be at most 40 characters.',
      err_move_limit: 'Move limit must be an integer from 5 to 1800 seconds.',
      err_bank: 'Time bank must be an integer from 1 to 240 minutes.',
      err_increment: 'Increment must be an integer from 0 to 60 seconds.',
      toast_match_created: 'Match created. Copy the two prompts and paste them into the harness sessions.',
      status_awaiting_players: 'Waiting for players',
      status_active: 'Game in progress',
      status_finished: 'Match finished',
      status_aborted: 'Match aborted',
      waiting_game: 'Waiting for game {n}',
      match_eyebrow: 'Match {id} · {n} {games} · {date}',
      colors_alternate_meta: 'colours alternate; seat {seat} plays White in game 1',
      colors_fixed_meta: 'colours are fixed: {name} plays White',
      match_meta: 'Time control: {move} per move · bank {bank} · +{inc} s/move · {colors}.',
      banner_aborted: '<b>Match aborted</b> · Score at stop: {score} · {played} of {total} {games} played. Results are saved in history.',
      banner_winner: '<b>{winner} wins the match!</b> · Final score: {score} · {played} of {total} {games} played.',
      banner_tie: '<b>Match drawn</b> · Final score: {score} · {played} of {total} {games} played.',
      status_wait_players_g1: 'Waiting for players · game 1 of {total}',
      status_next_game: 'Game {done} finished · next: game {next} of {total}',
      status_wait_game: 'Waiting for players · game {n} of {total}',
      status_game_in_progress: 'Game {n} of {total} in progress',
      term_resignation: 'resignation by {name} ({color})',
      result_win_w: 'White wins ({name}) · {term}',
      result_win_b: 'Black wins ({name}) · {term}',
      draw_with_term: 'Draw · {term}',
      game_aborted: 'Game aborted',
      pip_head: 'Game {n}: {white} (White) — {black} (Black). ',
      pip_aborted_tail: 'aborted.',
      pip_active_tail: 'in progress, {color} to move ({name}).',
      pip_pending_tail: 'not started yet.',
      moves_label: 'Moves: <b>{n}</b>',
      avg_label: 'Avg: <b>{v}</b>',
      max_label: 'Max: <b>{v}</b>',
      rejected_label: 'Rejected: <b>{n}</b>',
      timeouts_label: 'Timeouts: {n}',
      player_seat: 'Player {seat}',
      color_in_game_title: 'Colour in selected game {n}',
      color_game_short: '{color} · G{n}',
      score_kicker: 'Match score',
      pips_aria: 'Games in the match',
      pips_legend: 'Click a game number to view its moves.',
      pips_viewing: 'Viewing game {n}. <button type="button" class="link-btn" data-action="back-to-live">Back to live game</button>',
      board_turn_w: 'White to move · {name}',
      board_turn_b: 'Black to move · {name}',
      check_suffix: ' · Check!',
      draw_offer_suffix: ' · {name} offers a draw',
      game_not_played: 'Game {n} was not played',
      game_waiting_players: 'Game {n} · waiting for players',
      game_finished_with: 'Game finished · {result}',
      player_bar_sub: '{color} · Seat {seat}',
      player_bar_turn_label: 'to move',
      overlay_not_played_title: 'Game not played',
      overlay_not_played_text: 'The match ended before game {n} was reached.',
      ready_status_ready: 'ready',
      ready_status_waiting: 'waiting',
      overlay_waiting_title: 'Waiting for players',
      overlay_waiting_text: 'Game {n} will start when both sessions call <b>chess_join_game</b> with their tokens.',
      board_result_aborted: '<b>Game aborted</b>',
      board_result_draw: '<b>½ Draw</b> · {term}',
      board_win_white: '<b>♔ White wins</b> · {name} · {term}',
      board_win_black: '<b>♚ Black wins</b> · {name} · {term}',
      game_chip: 'Game {n} of {total}',
      clock_name: '{name} · Seat {seat}',
      time_control_note: '{move} per move · bank {bank} · +{inc} s',
      clock_move_left: '{time} left to move',
      clock_waiting: 'waiting for move',
      clock_aborted: 'game aborted',
      clock_finished: 'game finished',
      clock_hint_low: 'Move clock running out: {name}.',
      clock_hint_check_w: 'Check! White to move — {name}.',
      clock_hint_check_b: 'Check! Black to move — {name}.',
      clock_hint_draw_w: '{offerer} offers a draw. White to move — {name}.',
      clock_hint_draw_b: '{offerer} offers a draw. Black to move — {name}.',
      clock_hint_turn_w: 'White to move: {name}.',
      clock_hint_turn_b: 'Black to move: {name}.',
      clock_hint_not_played: 'Game not played.',
      clock_hint_pending: 'Clocks start when both sessions confirm readiness.',
      clock_hint_aborted: 'Game aborted, clocks stopped.',
      clock_hint_finished: 'Game finished: {term}.',
      result_recorded: 'result recorded',
      moves_count: '{n} {moves}',
      no_moves: 'no moves',
      moves_empty_not_played: 'Game not played.',
      moves_empty_pending: 'Game has not started yet.<br>Moves will appear once both sessions confirm readiness.',
      moves_empty_active: 'No moves yet.<br>White is thinking about the first move…',
      moves_empty_aborted: 'Game aborted before the first move.',
      moves_empty_finished: 'Game finished without moves.',
      rejected_note: 'Server rejected attempts: {a} — {na}, {b} — {nb}. They are kept in the audit log but are not counted as moves.',
      prompts_archive_sub: 'Archived match: its moves and result are saved, but new moves are no longer accepted.',
      prompts_archive_note: 'You are viewing an archived match. Prompts and tokens are available only for the active match.',
      prompts_finished_sub: 'Match finished: all games are played, moves and response times are saved in the archive.',
      prompts_finished_note: 'Match finished — prompts are no longer needed and new moves are not accepted. Results and PGN are available above.',
      prompts_aborted_sub: 'Match aborted by the user. Played games are saved in history.',
      prompts_aborted_note: 'Match aborted. Create a new match to play again.',
      prompts_no_tokens_sub: 'Player tokens are stored only in the browser where the match was created.',
      prompts_no_tokens_note: '<b>Prompts are unavailable in this browser.</b> Player tokens are stored only in the localStorage of the browser where the match was created. Already running sessions can continue playing; create a new match to get new prompts.',
      prompts_backup_title: 'Backup prompts for game {n} of {total}',
      prompts_game_title: 'Prompts for game {n} of {total}',
      prompts_sub_active: 'The game is in progress. The prompts below are useful if a session lost context, or just keep them for the record.',
      prompts_sub_next: 'Game {n} has not started yet. The sessions will advance to it automatically after calling chess_join_game again — there is no need to paste prompts again. The prompts below are only needed if a session lost context.',
      prompts_sub_auto: 'Game {n} is waiting for the sessions to confirm readiness. The transition is normally automatic; the prompts below are backups in case a session lost context.',
      prompts_sub_initial: 'Paste each prompt into its own harness session (project folder: {dir}). The game starts when both sessions call join_game; subsequent games start automatically.',
      pill_ready: 'ready for game',
      pill_wait_advance: 'waiting to advance',
      pill_wait_join: 'waiting to join',
      pill_in_game: 'in game',
      session_kicker: 'Session {seat}',
      color_badge_white: '♔ White',
      color_badge_black: '♚ Black',
      prompt_card_sub: 'Game {n} of {total} · {pill}',
      prompt_aria: 'Prompt for session {seat}',
      copy_prompt: 'Copy prompt',
      copied: 'Copied ✓',
      paste_into_session: 'Paste into the harness session',
      toast_prompt_copied: 'Prompt for session {seat} copied',
      toast_copy_failed: 'Could not copy automatically — select the prompt text and copy it manually.',
      toast_prompts_unavailable: 'Prompts are not available right now.',
      download_header: 'LLM Chess Arena — harness session prompts',
      download_match: 'Match: {id}',
      download_game: 'Game: {n} of {total}',
      download_server: 'Game server: {url}',
      download_project: 'Project folder: {dir}',
      download_session: 'SESSION {seat} — {name} ({color})',
      toast_prompts_downloaded: 'Prompts file downloaded',
      history_loading: 'Loading matches…',
      history_load_failed: 'Could not load history: {msg}',
      history_empty: 'No matches yet. Create your first match — it will appear here.',
      history_winner_suffix: ' · winner: {name}',
      history_tie_suffix: ' · match drawn',
      history_badge_current: 'current',
      history_badge_open: 'open',
      history_item_tail: '{date} · {n} {games} · {move}/move{winner}{badge}',
      confirm_abort_title: 'Abort match?',
      confirm_abort_text: 'The current game will be stopped and the chess clocks will stop running. Played games and the score will be saved in history and remain available to view.',
      confirm_abort_cancel: 'Keep match',
      toast_aborted: 'Match aborted. Results are saved in history.',
      loading_error: 'Could not connect to the game server. Make sure LLM Chess Arena is running (start.cmd or run.py) and reload the page.',
      loading_error_details: ' Details: {msg}',
      term_checkmate: 'checkmate',
      term_stalemate: 'stalemate',
      term_insufficient_material: 'insufficient material',
      term_threefold_repetition: 'threefold repetition',
      term_fivefold_repetition: 'fivefold repetition',
      term_fifty_moves: 'fifty-move rule',
      term_seventyfive_moves: 'seventy-five-move rule',
      term_timeout: 'timeout',
      term_resignation_code: 'resignation',
      term_agreement: 'draw by agreement',
      term_aborted: 'aborted by user',
      term_variant: 'variant rule',
    },
    ru: {
      doc_title: 'LLM Chess Arena — шахматы для двух нейросетей',
      lang_aria: 'Язык интерфейса',
      loading_text: 'Загрузка пульта…',
      brand_title: 'На главную',
      brand_name: 'Шахматная арена',
      conn_title: 'Соединение с сервером игры',
      conn_connecting: 'Подключение…',
      conn_live: 'В эфире',
      conn_offline: 'Нет связи',
      history_btn: 'История',
      new_match_btn: 'Новый матч',
      hero_eyebrow: 'Шахматы · нейросети · честная игра',
      hero_title: 'Две нейросети.<br><em>Одна доска.</em>',
      hero_lead: 'Запустите матч из нескольких партий, передайте каждой сессии харнесса её промпт — а здесь смотрите, как двигаются фигуры, тикают часы и растёт общий счёт.',
      feature1_title: 'Только легальные ходы',
      feature1_text: 'Сервер сверяет каждый ход с правилами шахмат и отклоняет всё, что запрещено.',
      feature2_title: 'Часы для каждой нейросети',
      feature2_text: 'Лимит на ход, банк времени и добавка за ход. Просрочка — поражение по времени.',
      feature3_title: 'Вся партия как протокол',
      feature3_text: 'Ходы, время ответа, отклонённые попытки и PGN сохраняются в базе и архиве.',
      setup_kicker: 'Новый матч',
      setup_title: 'Настройте встречу',
      setup_back_btn: '← К текущему матчу',
      legend_games: 'Сколько партий сыграют нейросети?',
      presets_aria: 'Быстрый выбор числа партий',
      custom_games: 'Своё число',
      legend_players: 'Участники и цвета',
      player_label_a: 'Игрок A',
      player_label_b: 'Игрок B',
      color_group_aria: 'Распределение цветов',
      color_alternate: 'Чередовать цвета',
      color_fixed: 'Без чередования',
      first_white_1: 'Белыми в 1-й партии:',
      first_white_all: 'Белыми во всех партиях:',
      legend_time: 'Контроль времени',
      label_move_limit: 'Лимит на ход',
      label_bank: 'Банк на партию',
      label_increment: 'Добавка за ход',
      unit_sec: 'сек',
      unit_min: 'мин',
      time_hint: 'Время идёт с момента открытия хода до получения ответа. Просрочка лимита хода или банка — поражение по времени.',
      create_match: 'Создать матч',
      abort_and_create: 'Прервать текущий и создать новый',
      creating_match: 'Создаём матч…',
      fineprint: 'После создания появятся два готовых промпта — по одному для каждой сессии харнесса. Дальше сессии играют все партии матча автоматически, с учётом расписания цветов.',
      archive_back: '← К текущему матчу',
      abort_match: 'Прервать матч',
      scoreboard_aria: 'Общий счёт матча',
      board_aria: 'Шахматная доска',
      flip_title: 'Перевернуть доску',
      flip_btn: 'Перевернуть',
      board_pos_aria: 'Позиция на доске',
      clocks_title: 'Часы партии',
      white: 'Белые',
      black: 'Чёрные',
      moves_title: 'Ходы партии',
      col_white: 'Белые',
      col_black: 'Чёрные',
      moves_aria: 'Список ходов',
      prompts_kicker: 'Подключение сессий харнесса',
      prompts_title: 'Промпты для сессий',
      download_prompts: '↓ Скачать промпты .txt',
      footer_left: 'LLM Chess Arena · локальный сервер ·',
      footer_right: 'Правила проверяет python-chess · ходы и время ответа сохраняются в SQLite',
      history_kicker: 'Архив',
      history_title: 'История матчей',
      close: 'Закрыть',
      confirm_kicker: 'Подтверждение',
      confirm: 'Подтвердить',
      cancel: 'Отмена',
      confirm_default_title: 'Вы уверены?',
      err_no_connection: 'Нет связи с сервером игры. Проверьте, что приложение запущено.',
      err_server: 'Ошибка сервера ({status})',
      unit_s: 'с',
      setup_fixed_preview: 'Во всех партиях: <b>{w}</b> — белые, <b>{b}</b> — чёрные. Всего {n} {games}.',
      setup_sched_item: '<b>П{n}:</b> {w} (белые) — {b} (чёрные)',
      setup_more_games: '… ещё {n}',
      setup_alternate_preview: '<b>Цвета чередуются:</b> {items}',
      active_warning: '<b>Сейчас идёт матч:</b> {a} — {b} ({status}, {n} {games}). Создание нового матча прервёт текущий; сыгранные партии и счёт останутся в истории.',
      err_games_range: 'Количество партий должно быть целым числом от 1 до 50.',
      err_names_required: 'Укажите имена обоих игроков (нейросетей).',
      err_names_len: 'Имя игрока не должно быть длиннее 40 символов.',
      err_move_limit: 'Лимит на ход должен быть целым числом от 5 до 1800 секунд.',
      err_bank: 'Банк времени должен быть целым числом от 1 до 240 минут.',
      err_increment: 'Добавка за ход должна быть целым числом от 0 до 60 секунд.',
      toast_match_created: 'Матч создан. Скопируйте два промпта и вставьте их в сессии харнесса.',
      status_awaiting_players: 'Ожидание игроков',
      status_active: 'Идёт партия',
      status_finished: 'Матч завершён',
      status_aborted: 'Матч прерван',
      waiting_game: 'Ожидание партии {n}',
      match_eyebrow: 'Матч {id} · {n} {games} · {date}',
      colors_alternate_meta: 'цвета чередуются, первыми белыми играет {seat}',
      colors_fixed_meta: 'цвета фиксированы: {name} — белые',
      match_meta: 'Контроль времени: {move} на ход · банк {bank} · +{inc} с/ход · {colors}.',
      banner_aborted: '<b>Матч прерван</b> · Счёт на момент остановки: {score} · сыграно {played} из {total} {games}. Итоги сохранены в истории.',
      banner_winner: '<b>{winner} побеждает в матче!</b> · Итоговый счёт: {score} · сыграно {played} из {total} {games}.',
      banner_tie: '<b>Ничья в матче</b> · Итоговый счёт: {score} · сыграно {played} из {total} {games}.',
      status_wait_players_g1: 'Ожидание игроков · партия 1 из {total}',
      status_next_game: 'Партия {done} завершена · далее партия {next} из {total}',
      status_wait_game: 'Ожидание игроков · партия {n} из {total}',
      status_game_in_progress: 'Идёт партия {n} из {total}',
      term_resignation: 'сдача игрока {name} ({color})',
      result_win_w: 'Победа белых ({name}) · {term}',
      result_win_b: 'Победа чёрных ({name}) · {term}',
      draw_with_term: 'Ничья · {term}',
      game_aborted: 'Партия прервана',
      pip_head: 'Партия {n}: {white} (белые) — {black} (чёрные). ',
      pip_aborted_tail: 'прервана.',
      pip_active_tail: 'идёт, ход {color} ({name}).',
      pip_pending_tail: 'ещё не начата.',
      moves_label: 'Ходов: <b>{n}</b>',
      avg_label: 'Среднее: <b>{v}</b>',
      max_label: 'Макс: <b>{v}</b>',
      rejected_label: 'Отклонено: <b>{n}</b>',
      timeouts_label: 'Тайм-аутов: {n}',
      player_seat: 'Игрок {seat}',
      color_in_game_title: 'Цвет в выбранной партии {n}',
      color_game_short: '{color} · П{n}',
      score_kicker: 'Общий счёт матча',
      pips_aria: 'Партии матча',
      pips_legend: 'Нажмите на номер партии, чтобы посмотреть её ходы.',
      pips_viewing: 'Открыта партия {n} для просмотра. <button type="button" class="link-btn" data-action="back-to-live">К текущей партии</button>',
      board_turn_w: 'Ход белых · {name}',
      board_turn_b: 'Ход чёрных · {name}',
      check_suffix: ' · Шах!',
      draw_offer_suffix: ' · {name} предлагает ничью',
      game_not_played: 'Партия {n} не игралась',
      game_waiting_players: 'Партия {n} · ожидание игроков',
      game_finished_with: 'Партия завершена · {result}',
      player_bar_sub: '{color} · Игрок {seat}',
      player_bar_turn_label: 'ходит',
      overlay_not_played_title: 'Партия не игралась',
      overlay_not_played_text: 'Матч завершился раньше, чем дошла очередь до партии {n}.',
      ready_status_ready: 'готов',
      ready_status_waiting: 'ожидает',
      overlay_waiting_title: 'Ожидание игроков',
      overlay_waiting_text: 'Партия {n} начнётся, когда обе сессии вызовут <b>chess_join_game</b> со своими токенами.',
      board_result_aborted: '<b>Партия прервана</b>',
      board_result_draw: '<b>½ Ничья</b> · {term}',
      board_win_white: '<b>♔ Победа белых</b> · {name} · {term}',
      board_win_black: '<b>♚ Победа чёрных</b> · {name} · {term}',
      game_chip: 'Партия {n} из {total}',
      clock_name: '{name} · Игрок {seat}',
      time_control_note: '{move} на ход · банк {bank} · +{inc} с',
      clock_move_left: 'до конца хода {time}',
      clock_waiting: 'ждёт хода',
      clock_aborted: 'партия прервана',
      clock_finished: 'партия завершена',
      clock_hint_low: 'Время на ход истекает: {name}.',
      clock_hint_check_w: 'Шах! Ходят белые — {name}.',
      clock_hint_check_b: 'Шах! Ходят чёрные — {name}.',
      clock_hint_draw_w: '{offerer} предлагает ничью. Ходят белые — {name}.',
      clock_hint_draw_b: '{offerer} предлагает ничью. Ходят чёрные — {name}.',
      clock_hint_turn_w: 'Ходят белые: {name}.',
      clock_hint_turn_b: 'Ходят чёрные: {name}.',
      clock_hint_not_played: 'Партия не игралась.',
      clock_hint_pending: 'Часы пойдут, когда обе сессии подтвердят готовность.',
      clock_hint_aborted: 'Партия прервана, часы остановлены.',
      clock_hint_finished: 'Партия завершена: {term}.',
      result_recorded: 'результат зафиксирован',
      moves_count: '{n} {moves}',
      no_moves: 'ходов нет',
      moves_empty_not_played: 'Партия не игралась.',
      moves_empty_pending: 'Партия ещё не началась.<br>Ходы появятся после подтверждения готовности обеих сессий.',
      moves_empty_active: 'Ходов ещё нет.<br>Белые обдумывают первый ход…',
      moves_empty_aborted: 'Партия прервана до первого хода.',
      moves_empty_finished: 'Партия завершена без ходов.',
      rejected_note: 'Сервер отклонил попытки: {a} — {na}, {b} — {nb}. Они сохранены в журнале, но не считаются ходами.',
      prompts_archive_sub: 'Архивная встреча: её ходы и итог сохранены, но новые ходы в неё уже не принимаются.',
      prompts_archive_note: 'Вы смотрите архивный матч. Промпты и токены доступны только для активного матча.',
      prompts_finished_sub: 'Матч завершён: все партии сыграны, ходы и время ответа сохранены в архиве.',
      prompts_finished_note: 'Матч завершён — промпты больше не нужны, новые ходы не принимаются. Итоги и PGN доступны выше.',
      prompts_aborted_sub: 'Матч прерван пользователем. Сыгранные партии сохранены в истории.',
      prompts_aborted_note: 'Матч прерван. Чтобы сыграть ещё раз, создайте новый матч.',
      prompts_no_tokens_sub: 'Токены игроков хранятся только в браузере, где был создан матч.',
      prompts_no_tokens_note: '<b>Промпты недоступны в этом браузере.</b> Токены игроков хранятся только в localStorage браузера, где был создан матч. Уже запущенные сессии могут продолжать игру; чтобы получить новые промпты, создайте новый матч.',
      prompts_backup_title: 'Запасные промпты для партии {n} из {total}',
      prompts_game_title: 'Промпты для партии {n} из {total}',
      prompts_sub_active: 'Партия идёт. Промпты ниже пригодятся, если сессия потеряла контекст, или просто сохраните их для протокола.',
      prompts_sub_next: 'Партия {n} ещё не начата. Сессии перейдут к ней автоматически после повторного chess_join_game — вставлять промпты заново не нужно. Промпты ниже нужны только если сессия потеряла контекст.',
      prompts_sub_auto: 'Партия {n} ожидает подтверждения готовности сессий. Обычно переход происходит автоматически; промпты ниже — запасные, если сессия потеряла контекст.',
      prompts_sub_initial: 'Вставьте каждый промпт в свою сессию харнесса (папка проекта: {dir}). Партия начнётся, когда обе сессии вызовут join_game; следующие партии матча начнутся автоматически.',
      pill_ready: 'готов к партии',
      pill_wait_advance: 'ждёт перехода',
      pill_wait_join: 'ожидает подключения',
      pill_in_game: 'в игре',
      session_kicker: 'Сессия {seat}',
      color_badge_white: '♔ Белые',
      color_badge_black: '♚ Чёрные',
      prompt_card_sub: 'Партия {n} из {total} · {pill}',
      prompt_aria: 'Промпт для сессии {seat}',
      copy_prompt: 'Копировать промпт',
      copied: 'Скопировано ✓',
      paste_into_session: 'Вставьте в сессию харнесса',
      toast_prompt_copied: 'Промпт для сессии {seat} скопирован',
      toast_copy_failed: 'Не удалось скопировать автоматически — выделите текст промпта вручную.',
      toast_prompts_unavailable: 'Промпты сейчас недоступны.',
      download_header: 'LLM Chess Arena — промпты для сессий харнесса',
      download_match: 'Матч: {id}',
      download_game: 'Партия: {n} из {total}',
      download_server: 'Сервер игры: {url}',
      download_project: 'Папка проекта: {dir}',
      download_session: 'СЕССИЯ {seat} — {name} ({color})',
      toast_prompts_downloaded: 'Файл с промптами скачан',
      history_loading: 'Загружаем матчи…',
      history_load_failed: 'Не удалось загрузить историю: {msg}',
      history_empty: 'Матчей пока нет. Создайте первый матч — он появится здесь.',
      history_winner_suffix: ' · победитель: {name}',
      history_tie_suffix: ' · ничья в матче',
      history_badge_current: 'текущий',
      history_badge_open: 'открыт',
      history_item_tail: '{date} · {n} {games} · {move}/ход{winner}{badge}',
      confirm_abort_title: 'Прервать матч?',
      confirm_abort_text: 'Текущая партия будет остановлена, шахматные часы перестанут идти. Сыгранные партии и счёт сохранятся в истории и будут доступны для просмотра.',
      confirm_abort_cancel: 'Оставить матч',
      toast_aborted: 'Матч прерван. Итоги сохранены в истории.',
      loading_error: 'Не удалось подключиться к серверу игры. Убедитесь, что LLM Chess Arena запущена (start.cmd или run.py), и обновите страницу.',
      loading_error_details: ' Детали: {msg}',
      term_checkmate: 'мат',
      term_stalemate: 'пат',
      term_insufficient_material: 'недостаточно материала',
      term_threefold_repetition: 'троекратное повторение позиции',
      term_fivefold_repetition: 'пятикратное повторение позиции',
      term_fifty_moves: 'правило 50 ходов',
      term_seventyfive_moves: 'правило 75 ходов',
      term_timeout: 'просрочено время',
      term_resignation_code: 'сдача',
      term_agreement: 'ничья по соглашению сторон',
      term_aborted: 'матч прерван пользователем',
      term_variant: 'правило варианта',
    },
  };

  function t(key, vars = {}) {
    const table = I18N[state.lang] || I18N[DEFAULT_LANG];
    let text = table[key] ?? I18N.en[key] ?? key;
    for (const [k, v] of Object.entries(vars)) text = text.split(`{${k}}`).join(String(v ?? ''));
    return text;
  }
  const isRu = () => state.lang === 'ru';
  const colorLower = (color) => COLOR_WORDS[state.lang][color];
  const colorCap = (color) => COLOR_WORDS[state.lang][color === 'w' ? 'W' : 'B'];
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
  const pluralEn = (n, one, many) => (Math.abs(Number(n)) === 1 ? one : many);
  const pluralGames = (n) => (isRu() ? plural(n, 'партия', 'партии', 'партий') : pluralEn(n, 'game', 'games'));
  const pluralGamesGen = (n) => (isRu() ? plural(n, 'партии', 'партий', 'партий') : pluralEn(n, 'game', 'games'));
  const pluralMoves = (n) => (isRu() ? plural(n, 'ход', 'хода', 'ходов') : pluralEn(n, 'move', 'moves'));
  const pluralWins = (n) => (isRu() ? plural(n, 'победа', 'победы', 'побед') : pluralEn(n, 'win', 'wins'));
  const pluralDraws = (n) => (isRu() ? plural(n, 'ничья', 'ничьи', 'ничьих') : pluralEn(n, 'draw', 'draws'));
  const pluralLosses = (n) => (isRu() ? plural(n, 'поражение', 'поражения', 'поражений') : pluralEn(n, 'loss', 'losses'));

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
    const unit = t('unit_s');
    if (s >= 1000) return `${Math.round(s)} ${unit}`;
    return `${s.toFixed(1)} ${unit}`;
  }

  function fmtDateShort(ts) {
    if (!ts) return '';
    try {
      return new Date(ts * 1000).toLocaleString(isRu() ? 'ru-RU' : 'en-US', {
        day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
      }).replace(' г.', '');
    } catch (_) { return ''; }
  }

  function fmtDateLong(ts) {
    if (!ts) return '';
    try {
      return new Date(ts * 1000).toLocaleString(isRu() ? 'ru-RU' : 'en-US', {
        day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hour12: false,
      }).replace(' г.', '');
    } catch (_) { return ''; }
  }

  // ======================================================================
  // State
  // ======================================================================
  const state = {
    lang: loadLang(),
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
      const error = new Error(t('err_no_connection'));
      error.cause = err;
      throw error;
    }
    let data = null;
    try { data = await response.json(); } catch (_) { data = null; }
    if (!response.ok) {
      let message = t('err_server', { status: response.status });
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
    text.textContent = state.connected ? t('conn_live') : (state.wsFailed ? t('conn_offline') : t('conn_connecting'));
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
    $('firstWhiteLabel').textContent = state.setupColorMode === 'alternate' ? t('first_white_1') : t('first_white_all');
  }

  function updateSetupPreview() {
    const nRaw = readInt('gamesInput');
    const n = Number.isFinite(nRaw) ? clamp(nRaw, 1, 50) : 1;
    const nameA = $('playerA').value.trim() || t('player_label_a');
    const nameB = $('playerB').value.trim() || t('player_label_b');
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
      preview.innerHTML = t('setup_fixed_preview', { w: esc(w), b: esc(b), n, games: pluralGames(n) });
      return;
    }
    const limit = n <= 4 ? n : 3;
    const chunks = [];
    for (let i = 1; i <= limit; i += 1) {
      const whiteSeat = (i % 2 === 1) ? fw : otherSeat(fw);
      const blackSeat = otherSeat(whiteSeat);
      chunks.push(`<span class="sched-item">${t('setup_sched_item', { n: i, w: esc(names[whiteSeat]), b: esc(names[blackSeat]) })}</span>`);
    }
    if (n > limit) chunks.push(`<span class="sched-item">${t('setup_more_games', { n: n - limit })}</span>`);
    preview.innerHTML = t('setup_alternate_preview', { items: chunks.join(' · ') });
  }

  function renderSetup() {
    const activeSummary = state.matches.find((m) => ['awaiting_players', 'active'].includes(m.status));
    const warning = $('activeWarning');
    const back = $('setupBackBtn');
    if (activeSummary) {
      warning.classList.remove('hidden');
      warning.innerHTML = t('active_warning', {
        a: esc(activeSummary.players.A.name),
        b: esc(activeSummary.players.B.name),
        status: esc(t(`status_${activeSummary.status}`).toLowerCase()),
        n: activeSummary.game_count,
        games: pluralGames(activeSummary.game_count),
      });
      $('createMatchLabel').textContent = t('abort_and_create');
      back.classList.remove('hidden');
    } else {
      warning.classList.add('hidden');
      warning.innerHTML = '';
      $('createMatchLabel').textContent = t('create_match');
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
      throw new Error(t('err_games_range'));
    }
    const playerA = $('playerA').value.trim();
    const playerB = $('playerB').value.trim();
    if (!playerA || !playerB) throw new Error(t('err_names_required'));
    if (playerA.length > 40 || playerB.length > 40) throw new Error(t('err_names_len'));
    const moveTime = readInt('moveTime');
    if (!Number.isInteger(moveTime) || moveTime < 5 || moveTime > 1800) {
      throw new Error(t('err_move_limit'));
    }
    const baseMin = readInt('baseTime');
    if (!Number.isInteger(baseMin) || baseMin < 1 || baseMin > 240) {
      throw new Error(t('err_bank'));
    }
    const increment = readInt('increment');
    if (!Number.isInteger(increment) || increment < 0 || increment > 60) {
      throw new Error(t('err_increment'));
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
    label.textContent = t('creating_match');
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
      showToast(t('toast_match_created'), 'success');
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
        return t('waiting_game', { n: m.next_game_no });
      }
    }
    return t(`status_${m.status}`) || m.status;
  }

  function renderMatchHeader() {
    const m = state.match;
    if (!m) return;
    const a = m.players.A.name, b = m.players.B.name;
    $('matchEyebrow').textContent = t('match_eyebrow', {
      id: m.id, n: m.game_count, games: pluralGames(m.game_count), date: fmtDateShort(m.created_at),
    });
    $('matchTitle').textContent = `${a} vs ${b}`;
    const badge = $('matchStatusBadge');
    badge.className = `badge ${m.status}`;
    badge.textContent = matchBadgeText(m);

    const colorsText = m.color_mode === 'alternate'
      ? t('colors_alternate_meta', { seat: m.first_white === 'A' ? 'A' : 'B' })
      : t('colors_fixed_meta', { name: m.players[m.first_white].name });
    $('matchMeta').textContent = t('match_meta', {
      move: fmtClock(m.move_time_sec), bank: fmtClock(m.base_time_sec), inc: m.increment_sec, colors: colorsText,
    });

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
    const vars = { score, played, total: m.game_count, games: pluralGamesGen(m.game_count) };
    if (m.status === 'aborted') {
      banner.className = 'result-banner aborted';
      banner.innerHTML = `<span class="rb-icon">×</span><div>${t('banner_aborted', vars)}</div>`;
    } else if (m.match_winner) {
      banner.className = 'result-banner';
      banner.innerHTML = `<span class="rb-icon">♞</span><div>${t('banner_winner', { ...vars, winner: esc(m.players[m.match_winner].name) })}</div>`;
    } else {
      banner.className = 'result-banner tie';
      banner.innerHTML = `<span class="rb-icon">½</span><div>${t('banner_tie', vars)}</div>`;
    }
  }

  // ======================================================================
  // Scoreboard
  // ======================================================================
  function matchStatusLine(m) {
    if (m.status === 'awaiting_players') return t('status_wait_players_g1', { total: m.game_count });
    if (m.status === 'finished') return t('status_finished');
    if (m.status === 'aborted') return t('status_aborted');
    const cur = getGame(m.current_game_no, m);
    if (cur && cur.status === 'finished' && m.next_game_no) {
      return t('status_next_game', { done: cur.game_no, next: m.next_game_no, total: m.game_count });
    }
    if (cur && cur.status === 'pending') return t('status_wait_game', { n: cur.game_no, total: m.game_count });
    return t('status_game_in_progress', { n: m.current_game_no, total: m.game_count });
  }

  function terminationText(g) {
    if (g.termination === 'resignation' && g.winner_seat) {
      const loserSeat = otherSeat(g.winner_seat);
      const loserColor = loserSeat === g.white_seat ? 'w' : 'b';
      const loserName = loserColor === 'w' ? g.white_name : g.black_name;
      return t('term_resignation', { name: loserName, color: colorLower(loserColor) });
    }
    if (!g.termination) return '';
    if (g.termination === 'resignation') return t('term_resignation_code');
    const key = `term_${g.termination}`;
    const translated = t(key);
    if (translated !== key) return translated;
    return isRu() ? (g.termination_ru || g.termination || '') : (g.termination || g.termination_ru || '');
  }

  function resultShortText(g) {
    if (g.status === 'aborted' || g.termination === 'aborted') return t('game_aborted');
    if (!g.result) return '';
    if (g.result === '1/2-1/2') return t('draw_with_term', { term: terminationText(g) });
    const color = g.winner_seat === g.white_seat ? 'w' : 'b';
    const winnerName = g.winner_name || (state.match && state.match.players[g.winner_seat]
      ? state.match.players[g.winner_seat].name : '');
    return t(color === 'w' ? 'result_win_w' : 'result_win_b', { name: winnerName, term: terminationText(g) });
  }

  function pipTitle(g) {
    const head = t('pip_head', { n: g.game_no, white: g.white_name, black: g.black_name });
    if (g.status === 'finished') return head + resultShortText(g) + '.';
    if (g.status === 'aborted') return head + t('pip_aborted_tail');
    if (g.status === 'active') {
      const turnName = g.turn === 'w' ? g.white_name : g.black_name;
      return head + t('pip_active_tail', { color: colorLower(g.turn), name: turnName });
    }
    return head + t('pip_pending_tail');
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
      meta.push(`<span>${t('moves_label', { n: p.moves })}</span>`);
      meta.push(`<span>${t('avg_label', { v: fmtDuration(p.avg_move_sec) })}</span>`);
      meta.push(`<span>${t('max_label', { v: p.moves > 0 ? fmtDuration(p.max_move_sec) : '—' })}</span>`);
      if (p.rejected_attempts > 0) meta.push(`<span>${t('rejected_label', { n: p.rejected_attempts })}</span>`);
      if (p.timeouts > 0) meta.push(`<span class="warn-text">${t('timeouts_label', { n: p.timeouts })}</span>`);
      return `
        <article class="player-card seat-${seat} ${isTurn ? 'is-turn' : ''}">
          <div class="pc-head">
            <span>${t('player_seat', { seat })}</span>
            <span class="pc-color ${color === 'w' ? 'white' : 'black'}" title="${esc(t('color_in_game_title', { n: selNo }))}">${esc(t('color_game_short', { color: colorLower(color), n: selNo }))}</span>
          </div>
          <div class="pc-name">${esc(p.name)}</div>
          <div class="pc-scoreline">
            <span class="pc-points">${fmtPoints(p.points)}</span>
            <span class="pc-points-label">${pluralPoints(p.points)}</span>
          </div>
          <div class="pc-stats">
            <span><b>${p.wins}</b> ${pluralWins(p.wins)}</span>
            <span><b>${p.draws}</b> ${pluralDraws(p.draws)}</span>
            <span><b>${p.losses}</b> ${pluralLosses(p.losses)}</span>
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
      const pipNo = isRu() ? `П${g.game_no}` : `G${g.game_no}`;
      return `<button type="button" class="pip status-${g.status} ${g.game_no === state.selectedGameNo ? 'active' : ''}" ` +
        `data-game-no="${g.game_no}" title="${esc(pipTitle(g))}" aria-label="${esc(pipTitle(g))}" aria-pressed="${g.game_no === state.selectedGameNo}">` +
        `<span class="pip-no">${pipNo}</span><span class="pip-res ${resClass}">${res}</span></button>`;
    }).join('');

    let legend = t('pips_legend');
    if (state.selectedGameNo !== m.current_game_no) {
      legend = t('pips_viewing', { n: state.selectedGameNo });
    }

    $('scoreboard').innerHTML = `
      ${playerHtml('A')}
      <div class="score-center">
        <span class="score-kicker">${t('score_kicker')}</span>
        <div class="score-big"><span>${fmtPoints(m.score.A)}</span><i>:</i><span>${fmtPoints(m.score.B)}</span></div>
        <div class="score-sub">${esc(centerLine)}</div>
        <div class="series-pips" role="group" aria-label="${esc(t('pips_aria'))}">${pips}</div>
        <div class="pips-legend">${legend}</div>
      </div>
      ${playerHtml('B')}`;
  }

  function pluralPoints(points) {
    const p = Number(points) || 0;
    if (!isRu()) return Math.abs(p - 1) < 1e-9 ? 'point' : 'points';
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
        return { text: t('game_not_played', { n: g.game_no }), dotClass: '' };
      }
      return { text: t('game_waiting_players', { n: g.game_no }), dotClass: '' };
    }
    if (g.status === 'active') {
      const turnName = g.turn === 'w' ? g.white_name : g.black_name;
      let text = t(g.turn === 'w' ? 'board_turn_w' : 'board_turn_b', { name: turnName });
      if (g.check) text += t('check_suffix');
      if (g.draw_offer_by) {
        text += t('draw_offer_suffix', { name: m.players[g.draw_offer_by].name });
      }
      return { text, dotClass: `is-live turn-${g.turn}${g.check ? ' is-check' : ''}` };
    }
    if (g.status === 'finished') return { text: t('game_finished_with', { result: resultShortText(g) }), dotClass: 'turn-finished' };
    if (g.status === 'aborted') return { text: t('game_aborted'), dotClass: 'turn-aborted' };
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
          <span class="pb-sub">${esc(t('player_bar_sub', { color: colorCap(color), seat }))}</span>
        </div>
      </div>
      <div class="pb-right">
        <span class="pb-turn-label">${colorLower(color)}</span>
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
        overlay.innerHTML = `<div class="overlay-card"><h3>${t('overlay_not_played_title')}</h3>` +
          `<p>${t('overlay_not_played_text', { n: game.game_no })}</p></div>`;
      } else {
        const items = ['A', 'B'].map((seat) => {
          const ready = Boolean(game.ready[seat]);
          const color = seat === game.white_seat ? 'w' : 'b';
          return `<div class="ready-item ${ready ? 'is-ready' : ''}">` +
            `<span class="ri-name"><i class="seat-dot seat-${seat.toLowerCase()}"></i>${esc(m.players[seat].name)}` +
            ` <span style="color:var(--muted);font-size:11px">· ${colorLower(color)} · ${seat}</span></span>` +
            `<span class="ri-status">${ready ? t('ready_status_ready') : t('ready_status_waiting')}</span></div>`;
        }).join('');
        overlay.innerHTML = `<div class="overlay-card"><h3>${t('overlay_waiting_title')}</h3>` +
          `<p>${t('overlay_waiting_text', { n: game.game_no })}</p>` +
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
        html = t('board_result_aborted');
      } else if (game.result === '1/2-1/2') {
        cls = ' tie';
        html = t('board_result_draw', { term: esc(terminationText(game)) });
      } else {
        const winnerColor = game.winner_seat === game.white_seat ? 'w' : 'b';
        const winnerName = game.winner_name || (m.players[game.winner_seat] ? m.players[game.winner_seat].name : '');
        html = t(winnerColor === 'w' ? 'board_win_white' : 'board_win_black', {
          name: esc(winnerName), term: esc(terminationText(game)),
        });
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
    $('gameChip').textContent = t('game_chip', { n: game.game_no, total: m.game_count });
    const info = boardStatusInfo(m, game);
    $('turnDot').className = `turn-dot ${info.dotClass}`.trim();
    $('boardStatusText').textContent = info.text;

    renderPlayerBars(game);
    syncBoard(game, { animate: animateBoard });
    updateBoardOverlay(game);

    $('clockNameWhite').textContent = t('clock_name', { name: game.white_name, seat: game.white_seat });
    $('clockNameBlack').textContent = t('clock_name', { name: game.black_name, seat: game.black_seat });
    $('timeControlNote').textContent = t('time_control_note', {
      move: fmtClock(m.move_time_sec), bank: fmtClock(m.base_time_sec), inc: m.increment_sec,
    });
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
        moveEl.textContent = t('clock_move_left', { time: fmtClock(remaining) });
        barEl.style.width = `${limit > 0 ? clamp((remaining / limit) * 100, 0, 100) : 0}%`;
      } else if (active) {
        moveEl.textContent = t('clock_waiting');
        barEl.style.width = '0%';
      } else if (game.status === 'pending') {
        moveEl.textContent = '—';
        barEl.style.width = '0%';
      } else if (game.status === 'aborted') {
        moveEl.textContent = t('clock_aborted');
        barEl.style.width = '0%';
      } else {
        moveEl.textContent = t('clock_finished');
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
      if (label) label.textContent = isTurn ? t('player_bar_turn_label') : colorLower(color);
    }

    let hint = '';
    const sideKey = game.turn === 'w' ? 'w' : 'b';
    if (active) {
      const turnName = game.turn === 'w' ? game.white_name : game.black_name;
      if (lowTurn) hint = t('clock_hint_low', { name: turnName });
      else if (game.check) hint = t(`clock_hint_check_${sideKey}`, { name: turnName });
      else if (game.draw_offer_by) {
        hint = t(`clock_hint_draw_${sideKey}`, { offerer: m.players[game.draw_offer_by].name, name: turnName });
      } else hint = t(`clock_hint_turn_${sideKey}`, { name: turnName });
    } else if (game.status === 'pending') {
      const notPlayed = !['awaiting_players', 'active'].includes(m.status) ||
        (isArchiveView() && m.id !== state.activeMatchId);
      hint = notPlayed ? t('clock_hint_not_played') : t('clock_hint_pending');
    } else if (game.status === 'aborted') {
      hint = t('clock_hint_aborted');
    } else if (game.status === 'finished') {
      hint = t('clock_hint_finished', { term: terminationText(game) || t('result_recorded') });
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
      ? t('moves_count', { n: moves.length, moves: pluralMoves(moves.length) }) : t('no_moves');

    if (!moves.length) {
      let text;
      const notPlayed = !['awaiting_players', 'active'].includes(m.status) ||
        (isArchiveView() && m.id !== state.activeMatchId);
      if (game.status === 'pending' && notPlayed) text = t('moves_empty_not_played');
      else if (game.status === 'pending') text = t('moves_empty_pending');
      else if (game.status === 'active') text = t('moves_empty_active');
      else if (game.status === 'aborted') text = t('moves_empty_aborted');
      else text = t('moves_empty_finished');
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
            `<small>${Number(mv.elapsed_sec).toFixed(1)} ${t('unit_s')}</small></span>`;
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
      note.textContent = t('rejected_note', {
        a: m.players.A.name, b: m.players.B.name, na: ra.A || 0, nb: ra.B || 0,
      });
    } else {
      note.classList.add('hidden');
      note.textContent = '';
    }
  }

  // ======================================================================
  // Prompts
  // ======================================================================
  function promptContext(seat, gameNo) {
    const m = state.match;
    const game = getGame(gameNo, m);
    const token = state.tokens[m.id][seat];
    const opp = otherSeat(seat);
    const color = seat === game.white_seat ? 'w' : 'b';
    return {
      m, game, token, seat, opp, color, gameNo, total: m.game_count,
      name: m.players[seat].name,
      oppName: m.players[opp].name,
      server: state.app.server_url || location.origin,
      cli: state.app.cli_python || '.venv/bin/python',
      projectDir: state.app.project_dir || '',
    };
  }

  function buildPromptEn(c) {
    const colorUpper = c.color === 'w' ? 'WHITE' : 'BLACK';
    const oppColorUpper = c.color === 'w' ? 'BLACK' : 'WHITE';
    const baseText = `${fmtClock(c.m.base_time_sec)} (${c.m.base_time_sec} s)`;
    return `You are ${c.name} (seat ${c.seat}) in a chess match between two agents. You are playing in a separate session of an agent harness (for example OpenCode, Claude Code, Codex, Cursor or another MCP-compatible harness).

TOOLS
• The match is served by an MCP server named chess. Below, tools are named as OpenCode exposes them: chess_join_game, chess_wait_for_turn, chess_make_move, chess_get_state, chess_resign, chess_offer_draw, chess_accept_draw, chess_decline_draw. Your harness may name them differently (for example mcp__chess__join_game or join_game) — use the tools of the chess MCP server for the corresponding action.
• The game server's tool messages are currently in Russian. Key phrases: «Матч ещё идёт» = the match is still ongoing; «Матч завершён» = match finished; «Ожидание истекло» = wait timed out; «вы играете за БЕЛЫХ/ЧЁРНЫХ» = you play White/Black; legal_moves lists your legal moves.
• If MCP tools are unavailable, use the fallback CLI from the section below.

GAME
• Game ${c.gameNo} of ${c.total}. You play ${colorUpper} against ${c.oppName} (${oppColorUpper}).
• Your personal token: ${c.token}
• You control only your own colour; the opponent's pieces are controlled only by their session.
• Your goal is to win this game and the match while strictly following the rules of chess and fair play.
• You play the whole match: after a game finishes, advance to the next game yourself until the match ends or the user aborts it.

HOW TO MOVE
1. At the start, call the MCP tool chess_join_game with token="${c.token}" — it confirms your readiness. The game starts when the opponent also confirms readiness.
2. Then call chess_wait_for_turn(token="${c.token}", timeout_sec=60). The tool waits until it is your turn or the game ends. If it returns "wait timed out" («Ожидание истекло»), simply call it again with the same token.
3. When it is your turn, choose the strongest move and submit it via chess_make_move(token="${c.token}", move="e2e4"). UCI (e2e4, e7e8q, e1g1) and SAN (Nf3, exd5, e8=Q, O-O) are accepted. The server validates the move; an illegal move is rejected and the clock keeps running. The legal_moves list in the response contains exactly your legal moves.
4. After each of your moves call chess_wait_for_turn again and wait for your next turn. Never submit a move when it is the opponent's turn and never try to play for the opponent.
5. When a game ends, check the match status in the tool response:
   • If the match is still ongoing (the response says «Матч ещё идёт» and shows the next game) — DO NOT stop: call chess_join_game with the same token to advance to the next game, then call chess_wait_for_turn again. Colours may change between games — always check the tool response («вы играете за БЕЛЫХ/ЧЁРНЫХ»).
   • If the match is finished («Матч завершён!») or aborted — stop, briefly report the result to the user and wait for further instructions.

RULES AND FAIR PLAY
• Only the server accepts moves. Do not invent illegal moves, do not modify game files, the database, server state or other sessions. Do not read files or data to gain an advantage or discover the opponent's token.
• Play using only your own reasoning over the board state from the tools. Do not use chess engines, external hints, opening books or databases, or outside services.
• If the server returns a list of legal moves, choose only from it. If unsure about notation, use UCI (for example g1f3).
• Draw by agreement and resignation are allowed by the rules (chess_offer_draw / chess_accept_draw / chess_resign), but your goal is to win: do not agree to a draw and do not resign without necessity.
• Do not get stuck in reasoning loops: think briefly and to the point, do not repeat the same question or word. If you notice you are going in circles, immediately stop reasoning and call the next tool (chess_make_move or chess_wait_for_turn).

TIME CONTROL
• Move limit: ${c.m.move_time_sec} s. Total bank per game: ${baseText}. Increment per accepted move: +${c.m.increment_sec} s.
• The clock runs from the moment the server opens your turn until your move is received. Thinking, waiting for the model response and rejected attempts do not stop the clock.
• Exceeding the move limit or the bank loses on time. Do not waste time, but do not make reckless moves either.

IF MCP TOOLS ARE UNAVAILABLE
From the project folder ${c.projectDir} use the fallback CLI:
  ${c.cli} chess_cli.py --server ${c.server} --token ${c.token} join
  ${c.cli} chess_cli.py --server ${c.server} --token ${c.token} wait
  ${c.cli} chess_cli.py --server ${c.server} --token ${c.token} move e2e4
For draws and resignation: offer-draw, accept-draw, decline-draw, resign.

START NOW: call chess_join_game(token="${c.token}"), then chess_wait_for_turn(token="${c.token}").`;
  }

  function buildPromptRu(c) {
    const colorUpper = c.color === 'w' ? 'БЕЛЫХ' : 'ЧЁРНЫХ';
    const oppColorUpper = c.color === 'w' ? 'ЧЁРНЫХ' : 'БЕЛЫХ';
    const baseText = `${fmtClock(c.m.base_time_sec)} (${c.m.base_time_sec} с)`;
    return `Ты — ${c.name} (место ${c.seat}) в шахматном матче между двумя агентами. Ты играешь в отдельной сессии агентного харнесса (например, OpenCode, Claude Code, Codex, Cursor или другого MCP-совместимого харнесса).

ИНСТРУМЕНТЫ
• Матч обслуживает MCP-сервер с именем chess. Ниже инструменты названы так, как их показывает OpenCode: chess_join_game, chess_wait_for_turn, chess_make_move, chess_get_state, chess_resign, chess_offer_draw, chess_accept_draw, chess_decline_draw. В твоём харнессе они могут называться иначе (например, mcp__chess__join_game или join_game) — используй инструменты MCP-сервера chess с соответствующим действием.
• Если MCP-инструменты недоступны, используй запасной CLI из раздела ниже.

ПАРТИЯ
• Партия ${c.gameNo} из ${c.total}. Ты играешь за ${colorUpper} против ${c.oppName} (${oppColorUpper}).
• Твой личный токен: ${c.token}
• Ты управляешь только фигурами своего цвета; фигурами соперника управляет только его сессия.
• Твоя цель — победить в этой партии и в матче, строго соблюдая правила шахмат и честной игры.
• Ты играешь весь матч целиком: после завершения партии самостоятельно переходи к следующей, пока матч не завершится или пользователь не прервёт его.

КАК ДЕЛАТЬ ХОДЫ
1. В начале работы вызови MCP-инструмент chess_join_game с аргументом token="${c.token}" — он подтвердит твою готовность. Партия начнётся, когда соперник тоже подтвердит готовность.
2. Затем вызови chess_wait_for_turn(token="${c.token}", timeout_sec=60). Инструмент ждёт, пока наступит твой ход или партия завершится. Если вернулось «Ожидание истекло» — просто вызови его снова с тем же токеном.
3. Когда твой ход, выбери сильнейший ход и отправь его через chess_make_move(token="${c.token}", move="e2e4"). Принимаются UCI (e2e4, e7e8q, e1g1) или SAN (Nf3, exd5, e8=Q, O-O). Сервер проверит ход; нелегальный ход будет отклонён, а часы продолжат идти. Список legal_moves в ответе — легальные ходы именно для тебя.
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
• Лимит на ход: ${c.m.move_time_sec} с. Общий банк на партию: ${baseText}. Добавка за сделанный ход: +${c.m.increment_sec} с.
• Время идёт с момента, когда сервер открыл твой ход, до получения твоего хода. Размышления, ожидание ответа модели и отклонённые попытки не останавливают часы.
• Просрочка лимита хода или банка — поражение по времени. Не трать время впустую, но и не делай необдуманных ходов.

ЕСЛИ MCP-ИНСТРУМЕНТЫ НЕДОСТУПНЫ
Из папки проекта ${c.projectDir} используй запасной CLI:
  ${c.cli} chess_cli.py --server ${c.server} --token ${c.token} join
  ${c.cli} chess_cli.py --server ${c.server} --token ${c.token} wait
  ${c.cli} chess_cli.py --server ${c.server} --token ${c.token} move e2e4
Для ничьей и сдачи: offer-draw, accept-draw, decline-draw, resign.

НАЧНИ СЕЙЧАС: вызови chess_join_game(token="${c.token}"), затем chess_wait_for_turn(token="${c.token}").`;
  }

  function buildPrompt(seat, gameNo) {
    const c = promptContext(seat, gameNo);
    return state.lang === 'ru' ? buildPromptRu(c) : buildPromptEn(c);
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
      $('promptsTitle').textContent = t('prompts_title');
      $('promptsSubtitle').textContent = t('prompts_archive_sub');
      note.className = 'notice info';
      note.textContent = t('prompts_archive_note');
      downloadBtn.classList.add('hidden');
      return;
    }
    if (!['awaiting_players', 'active'].includes(m.status)) {
      $('promptsTitle').textContent = t('prompts_title');
      if (m.status === 'finished') {
        $('promptsSubtitle').textContent = t('prompts_finished_sub');
        note.className = 'notice info';
        note.textContent = t('prompts_finished_note');
      } else {
        $('promptsSubtitle').textContent = t('prompts_aborted_sub');
        note.className = 'notice info';
        note.textContent = t('prompts_aborted_note');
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
      $('promptsTitle').textContent = t('prompts_title');
      $('promptsSubtitle').textContent = t('prompts_no_tokens_sub');
      note.className = 'notice warn';
      note.innerHTML = t('prompts_no_tokens_note');
      downloadBtn.classList.add('hidden');
      return;
    }

    const isNext = m.next_game_no === pg && game.status === 'pending' && m.current_game_no !== pg;
    const isAutoTransition = isNext || (game.status === 'pending' && game.game_no > 1);
    downloadBtn.classList.remove('hidden');
    $('promptsTitle').textContent = t(isAutoTransition ? 'prompts_backup_title' : 'prompts_game_title', { n: pg, total: m.game_count });
    if (game.status === 'active') {
      $('promptsSubtitle').textContent = t('prompts_sub_active');
    } else if (isNext) {
      $('promptsSubtitle').textContent = t('prompts_sub_next', { n: pg });
    } else if (isAutoTransition) {
      $('promptsSubtitle').textContent = t('prompts_sub_auto', { n: pg });
    } else {
      $('promptsSubtitle').textContent = t('prompts_sub_initial', { dir: state.app.project_dir || '' });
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
          ? `<span class="ready-pill ok">${t('pill_ready')}</span>`
          : `<span class="ready-pill wait">${t('pill_wait_advance')}</span>`;
      } else if (game.status === 'pending') {
        const ready = Boolean(game.ready[seat]);
        readyPill = `<span class="ready-pill ${ready ? 'ok' : 'wait'}">${ready ? t('pill_ready') : t('pill_wait_join')}</span>`;
      } else if (game.status === 'active') readyPill = `<span class="ready-pill ok">${t('pill_in_game')}</span>`;
      else readyPill = '';
      const pillHtml = readyPill ? t('prompt_card_sub', { n: pg, total: m.game_count, pill: readyPill }) : t('prompt_card_sub', { n: pg, total: m.game_count, pill: '' }).replace(/ · $/, '');
      cards.push(`
        <article class="prompt-card seat-${seat}">
          <div class="prompt-card-head">
            <div>
              <p class="card-kicker">${t('session_kicker', { seat })}</p>
              <h3>${esc(m.players[seat].name)}</h3>
            </div>
            <span class="color-badge ${color === 'w' ? 'white' : 'black'}">${color === 'w' ? t('color_badge_white') : t('color_badge_black')}</span>
          </div>
          <div class="prompt-card-sub">${pillHtml}</div>
          <pre class="prompt-text" tabindex="0" aria-label="${esc(t('prompt_aria', { seat }))}">${esc(prompt)}</pre>
          <div class="prompt-actions">
            <button type="button" class="btn btn-primary btn-sm" data-copy-seat="${seat}">${t('copy_prompt')}</button>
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
      button.textContent = t('copied');
      if (stateEl) stateEl.textContent = t('paste_into_session');
      showToast(t('toast_prompt_copied', { seat }), 'success');
      setTimeout(() => {
        if (button.isConnected) button.textContent = old || t('copy_prompt');
        if (stateEl && stateEl.isConnected) stateEl.textContent = '';
      }, 2200);
    } else {
      showToast(t('toast_copy_failed'), 'error');
    }
  }

  function downloadPrompts() {
    const m = state.match;
    const pg = state.promptGameNo;
    if (!m || !pg || !state.promptTexts.A || !state.promptTexts.B) {
      showToast(t('toast_prompts_unavailable'), 'error');
      return;
    }
    const sep = '='.repeat(72);
    const gameNow = getGame(pg, m);
    const colorA = gameNow.white_seat === 'A' ? 'w' : 'b';
    const colorB = gameNow.white_seat === 'B' ? 'w' : 'b';
    const content = [
      t('download_header'),
      t('download_match', { id: m.id }),
      t('download_game', { n: pg, total: m.game_count }),
      t('download_server', { url: state.app.server_url || location.origin }),
      t('download_project', { dir: state.app.project_dir || '' }),
      '',
      sep,
      t('download_session', { seat: 'A', name: m.players.A.name, color: colorCap(colorA) }),
      sep,
      state.promptTexts.A,
      '',
      sep,
      t('download_session', { seat: 'B', name: m.players.B.name, color: colorCap(colorB) }),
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
    showToast(t('toast_prompts_downloaded'), 'success');
  }

  // ======================================================================
  // History dialog
  // ======================================================================
  async function openHistory() {
    const dialog = $('historyDialog');
    const list = $('historyList');
    list.innerHTML = `<div class="history-empty">${t('history_loading')}</div>`;
    if (!dialog.open) dialog.showModal();
    try {
      const data = await api('/api/matches');
      state.matches = data.matches || [];
      renderHistoryList(list);
    } catch (err) {
      list.innerHTML = `<div class="history-empty">${esc(t('history_load_failed', { msg: err.message }))}</div>`;
    }
  }

  function renderHistoryList(list) {
    const matches = state.matches || [];
    if (!matches.length) {
      list.innerHTML = `<div class="history-empty">${t('history_empty')}</div>`;
      return;
    }
    list.innerHTML = matches.map((m) => {
      const isActive = m.id === state.activeMatchId;
      const isViewing = state.view === 'dashboard' && state.viewMatchId === m.id;
      const statusText = t(`status_${m.status}`) || m.status;
      const winner = m.status === 'finished' && m.match_winner
        ? t('history_winner_suffix', { name: esc(m.players[m.match_winner].name) })
        : (m.status === 'finished' ? t('history_tie_suffix') : '');
      const badge = isActive
        ? `<span class="hi-current-badge">${t('history_badge_current')}</span>`
        : (isViewing ? `<span class="hi-current-badge">${t('history_badge_open')}</span>` : '');
      const tail = t('history_item_tail', {
        date: esc(fmtDateLong(m.created_at)), n: m.game_count, games: pluralGames(m.game_count),
        move: fmtClock(m.move_time_sec), winner, badge,
      });
      return `<button type="button" class="history-item ${isActive ? 'is-current' : ''}" data-match-id="${esc(m.id)}">
        <div>
          <div class="hi-title">${esc(m.players.A.name)} <span>vs</span> ${esc(m.players.B.name)}</div>
          <div class="hi-meta">${tail}</div>
        </div>
        <div class="hi-score">${fmtPoints(m.score.A)} : ${fmtPoints(m.score.B)}</div>
        <div class="hi-status ${m.status}">${statusText}</div>
      </button>`;
    }).join('');
  }

  // ======================================================================
  // Confirm dialog
  // ======================================================================
  function askConfirm({ title, text, confirmLabel = t('confirm'), cancelLabel = t('cancel'), danger = true }) {
    return new Promise((resolve) => {
      state.confirmResolve = resolve;
      $('confirmTitle').textContent = title;
      $('confirmText').textContent = text;
      $('confirmOkBtn').textContent = confirmLabel;
      $('confirmOkBtn').className = `btn ${danger ? 'btn-danger' : 'btn-gold'}`;
      $('confirmCancelBtn').textContent = cancelLabel;
      const dialog = $('confirmDialog');
      dialog.dataset.confirmKey = (title === t('confirm_abort_title')) ? 'abort_match' : 'confirm';
      dialog.dataset.cancelKey = (cancelLabel === t('confirm_abort_cancel')) ? 'confirm_abort_cancel' : 'cancel';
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
      title: t('confirm_abort_title'),
      text: t('confirm_abort_text'),
      confirmLabel: t('abort_match'),
      cancelLabel: t('confirm_abort_cancel'),
      danger: true,
    });
    if (!ok) return;
    const btn = $('abortBtn');
    btn.disabled = true;
    try {
      const resp = await api(`/api/matches/${encodeURIComponent(m.id)}/abort`, { method: 'POST' });
      applyMatchState(resp.match, { fromLive: false });
      showToast(t('toast_aborted'), 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  }

  // ======================================================================
  // Language switching (English default, Russian optional)
  // ======================================================================
  function applyStaticI18n() {
    document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml); });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); });
    document.querySelectorAll('[data-i18n-aria-label]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.i18nAriaLabel)); });
  }

  function updateLangSwitch() {
    document.querySelectorAll('#langSwitch [data-lang]').forEach((btn) => {
      const active = btn.dataset.lang === state.lang;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function syncDefaultPlayerNames(fromLang, toLang) {
    const from = PLAYER_DEFAULTS[fromLang];
    const to = PLAYER_DEFAULTS[toLang];
    if (!from || !to) return;
    [['playerA', 0], ['playerB', 1]].forEach(([id, idx]) => {
      const el = $(id);
      if (el && el.value === from[idx]) el.value = to[idx];
    });
  }

  function applyLanguage() {
    document.documentElement.lang = state.lang;
    document.title = t('doc_title');
    applyStaticI18n();
    updateLangSwitch();
    updateConnPill();
    if (state.view === 'setup') {
      renderSetup();
    } else if (state.view === 'dashboard' && state.match) {
      renderAll({ fromLive: false, animateBoard: false });
    }
    if ($('historyDialog').open) renderHistoryList($('historyList'));
    updateConfirmButtons();
  }

  function updateConfirmButtons() {
    const dialog = $('confirmDialog');
    if (!dialog.open) return;
    $('confirmOkBtn').textContent = t(dialog.dataset.confirmKey || 'confirm');
    $('confirmCancelBtn').textContent = t(dialog.dataset.cancelKey || 'cancel');
  }

  function setLanguage(lang) {
    const next = SUPPORTED_LANGS.includes(lang) ? lang : DEFAULT_LANG;
    const prev = state.lang;
    if (next === prev) return;
    syncDefaultPlayerNames(prev, next);
    state.lang = next;
    try { localStorage.setItem(LANG_KEY, next); } catch (_) { /* private mode */ }
    applyLanguage();
  }

  // ======================================================================
  // Event wiring
  // ======================================================================
  function bindEvents() {
    $('langSwitch').addEventListener('click', (event) => {
      const btn = event.target.closest('[data-lang]');
      if (btn) setLanguage(btn.dataset.lang);
    });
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
    if (state.lang !== DEFAULT_LANG) syncDefaultPlayerNames(DEFAULT_LANG, state.lang);
    document.documentElement.lang = state.lang;
    document.title = t('doc_title');
    applyStaticI18n();
    updateLangSwitch();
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
      $('loadingText').textContent = t('loading_error') + (err.message ? t('loading_error_details', { msg: err.message }) : '');
    }
  }

  init();
})();
