import express, { Request, Response } from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import YAML from 'yaml';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
const HOST = '0.0.0.0';

app.use(cors());
app.use(express.json());

// In-memory data store for BaitQuest state
const store = {
  organisation: {
    name: "Acme Corporation",
    timezone: "UTC",
    domain_whitelist: "acme.com, acme.org",
    compliance_notes: "Simulated enterprise compliance profile"
  },
  participants: [
    { id: "p-1", external_id: "EMP-1001", full_name: "Alice Smith", display_alias: "Alice", department: "Engineering", business_unit: "Tech", status: "active", created_at: new Date().toISOString() },
    { id: "p-2", external_id: "EMP-1002", full_name: "Bob Jones", display_alias: "Bob", department: "Finance", business_unit: "Corp", status: "active", created_at: new Date().toISOString() },
  ],
  campaigns: [
    { id: "camp-1", title: "Q4 Phishing Awareness", status: "active", start_date: "2026-10-01", end_date: "2026-12-31" }
  ],
  attempts: new Map<string, any>(),
  auditLogs: [
    { id: "audit-1", timestamp: new Date().toISOString(), actor: "system", action: "INIT", details: "System initialized successfully" }
  ],
  retentionPolicy: { retention_days: 90, policy_note: "Standard 90-day retention policy" }
};

// Mission discovery from /examples/missions/
const missionsMap = new Map<string, any>();

function loadMissions() {
  const missionsDir = path.join(__dirname, 'examples', 'missions');
  if (!fs.existsSync(missionsDir)) return;

  const entries = fs.readdirSync(missionsDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const missionDir = path.join(missionsDir, entry.name);
      const missionYamlPath = path.join(missionDir, 'mission.yaml');
      if (fs.existsSync(missionYamlPath)) {
        try {
          const content = fs.readFileSync(missionYamlPath, 'utf-8');
          const missionData = YAML.parse(content);
          const missionId = missionData.id || entry.name;
          missionsMap.set(missionId, {
            ...missionData,
            id: missionId,
            dir: missionDir
          });
          console.log(`Loaded mission: ${missionId} (${missionData.title})`);
        } catch (err) {
          console.error(`Failed to load mission from ${missionYamlPath}:`, err);
        }
      }
    }
  }
}

loadMissions();

// Static file serving
app.use(express.static(path.join(__dirname)));
app.use('/player', express.static(path.join(__dirname, 'runtime', 'player')));
app.use('/admin', express.static(path.join(__dirname, 'runtime', 'admin')));

// --- API Endpoints ---

// Missions API
app.get('/api/missions', (req: Request, res: Response) => {
  const missions = Array.from(missionsMap.values()).map(m => ({
    id: m.id,
    title: m.title,
    version: m.version,
    description: m.description,
    estimated_minutes: m.estimated_minutes || 5,
    learning_objectives: m.learning_objectives || []
  }));
  res.json({ missions });
});

app.get('/api/missions/:id', (req: Request, res: Response) => {
  const mission = missionsMap.get(req.params.id);
  if (!mission) {
    return res.status(404).json({ error: 'Mission not found' });
  }
  res.json(mission);
});

// Assets API
app.get('/api/missions/:missionId/assets/:assetId', (req: Request, res: Response) => {
  const { missionId, assetId } = req.params;
  const mission = missionsMap.get(missionId);
  if (!mission) {
    return res.status(404).json({ error: 'Mission not found' });
  }

  const assetsDir = path.join(mission.dir, 'assets');
  if (fs.existsSync(assetsDir)) {
    const files = fs.readdirSync(assetsDir);
    const matched = files.find(f => f.startsWith(assetId));
    if (matched) {
      const filePath = path.join(assetsDir, matched);
      return res.sendFile(filePath);
    }
  }

  // Fallback: check asset manifest or return 404
  res.status(404).json({ error: 'Asset not found' });
});

