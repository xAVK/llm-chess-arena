"""Human/LLM-readable formatting of player views (shared by MCP and CLI)."""
from __future__ import annotations

import math
from typing import Any

import chess

COLOR_RU_UPPER = {"w": "БЕЛЫХ", "b": "ЧЁРНЫХ"}
COLOR_RU = {"w": "белые", "b": "чёрные"}


def fmt_clock(seconds: float | None) -> str:
    if seconds is None:
        return "—"
    total = max(0, int(math.ceil(float(seconds) - 1e-6)))
    hours, rem = divmod(total, 3600)
    minutes, secs = divmod(rem, 60)
    if hours:
        return f"{hours}:{minutes:02d}:{secs:02d}"
    return f"{minutes}:{secs:02d}"


def format_view(view: dict[str, Any], *, title: str | None = None) -> str:
    """Render a structured player view as a compact text block."""
    lines: list[str] = []
    if title:
        lines.append(title)
        lines.append("")
    my_color_upper = COLOR_RU_UPPER[view["my_color"]]
    opp_color = view["opponent_color"]
    lines.append(
        f"♟ Партия {view['game_no']} из {view['game_count']} · "
        f"вы — {view['player_name']} ({view['seat']}), играете за {my_color_upper} "
        f"против {view['opponent_name']} ({COLOR_RU[opp_color]})."
    )
    status_ru = {
        "pending": "ожидает игроков",
        "active": "идёт",
        "finished": "завершена",
        "aborted": "прервана",
    }.get(view["game_status"], view["game_status"])
    match_ru = {
        "awaiting_players": "ожидание игроков",
        "active": "идёт",
        "finished": "завершён",
        "aborted": "прерван",
    }.get(view["match_status"], view["match_status"])
    lines.append(f"Статус: партия — {status_ru}, матч — {match_ru}.")

    lines.append("")
    board = chess.Board(view["fen"])
    lines.append("Доска (вид со стороны белых, 8-й ранг сверху):")
    lines.append(board.unicode(invert_color=False, borders=False, empty_square="·"))
    lines.append("  a b c d e f g h")
    lines.append(f"FEN: {view['fen']}")
    lines.append("")

    lm = view.get("last_move")
    if lm:
        color_ru = COLOR_RU.get(lm["color"], lm["color"])
        check_note = " Шах!" if view.get("check") else ""
        lines.append(
            f"Последний ход: {lm['san']} ({lm['uci']}) — {color_ru} ({lm['by_name']}), "
            f"время ответа {float(lm['elapsed_sec']):.1f} с.{check_note}"
        )
    elif view.get("check"):
        lines.append("Шах!")
    else:
        lines.append("Последний ход: ходов ещё нет.")

    clocks = view["clocks"]
    lines.append(
        f"Часы: белые {fmt_clock(clocks['white_left'])} · чёрные {fmt_clock(clocks['black_left'])} · "
        f"ваш банк {fmt_clock(clocks['my_left'])} · банк соперника {fmt_clock(clocks['opponent_left'])}"
    )
    time_line = (
        f"Контроль времени: {fmt_clock(clocks['move_time_sec'])} на ход, "
        f"банк {fmt_clock(clocks['base_time_sec'])} на партию, "
        f"+{clocks['increment_sec']} с за сделанный ход."
    )
    if clocks.get("turn_remaining_sec") is not None and view["game_status"] == "active":
        time_line += f" Сейчас на ход осталось {fmt_clock(clocks['turn_remaining_sec'])}."
    lines.append(time_line)
    lines.append(f"Счёт матча: {view['score_text']}.")
    if view["match_winner_name"]:
        lines.append(f"Победитель матча: {view['match_winner_name']}.")

    if view.get("can_accept_draw"):
        lines.append(
            "Соперник предлагает ничью. Можно принять (chess_accept_draw), отклонить "
            "(chess_decline_draw) или сделать ход — тогда предложение снимается."
        )
    elif view.get("my_draw_offer_pending"):
        lines.append("Вы предложили ничью; соперник может принять её или отклонить ходом.")

    if view["legal_moves"]:
        lines.append("")
        lines.append("Легальные ходы (UCI (SAN)):")
        chunks = [f"{m['uci']} ({m['san']})" for m in view["legal_moves"]]
        # Wrap into readable lines of roughly 110 characters.
        current = ""
        for chunk in chunks:
            candidate = chunk if not current else current + ", " + chunk
            if len(candidate) > 110 and current:
                lines.append(current + ",")
                current = chunk
            else:
                current = candidate
        if current:
            lines.append(current)

    lines.append("")
    lines.append(f"Что делать: {view['message']}")
    return "\n".join(lines)


def format_error(status_code: int, payload: Any) -> str:
    if isinstance(payload, dict):
        detail = payload.get("detail")
        if isinstance(detail, str):
            text = detail
        elif isinstance(detail, list):
            parts = []
            for item in detail:
                if isinstance(item, dict):
                    loc = ".".join(str(x) for x in item.get("loc", []) if x != "body")
                    msg = item.get("msg", "ошибка")
                    parts.append(f"{loc}: {msg}" if loc else msg)
                else:
                    parts.append(str(item))
            text = "; ".join(parts) or f"HTTP {status_code}"
        else:
            text = str(detail or payload)
        extra = payload.get("extra")
        if isinstance(extra, dict):
            legal = extra.get("legal_moves_text") or extra.get("legal_moves")
            if legal and isinstance(legal, str) and legal not in text:
                text += f" Легальные ходы: {legal}."
            elif isinstance(legal, list) and legal and "Легальные ходы" not in text:
                text += " Легальные ходы: " + ", ".join(
                    f"{m.get('uci')} ({m.get('san')})" if isinstance(m, dict) else str(m)
                    for m in legal
                ) + "."
        return text
    return str(payload) or f"HTTP {status_code}"
