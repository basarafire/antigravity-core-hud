# Antigravity Core HUD — 拡張機能実装仕様書

## 1. 概要
Antigravity IDE 上で AI クオータ（5時間リセット枠・週次上限・モデルグループ別残量）をリアルタイム監視し、SFコックピット／エネルギーリアクター風のビジュアルとアニメーション演出で可視化する VS Code / Open VSX 互換拡張機能。

## 2. ターゲット環境・技術スタック
- **Platform**: Antigravity IDE（VS Code Extension API `^1.90.0` 互換 / macOS, Linux, Windows 対応）
- **Extension Host**: TypeScript + esbuild（単一バンドル出力 `dist/extension.js`）
- **Webview UI**: TypeScript + HTML5 Canvas 2D + SVG + CSS Custom Properties（外部重厚3Dライブラリ不使用・60fps維持、Vite で `dist/webview` へビルド）
- **通信**: 外部サーバー通信なし・APIキー不要。ローカルの `language_server`（`127.0.0.1`）への Connect-RPC（JSON over HTTP/HTTPS）のみ使用。

---

## 3. ディレクトリ構成

```text
antigravity-core-hud/
├── package.json                 # Extension manifest (viewsContainers, views, commands, configuration)
├── tsconfig.json
├── esbuild.mjs                  # Extension host バンドルスクリプト
├── SPEC.md
├── resources/
│   └── icon.svg                 # Activity Bar 用モノクロベクターアイコン
├── src/
│   ├── extension.ts             # activate / deactivate・コマンド登録・ポーリング制御
│   ├── types/
│   │   └── quota.ts             # 正規化クオータデータ・ステート・イベント型定義
│   ├── rpc/
│   │   ├── processDiscovery.ts  # language_server の PID / LISTEN Port / --csrf_token 検出
│   │   └── quotaClient.ts       # Connect-RPC クライアント & レスポンス正規化パーサー
│   ├── core/
│   │   ├── burnRateTracker.ts   # 直近消費ログ保持・燃焼ペース(%/h)・枯渇予測時間計算
│   │   └── stateStore.ts        # 状態保持・差分検知（消費リップル / リセット回復イベント発火）
│   └── ui/
│       ├── statusBar.ts         # ステータスバー表示（アクティブモデル残量・状態色・クリックフォーカス）
│       └── hudWebviewProvider.ts # WebviewViewProvider（CSP nonce 生成・双方向 postMessage）
└── webview/
    ├── index.html
    ├── vite.config.ts
    └── src/
        ├── main.ts              # メッセージ受信・状態反映・Mockスライダー制御
        ├── canvas/
        │   ├── ReactorCore.ts   # デュアルリング・パーティクル・リップル・チャージ演出描画
        │   └── Oscilloscope.ts  # 消費スパイク波形（リアルタイムスパークライン）描画
        └── styles/
            └── themes.css       # Cyber Reactor / Apple Glass / CRT Terminal テーマ変数
```

---

## 4. バックエンド（Extension Host）詳細仕様

### 4.1 プロセス＆ポート検出 (`src/rpc/processDiscovery.ts`)
1. OS に応じて稼働中プロセス一覧を取得（macOS/Linux: `ps ax -o pid=,command=`、Windows: PowerShell `Get-CimInstance Win32_Process`）。
2. コマンドラインに `language_server`（例: `language_server_macos_arm`, `language_server_linux_x64`, `language_server_windows_x64.exe`）を含み、かつ `--csrf_token` 引数を持つプロセスから `pid` と `csrfToken` を抽出。
3. 対象 `pid` が `127.0.0.1` で LISTEN している TCP ポート一覧を取得（macOS/Linux: `lsof -nP -iTCP -sTCP:LISTEN -a -p <pid>`、Windows: `netstat -ano`）。
4. 接続成功した `(protocol, port, endpoint)` をキャッシュし、通信エラー時のみ再探索を実行。

### 4.2 Connect-RPC クライアント (`src/rpc/quotaClient.ts`)
- **エンドポイント優先順**:
  1. `POST /exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary`
  2. `POST /exa.language_server_pb.LanguageServerService/GetUserStatus`
- **リクエスト仕様**:
  - `https://127.0.0.1:<port>`（自己署名証明書許可 `rejectUnauthorized: false`）および `http://127.0.0.1:<port>` を試行
  - Headers: `Content-Type: application/json`, `Connect-Protocol-Version: 1`, `x-codeium-csrf-token: <csrfToken>`
  - Body: `{}`
- **レスポンス正規化**:
  - API レスポンス構造の差異（`userStatus.cascadeModelConfigData.clientModelConfigs` や `quotaInfo` 内の `remainingFraction` / `resetTime` 等）を吸収し、以下に正規化する:
    - `sessionRemainingPct`: 5時間リセット枠の残量（0〜100）
    - `sessionResetAt`: 次回リセット時刻（ISO文字列 / Epoch ms）
    - `weeklyRemainingPct`: 週次上限残量（0〜100、未返却時は `null`）
    - `weeklyResetAt`: 週次リセット時刻（未返却時は `null`）
    - `models[]`: モデル別配列 `{ id, label, group, remainingPct, resetAt, isActive }`
    - `rawSample`: デバッグ確認用の生JSONサマリー（トークン除外）