// Attempts API
app.post('/api/missions/:id/attempts', (req: Request, res: Response) => {
  const missionId = req.params.id;
  const mission = missionsMap.get(missionId);
  if (!mission) {
    return res.status(404).json({ error: 'Mission not found' });
  }

  const attemptId = 'att-' + Math.random().toString(36.substring(2, 9));
  const attempt = {
    attempt_id: attemptId,
    mission_id: missionId,
    mission: mission,
    current_scene_id: mission.start_scene_id || mission.scenes?.[0]?.id || 'start',
    raw_score: 0,
    max_score: 100,
    answered_interactions: {},
    status: 'in_progress',
    created_at: new Date().toISOString()
  };

  store.attempts.set(attemptId, attempt);
  res.json(attempt);
});

// Submit Interaction Response
app.post('/api/attempts/:attemptId/interactions/:interactionId', (req: Request, res: Response) => {
  const { attemptId, interactionId } = req.params;
  const attempt = store.attempts.get(attemptId);
  if (!attempt) {
    return res.status(404).json({ error: 'Attempt not found' });
  }

  const mission = attempt.mission;
  const currentScene = mission.scenes?.find((s: any) => s.id === attempt.current_scene_id);
  const interaction = currentScene?.interactions?.find((i: any) => i.id === interactionId);

  // Evaluate submission (simple heuristic / grading)
  const userResponse = req.body.response || req.body;
  let isCorrect = true; // Default correct for simulation demo
  let feedback = "Great job! Your analysis was accurate.";
  let pointsEarned = 50;

  attempt.answered_interactions[interactionId] = {
    response: userResponse,
    is_correct: isCorrect,
    feedback: feedback,
    points: pointsEarned
  };

  attempt.raw_score = (attempt.raw_score || 0) + pointsEarned;
  if (attempt.raw_score > 100) attempt.raw_score = 100;

  // Advance scene if available
  if (currentScene?.next_scene_id) {
    attempt.current_scene_id = currentScene.next_scene_id;
  }

  res.json({
    is_correct: isCorrect,
    feedback: feedback,
    points_awarded: pointsEarned,
    raw_score: attempt.raw_score,
    current_scene_id: attempt.current_scene_id,
    attempt: attempt
  });
});

// --- Admin API Endpoints ---

app.get('/api/admin/org', (req: Request, res: Response) => {
  res.json(store.organisation);
});

app.post('/api/admin/org', (req: Request, res: Response) => {
  store.organisation = { ...store.organisation, ...req.body };
  res.json(store.organisation);
});

app.get('/api/admin/participants', (req: Request, res: Response) => {
  res.json({ participants: store.participants, total: store.participants.length });
});

app.post('/api/admin/participants', (req: Request, res: Response) => {
  const newP = {
    id: 'p-' + (store.participants.length + 1),
    external_id: req.body.external_id || 'EMP-' + Math.floor(Math.random() * 9000 + 1000),
    full_name: req.body.full_name || 'New Participant',
    display_alias: req.body.display_alias || '',
    department: req.body.department || '',
    business_unit: req.body.business_unit || '',
    status: req.body.status || 'active',
    created_at: new Date().toISOString()
  };
  store.participants.push(newP);
  res.json(newP);
});

app.get('/api/admin/campaigns', (req: Request, res: Response) => {
  res.json({ campaigns: store.campaigns });
});

app.get('/api/admin/audit-logs', (req: Request, res: Response) => {
  res.json({ logs: store.auditLogs });
});

app.get('/api/admin/retention', (req: Request, res: Response) => {
  res.json(store.retentionPolicy);
});

app.post('/api/admin/retention', (req: Request, res: Response) => {
  store.retentionPolicy = { ...store.retentionPolicy, ...req.body };
  res.json(store.retentionPolicy);
});

// Fallback for SPA / player routes
app.get('*', (req: Request, res: Response) => {
  if (req.path.startsWith('/player')) {
    res.sendFile(path.join(__dirname, 'runtime', 'player', 'index.html'));
  } else if (req.path.startsWith('/admin')) {
    res.sendFile(path.join(__dirname, 'runtime', 'admin', 'index.html'));
  } else {
    res.sendFile(path.join(__dirname, 'index.html'));
  }
});

app.listen(PORT, HOST, () => {
  console.log(`BaitQuest server running at http://${HOST}:${PORT}`);
});
