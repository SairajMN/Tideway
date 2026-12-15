export interface CargoProfile {
  id: string;
  name: string;
  tempBand: string;
  minSafeMarginHours: number;
  containerCode: string;
}

export interface CorridorRouteOption {
  id: string;
  carrier: string;
  vesselOrMode: string;
  routeLabel: string;
  kind: 'primary_vessel' | 'cold_hub' | 'express_rail' | 'alternate_feeder';
  berthOrBay: string;
  baseTransitHours: number;
  effectiveEtaHours: number;
  thermalMarginHours: number;
  shorePowerAvailable: boolean;
  status: 'Clear' | 'Congested' | 'Ready' | 'Thermal risk';
  viability: 'safe' | 'tight' | 'breach';
}

export interface CorridorQuery {
  cargoId: string;
  corridorId: string;
  portDelayHours: number;
  thermalHoldHours: number;
}

export interface ColdChainPlan {
  valid: boolean;
  error?: string;
  query: CorridorQuery;
  cargo: CargoProfile;
  corridorName: string;
  originPort: string;
  destinationPort: string;
  primary: CorridorRouteOption | null;
  backup: CorridorRouteOption | null;
  recommendedAction: 'stay_primary' | 'reroute_backup' | 'emergency_containment';
  options: CorridorRouteOption[];
  summary: string;
  backupSummary: string;
  containmentAdvice?: string;
}

export const CARGO_PROFILES: readonly CargoProfile[] = [
  {
    id: 'biologics',
    name: 'mRNA Biologics & Vaccines',
    tempBand: '2 – 8 °C',
    minSafeMarginHours: 4,
    containerCode: 'RF-402 · Pharma',
  },
  {
    id: 'seafood',
    name: 'North Sea Fresh Salmon',
    tempBand: '0 – 2 °C',
    minSafeMarginHours: 3,
    containerCode: 'RF-118 · Chilled',
  },
  {
    id: 'florals',
    name: 'Specialty Cut Florals',
    tempBand: '4 – 6 °C',
    minSafeMarginHours: 2.5,
    containerCode: 'RF-209 · Climate',
  },
  {
    id: 'dairy',
    name: 'Cultured Artisanal Dairy',
    tempBand: '2 – 4 °C',
    minSafeMarginHours: 3.5,
    containerCode: 'RF-314 · Fresh',
  },
] as const;

export interface CorridorDef {
  id: string;
  name: string;
  origin: string;
  destination: string;
  primaryVessel: string;
  primaryBerth: string;
  baseSeaHours: number;
  coldHubName: string;
  coldHubBay: string;
  coldHubTransferHours: number;
  expressRailName: string;
  expressRailBay: string;
  expressRailHours: number;
  altFeederVessel: string;
  altFeederBerth: string;
  altFeederHours: number;
}

