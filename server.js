import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cookieParser from 'cookie-parser';
import { getDb, initDatabase } from './server/db.js';
import {
  checkMissionScheduleAvailability,
  expireAttemptIfDue,
  getAttemptById,
  isMissionAssignedToParticipant,
  listAssignedMissionsForParticipant,
  listPublicMissions,
  resolveMissionAssetPath,
  startOrResumeAttempt,
  submitInteractionResponse,
} from './server/missionEngine.js';
import {
  createAdminAuthRouter,
  requireAdminAuth,
  resolveAdminFromRequest,
} from './server/adminAuth.js';
import {
  createOperatorRouter,
  createPlayerRouter,
  resolveParticipantFromRequest,
} from './server/pilotRoutes.js';
import {
  createBaitCheckRouter,
  emitBaitCheckMissionEvent,
} from './server/baitcheckBridge.js';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteSessionToken,
  getRedirectUri,
  getSessionToken,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveSessionToken,
} from './server/oauthHelpers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const LINEAR_AUTHORIZE_URL = 'https://linear.app/oauth/authorize';
const LINEAR_TOKEN_URL = 'https://api.linear.app/oauth/token';
const LINEAR_GRAPHQL_URL = 'https://api.linear.app/graphql';
const LINEAR_SCOPE = 'read';

// Initialize SQLite database & run migrations 001..018 on startup
initDatabase();

const app = express();
const PORT = process.env['PORT'] ? parseInt(process.env['PORT'], 10) : 3000;
const HOST = '0.0.0.0';

app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(
  express.json({
    limit: '2mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  })
);
app.use(cookieParser());

// Baseline security headers (Caddy adds HSTS & CSP in production)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const LINEAR_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none',
  partitioned: true,
  path: '/',
};

const LINEAR_STATE_COOKIE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none',
  partitioned: true,
  path: '/auth/callback',
};

const linearImportedContexts = [];

function sanitizeHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

async function queryLinearGraphQL(accessToken, query, variables = {}) {
  const resp = await fetch(LINEAR_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  });

  const payload = await resp.json().catch(() => ({}));
  if (!resp.ok || payload.errors?.length) {
    const message = payload.errors?.[0]?.message || `Linear API returned HTTP ${resp.status}`;
    const err = new Error(message);
    err.status = resp.status;
    throw err;
  }
  return payload.data;
}

// ==========================================
// 1. Health Endpoint (Docker / Caddy Ready)
// ==========================================
app.get('/health', (_req, res) => {
  try {
    const db = getDb();
    const row = db.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get();
    const missions = listPublicMissions();
    res.json({
      status: 'ok',
      service: 'baitquest-runtime',
      migrations_applied: Number(row?.count || 0),
      missions_available: missions.length,
    });
  } catch (err) {
    res.status(503).json({ status: 'error', error: err.message });
  }
});

// ==========================================
// 2. Admin Bootstrap, 2FA & Auth Routes
// ==========================================
app.use('/api/admin', createAdminAuthRouter());

// ==========================================
// 3. Operator / Pilot Management Routes
// ==========================================
app.use('/api/operator', createOperatorRouter());

// ==========================================
// 4. Player Session, Invitations & Progression
// ==========================================
app.use('/api/player', createPlayerRouter());
app.use('/api/integrations/baitcheck', createBaitCheckRouter());

// ==========================================
// 5. Server-Authoritative Mission Engine API
// ==========================================
app.get('/api/missions', (req, res) => {
  const resolvedPlayer = resolveParticipantFromRequest(req);
  if (resolvedPlayer?.participant) {
    return res.json({
      missions: listAssignedMissionsForParticipant(resolvedPlayer.participant.participant_id),
      scoped_to_campaigns: true,
    });
  }

  // Unauthenticated visitors do not see unassigned organisation campaign missions
  return res.json({
    missions: [],
    scoped_to_campaigns: true,
    requires_sign_in: true,
  });
});

