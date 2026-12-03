import * as http from 'node:http';
import * as https from 'node:https';
import {
  discoverLanguageServersWithDiagnostics,
  type DiscoveredProcess,
  type DiscoveryDiagnostics,
} from './processDiscovery.js';
import type { ModelQuota, QuotaSnapshot } from '../types/quota.js';

export interface CachedRpcTarget {
  protocol: 'https' | 'http';
  port: number;
  endpoint: string;
  pid: number;
  csrfToken: string | null;
  body: Record<string, unknown>;
}

export class QuotaRpcError extends Error {
  public readonly diagnostics: Record<string, unknown>;

  constructor(message: string, diagnostics: Record<string, unknown>) {
    super(message);
    this.name = 'QuotaRpcError';
    this.diagnostics = diagnostics;
  }
}

interface EndpointSpec {
  path: string;
  body: Record<string, unknown>;
}

const RPC_ENDPOINTS: EndpointSpec[] = [
  {
    path: '/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary',
    body: {},
  },
  {
    path: '/exa.language_server_pb.LanguageServerService/GetUserStatus',
    body: {
      metadata: {
        ideName: 'antigravity',
        extensionName: 'antigravity',
        locale: 'en',
      },
    },
  },
  {
    path: '/exa.language_server_pb.LanguageServerService/GetUserStatus',
    body: {},
  },
];

const REQUEST_TIMEOUT_MS = 3500;

function postConnectRpc(
  protocol: 'https' | 'http',
  port: number,
  endpoint: string,
  csrfToken: string | null,
  body: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const headers: Record<string, string | number> = {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(payload),
      'Connect-Protocol-Version': '1',
    };
    if (csrfToken) {
      headers['x-codeium-csrf-token'] = csrfToken;
    }
    const options: https.RequestOptions = {
      hostname: '127.0.0.1',
      port,
      path: endpoint,
      method: 'POST',
      timeout: REQUEST_TIMEOUT_MS,
      headers,
      ...(protocol === 'https' ? { rejectUnauthorized: false } : {}),
    };

    const transport = protocol === 'https' ? https : http;
    const req = transport.request(options, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          reject(new Error(`HTTP ${status}: ${text.slice(0, 200)}`));
          return;
        }
        try {
          const parsed = text.trim() ? (JSON.parse(text) as Record<string, unknown>) : {};
          resolve(parsed);
        } catch (err) {
          reject(new Error(`Invalid JSON from ${endpoint}: ${(err as Error).message}`));
        }
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error(`Timeout after ${REQUEST_TIMEOUT_MS}ms`));
    });
    req.on('error', (err) => reject(err));
    req.write(payload);
    req.end();
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function parseTimestampMs(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value <= 0) {
      return null;
    }
    return value > 1e12 ? Math.round(value) : Math.round(value * 1000);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    if (/^\d+$/.test(trimmed)) {
      const num = Number.parseInt(trimmed, 10);
      return num > 1e12 ? num : num * 1000;
    }
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? null : parsed;
  }
  const obj = asRecord(value);
  if (obj && obj.seconds !== undefined) {
    const seconds = Number(obj.seconds);
    const nanos = Number(obj.nanos ?? 0);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.round(seconds * 1000 + nanos / 1e6);
    }
  }
  return null;
}

export function toPercent(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) {
    return null;
  }
  const pct = num <= 1 && num >= 0 ? num * 100 : num;
  return Math.max(0, Math.min(100, Math.round(pct * 10) / 10));
}

export function classifyModelGroup(labelOrId: string): string {
  const lower = labelOrId.toLowerCase();
  if (lower.includes('gemini') || lower.includes('gemma')) {
    return 'Gemini';
  }
  if (
    lower.includes('claude') ||
    lower.includes('sonnet') ||
    lower.includes('opus') ||
    lower.includes('haiku')
  ) {
    return 'Claude';
  }
  if (
    lower.includes('gpt') ||
    lower.includes('openai') ||
    /\bo[134](?:-|\b)/.test(lower)
  ) {
    return 'GPT';
  }
  return 'Other';
}

const SENSITIVE_KEY_PATTERN = /(token|secret|password|auth|cookie|api[-_]?key|email|session_id)/i;

