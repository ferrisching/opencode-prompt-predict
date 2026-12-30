import { Plugin, Model, Provider } from "@opencode/plugin"
import type { Session } from "@opencode/schema/session"
import type { SessionMessage } from "@opencode/schema/session-message"
import { PromptPredictRpc, type PendingSnapshot, type PredictSettings } from "./rpc.ts"
import { makeT } from "./messages.mjs"
import {
  DEFAULT_SETTINGS,
  buildPredictionRequest,
  clampSettings,
  computeRoundKey,
  extractOpenCodeMessages,
  normalizeSuggestion,
  parseModelRef,
  sameSuggestion,
} from "./predict-core.mjs"

const SETTINGS_KEY = "settings"
const PENDING_KEY = "pending"
const MAX_PENDING_SESSIONS = 128
const AUTO_VARIANT_PRIORITY = ["off", "none", "minimal", "low", "min"] as const

type StoredPendingEntry = {
  round: string
  suggestion: string | null
  dismissed: boolean
  history: string[]
  model: string | null
  language: string | null
  mode: "experimental" | "session" | null
  elapsedMs: number | null
}

type GenerateHookOverride = {
  system: string
  tokenCap: number
  reasoningEffort: PredictSettings["reasoningEffort"]
  modelsByKey: Map<string, unknown>
  resolvedLabel: string | null
}

type ResolvedVariant = {
  id: string
  settings: Record<string, unknown> | null
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

function pushHistory(existing: string[], next: string, limit: number): string[] {
  if (limit <= 0) return []
  const cleaned = existing.filter((item) => item && item !== next && !sameSuggestion(item, next))
  return [next, ...cleaned].slice(0, limit)
}

function unwrapData<T>(value: unknown): T {
  if (value && typeof value === "object" && "data" in value) {
    return (value as { data: T }).data
  }
  return value as T
}

function modelKey(providerID: string, id: string): string {
  return `${providerID}/${id}`
}

function resolveCheapestVariant(
  modelInfo: unknown,
  reasoningEffort: PredictSettings["reasoningEffort"],
): ResolvedVariant | null {
  if (reasoningEffort === "default") return null
  if (!modelInfo || typeof modelInfo !== "object") return null
  const variantsRaw = (modelInfo as { variants?: unknown }).variants
  const variants: ResolvedVariant[] = []
  if (Array.isArray(variantsRaw)) {
    for (const item of variantsRaw) {
      if (typeof item === "string" && item.trim()) {
        variants.push({ id: item.trim(), settings: null })
      } else if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string") {
        const rawSettings = (item as { settings?: unknown }).settings
        const settings =
          rawSettings && typeof rawSettings === "object" && !Array.isArray(rawSettings)
            ? (rawSettings as Record<string, unknown>)
            : null
        variants.push({ id: (item as { id: string }).id.trim(), settings })
      }
    }
  } else if (variantsRaw && typeof variantsRaw === "object") {
    for (const [key, val] of Object.entries(variantsRaw as Record<string, unknown>)) {
      const settings =
        val && typeof val === "object" && !Array.isArray(val)
          ? (val as Record<string, unknown>)
          : null
      variants.push({ id: key, settings })
    }
  }
  if (variants.length === 0) return null
  const lowerMap = new Map(variants.map((v) => [v.id.toLowerCase(), v]))
  if (reasoningEffort !== "auto") {
    return lowerMap.get(reasoningEffort.toLowerCase()) ?? null
  }
  for (const preferred of AUTO_VARIANT_PRIORITY) {
    const found = lowerMap.get(preferred)
    if (found) return found
  }
  return null
}

function toSnapshot(sessionID: string, entry?: StoredPendingEntry | null): PendingSnapshot {
  if (!entry) {
    return {
      sessionID,
      round: null,
      suggestion: null,
      dismissed: false,
      history: [],
      model: null,
      language: null,
      mode: null,
      elapsedMs: null,
    }
  }
  return {
    sessionID,
    round: entry.round,
    suggestion: entry.dismissed ? null : entry.suggestion,
    dismissed: entry.dismissed,
    history: [...entry.history],
    model: entry.model,
    language: entry.language,
    mode: entry.mode,
    elapsedMs: entry.elapsedMs,
  }
}

