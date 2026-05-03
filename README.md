# AIMLAB — Reflex Trainer

A premium-feeling FPS-style aim trainer in the browser. Vanilla JS frontend, Express backend, JSON-file leaderboard. No frameworks.

## Project structure

```
Aimlab/
├── frontend/
│   ├── index.html
│   ├── style.css
│   └── script.js
└── backend/
    ├── server.js
    ├── scores.json
    └── package.json
```

## Run locally

You need **Node.js 16+**.

```bash
cd backend
npm install
npm start
```

Then open **http://localhost:3000** in your browser. The Express server hosts both the API *and* the static frontend, so a single process is enough.

> If you'd rather serve the frontend separately (e.g. via `python -m http.server` from `/frontend`), the API endpoint is hard-coded to `http://localhost:3000` in `frontend/script.js` — change the `API` constant if you move the backend.

## Gameplay

- 30-second round.
- Targets pop at random positions and fade after 0.8–1.5s.
- **Inner ring = headshot (+2)**, outer = body (+1).
- Hits chain into a **combo bar**. Tier up to **x2** and **x3** multipliers. A miss or expired target breaks it.
- After the round you can submit your callsign to the global leaderboard.

## API

| Method | Path           | Body                                    | Response             |
|--------|----------------|-----------------------------------------|----------------------|
| POST   | `/score`       | `{ name, score, accuracy, hps }`        | `{ ok, entry }`      |
| GET    | `/leaderboard` | —                                       | top 10 by score      |
| GET    | `/health`      | —                                       | `{ ok: true }`       |

Scores are persisted to `backend/scores.json` (top 100 kept on disk).

## Optional improvements

- **Difficulty scaling** — shrink targets and shorten lifespan as the round progresses.
- **Sound design** — subtle hit/miss/headshot SFX (Web Audio).
- **Skill-rating system** — composite metric using score + accuracy + HPS.
- **User auth** — replace JSON file with SQLite/Postgres and per-user history.
- **Rate limiting** on `/score` to prevent leaderboard spam.
- **Anti-cheat** — sign payloads or compute score server-side from event log.
- **Mobile/touch support** with finger-sized targets.
- **Replay & ghost cursor** of top runs.