export function sanitizeRawSample(value: unknown, depth = 0): unknown {
  if (depth > 8) {
    return '[truncated]';
  }
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return value.length > 320 ? `${value.slice(0, 320)}…` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeRawSample(item, depth + 1));
  }
  const rec = asRecord(value);
  if (!rec) {
    return String(value);
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = sanitizeRawSample(v, depth + 1);
    }
  }
  return out;
}

function extractModelQuotaFromConfig(
  item: unknown,
  index: number,
): ModelQuota | null {
  const rec = asRecord(item);
  if (!rec) {
    return null;
  }

  const quotaInfo =
    asRecord(rec.quotaInfo) ??
    asRecord(rec.quota) ??
    asRecord(rec.quotaStatus) ??
    rec;

  const remainingPct =
    toPercent(quotaInfo.remainingFraction) ??
    toPercent(quotaInfo.remainingPct) ??
    toPercent(quotaInfo.remainingPercent) ??
    toPercent(quotaInfo.remainingPercentage) ??
    (typeof quotaInfo.remaining === 'number' &&
    typeof quotaInfo.limit === 'number' &&
    quotaInfo.limit > 0
      ? toPercent(quotaInfo.remaining / quotaInfo.limit)
      : null) ??
    (typeof quotaInfo.usedFraction === 'number'
      ? toPercent(1 - quotaInfo.usedFraction)
      : null);

  if (remainingPct === null) {
    return null;
  }

  const modelOrAlias = asRecord(rec.modelOrAlias);
  const id = String(
    rec.id ??
      rec.modelId ??
      rec.modelUid ??
      modelOrAlias?.model ??
      modelOrAlias?.alias ??
      rec.label ??
      `model-${index}`,
  );
  const label = String(
    rec.label ??
      rec.displayName ??
      rec.name ??
      modelOrAlias?.alias ??
      modelOrAlias?.model ??
      id,
  );
  const resetAt =
    parseTimestampMs(quotaInfo.resetTime) ??
    parseTimestampMs(quotaInfo.resetAt) ??
    parseTimestampMs(quotaInfo.nextResetTime) ??
    parseTimestampMs(rec.resetTime);

  const group =
    typeof rec.group === 'string' && rec.group.trim()
      ? rec.group.trim()
      : classifyModelGroup(`${label} ${id}`);

  return {
    id,
    label,
    group,
    remainingPct,
    resetAt,
    resetAtIso: resetAt ? new Date(resetAt).toISOString() : null,
    isActive: Boolean(rec.isActive || rec.isDefault || rec.isSelected),
  };
}

function parseBucket(item: unknown): {
  kind: 'session' | 'weekly' | 'unknown';
  remainingPct: number;
  resetAt: number | null;
} | null {
  const rec = asRecord(item);
  if (!rec) {
    return null;
  }

  const windowRaw =
    typeof rec.window === 'string'
      ? rec.window.trim().toLowerCase()
      : rec.window !== undefined
        ? JSON.stringify(rec.window).toLowerCase()
        : '';

  // Classify strictly from structured fields (window, bucketId, displayName),
  // never from free-text description (e.g. "in 4 days, 15 hours" contains "5 h").
  const structured = `${windowRaw} ${String(rec.bucketId ?? '')} ${String(rec.displayName ?? '')}`.toLowerCase();

  let kind: 'session' | 'weekly' | 'unknown' = 'unknown';
  if (
    windowRaw === 'weekly' ||
    /\b(?:weekly|week|7d|168h|604800s|long[_\s-]?term)\b/i.test(structured)
  ) {
    kind = 'weekly';
  } else if (
    windowRaw === '5h' ||
    /\b(?:5\s*[-]?\s*h(?:our|r)?s?|five[_\s-]?hour|18000s|short[_\s-]?term|session)\b/i.test(
      structured,
    )
  ) {
    kind = 'session';
  }

  // In Protobuf3 JSON, remainingFraction === 0 may be omitted when exhausted
  const parsedPct =
    toPercent(rec.remainingFraction) ??
    toPercent(rec.remainingPct) ??
    toPercent(rec.remainingPercent) ??
    (rec.remainingFraction === undefined && (rec.resetTime !== undefined || rec.bucketId !== undefined)
      ? 0
      : null);

  if (parsedPct === null) {
    return null;
  }

  const resetAt =
    parseTimestampMs(rec.resetTime) ??
    parseTimestampMs(rec.resetAt) ??
    parseTimestampMs(rec.nextResetTime);

  return { kind, remainingPct: parsedPct, resetAt };
}

