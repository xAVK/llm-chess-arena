from __future__ import annotations

import io
import json
import os

import chess
import chess.pgn
import pytest

from arena.engine import Arena, ArenaError, parse_move_text
from arena.text import format_error, format_view


class FakeClock:
    def __init__(self, start: float = 1_700_000_000.0) -> None:
        self.t = start

    def __call__(self) -> float:
        return self.t

    def advance(self, seconds: float) -> None:
        self.t += seconds


@pytest.fixture()
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture()
def db_path(tmp_path):
    return tmp_path / "chess-test.db"


@pytest.fixture()
def arena(db_path, clock):
    game = Arena(db_path, now_fn=clock)
    yield game
    game.close()


def start_match(arena: Arena, **overrides):
    params = dict(
        games=1,
        player_a="Alpha",
        player_b="Beta",
        move_time_sec=60,
        base_time_sec=300,
        increment_sec=2,
    )
    params.update(overrides)
    created = arena.create_match(**params)
    tokens = created["tokens"]
    arena.join_game(tokens["A"])
    arena.join_game(tokens["B"])
    return created["match"]["id"], tokens["A"], tokens["B"]


def set_game_position(arena: Arena, match_id: str, game_no: int, fen: str, turn: str) -> None:
    """Test helper: force a starting position for a game with no moves yet."""
    with arena._conn:
        count = arena._conn.execute(
            "SELECT COUNT(*) FROM moves WHERE match_id = ? AND game_no = ?", (match_id, game_no)
        ).fetchone()[0]
        assert count == 0
        arena._conn.execute(
            "UPDATE games SET initial_fen = ?, fen = ?, turn = ? WHERE match_id = ? AND game_no = ?",
            (fen, fen, turn, match_id, game_no),
        )


# ---------------------------------------------------------------- creation
def test_create_match_defaults_and_tokens_hidden(arena, clock):
    created = arena.create_match(games=3, player_a="Alpha", player_b="Beta")
    match = created["match"]
    tokens = created["tokens"]
    assert match["status"] == "awaiting_players"
    assert match["game_count"] == 3
    assert match["current_game_no"] == 1
    assert [g["white_seat"] for g in match["games"]] == ["A", "B", "A"]
    assert [g["black_seat"] for g in match["games"]] == ["B", "A", "B"]
    assert tokens["A"] != tokens["B"] and len(tokens["A"]) >= 16
    raw = json.dumps(match, ensure_ascii=False)
    assert tokens["A"] not in raw and tokens["B"] not in raw
    assert "token_hash" not in raw
    assert match["score"] == {"A": 0.0, "B": 0.0}
    assert all(g["status"] == "pending" for g in match["games"])


def test_fixed_colors(arena):
    created = arena.create_match(games=3, color_mode="fixed", first_white="B")
    assert [g["white_seat"] for g in created["match"]["games"]] == ["B", "B", "B"]


@pytest.mark.parametrize(
    "kwargs",
    [
        {"games": 0},
        {"games": 51},
        {"move_time_sec": 4},
        {"move_time_sec": 1801},
        {"base_time_sec": 29},
        {"increment_sec": 61},
        {"color_mode": "rainbow"},
        {"first_white": "C"},
        {"player_a": "   "},
        {"player_b": "x" * 41},
    ],
)
def test_create_validation(arena, kwargs):
    with pytest.raises(ArenaError) as exc:
        arena.create_match(**kwargs)
    assert exc.value.status_code == 422


def test_active_match_conflict_and_abort_active(arena, clock):
    first_id, ta, tb = start_match(arena, games=2)
    with pytest.raises(ArenaError) as exc:
        arena.create_match(games=1)
    assert exc.value.status_code == 409
    assert exc.value.code == "active_match_exists"
    clock.advance(3)
    arena.make_move(ta, "e2e4")

    created = arena.create_match(games=2, abort_active=True)
    second_id = created["match"]["id"]
    assert second_id != first_id
    old = arena.get_match(first_id)
    assert old["status"] == "aborted"
    assert old["games"][0]["status"] == "aborted"
    assert old["games"][0]["result"] is None
    old_view = arena.player_state(ta)
    assert old_view["match_status"] == "aborted"
    with pytest.raises(ArenaError) as exc:
        arena.make_move(ta, "e7e5")
    assert exc.value.code == "match_over"
    # The old token cannot touch the new match.
    with pytest.raises(ArenaError) as exc:
        arena.player_state(ta + "x")
    assert exc.value.status_code == 401


