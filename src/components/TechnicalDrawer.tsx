import React, { useEffect, useState } from 'react';
import { X, Copy, Check, ArrowUpRight } from 'lucide-react';

export interface RuntimeTelemetry {
  mode: 'nebius_live' | 'deterministic_local';
  model: string;
  latencyMs: number;
  tokensPerSec: number;
  totalTokens: number;
  verifiedBaseUrl: string;
}

interface ServerConfigSnapshot {
  nebiusConfigured: boolean;
  asiConfigured: boolean;
  asi1BaseUrl: string;
  asi1ModelId: string;
  asi1Mode: 'asi1_live' | 'not_verified';
  asi1LastLatencyMs: number;
  asi1TotalTokens: number;
  agentverse: {
    address: string;
    profileUrl: string;
    asi1AgentUrl: string;
  };
}

interface TechnicalDrawerProps {
  open: boolean;
  onClose: () => void;
  telemetry: RuntimeTelemetry;
}

const PYTHON_ADAPTER = `#!/usr/bin/env python3
"""Tideway Fetch.ai Agentverse & ASI:One Chat Protocol Agent (tideway_agent.py)."""
import asyncio, os
from datetime import datetime, timezone
from uuid import uuid4
import requests
from uagents import Agent, Context, Protocol
from uagents_core.contrib.protocols.chat import (
    ChatAcknowledgement, ChatMessage, StartSessionContent, TextContent, chat_protocol_spec,
)
from uagents_core.utils.registration import (
    register_chat_agent, RegistrationRequestCredentials,
)

TIDEWAY_CHAT_ENDPOINT = (
    os.getenv("TIDEWAY_API_URL", "https://ais-pre-zr2rjhpol5prwchzy3igko-630146512040.asia-east1.run.app").rstrip("/")
    + "/api/asi1/chat"
)

if os.getenv("AGENTVERSE_KEY") and os.getenv("AGENT_SEED_PHRASE"):
    register_chat_agent(
        "Tideway",
        TIDEWAY_CHAT_ENDPOINT,
        active=True,
        credentials=RegistrationRequestCredentials(
            agentverse_api_key=os.environ["AGENTVERSE_KEY"],
            agent_seed_phrase=os.environ["AGENT_SEED_PHRASE"],
        ),
    )

agent = Agent()
chat_proto = Protocol(spec=chat_protocol_spec)

def _dispatch(text: str, msg_id: str) -> str:
    resp = requests.post(
        TIDEWAY_CHAT_ENDPOINT,
        json={"msg_id": msg_id, "timestamp": datetime.now(timezone.utc).isoformat(), "content": [{"type": "text", "text": text}]},
        timeout=20,
    )
    resp.raise_for_status()
    return resp.json()["message"]["content"][0]["text"]

@chat_proto.on_message(ChatMessage)
async def on_chat(ctx: Context, sender: str, msg: ChatMessage):
    await ctx.send(sender, ChatAcknowledgement(timestamp=datetime.now(timezone.utc), acknowledged_msg_id=msg.msg_id))
    text = "\\n".join(c.text for c in msg.content if isinstance(c, TextContent)).strip()
    if not text:
        return
    reply = await asyncio.to_thread(_dispatch, text, str(msg.msg_id))
    await ctx.send(sender, ChatMessage(timestamp=datetime.now(timezone.utc), msg_id=uuid4(), content=[TextContent(type="text", text=reply)]))

agent.include(chat_proto, publish_manifest=True)
if __name__ == "__main__":
    agent.run()
`;

const safeHref = (url: string): string | null => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
};

