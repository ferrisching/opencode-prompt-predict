import { Rpc } from "@opencode/plugin/rpc"

const settingsSchema = {
  type: "object",
  properties: {
    enabled: { type: "boolean" },
    autoTrigger: { type: "boolean" },
    mode: { type: "string", enum: ["experimental", "session"] },
    model: { type: "string" },
    reasoningEffort: { type: "string", enum: ["auto", "off", "minimal", "low", "default"] },
    language: { type: "string" },
    uiLanguage: { type: "string", enum: ["auto", "zh", "en"] },
    maxMessages: { type: "number" },
    maxChars: { type: "number" },
    outputChars: { type: "number" },
    multiline: { type: "boolean" },
    dedupe: { type: "boolean" },
    timeoutMs: { type: "number" },
    historyLimit: { type: "number" },
  },
  required: [
    "enabled",
    "autoTrigger",
    "mode",
    "model",
    "reasoningEffort",
    "language",
    "uiLanguage",
    "maxMessages",
    "maxChars",
    "outputChars",
    "multiline",
    "dedupe",
    "timeoutMs",
    "historyLimit",
  ],
  additionalProperties: false,
} as const

const pendingSchema = {
  type: "object",
  properties: {
    sessionID: { type: "string" },
    round: { type: ["string", "null"] },
    suggestion: { type: ["string", "null"] },
    dismissed: { type: "boolean" },
    history: {
      type: "array",
      items: { type: "string" },
    },
    model: { type: ["string", "null"] },
    language: { type: ["string", "null"] },
    mode: { type: ["string", "null"] },
    elapsedMs: { type: ["number", "null"] },
  },
  required: ["sessionID", "round", "suggestion", "dismissed", "history"],
  additionalProperties: false,
} as const

const emptyObject = {
  type: "object",
  additionalProperties: false,
} as const

export const PromptPredictRpc = Rpc.define({
  id: "prompt-predict",
  methods: {
    getSettings: {
      input: emptyObject,
      output: settingsSchema,
    },
    updateSettings: {
      input: {
        type: "object",
        properties: {
          enabled: { type: "boolean" },
          autoTrigger: { type: "boolean" },
          mode: { type: "string", enum: ["experimental", "session"] },
          model: { type: "string" },
          reasoningEffort: { type: "string", enum: ["auto", "off", "minimal", "low", "default"] },
          language: { type: "string" },
          uiLanguage: { type: "string", enum: ["auto", "zh", "en"] },
          maxMessages: { type: "number" },
          maxChars: { type: "number" },
          outputChars: { type: "number" },
          multiline: { type: "boolean" },
          dedupe: { type: "boolean" },
          timeoutMs: { type: "number" },
          historyLimit: { type: "number" },
        },
        additionalProperties: false,
      },
      output: settingsSchema,
    },
    getModels: {
      input: emptyObject,
      output: {
        type: "object",
        properties: {
          models: {
            type: "array",
            items: {
              type: "object",
              properties: {
                key: { type: "string" },
                providerID: { type: "string" },
                id: { type: "string" },
                name: { type: "string" },
              },
              required: ["key", "providerID", "id", "name"],
              additionalProperties: false,
            },
          },
          defaultModel: { type: ["string", "null"] },
        },
        required: ["models", "defaultModel"],
        additionalProperties: false,
      },
    },
    getPending: {
      input: {
        type: "object",
        properties: {
          sessionID: { type: "string" },
        },
        required: ["sessionID"],
        additionalProperties: false,
      },
      output: pendingSchema,
    },
    predict: {
      input: {
        type: "object",
        properties: {
          sessionID: { type: "string" },
          avoid: { type: "string" },
          forceDifferent: { type: "boolean" },
          manual: { type: "boolean" },
          locale: { type: "string" },
        },
        required: ["sessionID"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          sessionID: { type: "string" },
          round: { type: ["string", "null"] },
          suggestion: { type: ["string", "null"] },
          history: {
            type: "array",
            items: { type: "string" },
          },
          model: { type: ["string", "null"] },
          language: { type: ["string", "null"] },
          mode: { type: ["string", "null"] },
          elapsedMs: { type: "number" },
          error: { type: ["string", "null"] },
          skipped: { type: "boolean" },
        },
        required: ["ok", "sessionID", "round", "suggestion", "history", "elapsedMs"],
        additionalProperties: false,
      },
    },
    dismiss: {
      input: {
        type: "object",
        properties: {
          sessionID: { type: "string" },
          round: { type: "string" },
        },
        required: ["sessionID"],
        additionalProperties: false,
      },
      output: emptyObject,
    },
  },
  events: {
    suggestion: {
      schema: pendingSchema,
    },
    status: {
      schema: {
        type: "object",
        properties: {
          sessionID: { type: "string" },
          state: { type: "string", enum: ["idle", "loading", "ready", "error"] },
          error: { type: ["string", "null"] },
        },
        required: ["sessionID", "state"],
        additionalProperties: false,
      },
    },
  },
})

export type PredictSettings = {
  enabled: boolean
  autoTrigger: boolean
  mode: "experimental" | "session"
  model: string
  reasoningEffort: "auto" | "off" | "minimal" | "low" | "default"
  language: string
  uiLanguage: "auto" | "zh" | "en"
  maxMessages: number
  maxChars: number
  outputChars: number
  multiline: boolean
  dedupe: boolean
  timeoutMs: number
  historyLimit: number
}

export type PendingSnapshot = {
  sessionID: string
  round: string | null
  suggestion: string | null
  dismissed: boolean
  history: string[]
  model?: string | null
  language?: string | null
  mode?: string | null
  elapsedMs?: number | null
}