# ------------------------------------------------------------- start & turn
def test_join_flow_and_idempotency(arena, clock):
    created = arena.create_match(games=1, player_a="Alpha", player_b="Beta", base_time_sec=120)
    ta, tb = created["tokens"]["A"], created["tokens"]["B"]
    mid = created["match"]["id"]
    r = arena.join_game(ta)
    assert r["joined"] is True
    assert r["view"]["game_status"] == "pending"
    assert r["view"]["my_ready"] is True and r["view"]["opponent_ready"] is False
    assert r["view"]["my_color"] == "w"
    assert arena.wait_probe(ta)["actionable"] is False
    assert arena.wait_probe(ta)["reason"] == "waiting_opponent"
    # The second player has not joined yet.
    probe_b = arena.wait_probe(tb)
    assert probe_b["actionable"] is True and probe_b["reason"] == "need_join"
    clock.advance(5)
    r2 = arena.join_game(ta)
    assert r2["joined"] is True and "уже" in r2["note"].lower()
    r3 = arena.join_game(tb)
    assert r3["view"]["game_status"] == "active"
    # After B joins it is White's (A) turn, so B is not on move.
    assert r3["view"]["my_turn"] is False
    assert r3["view"]["my_color"] == "b"
    assert arena.get_match(mid)["games"][0]["turn"] == "w"
    assert arena.get_match(mid)["status"] == "active"
    assert arena.get_match(mid)["games"][0]["turn_started_at"] == clock.t
    # Joining again during an active game must not reset anything.
    note = arena.join_game(tb)["note"]
    assert "уже идёт" in note.lower()
    assert arena.get_match(mid)["games"][0]["turn_started_at"] == clock.t


def test_turn_enforcement_and_illegal_moves(arena, clock):
    mid, ta, tb = start_match(arena, games=1, move_time_sec=30, base_time_sec=180)
    # Black tries to move first.
    with pytest.raises(ArenaError) as exc:
        arena.make_move(tb, "e7e5")
    assert exc.value.code == "not_your_turn"
    assert exc.value.status_code == 409
    clock.advance(2)
    # Illegal move by White, then a valid one. The clock keeps running.
    with pytest.raises(ArenaError) as exc:
        arena.make_move(ta, "e2e5")
    assert exc.value.code == "illegal_move"
    assert exc.value.status_code == 422
    legal = exc.value.extra["legal_moves"]
    assert {"uci": "e2e4", "san": "e4"} in legal
    clock.advance(3)
    res = arena.make_move(ta, "e2e4")
    assert res["move"]["san"] == "e4"
    assert res["move"]["uci"] == "e2e4"
    assert res["move"]["elapsed_sec"] == 5.0
    # 180 - 5 + 2 increment
    assert res["view"]["clocks"]["white_left"] == 177.0
    assert res["view"]["my_turn"] is False
    probe = arena.wait_probe(ta)
    assert probe["actionable"] is False and probe["reason"] == "opponent_turn"

    # SAN form for Black.
    clock.advance(1.25)
    res_b = arena.make_move(tb, "e7e5")
    assert res_b["move"]["san"] == "e5"
    assert res_b["move"]["elapsed_sec"] == 1.25
    assert res_b["view"]["clocks"]["black_left"] == 180 - 1.25 + 2
    assert res_b["view"]["score_text"] == "Alpha 0 : 0 Beta"

    st = arena.get_match(mid)
    game = st["games"][0]
    assert len(game["moves"]) == 2
    assert game["moves"][0]["san"] == "e4" and game["moves"][1]["san"] == "e5"
    assert game["rejected_attempts"] == {"A": 1, "B": 1}
    assert st["players"]["A"]["rejected_attempts"] == 1
    assert st["players"]["B"]["rejected_attempts"] == 1
    # Both legal moves and rejected attempts are stored.
    exp = arena.export_match(mid)
    assert len(exp["attempts"]) == 4
    assert sum(1 for a in exp["attempts"] if a["accepted"] == 0) == 2