app.post('/api/missions/:id/attempts', (req, res) => {
  try {
    const resolved = resolveParticipantFromRequest(req);
    const mode = req.body?.mode === 'practice' ? 'practice' : 'official';
    const campaignId = req.body?.campaign_id ? String(req.body.campaign_id) : null;

    // Never trust client-supplied participant_id; resolve strictly from server session.
    const attempt = startOrResumeAttempt({
      missionId: req.params.id,
      participantId: resolved?.participant?.participant_id || null,
      mode,
      campaignId,
    });

    res.status(attempt.resumed ? 200 : 201).json(attempt);
  } catch (err) {
    res.status(err.statusCode || 500).json({
      error: err.message,
      code: err.code || undefined,
      attempt_id: err.attempt_id || undefined,
      available_at: err.available_at || undefined,
    });
  }
});

app.get('/api/attempts/:attemptId', (req, res) => {
  try {
    const resolved = resolveParticipantFromRequest(req);
    const attempt = getAttemptById(
      req.params.attemptId,
      resolved?.participant?.participant_id || null
    );
    if (!attempt) return res.status(404).json({ error: 'Attempt not found' });
    return res.json(attempt);
  } catch (err) {
    return res.status(err.statusCode || 500).json({ error: err.message });
  }
});

app.post('/api/attempts/:attemptId/interactions/:interactionId/responses', (req, res) => {
  try {
    const resolved = resolveParticipantFromRequest(req);
    const idempotencyKey =
      req.headers['idempotency-key'] ||
      req.body?.idempotency_key ||
      null;
    const responsePayload =
      req.body?.response && typeof req.body.response === 'object' ? req.body.response : req.body;

    const result = submitInteractionResponse({
      attemptId: req.params.attemptId,
      interactionId: req.params.interactionId,
      responsePayload,
      idempotencyKey: idempotencyKey ? String(idempotencyKey) : null,
      requesterParticipantId: resolved?.participant?.participant_id || null,
    });

    if (result?.mission_completed && !result?.replayed && resolved?.participant?.participant_id) {
      void emitBaitCheckMissionEvent({
        participantId: resolved.participant.participant_id,
        attemptId: req.params.attemptId,
        normalizedScore: result.normalized_score,
        progression: result.progression,
      });
    }

    return res.json(result);
  } catch (err) {
    return res.status(err.statusCode || 500).json({ error: err.message });
  }
});

app.post('/api/attempts/:attemptId/expire', (req, res) => {
  try {
    const resolved = resolveParticipantFromRequest(req);
    const result = expireAttemptIfDue(
      req.params.attemptId,
      resolved?.participant?.participant_id || null
    );
    return res.json(result);
  } catch (err) {
    return res.status(err.statusCode || 500).json({ error: err.message });
  }
});

app.get('/api/missions/:id/assets/:assetId', (req, res) => {
  const resolvedAdmin = resolveAdminFromRequest(req);
  if (!resolvedAdmin?.admin) {
    const resolvedPlayer = resolveParticipantFromRequest(req);
    if (!resolvedPlayer?.participant) {
      return res.status(401).json({ error: 'Authentication required to view mission assets.' });
    }
    if (!isMissionAssignedToParticipant(getDb(), resolvedPlayer.participant.participant_id, req.params.id)) {
      return res.status(403).json({ error: 'This mission is not assigned to your active campaigns.' });
    }
    const availability = checkMissionScheduleAvailability(
      getDb(),
      resolvedPlayer.participant.participant_id,
      req.params.id
    );
    if (!availability.available) {
      return res.status(403).json({
        error: 'This scheduled challenge is not yet available.',
        code: 'MISSION_NOT_YET_AVAILABLE',
        available_at: availability.next_available_at,
      });
    }
  }

  const attemptId = req.query.attempt_id ? String(req.query.attempt_id) : null;
  const resolved = resolveMissionAssetPath(req.params.id, req.params.assetId, attemptId);
  if (!resolved) {
    return res.status(404).json({ error: 'Asset not found' });
  }
  res.setHeader('Content-Type', resolved.mediaType);
  res.setHeader('Cache-Control', 'private, max-age=300');
  return res.sendFile(resolved.filePath);
});

