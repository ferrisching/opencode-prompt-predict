import { Plugin } from "@opencode/plugin/tui"
import { Show } from "solid-js"
import { PromptPredictRpc, type PendingSnapshot, type PredictSettings } from "./rpc.ts"
import {
  SUGGESTION_LANGUAGES,
  formatLanguageLabel,
  isSupportedLanguage,
} from "./predict-core.mjs"
import {
  activeSessionFromRoute,
  activeSuggestionFromState,
  cycleHistoryIndex,
  formatSuggestionBarText,
  makeTuiT,
  resolveUiLocale,
} from "./tui-helpers.mjs"

interface SessionPredictionState {
  round: string | null
  history: string[]
  index: number
  dismissed: boolean
  loading: boolean
  error: string | null
  model: string | null
  elapsedMs: number | null
}

interface TuiMemoryState {
  enabled: boolean
  mode: "experimental" | "session"
  language: string
  uiLanguage: "auto" | "zh" | "en"
  sessions: Record<string, SessionPredictionState>
}

function emptySessionState(): SessionPredictionState {
  return {
    round: null,
    history: [],
    index: 0,
    dismissed: false,
    loading: false,
    error: null,
    model: null,
    elapsedMs: null,
  }
}

export default Plugin.define({
  id: "prompt-predict.tui",
  setup(context) {
    const rpc = context.client.rpc(PromptPredictRpc)
    const [state, updateState] = context.storage.memory<TuiMemoryState>("prompt-predict.state", {
      initial: {
        enabled: true,
        mode: "session",
        language: "auto",
        uiLanguage: "auto",
        sessions: {},
      },
    })

    const requestSeq = new Map<string, number>()
    const syncedSessions = new Set<string>()

    function locale(): "zh" | "en" {
      return resolveUiLocale(state.uiLanguage)
    }

    function t(key: string, vars?: Record<string, string | number>): string {
      return makeTuiT(locale())(key, vars)
    }

    function ensureSession(draft: TuiMemoryState, sessionID: string): SessionPredictionState {
      let entry = draft.sessions[sessionID]
      if (!entry) {
        entry = emptySessionState()
        draft.sessions[sessionID] = entry
      }
      return entry
    }

    function currentSessionID(): string | undefined {
      return activeSessionFromRoute(context.ui.router.current())
    }

    function currentSuggestion(sessionID: string | undefined): string | null {
      if (!sessionID) return null
      return activeSuggestionFromState(state.sessions[sessionID], state.enabled)
    }

    function applySnapshot(snapshot: PendingSnapshot) {
      if (!snapshot?.sessionID) return
      updateState((draft) => {
        const entry = ensureSession(draft, snapshot.sessionID)
        const history = Array.isArray(snapshot.history)
          ? snapshot.history.filter((item) => typeof item === "string" && item.trim())
          : []
        if (history.length === 0 && typeof snapshot.suggestion === "string" && snapshot.suggestion.trim()) {
          history.push(snapshot.suggestion)
        }
        entry.round = snapshot.round ?? null
        entry.dismissed = snapshot.dismissed === true
        entry.history = history
        if (typeof snapshot.suggestion === "string" && snapshot.suggestion.trim()) {
          const idx = history.indexOf(snapshot.suggestion)
          entry.index = idx >= 0 ? idx : 0
        } else {
          entry.index = 0
        }
        entry.model = snapshot.model ?? entry.model
        entry.elapsedMs = typeof snapshot.elapsedMs === "number" ? snapshot.elapsedMs : entry.elapsedMs
        entry.loading = false
        entry.error = null
      })
    }

    function applySettingsToDraft(draft: TuiMemoryState, settings: PredictSettings) {
      draft.enabled = settings.enabled
      draft.mode = settings.mode
      if (typeof settings.language === "string") draft.language = settings.language
      if (settings.uiLanguage === "auto" || settings.uiLanguage === "zh" || settings.uiLanguage === "en") {
        draft.uiLanguage = settings.uiLanguage
      }
    }

    async function loadSettings() {
      try {
        const settings = (await rpc.getSettings({})) as PredictSettings
        updateState((draft) => applySettingsToDraft(draft, settings))
      } catch {
        // Server plugin may still be loading or unavailable on a remote server without it.
      }
    }

    async function syncPending(sessionID: string, autoPredictIfMissing = false) {
      const seqAtStart = requestSeq.get(sessionID) ?? 0
      try {
        const snapshot = (await rpc.getPending({ sessionID })) as PendingSnapshot
        const currentSeq = requestSeq.get(sessionID) ?? 0
        if (currentSeq !== seqAtStart || state.sessions[sessionID]?.loading) return
        applySnapshot(snapshot)
        const hasSuggestion = Boolean(snapshot.suggestion?.trim()) || (Array.isArray(snapshot.history) && snapshot.history.length > 0)
        if (
          autoPredictIfMissing &&
          state.enabled &&
          !snapshot.dismissed &&
          !hasSuggestion &&
          !state.sessions[sessionID]?.loading
        ) {
          void triggerPredict(sessionID, { manual: false, forceDifferent: false })
        }
      } catch {
        // Silently ignore when server RPC is unavailable.
      }
    }

    async function triggerPredict(sessionID: string, opts: { manual: boolean; forceDifferent: boolean }) {
      const existing = state.sessions[sessionID]
      const avoid = opts.forceDifferent
        ? (activeSuggestionFromState(existing, true) ?? existing?.history[0])
        : undefined
      const seq = (requestSeq.get(sessionID) ?? 0) + 1
      requestSeq.set(sessionID, seq)

      updateState((draft) => {
        const entry = ensureSession(draft, sessionID)
        entry.loading = true
        entry.error = null
        if (opts.forceDifferent) entry.dismissed = false
      })

      try {
        const result = (await rpc.predict({
          sessionID,
          manual: opts.manual,
          forceDifferent: opts.forceDifferent,
          locale: locale(),
          ...(avoid ? { avoid } : {}),
        })) as {
          ok: boolean
          round: string | null
          suggestion: string | null
          history: string[]
          model?: string | null
          elapsedMs: number
          error?: string | null
          skipped?: boolean
        }
        if (requestSeq.get(sessionID) !== seq) return
        if (!result.ok) {
          updateState((draft) => {
            const entry = ensureSession(draft, sessionID)
            entry.loading = false
            entry.error = result.skipped ? null : (result.error ?? "Prediction failed")
          })
          return
        }
        updateState((draft) => {
          const entry = ensureSession(draft, sessionID)
          entry.round = result.round ?? entry.round
          const history = Array.isArray(result.history)
            ? result.history.filter((item) => typeof item === "string" && item.trim())
            : entry.history
          entry.history = history
          if (typeof result.suggestion === "string" && result.suggestion.trim()) {
            const idx = history.indexOf(result.suggestion)
            if (idx >= 0) {
              entry.index = idx
            } else {
              entry.history = [result.suggestion, ...history]
              entry.index = 0
            }
            entry.dismissed = false
          }
          entry.model = result.model ?? entry.model
          entry.elapsedMs = result.elapsedMs
          entry.loading = false
          entry.error = null
        })
      } catch (err) {
        if (requestSeq.get(sessionID) !== seq) return
        const message = err instanceof Error ? err.message : String(err)
        updateState((draft) => {
          const entry = ensureSession(draft, sessionID)
          entry.loading = false
          entry.error = message
        })
      }
    }

    async function dismissSuggestion(sessionID: string) {
      const round = state.sessions[sessionID]?.round ?? undefined
      updateState((draft) => {
        const entry = ensureSession(draft, sessionID)
        entry.dismissed = true
        entry.error = null
      })
      try {
        await rpc.dismiss({ sessionID, ...(round ? { round } : {}) })
      } catch {
        // Local dismissal still applies even if the RPC call fails.
      }
    }

    async function sendSuggestion(sessionID: string, text: string) {
      const trimmed = text.trim()
      if (!trimmed) return
      try {
        await context.client.session.prompt({ sessionID, text: trimmed })
        await dismissSuggestion(sessionID)
      } catch (err) {
        context.ui.toast.show({
          title: "Prompt Predict",
          message: err instanceof Error ? err.message : String(err),
          variant: "error",
        })
      }
    }

    async function editAndSend(sessionID: string, initialText: string) {
      const edited = await context.ui.dialog.prompt({
        title: "Prompt Predict",
        description: t("dialog.editDesc"),
        placeholder: t("dialog.editPlaceholder"),
        value: initialText,
      })
      if (typeof edited === "string" && edited.trim()) {
        await sendSuggestion(sessionID, edited)
      }
    }

    function cycle(sessionID: string, delta: number): boolean {
      const entry = state.sessions[sessionID]
      if (!entry || entry.dismissed || entry.history.length < 2) return false
      updateState((draft) => {
        const target = ensureSession(draft, sessionID)
        target.index = cycleHistoryIndex(target.index, target.history.length, delta)
      })
      return true
    }

    async function toggleEnabled() {
      const next = !state.enabled
      updateState((draft) => {
        draft.enabled = next
      })
      try {
        const saved = (await rpc.updateSettings({ enabled: next })) as PredictSettings
        updateState((draft) => applySettingsToDraft(draft, saved))
        context.ui.toast.show({
          title: "Prompt Predict",
          message: saved.enabled ? t("toast.enabled") : t("toast.disabled"),
          variant: "info",
        })
      } catch (err) {
        context.ui.toast.show({
          title: "Prompt Predict",
          message: err instanceof Error ? err.message : String(err),
          variant: "error",
        })
      }
    }

    async function toggleMode() {
      const next: "experimental" | "session" = state.mode === "experimental" ? "session" : "experimental"
      updateState((draft) => {
        draft.mode = next
      })
      try {
        const saved = (await rpc.updateSettings({ mode: next })) as PredictSettings
        updateState((draft) => applySettingsToDraft(draft, saved))
        context.ui.toast.show({
          title: "Prompt Predict",
          message: t("toast.mode", { mode: saved.mode }),
          variant: "info",
        })
      } catch (err) {
        context.ui.toast.show({
          title: "Prompt Predict",
          message: err instanceof Error ? err.message : String(err),
          variant: "error",
        })
      }
    }

    async function pickSuggestionLanguage() {
      const uiLoc = locale()
      const codes = [...SUGGESTION_LANGUAGES]
      if (state.language && state.language !== "auto" && !codes.includes(state.language)) {
        codes.unshift(state.language)
      }
      const options = [
        { title: formatLanguageLabel("auto", uiLoc), value: "auto", category: t("cat.settings") },
        {
          title: t("menu.customLang"),
          value: "__custom__",
          description: t("menu.customLangDesc"),
          category: t("cat.settings"),
        },
        ...codes.map((code) => ({
          title: formatLanguageLabel(code, uiLoc),
          value: code,
        })),
      ]
      const picked = await context.ui.dialog.select({
        title: t("dialog.langTitle"),
        placeholder: t("dialog.langPlaceholder"),
        current: state.language,
        options,
      })
      if (!picked) return

      let target = picked
      if (picked === "__custom__") {
        const entered = await context.ui.dialog.prompt({
          title: t("dialog.customLangTitle"),
          description: t("dialog.customLangDesc"),
          placeholder: t("dialog.customLangPlaceholder"),
          value: state.language === "auto" ? "" : state.language,
        })
        if (typeof entered !== "string" || !entered.trim()) return
        target = entered.trim()
        if (target !== "auto" && !isSupportedLanguage(target)) {
          context.ui.toast.show({
            title: "Prompt Predict",
            message: t("toast.invalidLanguage", { lang: target }),
            variant: "error",
          })
          return
        }
      }

      updateState((draft) => {
        draft.language = target
      })
      try {
        const saved = (await rpc.updateSettings({ language: target })) as PredictSettings
        updateState((draft) => applySettingsToDraft(draft, saved))
        context.ui.toast.show({
          title: "Prompt Predict",
          message: t("toast.language", { lang: formatLanguageLabel(saved.language, locale()) }),
          variant: "success",
        })
      } catch (err) {
        context.ui.toast.show({
          title: "Prompt Predict",
          message: err instanceof Error ? err.message : String(err),
          variant: "error",
        })
      }
    }

    async function pickUiLanguage() {
      const picked = await context.ui.dialog.select<"auto" | "zh" | "en">({
        title: t("dialog.uiLangTitle"),
        current: state.uiLanguage,
        options: [
          { title: t("uiLang.auto"), value: "auto" },
          { title: t("uiLang.zh"), value: "zh" },
          { title: t("uiLang.en"), value: "en" },
        ],
      })
      if (!picked) return
      updateState((draft) => {
        draft.uiLanguage = picked
      })
      try {
        const saved = (await rpc.updateSettings({ uiLanguage: picked })) as PredictSettings
        updateState((draft) => applySettingsToDraft(draft, saved))
        context.ui.toast.show({
          title: "Prompt Predict",
          message: t("toast.uiLanguage", { lang: t(`uiLang.${saved.uiLanguage}`) }),
          variant: "success",
        })
      } catch (err) {
        context.ui.toast.show({
          title: "Prompt Predict",
          message: err instanceof Error ? err.message : String(err),
          variant: "error",
        })
      }
    }

    async function openMenu() {
      const sessionID = currentSessionID()
      if (!sessionID) {
        context.ui.toast.show({
          title: "Prompt Predict",
          message: t("toast.openSession"),
          variant: "info",
        })
        return
      }
      const entry = state.sessions[sessionID]
      const current = activeSuggestionFromState(entry, state.enabled)
      const options: Array<{
        title: string
        value: string
        description?: string
        category?: string
      }> = []

      if (current) {
        options.push(
          {
            title: t("menu.send"),
            value: "send",
            description: formatSuggestionBarText(current, 90),
            category: t("cat.current"),
          },
          {
            title: t("menu.edit"),
            value: "edit",
            description: t("menu.editDesc"),
            category: t("cat.current"),
          },
          {
            title: t("menu.dismiss"),
            value: "dismiss",
            description: t("menu.dismissDesc"),
            category: t("cat.current"),
          },
        )
      }

      options.push(
        {
          title: current ? t("menu.reroll") : t("menu.predict"),
          value: "reroll",
          description: t("menu.predictDesc"),
          category: t("cat.actions"),
        },
        {
          title: state.enabled ? t("menu.disable") : t("menu.enable"),
          value: "toggle",
          category: t("cat.settings"),
        },
        {
          title: t("menu.mode", { mode: state.mode }),
          value: "mode",
          description: t("menu.modeDesc"),
          category: t("cat.settings"),
        },
        {
          title: t("menu.language", { lang: formatLanguageLabel(state.language, locale()) }),
          value: "language",
          description: t("menu.languageDesc"),
          category: t("cat.settings"),
        },
        {
          title: t("menu.uiLanguage", { lang: t(`uiLang.${state.uiLanguage}`) }),
          value: "uiLanguage",
          description: t("menu.uiLanguageDesc"),
          category: t("cat.settings"),
        },
      )

      if (entry && entry.history.length > 0) {
        entry.history.forEach((item, idx) => {
          options.push({
            title: formatSuggestionBarText(item, 80),
            value: `history:${idx}`,
            description: idx === entry.index ? t("menu.selected") : t("menu.historyItem", { index: idx + 1 }),
            category: t("cat.history"),
          })
        })
      }

      const choice = await context.ui.dialog.select({
        title: "Prompt Predict",
        placeholder: t("dialog.menuPlaceholder"),
        options,
      })
      if (!choice) return

      if (choice === "send" && current) {
        await sendSuggestion(sessionID, current)
      } else if (choice === "edit" && current) {
        await editAndSend(sessionID, current)
      } else if (choice === "dismiss") {
        await dismissSuggestion(sessionID)
      } else if (choice === "reroll") {
        await triggerPredict(sessionID, { manual: true, forceDifferent: Boolean(current) })
      } else if (choice === "toggle") {
        await toggleEnabled()
      } else if (choice === "mode") {
        await toggleMode()
      } else if (choice === "language") {
        await pickSuggestionLanguage()
      } else if (choice === "uiLanguage") {
        await pickUiLanguage()
      } else if (choice.startsWith("history:")) {
        const idx = Number(choice.slice("history:".length))
        const picked = entry?.history[idx]
        if (typeof picked === "string" && picked.trim()) {
          updateState((draft) => {
            const target = ensureSession(draft, sessionID)
            target.index = idx
            target.dismissed = false
          })
          await editAndSend(sessionID, picked)
        }
      }
    }

    // Subscribe to live server RPC events.
    const stopSuggestion = rpc.events.on("suggestion", (event) => {
      applySnapshot(event.data as PendingSnapshot)
    })

    const stopStatus = rpc.events.on("status", (event) => {
      const data = event.data as { sessionID?: string; state?: string; error?: string | null }
      if (!data?.sessionID) return
      const sid = data.sessionID
      updateState((draft) => {
        const entry = ensureSession(draft, sid)
        entry.loading = data.state === "loading"
        if (data.state === "error") entry.error = data.error ?? "Prediction failed"
        else if (data.state === "ready" || data.state === "idle") entry.error = null
      })
    })

    const stopExecSucceeded = context.data.on("session.execution.succeeded", (event) => {
      const sid = event.data.sessionID
      if (sid && sid === currentSessionID() && state.enabled) {
        void syncPending(sid, true)
      }
    })

    const stopIdle = context.data.on("session.idle", (event) => {
      const sid = event.data.sessionID
      if (sid && sid === currentSessionID() && state.enabled) {
        void syncPending(sid, true)
      }
    })

    // Render the degraded suggestion bar right above the session composer.
    const removeSlot = context.ui.slot({
      append: "session.composer.top",
      render: (props) => {
        const sid = props.sessionID
        const entry = () => state.sessions[sid]
        const text = () => activeSuggestionFromState(entry(), state.enabled)
        const counter = () => {
          const current = entry()
          if (!current || current.history.length <= 1) return ""
          return ` (${current.index + 1}/${current.history.length})`
        }

        // Sync pending suggestion lazily once when this session's composer mounts.
        if (!state.sessions[sid] && !syncedSessions.has(sid)) {
          syncedSessions.add(sid)
          void syncPending(sid, true)
        }

        return (
          <Show when={state.enabled && (entry()?.loading || entry()?.error || text())}>
            <box
              flexDirection="row"
              paddingLeft={1}
              paddingRight={1}
              borderColor={context.theme.border.base}
              backgroundColor={context.theme.background.raised.base}
            >
              <Show when={entry()?.loading}>
                <text fg={context.theme.text.muted}>{t("bar.loading")}</text>
              </Show>
              <Show when={!entry()?.loading && !text() && entry()?.error}>
                <text fg={context.theme.text.muted}>
                  {t("bar.failed", { error: formatSuggestionBarText(entry()?.error ?? "", 48) })}
                </text>
              </Show>
              <Show when={!entry()?.loading && text()}>
                <text fg={context.theme.text.base}>
                  {`✦ ${formatSuggestionBarText(text() ?? "", 72)}${counter()}`}
                </text>
                <text fg={context.theme.text.muted}>{t("bar.hints")}</text>
              </Show>
            </box>
          </Show>
        )
      },
    })

    // Register global commands, slash command, and keyboard shortcuts.
    // Reading state.uiLanguage via t() keeps Command Palette labels reactive to UI language changes.
    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [
        {
          id: "prompt-predict.menu",
          title: t("cmd.menu"),
          description: t("cmd.menuDesc"),
          group: t("group.main"),
          palette: true,
          slash: { name: "predict", aliases: ["pp"] },
          run: () => openMenu(),
        },
        {
          id: "prompt-predict.send",
          title: t("cmd.send"),
          description: t("cmd.sendDesc"),
          group: t("group.main"),
          bind: "ctrl+y",
          palette: true,
          enabled: () => Boolean(currentSuggestion(currentSessionID())),
          run: (_input, event) => {
            const sid = currentSessionID()
            const text = currentSuggestion(sid)
            if (!sid || !text) return event ? false : undefined
            return sendSuggestion(sid, text)
          },
        },
        {
          id: "prompt-predict.edit",
          title: t("cmd.edit"),
          description: t("cmd.editDesc"),
          group: t("group.main"),
          palette: true,
          enabled: () => Boolean(currentSuggestion(currentSessionID())),
          run: () => {
            const sid = currentSessionID()
            const text = currentSuggestion(sid)
            if (!sid || !text) return
            return editAndSend(sid, text)
          },
        },
        {
          id: "prompt-predict.reroll",
          title: t("cmd.reroll"),
          description: t("cmd.rerollDesc"),
          group: t("group.main"),
          bind: "ctrl+alt+p",
          palette: true,
          enabled: () => Boolean(currentSessionID()) && state.enabled,
          run: (_input, event) => {
            const sid = currentSessionID()
            if (!sid || !state.enabled) return event ? false : undefined
            const hasCurrent = Boolean(currentSuggestion(sid))
            return triggerPredict(sid, { manual: true, forceDifferent: hasCurrent })
          },
        },
        {
          id: "prompt-predict.language",
          title: t("cmd.language"),
          group: t("group.main"),
          palette: true,
          run: () => pickSuggestionLanguage(),
        },
        {
          id: "prompt-predict.next",
          title: t("cmd.next"),
          group: t("group.main"),
          palette: true,
          enabled: () => {
            const sid = currentSessionID()
            const entry = sid ? state.sessions[sid] : undefined
            return Boolean(entry && !entry.dismissed && entry.history.length > 1)
          },
          run: () => {
            const sid = currentSessionID()
            if (sid) cycle(sid, 1)
          },
        },
        {
          id: "prompt-predict.prev",
          title: t("cmd.prev"),
          group: t("group.main"),
          palette: true,
          enabled: () => {
            const sid = currentSessionID()
            const entry = sid ? state.sessions[sid] : undefined
            return Boolean(entry && !entry.dismissed && entry.history.length > 1)
          },
          run: () => {
            const sid = currentSessionID()
            if (sid) cycle(sid, -1)
          },
        },
        {
          id: "prompt-predict.dismiss",
          title: t("cmd.dismiss"),
          group: t("group.main"),
          palette: true,
          enabled: () => Boolean(currentSuggestion(currentSessionID())),
          run: () => {
            const sid = currentSessionID()
            if (sid) return dismissSuggestion(sid)
          },
        },
        {
          id: "prompt-predict.toggle",
          title: t("cmd.toggle"),
          group: t("group.main"),
          palette: true,
          run: () => toggleEnabled(),
        },
      ],
    }))

    void loadSettings()
    const initialSid = currentSessionID()
    if (initialSid) void syncPending(initialSid, true)

    return () => {
      stopSuggestion()
      stopStatus()
      stopExecSucceeded()
      stopIdle()
      removeSlot()
    }
  },
})
