import express from 'express';
import { createHmac, randomUUID } from 'crypto';
import { fileURLToPath } from 'url';
import path from 'path';
import dotenv from 'dotenv';
import {
  CORRIDORS,
  buildChatProtocolEnvelope,
  evaluateColdChainRoute,
  parseColdChainMessage,
} from './src/utils/coldchain.ts';
import {
  deriveAgentIdentity,
  registerChatAgentOnAgentverse,
} from './src/utils/agentverse.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '64kb' }));

let totalTokensConsumed = 0;
let lastLatencyMs = 0;
let lastTokensPerSec = 0;
let lastMode: 'nebius_live' | 'deterministic_local' = 'deterministic_local';

let asi1TotalTokens = 0;
let asi1LastLatencyMs = 0;
let asi1Mode: 'asi1_live' | 'not_verified' = 'not_verified';

const derivedAddress = (() => {
  const seed = process.env.AGENT_SEED_PHRASE?.trim();
  if (!seed || seed.length < 4) return '';
  try {
    return deriveAgentIdentity(seed, 0).address;
  } catch {
    return '';
  }
})();

const initialAddress = process.env.AGENTVERSE_ADDRESS?.trim() || derivedAddress;
let registeredAgentverse = {
  address: initialAddress,
  profileUrl:
    process.env.AGENTVERSE_PROFILE_URL?.trim() ||
    (initialAddress
      ? `https://agentverse.ai/agents/details/${initialAddress}/profile`
      : ''),
  asi1AgentUrl:
    process.env.ASI1_AGENT_URL?.trim() ||
    (initialAddress ? `https://asi1.ai/chat?agent=${initialAddress}` : ''),
};

const normalizeBaseUrl = (url: string) => url.trim().replace(/\/+$/, '');

const resolveAllowlistedBaseUrl = (
  raw: string | undefined,
  fallback: string,
  allowedHostSuffix: string
): string => {
  const candidate = normalizeBaseUrl(raw || fallback);
  try {
    const parsed = new URL(candidate);
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname === allowedHostSuffix ||
        parsed.hostname.endsWith(`.${allowedHostSuffix}`))
    ) {
      return candidate;
    }
  } catch {
    // Fall back to canonical endpoint if env var is malformed
  }
  return fallback;
};

const safeModelId = (raw: unknown, fallback: string): string => {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  return /^[a-zA-Z0-9._\/-]{1,120}$/.test(trimmed) ? trimmed : fallback;
};

const NEBIUS_BASE_URL = resolveAllowlistedBaseUrl(
  process.env.NEBIUS_BASE_URL,
  'https://api.tokenfactory.nebius.com/v1',
  'nebius.com'
);
const NEBIUS_MODEL_ID = safeModelId(
  process.env.NEBIUS_MODEL_ID,
  'zai-org/GLM-5.4'
);

const ASI1_BASE_URL = resolveAllowlistedBaseUrl(
  process.env.ASI1_BASE_URL,
  'https://api.asi1.ai/v1',
  'asi1.ai'
);
const ASI1_MODEL_ID = safeModelId(process.env.ASI1_MODEL_ID, 'asi1-mini');

const SHIPMAS_PROJECT_ID = 'tideway-792db6';

function trackShipmasUser(sender: string): void {
  const key = process.env.MS_INGEST_KEY?.trim() || '';
  const raw = String(sender || '').trim();
  if (!key || !raw) return;
  const digest = createHmac('sha256', key)
    .update(`${SHIPMAS_PROJECT_ID}:fetch:${raw}`, 'utf8')
    .digest('hex');
  const payload = JSON.stringify({
    project_id: SHIPMAS_PROJECT_ID,
    channel: 'fetch',
    hashed_person_id: `u_${digest.slice(0, 24)}`,
  });
  void fetch('https://app.merryshipmas.com/api/v1/public/users', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-MS-Ingest-Key': key,
    },
    body: payload,
    redirect: 'manual',
    signal: AbortSignal.timeout(3000),
  }).catch(() => {});
}

