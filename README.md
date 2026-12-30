# opencode-prompt-predict

[![CI](https://github.com/ferrisching/opencode-prompt-predict/actions/workflows/ci.yml/badge.svg)](https://github.com/ferrisching/opencode-prompt-predict/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

English | [简体中文](./README_zh.md)

Port of [`dsh-prompt-predict`](https://github.com/ferrisching/dsh-prompt-predict) to **OpenCode V2** (Server + RPC + Desktop GUI + TUI).

After each assistant turn finishes and the session goes idle, it predicts the most useful next user message and renders it inline inside the OpenCode Desktop composer via `Composer.SetGhostText`.

## Features

- **Native inline ghost text** (`Composer.SetGhostText` / `Composer.ClearGhostText`): no DOM overlay hacks, zero layout shift, auto-clears on typing, hides during IME composition.
- **Keyboard workflow** (only intercepts when composer is empty, not composing, and no picker is open; otherwise returns `false` to pass the key through):
  - `Tab` — accept suggestion into composer
  - `Esc` — dismiss suggestion for the current turn
  - `↑` / `↓` — cycle through suggestions kept for the current turn
  - `Mod+Shift+Space` — trigger / reroll a different suggestion
- **Minimal chrome**: ghost text ends with a lightweight `Tab` hint (raw text is always inserted on accept), and `composer.toolbar` shows only a single `↻` trigger/reroll button (loading spinner while predicting, warning icon on error). Accept (`Tab`), dismiss (`Esc`), and history cycling (`↑/↓`) stay on the keyboard; Settings is reachable via **Settings › Prompt Predict** or settings search.
- **Full language controls**:
  - Suggestion language supports `auto` plus 70+ common BCP-47 languages (via `Intl.DisplayNames`) and custom BCP-47 input in both Desktop Settings and the TUI `/predict` menu.
  - Independent plugin UI language (`auto` / `zh` / `en`) in both Desktop Settings and TUI, with Settings search entries declared in `gui/plugin.toml`.
- **Two generation modes** (switchable in Settings):
  - `session` *(default)*: `ctx.session.generate` with a scoped `ctx.session.hook("generate")` override injecting `system`, `maxTokens`, and `reasoningEffort`. Reuses the active session's model and credentials reliably.
  - `experimental`: stateless `ctx.experimental.generate.text`, minimal context budget, picks the cheapest reasoning variant (`off → none → minimal → low`) automatically when published by the model, and avoids charging session totals (note: some OAuth/session-scoped providers may reject stateless calls).
- **Bilingual UI & errors**: English and Simplified Chinese (`gui/locales/*.json` + `src/messages.mjs`).
- **Turn-scoped pending restore & dedupe**: keeps suggestions tied to the current turn (`computeRoundKey`) and retries once if a forced reroll repeats the previous suggestion.

## Structure

```text
opencode-prompt-predict/
├── package.json              # exports: ".", "./tui", "./rpc", "./gui-experimental"
├── src/
│   ├── index.ts              # Server plugin (RPC + experimental.idle + generate hook)
│   ├── tui.tsx               # TUI plugin (session.composer.top suggestion bar + /predict menu)
│   ├── tui-helpers.mjs       # Pure formatting/state helpers for TUI
│   ├── rpc.ts                # Typed RPC contract (id: "prompt-predict")
│   ├── predict-core.mjs      # Core prompt / language / trimming / normalization logic
│   └── messages.mjs          # Bilingual server error strings
├── gui/
│   ├── plugin.toml           # contract = "1.22", capabilities = ["server-rpc"]
│   ├── init.ts               # Desktop window plugin (Composer.SetGhostText, commands, pill, settings)
│   └── locales/{en,zh}.json  # Bilingual GUI labels
└── test/
    └── core.test.mjs         # Node unit tests for core logic
```

## Try it locally

1. Add the directory to `~/.config/opencode/opencode.jsonc` (or a project's `opencode.jsonc`):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "/path/to/opencode-prompt-predict"
  ]
}
```

2. Open **OpenCode Desktop**. Because the GUI part requests `capabilities = ["server-rpc"]`, the app will prompt you to review and enable it on first load.
3. Optional: to iterate on the GUI part alone with hot reload:

```sh
/Applications/OpenCode.app/Contents/MacOS/OpenCode --plugin-dir /path/to/opencode-prompt-predict/gui --plugin-hot
```

*(Note: running `--plugin-dir .../gui` only loads the GUI half; the server half must also be loaded via `opencode.jsonc` so `server-rpc` calls succeed.)*

## Verify

```sh
npm run typecheck
npm test
```

## Differences from DSH version

- **No token-by-token streaming ghost**: OpenCode V2's built-in `experimental.generate.text` and `session.generate` return complete `{ text }` responses rather than deltas.
- **Desktop vs. TUI**:
  - **Desktop (`./gui-experimental`)**: full inline ghost text inside the composer via `Composer.SetGhostText` (`Tab` accept, `Esc` dismiss, `↑/↓` cycle, `Mod+Shift+Space` reroll).
  - **TUI (`./tui`)**: degraded suggestion bar above the composer (`session.composer.top` slot) because OpenCode TUI plugins do not expose inline composer ghost text or draft replacement APIs. Supports:
    - `Ctrl+Y` — immediately send the current suggestion
    - `Ctrl+Alt+P` — trigger / reroll a different suggestion
    - `/predict` (alias `/pp`) or Command Palette — menu to send, **edit in a prefilled dialog before sending**, dismiss, cycle history, toggle enabled, or switch `experimental`/`session` mode
- **Experimental GUI API**: `./gui-experimental` targets contract `1.22` and requires OpenCode Desktop (third-party `.ts` folders are not loaded by the `wasm32` web build).
