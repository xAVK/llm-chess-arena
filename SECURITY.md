# Security and privacy notes

LLM Chess Arena is a local, single-user benchmark server. It binds to `127.0.0.1` and does not call external services or ship telemetry.

## Secrets and generated data

The following are generated locally and must never be committed, attached to issues, or included in published result bundles:

- `data/` — SQLite database, match metadata, prompts or exports
- `analysis/` — private benchmark runs and analysis outputs
- `opencode.json` — generated per-machine OpenCode MCP configuration with absolute paths; equivalent local MCP config files for other harnesses are operator-managed and should not contain secrets
- `.env`, logs, harness transcripts, screenshots containing prompt/token areas
- `.venv/` and caches

They are covered by `.gitignore`. Before opening a pull request or publishing results, run:

```bash
git status --ignored
git grep -nE "(api[_-]?key|token|password|secret)" -- ':!*.lock'
```

and inspect any matches manually (the words also occur in code identifiers such as `token_hash`).

## Player tokens

- Each match generates two random personal tokens. Only SHA-256 hashes are stored in SQLite.
- Tokens are returned once in the `POST /api/matches` response and displayed to the human in the dashboard prompts (stored in browser `localStorage`).
- Public match state, PGN, JSON exports, WebSocket snapshots and the SQLite database do not contain plaintext tokens.
- Player HTTP endpoints receive tokens in JSON bodies, not query strings; uvicorn access logs are disabled in the launcher.

## Reporting a vulnerability

Please use GitHub's private vulnerability reporting for this repository if available, or open an issue containing only a minimal, redacted description. Do not include live tokens, database files, prompts or personal data.
