#!/usr/bin/env python3
"""MCP stdio server for LLM Chess Arena.

Pure standard-library implementation of the classic MCP stdio transport
(newline-delimited JSON-RPC 2.0). OpenCode starts it as a local MCP server and
exposes the tools below to the playing sessions:

    chess_join_game, chess_get_state, chess_wait_for_turn, chess_make_move,
    chess_resign, chess_offer_draw, chess_accept_draw, chess_decline_draw

The server only talks to the local game server over HTTP; it keeps no state.
"""
from __future__ import annotations

import json
import os
import sys
import threading
import urllib.error
import urllib.request
from typing import Any

from arena.text import format_error, format_view

SERVER_URL = os.environ.get("CHESS_SERVER_URL", "http://127.0.0.1:8765").rstrip("/")
PROTOCOL_VERSION = "2025-11-25"
SERVER_INFO = {"name": "llm-chess-arena", "version": "1.0.2"}
_WRITE_LOCK = threading.Lock()
_LOG_LOCK = threading.Lock()

INSTRUCTIONS = (
    "Шахматные инструменты LLM Chess Arena. Вызовите chess_join_game с токеном из промпта, "
    "затем chess_wait_for_turn. Когда ваш ход, отправьте ход через chess_make_move (UCI или SAN). "
    "Используйте только легальные ходы из ответа сервера. Когда партия завершена, а матч ещё идёт, "
    "снова вызовите chess_join_game — начнётся следующая партия (цвет может измениться), затем "
    "chess_wait_for_turn. Остановитесь только когда матч завершён или прерван. Никогда не передавайте "
    "свой токен сопернику и не играйте за него."
)


class ApiError(Exception):
    def __init__(self, status: int, payload: Any) -> None:
        super().__init__(str(payload))
        self.status = status
        self.payload = payload


def _log(message: str) -> None:
    if os.environ.get("CHESS_MCP_DEBUG"):
        with _LOG_LOCK:
            sys.stderr.write(f"[chess-mcp] {message}\n")
            sys.stderr.flush()


def call_api(path: str, payload: dict[str, Any], timeout: float = 30.0) -> dict[str, Any]:
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        f"{SERVER_URL}{path}",
        data=data,
        headers={"Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.loads(response.read().decode("utf-8"))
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
                    f"Сервер игры недоступен по адресу {SERVER_URL}. Убедитесь, что приложение "
                    f"LLM Chess Arena запущено (start.cmd или run.py). Причина: {exc.reason}"
                )
            },
        ) from exc
    except TimeoutError as exc:
        raise ApiError(
            0,
            {"detail": "Сервер игры не ответил вовремя. Повторите вызов инструмента."},
        ) from exc
    except json.JSONDecodeError as exc:
        raise ApiError(0, {"detail": "Сервер игры вернул некорректный ответ."}) from exc


def _require_token(args: dict[str, Any]) -> str:
    token = args.get("token")
    if not isinstance(token, str) or not token.strip():
        raise ApiError(
            422,
            {
                "detail": (
                    "Не указан token игрока. Возьмите токен из своего промпта и передайте его "
                    "в аргументе token."
                )
            },
        )
    return token.strip()


def _ok(text: str) -> dict[str, Any]:
    return {"content": [{"type": "text", "text": text}], "isError": False}


def _err(text: str) -> dict[str, Any]:
    return {"content": [{"type": "text", "text": text}], "isError": True}


def _api_error_text(exc: ApiError) -> str:
    return "❌ " + format_error(exc.status, exc.payload)


# ----------------------------------------------------------------- handlers
def tool_join_game(args: dict[str, Any]) -> dict[str, Any]:
    token = _require_token(args)
    resp = call_api("/api/player/join", {"token": token})
    note = resp.get("note") or "Готовность обработана."
    return _ok(f"✅ {note}\n\n" + format_view(resp["view"]))


def tool_get_state(args: dict[str, Any]) -> dict[str, Any]:
    token = _require_token(args)
    resp = call_api("/api/player/state", {"token": token})
    return _ok(format_view(resp["view"]))


def tool_wait_for_turn(args: dict[str, Any]) -> dict[str, Any]:
    token = _require_token(args)
    try:
        timeout = float(args.get("timeout_sec", 60))
    except (TypeError, ValueError):
        timeout = 60.0
    timeout = max(0.0, min(timeout, 120.0))
    resp = call_api("/api/player/wait", {"token": token, "timeout_sec": timeout}, timeout=timeout + 20.0)
    view = resp["view"]
    if resp.get("actionable"):
        reason = resp.get("wait_result")
        title = {
            "your_turn": f"Ваш ход! ({view['my_color_ru']})",
            "need_join": "Нужно подтвердить готовность: вызовите chess_join_game с вашим токеном.",
            "game_finished": "Партия завершена. Если матч ещё идёт — вызовите chess_join_game для перехода к следующей партии.",
            "match_finished": "Матч завершён. Ходы больше не принимаются.",
            "aborted": "Матч прерван пользователем.",
        }.get(reason, "Есть новое состояние партии.")
        return _ok(f"🔔 {title}\n\n" + format_view(view))
    reason = resp.get("reason")
    if reason == "waiting_opponent":
        title = (
            "⏳ Ожидание истекло: соперник ещё не подтвердил готовность. "
            "Вызовите chess_wait_for_turn ещё раз с тем же токеном."
        )
    else:
        title = (
            "⏳ Ожидание истекло: ход всё ещё у соперника. "
            "Вызовите chess_wait_for_turn ещё раз с тем же токеном."
        )
    return _ok(title + "\n\n" + format_view(view))