export const CORRIDORS: readonly CorridorDef[] = [
  {
    id: 'rtm-ham',
    name: 'Rotterdam → Hamburg',
    origin: 'Rotterdam Maasvlakte',
    destination: 'Hamburg Altenwerder',
    primaryVessel: 'MV Nordkapp',
    primaryBerth: 'Quay B4',
    baseSeaHours: 11.5,
    coldHubName: 'Bremerhaven Cold Vault 3',
    coldHubBay: 'Cold Bay C2',
    coldHubTransferHours: 6.5,
    expressRailName: 'Reefer Rail Express 14',
    expressRailBay: 'Rail Spur R1',
    expressRailHours: 8.0,
    altFeederVessel: 'MV Skagerrak',
    altFeederBerth: 'Quay A2',
    altFeederHours: 13.0,
  },
  {
    id: 'anr-fxt',
    name: 'Antwerp → Felixstowe',
    origin: 'Antwerp Deurganck',
    destination: 'Felixstowe Trinity',
    primaryVessel: 'MV Scheldt Star',
    primaryBerth: 'Quay D1',
    baseSeaHours: 9.0,
    coldHubName: 'Zeebrugge Thermal Depot',
    coldHubBay: 'Cold Bay Z4',
    coldHubTransferHours: 5.0,
    expressRailName: 'Channel Reefer Shuttle',
    expressRailBay: 'Tunnel Bay T2',
    expressRailHours: 6.8,
    altFeederVessel: 'MV Dogger Bank',
    altFeederBerth: 'Quay C3',
    altFeederHours: 11.2,
  },
  {
    id: 'got-osl',
    name: 'Gothenburg → Oslo',
    origin: 'Gothenburg Skandia',
    destination: 'Oslo Sjursøya',
    primaryVessel: 'MV Kattegat',
    primaryBerth: 'Quay S2',
    baseSeaHours: 8.5,
    coldHubName: 'Moss Cold-Chain Terminal',
    coldHubBay: 'Cold Bay M1',
    coldHubTransferHours: 4.5,
    expressRailName: 'Nordic Reefer Intermodal',
    expressRailBay: 'Rail Spur N3',
    expressRailHours: 5.8,
    altFeederVessel: 'MV Oslofjord',
    altFeederBerth: 'Quay S5',
    altFeederHours: 10.5,
  },
  {
    id: 'pus-osa',
    name: 'Busan → Osaka',
    origin: 'Busan New Port',
    destination: 'Osaka Yumeshima',
    primaryVessel: 'MV Tsushima',
    primaryBerth: 'Quay P3',
    baseSeaHours: 14.0,
    coldHubName: 'Fukuoka Cold Logistics Hub',
    coldHubBay: 'Cold Bay F2',
    coldHubTransferHours: 7.5,
    expressRailName: 'Shimonoseki Ferry-Rail',
    expressRailBay: 'Pier R4',
    expressRailHours: 10.2,
    altFeederVessel: 'MV Seto Express',
    altFeederBerth: 'Quay P6',
    altFeederHours: 15.5,
  },
  {
    id: 'sin-tpp',
    name: 'Singapore → Tanjung Pelepas',
    origin: 'Singapore Tuas Mega',
    destination: 'Tanjung Pelepas',
    primaryVessel: 'MV Malacca Reefer',
    primaryBerth: 'Quay T7',
    baseSeaHours: 5.5,
    coldHubName: 'Jurong Cold Vault 2',
    coldHubBay: 'Cold Bay J1',
    coldHubTransferHours: 3.2,
    expressRailName: 'Johor Cold Link',
    expressRailBay: 'Spur L2',
    expressRailHours: 4.1,
    altFeederVessel: 'MV Strait Runner',
    altFeederBerth: 'Quay T3',
    altFeederHours: 7.4,
  },
  {
    id: 'mia-kin',
    name: 'Miami → Kingston',
    origin: 'PortMiami Reefer',
    destination: 'Kingston Freeport',
    primaryVessel: 'MV Biscayne',
    primaryBerth: 'Quay M5',
    baseSeaHours: 16.0,
    coldHubName: 'Port Everglades Cold Hub',
    coldHubBay: 'Cold Bay E3',
    coldHubTransferHours: 4.8,
    expressRailName: 'FEC Reefer Express',
    expressRailBay: 'Track F4',
    expressRailHours: 6.4,
    altFeederVessel: 'MV Antilles',
    altFeederBerth: 'Quay M8',
    altFeederHours: 18.2,
  },
] as const;

export function formatHours(hours: number): string {
  const sign = hours < 0 ? '-' : '';
  const abs = Math.abs(hours);
  const wholeH = Math.floor(abs);
  const mins = Math.round((abs - wholeH) * 60);
  if (mins === 60) return `${sign}${wholeH + 1}h`;
  if (wholeH === 0) return `${sign}${mins}m`;
  if (mins === 0) return `${sign}${wholeH}h`;
  return `${sign}${wholeH}h ${mins}m`;
}

