# Tideway — Cold-Chain Cargo Route Guard

Tideway is a maritime cold-chain route monitor and automated diversion dispatcher. It compares a refrigerated container's remaining **thermal hold** against live **port berth congestion delays** across coastal shipping corridors, recommends whether to stay on the primary vessel, divert to a certified cold-storage hub or express reefer rail line, or trigger 440V shore-power containment, and renders the active terminal/vessel handoff in an interactive 3D port diorama.

Alongside the web console, Tideway exposes a **Fetch.ai `AgentChatProtocol/0.3.0`** endpoint (`/api/asi1/chat`) and a companion Python `uagents` adapter (`tideway_agent.py`) so logistics operators and other agents can query the same dispatch engine directly from **ASI:One** and **Agentverse**.

---

## Who It's For & Use Cases

| Audience | How Tideway Helps |
| --- | --- |
| **Cold-Chain Dispatchers & Freight Forwarders** | Evaluates port backlog delays against container thermal hold buffers before cargo misses its safe temperature window. |
| **Port & Terminal Coordinators** | Identifies exact fallback berths, GDP cold-storage bays, or express reefer rail spurs and flags when 440V shore-power containment is mandatory. |
| **Pharma & Perishables Logistics Teams** | Supports pre-configured thermal profiles (`2 – 8 °C` mRNA Biologics, `0 – 2 °C` North Sea Salmon, `4 – 6 °C` Specialty Florals, `2 – 4 °C` Cultured Dairy). |
| **AI Agents & ASI:One Operators** | Accepts natural-language dispatch queries via `AgentChatProtocol/0.3.0`, returning an acknowledgement and a verified diversion decision. |

### Supported Corridors & Cargo Profiles

- **Corridors (`src/utils/coldchain.ts`):**
  - `rtm-ham` — Rotterdam Maasvlakte → Hamburg Altenwerder (`MV Nordkapp`, `Bremerhaven Cold Vault 3`, `Reefer Rail Express 14`, `MV Skagerrak`)
  - `anr-fxt` — Antwerp Deurganck → Felixstowe Trinity (`MV Scheldt Star`, `Zeebrugge Thermal Depot`, `Channel Reefer Shuttle`, `MV Dogger Bank`)
  - `got-osl` — Gothenburg Skandia → Oslo Sjursøya (`MV Kattegat`, `Moss Cold-Chain Terminal`, `Nordic Reefer Intermodal`, `MV Oslofjord`)
  - `pus-osa` — Busan New Port → Osaka Yumeshima (`MV Tsushima`, `Fukuoka Cold Logistics Hub`, `Shimonoseki Ferry-Rail`, `MV Seto Express`)
- **Example Scenarios:**
  1. **Normal Clearance:** 2h port delay + 20h thermal hold on Rotterdam → Hamburg keeps `RF-402 · Pharma` on `MV Nordkapp` (`13h 30m` ETA, `6h 30m` thermal margin).
  2. **Automated Cold-Hub / Rail Diversion:** Clicking **Simulate 9h delay** pushes `MV Nordkapp` to `20h 30m` ETA (breaching hold), automatically diverting the container to `Reefer Rail Express 14` (`Rail Spur R1`, `10h` transfer, `10h` margin preserved).
  3. **Emergency 440V Shore-Power Containment:** Severe thermal deficits (e.g., 4h remaining hold) trigger `emergency_containment`, instructing quay teams to hold departure and connect to `440V` shore power at the nearest cold bay.

---

## Architecture Diagrams

### 1. System & Agent Architecture

```mermaid
flowchart LR
  User["Operator Browser"] --> UI["React 19 + Tailwind v4 UI<br/>(src/App.tsx)"]
  UI --> Scene["Three.js 3D Port Diorama<br/>(PortCorridor3D.tsx)"]
  UI -->|POST /api/agent/run| Server["Express Server<br/>(server.ts)"]

  ASI["ASI:One / Agentverse"] -->|ChatMessage| PyAgent["Python uAgents Adapter<br/>(tideway_agent.py)"]
  ASI -->|Direct HTTP Webhook| ChatAPI["POST /api/asi1/chat"]
  PyAgent -->|Forwards ChatMessage| ChatAPI
  ChatAPI --> Server

  Server --> Engine["Deterministic Route Engine<br/>(src/utils/coldchain.ts)"]
  Server -->|Optional Dispatch Summary| Nebius["Nebius Token Factory<br/>(zai-org/GLM-5.4)"]
  ChatAPI -->|Operator 2-Line Format| ASI1API["Fetch.ai ASI:One API<br/>(asi1-mini)"]
  Server -->|Registration & Almanac Sign| Agentverse["Agentverse v2 API<br/>(src/utils/agentverse.ts)"]
```