def test_move_parsing_variants(arena, clock):
    mid, ta, tb = start_match(arena, games=1)
    clock.advance(1)
    # SAN with piece letter
    assert arena.make_move(ta, "Nf3")["move"]["uci"] == "g1f3"
    clock.advance(1)
    assert arena.make_move(tb, "d7-d5")["move"]["uci"] == "d7d5"
    clock.advance(1)
    # Lower-case uci with uppercase letter candidate
    assert arena.make_move(ta, "E2E4")["move"]["uci"] == "e2e4"
    clock.advance(1)
    assert arena.make_move(tb, "dxe4")["move"]["uci"] == "d5e4"
    clock.advance(1)
    # Castling by SAN and by zeros after developing
    assert arena.make_move(ta, "Be2")["move"]["san"] == "Be2"
    clock.advance(1)
    assert arena.make_move(tb, "Nc6")["move"]["san"] == "Nc6"
    clock.advance(1)
    assert arena.make_move(ta, "0-0")["move"]["san"] == "O-O"
    game = arena.get_match(mid)["games"][0]
    assert game["moves"][-1]["uci"] == "e1g1"
    assert len(game["moves"]) == 7


def test_promotion_requires_piece_and_accepts_uci(arena, clock):
    mid, ta, tb = start_match(arena, games=1)
    fen = "7k/4P3/8/8/8/8/8/K7 w - - 0 1"
    set_game_position(arena, mid, 1, fen, "w")
    clock.advance(1)
    with pytest.raises(ArenaError) as exc:
        arena.make_move(ta, "e7e8")
    assert exc.value.code == "illegal_move"
    assert "e7e8q" in exc.value.message
    assert "e7e8q" in exc.value.extra["legal_moves_text"]
    clock.advance(1)
    res = arena.make_move(ta, "e7e8q")
    assert res["move"]["san"] == "e8=Q+"
    fen_after = arena.get_match(mid)["games"][0]["fen"]
    assert "Q" in fen_after.split()[0]
    snapshot = chess.Board(fen_after)
    assert snapshot.piece_at(chess.E8) == chess.Piece(chess.QUEEN, chess.WHITE)


def test_castling_and_en_passant_rules(arena, clock):
    mid, ta, tb = start_match(arena, games=1)
    # En passant sequence: 1. e4 a6 2. e5 d5 3. exd6
    for token, mv in [(ta, "e2e4"), (tb, "a7a6"), (ta, "e4e5"), (tb, "d7d5")]:
        clock.advance(1)
        arena.make_move(token, mv)
    clock.advance(1)
    res = arena.make_move(ta, "exd6")
    assert res["move"]["san"] == "exd6"
    board = chess.Board(res["view"]["fen"])
    assert board.piece_at(chess.D6) == chess.Piece(chess.PAWN, chess.WHITE)
    assert board.piece_at(chess.D5) is None
    assert board.piece_at(chess.D7) is None


# ------------------------------------------------------------------ clocks
def test_per_move_time_limit_timeout(arena, clock):
    mid, ta, tb = start_match(arena, games=1, move_time_sec=10, base_time_sec=300, increment_sec=2)
    clock.advance(6)
    arena.make_move(ta, "e2e4")
    # White used 6s, keeps 300-6+2=296. Black's turn starts now.
    st = arena.get_match(mid)
    assert st["games"][0]["black_left"] == 300
    assert st["games"][0]["turn_deadline"] == clock.t + 10
    clock.advance(10.2)
    assert arena.check_timeouts() is True
    st = arena.get_match(mid)
    g = st["games"][0]
    assert g["status"] == "finished"
    assert g["termination"] == "timeout"
    assert g["result"] == "1-0" and g["winner_seat"] == "A"
    assert g["black_left"] == 290.0  # used the 10s per-move allowance, still had bank
    assert st["status"] == "finished"
    assert st["score"] == {"A": 1.0, "B": 0.0}
    assert st["players"]["B"]["timeouts"] == 1
    # A move arriving after the flag is rejected, and the result cannot change.
    with pytest.raises(ArenaError) as exc:
        arena.make_move(tb, "e7e5")
    assert exc.value.code in ("match_over", "timeout", "game_over")
    st2 = arena.get_match(mid)
    assert st2["games"][0]["result"] == "1-0"
    view = arena.player_state(tb)
    assert "Матч завершён" in view["message"]
    assert len(st2["games"][0]["moves"]) == 1


