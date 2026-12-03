import * as vscode from 'vscode';
import type { CautionAlert, HudStatePayload } from '../types/quota.js';

export interface CautionConfig {
  enabled: boolean;
  cautionThresholdPct: number;
  criticalThresholdPct: number;
  includeWeekly: boolean;
}

const HYSTERESIS_PCT = 2;

export class CautionMonitor {
  private readonly firedKeys = new Set<string>();
  private config: CautionConfig;

  constructor(config: CautionConfig) {
    this.config = this.normalizeConfig(config);
  }

  public updateConfig(config: CautionConfig): void {
    this.config = this.normalizeConfig(config);
  }

  public resetHistory(): void {
    this.firedKeys.clear();
  }

  public evaluate(state: HudStatePayload): CautionAlert | null {
    if (!this.config.enabled) {
      return null;
    }
    if (state.connectionStatus !== 'ONLINE' && state.connectionStatus !== 'MOCK') {
      return null;
    }

    const targets =
      state.quota.models.length > 0
        ? state.quota.models
        : [
            {
              id: state.quota.activeModelId ?? 'active',
              label: state.quota.activeModelLabel,
              remainingPct: state.quota.sessionRemainingPct,
              weeklyRemainingPct: state.quota.weeklyRemainingPct,
              isActive: true,
            },
          ];

    let worstAlert: CautionAlert | null = null;
    const isMock = state.connectionStatus === 'MOCK';

    for (const model of targets) {
      const checks: Array<{ window: '5H' | 'WEEKLY'; pct: number }> = [
        { window: '5H', pct: model.remainingPct },
      ];
      if (
        this.config.includeWeekly &&
        model.weeklyRemainingPct !== undefined &&
        model.weeklyRemainingPct !== null
      ) {
        checks.push({ window: 'WEEKLY', pct: model.weeklyRemainingPct });
      }

      for (const check of checks) {
        const critKey = `${isMock ? 'mock:' : ''}${model.id}:${check.window}:critical`;
        const warnKey = `${isMock ? 'mock:' : ''}${model.id}:${check.window}:caution`;

        // Re-arm once quota recovers above threshold + hysteresis
        if (check.pct > this.config.criticalThresholdPct + HYSTERESIS_PCT) {
          this.firedKeys.delete(critKey);
        }
        if (check.pct > this.config.cautionThresholdPct + HYSTERESIS_PCT) {
          this.firedKeys.delete(warnKey);
        }

        const pctText = Number.isInteger(Math.round(check.pct * 10) / 10)
          ? `${Math.round(check.pct)}%`
          : `${check.pct.toFixed(1)}%`;

        if (check.pct <= this.config.criticalThresholdPct) {
          const alert: CautionAlert = {
            level: 'critical',
            title: `CRITICAL QUOTA (${check.window})`,
            detail: `${model.label} ${check.window} remaining: ${pctText} (<= ${this.config.criticalThresholdPct}%)`,
          };
          if (!worstAlert || worstAlert.level !== 'critical' || model.isActive) {
            worstAlert = alert;
          }
          if (!this.firedKeys.has(critKey)) {
            this.firedKeys.add(critKey);
            this.firedKeys.add(warnKey);
            void this.notifyIde(alert, isMock);
          }
        } else if (check.pct <= this.config.cautionThresholdPct) {
          const alert: CautionAlert = {
            level: 'caution',
            title: `CAUTION (${check.window})`,
            detail: `${model.label} ${check.window} remaining: ${pctText} (<= ${this.config.cautionThresholdPct}%)`,
          };
          if (!worstAlert || (worstAlert.level === 'caution' && model.isActive)) {
            worstAlert = alert;
          }
          if (!this.firedKeys.has(warnKey)) {
            this.firedKeys.add(warnKey);
            void this.notifyIde(alert, isMock);
          }
        }
      }
    }

    return worstAlert;
  }

  private async notifyIde(alert: CautionAlert, isMock: boolean): Promise<void> {
    const prefix = isMock ? '[MOCK] ' : '';
    const text = `${prefix}⚠ ${alert.title}: ${alert.detail}`;
    const action =
      alert.level === 'critical'
        ? await vscode.window.showErrorMessage(text, 'Open Core HUD')
        : await vscode.window.showWarningMessage(text, 'Open Core HUD');

    if (action === 'Open Core HUD') {
      await vscode.commands.executeCommand('antigravityCoreHud.focus');
    }
  }

  private normalizeConfig(cfg: CautionConfig): CautionConfig {
    const caution = Math.max(1, Math.min(99, Math.round(cfg.cautionThresholdPct)));
    const critical = Math.max(0, Math.min(caution, Math.round(cfg.criticalThresholdPct)));
    return {
      enabled: cfg.enabled,
      cautionThresholdPct: caution,
      criticalThresholdPct: critical,
      includeWeekly: cfg.includeWeekly,
    };
  }
}
