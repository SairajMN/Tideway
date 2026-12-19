import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCcw,
  Thermometer,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  CARGO_PROFILES,
  CORRIDORS,
  CorridorRouteOption,
  evaluateColdChainRoute,
  formatHours,
} from './utils/coldchain';
import { HarborCameraPreset, PortCorridor3D } from './components/PortCorridor3D';
import { EditorialImage } from './components/EditorialImage';
import { RuntimeTelemetry, TechnicalDrawer } from './components/TechnicalDrawer';

const QUAY_IMG = '/src/assets/images/maritime_port_terminal_1797068422013.jpg';
const VAULT_IMG = '/src/assets/images/cold_storage_interior_1797068422231.jpg';
const DECK_IMG = '/src/assets/images/coastal_vessel_deck_1797068423935.jpg';

const SIMULATION_PRESETS = [
  { id: 'clear', label: 'Clear lane (2h)', portDelayHours: 2, thermalHoldHours: 20 },
  { id: 'divert', label: '9h backlog divert', portDelayHours: 9, thermalHoldHours: 20 },
  { id: 'emergency', label: 'Critical 440V hold', portDelayHours: 10, thermalHoldHours: 6 },
] as const;

interface GuideStep {
  number: string;
  phase: string;
  title: string;
  summary: string;
  detail: string;
  actionLabel?: string;
  actionType?: 'focus_form' | 'simulate_delay' | 'view_map' | 'view_follow' | 'open_drawer';
}

const GUIDE_STEPS: readonly GuideStep[] = [
  {
    number: '01',
    phase: 'Intro',
    title: 'What Tideway does',
    summary:
      'Tideway is a cold-chain route guard for refrigerated sea freight. It checks whether a port berth delay will exhaust a container’s cooling hold before arrival.',
    detail:
      'Built for cold-chain dispatchers, freight forwarders, port coordinators, and automated logistics agents protecting temperature-sensitive biologics, seafood, florals, and dairy.',
  },
  {
    number: '02',
    phase: 'How to use · 1',
    title: 'Pick your cargo and sea corridor',
    summary:
      'Use the first two dropdowns in the form above to choose your cargo type and shipping corridor across six European, Nordic, Asian, and Americas routes.',
    detail:
      'Each cargo profile applies its own temperature band and minimum safe thermal buffer (for example, 2 – 8 °C and a 4h buffer for mRNA Biologics).',
    actionLabel: 'Jump to shipment form',
    actionType: 'focus_form',
  },
  {
    number: '03',
    phase: 'How to use · 2',
    title: 'Enter port delay and thermal hold',
    summary:
      'Type the expected berth congestion delay (hours) and remaining container cooling hold (hours), or click Simulate 9h delay in the top bar.',
    detail:
      'Tideway immediately compares those hours against transit times for the primary vessel, backup cold vault, express reefer rail, and alternate feeder.',
    actionLabel: 'Try 9h delay simulation',
    actionType: 'simulate_delay',
  },
  {
    number: '04',
    phase: 'How to use · 3',
    title: 'Watch the mid-sea turn & port queue',
    summary:
      'Switch between Sea Map, Follow Ship, Dest Queue, Cold Hub, and 440V Quay in the 3D dock to see vessels docked and queued outside the congested destination port.',
    detail:
      'Your tracked reefer ship sails in from open sea and turns mid-voyage at the decision buoy toward the Cold Hub & Express Rail whenever berth backlog threatens cargo safety.',
    actionLabel: 'Follow ship in 3D',
    actionType: 'view_follow',
  },
  {
    number: '05',
    phase: 'How this helps',
    title: 'Spot overruns early and preserve margin',
    summary:
      'Instead of guessing during port backlogs, you see the exact thermal margin or overrun (such as 30m past hold limit) paired with the fastest safe diversion.',
    detail:
      'If every sea and rail backup exceeds the remaining cooling window, Tideway switches to 440V shore-power containment at the origin quay.',
    actionLabel: 'Open full corridor map',
    actionType: 'view_map',
  },
  {
    number: '06',
    phase: 'Dispatch & Sync',
    title: 'Execute diversion or call via ASI:One',
    summary:
      'Click Divert on the backup decision card to lock in the cold hub or rail handoff, or query Tideway remotely from Fetch.ai Agentverse and ASI:One.',
    detail:
      'Every browser evaluation and /api/asi1/chat AgentChatProtocol call shares the same deterministic thermal calculations and Nebius dispatch notes.',
    actionLabel: 'Inspect API & Agent adapter',
    actionType: 'open_drawer',
  },
];

