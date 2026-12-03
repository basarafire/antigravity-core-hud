export type ThemePreset = 'cyber' | 'glass' | 'crt';

export type ConnectionStatus = 'ONLINE' | 'MOCK' | 'SEARCHING' | 'ERROR';

export type ReactorState = 'OPTIMAL' | 'ACTIVE_BURN' | 'CRITICAL' | 'STASIS';

export interface ModelQuota {
  id: string;
  label: string;
  group: string;
  remainingPct: number;
  resetAt: number | null;
  resetAtIso: string | null;
  isActive: boolean;
  weeklyRemainingPct?: number | null;
  weeklyResetAt?: number | null;
  modelsSummary?: string;
}

export interface QuotaSnapshot {
  timestamp: number;
  sessionRemainingPct: number;
  sessionResetAt: number | null;
  sessionResetAtIso: string | null;
  weeklyRemainingPct: number | null;
  weeklyResetAt: number | null;
  weeklyResetAtIso: string | null;
  activeModelId: string | null;
  activeModelLabel: string;
  activeRemainingPct: number;
  models: ModelQuota[];
  sourceEndpoint?: string;
  rawSample?: Record<string, unknown> | null;
}

export interface BurnSample {
  timestamp: number;
  remainingPct: number;
  deltaPct: number;
}

export interface BurnRateMetrics {
  burnRatePerHour: number;
  estimatedDepletionMinutes: number | null;
  isIdle: boolean;
  samples: BurnSample[];
}

export type HudEventType = 'NONE' | 'CONSUME' | 'RECHARGE';

export interface HudEvent {
  type: HudEventType;
  deltaPct: number;
  timestamp: number;
}

export interface CautionAlert {
  level: 'caution' | 'critical';
  title: string;
  detail: string;
}

export interface HudStatePayload {
  connectionStatus: ConnectionStatus;
  statusMessage?: string;
  theme: ThemePreset;
  mockMode: boolean;
  reactorState: ReactorState;
  quota: QuotaSnapshot;
  burnRate: BurnRateMetrics;
  lastEvent: HudEvent;
  caution?: CautionAlert | null;
}

export type ExtensionToWebviewMessage =
  | { type: 'stateUpdate'; payload: HudStatePayload }
  | { type: 'triggerEffect'; effect: 'consume' | 'recharge'; deltaPct: number };

export type WebviewToExtensionMessage =
  | { type: 'ready' }
  | { type: 'setTheme'; theme: ThemePreset }
  | { type: 'setMockMode'; enabled: boolean }
  | {
      type: 'mockSetQuota';
      pct: number;
      triggerEvent?: 'consume' | 'recharge' | 'none';
      deltaPct?: number;
    }
  | { type: 'selectModel'; modelId: string }
  | { type: 'refreshNow' }
  | { type: 'showRawSample' };

export function computeReactorState(remainingPct: number): ReactorState {
  if (remainingPct <= 0.05) {
    return 'STASIS';
  }
  if (remainingPct < 30) {
    return 'CRITICAL';
  }
  if (remainingPct < 70) {
    return 'ACTIVE_BURN';
  }
  return 'OPTIMAL';
}