def test_bank_time_limit_timeout(arena, clock):
    mid, ta, tb = start_match(arena, games=1, move_time_sec=60, base_time_sec=30, increment_sec=0)
    st = arena.get_match(mid)
    assert st["games"][0]["turn_deadline"] == clock.t + 30
    clock.advance(30.01)
    with pytest.raises(ArenaError):
        arena.make_move(ta, "e2e4")
    st = arena.get_match(mid)
    g = st["games"][0]
    assert g["termination"] == "timeout" and g["winner_seat"] == "B"
    assert g["black_left"] == 30 and g["white_left"] == 0
    assert st["match_winner"] == "B"


def test_increment_and_fifty_move_clock_does_not_run_when_finished(arena, clock):
    mid, ta, tb = start_match(arena, games=1, move_time_sec=60, base_time_sec=120, increment_sec=3)
    clock.advance(10)
    arena.make_move(ta, "e2e4")
    assert arena.get_match(mid)["games"][0]["white_left"] == 113.0
    # Let black run out entirely; afterwards clocks never change.
    clock.advance(61)
    arena.check_timeouts()
    before = arena.get_match(mid)
    clock.advance(500)
    after = arena.get_match(mid)
    assert after["games"][0]["finished_at"] == before["games"][0]["finished_at"]
    assert after["games"][0]["black_left"] == before["games"][0]["black_left"]
    assert after["status"] == "finished"


# -------------------------------------------------------------- end rules
def test_stalemate(arena, clock):
    mid, ta, tb = start_match(arena, games=1)
    set_game_position(arena, mid, 1, "k7/8/1QK5/8/8/8/8/8 w - - 0 1", "w")
    clock.advance(1)
    res = arena.make_move(ta, "b6c7")
    view = res["view"]
    assert view["game_status"] == "finished"
    assert view["result"] == "1/2-1/2"
    assert view["termination"] == "stalemate"
    assert "Ничья" in view["game_result_text"]
    st = arena.get_match(mid)
    assert st["score"] == {"A": 0.5, "B": 0.5}
    assert st["match_winner"] is None


def test_insufficient_material(arena, clock):
    mid, ta, tb = start_match(arena, games=1)
    set_game_position(arena, mid, 1, "7k/8/8/8/8/8/6K1/8 w - - 0 1", "w")
    clock.advance(1)
    res = arena.make_move(ta, "g2g3")
    assert res["view"]["termination"] == "insufficient_material"
    assert res["view"]["result"] == "1/2-1/2"
    assert res["view"]["match_status"] == "finished"


def test_threefold_repetition_is_drawn(arena, clock):
    mid, ta, tb = start_match(arena, games=1)
    # Position after 1...Nf6 repeats after 3...Nf6 and 4.Ng1 — threefold.
    for token, mv in [(ta, "Nf3"), (tb, "Nf6"), (ta, "Ng1"), (tb, "Ng8"),
                      (ta, "Nf3"), (tb, "Nf6"), (ta, "Ng1")]:
        clock.advance(1)
        res = arena.make_move(token, mv)
    view = res["view"]
    assert view["game_status"] == "finished"
    assert view["termination"] == "threefold_repetition"
    assert view["result"] == "1/2-1/2"
    assert len(arena.get_match(mid)["games"][0]["moves"]) == 7
    with pytest.raises(ArenaError):
        arena.make_move(tb, "Ng8")


def test_resignation(arena, clock):
    mid, ta, tb = start_match(arena, games=1)
    clock.advance(2)
    arena.make_move(ta, "d2d4")
    clock.advance(1)
    res = arena.resign(tb)
    assert res["view"]["game_status"] == "finished"
    assert res["view"]["termination"] == "resignation"
    assert res["view"]["winner_seat"] == "A"
    assert res["view"]["result"] == "1-0"
    st = arena.get_match(mid)
    assert st["status"] == "finished" and st["match_winner"] == "A"
    with pytest.raises(ArenaError):
        arena.resign(tb)


