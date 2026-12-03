import { BurnRateTracker } from './burnRateTracker.js';
import {
  computeReactorState,
  type HudEvent,
  type HudStatePayload,
  type ModelQuota,
  type QuotaSnapshot,
  type ThemePreset,
} from '../types/quota.js';

export type StateListener = (state: HudStatePayload) => void;

function createDisconnectedSnapshot(
  message: string,
  diagnostics?: Record<string, unknown> | null,
): QuotaSnapshot {
  return {
    timestamp: Date.now(),
    sessionRemainingPct: 0,
    sessionResetAt: null,
    sessionResetAtIso: null,
    weeklyRemainingPct: null,
    weeklyResetAt: null,
    weeklyResetAtIso: null,
    activeModelId: null,
    activeModelLabel: 'SEARCHING...',
    activeRemainingPct: 0,
    models: [],
    sourceEndpoint: message,
    rawSample: diagnostics ?? {
      status: 'SEARCHING',
      message,
    },
  };
}

function createMockSnapshot(activePct: number, activeModelId?: string | null): QuotaSnapshot {
  const now = Date.now();
  const fiveHours = 4 * 3600 * 1000 + 18 * 60 * 1000;
  const fiveDays = 5 * 24 * 3600 * 1000;
  const clamped = Math.max(0, Math.min(100, Math.round(activePct * 10) / 10));

  const models: ModelQuota[] = [
    {
      id: 'gemini-2.5-pro',
      label: 'Gemini 2.5 Pro',
      group: 'Gemini',
      remainingPct: clamped,
      resetAt: now + fiveHours,
      resetAtIso: new Date(now + fiveHours).toISOString(),
      isActive: false,
    },
    {
      id: 'claude-sonnet-4',
      label: 'Claude Sonnet 4',
      group: 'Claude',
      remainingPct: Math.max(0, Math.min(100, Math.round(clamped * 0.85 * 10) / 10)),
      resetAt: now + fiveHours + 22 * 60 * 1000,
      resetAtIso: new Date(now + fiveHours + 22 * 60 * 1000).toISOString(),
      isActive: false,
    },
    {
      id: 'gpt-4o',
      label: 'GPT-4o',
      group: 'GPT',
      remainingPct: Math.max(0, Math.min(100, Math.round(Math.min(100, clamped + 11) * 10) / 10)),
      resetAt: now + fiveHours + 22 * 60 * 1000,
      resetAtIso: new Date(now + fiveHours + 22 * 60 * 1000).toISOString(),
      isActive: false,
    },
    {
      id: 'gemini-2.5-flash',
      label: 'Gemini 2.5 Flash',
      group: 'Gemini',
      remainingPct: Math.max(0, Math.min(100, Math.round(Math.min(100, clamped + 16) * 10) / 10)),
      resetAt: now + fiveHours,
      resetAtIso: new Date(now + fiveHours).toISOString(),
      isActive: false,
    },
  ];

  const chosen = models.find((m) => m.id === activeModelId) ?? models[0];
  chosen.remainingPct = clamped;
  for (const m of models) {
    m.isActive = m.id === chosen.id;
  }

  return {
    timestamp: now,
    sessionRemainingPct: clamped,
    sessionResetAt: now + fiveHours,
    sessionResetAtIso: new Date(now + fiveHours).toISOString(),
    weeklyRemainingPct: Math.max(0, Math.min(100, Math.round((clamped * 0.72 + 18) * 10) / 10)),
    weeklyResetAt: now + fiveDays,
    weeklyResetAtIso: new Date(now + fiveDays).toISOString(),
    activeModelId: chosen.id,
    activeModelLabel: chosen.label,
    activeRemainingPct: clamped,
    models,
    sourceEndpoint: 'mock://local-simulator',
    rawSample: {
      mode: 'MOCK_SIMULATION',
      activeModel: chosen.label,
      remainingPct: clamped,
    },
  };
}

export class StateStore {
  private readonly burnTracker = new BurnRateTracker();
  private readonly listeners = new Set<StateListener>();
  private state: HudStatePayload;
  private liveSnapshot: QuotaSnapshot | null = null;
  private selectedModelId: string | null = null;
  private mockPct = 82;

