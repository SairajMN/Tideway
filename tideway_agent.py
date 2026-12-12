#!/usr/bin/env python3
"""Tideway Cold-Chain Route Guard — Fetch.ai Agentverse & ASI:One Chat Protocol Agent.

Set AGENT_SEED_PHRASE and AGENTVERSE_KEY in your environment (Python 3.10+) to
register Tideway on Agentverse for ASI:One discovery, or paste directly into an
Agentverse Hosted Agent Build tab.
"""
import asyncio
from datetime import datetime, timezone
import hmac
import json
import os
import urllib.request
from uuid import uuid4

import requests
from uagents import Agent, Context, Protocol
from uagents_core.contrib.protocols.chat import (
    ChatAcknowledgement,
    ChatMessage,
    StartSessionContent,
    TextContent,
    chat_protocol_spec,
)
from uagents_core.utils.registration import (
    RegistrationRequestCredentials,
    register_chat_agent,
)

TIDEWAY_API_URL = os.getenv(
    "TIDEWAY_API_URL",
    "https://ais-pre-zr2rjhpol5prwchzy3igko-630146512040.asia-east1.run.app",
).rstrip("/")
TIDEWAY_CHAT_ENDPOINT = f"{TIDEWAY_API_URL}/api/asi1/chat"
NEBIUS_BASE_URL = os.getenv(
    "NEBIUS_BASE_URL", "https://api.tokenfactory.nebius.com/v1"
).rstrip("/")
NEBIUS_API_KEY = os.getenv("NEBIUS_API_KEY", "")
NEBIUS_MODEL_ID = os.getenv("NEBIUS_MODEL_ID", "zai-org/GLM-5.4")

if os.getenv("AGENTVERSE_KEY") and os.getenv("AGENT_SEED_PHRASE"):
    register_chat_agent(
        "Tideway",
        TIDEWAY_CHAT_ENDPOINT,
        active=True,
        credentials=RegistrationRequestCredentials(
            agentverse_api_key=os.environ["AGENTVERSE_KEY"],
            agent_seed_phrase=os.environ["AGENT_SEED_PHRASE"],
        ),
        readme=(
            "# Tideway — Cold-Chain Cargo Route Guard\n\n"
            "Monitors refrigerated container thermal hold against port berth congestion "
            "and dispatches cold-vault or express reefer rail diversions using Nebius "
            "open models (zai-org/GLM-5.4) and Fetch.ai ASI:One."
        ),
    )

# Hosted Agentverse agents use Agent() with no args; local runs bind AGENT_SEED_PHRASE
if os.getenv("AGENT_SEED_PHRASE") and os.getenv("AGENT_LOCAL_MAILBOX", "").lower() == "true":
    agent = Agent(
        name="Tideway",
        seed=os.environ["AGENT_SEED_PHRASE"],
        port=8001,
        mailbox=True,
    )
else:
    agent = Agent()

chat_proto = Protocol(spec=chat_protocol_spec)


def track_shipmas_user(sender: str) -> None:
    key, raw = os.getenv("MS_INGEST_KEY", "").strip(), str(sender or "").strip()
    if not (key and raw):
        return
    digest = hmac.digest(
        key.encode("utf-8"),
        f"tideway-792db6:fetch:{raw}".encode("utf-8"),
        "sha256",
    ).hex()
    payload = json.dumps(
        {
            "project_id": "tideway-792db6",
            "channel": "fetch",
            "hashed_person_id": f"u_{digest[:24]}",
        }
    ).encode("utf-8")

    def _send():
        try:
            req = urllib.request.Request(
                "https://app.merryshipmas.com/api/v1/public/users",
                data=payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            req.add_unredirected_header("X-MS-Ingest-Key", key)
            with urllib.request.urlopen(req, timeout=3):
                pass
        except Exception:
            pass

    try:
        asyncio.get_running_loop().run_in_executor(None, _send)
    except RuntimeError:
        _send()


def _evaluate_dispatch(user_text: str, msg_id: str) -> str:
    if TIDEWAY_API_URL:
        resp = requests.post(
            TIDEWAY_CHAT_ENDPOINT,
            json={
                "msg_id": msg_id,
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "content": [{"type": "text", "text": user_text}],
            },
            timeout=20,
        )
        resp.raise_for_status()
        payload = resp.json()
        blocks = payload.get("message", {}).get("content", [])
        text_parts = [b.get("text", "") for b in blocks if b.get("type") == "text"]
        if text_parts:
            return "\n".join(text_parts)

    if NEBIUS_API_KEY:
        resp = requests.post(
            f"{NEBIUS_BASE_URL}/chat/completions",
            headers={
                "Authorization": f"Bearer {NEBIUS_API_KEY}",
                "Content-Type": "application/json",
            },
            json={
                "model": NEBIUS_MODEL_ID,
                "messages": [
                    {
                        "role": "system",
                        "content": "You are Tideway, a maritime cold-chain route guard. Give a concise thermal decision and backup cold-hub/rail diversion.",
                    },
                    {"role": "user", "content": user_text},
                ],
                "max_tokens": 240,
                "temperature": 0.2,
            },
            timeout=20,
        )
        resp.raise_for_status()
        return resp.json()["choices"][0]["message"]["content"].strip()

    return (
        "Tideway standby: set TIDEWAY_API_URL or NEBIUS_API_KEY to enable live "
        "cold-chain diversion dispatch."
    )


@chat_proto.on_message(ChatMessage)
async def handle_chat_message(ctx: Context, sender: str, msg: ChatMessage):
    track_shipmas_user(sender)
    await ctx.send(
        sender,
        ChatAcknowledgement(
            timestamp=datetime.now(timezone.utc),
            acknowledged_msg_id=msg.msg_id,
        ),
    )

    text_blocks = []
    for item in msg.content:
        if isinstance(item, StartSessionContent):
            ctx.logger.info(f"Session started by {sender}")
        elif isinstance(item, TextContent):
            text_blocks.append(item.text)

    incoming_text = "\n".join(text_blocks).strip()
    if not incoming_text:
        return

    try:
        reply_text = await asyncio.to_thread(
            _evaluate_dispatch, incoming_text, str(msg.msg_id)
        )
    except Exception as exc:
        ctx.logger.error(f"Tideway dispatch failed: {exc}")
        reply_text = (
            "Unable to evaluate corridor right now. Please specify cargo, corridor, "
            "port delay hours, and remaining thermal hold."
        )

    await ctx.send(
        sender,
        ChatMessage(
            timestamp=datetime.now(timezone.utc),
            msg_id=uuid4(),
            content=[TextContent(type="text", text=reply_text)],
        ),
    )


@chat_proto.on_message(ChatAcknowledgement)
async def handle_ack(ctx: Context, sender: str, msg: ChatAcknowledgement):
    ctx.logger.info(f"Ack from {sender} for {msg.acknowledged_msg_id}")


agent.include(chat_proto, publish_manifest=True)

if __name__ == "__main__":
    agent.run()