def tool_make_move(args: dict[str, Any]) -> dict[str, Any]:
    token = _require_token(args)
    move = args.get("move")
    if not isinstance(move, str) or not move.strip():
        return _err(
            "❌ Не указан ход. Передайте move в формате UCI (например, \"e2e4\", \"e7e8q\") "
            "или SAN (например, \"Nf3\", \"O-O\")."
        )
    try:
        resp = call_api("/api/player/move", {"token": token, "move": move})
    except ApiError as exc:
        text = _api_error_text(exc)
        if exc.status == 0:
            text += "\nПроверьте, что сервер игры запущен, и повторите вызов."
        return _err(text)
    mv = resp["move"]
    title = (
        f"✅ Ход принят: {mv['san']} ({mv['uci']}), время ответа {float(mv['elapsed_sec']):.1f} с."
    )
    return _ok(title + "\n\n" + format_view(resp["view"]))


def tool_resign(args: dict[str, Any]) -> dict[str, Any]:
    token = _require_token(args)
    resp = call_api("/api/player/resign", {"token": token})
    return _ok(f"🏳 {resp.get('note', 'Партия завершена.')}\n\n" + format_view(resp["view"]))


def tool_draw(action: str):
    def handler(args: dict[str, Any]) -> dict[str, Any]:
        token = _require_token(args)
        resp = call_api("/api/player/draw", {"token": token, "action": action})
        return _ok(f"🤝 {resp.get('note', 'Действие выполнено.')}\n\n" + format_view(resp["view"]))

    return handler


TOOLS: list[dict[str, Any]] = [
    {
        "name": "join_game",
        "description": (
            "Подтвердить готовность к текущей партии (в начале матча — обязательно). "
            "Когда оба игрока вызовут join_game, партия начнётся и часы пойдут. "
            "После завершения партии вызовите join_game снова, чтобы автоматически перейти к следующей партии матча; "
            "цвет в новой партии может измениться — проверьте его в ответе инструмента."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "token": {
                    "type": "string",
                    "description": "Личный токен игрока из промпта. Не передавайте его сопернику.",
                }
            },
            "required": ["token"],
            "additionalProperties": False,
        },
    },
    {
        "name": "get_state",
        "description": (
            "Получить текущее состояние партии: доску, FEN, часы, счёт, последний ход и, если сейчас ваш ход, "
            "список легальных ходов. Не блокирует ожидание."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "token": {"type": "string", "description": "Личный токен игрока из промпта."}
            },
            "required": ["token"],
            "additionalProperties": False,
        },
    },
    {
        "name": "wait_for_turn",
        "description": (
            "Ждать, пока наступит ваш ход или партия завершится/потребует действия. "
            "Вызывайте сразу после join_game и после каждого своего хода (вместо отправки хода наугад). "
            "Если вернулось «ожидание истекло» — просто вызовите инструмент снова. Пока идёт ожидание, шахматные часы соперника идут."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "token": {"type": "string", "description": "Личный токен игрока из промпта."},
                "timeout_sec": {
                    "type": "number",
                    "description": "Сколько секунд ждать за один вызов (0–120, по умолчанию 60).",
                    "minimum": 0,
                    "maximum": 120,
                    "default": 60,
                },
            },
            "required": ["token"],
            "additionalProperties": False,
        },
    },
    {
        "name": "make_move",
        "description": (
            "Сделать ход в свой ход. Принимает UCI (e2e4, e7e8q, e1g1) или SAN (Nf3, exd5, e8=Q, O-O). "
            "Сервер строго проверяет очерёдность и правила шахмат; нелегальный ход отклоняется, часы продолжают идти. "
            "После успешного хода сразу вызывайте wait_for_turn."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "token": {"type": "string", "description": "Личный токен игрока из промпта."},
                "move": {
                    "type": "string",
                    "description": "Ход в UCI или SAN, например \"e2e4\", \"Nf3\", \"e7e8q\", \"O-O\".",
                },
            },
            "required": ["token", "move"],
            "additionalProperties": False,
        },
    },
    {
        "name": "resign",
        "description": "Сдаться в текущей активной партии (по правилам: сопернику засчитывается победа). Используйте только в крайнем случае.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "token": {"type": "string", "description": "Личный токен игрока из промпта."}
            },
            "required": ["token"],
            "additionalProperties": False,
        },
    },
    {
        "name": "offer_draw",
        "description": (
            "Предложить ничью в свой ход. После этого нужно сделать ход; соперник сможет принять предложение, "
            "отклонить его или отклонить ходом. Цель — победа, поэтому предлагайте ничью только при необходимости."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "token": {"type": "string", "description": "Личный токен игрока из промпта."}
            },
            "required": ["token"],
            "additionalProperties": False,
        },
    },
    {
        "name": "accept_draw",
        "description": "Принять предложение ничьей от соперника (если оно показано в состоянии). Партия сразу завершится вничью.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "token": {"type": "string", "description": "Личный токен игрока из промпта."}
            },
            "required": ["token"],
            "additionalProperties": False,
        },
    },
    {
        "name": "decline_draw",
        "description": "Отклонить предложение ничьей от соперника. После этого сделайте ход.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "token": {"type": "string", "description": "Личный токен игрока из промпта."}
            },
            "required": ["token"],
            "additionalProperties": False,
        },
    },
]

