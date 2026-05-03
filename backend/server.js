const express = require('express');
const cors    = require('cors');
const fs      = require('fs');
const path    = require('path');

const app  = express();
const PORT = process.env.PORT || 3000;

const SCORES_FILE = path.join(__dirname, 'scores.json');

app.use(cors());
app.use(express.json({ limit: '8kb' }));
app.use(express.static(path.join(__dirname, '..', 'frontend')));

function readScores() {
  try {
    if (!fs.existsSync(SCORES_FILE)) return [];
    const raw = fs.readFileSync(SCORES_FILE, 'utf8').trim();
    if (!raw) return [];
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.error('Failed to read scores.json:', err);
    return [];
  }
}

function writeScores(scores) {
  fs.writeFileSync(SCORES_FILE, JSON.stringify(scores, null, 2), 'utf8');
}

function validateScore(body) {
  if (!body || typeof body !== 'object') return 'Invalid payload';

  const { name, score, accuracy, hps } = body;

  if (typeof name !== 'string' || !name.trim())     return 'Name is required';
  if (name.length > 16)                              return 'Name too long (max 16)';
  if (!Number.isFinite(score)    || score    < 0)   return 'Invalid score';
  if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > 100) return 'Invalid accuracy';
  if (!Number.isFinite(hps)      || hps      < 0)   return 'Invalid hps';

  if (score > 10000 || hps > 100) return 'Score out of range';

  return null;
}

app.post('/score', (req, res) => {
  const error = validateScore(req.body);
  if (error) return res.status(400).json({ error });

  const entry = {
    name:     req.body.name.trim().slice(0, 16),
    score:    Math.floor(req.body.score),
    accuracy: +Number(req.body.accuracy).toFixed(1),
    hps:      +Number(req.body.hps).toFixed(2),
    ts:       Date.now(),
  };

  const scores = readScores();
  scores.push(entry);

  scores.sort((a, b) => b.score - a.score || b.ts - a.ts);
  const trimmed = scores.slice(0, 100);
  writeScores(trimmed);

  res.json({ ok: true, entry });
});

app.get('/leaderboard', (req, res) => {
  const scores = readScores();
  scores.sort((a, b) => b.score - a.score || b.ts - a.ts);
  res.json(scores.slice(0, 10));
});

app.get('/health', (req, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  if (!fs.existsSync(SCORES_FILE)) writeScores([]);
  console.log(`\n  AIMLAB backend running:`);
  console.log(`    Game        →  http://localhost:${PORT}`);
  console.log(`    Leaderboard →  http://localhost:${PORT}/leaderboard\n`);
});
