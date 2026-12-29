# Third-party notices

## Chess piece SVGs (`static/pieces/*.svg`)

The 12 SVG chess piece files in `static/pieces/` were generated with `chess.svg.piece()` from the [python-chess](https://github.com/niklasf/python-chess) library and are based on the **Cburnett** chess piece set by Colin M.L. Burnett.

- Source: <https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces>
- License: **Creative Commons Attribution-ShareAlike 3.0 Unported (CC BY-SA 3.0)** — <https://creativecommons.org/licenses/by-sa/3.0/>
- Attribution: Colin M.L. Burnett (Cburnett), via the python-chess project.
- These files remain under CC BY-SA 3.0; if you redistribute or modify them, keep attribution and share alike under the same license.

## python-chess

[python-chess](https://python-chess.readthedocs.io/) by Niklas Fiekas is used as a runtime dependency for chess rules, legal move generation, PGN handling and draw/end detection.

- License: **GNU General Public License v3.0 (GPL-3.0)**
- It is installed separately via `requirements.txt` and is not vendored into this repository. Review its license before redistributing combined binaries.

## FastAPI / Uvicorn / WebSockets / Pydantic

Runtime web-stack dependencies installed via `requirements.txt`; each is distributed under its own license (MIT/BSD-style). See the respective packages for details.

## Development and CI dependencies

`pytest` (MIT) and `httpx` (BSD-3-Clause) are used for tests; GitHub Actions uses `actions/checkout` and `actions/setup-python` under their respective terms.
