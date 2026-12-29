"""FastAPI web server for LLM Chess Arena (web UI + player API + WebSocket)."""
from __future__ import annotations

import asyncio
import logging
import os
import sys
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from arena.engine import Arena, ArenaError

logger = logging.getLogger("llm_chess_arena")

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
DEFAULT_DB_PATH = Path(os.environ.get("CHESS_DB", str(BASE_DIR / "data" / "chess.db")))
MAX_WAIT_SECONDS = 120.0


class CreateMatchBody(BaseModel):
    games: int = 2
    player_a: str = "Нейросеть A"
    player_b: str = "Нейросеть B"
    move_time_sec: int = 120
    base_time_sec: int = 900
    increment_sec: int = 5
    color_mode: Literal["alternate", "fixed"] = "alternate"
    first_white: Literal["A", "B"] = "A"
    abort_active: bool = False


class TokenBody(BaseModel):
    token: str


class WaitBody(TokenBody):
    timeout_sec: float = 30.0


class MoveBody(TokenBody):
    move: Any = ""


class DrawBody(TokenBody):
    action: Literal["offer", "accept", "decline"]


def _server_url() -> str:
    return os.environ.get("CHESS_PUBLIC_URL", "http://127.0.0.1:8765").rstrip("/")


def create_app(game_arena: Arena | None = None) -> FastAPI:
    owns_arena = game_arena is None
    arena = game_arena if game_arena is not None else Arena(DEFAULT_DB_PATH)

    async def watchdog() -> None:
        while True:
            try:
                arena.check_timeouts()
            except asyncio.CancelledError:
                raise
            except Exception:  # pragma: no cover - defensive logging
                logger.exception("Clock watchdog failed")
            await asyncio.sleep(0.08)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        task = asyncio.create_task(watchdog())
        try:
            yield
        finally:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
            if owns_arena:
                arena.close()

    app = FastAPI(title="LLM Chess Arena", version="1.0.0", lifespan=lifespan)
    app.state.arena = arena
    app.state.owns_arena = owns_arena
    app_info = {
        "project_dir": str(BASE_DIR),
        "python_exe": sys.executable,
        "cli_python": ".venv\\Scripts\\python.exe" if os.name == "nt" else ".venv/bin/python",
        "platform": sys.platform,
        "server_url": _server_url(),
        "max_wait_sec": MAX_WAIT_SECONDS,
    }

    @app.exception_handler(ArenaError)
    async def arena_error_handler(_request: Request, exc: ArenaError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": exc.message, "code": exc.code, "extra": exc.extra},
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error_handler(_request: Request, exc: RequestValidationError) -> JSONResponse:
        parts = []
        for err in exc.errors():
            loc = ".".join(str(x) for x in err.get("loc", []) if x != "body")
            parts.append(f"{loc}: {err.get('msg', 'ошибка')}" if loc else err.get("msg", "ошибка"))
        return JSONResponse(
            status_code=422,
            content={
                "detail": "Некорректные данные запроса: " + "; ".join(parts),
                "code": "validation_error",
                "extra": {},
            },
        )

    @app.middleware("http")
    async def no_store_middleware(request: Request, call_next):
        response = await call_next(request)
        path = request.url.path
        if path.startswith("/api") or path == "/" or path.startswith("/static"):
            response.headers["Cache-Control"] = "no-store, max-age=0"
        return response

    # ------------------------------------------------------------- web UI
    @app.get("/", include_in_schema=False)
    async def index() -> FileResponse:
        return FileResponse(STATIC_DIR / "index.html")

    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

    # ---------------------------------------------------------- public API
    @app.get("/api/health")
    async def health() -> dict[str, Any]:
        return {"ok": True, "service": "llm-chess-arena", "server_time": arena._now()}

    @app.get("/api/bootstrap")
    async def bootstrap() -> dict[str, Any]:
        data = arena.bootstrap()
        data["app"] = app_info
        return data

    @app.post("/api/matches")
    async def create_match(body: CreateMatchBody) -> dict[str, Any]:
        return arena.create_match(**body.model_dump())

    @app.get("/api/matches")
    async def list_matches() -> dict[str, Any]:
        return {"matches": arena.list_matches()}

    @app.get("/api/matches/{match_id}")
    async def get_match(match_id: str) -> dict[str, Any]:
        return arena.get_match(match_id)

    @app.post("/api/matches/{match_id}/abort")
    async def abort_match(match_id: str) -> dict[str, Any]:
        return {"match": arena.abort_match(match_id)}

    @app.get("/api/matches/{match_id}/pgn")
    async def match_pgn(match_id: str) -> Response:
        text = arena.get_pgn(match_id)
        return Response(
            content=text,
            media_type="application/x-chess-pgn; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="chess-match-{match_id}.pgn"'},
        )

    @app.get("/api/matches/{match_id}/games/{game_no}/pgn")
    async def game_pgn(match_id: str, game_no: int) -> Response:
        text = arena.get_pgn(match_id, game_no)
        return Response(
            content=text,
            media_type="application/x-chess-pgn; charset=utf-8",
            headers={
                "Content-Disposition": f'attachment; filename="chess-match-{match_id}-game-{game_no}.pgn"'
            },
        )

    @app.get("/api/matches/{match_id}/export.json")
    async def export_match(match_id: str) -> Response:
        import json

        data = arena.export_match(match_id)
        return Response(
            content=json.dumps(data, ensure_ascii=False, indent=2),
            media_type="application/json; charset=utf-8",
            headers={
                "Content-Disposition": f'attachment; filename="chess-match-{match_id}.json"'
            },
        )

    # ---------------------------------------------------------- player API
    @app.post("/api/player/join")
    async def player_join(body: TokenBody) -> dict[str, Any]:
        return arena.join_game(body.token)

    @app.post("/api/player/state")
    async def player_state(body: TokenBody) -> dict[str, Any]:
        return {"view": arena.player_state(body.token)}

    @app.post("/api/player/wait")
    async def player_wait(body: WaitBody) -> dict[str, Any]:
        loop = asyncio.get_running_loop()
        limit = max(0.0, min(float(body.timeout_sec), MAX_WAIT_SECONDS))
        deadline = loop.time() + limit
        while True:
            arena.check_timeouts()
            probe = arena.wait_probe(body.token)
            if probe["actionable"]:
                return {
                    "actionable": True,
                    "wait_result": probe["reason"],
                    "view": probe["view"],
                }
            remaining = deadline - loop.time()
            if remaining <= 0:
                return {
                    "actionable": False,
                    "wait_result": "timeout",
                    "reason": probe["reason"],
                    "view": probe["view"],
                }
            await asyncio.sleep(min(0.12, remaining))

    @app.post("/api/player/move")
    async def player_move(body: MoveBody) -> dict[str, Any]:
        return arena.make_move(body.token, body.move)

    @app.post("/api/player/resign")
    async def player_resign(body: TokenBody) -> dict[str, Any]:
        return arena.resign(body.token)

    @app.post("/api/player/draw")
    async def player_draw(body: DrawBody) -> dict[str, Any]:
        return arena.draw_action(body.token, body.action)

    # ---------------------------------------------------------- WebSocket
    @app.websocket("/ws")
    async def websocket_endpoint(websocket: WebSocket) -> None:
        await websocket.accept()
        last_rev = -1
        try:
            while True:
                rev, snapshot = arena.get_live_snapshot()
                if rev != last_rev:
                    await websocket.send_json({"type": "snapshot", "revision": rev, **snapshot})
                    last_rev = rev
                try:
                    message = await asyncio.wait_for(websocket.receive_text(), timeout=0.12)
                    if message == "ping":
                        await websocket.send_json({"type": "pong", "server_time": arena._now()})
                except asyncio.TimeoutError:
                    pass
        except WebSocketDisconnect:
            pass
        except Exception:
            # Client vanished mid-send; nothing else to clean up.
            pass

    return app


app = create_app()