export default function App() {
  const [cargoId, setCargoId] = useState<string>(CARGO_PROFILES[0].id);
  const [corridorId, setCorridorId] = useState<string>(CORRIDORS[0].id);
  const [portDelayInput, setPortDelayInput] = useState<string>('2');
  const [thermalHoldInput, setThermalHoldInput] = useState<string>('20');

  const [appliedQuery, setAppliedQuery] = useState({
    cargoId: CARGO_PROFILES[0].id as string,
    corridorId: CORRIDORS[0].id as string,
    portDelayHours: 2,
    thermalHoldHours: 20,
  });

  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [manualBackupPreview, setManualBackupPreview] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(false);
  const [dispatchNote, setDispatchNote] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const prefersReducedMotion = useReducedMotion();
  const [tourAutoPlay, setTourAutoPlay] = useState(true);
  const [requestedPreset, setRequestedPreset] = useState<HarborCameraPreset | null>(null);

  const [telemetry, setTelemetry] = useState<RuntimeTelemetry>({
    mode: 'deterministic_local',
    model: 'zai-org/GLM-5.4',
    latencyMs: 0,
    tokensPerSec: 0,
    totalTokens: 0,
    verifiedBaseUrl: 'https://api.tokenfactory.nebius.com/v1',
  });

  const plan = useMemo(() => evaluateColdChainRoute(appliedQuery), [appliedQuery]);

  const isBackupActive = useMemo(() => {
    if (selectedOptionId) {
      return selectedOptionId !== plan.primary?.id;
    }
    if (manualBackupPreview !== null) return manualBackupPreview;
    return plan.recommendedAction !== 'stay_primary';
  }, [selectedOptionId, manualBackupPreview, plan]);

  const activeOption: CorridorRouteOption | null = useMemo(() => {
    if (!plan.valid) return null;
    if (selectedOptionId) {
      const found = plan.options.find((o) => o.id === selectedOptionId);
      if (found) return found;
    }
    if (isBackupActive && plan.backup) return plan.backup;
    return plan.primary ?? plan.options[0] ?? null;
  }, [plan, selectedOptionId, isBackupActive]);

  const syncWithServer = async (query: typeof appliedQuery) => {
    setLoading(true);
    try {
      const res = await fetch('/api/agent/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(query),
      });
      const data = await res.json();
      if (data.success) {
        if (data.dispatchNote) setDispatchNote(data.dispatchNote);
        if (data.telemetry) setTelemetry(data.telemetry);
      }
    } catch {
      // Deterministic client evaluation stays complete offline
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    syncWithServer(appliedQuery);
  }, []);

  useEffect(() => {
    if (!tourAutoPlay || prefersReducedMotion) return;
    const timer = window.setInterval(() => {
      setActiveStepIndex((prev) => (prev + 1) % GUIDE_STEPS.length);
    }, 4800);
    return () => window.clearInterval(timer);
  }, [tourAutoPlay, prefersReducedMotion]);

  const handleGuideAction = (actionType?: GuideStep['actionType']) => {
    if (!actionType) return;
    if (actionType === 'focus_form') {
      document.getElementById('cargo-select')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      document.getElementById('cargo-select')?.focus();
    } else if (actionType === 'simulate_delay') {
      if (appliedQuery.portDelayHours < 7) handleSimulateCongestion();
      document.getElementById('decision')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (actionType === 'view_follow') {
      setRequestedPreset('follow');
      document.getElementById('top')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (actionType === 'view_map') {
      setRequestedPreset('map');
      document.getElementById('top')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (actionType === 'open_drawer') {
      setDrawerOpen(true);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedDelay = portDelayInput.trim() === '' ? NaN : Number(portDelayInput);
    const parsedHold = thermalHoldInput.trim() === '' ? NaN : Number(thermalHoldInput);

    const nextQuery = {
      cargoId,
      corridorId,
      portDelayHours: parsedDelay,
      thermalHoldHours: parsedHold,
    };

    setAppliedQuery(nextQuery);
    setSelectedOptionId(null);
    setManualBackupPreview(null);
    setDispatchNote(null);

    const check = evaluateColdChainRoute(nextQuery);
    if (check.valid) {
      syncWithServer(nextQuery);
    }
  };

  const applySimulationPreset = (portDelayHours: number, thermalHoldHours: number) => {
    setPortDelayInput(String(portDelayHours));
    setThermalHoldInput(String(thermalHoldHours));
    const nextQuery = {
      cargoId,
      corridorId,
      portDelayHours,
      thermalHoldHours,
    };
    setAppliedQuery(nextQuery);
    setSelectedOptionId(null);
    setManualBackupPreview(null);
    setDispatchNote(null);
    syncWithServer(nextQuery);
  };

  const handleSimulateCongestion = () => {
    const nextDelay = appliedQuery.portDelayHours >= 7 ? 2 : 9;
    applySimulationPreset(nextDelay, Number(thermalHoldInput) || 20);
  };

  const handleToggleBackup = () => {
    setSelectedOptionId(null);
    setManualBackupPreview(!isBackupActive);
  };

  return (
    <div className="min-h-screen bg-[#F5F4F0] text-[#14191E] flex flex-col">
      {/* Top Bar — strict 3-zone contract, 100% opaque */}
      <header className="sticky top-0 z-40 border-b border-[#DFDDD6] bg-[#F5F4F0]">
        <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-8 px-6 py-4">
          <a
            href="#top"
            className="text-lg font-bold tracking-tight text-[#14191E] whitespace-nowrap shrink-0"
          >
            Tideway
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-8 text-sm font-medium text-[#50575E]"
          >
            <a
              href="#decision"
              className="hover:text-[#14191E] transition-colors whitespace-nowrap shrink-0"
            >
              Decision
            </a>
            <a
              href="#guide"
              className="hover:text-[#14191E] transition-colors whitespace-nowrap shrink-0"
            >
              Guide
            </a>
            <a
              href="#carriers"
              className="hover:text-[#14191E] transition-colors whitespace-nowrap shrink-0"
            >
              Carriers
            </a>
            <a
              href="#terminals"
              className="hover:text-[#14191E] transition-colors whitespace-nowrap shrink-0"
            >
              Terminals
            </a>
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="hover:text-[#14191E] transition-colors whitespace-nowrap shrink-0"
            >
              Details
            </button>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={handleSimulateCongestion}
              className="rounded-lg bg-[#C84B1F] px-4 py-2 text-xs font-semibold text-[#FAF9F6] hover:bg-[#AE3F18] transition-colors whitespace-nowrap shrink-0"
            >
              {appliedQuery.portDelayHours >= 7 ? 'Clear port delay' : 'Simulate 9h delay'}
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Split: Left Cold-Chain Form + Right 3D Port & Vessel Diorama */}
        <section className="mx-auto max-w-[1280px] px-6 pt-10 pb-14 lg:pt-14 lg:pb-16">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-stretch">
            {/* Left Column */}
            <div className="lg:col-span-5 flex flex-col justify-between space-y-8">
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#60676E]">
                  <span>{plan.corridorName}</span>
                  <span aria-hidden="true">·</span>
                  <span>{plan.cargo.tempBand}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{plan.cargo.containerCode}</span>
                </div>

                <h1
                  className="text-[clamp(2rem,3.3vw,3rem)] font-semibold leading-[1.08] tracking-tight text-[#14191E]"
                  style={{ textWrap: 'balance' }}
                >
                  Keep cold cargo intact when ports back up.
                </h1>

                <p className="max-w-md text-[15px] leading-relaxed text-[#50575E]">
                  Track thermal hold against berth congestion and divert perishable containers to the nearest cold vault or express rail line before spoilage.
                </p>
              </div>

              <form
                onSubmit={handleSubmit}
                aria-label="Cold-chain shipment evaluator"
                className="space-y-4 rounded-xl border border-[#DAD8D1] bg-[#FFFFFF] p-6"
              >
                <div className="space-y-1 border-b border-[#EAE8E1] pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-[#14191E]">
                      Shipment risk evaluator
                    </h2>
                    <a
                      href="#guide"
                      className="text-xs font-medium text-[#C84B1F] hover:underline whitespace-nowrap shrink-0"
                    >
                      6-step guide
                    </a>
                  </div>
                  <p className="text-xs leading-relaxed text-[#60676E]">
                    Enter your cargo, sea route, berth delay, and remaining cooling hours to check spoilage risk and get a cold-hub or rail diversion plan.
                  </p>
                </div>

                {/* Clearly labeled simulation presets (not navigation) */}
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-medium text-[#60676E]">
                    Simulate scenario
                  </span>
                  <div
                    role="group"
                    aria-label="Simulation presets"
                    className="grid grid-cols-3 gap-1.5"
                  >
                    {SIMULATION_PRESETS.map((preset) => {
                      const active =
                        appliedQuery.portDelayHours === preset.portDelayHours &&
                        appliedQuery.thermalHoldHours === preset.thermalHoldHours;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() =>
                            applySimulationPreset(preset.portDelayHours, preset.thermalHoldHours)
                          }
                          className={`rounded-md border px-2 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap truncate ${
                            active
                              ? 'border-[#14191E] bg-[#14191E] text-[#F5F4F0]'
                              : 'border-[#D4D2CA] bg-[#FAF9F6] text-[#50575E] hover:border-[#14191E] hover:text-[#14191E]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="cargo-select"
                      className="block text-xs font-medium text-[#50575E] mb-1.5"
                    >
                      Cargo profile
                    </label>
                    <select
                      id="cargo-select"
                      value={cargoId}
                      onChange={(e) => setCargoId(e.target.value)}
                      className="w-full rounded-lg border border-[#D4D2CA] bg-[#FAF9F6] px-3 py-2.5 text-sm text-[#14191E] transition-colors focus:border-[#14191E]"
                    >
                      {CARGO_PROFILES.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name.split(' & ')[0]} · {c.tempBand}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="corridor-select"
                      className="block text-xs font-medium text-[#50575E] mb-1.5"
                    >
                      Maritime corridor
                    </label>
                    <select
                      id="corridor-select"
                      value={corridorId}
                      onChange={(e) => setCorridorId(e.target.value)}
                      className="w-full rounded-lg border border-[#D4D2CA] bg-[#FAF9F6] px-3 py-2.5 text-sm text-[#14191E] transition-colors focus:border-[#14191E]"
                    >
                      {CORRIDORS.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="port-delay-input"
                      className="block text-xs font-medium text-[#50575E] mb-1.5"
                    >
                      Port congestion delay (hrs)
                    </label>
                    <input
                      id="port-delay-input"
                      type="number"
                      step="0.5"
                      value={portDelayInput}
                      onChange={(e) => setPortDelayInput(e.target.value)}
                      className="w-full rounded-lg border border-[#D4D2CA] bg-[#FAF9F6] px-3 py-2.5 font-mono text-sm tabular-nums text-[#14191E] transition-colors focus:border-[#14191E]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="thermal-hold-input"
                      className="block text-xs font-medium text-[#50575E] mb-1.5"
                    >
                      Thermal hold remaining (hrs)
                    </label>
                    <input
                      id="thermal-hold-input"
                      type="number"
                      step="0.5"
                      value={thermalHoldInput}
                      onChange={(e) => setThermalHoldInput(e.target.value)}
                      className="w-full rounded-lg border border-[#D4D2CA] bg-[#FAF9F6] px-3 py-2.5 font-mono text-sm tabular-nums text-[#14191E] transition-colors focus:border-[#14191E]"
                    />
                  </div>
                </div>

                {!plan.valid && plan.error && (
                  <p role="alert" className="text-xs font-medium text-[#B83214]">
                    {plan.error}
                  </p>
                )}

                <div className="flex items-center justify-between gap-4 pt-1">
                  <button
                    type="submit"
                    disabled={loading}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#14191E] px-5 py-2.5 text-sm font-medium text-[#F5F4F0] hover:bg-[#27313A] transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
                  >
                    <span>{loading ? 'Evaluating...' : 'Evaluate corridor'}</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>

                  <span className="text-xs text-[#697077] tabular-nums">
                    Min safe buffer: {formatHours(plan.cargo.minSafeMarginHours)}
                  </span>
                </div>
              </form>
            </div>

            {/* Right Column: Interactive 3D Harbor, Gantry Crane & Reefer Vessel */}
            <div className="lg:col-span-7 flex flex-col">
              <PortCorridor3D
                carrierName={activeOption?.carrier ?? CORRIDORS[0].primaryVessel}
                containerCode={plan.cargo.containerCode}
                berthOrBay={activeOption?.berthOrBay ?? 'Quay B4'}
                tempBand={plan.cargo.tempBand}
                etaLabel={
                  activeOption
                    ? `ETA ${formatHours(activeOption.effectiveEtaHours)}`
                    : 'Evaluating'
                }
                isRerouted={isBackupActive}
                isEmergency={plan.recommendedAction === 'emergency_containment'}
                portDelayHours={appliedQuery.portDelayHours}
                corridorName={plan.corridorName}
                originPort={plan.originPort}
                destinationPort={plan.destinationPort}
                backupName={plan.backup?.carrier}
                fallbackPhotoUrl={QUAY_IMG}
                requestedPreset={requestedPreset}
                onPresetApplied={() => setRequestedPreset(null)}
              />
            </div>
          </div>
        </section>

        {/* Primary Route vs. Cold-Hub Backup Decision Strip */}
        <section
          id="decision"
          aria-label="Thermal route decision and backup diversion"
          className="border-y border-[#DFDDD6] bg-[#FFFFFF]"
        >
          <div className="mx-auto max-w-[1280px] px-6 py-12">
            {!plan.valid ? (
              <p className="py-4 text-sm text-[#60676E]">
                Enter valid delay and thermal hold hours above to inspect vessel safety and cold-hub backups.
              </p>
            ) : plan.recommendedAction === 'emergency_containment' ? (
              <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 items-start">
                <div className="lg:col-span-7 space-y-2">
                  <p className="text-xs font-semibold text-[#C84B1F]">
                    Thermal hold critical · Shore-power containment required
                  </p>
                  <h2 className="text-2xl font-semibold tracking-tight text-[#14191E]">
                    Hold departure and connect to 440V shore power
                  </h2>
                  <p className="text-[15px] leading-relaxed text-[#50575E]">
                    {plan.summary} {plan.containmentAdvice}
                  </p>
                </div>
                <div className="lg:col-span-5 lg:border-l lg:border-[#E2E0D9] lg:pl-8 space-y-2">
                  <p className="text-xs font-medium text-[#60676E]">Nearest cold-storage bay</p>
                  <p className="font-mono text-2xl font-semibold tabular-nums text-[#14191E]">
                    {plan.backup?.berthOrBay} · {plan.backup?.carrier}
                  </p>
                  <p className="text-sm text-[#50575E]">{plan.backupSummary}</p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
                {/* Primary Maritime Leg */}
                <div
                  className={`lg:col-span-6 space-y-4 transition-opacity ${
                    isBackupActive ? 'opacity-65' : 'opacity-100'
                  }`}
                >
                  <div className="flex items-center justify-between gap-4">
                    <span
                      className={`text-xs font-semibold ${
                        plan.recommendedAction === 'stay_primary'
                          ? 'text-[#2D4F5E]'
                          : 'text-[#C84B1F]'
                      }`}
                    >
                      {plan.recommendedAction === 'stay_primary'
                        ? 'Primary vessel · Intact'
                        : 'Primary vessel · Thermal risk'}
                    </span>
                    {plan.primary && (
                      <span className="text-xs text-[#60676E] font-mono tabular-nums">
                        {plan.primary.carrier} · {plan.primary.berthOrBay} · {plan.primary.status}
                      </span>
                    )}
                  </div>

                  {plan.primary && (
                    <>
                      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2">
                        <div className="font-mono text-4xl font-semibold tracking-tight tabular-nums text-[#14191E]">
                          {formatHours(plan.primary.effectiveEtaHours)}
                          <span className="ml-2 text-base font-normal text-[#7B8289]">ETA</span>
                        </div>
                        <span
                          className={`text-sm font-medium tabular-nums ${
                            plan.primary.viability === 'safe'
                              ? 'text-[#2D4F5E]'
                              : 'text-[#C84B1F]'
                          }`}
                        >
                          {plan.primary.thermalMarginHours >= 0
                            ? `${formatHours(plan.primary.thermalMarginHours)} thermal margin`
                            : `${formatHours(Math.abs(plan.primary.thermalMarginHours))} past hold limit`}
                        </span>
                      </div>

                      <p className="text-sm leading-relaxed text-[#50575E] max-w-xl">
                        {plan.recommendedAction === 'stay_primary' && dispatchNote
                          ? dispatchNote
                          : plan.summary}
                      </p>

                      {isBackupActive && (
                        <button
                          type="button"
                          onClick={handleToggleBackup}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#14191E] underline underline-offset-4 hover:text-[#C84B1F] transition-colors"
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Inspect primary vessel ({plan.primary.carrier})</span>
                        </button>
                      )}
                    </>
                  )}
                </div>

                {/* Backup Cold-Storage Hub / Express Rail Diversion */}
                <div className="lg:col-span-6 lg:border-l lg:border-[#E2E0D9] lg:pl-10 space-y-4">
                  <div className="flex items-center justify-between gap-4">
                    <span
                      className={`text-xs font-semibold ${
                        plan.recommendedAction === 'reroute_backup'
                          ? 'text-[#C84B1F]'
                          : 'text-[#60676E]'
                      }`}
                    >
                      {plan.recommendedAction === 'reroute_backup'
                        ? 'Recommended diversion · Active'
                        : 'Backup cold-chain diversion'}
                    </span>
                    {plan.backup && (
                      <span className="text-xs text-[#60676E] font-mono tabular-nums">
                        {plan.backup.carrier} · {plan.backup.berthOrBay}
                      </span>
                    )}
                  </div>

                  {plan.backup && (
                    <>
                      <div className="flex flex-wrap items-baseline gap-x-5 gap-y-2">
                        <div className="font-mono text-3xl font-semibold tracking-tight tabular-nums text-[#14191E]">
                          {formatHours(plan.backup.effectiveEtaHours)}
                          <span className="ml-2 text-base font-normal text-[#7B8289]">transfer</span>
                        </div>
                        <span className="text-sm font-medium text-[#2D4F5E] tabular-nums">
                          {formatHours(plan.backup.thermalMarginHours)} margin preserved
                        </span>
                      </div>

                      <p className="text-sm leading-relaxed text-[#50575E] max-w-xl">
                        {plan.recommendedAction === 'reroute_backup' && dispatchNote
                          ? dispatchNote
                          : plan.backupSummary}
                      </p>

                      <button
                        type="button"
                        onClick={handleToggleBackup}
                        className={`rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                          isBackupActive
                            ? 'bg-[#14191E] text-[#F5F4F0]'
                            : 'border border-[#CFCBC2] bg-[#FAF9F6] text-[#14191E] hover:border-[#14191E]'
                        }`}
                      >
                        {isBackupActive
                          ? `Diverted to ${plan.backup.carrier}`
                          : `Divert to ${plan.backup.carrier}`}
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Interactive Animated 6-Step Guide */}
        <section
          id="guide"
          aria-label="Interactive step-by-step guide"
          className="border-b border-[#DFDDD6] bg-[#FAF9F6]"
        >
          <div className="mx-auto max-w-[1280px] px-6 py-14">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between mb-6">
              <div className="space-y-1 max-w-2xl">
                <p className="font-mono text-xs tabular-nums text-[#60676E]">
                  Step {GUIDE_STEPS[activeStepIndex].number} of 06 · {GUIDE_STEPS[activeStepIndex].phase}
                </p>
                <h2 className="text-2xl font-semibold tracking-tight text-[#14191E]">
                  How Tideway works, step by step
                </h2>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setTourAutoPlay((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#CFCBC2] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#14191E] hover:border-[#14191E] transition-colors whitespace-nowrap shrink-0"
                >
                  {tourAutoPlay ? (
                    <>
                      <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Pause tour</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Play tour</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setTourAutoPlay(false);
                    setActiveStepIndex((prev) => (prev - 1 + GUIDE_STEPS.length) % GUIDE_STEPS.length);
                  }}
                  aria-label="Previous step"
                  className="rounded-lg border border-[#CFCBC2] bg-[#FFFFFF] p-1.5 text-[#14191E] hover:border-[#14191E] transition-colors"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setTourAutoPlay(false);
                    setActiveStepIndex((prev) => (prev + 1) % GUIDE_STEPS.length);
                  }}
                  aria-label="Next step"
                  className="rounded-lg border border-[#CFCBC2] bg-[#FFFFFF] p-1.5 text-[#14191E] hover:border-[#14191E] transition-colors"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Step Selector Tabs */}
            <div
              role="tablist"
              aria-label="Tideway walkthrough steps"
              className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6 mb-6"
            >
              {GUIDE_STEPS.map((step, idx) => {
                const active = idx === activeStepIndex;
                return (
                  <button
                    key={step.number}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setTourAutoPlay(false);
                      setActiveStepIndex(idx);
                    }}
                    className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                      active
                        ? 'border-[#14191E] bg-[#14191E] text-[#F5F4F0]'
                        : 'border-[#DAD8D1] bg-[#FFFFFF] text-[#50575E] hover:border-[#9CA2A7] hover:text-[#14191E]'
                    }`}
                  >
                    <div className="font-mono text-[11px] tabular-nums opacity-75">
                      {step.number}. {step.phase}
                    </div>
                    <div className="mt-0.5 text-xs font-semibold truncate">
                      {step.title}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Animated Active Step Stage */}
            <div className="overflow-hidden rounded-xl border border-[#DAD8D1] bg-[#FFFFFF]">
              <div className="h-1 w-full bg-[#ECEAE4]">
                <div
                  className="h-full origin-left bg-[#C84B1F] transition-transform duration-300 ease-out"
                  style={{
                    transform: `scaleX(${(activeStepIndex + 1) / GUIDE_STEPS.length})`,
                  }}
                />
              </div>

              <div className="p-6 sm:p-8 min-h-[176px] flex flex-col justify-between">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={GUIDE_STEPS[activeStepIndex].number}
                    initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: -8 }}
                    transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                    className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-center"
                  >
                    <div className="lg:col-span-8 space-y-2">
                      <h3 className="text-lg font-semibold tracking-tight text-[#14191E]">
                        {GUIDE_STEPS[activeStepIndex].number}. {GUIDE_STEPS[activeStepIndex].title}
                      </h3>
                      <p className="text-[15px] leading-relaxed text-[#2C333A]">
                        {GUIDE_STEPS[activeStepIndex].summary}
                      </p>
                      <p className="text-sm leading-relaxed text-[#60676E]">
                        {GUIDE_STEPS[activeStepIndex].detail}
                      </p>
                    </div>

                    <div className="lg:col-span-4 flex lg:justify-end">
                      {GUIDE_STEPS[activeStepIndex].actionLabel ? (
                        <button
                          type="button"
                          onClick={() => handleGuideAction(GUIDE_STEPS[activeStepIndex].actionType)}
                          className="inline-flex items-center gap-2 rounded-lg bg-[#14191E] px-4 py-2.5 text-xs font-semibold text-[#F5F4F0] hover:bg-[#C84B1F] transition-colors whitespace-nowrap shrink-0"
                        >
                          <span>{GUIDE_STEPS[activeStepIndex].actionLabel}</span>
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setTourAutoPlay(false);
                            setActiveStepIndex(1);
                          }}
                          className="inline-flex items-center gap-2 rounded-lg border border-[#CFCBC2] bg-[#FAF9F6] px-4 py-2.5 text-xs font-semibold text-[#14191E] hover:border-[#14191E] transition-colors whitespace-nowrap shrink-0"
                        >
                          <span>Start with Step 02</span>
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>
          </div>
        </section>

        {/* Corridor Carrier & Cold-Hub Options Table */}
        <section id="carriers" className="mx-auto max-w-[1280px] px-6 py-16">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight text-[#14191E]">
                Corridor carriers & cold hubs
              </h2>
              <p className="mt-1 text-sm text-[#60676E]">
                Select any vessel, express rail link, or cold vault to inspect it on the 3D quay above.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs text-[#60676E] font-mono tabular-nums">
              <Thermometer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{plan.cargo.tempBand}</span>
              <span aria-hidden="true">·</span>
              <span>Hold {formatHours(appliedQuery.thermalHoldHours)}</span>
            </div>
          </div>

          {plan.valid && plan.options.length > 0 && (
            <div className="overflow-x-auto border-t border-[#DAD8D1]">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#DAD8D1] text-xs font-medium text-[#60676E]">
                    <th className="py-3.5 pr-4 font-medium">Carrier / Cold hub</th>
                    <th className="py-3.5 px-4 font-medium">Berth / Bay</th>
                    <th className="py-3.5 px-4 font-medium">Projected ETA</th>
                    <th className="py-3.5 px-4 font-medium">Thermal margin</th>
                    <th className="py-3.5 pl-4 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E3E1DA] text-sm">
                  {plan.options.map((opt) => {
                    const isSelected = activeOption?.id === opt.id;
                    return (
                      <tr
                        key={opt.id}
                        className={`transition-colors ${
                          isSelected ? 'bg-[#FFFFFF]' : 'hover:bg-[#ECEBE6]/70'
                        }`}
                      >
                        <td className="py-4 pr-4 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedOptionId(opt.id);
                              setManualBackupPreview(opt.id !== plan.primary?.id);
                            }}
                            className="text-left font-semibold text-[#14191E] hover:text-[#C84B1F] transition-colors"
                          >
                            {opt.carrier}
                          </button>
                          <span className="ml-2.5 text-xs text-[#60676E]">
                            {opt.vesselOrMode}
                          </span>
                        </td>
                        <td className="py-4 px-4 font-mono text-xs tabular-nums text-[#4C535A]">
                          {opt.berthOrBay}
                        </td>
                        <td className="py-4 px-4 font-mono font-medium tabular-nums text-[#14191E]">
                          {formatHours(opt.effectiveEtaHours)}
                        </td>
                        <td className="py-4 px-4 font-mono tabular-nums text-[#4C535A]">
                          {opt.thermalMarginHours >= 0
                            ? `+${formatHours(opt.thermalMarginHours)}`
                            : formatHours(opt.thermalMarginHours)}
                        </td>
                        <td className="py-4 pl-4 text-right whitespace-nowrap text-xs">
                          <span
                            className={
                              opt.viability === 'breach'
                                ? 'text-[#C84B1F] font-semibold'
                                : opt.viability === 'tight'
                                  ? 'text-[#9B5C0E] font-medium'
                                  : 'text-[#2D4F5E] font-medium'
                            }
                          >
                            {opt.viability === 'breach'
                              ? 'Spoilage risk'
                              : opt.viability === 'tight'
                                ? 'Tight margin'
                                : opt.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Editorial Maritime Photography Strip */}
        <section
          id="terminals"
          aria-label="Port terminals and cold-chain facilities"
          className="border-t border-[#DFDDD6] bg-[#EEEDE8]"
        >
          <div className="mx-auto max-w-[1280px] px-6 py-16 lg:py-20">
            <div className="mb-10 max-w-xl">
              <h2 className="text-2xl font-semibold tracking-tight text-[#14191E]">
                Verified cold-chain infrastructure
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-[#50575E]">
                Every reroute pairs 440V shore-power reefer berths with GDP-certified port cold vaults so biologics and fresh catch never break temperature control.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-stretch">
              <figure className="lg:col-span-7 flex flex-col">
                <EditorialImage
                  src={QUAY_IMG}
                  alt="Minimalist Nordic container quay with white refrigerated containers lined along concrete pier in morning sea mist"
                  caption="North Sea Reefer Quay"
                  aspectClass="aspect-[16/10] lg:aspect-auto lg:flex-1 lg:min-h-[460px]"
                  className="rounded-xl border border-[#DAD8D1]"
                />
                <figcaption className="mt-4 flex flex-wrap items-baseline justify-between gap-2">
                  <span className="text-sm font-semibold text-[#14191E]">
                    {plan.originPort}, Reefer Apron
                  </span>
                  <span className="text-xs text-[#60676E]">
                    440V shore power · Automated telemetry bays · Direct gantry lift
                  </span>
                </figcaption>
              </figure>

              <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-8">
                <figure className="flex flex-col">
                  <EditorialImage
                    src={VAULT_IMG}
                    alt="Clean architectural pharmaceutical cold-storage hub interior with brushed steel racks and white thermal crates"
                    caption="Certified Cold Vault"
                    aspectClass="aspect-[16/9]"
                    className="rounded-xl border border-[#DAD8D1]"
                  />
                  <figcaption className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold text-[#14191E]">
                      GDP cold-storage vault
                    </span>
                    <span className="text-xs text-[#60676E]">
                      0 – 8 °C chambers · 15 min crane-to-bay handoff
                    </span>
                  </figcaption>
                </figure>

                <figure className="flex flex-col">
                  <EditorialImage
                    src={DECK_IMG}
                    alt="Modern coastal feeder vessel deck with white refrigerated containers crossing calm slate North Sea waters at dawn"
                    caption="Coastal Feeder Transit"
                    aspectClass="aspect-[16/9]"
                    className="rounded-xl border border-[#DAD8D1]"
                  />
                  <figcaption className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold text-[#14191E]">
                      Short-sea coastal feeder
                    </span>
                    <span className="text-xs text-[#60676E]">
                      Active deck power · Continuous thermal logging
                    </span>
                  </figcaption>
                </figure>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer with unboxed runtime readout */}
      <footer className="border-t border-[#DFDDD6] bg-[#F5F4F0]">
        <div className="mx-auto flex max-w-[1280px] flex-col gap-3 px-6 py-7 text-xs text-[#60676E] sm:flex-row sm:items-center sm:justify-between">
          <div className="font-medium text-[#14191E]">Tideway Cold-Chain Logistics</div>

          <div
            data-testid="runtime-readout"
            className="font-mono tabular-nums text-[11px] text-[#60676E]"
          >
            <span>{telemetry.model}</span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            <span>{telemetry.latencyMs > 0 ? `${telemetry.latencyMs} ms` : 'ready'}</span>
            {telemetry.tokensPerSec > 0 && (
              <>
                <span className="mx-1.5" aria-hidden="true">·</span>
                <span>{telemetry.tokensPerSec} tok/s</span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="text-left sm:text-right font-medium text-[#50575E] hover:text-[#14191E] transition-colors"
          >
            Corridor API & adapter details
          </button>
        </div>
      </footer>

      <TechnicalDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        telemetry={telemetry}
      />
    </div>
  );
}