function parseQuotaSummaryGroups(
  raw: Record<string, unknown>,
  now: number,
  preferredModelId: string,
  sourceEndpoint?: string,
): QuotaSnapshot | null {
  const resp = asRecord(raw.response) ?? raw;
  const rawGroups = asArray(resp.groups);
  if (rawGroups.length === 0) {
    return null;
  }

  const models: ModelQuota[] = [];
  for (let i = 0; i < rawGroups.length; i++) {
    const grp = asRecord(rawGroups[i]);
    if (!grp) {
      continue;
    }
    const displayName = String(grp.displayName ?? grp.name ?? `Group ${i + 1}`);
    const description = typeof grp.description === 'string' ? grp.description.trim() : '';
    const modelsSummary = description
      .replace(/^models\s+within\s+this\s+group\s*:\s*/i, '')
      .trim();

    const buckets = asArray(grp.buckets)
      .map((b) => parseBucket(b))
      .filter((b): b is NonNullable<typeof b> => b !== null);

    let sessionBucket = buckets.find((b) => b.kind === 'session');
    let weeklyBucket = buckets.find((b) => b.kind === 'weekly');

    if (!sessionBucket && !weeklyBucket && buckets.length > 0) {
      const sorted = [...buckets].sort(
        (a, b) => (a.resetAt ?? Number.MAX_SAFE_INTEGER) - (b.resetAt ?? Number.MAX_SAFE_INTEGER),
      );
      sessionBucket = sorted[0];
      weeklyBucket = sorted[1];
    } else if (!sessionBucket && weeklyBucket) {
      sessionBucket = buckets.find((b) => b !== weeklyBucket) ?? weeklyBucket;
    } else if (sessionBucket && !weeklyBucket) {
      weeklyBucket = buckets.find((b) => b !== sessionBucket);
    }

    const remainingPct = sessionBucket?.remainingPct ?? weeklyBucket?.remainingPct ?? 0;
    const resetAt = sessionBucket ? sessionBucket.resetAt : (weeklyBucket?.resetAt ?? null);
    const id = displayName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `group-${i}`;

    const lowerName = displayName.toLowerCase();
    const groupTag =
      lowerName.includes('gemini')
        ? 'Gemini'
        : lowerName.includes('claude') && lowerName.includes('gpt')
          ? 'Claude / GPT'
          : classifyModelGroup(`${displayName} ${modelsSummary}`);

    models.push({
      id,
      label: displayName,
      group: groupTag,
      remainingPct,
      resetAt,
      resetAtIso: resetAt ? new Date(resetAt).toISOString() : null,
      isActive: false,
      weeklyRemainingPct: weeklyBucket ? weeklyBucket.remainingPct : null,
      weeklyResetAt: weeklyBucket ? weeklyBucket.resetAt : null,
      modelsSummary: modelsSummary || undefined,
    });
  }

  if (models.length === 0) {
    return null;
  }

  let activeModel: ModelQuota | undefined;
  if (preferredModelId) {
    activeModel = models.find(
      (m) =>
        m.id.toLowerCase() === preferredModelId ||
        m.label.toLowerCase().includes(preferredModelId) ||
        (m.modelsSummary?.toLowerCase().includes(preferredModelId) ?? false),
    );
  }
  if (!activeModel) {
    activeModel = models[0];
  }

  for (const m of models) {
    m.isActive = m.id === activeModel.id;
  }

  return {
    timestamp: now,
    sessionRemainingPct: activeModel.remainingPct,
    sessionResetAt: activeModel.resetAt,
    sessionResetAtIso: activeModel.resetAtIso,
    weeklyRemainingPct: activeModel.weeklyRemainingPct ?? null,
    weeklyResetAt: activeModel.weeklyResetAt ?? null,
    weeklyResetAtIso: activeModel.weeklyResetAt
      ? new Date(activeModel.weeklyResetAt).toISOString()
      : null,
    activeModelId: activeModel.id,
    activeModelLabel: activeModel.label,
    activeRemainingPct: activeModel.remainingPct,
    models,
    sourceEndpoint,
    rawSample: sanitizeRawSample(raw) as Record<string, unknown>,
  };
}

