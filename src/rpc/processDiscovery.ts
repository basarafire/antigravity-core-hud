import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const execFileAsync = promisify(execFile);

export interface DiscoveredProcess {
  pid: number;
  csrfToken: string | null;
  ports: number[];
  command: string;
  source?: 'daemon-json' | 'process-scan';
  httpsPort?: number;
  httpPort?: number;
}

export interface RawProcessEntry {
  pid: number;
  command: string;
}

export interface DiscoveryDiagnostics {
  platform: string;
  psBinary: string;
  lsofBinary: string;
  daemonFiles: Array<{
    file: string;
    pid: number | null;
    alive: boolean;
    httpsPort: number | null;
    httpPort: number | null;
    hasCsrfToken: boolean;
    lsVersion?: string;
  }>;
  matchedProcesses: Array<{
    pid: number;
    hasCsrfToken: boolean;
    ports: number[];
    commandPreview: string;
  }>;
  errors: string[];
}

const CSRF_TOKEN_REGEX =
  /--(?:csrf[_-]token|auth[_-]token|extension_server_csrf_token)(?:=|\s+)(?:"([^"]+)"|'([^']+)'|([^\s"']+))/i;
const PORT_HINT_REGEX = /--(?:extension_server_port|port|server_port)(?:=|\s+)(\d+)/gi;

function resolveBinary(candidates: string[], fallback: string): string {
  for (const bin of candidates) {
    try {
      if (fs.existsSync(bin)) {
        return bin;
      }
    } catch {
      // ignore
    }
  }
  return fallback;
}

function redactCommand(command: string): string {
  return command
    .replace(
      /(--[\w-]*(?:token|secret|key|auth)[\w-]*(?:=|\s+))(?:"[^"]+"|'[^']+'|[^\s"']+)/gi,
      '$1[REDACTED]',
    )
    .slice(0, 1200);
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    // EPERM means process exists but owned by another context
    return code === 'EPERM';
  }
}

export function extractCsrfToken(command: string): string | null {
  const match = CSRF_TOKEN_REGEX.exec(command);
  if (!match) {
    return null;
  }
  return match[1] ?? match[2] ?? match[3] ?? null;
}

export function isLanguageServerCommand(command: string): boolean {
  const lower = command.toLowerCase();
  return (
    lower.includes('language_server') &&
    (lower.includes('--csrf_token') || lower.includes('--csrf-token'))
  );
}

export function parsePsOutput(stdout: string): RawProcessEntry[] {
  const entries: RawProcessEntry[] = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    const match = /^(\d+)\s+(.+)$/.exec(line);
    if (!match) {
      continue;
    }
    const pid = Number.parseInt(match[1], 10);
    const command = match[2];
    if (!Number.isNaN(pid) && command.toLowerCase().includes('language_server')) {
      entries.push({ pid, command });
    }
  }
  return entries;
}

export function parseLsofPorts(stdout: string): number[] {
  const ports = new Set<number>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    if (!rawLine.includes('LISTEN')) {
      continue;
    }
    const match =
      /(?:127\.0\.0\.1|localhost|\*|\[::1\]|\[::\]):(\d+)\s+\(LISTEN\)/i.exec(rawLine);
    if (match) {
      const port = Number.parseInt(match[1], 10);
      if (port > 0 && port <= 65535) {
        ports.add(port);
      }
    }
  }
  return Array.from(ports);
}

export function parseSsPorts(stdout: string, pid: number): number[] {
  const ports = new Set<number>();
  const pidMarker = `pid=${pid}`;
  for (const rawLine of stdout.split(/\r?\n/)) {
    if (!rawLine.includes(pidMarker)) {
      continue;
    }
    const match = /(?:127\.0\.0\.1|\[::1\]|\*|0\.0\.0\.0):(\d+)\b/.exec(rawLine);
    if (match) {
      const port = Number.parseInt(match[1], 10);
      if (port > 0 && port <= 65535) {
        ports.add(port);
      }
    }
  }
  return Array.from(ports);
}

export function parseNetstatPorts(stdout: string, pid: number): number[] {
  const ports = new Set<number>();
  const pidStr = String(pid);
  for (const rawLine of stdout.split(/\r?\n/)) {
    const parts = rawLine.trim().split(/\s+/);
    if (parts.length < 5) {
      continue;
    }
    const [proto, localAddr, , state, rowPid] = parts;
    if (!proto.toUpperCase().startsWith('TCP')) {
      continue;
    }
    if (state.toUpperCase() !== 'LISTENING' || rowPid !== pidStr) {
      continue;
    }
    const portMatch = /:(\d+)$/.exec(localAddr);
    if (portMatch) {
      const port = Number.parseInt(portMatch[1], 10);
      if (port > 0 && port <= 65535) {
        ports.add(port);
      }
    }
  }
  return Array.from(ports);
}

