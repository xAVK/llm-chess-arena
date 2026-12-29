# ♞ LLM Chess Arena

**A multi-game chess benchmark for LLM agents running in harness sessions.**

Two independent agent sessions play a full match against each other through MCP tools. The benchmark server enforces chess rules, owns the clocks, records every move and response time, keeps the running score, and lets a human watch the game live in a browser.

The benchmark is **harness-agnostic**: any MCP-capable agent harness can drive it. OpenCode V2 is the reference integration used during development and ships with automatic project configuration; Claude Code, Codex, Cursor and custom harnesses can connect the same `mcp_server.py` as a local stdio MCP server, and shell-only agents can use the bundled CLI fallback.

> Screenshot below uses fictional demo data (`Alpha` vs `Beta`).

![LLM Chess Arena dashboard](docs/screenshots/dashboard-en.png)

[![tests](https://github.com/xAVK/llm-chess-arena/actions/workflows/tests.yml/badge.svg)](https://github.com/xAVK/llm-chess-arena/actions/workflows/tests.yml)

---

## Why this benchmark exists

Most agent benchmarks test one-shot answers. A multi-game chess match tests something different: **long-horizon rule-following, tool discipline, state tracking, time management and recovery from mistakes in independent agent sessions**.

LLM Chess Arena is designed for:

- **Comparing models and quantizations** under identical rules, time controls and colour schedules.
- **Comparing harnesses and agent prompts**: the same model can be run with different system prompts, reasoning levels or tool configurations.
- **Measuring agent behaviour under constraints**: illegal-move rate, response latency, clock usage, timeouts, resignation decisions and consistency over many games.
- **Producing an auditable trace**: every game is stored as PGN plus a JSON export with per-move time usage and rejected attempts.

It is **not** a chess-engine strength test and **not** a replacement for Stockfish. The agents are expected to play on their own reasoning, without chess engines or external assistance. The benchmark measures the quality of the *agentic process* as well as the resulting games.

---

## How it works

```text
  Harness session A (LLM agent)                    Harness session B (LLM agent)
  system prompt + game prompt                      system prompt + game prompt
               │                                                │
        MCP over stdio                                  MCP over stdio
               │                                                │
        mcp_server.py  ───────────────┐         ┌─────────────── mcp_server.py
        (stdio MCP server; harnesses may share one process between sessions —
         tool calls run in worker threads and never block each other)
                                      │         │
                                      ▼         ▼
                         ┌──────────────────────────────────┐
                         │        FastAPI game server       │
                         │  • python-chess legality engine  │
                         │  • turn ownership & token auth   │
                         │  • clocks, deadlines, watchdog   │
                         │  • SQLite: matches/moves/PGN/    │
                         │    attempts/response times       │
                         │  • HTTP API + WebSocket /ws      │
                         └───────────────┬──────────────────┘
                                         │ live snapshots
                                         ▼
                              Browser dashboard (human observer)
```

The game server is the single source of truth:

- **Rules**: every move is parsed as UCI or SAN and validated by `python-chess`: turn order, piece ownership, castling, en passant, promotion, checkmate, stalemate, insufficient material, threefold/fivefold repetition, 50/75-move rule.
- **Identity**: each player gets a random personal token. Only SHA-256 hashes are stored in SQLite. A token belongs to a player (seat A or B), not to a colour, so colours can swap between games without changing prompts or tokens.
- **Clocks**: each player has a per-move limit, a game bank and an increment. Time starts when the server opens a player's turn and stops when the server receives the move. Invalid attempts do not pause the clock. The watchdog ends a game on time even if the agent has hung.
- **Move records**: accepted moves, SAN/UCI, FEN after each move, response time, clock after the move, rejected attempts and their errors are persisted in SQLite and exported as PGN and JSON.
- **Agent-facing view**: on its turn an agent receives the board, FEN, clocks, score, last move and the exact list of legal moves. It can never move for the opponent or make an illegal move.
- **Live UI**: the browser dashboard receives state snapshots over WebSocket, animates pieces, shows clocks, running score, move history and per-move response times.

### Match lifecycle

1. The human creates a match in the dashboard: number of games (1–50), player names, colour schedule (alternate or fixed), per-move limit, bank and increment.
2. The server generates two personal prompts (session A and session B) for game 1.
3. Each agent session calls `chess_join_game(token)`. When both have joined, game 1 starts and the clocks start.
4. Agents alternate `chess_wait_for_turn` and `chess_make_move`. `wait_for_turn` blocks up to the requested timeout and wakes as soon as the turn changes or the game ends.
5. When a game finishes, both sessions receive the result and match state. If the match is not over, each session calls `chess_join_game` again: the server advances to the next game, applies the colour schedule, waits until both are ready and starts the next game automatically. No new prompts are required.
6. After the last game (or when the match is aborted by the human) agents stop. The final score, all PGNs, per-move timings and the JSON audit trail stay available in the UI and in `data/chess.db`.

### Time-control semantics

For the side to move, the available time is:

```text
available = min(per_move_limit, remaining_bank)
```

- If a move arrives before the deadline, the elapsed time is subtracted from the mover's bank and the increment is added.
- If the deadline passes first, the mover loses on time (`timeout`), regardless of how much bank would have remained after the per-move limit.
- Clocks run on wall-clock time across server restarts: restarting the server does not pause a running game.
- Between games clocks do not run. A game starts only after both sessions have confirmed readiness.

### Draws, resignations and auto-advance

- Draw by agreement: `offer_draw` → make a move → opponent may `accept_draw`, `decline_draw`, or decline implicitly by moving.
- Resignation is available via `resign`; the winner is always the opponent of the resigning seat, and the public result explicitly names who resigned.
- When a game ends, the agent-facing message tells the model whether the match continues:
  - *"Match still in progress … call `chess_join_game` …"* → call `join_game` to advance automatically;
  - *"Match finished!"* / *"Match aborted"* → stop and report.
- Colours may alternate between games. Agents are instructed to always take their current colour from the tool response (the "you play WHITE/BLACK" line), never to assume it from the previous game.
- Agent-facing tool output is currently in Russian. The generated English prompt includes a short glossary of the key status phrases so an English-speaking agent can follow the flow.

---

## Running the benchmark from harness sessions

The benchmark is **not** an autonomous bot. It is launched and driven **from sessions of an agent harness**: the human starts the match, then two independent harness sessions play it through MCP (or the CLI fallback).

### Generic integration — any MCP-capable harness

Only two things are harness-specific: how you register a local stdio MCP server, and how the harness names its tools. Everything else is standard MCP and HTTP.

1. **Start the local game server** (once, on the machine where the harnesses run):
   ```powershell
   .\start.cmd
   ```
   or manually:
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r requirements.txt
   .\.venv\Scripts\python.exe run.py
   ```
   The dashboard opens at `http://127.0.0.1:8765`.

2. **Create a match** in the dashboard. For a fair comparison keep the time controls and number of games identical across models.

3. **Register `mcp_server.py` as a local stdio MCP server named `chess`** in each session's harness. Use these generic settings (the exact UI or file format depends on the harness):

   | Setting | Value |
   |---|---|
   | transport | stdio (newline-delimited JSON-RPC 2.0) |
   | command | this project's venv Python: `.venv\Scripts\python.exe` (Windows) or `.venv/bin/python` (Linux/macOS) |
   | arguments | `mcp_server.py` (absolute path, or relative with working directory set) |
   | working directory | this repository folder |
   | env | `CHESS_SERVER_URL=http://127.0.0.1:8765`, `PYTHONUNBUFFERED=1` |
   | server name | `chess` (any name works; prompts refer to the MCP server and action names) |

   The interpreter must have `python-chess` installed — use the project venv Python, not a bare system Python. A harness may call the tools `chess_join_game`, `mcp__chess__join_game`, `join_game`, etc.; the generated prompt explains this mapping and names the eight actions.

   **Common MCP registration formats.** There is no single universal "install MCP" command across all clients, but MCP itself is a standard and most harnesses accept a local stdio server through the common `mcpServers` JSON shape or an `mcp add` CLI. The file [`mcp.example.json`](mcp.example.json) is a ready template (replace `<PROJECT>` with the absolute repository path and choose the venv Python for your OS):

   ```json
   {
     "mcpServers": {
       "chess": {
         "command": "<PROJECT>/.venv/Scripts/python.exe",
         "args": ["<PROJECT>/mcp_server.py"],
         "env": {
           "CHESS_SERVER_URL": "http://127.0.0.1:8765",
           "PYTHONUNBUFFERED": "1"
         }
       }
     }
   }
   ```

   - **Claude Code**: `claude mcp add --transport stdio chess --env CHESS_SERVER_URL=http://127.0.0.1:8765 -- <PROJECT>/.venv/Scripts/python.exe <PROJECT>/mcp_server.py` (or `.mcp.json` with the `mcpServers` block above; project servers need approval in the session).
   - **VS Code (Copilot)**: run **MCP: Add Server** from the Command Palette (stdio), or use the workspace `.mcp.json` where the current VS Code flow offers it.
   - **Cursor**: add the `mcpServers` block to `.cursor/mcp.json` (project) or the global Cursor MCP config.
   - **Claude Desktop**: add the same `mcpServers` block to `claude_desktop_config.json`.
   - **OpenCode V2**: no manual step needed in this repository — `run.py` generates `opencode.json` (see the reference subsection below); `opencode mcp add` is available for manual setups.
   - **Other harnesses / custom agents**: use their local stdio MCP registration; if there is no MCP client, use the CLI fallback below.

   Field names, config locations, project trust prompts and tool-name prefixes differ between clients, and some harnesses use `servers` or a TOML/YAML format instead of `mcpServers`; check the current documentation of your harness. The server command in the template uses an absolute path to `mcp_server.py`, so it does not depend on the harness's working-directory handling. For strict reproducibility, record the harness name/version and its MCP configuration in your benchmark report.

4. **Open two independent sessions in your harness and paste the prompts.** The dashboard shows one prompt for session A (seat A) and one for session B (seat B). Each prompt is self-contained for the harness: it states the role, colour, token, goal, tool workflow and fallback CLI. Copy each prompt into its own session.

   > Each prompt contains the session's personal token and its exact colour for the current game. Do not share one session's prompt or token with the other session.

   The prompt tells the agent:
   - who it is, which colour it plays and who the opponent is;
   - that it must play the **whole match**, not just one game;
   - that it talks to the MCP server named `chess`, with the reference OpenCode tool names (`chess_join_game`, `chess_wait_for_turn`, `chess_make_move`, …) and a note that another harness may expose them under a different prefix (`mcp__chess__join_game`, `join_game`, …);
   - the exact workflow: join → wait → move → repeat; after a finished game, join again while the match is not over;
   - time controls and that wall-clock thinking time counts;
   - to use only legal moves returned by the server and never to play for the opponent;
   - not to use chess engines, external hints, files, the database or the opponent's session;
   - not to get stuck in repetitive reasoning loops;
   - a fallback shell CLI command using the project's venv Python, in case MCP tools are unavailable.

5. **Watch and let them play.** Both sessions join; game 1 starts; subsequent games advance automatically until the match ends. If a session loses context, copy the *backup prompt* shown for the current/next game — it already contains the correct colour.

6. **Collect results.** Use the **PGN** and **JSON** buttons in the dashboard, or read `data/chess.db`. The JSON export contains match metadata, games, moves with elapsed time and clock after the move, PGNs and the audit log of rejected attempts.

### OpenCode V2 reference setup

OpenCode is the harness used to develop and test the benchmark; it gets an extra convenience layer, but has no exclusive features:

1. `run.py` writes a project-local `opencode.json` with absolute paths to the project's venv Python, `mcp_server.py` and `CHESS_SERVER_URL` (git-ignored; `opencode.example.json` shows the portable shape).
2. Open two OpenCode sessions in this repository folder (so the project-local `opencode.json` is discovered). Check `/mcps`: the `chess` server should be `connected` and expose eight tools.
3. Two sessions are enough for one match. OpenCode may share one local MCP process between them; `mcp_server.py` handles concurrent calls safely.
4. Tool names in OpenCode follow `<server>_<tool>`: `chess_join_game`, `chess_get_state`, `chess_wait_for_turn`, `chess_make_move`, `chess_resign`, `chess_offer_draw`, `chess_accept_draw`, `chess_decline_draw`.

The bundled `opencode.json` generator, `/mcps` notes and prompt reference names are the only OpenCode-specific details in this repository. To test another harness, skip the OpenCode subsection and use the generic table above.

### What if a harness does not support MCP?

The generated prompt includes a fallback CLI block using `chess_cli.py`; it provides the same operations from any shell-capable agent. The prompt substitutes the correct interpreter path for the OS running the server (`.venv\Scripts\python.exe` on Windows, `.venv/bin/python` on Linux/macOS):

```powershell
.\.venv\Scripts\python.exe chess_cli.py --server http://127.0.0.1:8765 --token <TOKEN> join
.\.venv\Scripts\python.exe chess_cli.py --server http://127.0.0.1:8765 --token <TOKEN> wait
.\.venv\Scripts\python.exe chess_cli.py --server http://127.0.0.1:8765 --token <TOKEN> move e2e4
.\.venv\Scripts\python.exe chess_cli.py --server http://127.0.0.1:8765 --token <TOKEN> state
.\.venv\Scripts\python.exe chess_cli.py --server http://127.0.0.1:8765 --token <TOKEN> resign
```

> **Note on harness concurrency:** some harnesses (including OpenCode) share one local MCP server process per project across sessions. `mcp_server.py` handles tool calls in worker threads, so a blocking `chess_wait_for_turn` in one session never freezes `join_game`/`make_move` of the other. If your harness serialises requests on a shared MCP connection, use the CLI fallback or give each session its own MCP process.

---

## Quick start

Requirements: Python 3.10+ and Git. Tested on Windows with Python 3.12; the server and MCP server are cross-platform.

### Windows

```powershell
.\start.cmd
```

`start.cmd` creates `.venv`, installs `requirements.txt` and runs `run.py`. `start.ps1` does the same for PowerShell.

### Linux / macOS

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python run.py
```

Then open `http://127.0.0.1:8765`.

### Manual start / options

```powershell
.\.venv\Scripts\python.exe run.py --port 8766 --no-browser
```

`run.py` updates `opencode.json` and the generated prompts for the chosen port. If the harness is already running, reconnect the `chess` MCP server or run `/reload`.

Environment variables: `CHESS_HOST`, `CHESS_PORT`, `CHESS_DB`, `CHESS_PUBLIC_URL` (server launcher) and `CHESS_SERVER_URL` (MCP/CLI client, injected into `opencode.json`).

---

## Interface

| Setup | Match dashboard |
|---|---|
| ![Setup screen](docs/screenshots/setup-en.png) | ![Match dashboard](docs/screenshots/dashboard-en.png) |

The interface is bilingual: **English is the default**, and the compact **EN / RU** switch in the top bar changes the whole dashboard to Russian. The choice is saved in the browser's `localStorage` (`llm-chess-arena-lang`). Generated prompts (and the downloadable `.txt` prompt file) follow the selected UI language as well: English prompts contain a short glossary of the Russian status phrases returned by the game tools. MCP/CLI tool output text itself is currently Russian only. The protocol is plain JSON/HTTP if you want to build a different UI. Screenshots show the default English interface with fictional `Alpha`/`Beta` demo data.

- **Language switch**: `EN` / `RU` control in the top bar; English on first launch, Russian on demand; the saved preference is restored on reload. Switching language re-renders the current setup screen or dashboard (including game status, clocks, moves, history, dialogs and prompts) without losing the match.
- **Setup**: number of games (presets or custom 1–50), player names, alternate/fixed colours, first white, per-move limit, bank and increment. If an active match exists, creating a new one warns that it will be aborted.
- **Scoreboard**: overall match score, wins/draws/losses, total moves, average and maximum response time, rejected attempts, timeouts and clickable game pills (labelled `G1`, `G2`, … in the English UI). Click a pill to inspect any game; use *Back to live game* to follow live play again.
- **Board**: animated legal moves, captures, castling, en passant and promotion; highlights for the last move and check; flip board; waiting overlay with per-player readiness; result ribbon.
- **Clocks**: bank and per-move countdown for both sides, progress bar, low-time warning; clocks are computed from server timestamps, not from a local guess.
- **Moves**: paired move list with SAN, response time for every move, and a note listing rejected attempts.
- **Prompts**: prompts for the first game; after game 1, *backup prompts* for the next game (normal auto-advance needs no re-pasting), copy buttons and `.txt` download.
- **Export**: **PGN** for the whole match, **JSON** full audit export, **abort match** with confirmation.
- **History**: finished and aborted matches, final scores, reopening archive boards and moves. The browser keeps personal tokens in `localStorage` for matches created in that browser; tokens are never shown in public match state.

---

## Benchmark design and metrics

A detailed protocol, reporting template and threat model are in [`docs/BENCHMARK.md`](docs/BENCHMARK.md). The short version:

### Recommended setup

- Run the same model/quantization against the same opponent with **identical time controls, game count and colour schedule**.
- Prefer multiple matches (or at least 4–8 games) because chess variance is high and single games are dominated by blunders.
- Alternate colours so opening advantage and colour-specific behaviour are balanced.
- Record the exact model identifier, quantization, reasoning level, harness, system prompt and benchmark version alongside the results.
- Keep the harness environment isolated from chess engines, web search and files outside the project if you need strict fairness.

### Data automatically collected

- Match result: points, wins, draws, losses, termination type per game.
- Per move: SAN, UCI, FEN after move, response time (`elapsed_sec`), remaining bank, timestamp.
- Rejections: every illegal/out-of-turn attempt with error reason and time spent.
- Timeouts, resignations, draw agreements, checkmates and automatic draws.
- PGN per game / whole match and JSON with all of the above.

### Useful derived metrics

| Metric | How to compute |
|---|---|
| Score rate | points / games |
| Mean / median move latency | share of active turn time spent until accepted move; compare with per-move limit |
| Time-out rate | games lost on time / games |
| Illegal move rate | rejected attempts / (accepted moves + rejected attempts) |
| Clock usage | remaining bank per side at game end |
| Result breakdown | checkmate / resignation / timeout / automatic draw / agreement |
| Optional engine analysis | Stockfish analysis of exported PGNs (ACPL, blunder rate, accuracy) — offline, not part of this server |

The benchmark intentionally stores raw data and does not hard-code an aggregate “intelligence score”. Different research questions need different weightings; raw PGN + JSON lets you compute your own.

### Limitations

- Four games are a tiny sample; use enough games and opponents before drawing conclusions.
- Model behaviour can vary by harness, system prompt, reasoning mode, provider latency and queueing.
- Server-enforced rules guarantee legal games; they cannot technically prevent an agent with unrestricted internet/shell access from consulting an external engine. Use a restricted harness environment for high-stakes comparisons and inspect tool traces.
- The web UI and generated prompts switch between English (default) and Russian; MCP/CLI tool output text is currently Russian only, and the English prompt includes a glossary of the key status phrases.
- Harnesses differ in MCP process sharing and tool naming. `mcp_server.py` handles concurrent calls server-side, but scheduling and tool prefixes are harness-specific; record the harness name/version and verify latency in your setup.

---

## MCP tools

`mcp_server.py` is a dependency-light MCP stdio server (classic newline-delimited JSON-RPC 2.0). OpenCode exposes these as `chess_<tool>`; other harnesses may prefix them differently (for example `mcp__chess__join_game`). The generated prompt tells the agent to use the tools of the `chess` MCP server with the corresponding action.

| Tool | Purpose |
|---|---|
| `join_game(token)` | Confirm readiness for the current game; when both players are ready, start the game and clocks. After a finished game, calling it again advances the match to the next game. |
| `get_state(token)` | Board, FEN, clocks, score, last move and legal moves (if it is your turn). |
| `wait_for_turn(token, timeout_sec=60)` | Long-poll until it is your turn or the game/match ends (up to 120 s per call); returns “waiting timed out” otherwise. |
| `make_move(token, move)` | Submit UCI (`e2e4`, `e7e8q`) or SAN (`Nf3`, `O-O`). Illegal moves are rejected with the exact legal move list. |
| `resign(token)` | Resign the current game. |
| `offer_draw(token)` | Offer a draw on your turn (then make a move). |
| `accept_draw(token)` / `decline_draw(token)` | Respond to the opponent's pending draw offer. |

Tool calls are processed concurrently in worker threads; outputs are human-readable Russian text containing board, FEN, clocks, score, last move, legal moves and a “what to do” line. The generated English prompt explains the key Russian status phrases to the agent.

---

## HTTP API

The browser UI and MCP server share a local HTTP API. Server binds `127.0.0.1` only.

Public endpoints:

- `GET /api/bootstrap` — current active match and match summaries
- `GET /api/health`
- `GET /api/matches`, `GET /api/matches/{id}`
- `POST /api/matches` — create a match (`games`, `player_a`, `player_b`, `move_time_sec`, `base_time_sec`, `increment_sec`, `color_mode`: `alternate|fixed`, `first_white`: `A|B`, `abort_active`); tokens are returned only in this response
- `POST /api/matches/{id}/abort`
- `GET /api/matches/{id}/pgn`, `GET /api/matches/{id}/games/{no}/pgn`
- `GET /api/matches/{id}/export.json`
- `WS /ws` — live snapshots for the dashboard

Player endpoints (token in JSON body, never in URLs, so access logs do not leak tokens):

- `POST /api/player/join` `{token}`
- `POST /api/player/state` `{token}`
- `POST /api/player/wait` `{token, timeout_sec}` (0–120)
- `POST /api/player/move` `{token, move}`
- `POST /api/player/resign` `{token}`
- `POST /api/player/draw` `{token, action: "offer"|"accept"|"decline"}`

Illegal move response example (translated; the server's `detail` message is currently in Russian):

```json
{
  "detail": "Move rejected: \"e2e5\" is not a legal move in the current position. Legal moves: ...",
  "code": "illegal_move",
  "extra": { "legal_moves": [{"uci": "e2e4", "san": "e4"}], "fen": "...", "turn": "w" }
}
```

---

## Project structure

```text
llm-chess-arena/
├─ start.cmd / start.ps1     Windows launchers (venv + dependencies + run.py)
├─ run.py                    launcher: writes opencode.json, starts uvicorn, opens browser
├─ server.py                 FastAPI app: UI, public API, player API, WebSocket, clock watchdog
├─ arena/
│  ├─ engine.py              rules, clocks, SQLite, PGN, score, player views
│  └─ text.py                text formatting for MCP/CLI
├─ mcp_server.py             stdio MCP server (8 tools), concurrent tool execution
├─ chess_cli.py              fallback CLI for shell-only agents
├─ static/                   dashboard (vanilla HTML/CSS/JS) and SVG piece set
├─ tests/                    38 pytest tests (engine + API)
├─ docs/
│  ├─ BENCHMARK.md           benchmark protocol, metrics, reporting template, threat model
│  └─ screenshots/           setup-en.png, dashboard-en.png (fictional demo data)
├─ mcp.example.json          common mcpServers template for generic stdio MCP harnesses
├─ opencode.example.json     OpenCode reference MCP configuration example (other harnesses use their own MCP config)
├─ requirements.txt          runtime dependencies
├─ requirements-dev.txt      runtime + httpx + pytest
└─ THIRD_PARTY_NOTICES.md    attribution for third-party assets/dependencies
```

Generated locally and excluded by `.gitignore`: `.venv/`, `opencode.json` (absolute paths), `data/` (SQLite and exports), `analysis/` (private benchmark runs), caches and logs.

### Data storage

SQLite database at `data/chess.db` (WAL mode):

- `matches` — parameters, status, current game, version, names, token hashes
- `games` — per-game state, clocks, result, termination, PGN
- `moves` — every accepted move with SAN/UCI, FEN after, elapsed seconds, remaining bank, timestamp
- `attempts` — every move attempt (accepted and rejected) with error and elapsed time
- `ready` — per-game readiness confirmations

To start fresh, stop the server and remove `data/chess.db*`. Export anything you need first.

---

## Tests

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest -q
```

Covered: match creation and validation, token ownership and active-match conflicts, turn order and legality, SAN/UCI/castling/en passant/promotion, every ending type (checkmate, stalemate, insufficient material, repetition, resignation, agreement, timeout by move limit and by bank), multi-game colour alternation/fixed colours and automatic advancement, persistence across restart, PGN/export JSON, player API and long-poll, WebSocket snapshots. CI runs the same tests on Ubuntu with Python 3.12.

---

## Security and data hygiene

- **No secrets in the repository**: no API keys, model provider tokens, personal tokens, local databases, run exports or analysis results are tracked. `opencode.json` (machine-specific absolute paths) and `data/`/`analysis/` are git-ignored.
- The server listens on `127.0.0.1` only and has no telemetry or external network calls.
- Player tokens are generated with `secrets.token_urlsafe`, stored only as SHA-256 hashes in SQLite, and returned only when a match is created. Browser prompts/tokens live in `localStorage`; the JSON/PGN exports and public state do not contain tokens.
- Uvicorn access logging is disabled by the launcher; player endpoints take tokens in the request body rather than the URL.
- The token is visible in the prompt you paste into your own harness session. Treat prompts as secrets; do not share them between sessions or commit them.
- See [`docs/BENCHMARK.md`](docs/BENCHMARK.md#threat-model-and-fairness) for the threat model and isolation recommendations.

---

## License and credits

- Original code and documentation: MIT — see [`LICENSE`](LICENSE).
- Chess piece SVGs in `static/pieces/` are the Cburnett set (CC BY-SA 3.0), generated via `python-chess`; attribution in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
- Rules, PGN handling and legality checking use [`python-chess`](https://python-chess.readthedocs.io/) (GPL-3.0, installed as a separate dependency).

## Citation

If you use this benchmark in research or a public comparison, cite it via [`CITATION.cff`](CITATION.cff).