export function normalizeQuotaResponse(
  raw: Record<string, unknown>,
  options?: {
    preferredModelId?: string;
    sourceEndpoint?: string;
    now?: number;
  },
): QuotaSnapshot {
  const now = options?.now ?? Date.now();
  const preferredModelId = (options?.preferredModelId ?? '').trim().toLowerCase();

  // Primary schema for Antigravity 2.34+ RetrieveUserQuotaSummary (response.groups[].buckets[])
  const groupedSnapshot = parseQuotaSummaryGroups(
    raw,
    now,
    preferredModelId,
    options?.sourceEndpoint,
  );
  if (groupedSnapshot) {
    return groupedSnapshot;
  }

  const userStatus = asRecord(raw.userStatus) ?? raw;
  const cascadeData =
    asRecord(userStatus.cascadeModelConfigData) ??
    asRecord(raw.cascadeModelConfigData) ??
    asRecord(raw.quotaSummary) ??
    asRecord(raw.userQuotaSummary);

  const rawModelList: unknown[] = [
    ...asArray(cascadeData?.clientModelConfigs),
    ...asArray(cascadeData?.modelQuotas),
    ...asArray(cascadeData?.models),
    ...asArray(userStatus.clientModelConfigs),
    ...asArray(raw.clientModelConfigs),
    ...asArray(raw.modelQuotas),
    ...asArray(raw.models),
  ];

  const seenIds = new Set<string>();
  const models: ModelQuota[] = [];
  for (let i = 0; i < rawModelList.length; i++) {
    const parsed = extractModelQuotaFromConfig(rawModelList[i], i);
    if (parsed && !seenIds.has(parsed.id)) {
      seenIds.add(parsed.id);
      models.push(parsed);
    }
  }

  const planStatus =
    asRecord(userStatus.planStatus) ?? asRecord(raw.planStatus);
  const planInfo = asRecord(planStatus?.planInfo);

  let creditsPct: number | null = null;
  if (planStatus && planInfo) {
    const availPrompt = Number(planStatus.availablePromptCredits);
    const maxPrompt = Number(planInfo.monthlyPromptCredits);
    if (Number.isFinite(availPrompt) && Number.isFinite(maxPrompt) && maxPrompt > 0) {
      creditsPct = toPercent(availPrompt / maxPrompt);
    }
  }

  const sessionBlock =
    asRecord(raw.sessionQuota) ??
    asRecord(raw.fiveHourQuota) ??
    asRecord(raw.shortTermQuota) ??
    asRecord(userStatus.sessionQuota) ??
    asRecord(cascadeData?.sessionQuota);

  const weeklyBlock =
    asRecord(raw.weeklyQuota) ??
    asRecord(raw.weeklyLimit) ??
    asRecord(userStatus.weeklyQuota) ??
    asRecord(planStatus?.weeklyQuota) ??
    asRecord(cascadeData?.weeklyQuota);

  const weeklyRemainingPct =
    toPercent(weeklyBlock?.remainingFraction) ??
    toPercent(weeklyBlock?.remainingPct) ??
    toPercent(raw.weeklyRemainingFraction) ??
    toPercent(raw.weeklyRemainingPct) ??
    toPercent(userStatus.weeklyRemainingFraction) ??
    creditsPct;

  const weeklyResetAt =
    parseTimestampMs(weeklyBlock?.resetTime) ??
    parseTimestampMs(weeklyBlock?.resetAt) ??
    parseTimestampMs(raw.weeklyResetTime) ??
    parseTimestampMs(raw.weeklyResetAt) ??
    parseTimestampMs(planStatus?.planEnd);

  const defaultModelId = String(
    cascadeData?.defaultModelUid ??
      cascadeData?.activeModelUid ??
      userStatus.defaultModelUid ??
      '',
  ).toLowerCase();

  let activeModel: ModelQuota | undefined;
  if (preferredModelId) {
    activeModel = models.find(
      (m) =>
        m.id.toLowerCase() === preferredModelId ||
        m.label.toLowerCase().includes(preferredModelId),
    );
  }
  if (!activeModel && defaultModelId) {
    activeModel = models.find((m) => m.id.toLowerCase() === defaultModelId);
  }
  if (!activeModel) {
    activeModel = models.find((m) => m.isActive) ?? models[0];
  }

  for (const m of models) {
    m.isActive = activeModel ? m.id === activeModel.id : false;
  }

  const sessionRemainingPct =
    toPercent(sessionBlock?.remainingFraction) ??
    toPercent(sessionBlock?.remainingPct) ??
    toPercent(raw.sessionRemainingPct) ??
    activeModel?.remainingPct ??
    creditsPct ??
    100;

  const sessionResetAt =
    parseTimestampMs(sessionBlock?.resetTime) ??
    parseTimestampMs(sessionBlock?.resetAt) ??
    parseTimestampMs(raw.sessionResetTime) ??
    activeModel?.resetAt ??
    null;

  return {
    timestamp: now,
    sessionRemainingPct,
    sessionResetAt,
    sessionResetAtIso: sessionResetAt ? new Date(sessionResetAt).toISOString() : null,
    weeklyRemainingPct,
    weeklyResetAt,
    weeklyResetAtIso: weeklyResetAt ? new Date(weeklyResetAt).toISOString() : null,
    activeModelId: activeModel?.id ?? null,
    activeModelLabel: activeModel?.label ?? 'Antigravity Core',
    activeRemainingPct: activeModel?.remainingPct ?? sessionRemainingPct,
    models,
    sourceEndpoint: options?.sourceEndpoint,
    rawSample: sanitizeRawSample(raw) as Record<string, unknown>,
  };
}

