import { createHash } from 'crypto';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { bech32 } from '@scure/base';

export const AGENT_CHAT_PROTOCOL_DIGEST =
  'proto:30a801ed3a83f9a0ff0a9f1e6fe958cb91da1fc2218b153df7b6cbf87bd33d62';

const AGENTVERSE_BASE = 'https://agentverse.ai';

export interface AgentIdentity {
  address: string;
  pubKeyHex: string;
  sign: (data: Uint8Array) => string;
  signDigest: (digest32: Uint8Array) => string;
}

function sha256(chunks: Uint8Array[]): Uint8Array {
  const h = createHash('sha256');
  for (const c of chunks) h.update(c);
  return new Uint8Array(h.digest());
}

/**
 * Mirrors uagents_core.identity.Identity.from_seed(seed, index=0).
 */
export function deriveAgentIdentity(seed: string, index = 0): AgentIdentity {
  if (!seed || seed.trim().length < 4) {
    throw new Error('AGENT_SEED_PHRASE must be at least 4 characters.');
  }
  const prefixHash = sha256([Buffer.from('agent', 'utf8'), Uint8Array.from([index & 0xff])]);
  const seedHash = sha256([Buffer.from(seed, 'utf8')]);
  const privKey = sha256([prefixHash, seedHash]);
  const pubKey = secp256k1.getPublicKey(privKey, true);
  const address = bech32.encode('agent', bech32.toWords(pubKey), 128);

  const signDigest = (digest32: Uint8Array): string => {
    const sig64 = secp256k1.sign(digest32, privKey, { prehash: false });
    return bech32.encode('sig', bech32.toWords(sig64), 256);
  };

  const sign = (data: Uint8Array): string => signDigest(sha256([data]));

  return {
    address,
    pubKeyHex: Buffer.from(pubKey).toString('hex'),
    sign,
    signDigest,
  };
}

export interface AgentverseRegistrationResult {
  address: string;
  name: string;
  endpoint: string;
  active: boolean;
  profileUrl: string;
  asi1AgentUrl: string;
  alreadyExisted: boolean;
}

/**
 * Mirrors uagents_core.utils.registration.register_chat_agent() against Agentverse v2 + Almanac.
 */
export async function registerChatAgentOnAgentverse(params: {
  name: string;
  endpoint: string;
  apiKey: string;
  seedPhrase: string;
  description?: string;
  readme?: string;
  starterPrompts?: string[];
  active?: boolean;
  trackInteractions?: boolean;
}): Promise<AgentverseRegistrationResult> {
  const identity = deriveAgentIdentity(params.seedPhrase, 0);
  const address = identity.address;
  const authHeaders = {
    'content-type': 'application/json',
    authorization: `Bearer ${params.apiKey}`,
  };

  // 1. Check if agent already exists on Agentverse
  const checkRes = await fetch(`${AGENTVERSE_BASE}/v2/agents/${address}`, {
    headers: authHeaders,
  });
  const alreadyExisted = checkRes.status !== 404;

  if (checkRes.status === 401 || checkRes.status === 403) {
    const errText = await checkRes.text();
    throw new Error(`Agentverse authentication failed (${checkRes.status}): ${errText.slice(0, 200)}`);
  }

  // 2. Prove ownership via challenge-response if new agent
  if (checkRes.status === 404) {
    const challengeRes = await fetch(
      `${AGENTVERSE_BASE}/v2/identity/${address}/challenge`,
      { headers: { authorization: `Bearer ${params.apiKey}` } }
    );
    if (!challengeRes.ok) {
      const errText = await challengeRes.text();
      throw new Error(
        `Agentverse identity challenge failed (${challengeRes.status}): ${errText.slice(0, 200)}`
      );
    }
    const { challenge } = (await challengeRes.json()) as { challenge: string };
    const proofRes = await fetch(`${AGENTVERSE_BASE}/v2/identity`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        address,
        challenge,
        challenge_response: identity.sign(Buffer.from(challenge, 'utf8')),
      }),
    });
    if (!proofRes.ok) {
      const errText = await proofRes.text();
      throw new Error(
        `Agentverse identity proof failed (${proofRes.status}): ${errText.slice(0, 200)}`
      );
    }
  }

  // 3. Register / update Chat Protocol agent profile & endpoint
  const trackInteractions = params.trackInteractions ?? true;
  const endpoints = [
    {
      url: trackInteractions
        ? `${AGENTVERSE_BASE}/v2/agents/proxy/submit`
        : params.endpoint,
      weight: 1,
    },
  ];

  const regRes = await fetch(`${AGENTVERSE_BASE}/v2/agents`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      address,
      name: params.name,
      handle: null,
      url: params.endpoint,
      agent_type: 'uagent',
      profile: {
        description:
          params.description ??
          'Cold-chain maritime route guard powered by Nebius open models (zai-org/GLM-5.4) and ASI:One.',
        readme:
          params.readme ??
          '# Tideway — Cold-Chain Cargo Route Guard\n\nMonitors refrigerated container thermal hold against port berth congestion and dispatches immediate diversions to certified port cold vaults or express reefer rail before temperature limits break.',
        avatar_url: '',
        banner_url: '',
        starter_prompts: params.starterPrompts ?? [
          'Check mRNA biologics Rotterdam to Hamburg with 9h port delay and 20h thermal hold',
          'Evaluate fresh salmon Antwerp to Felixstowe with 8h congestion and 14h remaining hold',
        ],
      },
      endpoints,
      protocols: [AGENT_CHAT_PROTOCOL_DIGEST],
      metadata: {
        categories: ['logistics'],
        is_public: 'True',
      },
    }),
  });

  if (!regRes.ok) {
    const errText = await regRes.text();
    throw new Error(
      `Agentverse agent registration failed (${regRes.status}): ${errText.slice(0, 240)}`
    );
  }

  // 4. Mark agent active in Almanac so it is discoverable on Agentverse & ASI:One
  const isActive = params.active ?? true;
  if (isActive) {
    const timestamp = Math.floor(Date.now() / 1000);
    // Keys must be sorted alphabetically with no whitespace to match Python json.dumps(sort_keys=True, separators=(",", ":"))
    const canonicalPayload = JSON.stringify({
      agent_identifier: address,
      is_active: true,
      timestamp,
    });
    const digest = sha256([Buffer.from(canonicalPayload, 'utf8')]);
    const signature = identity.signDigest(digest);

    const statusRes = await fetch(
      `${AGENTVERSE_BASE}/v1/almanac/agents/${address}/status`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          agent_identifier: address,
          is_active: true,
          timestamp,
          signature,
        }),
      }
    );

    if (!statusRes.ok) {
      const errText = await statusRes.text();
      throw new Error(
        `Agent registered (${address}), but Almanac activation returned ${statusRes.status}: ${errText.slice(0, 200)}`
      );
    }
  }

  return {
    address,
    name: params.name,
    endpoint: params.endpoint,
    active: isActive,
    profileUrl: `${AGENTVERSE_BASE}/agents/details/${address}/profile`,
    asi1AgentUrl: `https://asi1.ai/chat?agent=${address}`,
    alreadyExisted,
  };
}