export function TechnicalDrawer({ open, onClose, telemetry }: TechnicalDrawerProps) {
  const [config, setConfig] = useState<ServerConfigSnapshot | null>(null);
  const [testingNebius, setTestingNebius] = useState(false);
  const [testingAsi, setTestingAsi] = useState(false);
  const [testingChat, setTestingChat] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [regNote, setRegNote] = useState<string | null>(null);
  const [chatPreview, setChatPreview] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const loadConfig = async () => {
    try {
      const res = await fetch('/api/config');
      if (res.ok) setConfig(await res.json());
    } catch {
      // Non-blocking config read
    }
  };

  useEffect(() => {
    if (open) loadConfig();
  }, [open]);

  if (!open) return null;

  const handleTestNebius = async () => {
    setTestingNebius(true);
    setStatusNote(null);
    try {
      const res = await fetch('/api/nebius/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelId: telemetry.model }),
      });
      const data = await res.json();
      setStatusNote(data.message || (data.success ? 'Nebius connected.' : 'Not configured.'));
      loadConfig();
    } catch {
      setStatusNote('Unable to reach local server endpoint.');
    } finally {
      setTestingNebius(false);
    }
  };

  const handleRegisterAgentverse = async () => {
    setRegistering(true);
    setRegNote(null);
    try {
      const res = await fetch('/api/agentverse/register', { method: 'POST' });
      const data = await res.json();
      setRegNote(data.message || (data.success ? 'Registered on Agentverse.' : 'Registration failed.'));
      loadConfig();
    } catch {
      setRegNote('Unable to reach /api/agentverse/register.');
    } finally {
      setRegistering(false);
    }
  };

  const handleTestAsi = async () => {
    setTestingAsi(true);
    setStatusNote(null);
    try {
      const res = await fetch('/api/asi1/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelId: config?.asi1ModelId || 'asi1-mini' }),
      });
      const data = await res.json();
      setStatusNote(data.message || (data.success ? 'ASI:One connected.' : 'Not configured.'));
      loadConfig();
    } catch {
      setStatusNote('Unable to reach local server endpoint.');
    } finally {
      setTestingAsi(false);
    }
  };

  const handleTestChatProtocol = async () => {
    setTestingChat(true);
    setChatPreview(null);
    try {
      const res = await fetch('/api/asi1/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          msg_id: `drawer-${Date.now()}`,
          timestamp: new Date().toISOString(),
          content: [
            {
              type: 'text',
              text: 'mRNA biologics Rotterdam to Hamburg with 9h port delay and 20h thermal hold',
            },
          ],
        }),
      });
      const data = await res.json();
      if (data.success && data.message?.content?.[0]?.text) {
        const nebStats =
          data.nebius?.mode === 'nebius_live'
            ? `Nebius ${data.nebius.model} (${data.nebius.latencyMs} ms · ${data.nebius.tokensPerSec} tok/s)`
            : 'Nebius local fallback';
        const asiStats =
          data.asi1?.mode === 'asi1_live'
            ? `ASI:One ${data.asi1.model} (${data.asi1.latencyMs} ms)`
            : 'ASI:One standby';
        setChatPreview(
          `Ack: ${data.acknowledgement?.acknowledged_msg_id}\n${data.message.content[0].text}\n— ${nebStats} · ${asiStats}`
        );
        loadConfig();
      } else {
        setChatPreview(data.error || 'Chat Protocol test returned an error.');
      }
    } catch {
      setChatPreview('Unable to reach /api/asi1/chat.');
    } finally {
      setTestingChat(false);
    }
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(PYTHON_ADAPTER);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const profileHref = config?.agentverse.profileUrl
    ? safeHref(config.agentverse.profileUrl)
    : null;
  const asiAgentHref = config?.agentverse.asi1AgentUrl
    ? safeHref(config.agentverse.asi1AgentUrl)
    : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="technical-drawer-title"
      className="fixed inset-0 z-50 flex justify-end bg-[#14191E]/35"
      onClick={onClose}
    >
      <div
        className="h-full w-full max-w-lg overflow-y-auto bg-[#F5F4F0] border-l border-[#DAD8D1] p-8 text-[#14191E]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#DFDDD6] pb-5">
          <h2 id="technical-drawer-title" className="text-lg font-semibold tracking-tight">
            Corridor API & Adapter Details
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close technical details"
            className="p-2 text-[#545B62] hover:text-[#14191E] transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-6 space-y-8 text-sm">
          <section className="space-y-3">
            <h3 className="text-xs font-medium text-[#60676E]">Live Model & Agent Runtime</h3>
            <dl className="divide-y divide-[#E2E0D9] border-y border-[#E2E0D9] text-xs">
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[#60676E]">Nebius Token Factory</dt>
                <dd className="font-mono text-right truncate">{telemetry.verifiedBaseUrl}</dd>
              </div>
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[#60676E]">Open model</dt>
                <dd className="font-mono text-right truncate">{telemetry.model}</dd>
              </div>
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[#60676E]">Nebius latency</dt>
                <dd className="font-mono tabular-nums text-right">
                  {telemetry.latencyMs} ms
                  {telemetry.tokensPerSec > 0
                    ? ` · ${telemetry.tokensPerSec} tok/s`
                    : ' · deterministic engine'}
                </dd>
              </div>
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[#60676E]">Nebius tokens</dt>
                <dd className="font-mono tabular-nums text-right">
                  {telemetry.totalTokens.toLocaleString()}
                </dd>
              </div>
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[#60676E]">Fetch.ai ASI:One</dt>
                <dd className="font-mono text-right truncate">
                  {config?.asi1BaseUrl || 'https://api.asi1.ai/v1'} · {config?.asi1ModelId || 'asi1-mini'}
                </dd>
              </div>
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[#60676E]">ASI:One status</dt>
                <dd className="font-mono tabular-nums text-right">
                  {config?.asi1Mode === 'asi1_live'
                    ? `live · ${config.asi1LastLatencyMs} ms · ${config.asi1TotalTokens} tok`
                    : config?.asiConfigured
                      ? 'key configured · ready'
                      : 'not configured'}
                </dd>
              </div>
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[#60676E]">Chat Protocol route</dt>
                <dd className="font-mono text-right">POST /api/asi1/chat</dd>
              </div>
            </dl>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleTestNebius}
                disabled={testingNebius}
                className="rounded-lg bg-[#14191E] px-3.5 py-2 text-xs font-medium text-[#F5F4F0] hover:bg-[#27313A] transition-colors disabled:opacity-50"
              >
                {testingNebius ? 'Checking Nebius...' : 'Verify Nebius'}
              </button>
              <button
                type="button"
                onClick={handleTestAsi}
                disabled={testingAsi}
                className="rounded-lg border border-[#CFCBC2] bg-[#FAF9F6] px-3.5 py-2 text-xs font-medium text-[#14191E] hover:border-[#14191E] transition-colors disabled:opacity-50"
              >
                {testingAsi ? 'Checking ASI:One...' : 'Verify ASI:One'}
              </button>
              <button
                type="button"
                onClick={handleTestChatProtocol}
                disabled={testingChat}
                className="rounded-lg border border-[#CFCBC2] bg-[#FAF9F6] px-3.5 py-2 text-xs font-medium text-[#14191E] hover:border-[#14191E] transition-colors disabled:opacity-50"
              >
                {testingChat ? 'Dispatching...' : 'Test Chat Protocol'}
              </button>
            </div>

            {statusNote && (
              <p className="text-xs text-[#3C434A] bg-[#E9E8E3] p-3 rounded-lg">
                {statusNote}
              </p>
            )}

            {chatPreview && (
              <pre className="whitespace-pre-wrap text-xs font-mono leading-relaxed text-[#222930] bg-[#FFFFFF] border border-[#DAD8D1] p-3 rounded-lg">
                {chatPreview}
              </pre>
            )}
          </section>

          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-medium text-[#60676E]">Agentverse Registration</h3>
              <a
                href="https://app.merryshipmas.com/mcp"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#545B62] hover:text-[#14191E]"
              >
                <span>Shipmas MCP</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            </div>
            <p className="text-xs leading-relaxed text-[#50575E]">
              Register Tideway directly from server Secrets (<code className="font-mono">AGENTVERSE_KEY</code> + <code className="font-mono">AGENT_SEED_PHRASE</code>) or paste <code className="font-mono">tideway_agent.py</code> into Agentverse.
            </p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleRegisterAgentverse}
                disabled={registering}
                className="rounded-lg bg-[#14191E] px-3.5 py-2 text-xs font-medium text-[#F5F4F0] hover:bg-[#27313A] transition-colors disabled:opacity-50"
              >
                {registering ? 'Registering...' : 'Register on Agentverse'}
              </button>
            </div>
            {regNote && (
              <p className="text-xs text-[#3C434A] bg-[#E9E8E3] p-3 rounded-lg">
                {regNote}
              </p>
            )}
            <dl className="divide-y divide-[#E2E0D9] border-y border-[#E2E0D9] text-xs">
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[#60676E]">Agent address</dt>
                <dd className="font-mono text-right truncate text-[#3C434A]">
                  {config?.agentverse.address || '[blank until registered]'}
                </dd>
              </div>
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[#60676E]">Profile URL</dt>
                <dd className="font-mono text-right truncate text-[#3C434A]">
                  {profileHref ? (
                    <a
                      href={profileHref}
                      target="_blank"
                      rel="noreferrer"
                      className="underline hover:text-[#C84B1F]"
                    >
                      {profileHref}
                    </a>
                  ) : (
                    '[blank until registered]'
                  )}
                </dd>
              </div>
              <div className="flex justify-between gap-4 py-2.5">
                <dt className="text-[#60676E]">Direct ASI:One link</dt>
                <dd className="font-mono text-right truncate text-[#3C434A]">
                  {asiAgentHref ? (
                    <a
                      href={asiAgentHref}
                      target="_blank"
                      rel="noreferrer"
                      className="underline hover:text-[#C84B1F]"
                    >
                      {asiAgentHref}
                    </a>
                  ) : (
                    '[blank until registered]'
                  )}
                </dd>
              </div>
            </dl>
          </section>

          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-medium text-[#60676E]">Agentverse Adapter (tideway_agent.py)</h3>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#14191E] hover:opacity-70 transition-opacity"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? 'Copied' : 'Copy script'}</span>
              </button>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-[#DAD8D1] bg-[#FFFFFF] p-4 font-mono text-[11px] leading-relaxed text-[#222930]">
              {PYTHON_ADAPTER}
            </pre>
          </section>
        </div>
      </div>
    </div>
  );
}
