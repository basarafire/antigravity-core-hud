import * as vscode from 'vscode';
import type { HudStatePayload } from '../types/quota.js';

function formatCountdownShort(resetAt: number | null): string {
  if (!resetAt) {
    return '--:--';
  }
  const diffSec = Math.max(0, Math.floor((resetAt - Date.now()) / 1000));
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export class StatusBarController implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private visible = true;

  constructor() {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    this.item.command = 'antigravityCoreHud.focus';
    this.item.name = 'Antigravity Core HUD';
    this.item.show();
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    if (visible) {
      this.item.show();
    } else {
      this.item.hide();
    }
  }

  public update(state: HudStatePayload): void {
    if (!this.visible) {
      this.item.hide();
      return;
    }

    const { quota, reactorState, connectionStatus, burnRate } = state;
    const pct = Math.round(quota.activeRemainingPct);
    const shortModel = quota.activeModelLabel.replace(/\s+/g, ' ').slice(0, 18);

    let icon = '$(pulse)';
    let bgColor: vscode.ThemeColor | undefined;
    let fgColor: string | vscode.ThemeColor | undefined;

    if (connectionStatus === 'SEARCHING') {
      icon = '$(sync~spin)';
      this.item.text = `${icon} Core HUD: Searching`;
      this.item.backgroundColor = undefined;
      this.item.color = undefined;
    } else {
      switch (reactorState) {
        case 'OPTIMAL':
          icon = '$(sparkle)';
          fgColor = '#00f5d4';
          break;
        case 'ACTIVE_BURN':
          icon = '$(flame)';
          fgColor = '#ffb703';
          break;
        case 'CRITICAL':
          icon = '$(warning)';
          bgColor = new vscode.ThemeColor('statusBarItem.errorBackground');
          fgColor = new vscode.ThemeColor('statusBarItem.errorForeground');
          break;
        case 'STASIS':
          icon = '$(debug-pause)';
          fgColor = '#94a3b8';
          break;
      }

      const modeTag = connectionStatus === 'MOCK' ? ' [MOCK]' : '';
      this.item.text = `${icon} ${shortModel} ${pct}%${modeTag}`;
      this.item.backgroundColor = bgColor;
      this.item.color = fgColor;
    }

    const burnText = burnRate.isIdle
      ? 'Idle / Stable'
      : `${burnRate.burnRatePerHour.toFixed(1)}%/h (Est. ~${burnRate.estimatedDepletionMinutes ?? '--'}m)`;

    const md = new vscode.MarkdownString(undefined, true);
    md.appendMarkdown(`**Antigravity Core HUD** (${connectionStatus})\n\n`);
    md.appendMarkdown(`- **Active Model**: ${quota.activeModelLabel} (**${quota.activeRemainingPct.toFixed(1)}%**)\n`);
    md.appendMarkdown(`- **5h Session**: ${quota.sessionRemainingPct.toFixed(1)}% (Reset in ${formatCountdownShort(quota.sessionResetAt)})\n`);
    if (quota.weeklyRemainingPct !== null) {
      md.appendMarkdown(`- **Weekly Quota**: ${quota.weeklyRemainingPct.toFixed(1)}%\n`);
    }
    md.appendMarkdown(`- **Burn Rate**: ${burnText}\n`);
    md.appendMarkdown(`- **State**: \`${reactorState}\`\n\n`);
    md.appendMarkdown(`*Click to focus Core Reactor HUD*`);
    this.item.tooltip = md;

    this.item.show();
  }

  public dispose(): void {
    this.item.dispose();
  }
}
