# Antigravity Core HUD

An SF cockpit / energy reactor style real-time AI quota monitor for **Antigravity IDE** and **VS Code**.

Monitor your **5-Hour Session** and **Weekly** model quotas (`Gemini Models`, `Claude and GPT models`, etc.) at 60fps with zero API keys and zero external network traffic.

## Features

- **Zero-Config Local Discovery**: Automatically connects to the local Antigravity `language_server` on `127.0.0.1` via Connect-RPC (`~/.gemini/antigravity/daemon/hub_*.json` for Antigravity 2.34+, with `ps`/`lsof` fallback for older builds).
- **Dual-Ring Energy Reactor HUD (60fps HTML5 Canvas 2D)**:
  - Outer arc for **5-Hour Session** quota, inner arc for **Weekly** quota (or model average fallback).
  - 4-stage reactive states: `OPTIMAL` (70–100%), `ACTIVE BURN` (30–69%), `CRITICAL` (1–29%), `STASIS` (0%).
  - Micro-interactions: consumption shockwave ripples with floating `-X.X%` badges, full-charge particle convergence flash, and subtle 3D tilt/parallax.
- **Large 5H / Weekly Readouts & Reset Timeline**:
  - High-contrast 5H & Weekly tiles with exact reset timestamps, countdown timers, and elapsed timeline progress bars.
  - Per-group model cards showing included models, separate 5H & Weekly bars, and click-to-switch core focus.
- **Burn Rate & Real-Time Oscilloscope**:
  - 30-minute rolling burn rate (`%/h`), estimated depletion time, and live sparkline waveform.
- **Configurable Caution & Critical Alerts**:
  - In-HUD pulsing alert banner + deduplicated IDE toast notifications when 5H or Weekly quota drops below your configured thresholds.
- **3 Theme Presets**: `Cyber Reactor` (`cyber`), `Apple Glass` (`glass`), and `CRT Terminal` (`crt`).
- **Mock / Effect Preview Mode**: Toggle `MOCK` in the header to test states, shockwaves, recharge animations, and caution alerts without consuming real quota.
- **Status Bar Integration**: Color-coded remaining quota indicator with click-to-focus.

## Privacy & Security

- **100% Local**: Communicates only with `127.0.0.1` (your local `language_server`). No external servers, telemetry, or API keys are used.
- **Safe Debug Output**: The built-in `RAW JSON` viewer automatically redacts tokens, secrets, and email fields.

## Installation

### Option 1: Install from `.vsix` (Recommended)

1. Download the latest `antigravity-core-hud-*.vsix` from **Releases** (or build it locally with `npm run package`).
2. Open Antigravity IDE / VS Code → Extensions (`Cmd+Shift+X` / `Ctrl+Shift+X`).
3. Click `...` (Views and More Actions) → **Install from VSIX...** and select the `.vsix` file.

### Option 2: Build from Source

```bash
npm install
npm run typecheck
npm run build
npm run package
```

To run in Extension Development Host, open this folder in Antigravity IDE / VS Code and press `F5`.

## Settings

Search for `antigravityCoreHud` in Settings (`Cmd+,` / `Ctrl+,`):

| Setting | Default | Description |
| --- | --- | --- |
| `antigravityCoreHud.pollingIntervalMs` | `15000` | Polling interval in ms when active (minimum `5000`; auto-backs off to `60000` when unfocused & hidden) |
| `antigravityCoreHud.theme` | `"cyber"` | Theme preset: `"cyber"`, `"glass"`, or `"crt"` |
| `antigravityCoreHud.mockMode` | `false` | Enable Mock / Effect preview mode |
| `antigravityCoreHud.showStatusBar` | `true` | Show remaining quota in the status bar |
| `antigravityCoreHud.preferredModelId` | `""` | Preferred model group ID or name substring to track |
| `antigravityCoreHud.cautionEnabled` | `true` | Enable CAUTION / CRITICAL banner and IDE notifications |
| `antigravityCoreHud.cautionThresholdPct` | `30` | Threshold (%) for CAUTION warning |
| `antigravityCoreHud.criticalThresholdPct` | `15` | Threshold (%) for CRITICAL alert |
| `antigravityCoreHud.cautionIncludeWeekly` | `true` | Include Weekly quota in CAUTION / CRITICAL checks |

## Local RPC Diagnostics

To verify connectivity against your running Antigravity `language_server`:

```bash
npm run test:rpc
```

## License

MIT License — see the `LICENSE` file in this repository.