  constructor(initialTheme: ThemePreset = 'cyber', initialMockMode = false) {
    const initialQuota = initialMockMode
      ? createMockSnapshot(this.mockPct)
      : createDisconnectedSnapshot('Searching for local language_server...');
    const burnRate = initialMockMode
      ? this.burnTracker.record(initialQuota.activeRemainingPct, initialQuota.timestamp)
      : this.burnTracker.getMetrics(0);

    this.state = {
      connectionStatus: initialMockMode ? 'MOCK' : 'SEARCHING',
      statusMessage: initialMockMode
        ? 'Mock simulation active'
        : 'Searching for local language_server...',
      theme: initialTheme,
      mockMode: initialMockMode,
      reactorState: computeReactorState(initialQuota.activeRemainingPct),
      quota: initialQuota,
      burnRate,
      lastEvent: { type: 'NONE', deltaPct: 0, timestamp: Date.now() },
    };
  }

  public getState(): HudStatePayload {
    return this.state;
  }

  public subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public setTheme(theme: ThemePreset): void {
    if (this.state.theme === theme) {
      return;
    }
    this.state = { ...this.state, theme };
    this.emit();
  }

  public setMockMode(enabled: boolean): void {
    if (this.state.mockMode === enabled) {
      return;
    }

    if (enabled) {
      const mockQuota = createMockSnapshot(this.mockPct, this.selectedModelId);
      const burnRate = this.burnTracker.getMetrics(mockQuota.activeRemainingPct);
      this.state = {
        ...this.state,
        mockMode: true,
        connectionStatus: 'MOCK',
        statusMessage: 'Mock simulation active',
        quota: mockQuota,
        reactorState: computeReactorState(mockQuota.activeRemainingPct),
        burnRate,
        lastEvent: { type: 'NONE', deltaPct: 0, timestamp: Date.now() },
      };
    } else if (this.liveSnapshot) {
      this.state = {
        ...this.state,
        mockMode: false,
        connectionStatus: 'ONLINE',
        statusMessage: this.liveSnapshot.sourceEndpoint,
        quota: this.liveSnapshot,
        reactorState: computeReactorState(this.liveSnapshot.activeRemainingPct),
        burnRate: this.burnTracker.getMetrics(this.liveSnapshot.activeRemainingPct),
        lastEvent: { type: 'NONE', deltaPct: 0, timestamp: Date.now() },
      };
    } else {
      const emptyQuota = createDisconnectedSnapshot('Searching for local language_server...');
      this.state = {
        ...this.state,
        mockMode: false,
        connectionStatus: 'SEARCHING',
        statusMessage: 'Searching for local language_server...',
        quota: emptyQuota,
        reactorState: computeReactorState(0),
        lastEvent: { type: 'NONE', deltaPct: 0, timestamp: Date.now() },
      };
    }
    this.emit();
  }

  public setSearching(message?: string, diagnostics?: Record<string, unknown> | null): void {
    if (this.state.mockMode) {
      return;
    }
    const msg = message ?? 'Searching for local language_server...';
    const nextQuota = this.liveSnapshot
      ? {
          ...this.liveSnapshot,
          rawSample: diagnostics ?? this.liveSnapshot.rawSample,
        }
      : createDisconnectedSnapshot(msg, diagnostics);

    this.state = {
      ...this.state,
      connectionStatus: 'SEARCHING',
      statusMessage: msg,
      quota: nextQuota,
      reactorState: computeReactorState(nextQuota.activeRemainingPct),
      lastEvent: { type: 'NONE', deltaPct: 0, timestamp: Date.now() },
    };
    this.emit();
  }

  public selectModel(modelId: string): void {
    this.selectedModelId = modelId;
    const current = this.state.quota;
    const found = current.models.find((m) => m.id === modelId);
    if (!found) {
      return;
    }
    const updatedModels = current.models.map((m) => ({
      ...m,
      isActive: m.id === modelId,
    }));
    const updatedQuota: QuotaSnapshot = {
      ...current,
      activeModelId: found.id,
      activeModelLabel: found.label,
      activeRemainingPct: found.remainingPct,
      sessionRemainingPct: found.remainingPct,
      sessionResetAt: found.resetAt ?? current.sessionResetAt,
      sessionResetAtIso: found.resetAtIso ?? current.sessionResetAtIso,
      weeklyRemainingPct:
        found.weeklyRemainingPct !== undefined
          ? found.weeklyRemainingPct
          : current.weeklyRemainingPct,
      weeklyResetAt:
        found.weeklyResetAt !== undefined ? found.weeklyResetAt : current.weeklyResetAt,
      weeklyResetAtIso:
        found.weeklyResetAt !== undefined && found.weeklyResetAt !== null
          ? new Date(found.weeklyResetAt).toISOString()
          : current.weeklyResetAtIso,
      models: updatedModels,
    };

    if (this.state.mockMode) {
      this.mockPct = found.remainingPct;
    } else {
      this.liveSnapshot = updatedQuota;
    }

    this.state = {
      ...this.state,
      quota: updatedQuota,
      reactorState: computeReactorState(updatedQuota.activeRemainingPct),
      lastEvent: { type: 'NONE', deltaPct: 0, timestamp: Date.now() },
    };
    this.emit();
  }

