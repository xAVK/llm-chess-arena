from __future__ import annotations

import time

import pytest
from fastapi.testclient import TestClient

from arena.engine import Arena
from server import create_app
from tests.test_engine import FakeClock


@pytest.fixture()
def api(tmp_path):
    clock = FakeClock()
    game_arena = Arena(tmp_path / "api.db", now_fn=clock)
    app = create_app(game_arena)
    with TestClient(app) as client:
        yield client, game_arena, clock
    game_arena.close()


def create_via_api(client: TestClient, **overrides):
    body = {
        "games": 2,
        "player_a": "Alpha",
        "player_b": "Beta",
        "move_time_sec": 60,
        "base_time_sec": 300,
        "increment_sec": 2,
        "color_mode": "alternate",
        "first_white": "A",
    }
    body.update(overrides)
    resp = client.post("/api/matches", json=body)
    assert resp.status_code == 200, resp.text
    return resp.json()


def test_bootstrap_health_and_active_conflict(api):
    client, arena, clock = api
    assert client.get("/api/health").json()["ok"] is True
    boot = client.get("/api/bootstrap").json()
    assert boot["active_match_id"] is None and boot["matches"] == []
    assert "project_dir" in boot["app"] and boot["app"]["server_url"].startswith("http://")
    assert client.get("/").status_code == 200

    created = create_via_api(client)
    mid, ta, tb = created["match"]["id"], created["tokens"]["A"], created["tokens"]["B"]
    boot = client.get("/api/bootstrap").json()
    assert boot["active_match_id"] == mid
    assert boot["active_match"]["id"] == mid
    assert ta not in str(boot) and tb not in str(boot)

    conflict = client.post("/api/matches", json={"games": 1})
    assert conflict.status_code == 409
    assert conflict.json()["code"] == "active_match_exists"

    created2 = client.post("/api/matches", json={"games": 1, "abort_active": True})
    assert created2.status_code == 200
    old = client.get(f"/api/matches/{mid}").json()
    assert old["status"] == "aborted"
    assert client.post(f"/api/matches/{mid}/abort").status_code == 200  # idempotent
    assert client.get("/api/matches/nope").status_code == 404

    validation = client.post("/api/matches", json={"games": -2, "abort_active": True})
    assert validation.status_code == 422
    assert "Количество партий" in validation.json()["detail"]


def test_player_api_flow_and_errors(api):
    client, arena, clock = api
    created = create_via_api(client, games=1)
    mid, ta, tb = created["match"]["id"], created["tokens"]["A"], created["tokens"]["B"]

    bad = client.post("/api/player/state", json={"token": "wrong-token-12345"})
    assert bad.status_code == 401 and "токен" in bad.json()["detail"].lower()

    # Before joining, wait asks for join.
    wait_b = client.post("/api/player/wait", json={"token": tb, "timeout_sec": 0}).json()
    assert wait_b["actionable"] is True and wait_b["wait_result"] == "need_join"
    join_a = client.post("/api/player/join", json={"token": ta}).json()
    assert join_a["joined"] is True
    assert join_a["view"]["game_status"] == "pending"
    wait_a = client.post("/api/player/wait", json={"token": ta, "timeout_sec": 0}).json()
    assert wait_a["actionable"] is False and wait_a["reason"] == "waiting_opponent"
    assert "ожидание" in wait_a["view"]["message"].lower() or "ожидается" in wait_a["view"]["message"].lower()

    join_b = client.post("/api/player/join", json={"token": tb}).json()
    assert join_b["view"]["game_status"] == "active"
    wait_a = client.post("/api/player/wait", json={"token": ta, "timeout_sec": 0}).json()
    assert wait_a["actionable"] is True and wait_a["wait_result"] == "your_turn"
    wait_b = client.post("/api/player/wait", json={"token": tb, "timeout_sec": 0}).json()
    assert wait_b["actionable"] is False and wait_b["reason"] == "opponent_turn"

    clock.advance(2)
    bad_move = client.post("/api/player/move", json={"token": ta, "move": "e2e5"})
    assert bad_move.status_code == 422
    body = bad_move.json()
    assert body["code"] == "illegal_move"
    assert any(m["uci"] == "e2e4" for m in body["extra"]["legal_moves"])
    assert "Легальные ходы" in body["detail"]

    wrong_turn = client.post("/api/player/move", json={"token": tb, "move": "e7e5"})
    assert wrong_turn.status_code == 409 and wrong_turn.json()["code"] == "not_your_turn"

    clock.advance(1)
    good = client.post("/api/player/move", json={"token": ta, "move": "e2e4"})
    assert good.status_code == 200
    assert good.json()["move"]["san"] == "e4"
    assert good.json()["view"]["clocks"]["white_left"] == 299.0

    # Direct long-poll returns as soon as Black moves.
    started = time.monotonic()
    clock.advance(1)
    moved = client.post("/api/player/move", json={"token": tb, "move": "e7e5"})
    assert moved.status_code == 200
    wait_a = client.post("/api/player/wait", json={"token": ta, "timeout_sec": 0}).json()
    assert wait_a["actionable"] is True and wait_a["wait_result"] == "your_turn"
    assert time.monotonic() - started < 2

    state = client.get(f"/api/matches/{mid}").json()
    assert len(state["games"][0]["moves"]) == 2
    assert state["games"][0]["moves"][1]["elapsed_sec"] == 1.0
    assert state["score"] == {"A": 0.0, "B": 0.0}