/**
 * Antigravity 2.34+ writes active hub/language_server connection metadata (0600) to:
 *   ~/.gemini/antigravity/daemon/hub_<httpPort>.json
 *   { "pid": 12345, "httpsPort": 54321, "httpPort": 54322, "lsVersion": "2.37.0", "csrfToken": "<uuid>" }
 */
function discoverFromDaemonFiles(diagnostics: DiscoveryDiagnostics): DiscoveredProcess[] {
  const home = os.homedir();
  const candidateDirs = [
    path.join(home, '.gemini', 'antigravity', 'daemon'),
    path.join(home, '.gemini', 'antigravity-ide', 'daemon'),
    path.join(home, '.gemini', 'antigravity-cli', 'daemon'),
  ];

  interface FileEntry {
    fullPath: string;
    mtimeMs: number;
  }

  const files: FileEntry[] = [];
  for (const dir of candidateDirs) {
    try {
      if (!fs.existsSync(dir)) {
        continue;
      }
      const names = fs.readdirSync(dir);
      for (const name of names) {
        if (!name.endsWith('.json')) {
          continue;
        }
        const fullPath = path.join(dir, name);
        try {
          const stat = fs.statSync(fullPath);
          if (stat.isFile()) {
            files.push({ fullPath, mtimeMs: stat.mtimeMs });
          }
        } catch {
          // ignore
        }
      }
    } catch (err) {
      diagnostics.errors.push(`daemonDir(${dir}): ${(err as Error).message}`);
    }
  }

  // Most recently modified first
  files.sort((a, b) => b.mtimeMs - a.mtimeMs);

  const discovered: DiscoveredProcess[] = [];
  for (const entry of files) {
    try {
      const raw = fs.readFileSync(entry.fullPath, 'utf8');
      const data = JSON.parse(raw) as Record<string, unknown>;
      const pid = typeof data.pid === 'number' ? data.pid : Number(data.pid ?? 0);
      const httpsPort =
        typeof data.httpsPort === 'number'
          ? data.httpsPort
          : Number(data.https_port ?? data.httpsPort ?? 0) || null;
      const httpPort =
        typeof data.httpPort === 'number'
          ? data.httpPort
          : Number(data.http_port ?? data.httpPort ?? 0) || null;
      const csrfToken =
        typeof data.csrfToken === 'string' && data.csrfToken.trim()
          ? data.csrfToken.trim()
          : typeof data.csrf_token === 'string' && data.csrf_token.trim()
            ? data.csrf_token.trim()
            : null;
      const lsVersion =
        typeof data.lsVersion === 'string' ? data.lsVersion : undefined;

      const alive = pid > 0 ? isPidAlive(pid) : false;
      diagnostics.daemonFiles.push({
        file: path.basename(entry.fullPath),
        pid: pid > 0 ? pid : null,
        alive,
        httpsPort,
        httpPort,
        hasCsrfToken: Boolean(csrfToken),
        lsVersion,
      });

      if (!alive || !csrfToken) {
        continue;
      }

      const ports: number[] = [];
      if (httpsPort && httpsPort > 0) {
        ports.push(httpsPort);
      }
      if (httpPort && httpPort > 0 && !ports.includes(httpPort)) {
        ports.push(httpPort);
      }
      if (ports.length === 0) {
        continue;
      }

      discovered.push({
        pid,
        csrfToken,
        ports,
        command: `daemon-file:${path.basename(entry.fullPath)} (lsVersion=${lsVersion ?? 'unknown'})`,
        source: 'daemon-json',
        httpsPort: httpsPort ?? undefined,
        httpPort: httpPort ?? undefined,
      });
    } catch (err) {
      diagnostics.errors.push(`daemonFile(${path.basename(entry.fullPath)}): ${(err as Error).message}`);
    }
  }

  return discovered;
}

async function listCandidateProcesses(
  diagnostics: DiscoveryDiagnostics,
): Promise<RawProcessEntry[]> {
  const platform = process.platform;
  if (platform === 'win32') {
    const psScript =
      "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*language_server*' } | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress";
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 5000, maxBuffer: 10 * 1024 * 1024 },
    );
    const trimmed = stdout.trim();
    if (!trimmed) {
      return [];
    }
    const parsed = JSON.parse(trimmed) as
      | { ProcessId?: number; CommandLine?: string }
      | Array<{ ProcessId?: number; CommandLine?: string }>;
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const entries: RawProcessEntry[] = [];
    for (const item of list) {
      if (
        typeof item.ProcessId === 'number' &&
        typeof item.CommandLine === 'string' &&
        item.CommandLine.toLowerCase().includes('language_server')
      ) {
        entries.push({ pid: item.ProcessId, command: item.CommandLine });
      }
    }
    return entries;
  }

  const psBin = diagnostics.psBinary;
  const { stdout } = await execFileAsync(psBin, ['axww', '-o', 'pid=,command='], {
    timeout: 5000,
    maxBuffer: 10 * 1024 * 1024,
  });
  return parsePsOutput(stdout);
}