const cleanModelContent = (raw?: string | null): string =>
  (raw || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();

interface CompletionCallResult {
  ok: boolean;
  status: number;
  latencyMs: number;
  content: string;
  completionTokens: number;
  totalTokens: number;
  tokensPerSec: number;
  errorText?: string;
}

async function callChatCompletion(opts: {
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: Array<{ role: 'system' | 'user'; content: string }>;
  maxTokens: number;
  temperature?: number;
}): Promise<CompletionCallResult> {
  const payload = JSON.stringify({
    model: opts.model,
    messages: opts.messages,
    max_tokens: opts.maxTokens,
    ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
  });

  // ponytail: 1 retry on upstream 5xx covers transient provider hiccups; add backoff loop if providers flake longer
  for (let attempt = 0; attempt < 2; attempt++) {
    const start = Date.now();
    const response = await fetch(`${opts.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opts.apiKey}`,
      },
      body: payload,
    });
    const latencyMs = Math.max(1, Date.now() - start);

    if (response.ok) {
      const data = await response.json();
      const content = cleanModelContent(data.choices?.[0]?.message?.content);
      const completionTokens =
        Number(data.usage?.completion_tokens ?? data.usage?.total_tokens ?? 0) || 16;
      const totalTokens = Number(data.usage?.total_tokens ?? completionTokens) || completionTokens;
      const tokensPerSec = Number(((completionTokens / latencyMs) * 1000).toFixed(1));
      return {
        ok: true,
        status: response.status,
        latencyMs,
        content,
        completionTokens,
        totalTokens,
        tokensPerSec,
      };
    }

    const errText = await response.text();
    if (response.status >= 500 && attempt === 0) {
      await new Promise((r) => setTimeout(r, 250));
      continue;
    }
    return {
      ok: false,
      status: response.status,
      latencyMs,
      content: '',
      completionTokens: 0,
      totalTokens: 0,
      tokensPerSec: 0,
      errorText: errText.slice(0, 220),
    };
  }

  return {
    ok: false,
    status: 500,
    latencyMs: 1,
    content: '',
    completionTokens: 0,
    totalTokens: 0,
    tokensPerSec: 0,
    errorText: 'Upstream 5xx after retry',
  };
}