// ==========================================
// 6. Linear OAuth 2.0 & Context Importer (Preserved)
// ==========================================
app.get('/api/auth/url', (req, res) => {
  const clientId = process.env.LINEAR_CLIENT_ID?.trim();
  const clientSecret = process.env.LINEAR_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return res.status(503).json({
      error: 'Linear OAuth is not configured.',
      redirectUri: getRedirectUri(req),
    });
  }

  const redirectUri = getRedirectUri(req);
  const { state, nonce } = createOAuthState();
  res.cookie(STATE_COOKIE_NAME, nonce, { ...LINEAR_STATE_COOKIE, maxAge: 10 * 60 * 1000 });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: LINEAR_SCOPE,
    state,
    prompt: 'consent',
  });

  res.json({ url: `${LINEAR_AUTHORIZE_URL}?${params.toString()}`, redirectUri });
});

async function handleLinearCallback(req, res) {
  const { code, state, error, error_description: errorDescription } = req.query;

  if (error) {
    res.clearCookie(STATE_COOKIE_NAME, LINEAR_STATE_COOKIE);
    return res.status(400).send(
      renderOAuthCallbackHtml({
        success: false,
        error: String(errorDescription || error || 'Linear authorization was cancelled.'),
      })
    );
  }

  const stateNonce = req.cookies?.[STATE_COOKIE_NAME];
  res.clearCookie(STATE_COOKIE_NAME, LINEAR_STATE_COOKIE);

  if (typeof code !== 'string' || !code || typeof state !== 'string' || !consumeOAuthState(state, stateNonce)) {
    return res.status(400).send(
      renderOAuthCallbackHtml({
        success: false,
        error: 'Invalid or expired OAuth state. Please try connecting Linear again.',
      })
    );
  }

  const clientId = process.env.LINEAR_CLIENT_ID?.trim();
  const clientSecret = process.env.LINEAR_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return res.status(503).send(
      renderOAuthCallbackHtml({ success: false, error: 'Linear OAuth credentials are not configured.' })
    );
  }

  try {
    const tokenResp = await fetch(LINEAR_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: getRedirectUri(req),
        client_id: clientId,
        client_secret: clientSecret,
      }),
    });

    const tokenData = await tokenResp.json().catch(() => ({}));
    if (!tokenResp.ok || !tokenData.access_token) {
      return res.status(502).send(
        renderOAuthCallbackHtml({
          success: false,
          error: tokenData.error_description || tokenData.error || 'Token exchange with Linear failed.',
        })
      );
    }

    const viewerData = await queryLinearGraphQL(
      tokenData.access_token,
      `query ViewerInfo { viewer { id name email } organization { id name urlKey } }`
    ).catch(() => ({}));

    const sessionId = saveSessionToken({
      accessToken: tokenData.access_token,
      expiresIn: tokenData.expires_in,
      viewer: viewerData.viewer || null,
      organization: viewerData.organization || null,
    });

    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...LINEAR_COOKIE_OPTIONS,
      maxAge: (typeof tokenData.expires_in === 'number' ? tokenData.expires_in : 86400) * 1000,
    });

    return res.send(renderOAuthCallbackHtml({ success: true }));
  } catch {
    return res.status(500).send(
      renderOAuthCallbackHtml({ success: false, error: 'Unexpected error completing Linear sign-in.' })
    );
  }
}

app.get('/auth/callback', handleLinearCallback);
app.get('/auth/callback/', handleLinearCallback);

app.get('/api/auth/status', (req, res) => {
  const configured = Boolean(process.env.LINEAR_CLIENT_ID?.trim() && process.env.LINEAR_CLIENT_SECRET?.trim());
  const session = getSessionToken(req.cookies?.[SESSION_COOKIE_NAME]);
  res.json({
    configured,
    connected: Boolean(session),
    redirectUri: getRedirectUri(req),
    viewer: session?.viewer || null,
    organization: session?.organization || null,
  });
});

app.post('/api/auth/logout', (req, res) => {
  if (!isAllowedRequestOrigin(req)) {
    return res.status(403).json({ error: 'Invalid request origin' });
  }
  deleteSessionToken(req.cookies?.[SESSION_COOKIE_NAME]);
  res.clearCookie(SESSION_COOKIE_NAME, LINEAR_COOKIE_OPTIONS);
  res.json({ ok: true });
});

