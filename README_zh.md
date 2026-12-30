# opencode-prompt-predict

[![CI](https://github.com/ferrisching/opencode-prompt-predict/actions/workflows/ci.yml/badge.svg)](https://github.com/ferrisching/opencode-prompt-predict/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

[English](./README.md) | 简体中文

[`dsh-prompt-predict`](https://github.com/ferrisching/dsh-prompt-predict) 的 **OpenCode V2** 移植版（单包多端：Server + RPC + Desktop GUI + TUI）。

每轮助手回复结束后，自动预测你最可能发送的下一句话，并在 OpenCode Desktop 输入框中通过原生 `Composer.SetGhostText` 以内联灰色文字显示；TUI 端则在输入框上方提供建议条降级版。

## 功能特性

- **原生内联 ghost text**（`Composer.SetGhostText` / `Composer.ClearGhostText`）：无 DOM 叠加层 hack、不顶高布局、输入自动清空、IME 组合期间自动隐藏。
- **键盘工作流**（仅在输入框为空、非 IME 组合且无 picker 打开时拦截，否则同步返回 `false` 放行）：
  - `Tab` — 采纳建议填入输入框
  - `Esc` — 忽略本轮建议
  - `↑` / `↓` — 切换本轮历史建议
  - `Mod+Shift+Space` — 手动触发 / 换一条建议
- **极简界面元素**：ghost text 末尾附带轻量 `Tab` 提示（采纳时始终填入纯净建议原文）；`composer.toolbar` 仅保留单个 `↻` 触发/换一条按钮（加载中显示转圈，出错时显示警告重试图标）。设置页可从 **Settings › 提示词联想** 或设置搜索框打开。
- **两种生成模式**（可在设置中切换）：
  - `session` *（默认）*：调用 `ctx.session.generate`，通过按 `sessionID` 隔离的 `ctx.session.hook("generate")` 注入 `system`、`maxTokens` 和最省思考档位（按模型公布的 `variants` 优先选 `off → none → minimal → low → min` 及其 `settings`），复用当前会话模型与凭证。
  - `experimental`：无状态调用 `ctx.experimental.generate.text`，不计入会话开销（部分 OAuth/会话级凭证的 provider 可能不支持无状态调用）。
- **完整语言控制**：
  - **建议语言**：支持 `auto`（按最近用户消息自动投票识别）+ 70+ 种常用语言 + 任意合法 BCP-47 自定义代码。Desktop 端自带静态双语名称表，不依赖宿主是否实现 `Intl.DisplayNames`。
  - **插件界面语言**：支持 `auto`（跟随应用/系统语言）/ `zh` / `en` 实时切换，Desktop 设置页、工具栏提示、TUI 建议条/菜单和 Server 报错全量双语。
- **本轮 pending 恢复与去重**：按会话轮次（`computeRoundKey`）缓存与恢复建议；手动换一条返回重复结果时自动重试一次；热重载/卸载时自动 flush 待落盘数据。

## 目录结构

```text
opencode-prompt-predict/
├── package.json              # exports: ".", "./tui", "./rpc", "./gui-experimental"
├── src/
│   ├── index.ts              # Server 插件（RPC + 公共事件/experimental.idle + generate hook）
│   ├── tui.tsx               # TUI 插件（session.composer.top 建议条 + /predict 菜单）
│   ├── tui-helpers.mjs       # TUI 纯辅助函数与双语词典
│   ├── rpc.ts                # 强类型 RPC 契约（id: "prompt-predict"）
│   ├── predict-core.mjs      # 提示词、语言检测、裁剪、归一化与设置校验核心逻辑
│   └── messages.mjs          # Server 端中英文报错文案
├── gui/
│   ├── plugin.toml           # contract = "1.22", capabilities = ["server-rpc"], settings_search
│   ├── init.ts               # Desktop 窗口插件（SetGhostText、快捷键、↻ 工具栏、设置页）
│   └── locales/{en,zh}.json  # Desktop 中英文词典
└── test/
    └── core.test.mjs         # Node 单元测试
```

## 本地试用

1. 在 `~/.config/opencode/opencode.jsonc`（或项目级 `opencode.jsonc`）中添加该目录：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "/path/to/opencode-prompt-predict"
  ]
}
```

2. 打开 **OpenCode Desktop**，首次加载时在权限弹窗中确认启用 `server-rpc` 能力即可。
3. 可选：单独热重载调试 GUI 部分：

```sh
/Applications/OpenCode.app/Contents/MacOS/OpenCode --plugin-dir /path/to/opencode-prompt-predict/gui --plugin-hot
```

*（注意：`--plugin-dir .../gui` 仅加载 GUI 半边，仍需在 `opencode.jsonc` 中配置完整目录以加载 Server RPC。）*

## 校验与测试

```sh
npm run typecheck
npm test
```

## 与 DSH 版的差异

- **无逐字流式 ghost**：OpenCode V2 内置的 `session.generate` / `experimental.generate.text` 均为一次性返回 `{ text }`。
- **Desktop 与 TUI 能力差异**：
  - **Desktop（`./gui-experimental`）**：通过 `Composer.SetGhostText` 实现原生输入框内联 ghost text（`Tab` 采纳、`Esc` 忽略、`↑/↓` 切换、`Mod+Shift+Space` 触发/换一条）。宿主暂不暴露行尾坐标或输入框内部插槽，因此无法将可点击按钮贴在建议文字尾巴后面，工具栏保留极简 `↻` 按钮。
  - **TUI（`./tui`）**：OpenCode TUI 插件未暴露内联 ghost text 或直接改写草稿的 API，故在 `session.composer.top` 提供建议条降级版，支持：
    - `Ctrl+Y` — 直接发送当前建议
    - `Ctrl+Alt+P` — 触发 / 换一条建议
    - `/predict`（别名 `/pp`）或命令面板 — 发送、**在预填对话框编辑后发送**、忽略、切换历史、开关插件、切换生成模式、切换建议语言（70+ / 自定义 BCP-47）与界面语言。
- **实验性 GUI API**：`./gui-experimental` 目标契约为 `1.22`，需在 OpenCode Desktop 中运行（`wasm32` Web 构建不加载第三方 `.ts` 目录）。

## License

[MIT](./LICENSE)