app.post('/api/agent/run', async (req, res) => {
  const startTime = Date.now();
  try {
    const {
      cargoId = 'biologics',
      corridorId = 'rtm-ham',
      portDelayHours = 2,
      thermalHoldHours = 20,
      modelId,
    } = req.body ?? {};

    const activeModel = safeModelId(modelId, NEBIUS_MODEL_ID);
    const plan = evaluateColdChainRoute({
      cargoId: String(cargoId),
      corridorId: String(corridorId),
      portDelayHours: Number(portDelayHours),
      thermalHoldHours: Number(thermalHoldHours),
    });

    if (!plan.valid) {
      return res.status(400).json({ success: false, error: plan.error, plan });
    }

    const callerId =
      String(req.headers['x-forwarded-for'] || req.ip || 'web-client')
        .split(',')[0]
        .trim();
    trackShipmasUser(callerId);

    const nebiusKey = process.env.NEBIUS_API_KEY?.trim() || '';
    let dispatchNote =
      plan.recommendedAction === 'reroute_backup' ? plan.backupSummary : plan.summary;
    let tokensPerSec = 0;
    let mode: 'nebius_live' | 'deterministic_local' = 'deterministic_local';

    if (nebiusKey) {
      try {
        const result = await callChatCompletion({
          baseUrl: NEBIUS_BASE_URL,
          apiKey: nebiusKey,
          model: activeModel,
          messages: [
            {
              role: 'system',
              content:
                'You are a maritime cold-chain dispatch desk. Write one calm, factual sentence stating the thermal decision and fallback hub. No hype, no exclamation points.',
            },
            {
              role: 'user',
              content: JSON.stringify({
                cargo: plan.cargo.name,
                tempBand: plan.cargo.tempBand,
                corridor: plan.corridorName,
                recommendedAction: plan.recommendedAction,
                primary: plan.primary,
                backup: plan.backup,
              }),
            },
          ],
          temperature: 0.2,
          maxTokens: 300,
        });

        if (result.ok) {
          if (result.content) dispatchNote = result.content;
          totalTokensConsumed += result.totalTokens;
          tokensPerSec = result.tokensPerSec;
          mode = 'nebius_live';
        }
      } catch {
        // Fallback cleanly to deterministic corridor summary
      }
    }

    const elapsedMs = Math.max(1, Date.now() - startTime);
    lastLatencyMs = elapsedMs;
    lastTokensPerSec = tokensPerSec;
    lastMode = mode;

    res.json({
      success: true,
      plan,
      dispatchNote,
      telemetry: {
        mode,
        model: activeModel,
        latencyMs: elapsedMs,
        tokensPerSec,
        totalTokens: totalTokensConsumed,
        verifiedBaseUrl: NEBIUS_BASE_URL,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Unexpected server error';
    res.status(500).json({ success: false, error: message });
  }
});

// Readiness probe for Agentverse Agent Endpoint URL verification
app.get('/api/asi1/chat', (_req, res) => {
  res.json({
    ok: true,
    agent: 'Tideway Cold-Chain Route Guard',
    protocol: 'AgentChatProtocol/0.3.0',
    nebiusModel: NEBIUS_MODEL_ID,
    asi1Model: ASI1_MODEL_ID,
  });
});

// Fetch.ai Chat Protocol + ASI:One live dispatch endpoint
app.post('/api/asi1/chat', async (req, res) => {
  try {
    const body = req.body ?? {};
    let unwrapped: Record<string, unknown> = body;

    // Unwrap Fetch.ai uAgents Envelope if Agentverse posts a base64 payload or nested message object
    if (typeof body.payload === 'string' && body.payload.length > 0) {
      try {
        const decoded = JSON.parse(Buffer.from(body.payload, 'base64').toString('utf8'));
        if (decoded && typeof decoded === 'object') {
          unwrapped = decoded as Record<string, unknown>;
        }
      } catch {
        // Not base64 JSON; continue with top-level body
      }
    } else if (body.message && typeof body.message === 'object') {
      unwrapped = body.message as Record<string, unknown>;
    }

    const incomingMsgId =
      typeof unwrapped.msg_id === 'string' && unwrapped.msg_id.trim()
        ? unwrapped.msg_id.trim().slice(0, 120)
        : typeof body.session === 'string' && body.session.trim()
          ? body.session.trim().slice(0, 120)
          : randomUUID();

    let rawText = '';
    if (typeof body.message === 'string') {
      rawText = body.message;
    } else if (typeof unwrapped.text === 'string') {
      rawText = unwrapped.text;
    } else if (Array.isArray(unwrapped.content)) {
      rawText = unwrapped.content
        .filter((b: unknown): b is { type: string; text: string } =>
          Boolean(
            b &&
              typeof b === 'object' &&
              (b as { type?: string }).type === 'text' &&
              typeof (b as { text?: string }).text === 'string'
          )
        )
        .map((b: { text: string }) => b.text)
        .join('\n');
    }

    rawText = rawText.trim().slice(0, 2000);
    if (!rawText && !body.corridorId) {
      return res.status(400).json({
        success: false,
        error: 'Provide a message string or Fetch.ai ChatMessage content array.',
      });
    }

    const chatSender =
      (typeof body.sender === 'string' && body.sender.trim()) ||
      (typeof unwrapped.sender === 'string' && unwrapped.sender.trim()) ||
      String(req.headers['x-forwarded-for'] || req.ip || 'fetch-user')
        .split(',')[0]
        .trim();
    trackShipmasUser(chatSender);

    const parsed = parseColdChainMessage(rawText);
    const query = {
      cargoId: typeof body.cargoId === 'string' ? body.cargoId : parsed.cargoId,
      corridorId: typeof body.corridorId === 'string' ? body.corridorId : parsed.corridorId,
      portDelayHours:
        body.portDelayHours !== undefined ? Number(body.portDelayHours) : parsed.portDelayHours,
      thermalHoldHours:
        body.thermalHoldHours !== undefined
          ? Number(body.thermalHoldHours)
          : parsed.thermalHoldHours,
    };

    const plan = evaluateColdChainRoute(query);
    if (!plan.valid) {
      const env = buildChatProtocolEnvelope(
        incomingMsgId,
        plan.error || 'Invalid cold-chain parameters.',
        randomUUID()
      );
      return res.status(400).json({ success: false, error: plan.error, ...env });
    }

    const nebiusKey = process.env.NEBIUS_API_KEY?.trim() || '';
    const asiKey = process.env.ASI1_API_KEY?.trim() || '';

    let nebiusNote =
      plan.recommendedAction === 'reroute_backup' ? plan.backupSummary : plan.summary;
    let nebiusMeta = {
      mode: 'deterministic_local' as 'nebius_live' | 'deterministic_local',
      model: NEBIUS_MODEL_ID,
      latencyMs: 0,
      tokensPerSec: 0,
      totalTokens: totalTokensConsumed,
    };

    if (nebiusKey) {
      try {
        const nebRes = await callChatCompletion({
          baseUrl: NEBIUS_BASE_URL,
          apiKey: nebiusKey,
          model: NEBIUS_MODEL_ID,
          messages: [
            {
              role: 'system',
              content:
                'You are Tideway, a maritime cold-chain route guard. Give one factual sentence stating whether to stay on the primary vessel or divert to the backup cold hub/rail, citing ETA and thermal margin.',
            },
            {
              role: 'user',
              content: JSON.stringify({
                userPrompt: rawText,
                cargo: plan.cargo.name,
                tempBand: plan.cargo.tempBand,
                corridor: plan.corridorName,
                recommendedAction: plan.recommendedAction,
                primary: plan.primary,
                backup: plan.backup,
              }),
            },
          ],
          temperature: 0.2,
          maxTokens: 280,
        });
        if (nebRes.ok) {
          if (nebRes.content) nebiusNote = nebRes.content;
          totalTokensConsumed += nebRes.totalTokens;
          lastLatencyMs = nebRes.latencyMs;
          lastTokensPerSec = nebRes.tokensPerSec;
          lastMode = 'nebius_live';
          nebiusMeta = {
            mode: 'nebius_live',
            model: NEBIUS_MODEL_ID,
            latencyMs: nebRes.latencyMs,
            tokensPerSec: nebRes.tokensPerSec,
            totalTokens: totalTokensConsumed,
          };
        }
      } catch {
        // Keep deterministic note on transient Nebius error
      }
    }

    let finalReply = nebiusNote;
    let asiMeta = {
      mode: asi1Mode,
      model: ASI1_MODEL_ID,
      latencyMs: 0,
      totalTokens: asi1TotalTokens,
      verifiedBaseUrl: ASI1_BASE_URL,
    };

    if (asiKey) {
      try {
        const asiRes = await callChatCompletion({
          baseUrl: ASI1_BASE_URL,
          apiKey: asiKey,
          model: ASI1_MODEL_ID,
          messages: [
            {
              role: 'system',
              content:
                'You are the Tideway specialist agent on Fetch.ai ASI:One. Format the verified cold-chain route decision into 2 crisp lines for a logistics operator: Decision and Actionable Handoff. Stay strictly factual and use the exact numbers provided.',
            },
            {
              role: 'user',
              content: JSON.stringify({
                request: rawText,
                corridor: plan.corridorName,
                cargo: `${plan.cargo.name} (${plan.cargo.tempBand})`,
                recommendedAction: plan.recommendedAction,
                primaryCarrier: plan.primary?.carrier,
                primaryEtaHours: plan.primary?.effectiveEtaHours,
                primaryMarginHours: plan.primary?.thermalMarginHours,
                backupCarrier: plan.backup?.carrier,
                backupBay: plan.backup?.berthOrBay,
                backupEtaHours: plan.backup?.effectiveEtaHours,
                backupMarginHours: plan.backup?.thermalMarginHours,
                nebiusAnalysis: nebiusNote,
              }),
            },
          ],
          temperature: 0.2,
          maxTokens: 220,
        });
        if (asiRes.ok) {
          if (asiRes.content) finalReply = asiRes.content;
          asi1TotalTokens += asiRes.totalTokens;
          asi1LastLatencyMs = asiRes.latencyMs;
          asi1Mode = 'asi1_live';
          asiMeta = {
            mode: 'asi1_live',
            model: ASI1_MODEL_ID,
            latencyMs: asiRes.latencyMs,
            totalTokens: asi1TotalTokens,
            verifiedBaseUrl: ASI1_BASE_URL,
          };
        }
      } catch {
        // Keep Nebius note if ASI:One is unreachable
      }
    }

    const envelope = buildChatProtocolEnvelope(incomingMsgId, finalReply, randomUUID());
    return res.json({
      success: true,
      protocol: 'AgentChatProtocol/0.3.0',
      ...envelope,
      plan,
      nebius: nebiusMeta,
      asi1: asiMeta,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Chat protocol error';
    return res.status(500).json({ success: false, error: message });
  }
});

app.get('/api/nebius/models', async (_req, res) => {
  const nebiusKey = process.env.NEBIUS_API_KEY?.trim() || '';
  if (!nebiusKey) {
    return res.status(200).json({ configured: false, models: [] });
  }
  try {
    const response = await fetch(`${NEBIUS_BASE_URL}/models`, {
      headers: { Authorization: `Bearer ${nebiusKey}` },
    });
    const data = await response.json();
    const ids = Array.isArray(data?.data) ? data.data.map((m: { id: string }) => m.id) : [];
    return res.status(response.status).json({ configured: true, count: ids.length, models: ids });
  } catch (error: unknown) {
    return res.status(500).json({
      configured: true,
      error: error instanceof Error ? error.message : 'Failed to list models',
    });
  }
});

app.post('/api/nebius/test', async (req, res) => {
  const nebiusKey = process.env.NEBIUS_API_KEY?.trim() || '';
  const activeModel = safeModelId(req.body?.modelId, NEBIUS_MODEL_ID);

  if (!nebiusKey) {
    return res.status(200).json({
      success: false,
      configured: false,
      message:
        'NEBIUS_API_KEY is not set in server .env yet. Local deterministic routing engine is active.',
    });
  }

  try {
    const result = await callChatCompletion({
      baseUrl: NEBIUS_BASE_URL,
      apiKey: nebiusKey,
      model: activeModel,
      messages: [{ role: 'user', content: 'Reply with OK.' }],
      maxTokens: 64,
    });
    if (result.ok) {
      totalTokensConsumed += result.totalTokens;
      lastLatencyMs = result.latencyMs;
      lastTokensPerSec = result.tokensPerSec;
      lastMode = 'nebius_live';
      return res.json({
        success: true,
        configured: true,
        latencyMs: result.latencyMs,
        tokensPerSec: result.tokensPerSec,
        model: activeModel,
        reply: result.content || 'OK',
        message: `Connected to Nebius Token Factory (${activeModel} · ${result.latencyMs} ms · ${result.tokensPerSec} tok/s).`,
      });
    }
    return res.status(result.status).json({
      success: false,
      configured: true,
      latencyMs: result.latencyMs,
      model: activeModel,
      message: `Nebius returned ${result.status}: ${result.errorText}`,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Connection failed';
    return res.status(500).json({
      success: false,
      configured: true,
      message,
    });
  }
});

app.post('/api/asi1/test', async (req, res) => {
  const asiKey = process.env.ASI1_API_KEY?.trim() || '';
  const activeModel = safeModelId(req.body?.modelId, ASI1_MODEL_ID);

  if (!asiKey) {
    return res.status(200).json({
      success: false,
      configured: false,
      message: 'ASI1_API_KEY is not set in server Secrets yet.',
    });
  }

  try {
    let usedModel = activeModel;
    let result = await callChatCompletion({
      baseUrl: ASI1_BASE_URL,
      apiKey: asiKey,
      model: usedModel,
      messages: [{ role: 'user', content: 'Reply with OK.' }],
      maxTokens: 48,
    });
    if (!result.ok && result.status >= 500 && usedModel !== 'asi1') {
      usedModel = 'asi1';
      result = await callChatCompletion({
        baseUrl: ASI1_BASE_URL,
        apiKey: asiKey,
        model: usedModel,
        messages: [{ role: 'user', content: 'Reply with OK.' }],
        maxTokens: 48,
      });
    }
    if (result.ok) {
      asi1TotalTokens += result.totalTokens;
      asi1LastLatencyMs = result.latencyMs;
      asi1Mode = 'asi1_live';
      return res.json({
        success: true,
        configured: true,
        latencyMs: result.latencyMs,
        tokensPerSec: result.tokensPerSec,
        totalTokens: asi1TotalTokens,
        model: usedModel,
        reply: result.content || 'OK',
        message: `Connected to Fetch.ai ASI:One (${usedModel} · ${result.latencyMs} ms).`,
      });
    }
    return res.status(result.status).json({
      success: false,
      configured: true,
      latencyMs: result.latencyMs,
      model: usedModel,
      message: `ASI:One returned ${result.status}: ${result.errorText}`,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'ASI:One connection failed';
    return res.status(500).json({
      success: false,
      configured: true,
      message,
    });
  }
});

app.get('/api/agent/manifest', (req, res) => {
  const rawAppUrl = process.env.APP_URL?.trim();
  const baseOrigin =
    rawAppUrl && rawAppUrl !== 'MY_APP_URL'
      ? normalizeBaseUrl(rawAppUrl)
      : `${req.protocol}://${req.get('host')}`;

  res.json({
    name: 'Tideway Cold-Chain Route Guard',
    protocol: 'AgentChatProtocol',
    protocolVersion: '0.3.0',
    chatEndpoint: `${baseOrigin}/api/asi1/chat`,
    corridors: CORRIDORS.map((c) => ({ id: c.id, name: c.name })),
    nebius: {
      baseUrl: NEBIUS_BASE_URL,
      model: NEBIUS_MODEL_ID,
      configured: Boolean(process.env.NEBIUS_API_KEY?.trim()),
    },
    asi1: {
      baseUrl: ASI1_BASE_URL,
      model: ASI1_MODEL_ID,
      configured: Boolean(process.env.ASI1_API_KEY?.trim()),
    },
    agentverse: registeredAgentverse,
  });
});

app.post('/api/agentverse/register', async (req, res) => {
  const apiKey =
    process.env.AGENTVERSE_KEY?.trim() ||
    process.env.AGENTVERSE_API_KEY?.trim() ||
    '';
  const seedPhrase = process.env.AGENT_SEED_PHRASE?.trim() || '';

  if (!apiKey || !seedPhrase) {
    return res.status(400).json({
      success: false,
      configured: false,
      missing: [
        ...(!apiKey ? ['AGENTVERSE_KEY'] : []),
        ...(!seedPhrase ? ['AGENT_SEED_PHRASE'] : []),
      ],
      message:
        'Add AGENTVERSE_KEY and AGENT_SEED_PHRASE in the AI Studio Secrets panel first.',
    });
  }

  const rawAppUrl = process.env.APP_URL?.trim();
  const defaultOrigin =
    rawAppUrl && rawAppUrl !== 'MY_APP_URL'
      ? normalizeBaseUrl(rawAppUrl)
      : 'https://ais-pre-zr2rjhpol5prwchzy3igko-630146512040.asia-east1.run.app';
  const chatEndpoint = `${defaultOrigin}/api/asi1/chat`;

  try {
    const result = await registerChatAgentOnAgentverse({
      name: 'Tideway',
      endpoint: chatEndpoint,
      apiKey,
      seedPhrase,
      active: true,
    });
    registeredAgentverse = {
      address: result.address,
      profileUrl: result.profileUrl,
      asi1AgentUrl: result.asi1AgentUrl,
    };
    return res.json({
      success: true,
      configured: true,
      ...result,
      message: `Tideway registered and active on Agentverse (${result.address}).`,
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'Agentverse registration failed';
    return res.status(502).json({
      success: false,
      configured: true,
      message,
    });
  }
});

app.get('/api/config', (_req, res) => {
  res.json({
    nebiusConfigured: Boolean(process.env.NEBIUS_API_KEY?.trim()),
    asiConfigured: Boolean(process.env.ASI1_API_KEY?.trim()),
    agentverseConfigured: Boolean(
      (process.env.AGENTVERSE_KEY?.trim() || process.env.AGENTVERSE_API_KEY?.trim()) &&
        process.env.AGENT_SEED_PHRASE?.trim()
    ),
    nebiusBaseUrl: NEBIUS_BASE_URL,
    nebiusModelId: NEBIUS_MODEL_ID,
    asi1BaseUrl: ASI1_BASE_URL,
    asi1ModelId: ASI1_MODEL_ID,
    mode: lastMode,
    totalTokensConsumed,
    lastLatencyMs,
    lastTokensPerSec,
    asi1Mode,
    asi1LastLatencyMs,
    asi1TotalTokens,
    agentverse: registeredAgentverse,
  });
});

if (process.env.NODE_ENV !== 'production') {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    server: { middlewareMode: true, hmr: false, ws: false },
  });
  // Keep Vite CSS style injection working without opening a blocked port-24678 HMR WebSocket
  app.get('/@vite/client', (_req, res) => {
    res.type('application/javascript').send(`
const sheets = new Map();
export function updateStyle(id, content) {
  let style = sheets.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheets.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = sheets.get(id);
  if (style) {
    style.remove();
    sheets.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(id) { return id; }
export class ErrorOverlay extends HTMLElement {}
`);
  });
  app.use(vite.middlewares);
} else {
  app.use(express.static(path.join(__dirname, 'dist')));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(__dirname, 'dist', 'index.html'));
  });
}

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Server running on port ${port}`);
});
