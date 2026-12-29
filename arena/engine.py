"""Core game engine for LLM Chess Arena.

Everything that changes the state of a match goes through :class:`Arena`.
The class owns the SQLite database, validates chess moves with python-chess,
runs the chess clocks and produces JSON-friendly views for the web UI and for
the MCP / CLI players.
"""
from __future__ import annotations

import hashlib
import re
import secrets
import sqlite3
import threading
import time
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

import chess
import chess.pgn

SEATS = ("A", "B")
START_FEN = chess.STARTING_FEN
COLOR_RU = {"w": "белые", "b": "чёрные"}
TERMINATION_RU = {
    "checkmate": "мат",
    "stalemate": "пат",
    "insufficient_material": "недостаточно материала",
    "threefold_repetition": "троекратное повторение позиции",
    "fivefold_repetition": "пятикратное повторение позиции",
    "fifty_moves": "правило 50 ходов",
    "seventyfive_moves": "правило 75 ходов",
    "timeout": "просрочено время",
    "resignation": "сдача",
    "agreement": "ничья по соглашению сторон",
    "aborted": "матч прерван пользователем",
    "variant": "правило варианта",
}

OUTCOME_TERMINATIONS = {
    getattr(chess.Termination, name): value
    for name, value in (
        ("CHECKMATE", "checkmate"),
        ("STALEMATE", "stalemate"),
        ("INSUFFICIENT_MATERIAL", "insufficient_material"),
        ("SEVENTYFIVE_MOVES", "seventyfive_moves"),
        ("FIVEFOLD_REPETITION", "fivefold_repetition"),
        ("FIFTY_MOVES", "fifty_moves"),
        ("THREEFOLD_REPETITION", "threefold_repetition"),
        ("VARIANT_WIN", "variant"),
        ("VARIANT_LOSS", "variant"),
        ("VARIANT_DRAW", "variant"),
    )
    if hasattr(chess.Termination, name)
}

PGN_TERMINATION = {
    "checkmate": "normal",
    "stalemate": "normal",
    "insufficient_material": "normal",
    "threefold_repetition": "normal",
    "fivefold_repetition": "normal",
    "fifty_moves": "normal",
    "seventyfive_moves": "normal",
    "resignation": "normal",
    "agreement": "normal",
    "timeout": "time forfeit",
    "aborted": "abandoned",
}