app.get('/api/linear/resources', requireAdminAuth, async (req, res) => {
  const session = getSessionToken(req.cookies?.[SESSION_COOKIE_NAME]);
  if (!session) return res.status(401).json({ error: 'Not connected to Linear.' });

  try {
    const data = await queryLinearGraphQL(
      session.accessToken,
      `query BrowseLinearContext {
        documents(first: 25) {
          nodes { id title content url updatedAt project { name } creator { name } }
        }
        projects(first: 25) {
          nodes { id name description content state url updatedAt lead { name } }
        }
        issues(first: 30) {
          nodes { id identifier title description url priorityLabel updatedAt state { name } team { key name } }
        }
      }`
    );

    res.json({
      documents: data.documents?.nodes || [],
      projects: data.projects?.nodes || [],
      issues: data.issues?.nodes || [],
    });
  } catch (err) {
    res.status(err.status === 401 ? 401 : 502).json({ error: err.message || 'Failed to load Linear items.' });
  }
});

app.get('/api/linear/imported', requireAdminAuth, (_req, res) => {
  res.json({ items: linearImportedContexts });
});

app.post('/api/linear/import', requireAdminAuth, (req, res) => {
  const { type, sourceId, title, summary, content, url, metadata } = req.body || {};
  if (!['document', 'project', 'issue'].includes(type) || !sourceId || !title) {
    return res.status(400).json({ error: 'Invalid Linear resource payload.' });
  }
  const safeItem = {
    id: `lin-${crypto.randomUUID()}`,
    type,
    sourceId: String(sourceId).slice(0, 128),
    title: String(title).slice(0, 240),
    summary: String(summary || '').slice(0, 400),
    content: String(content || '').slice(0, 50000),
    url: sanitizeHttpUrl(url),
    metadata: metadata && typeof metadata === 'object' ? metadata : {},
    importedAt: new Date().toISOString(),
  };
  const idx = linearImportedContexts.findIndex((i) => i.type === safeItem.type && i.sourceId === safeItem.sourceId);
  if (idx >= 0) linearImportedContexts[idx] = safeItem;
  else linearImportedContexts.unshift(safeItem);
  res.status(201).json({ item: safeItem });
});

app.delete('/api/linear/imported/:id', requireAdminAuth, (req, res) => {
  const idx = linearImportedContexts.findIndex((i) => i.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Imported item not found.' });
  linearImportedContexts.splice(idx, 1);
  res.json({ ok: true });
});

// ==========================================
// 7. Static Frontends & Entry Routing
// ==========================================
const distDir = path.join(__dirname, 'dist');
const builtAssetsDir = path.join(distDir, 'assets');
const builtAdminHtml = path.join(distDir, 'admin.html');
const builtPlayerHtml = path.join(distDir, 'player.html');

if (fs.existsSync(builtAssetsDir)) {
  app.use('/assets', express.static(builtAssetsDir, { maxAge: '1h' }));
}
app.use(express.static(path.join(__dirname, 'public')));

app.get('/player', (req, res, next) => {
  const [pathname, search] = req.originalUrl.split('?');
  if (pathname === '/player') {
    return res.redirect(search ? `/player/?${search}` : '/player/');
  }
  return next();
});
if (fs.existsSync(builtPlayerHtml)) {
  app.get('/player/', (_req, res) => res.sendFile(builtPlayerHtml));
  app.get('/player/*', (_req, res) => res.sendFile(builtPlayerHtml));
} else {
  app.use('/player', express.static(path.join(__dirname, 'runtime', 'player')));
}

app.get('/admin', (req, res, next) => {
  const [pathname, search] = req.originalUrl.split('?');
  if (pathname === '/admin') {
    return res.redirect(search ? `/admin/?${search}` : '/admin/');
  }
  return next();
});
if (fs.existsSync(builtAdminHtml)) {
  app.get('/admin/', (_req, res) => res.sendFile(builtAdminHtml));
  app.get('/admin/*', (_req, res) => res.sendFile(builtAdminHtml));
} else {
  app.use('/admin', express.static(path.join(__dirname, 'runtime', 'admin')));
}

app.get('/', (req, res) => {
  const qsIndex = req.originalUrl.indexOf('?');
  const search = qsIndex >= 0 ? req.originalUrl.slice(qsIndex) : '';
  res.redirect(`/player/${search}`);
});

app.listen(PORT, HOST, () => {
  console.log(`BaitQuest server running on http://${HOST}:${PORT}`);
});