def test_draw_offer_accept_and_decline_by_move(arena, clock):
    mid, ta, tb = start_match(arena, games=1)
    # Offer out of turn is rejected.
    with pytest.raises(ArenaError) as exc:
        arena.draw_action(tb, "offer")
    assert exc.value.code == "not_your_turn"

    clock.advance(1)
    offer = arena.draw_action(ta, "offer")
    assert offer["view"]["my_draw_offer_pending"] is True
    # B cannot accept before A has moved / while it is not B's turn.
    with pytest.raises(ArenaError):
        arena.draw_action(tb, "accept")
    clock.advance(1)
    after_move = arena.make_move(ta, "e2e4")
    assert after_move["view"]["draw_offer_by"] == "A"
    clock.advance(1)
    # B declines by making a move -> offer disappears.
    res = arena.make_move(tb, "e7e5")
    assert res["view"]["draw_offer_by"] is None
    assert res["view"]["game_status"] == "active"
    # A offers again on their turn, moves, then B accepts.
    clock.advance(1)
    arena.draw_action(ta, "offer")
    clock.advance(1)
    arena.make_move(ta, "Nf3")
    clock.advance(1)
    accept = arena.draw_action(tb, "accept")
    assert accept["view"]["game_status"] == "finished"
    assert accept["view"]["result"] == "1/2-1/2"
    assert accept["view"]["termination"] == "agreement"
    st = arena.get_match(mid)
    assert st["status"] == "finished"
    assert st["score"] == {"A": 0.5, "B": 0.5}


def test_draw_offer_explicit_decline(arena, clock):
    mid, ta, tb = start_match(arena, games=1)
    clock.advance(1)
    arena.draw_action(ta, "offer")
    clock.advance(1)
    arena.make_move(ta, "e2e4")
    clock.advance(1)
    declined = arena.draw_action(tb, "decline")
    assert declined["view"]["draw_offer_by"] is None
    assert declined["view"]["game_status"] == "active"
    clock.advance(1)
    arena.make_move(tb, "e7e5")
    assert arena.get_match(mid)["games"][0]["status"] == "active"