export function evaluateColdChainRoute(query: CorridorQuery): ColdChainPlan {
  const cargo =
    CARGO_PROFILES.find((c) => c.id === query.cargoId) ?? CARGO_PROFILES[0];
  const corridor =
    CORRIDORS.find((c) => c.id === query.corridorId) ?? CORRIDORS[0];

  if (
    !Number.isFinite(query.portDelayHours) ||
    query.portDelayHours < 0 ||
    query.portDelayHours > 72
  ) {
    return {
      valid: false,
      error: 'Port delay must be a number between 0 and 72 hours.',
      query,
      cargo,
      corridorName: corridor.name,
      originPort: corridor.origin,
      destinationPort: corridor.destination,
      primary: null,
      backup: null,
      recommendedAction: 'emergency_containment',
      options: [],
      summary: '',
      backupSummary: '',
    };
  }

  if (
    !Number.isFinite(query.thermalHoldHours) ||
    query.thermalHoldHours < 2 ||
    query.thermalHoldHours > 96
  ) {
    return {
      valid: false,
      error: 'Remaining thermal hold must be between 2 and 96 hours.',
      query,
      cargo,
      corridorName: corridor.name,
      originPort: corridor.origin,
      destinationPort: corridor.destination,
      primary: null,
      backup: null,
      recommendedAction: 'emergency_containment',
      options: [],
      summary: '',
      backupSummary: '',
    };
  }

  const classify = (margin: number): CorridorRouteOption['viability'] => {
    if (margin < 0.5) return 'breach';
    if (margin < cargo.minSafeMarginHours) return 'tight';
    return 'safe';
  };

  const primaryEta = Number((corridor.baseSeaHours + query.portDelayHours).toFixed(1));
  const primaryMargin = Number((query.thermalHoldHours - primaryEta).toFixed(1));
  const primaryViability = classify(primaryMargin);

  // Backup options avoid the main congested berth (partial or zero delay impact)
  const coldHubEta = Number(
    (corridor.coldHubTransferHours + Math.min(query.portDelayHours * 0.15, 1.5)).toFixed(1)
  );
  const coldHubMargin = Number((query.thermalHoldHours - coldHubEta).toFixed(1));
  const coldHubViability = classify(coldHubMargin);

  const railEta = Number(
    (corridor.expressRailHours + Math.min(query.portDelayHours * 0.25, 2.0)).toFixed(1)
  );
  const railMargin = Number((query.thermalHoldHours - railEta).toFixed(1));
  const railViability = classify(railMargin);

  const feederEta = Number(
    (corridor.altFeederHours + query.portDelayHours * 0.5).toFixed(1)
  );
  const feederMargin = Number((query.thermalHoldHours - feederEta).toFixed(1));
  const feederViability = classify(feederMargin);

  const primaryOption: CorridorRouteOption = {
    id: `${corridor.id}-primary`,
    carrier: corridor.primaryVessel,
    vesselOrMode: 'Primary coastal vessel',
    routeLabel: corridor.name,
    kind: 'primary_vessel',
    berthOrBay: corridor.primaryBerth,
    baseTransitHours: corridor.baseSeaHours,
    effectiveEtaHours: primaryEta,
    thermalMarginHours: primaryMargin,
    shorePowerAvailable: true,
    status: (
      primaryViability === 'breach'
        ? 'Thermal risk'
        : query.portDelayHours >= 4
          ? 'Congested'
          : 'Clear'
    ) as CorridorRouteOption['status'],
    viability: primaryViability,
  };

  const coldHubOption: CorridorRouteOption = {
    id: `${corridor.id}-coldhub`,
    carrier: corridor.coldHubName,
    vesselOrMode: 'Certified cold-storage hub',
    routeLabel: `${corridor.origin.split(' ')[0]} → ${corridor.coldHubName.split(' ')[0]}`,
    kind: 'cold_hub',
    berthOrBay: corridor.coldHubBay,
    baseTransitHours: corridor.coldHubTransferHours,
    effectiveEtaHours: coldHubEta,
    thermalMarginHours: coldHubMargin,
    shorePowerAvailable: true,
    status: (
      coldHubViability === 'breach' ? 'Thermal risk' : 'Ready'
    ) as CorridorRouteOption['status'],
    viability: coldHubViability,
  };

  const railOption: CorridorRouteOption = {
    id: `${corridor.id}-rail`,
    carrier: corridor.expressRailName,
    vesselOrMode: 'Express reefer rail',
    routeLabel: corridor.name,
    kind: 'express_rail',
    berthOrBay: corridor.expressRailBay,
    baseTransitHours: corridor.expressRailHours,
    effectiveEtaHours: railEta,
    thermalMarginHours: railMargin,
    shorePowerAvailable: true,
    status: (
      railViability === 'breach' ? 'Thermal risk' : 'Ready'
    ) as CorridorRouteOption['status'],
    viability: railViability,
  };

  const feederOption: CorridorRouteOption = {
    id: `${corridor.id}-feeder`,
    carrier: corridor.altFeederVessel,
    vesselOrMode: 'Alternate coastal feeder',
    routeLabel: corridor.name,
    kind: 'alternate_feeder',
    berthOrBay: corridor.altFeederBerth,
    baseTransitHours: corridor.altFeederHours,
    effectiveEtaHours: feederEta,
    thermalMarginHours: feederMargin,
    shorePowerAvailable: true,
    status: (
      feederViability === 'breach'
        ? 'Thermal risk'
        : query.portDelayHours >= 6
          ? 'Congested'
          : 'Clear'
    ) as CorridorRouteOption['status'],
    viability: feederViability,
  };

  const options = [primaryOption, coldHubOption, railOption, feederOption];

  // Pick fastest viable backup (prefer direct rail if safe, else nearest cold-storage vault)
  const bestBackup =
    railOption.viability === 'safe'
      ? railOption
      : coldHubOption.viability !== 'breach'
        ? coldHubOption
        : railOption.viability !== 'breach'
          ? railOption
          : null;

  if (primaryOption.viability === 'breach' && !bestBackup) {
    return {
      valid: true,
      query,
      cargo,
      corridorName: corridor.name,
      originPort: corridor.origin,
      destinationPort: corridor.destination,
      primary: primaryOption,
      backup: coldHubOption,
      recommendedAction: 'emergency_containment',
      options,
      summary: `${cargo.name} (${cargo.tempBand}) cannot complete transit within its remaining ${formatHours(query.thermalHoldHours)} thermal hold.`,
      backupSummary: `Nearest shore-power cold bay is ${corridor.coldHubName} (${corridor.coldHubBay}). Plug in immediately to recharge active cooling.`,
      containmentAdvice:
        'Hold departure at origin quay and connect container to 440V shore-power reefer rack before resuming corridor transit.',
    };
  }

  if (primaryOption.viability !== 'safe' && bestBackup) {
    const primaryOutcome =
      primaryMargin > 0
        ? `leaving ${formatHours(primaryMargin)} thermal margin for ${cargo.name}`
        : primaryMargin === 0
          ? `leaving 0m thermal margin for ${cargo.name}`
          : `putting ${cargo.name} ${formatHours(Math.abs(primaryMargin))} past hold limit`;

    return {
      valid: true,
      query,
      cargo,
      corridorName: corridor.name,
      originPort: corridor.origin,
      destinationPort: corridor.destination,
      primary: primaryOption,
      backup: bestBackup,
      recommendedAction: 'reroute_backup',
      options,
      summary: `${formatHours(query.portDelayHours)} berth congestion pushes ${corridor.primaryVessel} to ${formatHours(primaryEta)} ETA, ${primaryOutcome}.`,
      backupSummary: `Divert container to ${bestBackup.carrier} (${bestBackup.berthOrBay}) — ${formatHours(bestBackup.effectiveEtaHours)} transfer preserves ${formatHours(bestBackup.thermalMarginHours)} of safe ${cargo.tempBand} hold.`,
    };
  }

  return {
    valid: true,
    query,
    cargo,
    corridorName: corridor.name,
    originPort: corridor.origin,
    destinationPort: corridor.destination,
    primary: primaryOption,
    backup: bestBackup ?? coldHubOption,
    recommendedAction: 'stay_primary',
    options,
    summary: `Keep ${cargo.containerCode} on ${corridor.primaryVessel} (${corridor.primaryBerth}). Projected ${formatHours(primaryEta)} arrival preserves ${formatHours(primaryMargin)} of ${cargo.tempBand} margin.`,
    backupSummary: `If quay congestion rises further, divert to ${(bestBackup ?? coldHubOption).carrier} (${(bestBackup ?? coldHubOption).berthOrBay}) in ${formatHours((bestBackup ?? coldHubOption).effectiveEtaHours)} with ${formatHours((bestBackup ?? coldHubOption).thermalMarginHours)} margin intact.`,
  };
}

