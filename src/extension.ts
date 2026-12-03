import * as vscode from 'vscode';
import { QuotaClient, QuotaRpcError } from './rpc/quotaClient.js';
import { StateStore } from './core/stateStore.js';
import { CautionMonitor } from './core/cautionMonitor.js';
import { StatusBarController } from './ui/statusBar.js';
import { HudWebviewProvider } from './ui/hudWebviewProvider.js';
import type { HudStatePayload, ThemePreset, WebviewToExtensionMessage } from './types/quota.js';

const THEMES: ThemePreset[] = ['cyber', 'glass', 'crt'];
const MIN_POLLING_MS = 5000;
const IDLE_BACKOFF_MS = 60000;

export function activate(context: vscode.ExtensionContext): void {
  const config = vscode.workspace.getConfiguration('antigravityCoreHud');
  const initialTheme = config.get<ThemePreset>('theme', 'cyber');
  const initialMockMode = config.get<boolean>('mockMode', false);
  const initialShowStatusBar = config.get<boolean>('showStatusBar', true);

  const readCautionConfig = () => {
    const cfg = vscode.workspace.getConfiguration('antigravityCoreHud');
    return {
      enabled: cfg.get<boolean>('cautionEnabled', true),
      cautionThresholdPct: cfg.get<number>('cautionThresholdPct', 30),
      criticalThresholdPct: cfg.get<number>('criticalThresholdPct', 15),
      includeWeekly: cfg.get<boolean>('cautionIncludeWeekly', true),
    };
  };

  const quotaClient = new QuotaClient();
  const stateStore = new StateStore(initialTheme, initialMockMode);
  const cautionMonitor = new CautionMonitor(readCautionConfig());
  const statusBar = new StatusBarController();
  statusBar.setVisible(initialShowStatusBar);
  let latestCaution = cautionMonitor.evaluate(stateStore.getState());

  const enrichState = (state: HudStatePayload): HudStatePayload => ({
    ...state,
    caution: latestCaution,
  });

  let windowFocused = vscode.window.state.focused;
  let webviewVisible = false;
  let pollTimer: NodeJS.Timeout | undefined;
  let pollInFlight = false;

  const getActivePollingMs = (): number => {
    const cfg = vscode.workspace.getConfiguration('antigravityCoreHud');
    const configured = cfg.get<number>('pollingIntervalMs', 15000);
    const activeMs = Math.max(MIN_POLLING_MS, configured);
    if (!windowFocused && !webviewVisible) {
      return Math.max(IDLE_BACKOFF_MS, activeMs);
    }
    return activeMs;
  };

  const getPreferredModelId = (): string => {
    return vscode.workspace
      .getConfiguration('antigravityCoreHud')
      .get<string>('preferredModelId', '');
  };

  const pollOnce = async (): Promise<void> => {
    if (pollInFlight || stateStore.getState().mockMode) {
      return;
    }
    pollInFlight = true;
    try {
      const snapshot = await quotaClient.fetchQuota(getPreferredModelId());
      stateStore.updateFromLiveQuota(snapshot);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const diagnostics = err instanceof QuotaRpcError ? err.diagnostics : { error: msg };
      stateStore.setSearching(msg, diagnostics);
    } finally {
      pollInFlight = false;
    }
  };

  const scheduleNextPoll = (): void => {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = undefined;
    }
    const interval = getActivePollingMs();
    pollTimer = setTimeout(async () => {
      await pollOnce();
      scheduleNextPoll();
    }, interval);
  };

  const showRawSampleDocument = async (): Promise<void> => {
    const sample = stateStore.getState().quota.rawSample ?? {
      note: 'No live RPC response captured yet.',
    };
    const doc = await vscode.workspace.openTextDocument({
      language: 'json',
      content: JSON.stringify(sample, null, 2),
    });
    await vscode.window.showTextDocument(doc, { preview: true });
  };

  const handleWebviewMessage = async (msg: WebviewToExtensionMessage): Promise<void> => {
    switch (msg.type) {
      case 'setTheme': {
        stateStore.setTheme(msg.theme);
        await vscode.workspace
          .getConfiguration('antigravityCoreHud')
          .update('theme', msg.theme, vscode.ConfigurationTarget.Global);
        break;
      }
      case 'setMockMode': {
        stateStore.setMockMode(msg.enabled);
        await vscode.workspace
          .getConfiguration('antigravityCoreHud')
          .update('mockMode', msg.enabled, vscode.ConfigurationTarget.Global);
        if (!msg.enabled) {
          void pollOnce();
        }
        break;
      }
      case 'mockSetQuota': {
        stateStore.applyMockQuota(msg.pct, msg.triggerEvent ?? 'none', msg.deltaPct);
        break;
      }
      case 'selectModel': {
        stateStore.selectModel(msg.modelId);
        break;
      }
      case 'refreshNow': {
        quotaClient.clearCache();
        if (stateStore.getState().mockMode) {
          stateStore.setMockMode(false);
        }
        await pollOnce();
        scheduleNextPoll();
        break;
      }
      case 'showRawSample': {
        await showRawSampleDocument();
        break;
      }
      default:
        break;
    }
  };

  const webviewProvider = new HudWebviewProvider(context.extensionUri, {
    getState: () => enrichState(stateStore.getState()),
    onMessage: (msg) => {
      void handleWebviewMessage(msg);
    },
    onVisibilityChanged: (visible) => {
      const wasInactive = !windowFocused && !webviewVisible;
      webviewVisible = visible;
      if (visible && wasInactive) {
        void pollOnce();
      }
      scheduleNextPoll();
    },
  });

  const unsubscribe = stateStore.subscribe((state) => {
    latestCaution = cautionMonitor.evaluate(state);
    const enriched = enrichState(state);
    statusBar.update(enriched);
    webviewProvider.postState(enriched);
  });

  statusBar.update(enrichState(stateStore.getState()));

  context.subscriptions.push(
    statusBar,
    { dispose: unsubscribe },
    {
      dispose: () => {
        if (pollTimer) {
          clearTimeout(pollTimer);
        }
      },
    },
    vscode.window.registerWebviewViewProvider(HudWebviewProvider.viewType, webviewProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.window.onDidChangeWindowState((windowState) => {
      const wasInactive = !windowFocused && !webviewVisible;
      windowFocused = windowState.focused;
      if (windowFocused && wasInactive) {
        void pollOnce();
      }
      scheduleNextPoll();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration('antigravityCoreHud')) {
        return;
      }
      const updated = vscode.workspace.getConfiguration('antigravityCoreHud');
      cautionMonitor.updateConfig(readCautionConfig());
      cautionMonitor.resetHistory();
      stateStore.setTheme(updated.get<ThemePreset>('theme', 'cyber'));
      stateStore.setMockMode(updated.get<boolean>('mockMode', false));
      statusBar.setVisible(updated.get<boolean>('showStatusBar', true));
      latestCaution = cautionMonitor.evaluate(stateStore.getState());
      const enriched = enrichState(stateStore.getState());
      statusBar.update(enriched);
      webviewProvider.postState(enriched);
      scheduleNextPoll();
    }),
    vscode.commands.registerCommand('antigravityCoreHud.focus', async () => {
      await vscode.commands.executeCommand('workbench.view.extension.antigravity-core-hud');
      webviewProvider.reveal();
    }),
    vscode.commands.registerCommand('antigravityCoreHud.refresh', async () => {
      quotaClient.clearCache();
      await pollOnce();
      scheduleNextPoll();
    }),
    vscode.commands.registerCommand('antigravityCoreHud.toggleMock', async () => {
      const next = !stateStore.getState().mockMode;
      stateStore.setMockMode(next);
      await vscode.workspace
        .getConfiguration('antigravityCoreHud')
        .update('mockMode', next, vscode.ConfigurationTarget.Global);
      if (!next) {
        void pollOnce();
      }
    }),
    vscode.commands.registerCommand('antigravityCoreHud.cycleTheme', async () => {
      const current = stateStore.getState().theme;
      const next = THEMES[(THEMES.indexOf(current) + 1) % THEMES.length];
      stateStore.setTheme(next);
      await vscode.workspace
        .getConfiguration('antigravityCoreHud')
        .update('theme', next, vscode.ConfigurationTarget.Global);
    }),
    vscode.commands.registerCommand('antigravityCoreHud.showDebugRaw', async () => {
      await showRawSampleDocument();
    }),
  );

  // Initial poll on startup
  void pollOnce().finally(() => scheduleNextPoll());
}

export function deactivate(): void {
  // All timers and disposables are cleaned up via context.subscriptions
}