# -------------------------------------------------------------- multi-game
def test_multi_game_flow_alternating_colors_and_score(arena, clock):
    mid, ta, tb = start_match(
        arena, games=2, move_time_sec=30, base_time_sec=60, increment_sec=0, color_mode="alternate"
    )
    # Game 1: Scholar's mate by A (White).
    for token, mv in [
        (ta, "e2e4"), (tb, "e7e5"), (ta, "Qd1h5"), (tb, "b8c6"),
        (ta, "f1c4"), (tb, "g8f6"), (ta, "Qh5f7"),
    ]:
        clock.advance(1)
        res = arena.make_move(token, mv)
    assert res["move"]["san"] == "Qxf7#"
    assert res["view"]["game_status"] == "finished"
    assert res["view"]["match_status"] == "active"
    assert res["view"]["score_text"] == "Alpha 1 : 0 Beta"
    assert res["view"]["next_game_no"] == 2
    # Between games the session is told to continue automatically via join_game.
    assert "Матч ещё идёт" in res["view"]["message"]
    assert "chess_join_game" in res["view"]["message"] and "партии 2" in res["view"]["message"]
    # Between games: both players are woken up with the finished game, not the next one.
    st = arena.get_match(mid)
    assert st["current_game_no"] == 1
    assert st["next_game_no"] == 2
    probe_a = arena.wait_probe(ta)
    probe_b = arena.wait_probe(tb)
    assert probe_a["actionable"] and probe_a["reason"] == "game_finished"
    assert probe_b["actionable"] and probe_b["reason"] == "game_finished"
    assert probe_a["view"]["game_no"] == 1
    assert probe_a["view"]["my_color"] == "w"
    # Without the next prompt, state stays on the finished game; moves are rejected.
    with pytest.raises(ArenaError) as exc:
        arena.make_move(ta, "e2e4")
    assert exc.value.code == "game_over"

    # Next prompt: A joins first. Current game advances to 2 (pending), colors swap.
    clock.advance(5)
    ja = arena.join_game(ta)
    assert ja["view"]["game_no"] == 2
    assert ja["view"]["game_status"] == "pending"
    assert "Переход к партии 2" in ja["note"]
    assert ja["view"]["my_color"] == "b"  # A is Black in game 2
    assert ja["view"]["my_ready"] is True and ja["view"]["opponent_ready"] is False
    st = arena.get_match(mid)
    assert st["current_game_no"] == 2 and st["next_game_no"] is None
    probe_a = arena.wait_probe(ta)
    assert probe_a["actionable"] is False and probe_a["reason"] == "waiting_opponent"
    # B (White in game 2) joins and the game starts with fresh clocks.
    jb = arena.join_game(tb)
    assert jb["view"]["game_status"] == "active"
    assert jb["view"]["my_color"] == "w" and jb["view"]["my_turn"] is True
    st = arena.get_match(mid)
    g2 = st["games"][1]
    assert g2["white_seat"] == "B" and g2["black_seat"] == "A"
    assert g2["white_left"] == 60 and g2["black_left"] == 60
    assert st["status"] == "active"

    # Game 2: B (White in game 2) checkmates A with the same line.
    for token, mv in [
        (tb, "e2e4"), (ta, "e7e5"), (tb, "Qd1h5"), (ta, "b8c6"),
        (tb, "f1c4"), (ta, "g8f6"), (tb, "Qh5f7"),
    ]:
        clock.advance(1)
        res = arena.make_move(token, mv)
    view = res["view"]
    assert view["game_status"] == "finished"
    assert view["match_status"] == "finished"
    assert view["score_text"] == "Alpha 1 : 1 Beta"
    assert view["match_winner_name"] is None
    assert "Ничья в матче" in view["message"]
    st = arena.get_match(mid)
    assert st["status"] == "finished" and st["match_winner"] is None
    assert st["players"]["A"]["wins"] == 1 and st["players"]["B"]["wins"] == 1
    assert st["players"]["A"]["avg_move_sec"] == 1.0
    assert st["players"]["A"]["moves"] == 7
    assert st["match_winner"] is None
    assert arena.wait_probe(ta)["reason"] == "match_finished"
    late_join = arena.join_game(tb)
    assert late_join["joined"] is False
    assert "завершён" in late_join["note"].lower()


def test_multi_game_fixed_colors_and_custom_names(arena, clock):
    mid, ta, tb = start_match(
        arena, games=3, player_a="Model A", player_b="Model B", color_mode="fixed", first_white="A"
    )
    clock.advance(1)
    arena.resign(ta)  # Beta leads 1:0
    st = arena.get_match(mid)
    assert st["next_game_no"] == 2 and st["score"] == {"A": 0.0, "B": 1.0}
    ja = arena.join_game(ta)
    # Colors are fixed, so A is still White.
    assert ja["view"]["game_no"] == 2 and ja["view"]["my_color"] == "w"
    jb = arena.join_game(tb)
    assert jb["view"]["my_color"] == "b" and jb["view"]["game_status"] == "active"
    clock.advance(1)
    arena.draw_action(ta, "offer")
    clock.advance(1)
    arena.make_move(ta, "e2e4")
    clock.advance(1)
    arena.draw_action(tb, "accept")
    st = arena.get_match(mid)
    assert st["score"] == {"A": 0.5, "B": 1.5}
    assert st["next_game_no"] == 3
    assert st["status"] == "active"


def test_timeout_ends_multi_game_match(arena, clock):
    mid, ta, tb = start_match(arena, games=2, move_time_sec=5, base_time_sec=60, increment_sec=0)
    clock.advance(1)
    arena.make_move(ta, "e2e4")
    clock.advance(14)  # The 5s per-move limit has long expired for Black.
    arena.check_timeouts()
    st = arena.get_match(mid)
    assert st["games"][0]["termination"] == "timeout"
    assert st["games"][0]["winner_seat"] == "A"
    assert st["score"] == {"A": 1.0, "B": 0.0}
    # If both time out? Only the side to move can time out. Game 2 starts when both join.
    ja = arena.join_game(ta)
    jb = arena.join_game(tb)
    assert ja["view"]["game_no"] == 2
    st = arena.get_match(mid)
    assert st["games"][1]["status"] == "active"
    clock.advance(36)
    # It is game 2, White is B; B times out after 5s per-move limit.
    assert arena.check_timeouts() is True
    st = arena.get_match(mid)
    assert st["games"][1]["termination"] == "timeout"
    # A (Black in game 2) wins, so A wins the match 2:0.
    assert st["score"] == {"A": 2.0, "B": 0.0}
    assert st["status"] == "finished" and st["match_winner"] == "A"