def test_wait_long_poll_wakes_opponent_when_turn_arrives(api):
    client, arena, clock = api
    created = create_via_api(client, games=1)
    ta, tb = created["tokens"]["A"], created["tokens"]["B"]
    client.post("/api/player/join", json={"token": ta})
    client.post("/api/player/join", json={"token": tb})
    # It is White's turn. Black waits in a thread; White moves and Black's wait must wake.
    import threading

    result: dict = {}

    def waiter():
        result["resp"] = client.post("/api/player/wait", json={"token": tb, "timeout_sec": 3}).json()

    thread = threading.Thread(target=waiter)
    thread.start()
    time.sleep(0.25)
    clock.advance(0.5)
    move = client.post("/api/player/move", json={"token": ta, "move": "d2d4"})
    assert move.status_code == 200
    thread.join(timeout=5)
    assert result["resp"]["actionable"] is True and result["resp"]["wait_result"] == "your_turn"
    assert result["resp"]["view"]["my_color"] == "b"


def test_timeout_watchdog_via_api(api):
    client, arena, clock = api
    created = create_via_api(client, games=1, move_time_sec=5, base_time_sec=60, increment_sec=0)
    mid, ta, tb = created["match"]["id"], created["tokens"]["A"], created["tokens"]["B"]
    client.post("/api/player/join", json={"token": ta})
    client.post("/api/player/join", json={"token": tb})
    clock.advance(5.5)
    deadline = time.monotonic() + 2.0
    state = None
    while time.monotonic() < deadline:
        state = client.get(f"/api/matches/{mid}").json()
        if state["games"][0]["status"] == "finished":
            break
        time.sleep(0.05)
    assert state["games"][0]["status"] == "finished"
    assert state["games"][0]["termination"] == "timeout"
    assert state["games"][0]["winner_seat"] == "B"
    assert state["status"] == "finished"


def test_pgn_export_and_websocket(api):
    client, arena, clock = api
    created = create_via_api(client, games=1, player_a="White Bot", player_b="Black Bot")
    mid, ta, tb = created["match"]["id"], created["tokens"]["A"], created["tokens"]["B"]
    client.post("/api/player/join", json={"token": ta})
    client.post("/api/player/join", json={"token": tb})
    clock.advance(1)
    client.post("/api/player/move", json={"token": ta, "move": "e2e4"})
    clock.advance(1)
    client.post("/api/player/move", json={"token": tb, "move": "e7e5"})
    clock.advance(1)
    client.post("/api/player/draw", json={"token": ta, "action": "offer"})
    clock.advance(1)
    client.post("/api/player/move", json={"token": ta, "move": "g1f3"})
    clock.advance(1)
    draw = client.post("/api/player/draw", json={"token": tb, "action": "accept"})
    assert draw.status_code == 200
    assert draw.json()["view"]["result"] == "1/2-1/2"

    pgn = client.get(f"/api/matches/{mid}/pgn")
    assert pgn.status_code == 200
    assert "White Bot" in pgn.text and "1/2-1/2" in pgn.text
    assert "attachment" in pgn.headers["content-disposition"]
    pgn_single = client.get(f"/api/matches/{mid}/games/1/pgn")
    assert pgn_single.status_code == 200 and "Nf3" in pgn_single.text

    exp = client.get(f"/api/matches/{mid}/export.json")
    assert exp.status_code == 200
    data = exp.json()
    assert data["format"] == "llm-chess-arena-export-v1"
    assert len(data["match"]["games"][0]["moves"]) == 3
    assert ta not in exp.text and tb not in exp.text

    with client.websocket_connect("/ws") as ws:
        first = ws.receive_json()
        assert first["type"] == "snapshot"
        assert first["latest_match"]["id"] == mid
        assert first["latest_match"]["status"] == "finished"
        assert first["active_match_id"] is None
        ws.send_text("ping")
        got_pong = False
        for _ in range(5):
            msg = ws.receive_json()
            if msg.get("type") == "pong":
                got_pong = True
                break
        assert got_pong