### 2. Thermal Margin & Diversion Decision Flow

```mermaid
flowchart TD
  Input["Cargo Profile + Corridor + Port Delay (0–72h) + Thermal Hold (2–96h)"] --> Validate{"Inputs Valid?"}
  Validate -->|No| Err["Return validation error"]
  Validate -->|Yes| Calc["Compute effective ETA & thermal margin<br/>for Primary Vessel, Cold Vault, Express Rail, Feeder"]

  Calc --> CheckPrimary{"Primary thermal margin<br/>>= minSafeMarginHours?"}
  CheckPrimary -->|Yes| Stay["stay_primary<br/>Keep container on Primary Vessel"]
  CheckPrimary -->|No| CheckBackup{"Viable Rail or Cold Vault<br/>with margin >= 0.5h?"}
  CheckBackup -->|Yes| Reroute["reroute_backup<br/>Divert to Express Rail or Cold Vault"]
  CheckBackup -->|No| Emergency["emergency_containment<br/>Hold at quay & connect 440V shore power"]
```

### 3. AgentChatProtocol (`POST /api/asi1/chat`) Sequence

```mermaid
sequenceDiagram
  participant Caller as ASI:One / Agentverse / tideway_agent.py
  participant API as Express (/api/asi1/chat)
  participant Engine as coldchain.ts
  participant Nebius as Nebius (zai-org/GLM-5.4)
  participant ASI as ASI:One (asi1-mini)

  Caller->>API: POST ChatMessage or plain text prompt
  API->>Engine: parseColdChainMessage() + evaluateColdChainRoute()
  Engine-->>API: Deterministic plan & thermal margins
  opt NEBIUS_API_KEY configured
    API->>Nebius: Summarize decision + fallback hub
    Nebius-->>API: Factual dispatch sentence
  end
  opt ASI1_API_KEY configured
    API->>ASI: Format Decision + Actionable Handoff
    ASI-->>API: Concise 2-line operator reply
  end
  API-->>Caller: ChatAcknowledgement + ChatMessage (AgentChatProtocol/0.3.0)
```

---

## Tech Stack & How Each Technology Is Used

| Technology | Role in Tideway | Where Used |
| --- | --- | --- |
| **React 19 + TypeScript + Vite 8** | Interactive corridor evaluator, carrier table, technical adapter drawer, and SPA bundling | `src/App.tsx`, `src/components/*`, `vite.config.ts` |
| **Tailwind CSS v4** | Editorial Nordic harbor palette (`#F5F4F0` / `#14191E` / `#C84B1F`), responsive grid, typography | `src/index.css`, `src/App.tsx` |
| **Three.js (`three` + `OrbitControls` + `RoomEnvironment`)** | Real-time 3D quay diorama with harbor ripples, gantry crane, reefer vessel, cold vault, and camera presets (`vessel`, `harbor`, `coldhub`) | `src/components/PortCorridor3D.tsx` |
| **Express 4 + `tsx`** | Unified dev/prod HTTP server serving API routes, AgentChatProtocol webhook, and Vite middleware / `dist` bundle | `server.ts` |
| **Deterministic Cold-Chain Engine** | Validates bounds, computes ETA/margin across 4 transport options per corridor, and parses natural-language prompts | `src/utils/coldchain.ts` |
| **Nebius Token Factory (`zai-org/GLM-5.4`)** | Generates calm, factual dispatch notes from verified deterministic plan metrics (falls back cleanly offline) | `server.ts`, `tideway_agent.py` |
| **Fetch.ai ASI:One (`asi1-mini`)** | Formats Chat Protocol replies into concise 2-line Decision + Actionable Handoff summaries | `server.ts` (`/api/asi1/chat`, `/api/asi1/test`) |
| **`@noble/curves` + `@scure/base`** | Derives `secp256k1` `agent1...` bech32 identities and signs Agentverse v2 challenge proofs & Almanac heartbeats in Node.js | `src/utils/agentverse.ts` |
| **Python `uagents` & `uagents-core`** | Standalone Fetch.ai Chat Protocol agent script for Agentverse Hosted Agents or local Mailbox deployment | `tideway_agent.py` |
| **Lucide React & Motion** | Crisp UI icons and lightweight transitions | `src/App.tsx`, `src/components/TechnicalDrawer.tsx` |

---

## Getting Started

### Prerequisites

