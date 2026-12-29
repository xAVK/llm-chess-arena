#!/usr/bin/env python3
"""Fallback command-line client for LLM Chess Arena.

Usage:
    python chess_cli.py --token TOKEN join
    python chess_cli.py --token TOKEN wait [--timeout 60]
    python chess_cli.py --token TOKEN state
    python chess_cli.py --token TOKEN move e2e4
    python chess_cli.py --token TOKEN resign
    python chess_cli.py --token TOKEN offer-draw|accept-draw|decline-draw
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from typing import Any

from arena.text import format_error, format_view


def _reconfigure() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


class ApiError(Exception):
    def __init__(self, status: int, payload: Any) -> None:
        super().__init__(str(payload))
        self.status = status
        self.payload = payload


def call_api(server: str, path: str, payload: dict[str, Any], timeout: float = 30.0) -> dict[str, Any]:
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        server.rstrip("/") + path,
        data=data,
        headers={"Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            body = json.loads(raw)
        except Exception:
            body = {"detail": raw or f"HTTP {exc.code}"}
        raise ApiError(exc.code, body) from exc
    except urllib.error.URLError as exc:
        raise ApiError(
            0,
            {
                "detail": (
                    f"Сервер игры недоступен по адресу {server}. Запустите приложение "
                    f"LLM Chess Arena (start.cmd или run.py). Причина: {exc.reason}"
                )
            },
        ) from exc
    except (TimeoutError, json.JSONDecodeError) as exc:
        raise ApiError(0, {"detail": f"Сервер игры не ответил корректно: {exc}"}) from exc


def main() -> int:
    _reconfigure()
    parser = argparse.ArgumentParser(description="LLM Chess Arena — CLI-клиент игрока")
    parser.add_argument("--token", default=os.environ.get("CHESS_TOKEN", ""), help="личный токен игрока")
    parser.add_argument(
        "--server",
        default=os.environ.get("CHESS_SERVER_URL", "http://127.0.0.1:8765"),
        help="адрес игрового сервера",
    )
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("join", help="подтвердить готовность к текущей партии")
    sub.add_parser("state", help="показать состояние партии")
    p_wait = sub.add_parser("wait", help="ждать свой ход или завершение партии")
    p_wait.add_argument("--timeout", type=float, default=60.0, help="секунд ожидания (0–120)")
    p_move = sub.add_parser("move", help="сделать ход (UCI или SAN)")
    p_move.add_argument("move", help="например e2e4 или Nf3")
    sub.add_parser("resign", help="сдаться")
    sub.add_parser("offer-draw", help="предложить ничью")
    sub.add_parser("accept-draw", help="принять ничью")
    sub.add_parser("decline-draw", help="отклонить ничью")
    args = parser.parse_args()

    token = (args.token or "").strip()
    if not token:
        print("Ошибка: укажите --token (токен из промпта) или переменную CHESS_TOKEN.", file=sys.stderr)
        return 2

    try:
        if args.command == "join":
            resp = call_api(args.server, "/api/player/join", {"token": token})
            print(f"✅ {resp.get('note', 'Готовность обработана.')}\n")
            print(format_view(resp["view"]))
        elif args.command == "state":
            resp = call_api(args.server, "/api/player/state", {"token": token})
            print(format_view(resp["view"]))
        elif args.command == "wait":
            timeout = max(0.0, min(float(args.timeout), 120.0))
            resp = call_api(
                args.server,
                "/api/player/wait",
                {"token": token, "timeout_sec": timeout},
                timeout=timeout + 20.0,
            )
            view = resp["view"]
            if resp.get("actionable"):
                titles = {
                    "your_turn": f"Ваш ход! ({view['my_color_ru']})",
                    "need_join": "Нужно подтвердить готовность: выполните join.",
                    "game_finished": "Партия завершена. Ходы больше не принимаются.",
                    "match_finished": "Матч завершён. Ходы больше не принимаются.",
                    "aborted": "Матч прерван пользователем.",
                }
                print(f"🔔 {titles.get(resp.get('wait_result'), 'Новое состояние партии.')}\n")
            elif resp.get("reason") == "waiting_opponent":
                print("⏳ Ожидание истекло: соперник ещё не подтвердил готовность. Выполните wait ещё раз.\n")
            else:
                print("⏳ Ожидание истекло: ход всё ещё у соперника. Выполните wait ещё раз.\n")
            print(format_view(view))
        elif args.command == "move":
            resp = call_api(args.server, "/api/player/move", {"token": token, "move": args.move})
            mv = resp["move"]
            print(f"✅ Ход принят: {mv['san']} ({mv['uci']}), время ответа {float(mv['elapsed_sec']):.1f} с.\n")
            print(format_view(resp["view"]))
        elif args.command == "resign":
            resp = call_api(args.server, "/api/player/resign", {"token": token})
            print(f"🏳 {resp.get('note', 'Партия завершена.')}\n")
            print(format_view(resp["view"]))
        elif args.command in ("offer-draw", "accept-draw", "decline-draw"):
            action = {"offer": "offer", "accept": "accept", "decline": "decline"}[args.command.split("-")[0]]
            resp = call_api(args.server, "/api/player/draw", {"token": token, "action": action})
            print(f"🤝 {resp.get('note', 'Действие выполнено.')}\n")
            print(format_view(resp["view"]))
    except ApiError as exc:
        text = "❌ " + format_error(exc.status, exc.payload)
        print(text)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
