import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import type {
  ExtensionToWebviewMessage,
  HudStatePayload,
  WebviewToExtensionMessage,
} from '../types/quota.js';

export interface HudWebviewCallbacks {
  getState: () => HudStatePayload;
  onMessage: (message: WebviewToExtensionMessage) => void;
  onVisibilityChanged: (visible: boolean) => void;
}

export class HudWebviewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'antigravityCoreHud.mainView';

  private view: vscode.WebviewView | undefined;
  private visible = false;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly callbacks: HudWebviewCallbacks,
  ) {}

  public isVisible(): boolean {
    return this.visible;
  }

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    this.visible = webviewView.visible;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview')],
    };

    webviewView.webview.html = this.getHtmlForWebview(webviewView.webview);

    webviewView.onDidChangeVisibility(() => {
      this.visible = webviewView.visible;
      this.callbacks.onVisibilityChanged(this.visible);
      if (this.visible) {
        this.postState(this.callbacks.getState());
      }
    });

    webviewView.onDidDispose(() => {
      this.view = undefined;
      this.visible = false;
      this.callbacks.onVisibilityChanged(false);
    });

    webviewView.webview.onDidReceiveMessage((rawMessage: unknown) => {
      const msg = rawMessage as WebviewToExtensionMessage;
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
        return;
      }
      if (msg.type === 'ready') {
        this.postState(this.callbacks.getState());
        return;
      }
      this.callbacks.onMessage(msg);
    });

    this.callbacks.onVisibilityChanged(this.visible);
  }

  public postState(payload: HudStatePayload): void {
    if (!this.view) {
      return;
    }
    const message: ExtensionToWebviewMessage = { type: 'stateUpdate', payload };
    void this.view.webview.postMessage(message);
  }

  public reveal(): void {
    if (this.view) {
      this.view.show?.(true);
    }
  }

  private getHtmlForWebview(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview', 'assets', 'main.js'),
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview', 'assets', 'style.css'),
    );
    const nonce = crypto.randomBytes(16).toString('base64');

    return `<!DOCTYPE html>
<html lang="en" data-theme="cyber">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'; font-src ${webview.cspSource};" />
  <title>Antigravity Core HUD</title>
  <link rel="stylesheet" href="${styleUri}" />
</head>
<body>
  <div id="app" class="hud-root">
    <div class="crt-scanlines" aria-hidden="true"></div>
    <header class="hud-header">
      <div class="brand">
        <span class="brand-glyph" aria-hidden="true"></span>
        <span class="brand-title">CORE HUD</span>
      </div>
      <div class="header-controls">
        <span id="conn-badge" class="conn-badge status-searching" title="Connection Status">
          <span class="conn-led"></span>
          <span id="conn-label">SEARCHING</span>
        </span>
        <button id="btn-theme" class="icon-btn" title="Switch Theme (Cyber / Glass / CRT)">CYB</button>
        <button id="btn-mock" class="icon-btn" title="Toggle Mock Preview Mode">MOCK</button>
        <button id="btn-refresh" class="icon-btn" title="Refresh Quota Now">↻</button>
      </div>
    </header>

    <div id="caution-banner" class="caution-banner hidden" role="alert">
      <span class="caution-icon">⚠</span>
      <div class="caution-copy">
        <div id="caution-title" class="caution-title">CAUTION</div>
        <div id="caution-detail" class="caution-detail"></div>
      </div>
    </div>

    <section id="reactor-card" class="hud-card reactor-card tilt-surface">
      <div class="tilt-glare" aria-hidden="true"></div>
      <div class="reactor-canvas-wrap">
        <canvas id="reactor-canvas" aria-label="Energy Reactor Quota Gauge"></canvas>
        <div class="reactor-overlay">
          <div id="active-model-name" class="core-model">ANTIGRAVITY CORE</div>
          <div class="core-pct-row">
            <span id="core-pct-value" class="core-pct">82</span><span class="core-pct-unit">%</span>
          </div>
          <div id="core-state-badge" class="core-state state-optimal">OPTIMAL</div>
          <div class="core-countdown-wrap">
            <span class="countdown-caption">RESET IN</span>
            <span id="core-countdown" class="core-countdown">--:--:--</span>
          </div>
        </div>
        <div id="stasis-overlay" class="stasis-overlay hidden">
          <span class="stasis-text">RECHARGING...</span>
        </div>
        <div id="delta-float-layer" class="delta-float-layer" aria-hidden="true"></div>
      </div>
      <div class="dual-readout">
        <div class="readout-tile">
          <div class="readout-head">
            <span class="legend-dot outer-dot"></span>
            <span class="readout-label">5H SESSION</span>
          </div>
          <div id="legend-session-pct" class="readout-value">--%</div>
          <div class="readout-reset-row">
            <span id="legend-session-reset" class="readout-reset-main">⏱ --</span>
            <span id="legend-session-at" class="readout-reset-at"></span>
          </div>
          <div class="reset-progress-track">
            <div id="legend-session-progress" class="reset-progress-fill outer-fill"></div>
          </div>
        </div>
        <div class="readout-tile">
          <div class="readout-head">
            <span class="legend-dot inner-dot"></span>
            <span id="legend-inner-label" class="readout-label">WEEKLY</span>
          </div>
          <div id="legend-weekly-pct" class="readout-value">--%</div>
          <div class="readout-reset-row">
            <span id="legend-weekly-reset" class="readout-reset-main">⏱ --</span>
            <span id="legend-weekly-at" class="readout-reset-at"></span>
          </div>
          <div class="reset-progress-track">
            <div id="legend-weekly-progress" class="reset-progress-fill inner-fill"></div>
          </div>
        </div>
      </div>
    </section>

    <section class="hud-card telemetry-card tilt-surface">
      <div class="tilt-glare" aria-hidden="true"></div>
      <div class="telemetry-header">
        <div class="metric-block">
          <span class="metric-label">BURN RATE</span>
          <span id="burn-rate-value" class="metric-value">Idle / Stable</span>
        </div>
        <div class="metric-block metric-right">
          <span class="metric-label">EST. DEPLETION</span>
          <span id="depletion-value" class="metric-value">--</span>
        </div>
      </div>
      <div class="oscilloscope-wrap">
        <canvas id="oscilloscope-canvas" aria-label="Quota Burn Rate Oscilloscope"></canvas>
      </div>
    </section>

    <section class="hud-card models-card">
      <div class="section-header">
        <span class="section-title">MODEL GROUPS</span>
        <span id="model-count-badge" class="section-meta">0 MODELS</span>
      </div>
      <div id="model-list" class="model-list"></div>
    </section>

    <section id="mock-card" class="hud-card mock-card hidden">
      <button id="btn-toggle-mock-panel" class="mock-accordion-btn" aria-expanded="false">
        <span>MOCK / EFFECT PREVIEW</span>
        <span id="mock-chevron" class="chevron">▸</span>
      </button>
      <div id="mock-panel-body" class="mock-panel-body hidden">
        <div class="slider-row">
          <label for="mock-slider">QUOTA LEVEL</label>
          <span id="mock-slider-val" class="slider-val">82%</span>
        </div>
        <input id="mock-slider" type="range" min="0" max="100" step="1" value="82" />
        <div class="mock-actions">
          <button id="btn-mock-burn" class="action-btn danger-btn">-5% 消費テスト</button>
          <button id="btn-mock-recharge" class="action-btn accent-btn">100% リチャージテスト</button>
        </div>
        <div class="mock-presets">
          <button class="preset-chip" data-pct="88">OPTIMAL</button>
          <button class="preset-chip" data-pct="48">BURN</button>
          <button class="preset-chip" data-pct="18">CRITICAL</button>
          <button class="preset-chip" data-pct="0">STASIS</button>
        </div>
      </div>
    </section>

    <footer class="hud-footer">
      <span id="footer-status" class="footer-status">Local Connect-RPC</span>
      <button id="btn-debug-raw" class="footer-link">RAW JSON</button>
    </footer>
  </div>
  <script nonce="${nonce}" type="module" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