- **Node.js 20+** and `npm`
- **Python 3.10+** *(only needed if running or registering via `tideway_agent.py`)*
- Optional API keys for live LLM formatting and Agentverse registration (the core route evaluator and 3D diorama work deterministically with zero external keys).

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env` and fill in any keys you want enabled on the server:

```bash
cp .env.example .env
```

| Variable | Purpose | Default / Notes |
| --- | --- | --- |
| `NEBIUS_API_KEY` | Enables live Nebius Token Factory dispatch summaries | Optional; falls back to deterministic local notes |
| `NEBIUS_BASE_URL` | Nebius OpenAI-compatible base URL | `https://api.tokenfactory.nebius.com/v1` |
| `NEBIUS_MODEL_ID` | Nebius model ID | `zai-org/GLM-5.4` |
| `ASI1_API_KEY` | Enables live ASI:One formatting on `/api/asi1/chat` | Optional; kept server-side |
| `ASI1_BASE_URL` | ASI:One API base URL | `https://api.asi1.ai/v1` |
| `ASI1_MODEL_ID` | ASI:One model ID | `asi1-mini` |
| `AGENTVERSE_KEY` | Agentverse API key for `/api/agentverse/register` or `tideway_agent.py` | Optional |
| `AGENT_SEED_PHRASE` | Secret seed phrase for deterministic `agent1...` identity | Optional |
| `APP_URL` | Public deployment URL used for Agentverse webhook registration | Platform-injected |

### 3. Run in Development

```bash
npm run dev
```

Starts Express + Vite middleware on `http://localhost:3000`.

### 4. Type-Check, Build, and Run in Production

```bash
npm run lint
npm run build
NODE_ENV=production npm start
```

### 5. Register on Fetch.ai Agentverse / ASI:One (Optional)

You can register Tideway in either of two ways:

1. **From the Web UI:** Open **Details** (`TechnicalDrawer`), verify Nebius/ASI:One, and click **Register on Agentverse** (calls `POST /api/agentverse/register` using server Secrets `AGENTVERSE_KEY` + `AGENT_SEED_PHRASE`).
2. **Using Python (`tideway_agent.py`):**

   ```bash
   pip install uagents uagents-core requests
   export AGENTVERSE_KEY="your_agentverse_api_key"
   export AGENT_SEED_PHRASE="your-secret-seed-phrase"
   export TIDEWAY_API_URL="https://your-deployed-tideway-url"
   python3 tideway_agent.py
   ```

---

## API Reference

| Method & Path | Purpose |
| --- | --- |
| `POST /api/agent/run` | Evaluates `{ cargoId, corridorId, portDelayHours, thermalHoldHours }` and optionally enriches `dispatchNote` with Nebius `zai-org/GLM-5.4`. |
| `GET /api/asi1/chat` | Agentverse endpoint readiness probe returning protocol version (`AgentChatProtocol/0.3.0`) and active model IDs. |
| `POST /api/asi1/chat` | Accepts Fetch.ai `ChatMessage`, base64 uAgents envelopes, or plain text prompts; returns `acknowledgement`, `message`, `plan`, and model telemetry. |
| `GET /api/agent/manifest` | Returns agent metadata, supported corridors, and current Nebius/ASI:One/Agentverse status. |
| `POST /api/agentverse/register` | Derives `secp256k1` agent identity, proves ownership to Agentverse v2, registers `/api/asi1/chat`, and activates the agent in Almanac. |
| `POST /api/nebius/test` | Verifies connectivity and latency against Nebius Token Factory. |
| `POST /api/asi1/test` | Verifies connectivity and latency against Fetch.ai ASI:One. |
| `GET /api/config` | Returns non-secret runtime telemetry and configuration booleans for the drawer UI. |

---

## Project Structure

```text
├── index.html                  # App entry HTML & metadata
├── server.ts                   # Express server, Nebius/ASI:One/Agentverse routes & static/Vite serving
├── tideway_agent.py            # Fetch.ai uAgents Chat Protocol bridge & Agentverse registration script
├── .env.example                # Environment variable template
├── package.json                # Scripts & dependencies
└── src/
    ├── App.tsx                 # Main UI: shipment evaluator, decision strip, carrier table, terminal strip & overview
    ├── components/
    │   ├── PortCorridor3D.tsx  # Interactive Three.js 3D port, crane, vessel & cold-hub diorama
    │   ├── TechnicalDrawer.tsx # Runtime diagnostics, Nebius/ASI:One/Chat tests & Agentverse registration UI
    │   └── EditorialImage.tsx  # Framed terminal photography component
    └── utils/
        ├── coldchain.ts        # Cargo profiles, maritime corridors, margin math & ChatProtocol helpers
        └── agentverse.ts       # secp256k1 identity derivation, challenge-response & Almanac activation
```