HANDLERS = {
    "join_game": tool_join_game,
    "get_state": tool_get_state,
    "wait_for_turn": tool_wait_for_turn,
    "make_move": tool_make_move,
    "resign": tool_resign,
    "offer_draw": tool_draw("offer"),
    "accept_draw": tool_draw("accept"),
    "decline_draw": tool_draw("decline"),
}


# --------------------------------------------------------------- JSON-RPC
def handle_request(message: dict[str, Any]) -> dict[str, Any] | None:
    method = message.get("method")
    msg_id = message.get("id")
    is_notification = "id" not in message
    params = message.get("params") or {}

    if method == "initialize":
        client_version = params.get("protocolVersion") if isinstance(params, dict) else None
        return {
            "jsonrpc": "2.0",
            "id": msg_id,
            "result": {
                "protocolVersion": client_version or PROTOCOL_VERSION,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": SERVER_INFO,
                "instructions": INSTRUCTIONS,
            },
        }
    if method in ("notifications/initialized", "initialized", "notifications/cancelled"):
        return None
    if method == "ping":
        return {"jsonrpc": "2.0", "id": msg_id, "result": {}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": msg_id, "result": {"tools": TOOLS}}
    if method == "tools/call":
        if not isinstance(params, dict):
            if is_notification:
                return None
            return {
                "jsonrpc": "2.0",
                "id": msg_id,
                "error": {"code": -32602, "message": "Invalid params"},
            }
        name = params.get("name")
        args = params.get("arguments") or {}
        if name not in HANDLERS:
            if is_notification:
                return None
            return {
                "jsonrpc": "2.0",
                "id": msg_id,
                "error": {"code": -32602, "message": f"Unknown tool: {name}"},
            }
        if not isinstance(args, dict):
            args = {}
        try:
            result = HANDLERS[name](args)
        except ApiError as exc:
            result = _err(_api_error_text(exc))
        except Exception as exc:  # keep the server alive and tell the model what happened
            _log(f"tool {name} crashed: {exc!r}")
            result = _err(f"❌ Внутренняя ошибка инструмента: {exc}")
        return {"jsonrpc": "2.0", "id": msg_id, "result": result}
    if is_notification:
        return None
    return {
        "jsonrpc": "2.0",
        "id": msg_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }


def write_message(message: dict[str, Any]) -> None:
    data = json.dumps(message, ensure_ascii=False, separators=(",", ":")).encode("utf-8") + b"\n"
    with _WRITE_LOCK:
        sys.stdout.buffer.write(data)
        sys.stdout.buffer.flush()


def _process_message(message: dict[str, Any]) -> None:
    """Handle one JSON-RPC message and write its response (thread-safe)."""
    try:
        response = handle_request(message)
    except Exception as exc:  # pragma: no cover - last-resort protection
        _log(f"request crashed: {exc!r}")
        if "id" in message:
            response = {
                "jsonrpc": "2.0",
                "id": message.get("id"),
                "error": {"code": -32603, "message": "Internal error"},
            }
        else:
            response = None
    if response is not None:
        write_message(response)


def main() -> None:
    _log(f"starting, server={SERVER_URL}")
    for raw_line in sys.stdin.buffer:
        line = raw_line.decode("utf-8", errors="replace").strip()
        if not line:
            continue
        try:
            message = json.loads(line)
        except json.JSONDecodeError:
            write_message(
                {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}
            )
            continue
        if not isinstance(message, dict):
            write_message(
                {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid Request"}}
            )
            continue
        # OpenCode shares one local MCP server process between all sessions in a
        # project directory. Blocking calls such as wait_for_turn (long poll up
        # to 120 s) MUST run in worker threads; otherwise a waiting session
        # would freeze join_game/make_move of the opponent for the whole wait.
        if message.get("method") == "tools/call" and "id" in message:
            threading.Thread(target=_process_message, args=(message,), daemon=True).start()
        else:
            _process_message(message)


if __name__ == "__main__":
    main()