  public updateFromLiveQuota(snapshot: QuotaSnapshot): void {
    let normalized = snapshot;
    if (this.selectedModelId) {
      const match = snapshot.models.find((m) => m.id === this.selectedModelId);
      if (match) {
        normalized = {
          ...snapshot,
          activeModelId: match.id,
          activeModelLabel: match.label,
          activeRemainingPct: match.remainingPct,
          sessionRemainingPct: match.remainingPct,
          sessionResetAt: match.resetAt ?? snapshot.sessionResetAt,
          sessionResetAtIso: match.resetAtIso ?? snapshot.sessionResetAtIso,
          weeklyRemainingPct:
            match.weeklyRemainingPct !== undefined
              ? match.weeklyRemainingPct
              : snapshot.weeklyRemainingPct,
          weeklyResetAt:
            match.weeklyResetAt !== undefined ? match.weeklyResetAt : snapshot.weeklyResetAt,
          weeklyResetAtIso:
            match.weeklyResetAt !== undefined && match.weeklyResetAt !== null
              ? new Date(match.weeklyResetAt).toISOString()
              : snapshot.weeklyResetAtIso,
          models: snapshot.models.map((m) => ({ ...m, isActive: m.id === match.id })),
        };
      }
    }

    const prevLive = this.liveSnapshot;
    this.liveSnapshot = normalized;

    if (this.state.mockMode) {
      return;
    }

    const prevPct =
      prevLive && prevLive.activeModelId === normalized.activeModelId
        ? prevLive.activeRemainingPct
        : null;
    const deltaPct =
      prevPct === null
        ? 0
        : Math.round((normalized.activeRemainingPct - prevPct) * 10) / 10;

    let lastEvent: HudEvent = { type: 'NONE', deltaPct: 0, timestamp: normalized.timestamp };
    if (deltaPct <= -0.1) {
      lastEvent = { type: 'CONSUME', deltaPct, timestamp: normalized.timestamp };
    } else if (deltaPct >= 5) {
      lastEvent = { type: 'RECHARGE', deltaPct, timestamp: normalized.timestamp };
    }

    const burnRate = this.burnTracker.record(
      normalized.activeRemainingPct,
      normalized.timestamp,
    );

    this.state = {
      ...this.state,
      connectionStatus: 'ONLINE',
      statusMessage: normalized.sourceEndpoint ?? 'Connected',
      quota: normalized,
      reactorState: computeReactorState(normalized.activeRemainingPct),
      burnRate,
      lastEvent,
    };
    this.emit();
  }

  public applyMockQuota(
    targetPct: number,
    triggerEvent: 'consume' | 'recharge' | 'none' = 'none',
    explicitDelta?: number,
  ): void {
    const prevPct = this.mockPct;
    const nextPct = Math.max(0, Math.min(100, Math.round(targetPct * 10) / 10));
    this.mockPct = nextPct;

    const now = Date.now();
    const deltaPct =
      explicitDelta !== undefined
        ? Math.round(explicitDelta * 10) / 10
        : Math.round((nextPct - prevPct) * 10) / 10;

    const mockQuota = createMockSnapshot(nextPct, this.selectedModelId);

    let lastEvent: HudEvent = { type: 'NONE', deltaPct: 0, timestamp: now };
    if (triggerEvent === 'consume' || (triggerEvent === 'none' && deltaPct <= -0.5)) {
      lastEvent = { type: 'CONSUME', deltaPct: deltaPct < 0 ? deltaPct : -5, timestamp: now };
    } else if (triggerEvent === 'recharge' || (triggerEvent === 'none' && deltaPct >= 15)) {
      lastEvent = {
        type: 'RECHARGE',
        deltaPct: deltaPct > 0 ? deltaPct : 100 - prevPct,
        timestamp: now,
      };
    }

    const burnRate =
      lastEvent.type === 'CONSUME'
        ? this.burnTracker.recordExplicitDelta(nextPct, lastEvent.deltaPct, now)
        : this.burnTracker.record(nextPct, now);

    this.state = {
      ...this.state,
      mockMode: true,
      connectionStatus: 'MOCK',
      statusMessage: 'Mock simulation active',
      quota: mockQuota,
      reactorState: computeReactorState(nextPct),
      burnRate,
      lastEvent,
    };
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }
}
