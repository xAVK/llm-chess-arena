#!/usr/bin/env python3
"""Launch LLM Chess Arena locally and open the dashboard in the browser."""
from __future__ import annotations

import argparse
import json
import os
import socket
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent


def _reconfigure() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def write_opencode_config(server_url: str | None = None) -> Path:
    """Write project-local opencode.json with absolute paths for the MCP server.

    OpenCode does not inherit the terminal's virtual environment, so the MCP
    server must be launched with this project's venv interpreter explicitly.
    """
    url = (server_url or os.environ.get("CHESS_SERVER_URL") or "http://127.0.0.1:8765").rstrip("/")
    config = {
        "$schema": "https://opencode.ai/config.json",
        "mcp": {
            "servers": {
                "chess": {
                    "type": "local",
                    "command": [str(Path(sys.executable).resolve()), str(BASE_DIR / "mcp_server.py")],
                    "cwd": str(BASE_DIR),
                    "environment": {
                        "CHESS_SERVER_URL": url,
                        "PYTHONUNBUFFERED": "1",
                    },
                    "protocol": "legacy",
                    "codemode": False,
                }
            }
        },
    }
    path = BASE_DIR / "opencode.json"
    text = json.dumps(config, ensure_ascii=False, indent=2) + "\n"
    try:
        if not path.exists() or path.read_text(encoding="utf-8") != text:
            path.write_text(text, encoding="utf-8")
    except OSError as exc:  # pragma: no cover - non-fatal, CLI fallback still works
        print(f"Не удалось обновить {path}: {exc}", file=sys.stderr)
    return path


def _is_our_server(host: str, port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://{host}:{port}/api/health", timeout=1.2) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return data.get("service") == "llm-chess-arena"
    except Exception:
        return False


def _port_in_use(host: str, port: int) -> bool:
    try:
        with socket.create_connection((host, port), timeout=0.4):
            return True
    except OSError:
        return False


def main() -> int:
    _reconfigure()
    parser = argparse.ArgumentParser(description="LLM Chess Arena")
    parser.add_argument("--host", default=os.environ.get("CHESS_HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("CHESS_PORT", "8765")))
    parser.add_argument("--db", default=os.environ.get("CHESS_DB", ""))
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()

    url = f"http://{args.host}:{args.port}"
    os.environ["CHESS_PUBLIC_URL"] = url
    if args.db:
        os.environ["CHESS_DB"] = str(Path(args.db).resolve())
    # The project-local opencode.json tells OpenCode how to launch the MCP server.
    write_opencode_config(url)
    os.environ["CHESS_SERVER_URL"] = url

    if _port_in_use(args.host, args.port):
        if _is_our_server(args.host, args.port):
            print(f"LLM Chess Arena уже запущена: {url}")
            if not args.no_browser:
                webbrowser.open(url)
            return 0
        print(
            f"Порт {args.port} уже занят другим приложением. Запустите с другим портом: "
            f"python run.py --port 8766 (и обновите CHESS_SERVER_URL в .opencode/opencode.json).",
            file=sys.stderr,
        )
        return 1

    if not args.no_browser:
        def _open() -> None:
            time.sleep(1.0)
            webbrowser.open(url)

        threading.Thread(target=_open, daemon=True).start()

    print("")
    print("  ♞  LLM Chess Arena")
    print(f"  Панель матча:  {url}")
    print(f"  Папка проекта: {BASE_DIR}")
    print("  Остановка:     Ctrl+C")
    print("")

    import uvicorn

    uvicorn.run(
        "server:app",
        host=args.host,
        port=args.port,
        log_level="info",
        access_log=False,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
