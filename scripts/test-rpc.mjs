#!/usr/bin/env node
/**
 * Local Connect-RPC connectivity & parser verification script.
 * Usage:
 *   npm run test:rpc
 *   node scripts/test-rpc.mjs --mock-check
 */
import * as esbuild from 'esbuild';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';

async function loadRpcModules() {
  const tmpOut = path.join(os.tmpdir(), `ag-hud-rpc-test-${Date.now()}.mjs`);
  await esbuild.build({
    entryPoints: ['src/rpc/quotaClient.ts'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile: tmpOut,
  });
  const mod = await import(pathToFileURL(tmpOut).href);
  fs.unlinkSync(tmpOut);
  return mod;
}

async function main() {
  const { QuotaClient, normalizeQuotaResponse } = await loadRpcModules();

  // 1. Verify parser against representative real-world Antigravity/Codeium response shapes
  const sampleGetUserStatus = {
    userStatus: {
      email: 'redacted@example.com',
      cascadeModelConfigData: {
        defaultModelUid: 'MODEL_PLACEHOLDER_M18',
        clientModelConfigs: [
          {
            label: 'Gemini 2.5 Pro',
            modelOrAlias: { model: 'MODEL_PLACEHOLDER_M18' },
            quotaInfo: {
              remainingFraction: 0.84,
              resetTime: new Date(Date.now() + 3.5 * 3600 * 1000).toISOString(),
            },
          },
          {
            label: 'Claude Sonnet 4',
            modelOrAlias: { model: 'MODEL_CLAUDE_SONNET' },
            quotaInfo: {
              remainingFraction: 0.62,
              resetTime: new Date(Date.now() + 4.1 * 3600 * 1000).toISOString(),
            },
          },
          {
            label: 'GPT-4o',
            modelOrAlias: { model: 'MODEL_GPT_4O' },
            quotaInfo: {
              remainingFraction: 0.91,
              resetTime: new Date(Date.now() + 4.1 * 3600 * 1000).toISOString(),
            },
          },
        ],
      },
      planStatus: {
        availablePromptCredits: 420,
        planInfo: { monthlyPromptCredits: 500 },
      },
    },
  };

  const parsed = normalizeQuotaResponse(sampleGetUserStatus, {
    sourceEndpoint: 'mock://GetUserStatus',
  });
  console.log('[Parser Self-Test] Normalized sample:', {
    sessionRemainingPct: parsed.sessionRemainingPct,
    weeklyRemainingPct: parsed.weeklyRemainingPct,
    activeModelLabel: parsed.activeModelLabel,
    modelCount: parsed.models.length,
    redactedEmail: parsed.rawSample?.userStatus?.email,
  });

  if (process.argv.includes('--mock-check')) {
    return;
  }

  // 2. Live local language_server discovery & Connect-RPC probe
  console.log('\n[Live Probe] Discovering local language_server process...');
  const client = new QuotaClient();
  try {
    const snapshot = await client.fetchQuota();
    console.log('[Live Probe] SUCCESS! Endpoint:', snapshot.sourceEndpoint);
    console.log(JSON.stringify(snapshot, null, 2));
  } catch (err) {
    console.error('[Live Probe] Could not query live language_server:', err.message);
    if (err.diagnostics) {
      console.error('[Live Probe] Diagnostics:', JSON.stringify(err.diagnostics, null, 2));
    }
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
