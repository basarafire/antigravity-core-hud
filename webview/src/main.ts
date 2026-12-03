import './styles/themes.css';
import { ReactorCore } from './canvas/ReactorCore.js';
import { Oscilloscope } from './canvas/Oscilloscope.js';
import {
  computeReactorState,
  type ExtensionToWebviewMessage,
  type HudStatePayload,
  type ModelQuota,
  type ThemePreset,
  type WebviewToExtensionMessage,
} from '../../src/types/quota.js';

interface VsCodeApi {
  postMessage: (message: WebviewToExtensionMessage) => void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const vscodeApi: VsCodeApi | null =
  typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;

function postToExtension(message: WebviewToExtensionMessage): void {
  vscodeApi?.postMessage(message);
}

const THEMES: ThemePreset[] = ['cyber', 'glass', 'crt'];
const THEME_SHORT_LABELS: Record<ThemePreset, string> = {
  cyber: 'CYB',
  glass: 'GLS',
  crt: 'CRT',
};

const STATE_LABELS: Record<HudStatePayload['reactorState'], string> = {
  OPTIMAL: 'OPTIMAL',
  ACTIVE_BURN: 'ACTIVE BURN',
  CRITICAL: 'CRITICAL',
  STASIS: 'STASIS',
};

function formatCountdown(resetAt: number | null, remainingPct?: number): string {
  if (!resetAt) {
    return remainingPct !== undefined && remainingPct >= 99.9 ? 'FULL' : '--:--:--';
  }
  const diffSec = Math.max(0, Math.floor((resetAt - Date.now()) / 1000));
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const FIVE_HOURS_MS = 5 * 3600 * 1000;
const SEVEN_DAYS_MS = 7 * 24 * 3600 * 1000;

interface ResetDisplayInfo {
  remainingText: string;
  atText: string;
  elapsedPct: number;
}

function formatResetInfo(
  resetAt: number | null,
  remainingPct: number | undefined,
  windowMs: number,
): ResetDisplayInfo {
  if (!resetAt) {
    const isFull = remainingPct !== undefined && remainingPct >= 99.9;
    return {
      remainingText: isFull ? 'READY / FULL' : '⏱ --',
      atText: '',
      elapsedPct: isFull ? 100 : 0,
    };
  }
  const now = Date.now();
  const diffMs = Math.max(0, resetAt - now);
  const diffSec = Math.floor(diffMs / 1000);
  const totalHours = Math.floor(diffSec / 3600);
  const d = Math.floor(totalHours / 24);
  const h = totalHours % 24;
  const m = Math.floor((diffSec % 3600) / 60);

  const remainingText =
    totalHours >= 24 ? `⏱ ${d}d ${h}h` : `⏱ ${totalHours}h ${String(m).padStart(2, '0')}m`;

  const dt = new Date(resetAt);
  const hhmm = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
  const atText =
    totalHours >= 24 ? `${dt.getMonth() + 1}/${dt.getDate()} ${hhmm}` : hhmm;

  const elapsedPct = Math.max(0, Math.min(100, (1 - diffMs / windowMs) * 100));
  return { remainingText, atText, elapsedPct };
}

function formatShortReset(resetAt: number | null, remainingPct?: number, isWeekly = false): string {
  const info = formatResetInfo(resetAt, remainingPct, isWeekly ? SEVEN_DAYS_MS : FIVE_HOURS_MS);
  return info.atText ? `${info.remainingText} (${info.atText})` : info.remainingText;
}

function formatPctDisplay(pct: number): string {
  const rounded = Math.round(pct * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

function getBarColor(pct: number, theme: ThemePreset): string {
  const st = computeReactorState(pct);
  if (theme === 'crt' && st === 'OPTIMAL') {
    return '#39ff14';
  }
  switch (st) {
    case 'OPTIMAL':
      return '#00f5d4';
    case 'ACTIVE_BURN':
      return '#ffb703';
    case 'CRITICAL':
      return '#ff2a5f';
    case 'STASIS':
      return '#64748b';
  }
}

// DOM References
const connBadge = document.getElementById('conn-badge') as HTMLElement;
const connLabel = document.getElementById('conn-label') as HTMLElement;
const cautionBanner = document.getElementById('caution-banner') as HTMLElement;
const cautionTitle = document.getElementById('caution-title') as HTMLElement;
const cautionDetail = document.getElementById('caution-detail') as HTMLElement;
const btnTheme = document.getElementById('btn-theme') as HTMLButtonElement;
const btnMock = document.getElementById('btn-mock') as HTMLButtonElement;
const btnRefresh = document.getElementById('btn-refresh') as HTMLButtonElement;

const activeModelName = document.getElementById('active-model-name') as HTMLElement;
const corePctValue = document.getElementById('core-pct-value') as HTMLElement;
const coreStateBadge = document.getElementById('core-state-badge') as HTMLElement;
const coreCountdown = document.getElementById('core-countdown') as HTMLElement;
const stasisOverlay = document.getElementById('stasis-overlay') as HTMLElement;
const deltaFloatLayer = document.getElementById('delta-float-layer') as HTMLElement;

const legendSessionPct = document.getElementById('legend-session-pct') as HTMLElement;
const legendSessionReset = document.getElementById('legend-session-reset') as HTMLElement;
const legendSessionAt = document.getElementById('legend-session-at') as HTMLElement;
const legendSessionProgress = document.getElementById('legend-session-progress') as HTMLElement;
const legendInnerLabel = document.getElementById('legend-inner-label') as HTMLElement;
const legendWeeklyPct = document.getElementById('legend-weekly-pct') as HTMLElement;
const legendWeeklyReset = document.getElementById('legend-weekly-reset') as HTMLElement;
const legendWeeklyAt = document.getElementById('legend-weekly-at') as HTMLElement;
const legendWeeklyProgress = document.getElementById('legend-weekly-progress') as HTMLElement;

const burnRateValue = document.getElementById('burn-rate-value') as HTMLElement;
const depletionValue = document.getElementById('depletion-value') as HTMLElement;
const modelCountBadge = document.getElementById('model-count-badge') as HTMLElement;
const modelListEl = document.getElementById('model-list') as HTMLElement;

const mockCard = document.getElementById('mock-card') as HTMLElement;
const btnToggleMockPanel = document.getElementById('btn-toggle-mock-panel') as HTMLButtonElement;
const mockChevron = document.getElementById('mock-chevron') as HTMLElement;
const mockPanelBody = document.getElementById('mock-panel-body') as HTMLElement;
const mockSlider = document.getElementById('mock-slider') as HTMLInputElement;
const mockSliderVal = document.getElementById('mock-slider-val') as HTMLElement;
const btnMockBurn = document.getElementById('btn-mock-burn') as HTMLButtonElement;
const btnMockRecharge = document.getElementById('btn-mock-recharge') as HTMLButtonElement;
const presetChips = Array.from(document.querySelectorAll<HTMLButtonElement>('.preset-chip'));

const footerStatus = document.getElementById('footer-status') as HTMLElement;
const btnDebugRaw = document.getElementById('btn-debug-raw') as HTMLButtonElement;

const reactorCanvas = document.getElementById('reactor-canvas') as HTMLCanvasElement;
const oscilloscopeCanvas = document.getElementById('oscilloscope-canvas') as HTMLCanvasElement;

const reactorCore = new ReactorCore(reactorCanvas);
const oscilloscope = new Oscilloscope(oscilloscopeCanvas);
reactorCore.start();
oscilloscope.start();

// Smooth numeric roll animation state
let displayedNumber = 82;
let targetNumber = 82;
let lastEventTimestamp = 0;
let currentState: HudStatePayload | null = null;

function animateNumberRoll(): void {
  const diff = targetNumber - displayedNumber;
  if (Math.abs(diff) > 0.08) {
    displayedNumber += diff * 0.16;
  } else {
    displayedNumber = targetNumber;
  }
  corePctValue.textContent = String(Math.round(displayedNumber));
  requestAnimationFrame(animateNumberRoll);
}
requestAnimationFrame(animateNumberRoll);

function spawnFloatingDelta(deltaPct: number, kind: 'consume' | 'recharge'): void {
  const badge = document.createElement('div');
  badge.className = `delta-badge ${kind}`;
  const sign = deltaPct > 0 ? '+' : '';
  badge.textContent = `${sign}${deltaPct.toFixed(1)}%`;
  deltaFloatLayer.appendChild(badge);
  setTimeout(() => badge.remove(), 1500);
}

function renderModels(models: ModelQuota[], theme: ThemePreset): void {
  modelCountBadge.textContent = `${models.length} MODEL${models.length === 1 ? '' : 'S'}`;
  modelListEl.innerHTML = '';

  if (models.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'section-meta';
    empty.textContent = 'No model quotas reported yet.';
    modelListEl.appendChild(empty);
    return;
  }

  for (const model of models) {
    const btn = document.createElement('button');
    btn.className = `model-item${model.isActive ? ' active' : ''}`;
    btn.type = 'button';
    const barColor = getBarColor(model.remainingPct, theme);

    const hasWeekly = model.weeklyRemainingPct !== undefined && model.weeklyRemainingPct !== null;
    const weeklyPct = hasWeekly ? (model.weeklyRemainingPct as number) : null;
    const weeklyColor = weeklyPct !== null ? getBarColor(weeklyPct, theme) : barColor;

    btn.innerHTML = `
      <div class="model-row-top">
        <div class="model-name-group">
          <span class="model-group-tag"></span>
          <span class="model-label"></span>
        </div>
        <span class="model-status-pill">${model.isActive ? 'ACTIVE' : 'STANDBY'}</span>
      </div>
      <div class="model-summary"></div>
      <div class="model-quota-rows">
        <div class="model-quota-row">
          <div class="model-quota-meta">
            <span class="quota-kind">5H</span>
            <span class="quota-reset">${formatShortReset(model.resetAt, model.remainingPct, false)}</span>
            <span class="model-pct session-pct"></span>
          </div>
          <div class="model-bar-track">
            <div class="model-bar-fill session-fill"></div>
          </div>
        </div>
        ${
          hasWeekly
            ? `<div class="model-quota-row">
          <div class="model-quota-meta">
            <span class="quota-kind weekly-kind">WEEKLY</span>
            <span class="quota-reset">${formatShortReset(model.weeklyResetAt ?? null, weeklyPct ?? undefined, true)}</span>
            <span class="model-pct weekly-pct"></span>
          </div>
          <div class="model-bar-track">
            <div class="model-bar-fill weekly-fill"></div>
          </div>
        </div>`
            : ''
        }
      </div>
    `;

    const groupTag = btn.querySelector('.model-group-tag') as HTMLElement;
    const labelEl = btn.querySelector('.model-label') as HTMLElement;
    const summaryEl = btn.querySelector('.model-summary') as HTMLElement;
    const sessionPctEl = btn.querySelector('.session-pct') as HTMLElement;
    const sessionFillEl = btn.querySelector('.session-fill') as HTMLElement;

    groupTag.textContent = model.group;
    labelEl.textContent = model.label;
    if (model.modelsSummary) {
      summaryEl.textContent = model.modelsSummary;
    } else {
      summaryEl.remove();
    }
    sessionPctEl.textContent = formatPctDisplay(model.remainingPct);
    sessionPctEl.style.color = barColor;
    sessionFillEl.style.width = `${Math.max(0, Math.min(100, model.remainingPct))}%`;
    sessionFillEl.style.background = barColor;

    if (hasWeekly && weeklyPct !== null) {
      const weeklyPctEl = btn.querySelector('.weekly-pct') as HTMLElement;
      const weeklyFillEl = btn.querySelector('.weekly-fill') as HTMLElement;
      weeklyPctEl.textContent = formatPctDisplay(weeklyPct);
      weeklyPctEl.style.color = weeklyColor;
      weeklyFillEl.style.width = `${Math.max(0, Math.min(100, weeklyPct))}%`;
      weeklyFillEl.style.background = weeklyColor;
    }

    btn.addEventListener('click', () => {
      postToExtension({ type: 'selectModel', modelId: model.id });
    });

    modelListEl.appendChild(btn);
  }
}

function applyState(state: HudStatePayload): void {
  currentState = state;
  document.documentElement.setAttribute('data-theme', state.theme);
  btnTheme.textContent = THEME_SHORT_LABELS[state.theme];
  btnMock.classList.toggle('active', state.mockMode);
  mockCard.classList.toggle('hidden', !state.mockMode);

  // Caution alert banner
  if (state.caution) {
    cautionBanner.className = `caution-banner level-${state.caution.level}`;
    cautionTitle.textContent = state.caution.title;
    cautionDetail.textContent = state.caution.detail;
  } else {
    cautionBanner.className = 'caution-banner hidden';
  }

  // Connection badge
  connBadge.className = `conn-badge status-${state.connectionStatus.toLowerCase()}`;
  connLabel.textContent = state.connectionStatus;
  connBadge.title = state.statusMessage ?? state.connectionStatus;

  // Center core readout
  activeModelName.textContent = state.quota.activeModelLabel;
  targetNumber = state.quota.activeRemainingPct;

  coreStateBadge.textContent = STATE_LABELS[state.reactorState];
  coreStateBadge.className = `core-state state-${state.reactorState.toLowerCase()}`;
  coreCountdown.textContent = formatCountdown(state.quota.sessionResetAt, state.quota.sessionRemainingPct);
  stasisOverlay.classList.toggle('hidden', state.reactorState !== 'STASIS');

  // Dual readout tiles (5H SESSION + WEEKLY) & inner gauge fallback
  legendSessionPct.textContent = formatPctDisplay(state.quota.sessionRemainingPct);
  legendSessionPct.style.color = getBarColor(state.quota.sessionRemainingPct, state.theme);
  const sessionResetInfo = formatResetInfo(
    state.quota.sessionResetAt,
    state.quota.sessionRemainingPct,
    FIVE_HOURS_MS,
  );
  legendSessionReset.textContent = sessionResetInfo.remainingText;
  legendSessionAt.textContent = sessionResetInfo.atText;
  legendSessionProgress.style.width = `${sessionResetInfo.elapsedPct.toFixed(1)}%`;

  const hasWeekly = state.quota.weeklyRemainingPct !== null;
  let innerPct = state.quota.weeklyRemainingPct ?? state.quota.sessionRemainingPct;
  if (!hasWeekly && state.quota.models.length > 0) {
    const sum = state.quota.models.reduce((acc, m) => acc + m.remainingPct, 0);
    innerPct = Math.round((sum / state.quota.models.length) * 10) / 10;
    legendInnerLabel.textContent = 'MODEL AVG';
    legendWeeklyReset.textContent = 'Group Average';
    legendWeeklyAt.textContent = '';
    legendWeeklyProgress.style.width = '0%';
  } else {
    legendInnerLabel.textContent = 'WEEKLY';
    const weeklyResetInfo = formatResetInfo(
      state.quota.weeklyResetAt,
      innerPct,
      SEVEN_DAYS_MS,
    );
    legendWeeklyReset.textContent = weeklyResetInfo.remainingText;
    legendWeeklyAt.textContent = weeklyResetInfo.atText;
    legendWeeklyProgress.style.width = `${weeklyResetInfo.elapsedPct.toFixed(1)}%`;
  }
  legendWeeklyPct.textContent = formatPctDisplay(innerPct);
  legendWeeklyPct.style.color = getBarColor(innerPct, state.theme);

  // Update Canvases
  reactorCore.setState({
    sessionPct: state.quota.sessionRemainingPct,
    innerPct,
    hasWeeklyData: hasWeekly,
    reactorState: state.reactorState,
    theme: state.theme,
  });

  oscilloscope.setData(state.burnRate.samples, state.reactorState, state.theme);

  // Burn rate metrics
  if (state.burnRate.isIdle) {
    burnRateValue.textContent = 'Idle / Stable';
    depletionValue.textContent = '--';
  } else {
    burnRateValue.textContent = `${state.burnRate.burnRatePerHour.toFixed(1)}%/h`;
    const mins = state.burnRate.estimatedDepletionMinutes;
    if (mins === null) {
      depletionValue.textContent = '--';
    } else if (mins >= 60) {
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      depletionValue.textContent = `~${h}h ${m}m`;
    } else {
      depletionValue.textContent = `~${mins}m`;
    }
  }

  // Trigger micro-interaction animations when a new event arrives
  if (state.lastEvent.timestamp > lastEventTimestamp) {
    lastEventTimestamp = state.lastEvent.timestamp;
    if (state.lastEvent.type === 'CONSUME') {
      reactorCore.triggerConsumeShockwave();
      oscilloscope.injectSpike(state.lastEvent.deltaPct);
      spawnFloatingDelta(state.lastEvent.deltaPct, 'consume');
    } else if (state.lastEvent.type === 'RECHARGE') {
      reactorCore.triggerFullCharge();
      spawnFloatingDelta(state.lastEvent.deltaPct, 'recharge');
    }
  }

  // Model list
  renderModels(state.quota.models, state.theme);

  // Sync mock slider
  const rounded = Math.round(state.quota.activeRemainingPct);
  mockSlider.value = String(rounded);
  mockSliderVal.textContent = `${rounded}%`;

  // Footer
  footerStatus.textContent = state.statusMessage || state.quota.sourceEndpoint || 'Local Connect-RPC';
}

// 1-second countdown ticker
setInterval(() => {
  if (!currentState) {
    return;
  }
  coreCountdown.textContent = formatCountdown(
    currentState.quota.sessionResetAt,
    currentState.quota.sessionRemainingPct,
  );
  const sInfo = formatResetInfo(
    currentState.quota.sessionResetAt,
    currentState.quota.sessionRemainingPct,
    FIVE_HOURS_MS,
  );
  legendSessionReset.textContent = sInfo.remainingText;
  legendSessionAt.textContent = sInfo.atText;
  legendSessionProgress.style.width = `${sInfo.elapsedPct.toFixed(1)}%`;

  if (currentState.quota.weeklyRemainingPct !== null) {
    const wInfo = formatResetInfo(
      currentState.quota.weeklyResetAt,
      currentState.quota.weeklyRemainingPct,
      SEVEN_DAYS_MS,
    );
    legendWeeklyReset.textContent = wInfo.remainingText;
    legendWeeklyAt.textContent = wInfo.atText;
    legendWeeklyProgress.style.width = `${wInfo.elapsedPct.toFixed(1)}%`;
  }
}, 1000);

// 3D Tilt & Parallax (±4deg max)
const tiltCards = Array.from(document.querySelectorAll<HTMLElement>('.tilt-surface'));
for (const card of tiltCards) {
  card.addEventListener('mousemove', (e: MouseEvent) => {
    const rect = card.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1; // -1..1
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1; // -1..1
    const rotY = nx * 4;
    const rotX = -ny * 4;
    card.style.transform = `perspective(700px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg)`;
    card.style.setProperty('--glare-x', `${((nx + 1) * 50).toFixed(1)}%`);
    card.style.setProperty('--glare-y', `${((ny + 1) * 50).toFixed(1)}%`);
    if (card.id === 'reactor-card') {
      reactorCore.setParallax(nx, ny);
    }
  });

  card.addEventListener('mouseleave', () => {
    card.style.transform = 'perspective(700px) rotateX(0deg) rotateY(0deg)';
    if (card.id === 'reactor-card') {
      reactorCore.setParallax(0, 0);
    }
  });
}

// UI Controls
btnTheme.addEventListener('click', () => {
  const cur = currentState?.theme ?? 'cyber';
  const next = THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length];
  postToExtension({ type: 'setTheme', theme: next });
});

btnMock.addEventListener('click', () => {
  const next = !(currentState?.mockMode ?? false);
  postToExtension({ type: 'setMockMode', enabled: next });
  if (next) {
    mockPanelBody.classList.remove('hidden');
    mockChevron.classList.add('open');
    btnToggleMockPanel.setAttribute('aria-expanded', 'true');
  }
});

btnRefresh.addEventListener('click', () => {
  postToExtension({ type: 'refreshNow' });
});

btnToggleMockPanel.addEventListener('click', () => {
  const isHidden = mockPanelBody.classList.toggle('hidden');
  mockChevron.classList.toggle('open', !isHidden);
  btnToggleMockPanel.setAttribute('aria-expanded', String(!isHidden));
});

mockSlider.addEventListener('input', () => {
  const val = Number(mockSlider.value);
  mockSliderVal.textContent = `${val}%`;
  postToExtension({ type: 'mockSetQuota', pct: val, triggerEvent: 'none' });
});

btnMockBurn.addEventListener('click', () => {
  const current = currentState?.quota.activeRemainingPct ?? Number(mockSlider.value);
  const next = Math.max(0, Math.round((current - 5) * 10) / 10);
  postToExtension({
    type: 'mockSetQuota',
    pct: next,
    triggerEvent: 'consume',
    deltaPct: -(current - next || 5),
  });
});

btnMockRecharge.addEventListener('click', () => {
  const current = currentState?.quota.activeRemainingPct ?? Number(mockSlider.value);
  const gain = Math.max(5, Math.round((100 - current) * 10) / 10);
  postToExtension({
    type: 'mockSetQuota',
    pct: 100,
    triggerEvent: 'recharge',
    deltaPct: gain,
  });
});

for (const chip of presetChips) {
  chip.addEventListener('click', () => {
    const pct = Number(chip.dataset.pct ?? 80);
    postToExtension({ type: 'mockSetQuota', pct, triggerEvent: 'none' });
  });
}

btnDebugRaw.addEventListener('click', () => {
  postToExtension({ type: 'showRawSample' });
});

// Listen for Extension Host messages
window.addEventListener('message', (event: MessageEvent<ExtensionToWebviewMessage>) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') {
    return;
  }
  if (msg.type === 'stateUpdate') {
    applyState(msg.payload);
  } else if (msg.type === 'triggerEffect') {
    if (msg.effect === 'consume') {
      reactorCore.triggerConsumeShockwave();
      oscilloscope.injectSpike(msg.deltaPct);
      spawnFloatingDelta(msg.deltaPct, 'consume');
    } else if (msg.effect === 'recharge') {
      reactorCore.triggerFullCharge();
      spawnFloatingDelta(msg.deltaPct, 'recharge');
    }
  }
});

// Handshake with Extension Host
postToExtension({ type: 'ready' });