class ArenaError(Exception):
    """A user-facing error with an HTTP status, a machine code and optional data."""

    def __init__(
        self,
        message: str,
        status_code: int = 400,
        code: str = "error",
        extra: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code
        self.extra = extra or {}


def other_seat(seat: str) -> str:
    return "B" if seat == "A" else "A"


def seat_color(seat: str, game: dict[str, Any]) -> str:
    return "w" if game["white_seat"] == seat else "b"


def fmt_points(points: float) -> str:
    whole = int(points)
    if abs(points - whole - 0.5) < 1e-9:
        return ("½" if whole == 0 else str(whole)) + "½"
    return str(whole)


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _clean_name(value: Any, label: str) -> str:
    if not isinstance(value, str):
        raise ArenaError(f"{label}: имя должно быть строкой.", 422, "validation_error")
    name = re.sub(r"\s+", " ", value).strip()
    if not name:
        raise ArenaError(f"{label}: укажите имя игрока.", 422, "validation_error")
    if len(name) > 40:
        raise ArenaError(f"{label}: имя не должно быть длиннее 40 символов.", 422, "validation_error")
    if any(ord(ch) < 32 for ch in name):
        raise ArenaError(f"{label}: имя содержит недопустимые символы.", 422, "validation_error")
    return name


def _int_in_range(value: Any, label: str, low: int, high: int) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ArenaError(f"{label}: ожидается целое число.", 422, "validation_error")
    if isinstance(value, float) and not value.is_integer():
        raise ArenaError(f"{label}: ожидается целое число.", 422, "validation_error")
    value = int(value)
    if value < low or value > high:
        raise ArenaError(f"{label}: допустимое значение от {low} до {high}.", 422, "validation_error")
    return value


def hms(seconds: float) -> str:
    seconds = max(0.0, float(seconds))
    total_ms = int(round(seconds * 10))
    tenths = total_ms % 10
    total_sec = total_ms // 10
    hours = total_sec // 3600
    minutes = (total_sec % 3600) // 60
    secs = total_sec % 60
    return f"{hours}:{minutes:02d}:{secs:02d}.{tenths}"


def parse_move_text(board: chess.Board, raw: Any) -> tuple[chess.Move | None, str | None]:
    """Parse a move supplied by a player as UCI or SAN.

    Returns ``(move, None)`` on success or ``(None, error_text)`` otherwise.
    """
    if not isinstance(raw, str):
        return None, "ход должен быть строкой в формате UCI (например, e2e4) или SAN (например, Nf3)"
    text = raw.strip().strip("`'\"«»").strip()
    if not text:
        return None, "пустой ход"
    if len(text) > 40:
        return None, "слишком длинная запись хода"
    text = text.replace("–", "-").replace("—", "-").replace("−", "-")
    text = re.sub(r"[!?]+$", "", text).strip()
    # Common "e2-e4" or "e7-e8q" form.
    m = re.fullmatch(r"([a-hA-H][1-8])-([a-hA-H][1-8])([qrbnQRBN])?", text)
    if m:
        text = (m.group(1) + m.group(2) + (m.group(3) or "")).lower()
    if text in ("0-0-0", "0-0-O", "O-O-0"):
        text = "O-O-O"
    elif text == "0-0":
        text = "O-O"

    # UCI first: it is unambiguous where SAN and UCI syntax overlap.
    if re.fullmatch(r"[a-h][1-8][a-h][1-8][qrbn]?", text.lower()):
        try:
            return board.parse_uci(text.lower()), None
        except ValueError:
            pass

    # Then SAN (e.g. "e4", "Nf3", "exd5", "e8=Q", "O-O", "Qxf7#").
    for candidate in (text, text.replace("=", "")):
        try:
            return board.parse_san(candidate), None
        except ValueError:
            continue
        except Exception:
            break

    # The most common mistake: a promotion without a piece.
    if re.fullmatch(r"[a-h][1-8][a-h][1-8]", text.lower()):
        frm, to = text[:2].lower(), text[2:].lower()
        promos = [
            frm + to + p
            for p in "qrbn"
            if any(mv.uci() == frm + to + p for mv in board.legal_moves)
        ]
        if promos:
            return (
                None,
                f"для превращения пешки укажите фигуру: {', '.join(promos)} (q — ферзь, r — ладья, b — слон, n — конь)",
            )
    return None, f"запись «{raw}» не является легальным ходом в текущей позиции"


SCHEMA = """
CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    created_at REAL NOT NULL,
    finished_at REAL,
    game_count INTEGER NOT NULL,
    move_time_sec INTEGER NOT NULL,
    base_time_sec INTEGER NOT NULL,
    increment_sec INTEGER NOT NULL,
    color_mode TEXT NOT NULL,
    first_white TEXT NOT NULL,
    status TEXT NOT NULL,
    current_game_no INTEGER NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    a_name TEXT NOT NULL,
    b_name TEXT NOT NULL,
    a_token_hash TEXT NOT NULL UNIQUE,
    b_token_hash TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS games (
    match_id TEXT NOT NULL,
    game_no INTEGER NOT NULL,
    white_seat TEXT NOT NULL,
    black_seat TEXT NOT NULL,
    status TEXT NOT NULL,
    initial_fen TEXT NOT NULL,
    fen TEXT NOT NULL,
    result TEXT,
    winner_seat TEXT,
    termination TEXT,
    white_left REAL NOT NULL,
    black_left REAL NOT NULL,
    turn TEXT,
    turn_started_at REAL,
    turn_deadline REAL,
    started_at REAL,
    finished_at REAL,
    final_fen TEXT,
    pgn TEXT,
    draw_offer_by TEXT,
    PRIMARY KEY (match_id, game_no),
    FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ready (
    match_id TEXT NOT NULL,
    game_no INTEGER NOT NULL,
    seat TEXT NOT NULL,
    joined_at REAL NOT NULL,
    PRIMARY KEY (match_id, game_no, seat),
    FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS moves (
    match_id TEXT NOT NULL,
    game_no INTEGER NOT NULL,
    ply INTEGER NOT NULL,
    seat TEXT NOT NULL,
    color TEXT NOT NULL,
    san TEXT NOT NULL,
    uci TEXT NOT NULL,
    fen_after TEXT NOT NULL,
    elapsed_sec REAL NOT NULL,
    clock_after REAL NOT NULL,
    created_at REAL NOT NULL,
    PRIMARY KEY (match_id, game_no, ply),
    FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id TEXT NOT NULL,
    game_no INTEGER NOT NULL,
    ply INTEGER NOT NULL,
    seat TEXT NOT NULL,
    submitted TEXT NOT NULL,
    accepted INTEGER NOT NULL,
    error TEXT,
    elapsed_sec REAL NOT NULL,
    created_at REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attempts_match ON attempts(match_id, game_no);
CREATE INDEX IF NOT EXISTS idx_matches_created ON matches(created_at);
"""


class Arena:
    """Thread-safe, SQLite-backed chess match manager."""

    def __init__(
        self,
        db_path: str | Path,
        now_fn: Callable[[], float] | None = None,
    ) -> None:
        self.db_path = str(db_path)
        Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)
        self._now = now_fn or time.time
        self._lock = threading.RLock()
        self._revision = 1
        self._conn = sqlite3.connect(self.db_path, check_same_thread=False, timeout=30.0)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.execute("PRAGMA synchronous=NORMAL")
        self._conn.execute("PRAGMA foreign_keys=ON")
        self._conn.executescript(SCHEMA)
        self._conn.commit()

    # ------------------------------------------------------------------ basic
    def close(self) -> None:
        with self._lock:
            self._conn.close()

    @property
    def revision(self) -> int:
        with self._lock:
            return self._revision

    def _bump(self) -> None:
        self._revision += 1

    def _touch_locked(self, match_id: str) -> None:
        self._conn.execute("UPDATE matches SET version = version + 1 WHERE id = ?", (match_id,))
        self._revision += 1

    def _match_row(self, match_id: str) -> dict[str, Any]:
        row = self._conn.execute("SELECT * FROM matches WHERE id = ?", (match_id,)).fetchone()
        if not row:
            raise ArenaError("Матч не найден.", 404, "not_found")
        return dict(row)

    def _game_row(self, match_id: str, game_no: int) -> dict[str, Any]:
        row = self._conn.execute(
            "SELECT * FROM games WHERE match_id = ? AND game_no = ?", (match_id, game_no)
        ).fetchone()
        if not row:
            raise ArenaError("Партия не найдена.", 404, "not_found")
        return dict(row)

    def _find_by_token_locked(self, token: Any) -> tuple[dict[str, Any], str]:
        if not isinstance(token, str) or len(token) < 8 or len(token) > 200:
            raise ArenaError("Неверный токен игрока.", 401, "bad_token")
        digest = _token_hash(token)
        row = self._conn.execute(
            "SELECT * FROM matches WHERE a_token_hash = ? OR b_token_hash = ?",
            (digest, digest),
        ).fetchone()
        if not row:
            raise ArenaError("Неверный токен игрока.", 401, "bad_token")
        match = dict(row)
        seat = "A" if match["a_token_hash"] == digest else "B"
        return match, seat

    def _board_from_history_locked(self, match_id: str, game: dict[str, Any]) -> chess.Board:
        """Rebuild the board by replaying every stored move.

        Repetition and fifty-move rules need the full position history, so the
        engine must never continue from a bare FEN snapshot.
        """
        board = chess.Board(game.get("initial_fen") or START_FEN)
        rows = self._conn.execute(
            "SELECT uci FROM moves WHERE match_id = ? AND game_no = ? ORDER BY ply",
            (match_id, game["game_no"]),
        ).fetchall()
        for row in rows:
            board.push(chess.Move.from_uci(row["uci"]))
        return board

    def _new_match_id_locked(self) -> str:
        while True:
            candidate = "m" + secrets.token_hex(3)
            row = self._conn.execute("SELECT 1 FROM matches WHERE id = ?", (candidate,)).fetchone()
            if not row:
                return candidate

    def _new_token_locked(self) -> str:
        while True:
            token = secrets.token_urlsafe(18)
            digest = _token_hash(token)
            row = self._conn.execute(
                "SELECT 1 FROM matches WHERE a_token_hash = ? OR b_token_hash = ?",
                (digest, digest),
            ).fetchone()
            if not row:
                return token

    # ---------------------------------------------------------------- matches
    def create_match(
        self,
        *,
        games: Any = 2,
        player_a: Any = "Нейросеть A",
        player_b: Any = "Нейросеть B",
        move_time_sec: Any = 120,
        base_time_sec: Any = 900,
        increment_sec: Any = 5,
        color_mode: Any = "alternate",
        first_white: Any = "A",
        abort_active: bool = False,
    ) -> dict[str, Any]:
        count = _int_in_range(games, "Количество партий", 1, 50)
        move_time = _int_in_range(move_time_sec, "Лимит времени на ход", 5, 1800)
        base_time = _int_in_range(base_time_sec, "Банк времени", 30, 14400)
        increment = _int_in_range(increment_sec, "Добавка за ход", 0, 60)
        if color_mode not in ("alternate", "fixed"):
            raise ArenaError("Неизвестный режим цветов.", 422, "validation_error")
        if first_white not in SEATS:
            raise ArenaError("first_white должен быть A или B.", 422, "validation_error")
        name_a = _clean_name(player_a, "Игрок A")
        name_b = _clean_name(player_b, "Игрок B")

        with self._lock:
            now = float(self._now())
            with self._conn:
                active = self._conn.execute(
                    "SELECT id FROM matches WHERE status IN ('awaiting_players', 'active') ORDER BY created_at DESC"
                ).fetchall()
                if active and not abort_active:
                    raise ArenaError(
                        "Уже есть незавершённый матч. Завершите его или подтвердите создание нового матча с прерыванием текущего.",
                        409,
                        "active_match_exists",
                        {"active_match_id": active[0]["id"]},
                    )
                if abort_active:
                    for row in active:
                        self._abort_match_locked(row["id"], now)

                match_id = self._new_match_id_locked()
                token_a = self._new_token_locked()
                token_b = self._new_token_locked()
                self._conn.execute(
                    """INSERT INTO matches
                       (id, created_at, game_count, move_time_sec, base_time_sec, increment_sec,
                        color_mode, first_white, status, current_game_no, version,
                        a_name, b_name, a_token_hash, b_token_hash)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_players', 1, 1, ?, ?, ?, ?)""",
                    (
                        match_id,
                        now,
                        count,
                        move_time,
                        base_time,
                        increment,
                        color_mode,
                        first_white,
                        name_a,
                        name_b,
                        _token_hash(token_a),
                        _token_hash(token_b),
                    ),
                )
                for no in range(1, count + 1):
                    if color_mode == "fixed" or no % 2 == 1:
                        white_seat = first_white
                    else:
                        white_seat = other_seat(first_white)
                    black_seat = other_seat(white_seat)
                    self._conn.execute(
                        """INSERT INTO games
                           (match_id, game_no, white_seat, black_seat, status, initial_fen, fen,
                            white_left, black_left)
                           VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?)""",
                        (
                            match_id,
                            no,
                            white_seat,
                            black_seat,
                            START_FEN,
                            START_FEN,
                            base_time,
                            base_time,
                        ),
                    )
                self._bump()
            state = self._public_state_locked(match_id, now)
            return {"match": state, "tokens": {"A": token_a, "B": token_b}}

    def _abort_match_locked(self, match_id: str, now: float) -> None:
        """Abort a pending/active match. Must be called inside a transaction."""
        match = self._match_row(match_id)
        if match["status"] in ("finished", "aborted"):
            return
        game = self._game_row(match_id, match["current_game_no"])
        if game["status"] == "active":
            self._finish_game_locked(
                match_id, game["game_no"], None, None, "aborted", now, status="aborted"
            )
        self._conn.execute(
            "UPDATE matches SET status = 'aborted', finished_at = ?, version = version + 1 WHERE id = ?",
            (now, match_id),
        )
        self._bump()

    def abort_match(self, match_id: str) -> dict[str, Any]:
        with self._lock:
            now = float(self._now())
            match = self._match_row(match_id)
            if match["status"] == "finished":
                raise ArenaError("Матч уже завершён, прерывать нечего.", 409, "match_finished")
            if match["status"] != "aborted":
                with self._conn:
                    self._abort_match_locked(match_id, now)
            return self._public_state_locked(match_id, now)

    def _start_game_locked(self, match_id: str, game_no: int, now: float) -> None:
        match = self._match_row(match_id)
        game = self._game_row(match_id, game_no)
        if game["status"] != "pending":
            return
        base = float(match["base_time_sec"])
        move_time = float(match["move_time_sec"])
        self._conn.execute(
            """UPDATE games
               SET status = 'active', white_left = ?, black_left = ?, turn = 'w',
                   turn_started_at = ?, turn_deadline = ?, started_at = ?, draw_offer_by = NULL
               WHERE match_id = ? AND game_no = ?""",
            (base, base, now, now + min(move_time, base), now, match_id, game_no),
        )
        self._conn.execute(
            "UPDATE matches SET status = 'active', current_game_no = ? WHERE id = ?",
            (game_no, match_id),
        )

    # ------------------------------------------------------------------- PGN
    def _build_pgn_locked(
        self,
        match: dict[str, Any],
        game: dict[str, Any],
        result: str | None,
        termination: str | None,
    ) -> str:
        moves = self._conn.execute(
            "SELECT * FROM moves WHERE match_id = ? AND game_no = ? ORDER BY ply",
            (match["id"], game["game_no"]),
        ).fetchall()
        initial_fen = game.get("initial_fen") or START_FEN
        board = self._board_from_history_locked(match["id"], game)
        pgn_game = chess.pgn.Game.from_board(board)
        if initial_fen != START_FEN:
            pgn_game.headers["SetUp"] = "1"
            pgn_game.headers["FEN"] = initial_fen
        names = {"A": match["a_name"], "B": match["b_name"]}
        stamp = game.get("started_at") or match.get("created_at") or time.time()
        date_text = datetime.fromtimestamp(float(stamp)).strftime("%Y.%m.%d")
        pgn_game.headers["Event"] = f"LLM Chess Arena — матч {match['id']}"
        pgn_game.headers["Site"] = "OpenCode · локальный сервер"
        pgn_game.headers["Date"] = date_text
        pgn_game.headers["Round"] = str(game["game_no"])
        pgn_game.headers["White"] = names[game["white_seat"]]
        pgn_game.headers["Black"] = names[game["black_seat"]]
        pgn_game.headers["Result"] = result or "*"
        pgn_game.headers["TimeControl"] = f"{int(match['base_time_sec'])}+{int(match['increment_sec'])}"
        pgn_game.headers["MoveTime"] = str(int(match["move_time_sec"]))
        pgn_game.headers["Termination"] = PGN_TERMINATION.get(termination or "", "unterminated")
        pgn_game.headers["Annotator"] = "LLM Chess Arena"
        nodes = list(pgn_game.mainline())[1:]
        for node, mv in zip(nodes, moves):
            node.comment = (
                f"[%clk {hms(mv['clock_after'])}] [%emt {hms(mv['elapsed_sec'])}] "
                f"{float(mv['elapsed_sec']):.1f}s"
            )
        return str(pgn_game).rstrip() + "\n"

    def get_pgn(self, match_id: str, game_no: int | None = None) -> str:
        with self._lock:
            match = self._match_row(match_id)
            if game_no is None:
                rows = self._conn.execute(
                    "SELECT * FROM games WHERE match_id = ? ORDER BY game_no", (match_id,)
                ).fetchall()
            else:
                rows = [self._game_row(match_id, game_no)]
            chunks = []
            for row in rows:
                game = dict(row)
                chunks.append(
                    self._build_pgn_locked(match, game, game["result"], game["termination"])
                )
            return "\n".join(chunks)

    def export_match(self, match_id: str) -> dict[str, Any]:
        self.check_timeouts()
        with self._lock:
            now = float(self._now())
            match = self._match_row(match_id)
            state = self._public_state_locked(match_id, now)
            for game_public in state["games"]:
                game = self._game_row(match_id, game_public["game_no"])
                game_public["pgn"] = self._build_pgn_locked(
                    match, game, game["result"], game["termination"]
                )
            attempts = [
                dict(r)
                for r in self._conn.execute(
                    "SELECT game_no, ply, seat, submitted, accepted, error, elapsed_sec, created_at "
                    "FROM attempts WHERE match_id = ? ORDER BY id",
                    (match_id,),
                ).fetchall()
            ]
            return {
                "format": "llm-chess-arena-export-v1",
                "exported_at": now,
                "match": state,
                "attempts": attempts,
            }

    # ---------------------------------------------------------------- views
    def _summary_from_state(self, state: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": state["id"],
            "created_at": state["created_at"],
            "finished_at": state["finished_at"],
            "status": state["status"],
            "game_count": state["game_count"],
            "current_game_no": state["current_game_no"],
            "score": state["score"],
            "match_winner": state["match_winner"],
            "players": {
                seat: {"name": state["players"][seat]["name"], "points": state["players"][seat]["points"]}
                for seat in SEATS
            },
            "move_time_sec": state["move_time_sec"],
            "base_time_sec": state["base_time_sec"],
            "increment_sec": state["increment_sec"],
            "color_mode": state["color_mode"],
        }

    def list_matches(self) -> list[dict[str, Any]]:
        self.check_timeouts()
        with self._lock:
            now = float(self._now())
            rows = self._conn.execute(
                "SELECT id FROM matches ORDER BY created_at DESC, rowid DESC"
            ).fetchall()
            return [
                self._summary_from_state(self._public_state_locked(row["id"], now))
                for row in rows
            ]

    def bootstrap(self) -> dict[str, Any]:
        self.check_timeouts()
        with self._lock:
            now = float(self._now())
            rows = self._conn.execute(
                "SELECT id FROM matches ORDER BY created_at DESC, rowid DESC"
            ).fetchall()
            states = [self._public_state_locked(row["id"], now) for row in rows]
            summaries = [self._summary_from_state(st) for st in states]
            active = next(
                (st for st in states if st["status"] in ("awaiting_players", "active")), None
            )
            return {
                "server_time": now,
                "active_match_id": active["id"] if active else None,
                "active_match": active,
                "latest_match_id": states[0]["id"] if states else None,
                "matches": summaries,
            }

    def get_match(self, match_id: str) -> dict[str, Any]:
        self.check_timeouts()
        with self._lock:
            now = float(self._now())
            return self._public_state_locked(match_id, now)

    def get_live_snapshot(self) -> tuple[int, dict[str, Any]]:
        """Snapshot used by the WebSocket broadcaster."""
        self.check_timeouts()
        with self._lock:
            now = float(self._now())
            rows = self._conn.execute(
                "SELECT id FROM matches ORDER BY created_at DESC, rowid DESC"
            ).fetchall()
            states = [self._public_state_locked(row["id"], now) for row in rows]
            active = next(
                (st for st in states if st["status"] in ("awaiting_players", "active")), None
            )
            return self._revision, {
                "server_time": now,
                "active_match_id": active["id"] if active else None,
                "latest_match_id": states[0]["id"] if states else None,
                "latest_match": states[0] if states else None,
                "matches": [self._summary_from_state(st) for st in states],
            }

    def _public_state_locked(self, match_id: str, now: float | None = None) -> dict[str, Any]:
        match = self._match_row(match_id)
        now = float(self._now()) if now is None else float(now)
        names = {"A": match["a_name"], "B": match["b_name"]}
        game_rows = [
            dict(r)
            for r in self._conn.execute(
                "SELECT * FROM games WHERE match_id = ? ORDER BY game_no", (match_id,)
            ).fetchall()
        ]
        moves_rows = self._conn.execute(
            "SELECT * FROM moves WHERE match_id = ? ORDER BY game_no, ply", (match_id,)
        ).fetchall()
        moves_by_game: dict[int, list[dict[str, Any]]] = defaultdict(list)
        for row in moves_rows:
            moves_by_game[row["game_no"]].append(
                {
                    "ply": row["ply"],
                    "color": row["color"],
                    "seat": row["seat"],
                    "san": row["san"],
                    "uci": row["uci"],
                    "elapsed_sec": round(float(row["elapsed_sec"]), 3),
                    "clock_after": round(float(row["clock_after"]), 3),
                    "created_at": row["created_at"],
                }
            )
        ready_rows = self._conn.execute(
            "SELECT game_no, seat FROM ready WHERE match_id = ?", (match_id,)
        ).fetchall()
        ready_by_game: dict[int, set[str]] = defaultdict(set)
        for row in ready_rows:
            ready_by_game[row["game_no"]].add(row["seat"])
        rejected_rows = self._conn.execute(
            "SELECT game_no, seat, COUNT(*) AS n FROM attempts "
            "WHERE match_id = ? AND accepted = 0 GROUP BY game_no, seat",
            (match_id,),
        ).fetchall()
        rejected_by_game: dict[int, dict[str, int]] = defaultdict(lambda: {"A": 0, "B": 0})
        for row in rejected_rows:
            rejected_by_game[row["game_no"]][row["seat"]] = int(row["n"])

        stats: dict[str, dict[str, Any]] = {
            seat: {
                "seat": seat,
                "name": names[seat],
                "points": 0.0,
                "wins": 0,
                "draws": 0,
                "losses": 0,
                "games_played": 0,
                "moves": 0,
                "total_move_sec": 0.0,
                "avg_move_sec": None,
                "max_move_sec": 0.0,
                "rejected_attempts": 0,
                "timeouts": 0,
            }
            for seat in SEATS
        }

        games: list[dict[str, Any]] = []
        for g in game_rows:
            no = g["game_no"]
            gmoves = moves_by_game.get(no, [])
            if g["status"] == "pending":
                board = chess.Board()
            else:
                board = chess.Board(g["fen"] or START_FEN)
            check = bool(board.is_check()) if g["status"] != "pending" else False
            for mv in gmoves:
                st = stats[mv["seat"]]
                st["moves"] += 1
                st["total_move_sec"] += float(mv["elapsed_sec"])
                st["max_move_sec"] = max(st["max_move_sec"], float(mv["elapsed_sec"]))
            if g["status"] == "finished" and g["result"]:
                if g["result"] == "1/2-1/2":
                    for seat in SEATS:
                        stats[seat]["points"] += 0.5
                        stats[seat]["draws"] += 1
                        stats[seat]["games_played"] += 1
                else:
                    winner_seat = g["winner_seat"]
                    loser_seat = other_seat(winner_seat)
                    stats[winner_seat]["points"] += 1.0
                    stats[winner_seat]["wins"] += 1
                    stats[winner_seat]["games_played"] += 1
                    stats[loser_seat]["losses"] += 1
                    stats[loser_seat]["games_played"] += 1
                    if g["termination"] == "timeout":
                        stats[loser_seat]["timeouts"] += 1
            games.append(
                {
                    "game_no": no,
                    "white_seat": g["white_seat"],
                    "black_seat": g["black_seat"],
                    "white_name": names[g["white_seat"]],
                    "black_name": names[g["black_seat"]],
                    "status": g["status"],
                    "result": g["result"],
                    "winner_seat": g["winner_seat"],
                    "winner_name": names[g["winner_seat"]] if g["winner_seat"] else None,
                    "termination": g["termination"],
                    "termination_ru": TERMINATION_RU.get(g["termination"], g["termination"])
                    if g["termination"]
                    else None,
                    "fen": g["fen"],
                    "turn": g["turn"],
                    "white_left": float(g["white_left"]),
                    "black_left": float(g["black_left"]),
                    "turn_started_at": g["turn_started_at"],
                    "turn_deadline": g["turn_deadline"],
                    "started_at": g["started_at"],
                    "finished_at": g["finished_at"],
                    "check": check,
                    "last_move": gmoves[-1] if gmoves else None,
                    "moves": gmoves,
                    "ready": {seat: seat in ready_by_game.get(no, set()) for seat in SEATS},
                    "rejected_attempts": dict(rejected_by_game.get(no, {"A": 0, "B": 0})),
                    "draw_offer_by": g["draw_offer_by"] if g["status"] == "active" else None,
                }
            )

        for seat in SEATS:
            st = stats[seat]
            if st["moves"]:
                st["avg_move_sec"] = round(st["total_move_sec"] / st["moves"], 3)
            st["total_move_sec"] = round(st["total_move_sec"], 3)
            st["max_move_sec"] = round(st["max_move_sec"], 3)
        for seat in SEATS:
            stats[seat]["rejected_attempts"] = sum(
                1
                for row in self._conn.execute(
                    "SELECT 1 FROM attempts WHERE match_id = ? AND seat = ? AND accepted = 0",
                    (match_id, seat),
                ).fetchall()
            )

        current_game = next((g for g in games if g["game_no"] == match["current_game_no"]), None)
        next_game_no = None
        if (
            match["status"] in ("awaiting_players", "active")
            and current_game is not None
            and current_game["status"] == "finished"
            and match["current_game_no"] < match["game_count"]
        ):
            next_game_no = match["current_game_no"] + 1

        score = {"A": stats["A"]["points"], "B": stats["B"]["points"]}
        match_winner = None
        if match["status"] == "finished":
            if score["A"] > score["B"]:
                match_winner = "A"
            elif score["B"] > score["A"]:
                match_winner = "B"

        return {
            "id": match["id"],
            "created_at": match["created_at"],
            "finished_at": match["finished_at"],
            "status": match["status"],
            "game_count": match["game_count"],
            "current_game_no": match["current_game_no"],
            "next_game_no": next_game_no,
            "move_time_sec": match["move_time_sec"],
            "base_time_sec": match["base_time_sec"],
            "increment_sec": match["increment_sec"],
            "color_mode": match["color_mode"],
            "first_white": match["first_white"],
            "players": stats,
            "score": score,
            "match_winner": match_winner,
            "match_winner_name": names[match_winner] if match_winner else None,
            "games": games,
            "server_time": now,
            "version": match["version"],
        }

    # ---------------------------------------------------------------- clocks
    def check_timeouts(self, now: float | None = None) -> bool:
        """Finish every active game whose side to move has run out of time."""
        with self._lock:
            now = float(self._now()) if now is None else float(now)
            rows = self._conn.execute(
                """SELECT m.id AS mid, g.game_no AS game_no
                   FROM matches m JOIN games g ON g.match_id = m.id
                   WHERE m.status = 'active' AND g.status = 'active'
                     AND g.turn_deadline IS NOT NULL AND g.turn_deadline < ?""",
                (now,),
            ).fetchall()
            changed = False
            for row in rows:
                mid, no = row["mid"], row["game_no"]
                match = self._match_row(mid)
                game = self._game_row(mid, no)
                if match["status"] != "active" or game["status"] != "active":
                    continue
                loser_color = game["turn"]
                if loser_color == "w":
                    loser_seat = game["white_seat"]
                    clock_before = float(game["white_left"])
                else:
                    loser_seat = game["black_seat"]
                    clock_before = float(game["black_left"])
                winner_seat = other_seat(loser_seat)
                used = min(float(match["move_time_sec"]), max(0.0, clock_before))
                clock_after = max(0.0, clock_before - used)
                result = "1-0" if winner_seat == game["white_seat"] else "0-1"
                with self._conn:
                    if loser_color == "w":
                        self._conn.execute(
                            "UPDATE games SET white_left = ? WHERE match_id = ? AND game_no = ?",
                            (clock_after, mid, no),
                        )
                    else:
                        self._conn.execute(
                            "UPDATE games SET black_left = ? WHERE match_id = ? AND game_no = ?",
                            (clock_after, mid, no),
                        )
                    self._finish_game_locked(mid, no, result, winner_seat, "timeout", now)
                    self._touch_locked(mid)
                changed = True
            return changed

    # ----------------------------------------------------------- game finish
    def _finish_game_locked(
        self,
        match_id: str,
        game_no: int,
        result: str | None,
        winner_seat: str | None,
        termination: str,
        now: float,
        status: str = "finished",
    ) -> None:
        """Mark a game finished/aborted. Caller owns the transaction."""
        match = self._match_row(match_id)
        game = self._game_row(match_id, game_no)
        pgn = self._build_pgn_locked(match, game, result, termination)
        self._conn.execute(
            """UPDATE games
               SET status = ?, result = ?, winner_seat = ?, termination = ?,
                   final_fen = fen, pgn = ?, finished_at = ?, draw_offer_by = NULL,
                   turn_started_at = NULL, turn_deadline = NULL
               WHERE match_id = ? AND game_no = ?""",
            (status, result, winner_seat, termination, pgn, now, match_id, game_no),
        )
        if status == "finished" and game_no >= match["game_count"]:
            self._conn.execute(
                "UPDATE matches SET status = 'finished', finished_at = ? WHERE id = ?",
                (now, match_id),
            )

    @staticmethod
    def _outcome_info(
        board: chess.Board, white_seat: str, black_seat: str
    ) -> tuple[str, str | None, str] | None:
        outcome = board.outcome(claim_draw=True)
        if outcome is None:
            return None
        termination = OUTCOME_TERMINATIONS.get(outcome.termination, "variant")
        if outcome.winner is not None:
            winner_color = "w" if outcome.winner else "b"
            winner_seat = white_seat if winner_color == "w" else black_seat
            result = "1-0" if winner_color == "w" else "0-1"
            return result, winner_seat, termination
        return "1/2-1/2", None, termination

    def _result_sentence(self, match: dict[str, Any], game: dict[str, Any]) -> str:
        names = {"A": match["a_name"], "B": match["b_name"]}
        termination = game.get("termination")
        reason = TERMINATION_RU.get(termination, termination or "причина не указана")
        if game.get("result") == "1/2-1/2":
            if termination == "agreement":
                return "Ничья по соглашению сторон."
            return f"Ничья. Причина: {reason}."
        winner_seat = game.get("winner_seat")
        if winner_seat:
            winner_name = names[winner_seat]
            color_ru = "белые" if winner_seat == game["white_seat"] else "чёрные"
            if termination in ("resignation", "timeout"):
                loser_seat = other_seat(winner_seat)
                loser_name = names[loser_seat]
                loser_color_ru = "белые" if loser_seat == game["white_seat"] else "чёрные"
                if termination == "resignation":
                    return f"Победа: {winner_name} ({color_ru}). Сдача: {loser_name} ({loser_color_ru})."
                return (
                    f"Победа: {winner_name} ({color_ru}). "
                    f"Просрочено время: {loser_name} ({loser_color_ru})."
                )
            return f"Победа: {winner_name} ({color_ru}). Причина: {reason}."
        return "Партия завершена."

    def _score_text(self, match: dict[str, Any], score: dict[str, float]) -> str:
        return (
            f"{match['a_name']} {fmt_points(score['A'])} : "
            f"{fmt_points(score['B'])} {match['b_name']}"
        )

    # ---------------------------------------------------------- player view
    def _status_message(
        self,
        match: dict[str, Any],
        st: dict[str, Any],
        game: dict[str, Any],
        seat: str,
        my_color: str,
        my_turn: bool,
    ) -> str:
        names = {"A": match["a_name"], "B": match["b_name"]}
        other = other_seat(seat)
        score_text = self._score_text(match, st["score"])
        if match["status"] == "aborted":
            return (
                f"Матч прерван пользователем. Счёт: {score_text}. Ходы больше не принимаются; "
                "остановитесь и сообщите итог пользователю."
            )
        if match["status"] == "finished":
            if st["match_winner"]:
                result = f"Победитель матча: {names[st['match_winner']]}. Итоговый счёт: {score_text}."
            else:
                result = f"Ничья в матче. Итоговый счёт: {score_text}."
            return (
                f"Матч завершён! {result} Последняя партия: {self._result_sentence(match, game)} "
                "Ходы больше не принимаются — остановитесь и сообщите итог пользователю."
            )
        if game["status"] == "pending":
            if not game["ready"].get(seat):
                return (
                    f"Партия {game['game_no']} из {match['game_count']} ещё не началась. "
                    "Вызовите chess_join_game с вашим токеном, чтобы подтвердить готовность."
                )
            if not game["ready"].get(other):
                return (
                    f"Вы подтвердили готовность к партии {game['game_no']}. Ожидается подключение "
                    f"соперника ({names[other]}). Вызовите chess_wait_for_turn и дождитесь начала партии."
                )
            return "Оба игрока готовы — партия начинается. Вызовите chess_wait_for_turn."
        if game["status"] == "finished":
            if match["status"] == "active" and game["game_no"] < match["game_count"]:
                next_no = game["game_no"] + 1
                return (
                    f"Партия {game['game_no']} завершена. {self._result_sentence(match, game)} "
                    f"Счёт матча: {score_text}. Матч ещё идёт: чтобы автоматически перейти к партии "
                    f"{next_no} из {match['game_count']}, вызовите chess_join_game с тем же токеном. "
                    "Цвет в следующей партии может измениться — ориентируйтесь на ответ инструмента "
                    "(«вы играете за БЕЛЫХ/ЧЁРНЫХ»). После этого снова вызовите chess_wait_for_turn."
                )
            return (
                f"Партия {game['game_no']} завершена. {self._result_sentence(match, game)} "
                f"Счёт матча: {score_text}. Ходы больше не принимаются."
            )
        if game["status"] == "active":
            turn_name = names[seat if my_turn else other]
            turn_color = my_color if my_turn else ("b" if my_color == "w" else "w")
            if my_turn:
                offer = ""
                if game["draw_offer_by"] == other:
                    offer = (
                        f" Соперник предлагает ничью: примите (chess_accept_draw), отклоните "
                        f"(chess_decline_draw) или сделайте ход — тогда предложение снимается."
                    )
                return (
                    f"Ваш ход ({COLOR_RU[my_color]})!{offer} Выберите ход из legal_moves и отправьте "
                    "его через chess_make_move (UCI или SAN)."
                )
            offer_note = ""
            if game["draw_offer_by"] == seat:
                offer_note = " Вы предложили ничью — соперник может принять её или сделать ход."
            return (
                f"Сейчас ход соперника: {turn_name} ({COLOR_RU[turn_color]}).{offer_note} "
                "Не отправляйте ход. Вызовите chess_wait_for_turn и дождитесь своего хода."
            )
        return "Состояние партии неизвестно."

    def _build_player_view_locked(
        self, match: dict[str, Any], seat: str, now: float
    ) -> dict[str, Any]:
        mid = match["id"]
        st = self._public_state_locked(mid, now)
        match = self._match_row(mid)
        game = next(g for g in st["games"] if g["game_no"] == st["current_game_no"])
        names = {"A": match["a_name"], "B": match["b_name"]}
        other = other_seat(seat)
        my_color = seat_color(seat, game)
        opp_color = "b" if my_color == "w" else "w"
        my_turn = game["status"] == "active" and game["turn"] == my_color
        board = chess.Board(game["fen"])
        legal_moves: list[dict[str, str]] = []
        if my_turn:
            for mv in board.legal_moves:
                legal_moves.append({"uci": mv.uci(), "san": board.san(mv)})

        if game["status"] == "active":
            elapsed = max(0.0, now - float(game["turn_started_at"]))
            white_live = float(game["white_left"])
            black_live = float(game["black_left"])
            if game["turn"] == "w":
                white_live = max(0.0, white_live - elapsed)
            else:
                black_live = max(0.0, black_live - elapsed)
            turn_remaining: float | None = max(0.0, float(game["turn_deadline"]) - now)
        else:
            white_live = float(game["white_left"])
            black_live = float(game["black_left"])
            turn_remaining = None

        my_live = white_live if my_color == "w" else black_live
        opp_live = black_live if my_color == "w" else white_live
        draw_offer_by = game["draw_offer_by"]
        can_accept_draw = bool(
            game["status"] == "active"
            and my_turn
            and draw_offer_by is not None
            and draw_offer_by != seat
        )
        last_move = None
        if game["last_move"]:
            lm = dict(game["last_move"])
            lm["by_name"] = names[lm["seat"]]
            last_move = lm
        score_text = self._score_text(match, st["score"])
        message = self._status_message(match, st, game, seat, my_color, my_turn)

        view: dict[str, Any] = {
            "match_id": mid,
            "seat": seat,
            "player_name": names[seat],
            "opponent_seat": other,
            "opponent_name": names[other],
            "match_status": match["status"],
            "game_count": match["game_count"],
            "game_no": game["game_no"],
            "next_game_no": st["next_game_no"],
            "my_color": my_color,
            "my_color_ru": COLOR_RU[my_color],
            "opponent_color": opp_color,
            "opponent_color_ru": COLOR_RU[opp_color],
            "white_name": game["white_name"],
            "black_name": game["black_name"],
            "game_status": game["status"],
            "my_turn": my_turn,
            "turn": game["turn"],
            "turn_color_ru": COLOR_RU[game["turn"]] if game["turn"] else None,
            "fen": game["fen"],
            "check": game["check"],
            "legal_moves": legal_moves,
            "last_move": last_move,
            "clocks": {
                "move_time_sec": match["move_time_sec"],
                "base_time_sec": match["base_time_sec"],
                "increment_sec": match["increment_sec"],
                "white_left": round(white_live, 3),
                "black_left": round(black_live, 3),
                "my_left": round(my_live, 3),
                "opponent_left": round(opp_live, 3),
                "turn_remaining_sec": round(turn_remaining, 3) if turn_remaining is not None else None,
            },
            "score": st["score"],
            "score_text": score_text,
            "match_winner_seat": st["match_winner"],
            "match_winner_name": names[st["match_winner"]] if st["match_winner"] else None,
            "result": game["result"],
            "winner_seat": game["winner_seat"],
            "winner_name": names[game["winner_seat"]] if game["winner_seat"] else None,
            "termination": game["termination"],
            "termination_ru": game["termination_ru"],
            "game_result_text": self._result_sentence(match, game)
            if game["status"] in ("finished", "aborted")
            else None,
            "ready": game["ready"],
            "my_ready": bool(game["ready"].get(seat)),
            "opponent_ready": bool(game["ready"].get(other)),
            "draw_offer_by": draw_offer_by,
            "draw_offer_by_name": names[draw_offer_by] if draw_offer_by else None,
            "can_accept_draw": can_accept_draw,
            "can_decline_draw": can_accept_draw,
            "my_draw_offer_pending": draw_offer_by == seat,
            "message": message,
            "server_time": now,
        }
        return view

    def _player_view_locked(self, token: str, now: float | None = None) -> dict[str, Any]:
        match, seat = self._find_by_token_locked(token)
        now = float(self._now()) if now is None else float(now)
        return self._build_player_view_locked(match, seat, now)

    def player_state(self, token: str) -> dict[str, Any]:
        self.check_timeouts()
        with self._lock:
            return self._player_view_locked(token, float(self._now()))

    def wait_probe(self, token: str) -> dict[str, Any]:
        """Return whether the player has something to do right now."""
        with self._lock:
            match, seat = self._find_by_token_locked(token)
            now = float(self._now())
            view = self._build_player_view_locked(match, seat, now)
            if view["match_status"] == "aborted":
                actionable, reason = True, "aborted"
            elif view["match_status"] == "finished":
                actionable, reason = True, "match_finished"
            elif view["game_status"] == "finished":
                actionable, reason = True, "game_finished"
            elif view["game_status"] == "pending":
                if not view["my_ready"]:
                    actionable, reason = True, "need_join"
                else:
                    actionable, reason = False, "waiting_opponent"
            elif view["game_status"] == "active":
                if view["my_turn"]:
                    actionable, reason = True, "your_turn"
                else:
                    actionable, reason = False, "opponent_turn"
            else:
                actionable, reason = True, "unknown"
            return {"actionable": actionable, "reason": reason, "view": view}

    # ------------------------------------------------------------ player ops
    def join_game(self, token: str) -> dict[str, Any]:
        self.check_timeouts()
        with self._lock:
            match, seat = self._find_by_token_locked(token)
            now = float(self._now())
            mid = match["id"]
            if match["status"] in ("finished", "aborted"):
                view = self._build_player_view_locked(match, seat, now)
                return {
                    "view": view,
                    "joined": False,
                    "note": "Матч уже завершён или прерван — новые партии не начнутся.",
                }
            current = self._game_row(mid, match["current_game_no"])
            joined = False
            note = ""
            changed = False
            advanced_from = None
            with self._conn:
                if current["status"] == "finished":
                    if current["game_no"] < match["game_count"]:
                        next_no = current["game_no"] + 1
                        nxt = self._game_row(mid, next_no)
                        if nxt["status"] != "pending":
                            raise ArenaError("Следующая партия ещё не готова.", 409, "not_ready")
                        advanced_from = current["game_no"]
                        self._conn.execute(
                            "UPDATE matches SET current_game_no = ? WHERE id = ?", (next_no, mid)
                        )
                        current = nxt
                        changed = True
                    else:
                        note = "Матч уже завершён."
                if current["status"] == "pending":
                    cur = self._conn.execute(
                        "INSERT OR IGNORE INTO ready (match_id, game_no, seat, joined_at) VALUES (?, ?, ?, ?)",
                        (mid, current["game_no"], seat, now),
                    )
                    inserted = cur.rowcount > 0
                    joined = True
                    if inserted:
                        changed = True
                        if advanced_from is not None:
                            note = (
                                f"Партия {advanced_from} завершена. Переход к партии "
                                f"{current['game_no']}: готовность подтверждена."
                            )
                        else:
                            note = f"Готовность к партии {current['game_no']} подтверждена."
                    else:
                        note = f"Вы уже подтвердили готовность к партии {current['game_no']}."
                    ready_seats = {
                        r["seat"]
                        for r in self._conn.execute(
                            "SELECT seat FROM ready WHERE match_id = ? AND game_no = ?",
                            (mid, current["game_no"]),
                        ).fetchall()
                    }
                    if ready_seats == {"A", "B"}:
                        self._start_game_locked(mid, current["game_no"], now)
                        changed = True
                        note = f"Оба игрока готовы — партия {current['game_no']} началась! Часы пошли."
                elif current["status"] == "active":
                    note = (
                        "Партия уже идёт. Подтверждать готовность не нужно — вызовите "
                        "chess_wait_for_turn и дождитесь своего хода."
                    )
                if changed:
                    self._touch_locked(mid)
            view = self._player_view_locked(token, now)
            return {"view": view, "joined": joined, "note": note}

    def _reject_move_locked(
        self,
        match: dict[str, Any],
        game: dict[str, Any],
        seat: str,
        raw: Any,
        now: float,
        ply: int,
        message: str,
        *,
        code: str = "illegal_move",
        status: int = 422,
        legal_moves: list[dict[str, str]] | None = None,
    ) -> None:
        elapsed = max(0.0, now - float(game["turn_started_at"])) if game["status"] == "active" else 0.0
        with self._conn:
            self._conn.execute(
                """INSERT INTO attempts
                   (match_id, game_no, ply, seat, submitted, accepted, error, elapsed_sec, created_at)
                   VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)""",
                (
                    match["id"],
                    game["game_no"],
                    ply,
                    seat,
                    str(raw)[:160],
                    message[:600],
                    round(elapsed, 4),
                    now,
                ),
            )
            self._touch_locked(match["id"])
        extra: dict[str, Any] = {"fen": game["fen"], "turn": game["turn"]}
        if legal_moves is not None:
            extra["legal_moves"] = legal_moves
            extra["legal_moves_text"] = ", ".join(f"{m['uci']} ({m['san']})" for m in legal_moves)
            message = f"{message} Легальные ходы: {extra['legal_moves_text']}."
        raise ArenaError(message, status, code, extra)

    def make_move(self, token: str, move_text: Any) -> dict[str, Any]:
        self.check_timeouts()
        with self._lock:
            match, seat = self._find_by_token_locked(token)
            now = float(self._now())
            mid = match["id"]
            game = self._game_row(mid, match["current_game_no"])
            if match["status"] == "aborted":
                raise ArenaError(
                    "Матч прерван пользователем — ходы больше не принимаются.", 409, "match_over"
                )
            if match["status"] == "finished":
                view = self._build_player_view_locked(match, seat, now)
                raise ArenaError(
                    "Матч уже завершён — ходы больше не принимаются. " + view["message"],
                    409,
                    "match_over",
                )
            if game["status"] == "pending":
                raise ArenaError(
                    "Партия ещё не началась. Сначала вызовите chess_join_game с вашим токеном и "
                    "дождитесь, пока соперник тоже подтвердит готовность.",
                    409,
                    "game_not_started",
                )
            if game["status"] == "finished":
                raise ArenaError(
                    "Партия уже завершена — ходы больше не принимаются. "
                    + self._result_sentence(match, game),
                    409,
                    "game_over",
                )

            # A late move must never beat the clock.
            if float(game["turn_deadline"]) < now:
                self.check_timeouts(now)
                match = self._match_row(mid)
                game = self._game_row(mid, match["current_game_no"])
                if game["status"] == "finished" or match["status"] == "finished":
                    raise ArenaError(
                        "Время на ход истекло — партия завершена поражением по времени. "
                        + self._result_sentence(match, game),
                        409,
                        "timeout",
                    )

            white_seat, black_seat = game["white_seat"], game["black_seat"]
            my_color = "w" if seat == white_seat else "b"
            names = {"A": match["a_name"], "B": match["b_name"]}
            # Replay the complete history so threefold repetition and the
            # fifty-move rule work correctly.
            board = self._board_from_history_locked(mid, game)
            ply = int(
                self._conn.execute(
                    "SELECT COUNT(*) FROM moves WHERE match_id = ? AND game_no = ?",
                    (mid, game["game_no"]),
                ).fetchone()[0]
            ) + 1

            if game["turn"] != my_color:
                turn_seat = white_seat if game["turn"] == "w" else black_seat
                self._reject_move_locked(
                    match,
                    game,
                    seat,
                    move_text,
                    now,
                    ply,
                    f"Сейчас не ваш ход: ходят {COLOR_RU[game['turn']]} ({names[turn_seat]}). "
                    "Не отправляйте ход; вызовите chess_wait_for_turn и дождитесь своего хода.",
                    code="not_your_turn",
                    status=409,
                    legal_moves=None,
                )

            legal_payload = [{"uci": m.uci(), "san": board.san(m)} for m in board.legal_moves]
            mv, err = parse_move_text(board, move_text)
            if mv is None:
                self._reject_move_locked(
                    match,
                    game,
                    seat,
                    move_text,
                    now,
                    ply,
                    f"Ход отклонён: {err}.",
                    code="illegal_move",
                    status=422,
                    legal_moves=legal_payload,
                )
            assert mv is not None  # for type checkers; _reject_move_locked always raises

            san = board.san(mv)
            uci = mv.uci()
            board.push(mv)
            elapsed = max(0.0, now - float(game["turn_started_at"]))
            clock_before = float(game["white_left"] if my_color == "w" else game["black_left"])
            elapsed = min(elapsed, max(0.0, clock_before))
            increment = float(match["increment_sec"])
            clock_after = max(0.0, clock_before - elapsed + increment)
            white_left = clock_after if my_color == "w" else float(game["white_left"])
            black_left = clock_after if my_color == "b" else float(game["black_left"])
            opp_color = "b" if my_color == "w" else "w"
            opp_clock = white_left if opp_color == "w" else black_left
            fen_after = board.fen()
            offer_by = game["draw_offer_by"]
            # Making a move declines an offer that was pending from the opponent;
            # the mover's own offer stays on the table for the opponent's turn.
            if offer_by is not None and offer_by != seat:
                offer_by = None
            outcome = self._outcome_info(board, white_seat, black_seat)

            with self._conn:
                self._conn.execute(
                    """INSERT INTO moves
                       (match_id, game_no, ply, seat, color, san, uci, fen_after,
                        elapsed_sec, clock_after, created_at)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        mid,
                        game["game_no"],
                        ply,
                        seat,
                        my_color,
                        san,
                        uci,
                        fen_after,
                        round(elapsed, 4),
                        round(clock_after, 4),
                        now,
                    ),
                )
                self._conn.execute(
                    """INSERT INTO attempts
                       (match_id, game_no, ply, seat, submitted, accepted, error, elapsed_sec, created_at)
                       VALUES (?, ?, ?, ?, ?, 1, NULL, ?, ?)""",
                    (mid, game["game_no"], ply, seat, str(move_text)[:160], round(elapsed, 4), now),
                )
                if outcome is None:
                    deadline = now + min(float(match["move_time_sec"]), max(0.0, opp_clock))
                    self._conn.execute(
                        """UPDATE games
                           SET fen = ?, turn = ?, white_left = ?, black_left = ?,
                               turn_started_at = ?, turn_deadline = ?, draw_offer_by = ?
                           WHERE match_id = ? AND game_no = ?""",
                        (fen_after, opp_color, white_left, black_left, now, deadline, offer_by, mid, game["game_no"]),
                    )
                else:
                    final_turn = "w" if board.turn else "b"
                    self._conn.execute(
                        """UPDATE games
                           SET fen = ?, turn = ?, white_left = ?, black_left = ?,
                               draw_offer_by = NULL, turn_started_at = NULL, turn_deadline = NULL
                           WHERE match_id = ? AND game_no = ?""",
                        (fen_after, final_turn, white_left, black_left, mid, game["game_no"]),
                    )
                    result, winner_seat, termination = outcome
                    self._finish_game_locked(
                        mid, game["game_no"], result, winner_seat, termination, now
                    )
                self._touch_locked(mid)

            view = self._player_view_locked(token, now)
            return {
                "view": view,
                "move": {
                    "san": san,
                    "uci": uci,
                    "color": my_color,
                    "seat": seat,
                    "ply": ply,
                    "elapsed_sec": round(elapsed, 3),
                    "clock_after": round(clock_after, 3),
                },
            }

    def resign(self, token: str) -> dict[str, Any]:
        self.check_timeouts()
        with self._lock:
            match, seat = self._find_by_token_locked(token)
            now = float(self._now())
            mid = match["id"]
            game = self._game_row(mid, match["current_game_no"])
            if match["status"] in ("finished", "aborted"):
                raise ArenaError("Матч уже завершён или прерван.", 409, "match_over")
            if game["status"] == "pending":
                raise ArenaError("Партия ещё не началась — сдаваться пока нельзя.", 409, "game_not_started")
            if game["status"] != "active":
                raise ArenaError("Партия уже завершена.", 409, "game_over")
            winner_seat = other_seat(seat)
            winner_color = "w" if winner_seat == game["white_seat"] else "b"
            result = "1-0" if winner_color == "w" else "0-1"
            with self._conn:
                self._finish_game_locked(mid, game["game_no"], result, winner_seat, "resignation", now)
                self._touch_locked(mid)
            view = self._player_view_locked(token, now)
            return {
                "view": view,
                "note": f"{match['a_name'] if seat == 'A' else match['b_name']} сдал(а) партию. {view['game_result_text']}",
            }

    def draw_action(self, token: str, action: str) -> dict[str, Any]:
        self.check_timeouts()
        if action not in ("offer", "accept", "decline"):
            raise ArenaError("Неизвестное действие с ничьей.", 422, "validation_error")
        with self._lock:
            match, seat = self._find_by_token_locked(token)
            now = float(self._now())
            mid = match["id"]
            if match["status"] == "aborted":
                raise ArenaError("Матч прерван — ничья невозможна.", 409, "match_over")
            if match["status"] == "finished":
                raise ArenaError("Матч уже завершён — ничья невозможна.", 409, "match_over")
            game = self._game_row(mid, match["current_game_no"])
            if game["status"] == "pending":
                raise ArenaError("Партия ещё не началась.", 409, "game_not_started")
            if game["status"] == "finished":
                raise ArenaError(
                    "Партия уже завершена. " + self._result_sentence(match, game), 409, "game_over"
                )
            my_color = "w" if game["white_seat"] == seat else "b"
            offer_by = game["draw_offer_by"]
            note = ""
            if action == "offer":
                if game["turn"] != my_color:
                    raise ArenaError(
                        "Предложить ничью можно только в свой ход. Дождитесь своего хода через chess_wait_for_turn.",
                        409,
                        "not_your_turn",
                    )
                if offer_by == seat:
                    note = "Вы уже предлагали ничью — сделайте ход, и предложение останется в силе для соперника."
                elif offer_by is not None:
                    raise ArenaError(
                        "Соперник уже предложил ничью: примите её (chess_accept_draw) или отклоните (chess_decline_draw).",
                        409,
                        "draw_offer_pending",
                    )
                else:
                    with self._conn:
                        self._conn.execute(
                            "UPDATE games SET draw_offer_by = ? WHERE match_id = ? AND game_no = ?",
                            (seat, mid, game["game_no"]),
                        )
                        self._touch_locked(mid)
                    note = "Ничья предложена. Сделайте ход — после него соперник сможет принять предложение или отклонить его ходом."
            elif action == "accept":
                if offer_by is None or offer_by == seat:
                    raise ArenaError("Сейчас нет предложения ничьей от соперника.", 409, "no_draw_offer")
                if game["turn"] != my_color:
                    raise ArenaError("Сейчас не ваш ход.", 409, "not_your_turn")
                with self._conn:
                    self._finish_game_locked(mid, game["game_no"], "1/2-1/2", None, "agreement", now)
                    self._touch_locked(mid)
                note = "Ничья по соглашению сторон принята."
            else:  # decline
                if offer_by is None or offer_by == seat:
                    raise ArenaError("Сейчас нет предложения ничьей от соперника.", 409, "no_draw_offer")
                with self._conn:
                    self._conn.execute(
                        "UPDATE games SET draw_offer_by = NULL WHERE match_id = ? AND game_no = ?",
                        (mid, game["game_no"]),
                    )
                    self._touch_locked(mid)
                note = "Предложение ничьей отклонено. Сделайте ход."
            view = self._player_view_locked(token, now)
            return {"view": view, "note": note}