### 4.3 ポーリング＆省電力制御
- デフォルト間隔: `15000ms`（設定 `antigravityCoreHud.pollingIntervalMs` で変更可、最小 `5000ms`）。
- エディタ非フォーカス時（`vscode.window.onDidChangeWindowState` で `focused === false`）かつ Webview 非表示時は `60000ms` に自動バックオフ。

### 4.4 Burn Rate ＆ 枯渇予測 (`src/core/burnRateTracker.ts`)
- 直近 30 分間の `(timestamp, remainingPct)` スナップショットをリングバッファで保持。
- 消費ペース（`%/hour`）と、現在のペース継続時の「枯渇までの推定残り時間（分）」を算出。消費がない場合は `Idle / Stable` を返す。

---

## 5. フロントエンド（Webview HUD）UI & エフェクト仕様

### 5.1 レイアウト構成（サイドバー縦長ビュー最適化）
1. **ヘッダーバー**: タイトルロゴ、接続ステータスLED（`ONLINE` / `MOCK` / `SEARCHING`）、テーマ切替ボタン、Mockモード切替トグル。
2. **メインリアクター Canvas（正方形アスペクト・レスポンシブ）**:
   - **外周アークゲージ**: 5時間枠残量（目盛り・発光ヘッド・残像トレイル付き）
   - **内周アークゲージ**: 週次上限残量（週次データなし時はモデル平均または装飾リングに自動切替）
   - **中央デジタルコア**:
     - アクティブモデルの残量 `%`（イージング付き数値ロールアニメーション）
     - ステータスラベル（`OPTIMAL` / `ACTIVE BURN` / `CRITICAL` / `STASIS`）
     - 次回リセットまでの `HH:MM:SS` カウントダウン
3. **燃焼ペース＆オシロスコープパネル**:
   - `Burn Rate: -12.4%/h` と `Est. Depletion: ~48m` 表示
   - 直近の消費スパイクを描画するリアルタイム波形 Canvas（`Oscilloscope.ts`）
4. **モデルグループ別ミニカード一覧**:
   - Gemini 系 / Claude・GPT 系などのモデル別残量バー、リセット残り時間、アクティブモデル強調ボーダー。
5. **Mock / Effect プレビューパネル（トグル展開式）**:
   - 実際のクオータを消費せずエフェクト確認できるスライダー（`0%〜100%`）、`-5% 消費テスト` ボタン、`100% リチャージテスト` ボタン。

### 5.2 残量ステート連動ビジュアル演出（4段階）
- **70〜100% (`OPTIMAL`)**:
  - カラー: シアン / エメラルド (`#00f5d4` / `#00bbf9`)
  - 演出: コア内部を微細な光パーティクルが緩やかに周回。リング上を光沢シマーがゆっくり走査。
- **30〜69% (`ACTIVE_BURN`)**:
  - カラー: アンバー / ゴールド (`#ffb703` / `#fb8500`)
  - 演出: パーティクル速度と回転レートが 1.8 倍に上昇。オシロスコープ波形がアクティブに脈動。
- **10〜29% (`CRITICAL`)**:
  - カラー: クリムゾン / ネオンレッド (`#ff2a5f` / `#ff003c`)
  - 演出: 心拍リズム（約 1.2Hz）の赤いパルス発光。外周エッジにランダムな微細グリッチと警告スキャンライン。
- **0% (`STASIS`)**:
  - カラー: アイスブルー / モノクロ (`#64748b` / `#94a3b8`)
  - 演出: リング回転停止・冷却演出へ移行。`RECHARGING...` オーバーレイ表示。

### 5.3 イベント連動マイクロインタラクション
- **消費ショックウェーブ**: 前回値より残量が減少した瞬間、コア中心から外周へ光の波紋（リップル）が拡大し、`-2.4%` の差分バッジがフロートアップしてフェードアウト。
- **リセットフルチャージ**: 残量が大幅に回復した瞬間、画面外周からコア中心へ無数の光粒子が高速収束し、リングが一瞬フラッシュ。
- **3D チルト＆パララックス**: マウスホバー位置に応じてカードとコアに微細な傾き（最大 `±4deg`）とハイライト追従を適用。

### 5.4 テーマプリセット（3種）
- `cyber` (**Cyber Reactor**): ディープネイビー背景＋ネオングロー＋パーティクル強調（デフォルト）
- `glass` (**Apple Glass**): 半透明フロストガラス＋繊細なヘアラインボーダー＋上品なグラデーション
- `crt` (**CRT Terminal**): ピッチブラック背景＋蛍光グリーン（`#39ff14`）＋微細な水平走査線エフェクト

---

## 6. 完了基準（Definition of Done）
1. `npm install` 後、エラーなく Extension Host と Webview の両方がビルドできること。
2. Antigravity IDE の Extension Development Host（`F5`）または `.vsix` インストールでサイドバーにアイコンが表示され、HUD が 60fps で描画されること。
3. 実機の `language_server` からクオータ取得成功時はリアルデータを表示し、未接続時やMockモード時はスライダー＆テストボタンで全エフェクトが動作確認できること。