export interface ChatProtocolTextContent {
  type: 'text';
  text: string;
}

export interface ChatProtocolMessage {
  timestamp: string;
  msg_id: string;
  content: ChatProtocolTextContent[];
}

export interface ChatProtocolAcknowledgement {
  timestamp: string;
  acknowledged_msg_id: string;
}

// ponytail: regex extraction covers standard dispatch prompts; swap to structured tool-calling if free-form dialects grow
export function parseColdChainMessage(text: string): CorridorQuery {
  const lower = text.toLowerCase();

  let cargoId = 'biologics';
  if (/(salmon|seafood|fish|chilled)/.test(lower)) cargoId = 'seafood';
  else if (/(floral|flower|tulip|rose)/.test(lower)) cargoId = 'florals';
  else if (/(dairy|milk|cheese|yogurt)/.test(lower)) cargoId = 'dairy';

  let corridorId = 'rtm-ham';
  if (/(antwerp|felixstowe|anr|fxt|channel)/.test(lower)) corridorId = 'anr-fxt';
  else if (/(gothenburg|oslo|got|osl|kattegat)/.test(lower)) corridorId = 'got-osl';
  else if (/(busan|osaka|pus|osa|tsushima)/.test(lower)) corridorId = 'pus-osa';
  else if (/(singapore|pelepas|tuas|malacca|jurong)/.test(lower)) corridorId = 'sin-tpp';
  else if (/(miami|kingston|everglades|biscayne)/.test(lower)) corridorId = 'mia-kin';

  const delayMatch =
    lower.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\s*(?:port\s*)?(?:delay|congestion|wait|backed)/) ??
    lower.match(/(?:delay|congestion|wait)[^\d]{0,12}(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)?/);
  const holdMatch =
    lower.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\s*(?:thermal\s*)?(?:hold|remaining|battery|buffer|left)/) ??
    lower.match(/(?:hold|remaining|thermal)[^\d]{0,12}(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)?/);

  const portDelayHours = delayMatch ? Number(delayMatch[1]) : 2;
  const thermalHoldHours = holdMatch ? Number(holdMatch[1]) : 20;

  return {
    cargoId,
    corridorId,
    portDelayHours,
    thermalHoldHours,
  };
}

export function buildChatProtocolEnvelope(
  incomingMsgId: string,
  replyText: string,
  replyMsgId: string,
  nowIso: string = new Date().toISOString()
): {
  acknowledgement: ChatProtocolAcknowledgement;
  message: ChatProtocolMessage;
} {
  return {
    acknowledgement: {
      timestamp: nowIso,
      acknowledged_msg_id: incomingMsgId,
    },
    message: {
      timestamp: nowIso,
      msg_id: replyMsgId,
      content: [{ type: 'text', text: replyText }],
    },
  };
}