async function listListeningPortsForPid(
  pid: number,
  command: string,
  diagnostics: DiscoveryDiagnostics,
): Promise<number[]> {
  const ports = new Set<number>();
  const platform = process.platform;

  try {
    if (platform === 'win32') {
      const { stdout } = await execFileAsync('netstat', ['-ano'], {
        timeout: 5000,
        maxBuffer: 10 * 1024 * 1024,
      });
      for (const p of parseNetstatPorts(stdout, pid)) {
        ports.add(p);
      }
    } else {
      try {
        const { stdout } = await execFileAsync(
          diagnostics.lsofBinary,
          ['-nP', '-iTCP', '-sTCP:LISTEN', '-a', '-p', String(pid)],
          { timeout: 5000, maxBuffer: 4 * 1024 * 1024 },
        );
        for (const p of parseLsofPorts(stdout)) {
          ports.add(p);
        }
      } catch (err) {
        diagnostics.errors.push(`lsof(pid=${pid}): ${(err as Error).message}`);
        if (platform === 'linux') {
          try {
            const ssBin = resolveBinary(['/usr/sbin/ss', '/sbin/ss', '/usr/bin/ss'], 'ss');
            const { stdout } = await execFileAsync(ssBin, ['-ltnp'], {
              timeout: 5000,
              maxBuffer: 4 * 1024 * 1024,
            });
            for (const p of parseSsPorts(stdout, pid)) {
              ports.add(p);
            }
          } catch (ssErr) {
            diagnostics.errors.push(`ss(pid=${pid}): ${(ssErr as Error).message}`);
          }
        }
      }
    }
  } catch (err) {
    diagnostics.errors.push(`portScan(pid=${pid}): ${(err as Error).message}`);
  }

  PORT_HINT_REGEX.lastIndex = 0;
  let hintMatch: RegExpExecArray | null;
  while ((hintMatch = PORT_HINT_REGEX.exec(command)) !== null) {
    const hintPort = Number.parseInt(hintMatch[1], 10);
    if (hintPort > 0 && hintPort <= 65535) {
      ports.add(hintPort);
    }
  }

  return Array.from(ports);
}

export async function discoverLanguageServersWithDiagnostics(): Promise<{
  processes: DiscoveredProcess[];
  diagnostics: DiscoveryDiagnostics;
}> {
  const diagnostics: DiscoveryDiagnostics = {
    platform: process.platform,
    psBinary: resolveBinary(['/bin/ps', '/usr/bin/ps'], 'ps'),
    lsofBinary: resolveBinary(['/usr/sbin/lsof', '/usr/bin/lsof', '/sbin/lsof'], 'lsof'),
    daemonFiles: [],
    matchedProcesses: [],
    errors: [],
  };

  // 1. Primary discovery for Antigravity 2.34+: ~/.gemini/antigravity/daemon/hub_*.json
  const daemonDiscovered = discoverFromDaemonFiles(diagnostics);
  const seenPids = new Set<number>(daemonDiscovered.map((d) => d.pid));

  // 2. Fallback discovery for older Antigravity / Windsurf / Codeium: ps + lsof
  let candidates: RawProcessEntry[] = [];
  try {
    candidates = await listCandidateProcesses(diagnostics);
  } catch (err) {
    diagnostics.errors.push(`listProcesses: ${(err as Error).message}`);
  }

  const processDiscovered: DiscoveredProcess[] = [];
  for (const proc of candidates) {
    const csrfToken = extractCsrfToken(proc.command);
    const ports = await listListeningPortsForPid(proc.pid, proc.command, diagnostics);
    diagnostics.matchedProcesses.push({
      pid: proc.pid,
      hasCsrfToken: Boolean(csrfToken),
      ports,
      commandPreview: redactCommand(proc.command),
    });

    if (seenPids.has(proc.pid) || ports.length === 0) {
      continue;
    }
    processDiscovered.push({
      pid: proc.pid,
      csrfToken,
      ports,
      command: proc.command,
      source: 'process-scan',
    });
  }

  processDiscovered.sort((a, b) => {
    const aToken = a.csrfToken ? 1 : 0;
    const bToken = b.csrfToken ? 1 : 0;
    if (aToken !== bToken) {
      return bToken - aToken;
    }
    const aScore = a.command.toLowerCase().includes('antigravity') ? 1 : 0;
    const bScore = b.command.toLowerCase().includes('antigravity') ? 1 : 0;
    if (aScore !== bScore) {
      return bScore - aScore;
    }
    return b.pid - a.pid;
  });

  return {
    processes: [...daemonDiscovered, ...processDiscovered],
    diagnostics,
  };
}

export async function discoverLanguageServers(): Promise<DiscoveredProcess[]> {
  const { processes } = await discoverLanguageServersWithDiagnostics();
  return processes;
}