# -------------------------------------------------------------- persistence
def test_persistence_across_restart_and_expired_clock(db_path, clock):
    first = Arena(db_path, now_fn=clock)
    mid, ta, tb = start_match(first, games=2, move_time_sec=30, base_time_sec=300, increment_sec=1)
    clock.advance(4)
    first.make_move(ta, "e2e4")
    first.close()

    clock.advance(10)  # Black has 20s left; clock keeps running across restart.
    second = Arena(db_path, now_fn=clock)
    try:
        st = second.get_match(mid)
        assert st["status"] == "active"
        assert st["games"][0]["moves"][0]["san"] == "e4"
        view = second.player_state(tb)
        assert view["my_turn"] is True and view["my_color"] == "b"
        assert 19.0 <= view["clocks"]["turn_remaining_sec"] <= 20.0
        clock.advance(21)  # Total 31s since turn start -> expired on restart.
        assert second.check_timeouts() is True
        st = second.get_match(mid)
        assert st["games"][0]["termination"] == "timeout"
        assert st["games"][0]["winner_seat"] == "A"
        assert st["next_game_no"] == 2
    finally:
        second.close()


def test_pgn_and_export(arena, clock):
    mid, ta, tb = start_match(arena, games=2, player_a="White Bot", player_b="Black Bot")
    for token, mv in [(ta, "e2e4"), (tb, "e7e5"), (ta, "g1f3"), (tb, "b8c6")]:
        clock.advance(1.5)
        arena.make_move(token, mv)
    clock.advance(1)
    arena.resign(tb)  # Black resigns game 1; White wins.
    pgn_text = arena.get_pgn(mid, 1)
    parsed = chess.pgn.read_game(io.StringIO(pgn_text))
    assert parsed is not None
    assert parsed.headers["White"] == "White Bot"
    assert parsed.headers["Black"] == "Black Bot"
    assert parsed.headers["Result"] == "1-0"
    assert parsed.headers["Round"] == "1"
    assert parsed.headers["Termination"] == "normal"
    moves = list(parsed.mainline_moves())
    assert [m.uci() for m in moves] == ["e2e4", "e7e5", "g1f3", "b8c6"]
    comments = [node.comment for node in list(parsed.mainline())[1:]]
    assert all("[%clk" in c and "[%emt" in c for c in comments)
    combined = arena.get_pgn(mid)
    games = []
    stream = io.StringIO(combined)
    while True:
        g = chess.pgn.read_game(stream)
        if g is None:
            break
        games.append(g)
    assert len(games) == 2
    assert games[1].headers["Result"] == "*"  # pending game 2
    exp = arena.export_match(mid)
    raw = json.dumps(exp, ensure_ascii=False)
    assert ta not in raw and tb not in raw
    assert exp["match"]["games"][0]["pgn"].startswith("[Event ")
    assert len(exp["attempts"]) == 4


def test_player_view_and_text_format(arena, clock):
    mid, ta, tb = start_match(
        arena, games=1, player_a="Alpha", player_b="Beta", move_time_sec=60,
        base_time_sec=180, increment_sec=2
    )
    clock.advance(1)
    arena.make_move(ta, "e2e4")
    view = arena.player_state(tb)
    text = format_view(view)
    assert "Партия 1 из 1" in text
    assert "играете за ЧЁРНЫХ" in text
    assert "Ваш ход" in text
    assert "e7e5 (e5)" in text
    assert "FEN:" in text and "Доска" in text
    assert view["legal_moves"] and view["my_turn"] is True
    # The view is JSON-serialisable and never contains tokens.
    dumped = json.dumps(view, ensure_ascii=False)
    assert ta not in dumped and tb not in dumped
    err = format_error(422, {"detail": "Ход отклонён.", "extra": {"legal_moves_text": "e2e4 (e4)"}})
    assert "Легальные ходы" in err