export class QuotaClient {
  private cachedTarget: CachedRpcTarget | null = null;

  public getCachedTarget(): CachedRpcTarget | null {
    return this.cachedTarget;
  }

  public clearCache(): void {
    this.cachedTarget = null;
  }

  public async fetchQuota(preferredModelId?: string): Promise<QuotaSnapshot> {
    if (this.cachedTarget) {
      try {
        const raw = await postConnectRpc(
          this.cachedTarget.protocol,
          this.cachedTarget.port,
          this.cachedTarget.endpoint,
          this.cachedTarget.csrfToken,
          this.cachedTarget.body,
        );
        return normalizeQuotaResponse(raw, {
          preferredModelId,
          sourceEndpoint: `${this.cachedTarget.protocol}://127.0.0.1:${this.cachedTarget.port}${this.cachedTarget.endpoint}`,
        });
      } catch {
        this.cachedTarget = null;
      }
    }

    const { processes, diagnostics }: { processes: DiscoveredProcess[]; diagnostics: DiscoveryDiagnostics } =
      await discoverLanguageServersWithDiagnostics();

    if (processes.length === 0) {
      throw new QuotaRpcError(
        'No running language_server process with --csrf_token and listening port was found.',
        {
          status: 'NO_PROCESS_OR_PORT_FOUND',
          discovery: diagnostics,
        },
      );
    }

    const attempts: string[] = [];
    const protocols: Array<'https' | 'http'> = ['https', 'http'];

    for (const proc of processes) {
      for (const port of proc.ports) {
        for (const protocol of protocols) {
          for (const spec of RPC_ENDPOINTS) {
            try {
              const raw = await postConnectRpc(
                protocol,
                port,
                spec.path,
                proc.csrfToken,
                spec.body,
              );
              this.cachedTarget = {
                protocol,
                port,
                endpoint: spec.path,
                pid: proc.pid,
                csrfToken: proc.csrfToken,
                body: spec.body,
              };
              return normalizeQuotaResponse(raw, {
                preferredModelId,
                sourceEndpoint: `${protocol}://127.0.0.1:${port}${spec.path}`,
              });
            } catch (err) {
              attempts.push(
                `${protocol}://127.0.0.1:${port}${spec.path} -> ${(err as Error).message}`,
              );
            }
          }
        }
      }
    }

    throw new QuotaRpcError(
      `Failed to connect to local language_server (${processes.length} candidate(s)).`,
      {
        status: 'RPC_ALL_ATTEMPTS_FAILED',
        discovery: diagnostics,
        attempts: attempts.slice(0, 12),
      },
    );
  }
}