export default Plugin.define({
  id: "prompt-predict",
  async setup(ctx) {
    const storedSettings = await ctx.storage.get(SETTINGS_KEY).catch(() => undefined)
    let settings: PredictSettings = clampSettings(
      { ...DEFAULT_SETTINGS, ...(typeof ctx.options === "object" && ctx.options ? ctx.options : {}), ...(storedSettings && typeof storedSettings === "object" ? storedSettings : {}) },
      DEFAULT_SETTINGS,
    ) as PredictSettings

    const pendingMap = new Map<string, StoredPendingEntry>()
    const storedPending = await ctx.storage.get(PENDING_KEY).catch(() => undefined)
    if (storedPending && typeof storedPending === "object" && !Array.isArray(storedPending)) {
      for (const [sid, value] of Object.entries(storedPending as Record<string, unknown>).slice(-MAX_PENDING_SESSIONS)) {
        if (!value || typeof value !== "object") continue
        const rec = value as Record<string, unknown>
        if (typeof rec.round !== "string") continue
        pendingMap.set(sid, {
          round: rec.round,
          suggestion: typeof rec.suggestion === "string" ? rec.suggestion : null,
          dismissed: rec.dismissed === true,
          history: Array.isArray(rec.history) ? rec.history.filter((h): h is string => typeof h === "string").slice(0, 50) : [],
          model: typeof rec.model === "string" ? rec.model : null,
          language: typeof rec.language === "string" ? rec.language : null,
          mode: rec.mode === "experimental" || rec.mode === "session" ? rec.mode : null,
          elapsedMs: typeof rec.elapsedMs === "number" ? rec.elapsedMs : null,
        })
      }
    }

    let persistPendingTimer: ReturnType<typeof setTimeout> | undefined
    const flushPending = async () => {
      if (persistPendingTimer) {
        clearTimeout(persistPendingTimer)
        persistPendingTimer = undefined
      }
      const obj: Record<string, StoredPendingEntry> = {}
      const entries = Array.from(pendingMap.entries()).slice(-MAX_PENDING_SESSIONS)
      for (const [sid, val] of entries) obj[sid] = val
      await ctx.storage.set(PENDING_KEY, obj).catch(() => {})
    }

    const schedulePersistPending = () => {
      if (persistPendingTimer) clearTimeout(persistPendingTimer)
      persistPendingTimer = setTimeout(() => {
        persistPendingTimer = undefined
        void flushPending()
      }, 250)
    }

    const savePendingEntry = (sessionID: string, entry: StoredPendingEntry) => {
      pendingMap.delete(sessionID)
      pendingMap.set(sessionID, entry)
      while (pendingMap.size > MAX_PENDING_SESSIONS) {
        const first = pendingMap.keys().next().value
        if (!first) break
        pendingMap.delete(first)
      }
      schedulePersistPending()
    }

    // Track in-flight predictions per session so concurrent triggers coalesce cleanly.
    const inFlight = new Map<string, number>()
    const runningAutoSeq = new Map<string, number>()
    // Track our own session.generate calls so the generate hook only mutates our requests.
    const activeGenerateOverrides = new Map<string, GenerateHookOverride>()

    const generateHookReg = await ctx.session.hook("generate", (event) => {
      const override = activeGenerateOverrides.get(event.sessionID)
      if (!override) return
      event.system = [{ type: "text", text: override.system }]
      event.options.maxTokens = override.tokenCap
      const ref = event.model
      const key = ref && typeof ref.providerID === "string" && typeof ref.id === "string"
        ? modelKey(ref.providerID, ref.id)
        : null
      const modelInfo = key ? override.modelsByKey.get(key) : undefined
      const variant = resolveCheapestVariant(modelInfo, override.reasoningEffort)
      if (variant) {
        if (variant.settings && Object.keys(variant.settings).length > 0) {
          Object.assign(event.options, variant.settings)
        } else {
          event.options.reasoningEffort = variant.id.toLowerCase() === "off" ? "none" : variant.id
        }
        override.resolvedLabel = key ? `${key}#${variant.id}` : variant.id
      } else if (key) {
        override.resolvedLabel = key
      }
    })

    const listAvailableModels = async () => {
      const [modelsResp, defaultResp] = await Promise.all([
        ctx.model.list().catch(() => []),
        ctx.model.default().catch(() => null),
      ])
      const list = unwrapData<Array<{ providerID: string; id: string; name?: string; variants?: unknown }>>(modelsResp) ?? []
      const def = unwrapData<{ providerID?: string; id?: string } | null>(defaultResp)
      const models = Array.isArray(list)
        ? list.map((m) => ({
            key: modelKey(String(m.providerID), String(m.id)),
            providerID: String(m.providerID),
            id: String(m.id),
            name: typeof m.name === "string" && m.name.trim() ? m.name.trim() : `${m.providerID}/${m.id}`,
            raw: m,
          }))
        : []
      const defaultModel = def && typeof def.providerID === "string" && typeof def.id === "string"
        ? modelKey(def.providerID, def.id)
        : null
      return { models, defaultModel }
    }

    const resolveTargetModel = async (explicitSpec: string) => {
      const { models, defaultModel } = await listAvailableModels()
      const parsed = parseModelRef(explicitSpec)
      const target = parsed ?? (defaultModel ? parseModelRef(defaultModel) : null)
      if (!target) return { ref: null, label: null }
      const info = models.find((m) => m.providerID === target.providerID && m.id === target.id)?.raw
      const variant = resolveCheapestVariant(info, settings.reasoningEffort)
      const ref: { providerID: string; id: string; variant?: string } = {
        providerID: target.providerID,
        id: target.id,
      }
      if (variant) ref.variant = variant.id
      return {
        ref,
        label: variant ? `${target.providerID}/${target.id}#${variant.id}` : `${target.providerID}/${target.id}`,
      }
    }

    let emitSuggestion: (payload: PendingSnapshot) => Promise<void> = async () => {}
    let emitStatus: (payload: { sessionID: string; state: "idle" | "loading" | "ready" | "error"; error?: string | null }) => Promise<void> = async () => {}

    const runPrediction = async (input: {
      sessionID: string
      avoid?: string
      forceDifferent?: boolean
      manual?: boolean
      locale?: string
      signal?: AbortSignal
    }) => {
      const startedAt = Date.now()
      const t = makeT(settings.uiLanguage === "auto" ? input.locale : settings.uiLanguage)
      const sessionID = input.sessionID.trim()
      if (!sessionID) {
        return { ok: false, sessionID: "", round: null, suggestion: null, history: [], elapsedMs: 0, error: t("err.missingSessionId"), skipped: true }
      }
      if (!settings.enabled) {
        return { ok: false, sessionID, round: null, suggestion: null, history: pendingMap.get(sessionID)?.history ?? [], elapsedMs: 0, error: t("err.disabled"), skipped: true }
      }
      if (!input.manual && runningAutoSeq.has(sessionID)) {
        const snap = toSnapshot(sessionID, pendingMap.get(sessionID))
        return {
          ok: true,
          sessionID,
          round: snap.round,
          suggestion: snap.suggestion,
          history: snap.history,
          model: snap.model ?? null,
          language: snap.language ?? null,
          mode: snap.mode ?? null,
          elapsedMs: 0,
          error: null,
          skipped: true,
        }
      }

      const seq = (inFlight.get(sessionID) ?? 0) + 1
      inFlight.set(sessionID, seq)
      if (!input.manual) runningAutoSeq.set(sessionID, seq)
      else runningAutoSeq.delete(sessionID)
      const isStale = () => inFlight.get(sessionID) !== seq || Boolean(input.signal?.aborted)

      await emitStatus({ sessionID, state: "loading", error: null }).catch(() => {})

      try {
        const rawMessages = await ctx.session.context({ sessionID: sessionID as Session.ID })
        const messages = (unwrapData<SessionMessage.Info[]>(rawMessages) ?? []) as SessionMessage.Info[]
        const round = computeRoundKey(messages)
        const existing = pendingMap.get(sessionID)
        const historyList = existing?.round === round ? [...existing.history] : []

        if (!input.manual && round && existing?.round === round && (existing.suggestion || existing.dismissed)) {
          const snap = toSnapshot(sessionID, existing)
          await emitStatus({ sessionID, state: existing.suggestion ? "ready" : "idle", error: null }).catch(() => {})
          return {
            ok: true,
            sessionID,
            round: snap.round,
            suggestion: snap.suggestion,
            history: snap.history,
            model: snap.model ?? null,
            language: snap.language ?? null,
            mode: snap.mode ?? null,
            elapsedMs: Date.now() - startedAt,
            error: null,
            skipped: true,
          }
        }

        const turns = extractOpenCodeMessages(messages, {
          maxMessages: settings.maxMessages,
          maxChars: settings.maxChars,
        })
        if (turns.length === 0) {
          await emitStatus({ sessionID, state: "idle", error: null }).catch(() => {})
          return { ok: false, sessionID, round, suggestion: null, history: historyList, elapsedMs: Date.now() - startedAt, error: t("err.noHistory"), skipped: true }
        }

        const sameRoundPrev = existing?.round === round ? existing.suggestion ?? undefined : undefined
        const prevSuggestion = input.avoid ?? (input.forceDifferent ? sameRoundPrev : existing?.suggestion ?? undefined)
        const req = buildPredictionRequest(turns, {
          language: settings.language,
          outputChars: settings.outputChars,
          multiline: settings.multiline,
          avoid: prevSuggestion,
          forceDifferent: Boolean(input.forceDifferent),
        })

        const callOnce = async (prompt: string, system: string) => {
          if (settings.mode === "session") {
            const { models } = await listAvailableModels()
            const modelsByKey = new Map<string, unknown>(models.map((m) => [m.key, m.raw]))
            const override: GenerateHookOverride = {
              system,
              tokenCap: req.tokenCap,
              reasoningEffort: settings.reasoningEffort,
              modelsByKey,
              resolvedLabel: null,
            }
            activeGenerateOverrides.set(sessionID, override)
            try {
              const res = await withTimeout(
                ctx.session.generate({ sessionID: sessionID as Session.ID, prompt }),
                settings.timeoutMs,
                t("err.timeout", { seconds: Math.round(settings.timeoutMs / 1000) }),
              )
              return {
                text: unwrapData<{ text?: string }>(res)?.text ?? (res as { text?: string })?.text ?? "",
                modelLabel: override.resolvedLabel ?? "session",
              }
            } finally {
              if (activeGenerateOverrides.get(sessionID) === override) {
                activeGenerateOverrides.delete(sessionID)
              }
            }
          }

          const resolved = await resolveTargetModel(settings.model)
          const genInput: {
            prompt: string
            model?: { providerID: string; id: string; variant?: string } | null
          } = {
            prompt: `${system}\n\n${prompt}`,
          }
          if (resolved.ref) {
            genInput.model = {
              providerID: Provider.ID.make(resolved.ref.providerID),
              id: Model.ID.make(resolved.ref.id),
              ...(resolved.ref.variant ? { variant: Model.VariantID.make(resolved.ref.variant) } : {}),
            }
          }
          const res = await withTimeout(
            ctx.experimental.generate.text(genInput),
            settings.timeoutMs,
            t("err.timeout", { seconds: Math.round(settings.timeoutMs / 1000) }),
          )
          return {
            text: unwrapData<{ text?: string }>(res)?.text ?? (res as { text?: string })?.text ?? "",
            modelLabel: resolved.label,
          }
        }

        const first = await callOnce(req.userPrompt, req.system)
        if (isStale()) {
          return { ok: false, sessionID, round, suggestion: null, history: historyList, elapsedMs: Date.now() - startedAt, error: null, skipped: true }
        }

        let suggestion = normalizeSuggestion(first.text, 400, settings.multiline)
        const modelLabel = first.modelLabel

        // Retry once when forced reroll / dedupe returns the exact same suggestion.
        if (suggestion && settings.dedupe && prevSuggestion && input.forceDifferent && sameSuggestion(suggestion, prevSuggestion)) {
          try {
            const retryReq = buildPredictionRequest(turns, {
              language: settings.language,
              outputChars: settings.outputChars,
              multiline: settings.multiline,
              avoid: prevSuggestion,
              forceDifferent: true,
            })
            const second = await callOnce(retryReq.userPrompt, retryReq.system)
            if (!isStale()) {
              const candidate = normalizeSuggestion(second.text, 400, settings.multiline)
              if (candidate) suggestion = candidate
            }
          } catch {
            // Keep first suggestion if dedupe retry fails or times out.
          }
        }

        if (!suggestion) {
          await emitStatus({ sessionID, state: "error", error: t("err.noSuggestion") }).catch(() => {})
          return { ok: false, sessionID, round, suggestion: null, history: historyList, model: modelLabel, language: req.resolvedLanguage, mode: settings.mode, elapsedMs: Date.now() - startedAt, error: t("err.noSuggestion"), skipped: false }
        }

        const nextHistory = pushHistory(historyList, suggestion, settings.historyLimit)
        const elapsedMs = Date.now() - startedAt
        const entry: StoredPendingEntry = {
          round: round ?? "oc-v1:unknown",
          suggestion,
          dismissed: false,
          history: nextHistory,
          model: modelLabel,
          language: req.resolvedLanguage,
          mode: settings.mode,
          elapsedMs,
        }
        savePendingEntry(sessionID, entry)

        const snap = toSnapshot(sessionID, entry)
        await emitSuggestion(snap).catch(() => {})
        await emitStatus({ sessionID, state: "ready", error: null }).catch(() => {})
        return {
          ok: true,
          sessionID,
          round: snap.round,
          suggestion: snap.suggestion,
          history: snap.history,
          model: snap.model ?? null,
          language: snap.language ?? null,
          mode: snap.mode ?? null,
          elapsedMs,
          error: null,
          skipped: false,
        }
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err)
        const message = detail.includes("timed out") || detail.includes("超时") ? detail : t("err.callFailed", { detail })
        if (!isStale()) {
          await emitStatus({ sessionID, state: "error", error: message }).catch(() => {})
        }
        return {
          ok: false,
          sessionID,
          round: null,
          suggestion: null,
          history: pendingMap.get(sessionID)?.history ?? [],
          model: null,
          language: null,
          mode: settings.mode,
          elapsedMs: Date.now() - startedAt,
          error: message,
          skipped: false,
        }
      } finally {
        if (runningAutoSeq.get(sessionID) === seq) {
          runningAutoSeq.delete(sessionID)
        }
      }
    }

    const rpcReg = await ctx.rpc.register(PromptPredictRpc, {
      getSettings: async () => ({ ...settings }),
      updateSettings: async (input) => {
        settings = clampSettings(input, settings) as PredictSettings
        await ctx.storage.set(SETTINGS_KEY, settings).catch(() => {})
        return { ...settings }
      },
      getModels: async () => {
        const { models, defaultModel } = await listAvailableModels()
        return {
          models: models.map(({ key, providerID, id, name }) => ({ key, providerID, id, name })),
          defaultModel,
        }
      },
      getPending: async (input) => {
        const { sessionID } = input as { sessionID: string }
        const entry = pendingMap.get(sessionID)
        if (!entry) return toSnapshot(sessionID, null)
        // Verify round matches current session transcript so stale suggestions are never restored.
        try {
          const rawMessages = await ctx.session.context({ sessionID: sessionID as Session.ID })
          const messages = (unwrapData<SessionMessage.Info[]>(rawMessages) ?? []) as SessionMessage.Info[]
          const round = computeRoundKey(messages)
          if (round && entry.round !== round) {
            return {
              sessionID,
              round,
              suggestion: null,
              dismissed: false,
              history: [],
              model: null,
              language: null,
              mode: null,
              elapsedMs: null,
            }
          }
        } catch {
          // If session context is temporarily unavailable, return cached entry.
        }
        return toSnapshot(sessionID, entry)
      },
      predict: async (input, context) => {
        const payload = input as { sessionID: string; avoid?: string; forceDifferent?: boolean; manual?: boolean; locale?: string }
        return await runPrediction({ ...payload, signal: context.signal })
      },
      dismiss: async (input) => {
        const { sessionID, round } = input as { sessionID: string; round?: string }
        const existing = pendingMap.get(sessionID)
        if (existing) {
          savePendingEntry(sessionID, {
            ...existing,
            round: round ?? existing.round,
            dismissed: true,
          })
        } else if (round) {
          savePendingEntry(sessionID, {
            round,
            suggestion: null,
            dismissed: true,
            history: [],
            model: null,
            language: null,
            mode: null,
            elapsedMs: null,
          })
        }
        await emitStatus({ sessionID, state: "idle", error: null }).catch(() => {})
        return {}
      },
    })

    emitSuggestion = async (payload) => {
      await rpcReg.events.emit("suggestion", payload)
    }
    emitStatus = async (payload) => {
      await rpcReg.events.emit("status", payload)
    }

    // Trigger automatic prediction when a session finishes a turn.
    // Listen to both the public event stream (stable across V2 releases) and experimental.idle;
    // location filtering + runningAuto + round-key dedup prevent duplicate generations.
    const triggerAuto = (sessionID: string, directory?: string) => {
      if (!settings.enabled || !settings.autoTrigger) return
      if (!sessionID) return
      if (directory && ctx.location?.directory && directory !== ctx.location.directory) return
      void runPrediction({
        sessionID,
        manual: false,
      })
    }

    const eventAbort = new AbortController()
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({
          types: ["session.execution.succeeded", "session.idle"],
          signal: eventAbort.signal,
        })) {
          const data = event.data as { sessionID?: string } | undefined
          if (!data?.sessionID) continue
          triggerAuto(data.sessionID, event.location?.directory)
        }
      } catch {
        // Subscription aborted on unload or unsupported event stream.
      }
    })()

    const idleHookReg = await ctx.session.hook("experimental.idle", (event) => {
      if (Array.isArray(event.background) && event.background.length > 0) return
      triggerAuto(event.sessionID, ctx.location?.directory)
    }).catch(() => undefined)

    return async () => {
      eventAbort.abort()
      await flushPending()
      activeGenerateOverrides.clear()
      await idleHookReg?.dispose().catch(() => {})
      await generateHookReg.dispose().catch(() => {})
      await rpcReg.dispose().catch(() => {})
    }
  },
})
