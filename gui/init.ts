import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

type PredictMode = "experimental" | "session"
type ReasoningEffort = "auto" | "off" | "minimal" | "low" | "default"
type UiLanguage = "auto" | "zh" | "en"

interface PredictSettings {
  enabled: boolean
  autoTrigger: boolean
  mode: PredictMode
  model: string
  reasoningEffort: ReasoningEffort
  language: string
  uiLanguage: UiLanguage
  maxMessages: number
  maxChars: number
  outputChars: number
  multiline: boolean
  dedupe: boolean
  timeoutMs: number
  historyLimit: number
}

interface PendingSnapshot {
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

interface PredictResult {
  ok: boolean
  sessionID: string
  round: string | null
  suggestion: string | null
  history: string[]
  model?: string | null
  language?: string | null
  mode?: string | null
  elapsedMs: number
  error?: string | null
  skipped?: boolean
}

interface ModelItem {
  key: string
  providerID: string
  id: string
  name: string
}

interface SessionState {
  sessionID: string
  round: string | null
  history: string[]
  index: number
  dismissed: boolean
  loading: boolean
  error: string | null
  model: string | null
  elapsedMs: number | null
}

const RPC_ID = "prompt-predict"

const DEFAULT_SETTINGS: PredictSettings = {
  enabled: true,
  autoTrigger: true,
  mode: "session",
  model: "auto",
  reasoningEffort: "auto",
  language: "auto",
  uiLanguage: "auto",
  maxMessages: 8,
  maxChars: 6000,
  outputChars: 80,
  multiline: true,
  dedupe: true,
  timeoutMs: 25000,
  historyLimit: 10,
}

// Keep aligned with src/predict-core.mjs; GUI folder runs standalone without importing ../src.
const SUGGESTION_LANGUAGES = [
  "zh", "zh-CN", "zh-TW", "zh-HK", "en", "ja", "ko", "ru", "fr", "de", "es", "pt", "it",
  "ar", "hi", "th", "vi", "tr", "nl", "pl", "uk", "sv", "da",
  "nb", "fi", "cs", "sk", "hu", "ro", "bg", "el", "he", "fa",
  "ur", "bn", "ta", "te", "ml", "kn", "gu", "mr", "pa", "id",
  "ms", "tl", "sw", "am", "sr", "hr", "sl", "et", "lv", "lt",
  "ka", "hy", "az", "kk", "uz", "mn", "ne", "si", "km", "lo",
  "my", "ca", "gl", "eu", "is", "ga", "cy", "af", "zu", "yo", "eo",
]

const LANGUAGE_CODE_RE = /^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/

// Fallback display names for Desktop's lightweight JS runtime where Intl.DisplayNames may be absent.
const LANGUAGE_LABELS: Record<string, { zh: string; en: string }> = {
  zh: { zh: "中文", en: "Chinese" },
  "zh-CN": { zh: "简体中文（中国）", en: "Simplified Chinese (China)" },
  "zh-SG": { zh: "简体中文（新加坡）", en: "Simplified Chinese (Singapore)" },
  "zh-TW": { zh: "繁體中文（台湾）", en: "Traditional Chinese (Taiwan)" },
  "zh-HK": { zh: "繁體中文（香港）", en: "Traditional Chinese (Hong Kong)" },
  en: { zh: "英语", en: "English" },
  "en-US": { zh: "英语（美国）", en: "English (US)" },
  "en-GB": { zh: "英语（英国）", en: "English (UK)" },
  ja: { zh: "日语", en: "Japanese" },
  ko: { zh: "韩语", en: "Korean" },
  ru: { zh: "俄语", en: "Russian" },
  fr: { zh: "法语", en: "French" },
  de: { zh: "德语", en: "German" },
  es: { zh: "西班牙语", en: "Spanish" },
  pt: { zh: "葡萄牙语", en: "Portuguese" },
  "pt-BR": { zh: "葡萄牙语（巴西）", en: "Portuguese (Brazil)" },
  it: { zh: "意大利语", en: "Italian" },
  ar: { zh: "阿拉伯语", en: "Arabic" },
  hi: { zh: "印地语", en: "Hindi" },
  th: { zh: "泰语", en: "Thai" },
  vi: { zh: "越南语", en: "Vietnamese" },
  tr: { zh: "土耳其语", en: "Turkish" },
  nl: { zh: "荷兰语", en: "Dutch" },
  pl: { zh: "波兰语", en: "Polish" },
  uk: { zh: "乌克兰语", en: "Ukrainian" },
  sv: { zh: "瑞典语", en: "Swedish" },
  da: { zh: "丹麦语", en: "Danish" },
  nb: { zh: "挪威语", en: "Norwegian Bokmål" },
  fi: { zh: "芬兰语", en: "Finnish" },
  cs: { zh: "捷克语", en: "Czech" },
  sk: { zh: "斯洛伐克语", en: "Slovak" },
  hu: { zh: "匈牙利语", en: "Hungarian" },
  ro: { zh: "罗马尼亚语", en: "Romanian" },
  bg: { zh: "保加利亚语", en: "Bulgarian" },
  el: { zh: "希腊语", en: "Greek" },
  he: { zh: "希伯来语", en: "Hebrew" },
  fa: { zh: "波斯语", en: "Persian" },
  ur: { zh: "乌尔都语", en: "Urdu" },
  bn: { zh: "孟加拉语", en: "Bengali" },
  ta: { zh: "泰米尔语", en: "Tamil" },
  te: { zh: "泰卢固语", en: "Telugu" },
  ml: { zh: "马拉雅拉姆语", en: "Malayalam" },
  kn: { zh: "卡纳达语", en: "Kannada" },
  gu: { zh: "古吉拉特语", en: "Gujarati" },
  mr: { zh: "马拉地语", en: "Marathi" },
  pa: { zh: "旁遮普语", en: "Punjabi" },
  id: { zh: "印度尼西亚语", en: "Indonesian" },
  ms: { zh: "马来语", en: "Malay" },
  tl: { zh: "他加禄语", en: "Tagalog" },
  sw: { zh: "斯瓦希里语", en: "Swahili" },
  am: { zh: "阿姆哈拉语", en: "Amharic" },
  sr: { zh: "塞尔维亚语", en: "Serbian" },
  hr: { zh: "克罗地亚语", en: "Croatian" },
  sl: { zh: "斯洛文尼亚语", en: "Slovenian" },
  et: { zh: "爱沙尼亚语", en: "Estonian" },
  lv: { zh: "拉脱维亚语", en: "Latvian" },
  lt: { zh: "立陶宛语", en: "Lithuanian" },
  ka: { zh: "格鲁吉亚语", en: "Georgian" },
  hy: { zh: "亚美尼亚语", en: "Armenian" },
  az: { zh: "阿塞拜疆语", en: "Azerbaijani" },
  kk: { zh: "哈萨克语", en: "Kazakh" },
  uz: { zh: "乌兹别克语", en: "Uzbek" },
  mn: { zh: "蒙古语", en: "Mongolian" },
  ne: { zh: "尼泊尔语", en: "Nepali" },
  si: { zh: "僧伽罗语", en: "Sinhala" },
  km: { zh: "高棉语", en: "Khmer" },
  lo: { zh: "老挝语", en: "Lao" },
  my: { zh: "缅甸语", en: "Burmese" },
  ca: { zh: "加泰罗尼亚语", en: "Catalan" },
  gl: { zh: "加利西亚语", en: "Galician" },
  eu: { zh: "巴斯克语", en: "Basque" },
  is: { zh: "冰岛语", en: "Icelandic" },
  ga: { zh: "爱尔兰语", en: "Irish" },
  cy: { zh: "威尔士语", en: "Welsh" },
  af: { zh: "南非荷兰语", en: "Afrikaans" },
  zu: { zh: "祖鲁语", en: "Zulu" },
  yo: { zh: "约鲁巴语", en: "Yoruba" },
  eo: { zh: "世界语", en: "Esperanto" },
}

function hasIntlDisplayNames(): boolean {
  try {
    return typeof Intl === "object" && Intl !== null && typeof Intl.DisplayNames === "function"
  } catch {
    return false
  }
}

function isSupportedLanguageCode(code: string): boolean {
  if (!LANGUAGE_CODE_RE.test(code)) return false
  if (SUGGESTION_LANGUAGES.includes(code) || Boolean(LANGUAGE_LABELS[code])) return true
  if (hasIntlDisplayNames()) {
    try {
      const name = new Intl.DisplayNames(["en"], { type: "language" }).of(code)
      return typeof name === "string" && name !== "" && name.toLowerCase() !== code.toLowerCase()
    } catch {
      return false
    }
  }
  // When Intl.DisplayNames is unavailable in the GUI runtime, accept syntactic BCP-47
  // and let the server (full Node ICU) perform authoritative validation.
  return true
}

function formatLanguageLabel(code: string, uiLocale: "zh" | "en"): string {
  const mapped = LANGUAGE_LABELS[code]
  if (mapped) {
    return `${mapped[uiLocale]} (${code})`
  }
  if (hasIntlDisplayNames()) {
    const displayLocale = uiLocale === "zh" ? "zh-CN" : "en"
    try {
      const name = new Intl.DisplayNames([displayLocale], { type: "language" }).of(code)
      if (typeof name === "string" && name && name.toLowerCase() !== code.toLowerCase()) {
        return `${name} (${code})`
      }
    } catch {
      // Fall back to raw BCP-47 code.
    }
  }
  return code
}

const UI_OVERRIDES: Record<"zh" | "en", Record<string, string>> = {
  en: {
    "title": "Prompt Predict",
    "description": "Suggests your next message inline in the composer after each assistant turn.",
    "pill.loading": "Predicting…",
    "pill.ready": "Suggestion",
    "pill.readyCount": "Suggestion {{index}}/{{total}}",
    "pill.error": "Predict failed",
    "pill.idle": "Predict",
    "pill.off": "Predict off",
    "action.accept": "Accept suggestion",
    "action.reroll": "Generate another suggestion",
    "action.dismiss": "Dismiss suggestion",
    "action.next": "Next suggestion",
    "action.prev": "Previous suggestion",
    "action.toggle": "Toggle suggestions",
    "action.settings": "Open Prompt Predict settings",
    "action.apply": "Apply",
    "settings.general": "General",
    "settings.enabled": "Enable prompt predictions",
    "settings.enabledDesc": "Show inline ghost-text predictions in the composer.",
    "settings.autoTrigger": "Predict automatically after each turn",
    "settings.autoTriggerDesc": "Generate a suggestion when the session finishes and goes idle.",
    "settings.multiline": "Allow multiline suggestions",
    "settings.multilineDesc": "Keep line breaks for lists or short code snippets.",
    "settings.dedupe": "Avoid repeating suggestions",
    "settings.dedupeDesc": "Retry once if a reroll returns the same suggestion.",
    "settings.modelGroup": "Model & Language",
    "settings.mode": "Generation mode",
    "settings.modeDesc": "Session mode reuses full context and credentials; Stateless avoids session cost.",
    "settings.modeExperimental": "Stateless (experimental.generate.text)",
    "settings.modeSession": "Session context (session.generate)",
    "settings.model": "Model",
    "settings.modelDesc": "Used in stateless mode. Auto picks the cheapest reasoning variant when available.",
    "settings.modelAuto": "Auto (default model)",
    "settings.effort": "Reasoning effort",
    "settings.effortDesc": "Auto picks off, minimal, or low when the model publishes variants.",
    "settings.effortAuto": "Auto (cheapest)",
    "settings.effortOff": "Off",
    "settings.effortMinimal": "Minimal",
    "settings.effortLow": "Low",
    "settings.effortDefault": "Model default",
    "settings.language": "Suggestion language",
    "settings.languageDesc": "Auto detects the language from recent user messages, or pick from 70+ languages.",
    "settings.customLanguage": "Custom language (BCP-47)",
    "settings.customLanguageDesc": "Enter any valid BCP-47 code such as zh-SG, en-GB, pt-BR, or auto.",
    "settings.customLanguagePlaceholder": "e.g. zh-SG, en-GB, pt-BR, auto",
    "settings.customLanguageInvalid": "Invalid or unrecognized BCP-47 language code.",
    "settings.uiLanguage": "Plugin UI language",
    "settings.uiLanguageDesc": "Follow the OpenCode app language or force Chinese / English.",
    "settings.uiLangAuto": "Follow app language",
    "settings.uiLangZh": "简体中文",
    "settings.uiLangEn": "English",
    "settings.langAuto": "Auto",
    "settings.tuningGroup": "Context & Limits",
    "settings.maxMessages": "Context messages",
    "settings.maxMessagesDesc": "Maximum recent user/assistant text turns sent to the predictor.",
    "settings.outputChars": "Output length budget (chars)",
    "settings.outputCharsDesc": "Soft character cap passed in the prompt.",
    "settings.timeoutSec": "Timeout (seconds)",
    "settings.timeoutSecDesc": "Maximum wait time before cancelling a prediction request.",
    "settings.historyLimit": "History size",
    "settings.historyLimitDesc": "Number of suggestions kept per turn for Up/Down cycling.",
    "settings.statusOffline": "Server offline — connect to a live OpenCode server to configure Prompt Predict.",
    "settings.statusLoading": "Loading settings…",
    "settings.statusSaveFailed": "Failed to save settings: {{error}}",
    "settings.shortcuts": "Shortcuts: Tab accept · Esc dismiss · ↑/↓ cycle · Mod+Shift+Space trigger/reroll",
  },
  zh: {
    "title": "提示词联想",
    "description": "每轮助手回复结束后，在输入框里以内联 ghost text 浮出下一句话建议。",
    "pill.loading": "联想中…",
    "pill.ready": "建议",
    "pill.readyCount": "建议 {{index}}/{{total}}",
    "pill.error": "联想失败",
    "pill.idle": "联想",
    "pill.off": "联想已关",
    "action.accept": "采纳建议",
    "action.reroll": "换一条建议",
    "action.dismiss": "忽略建议",
    "action.next": "下一条建议",
    "action.prev": "上一条建议",
    "action.toggle": "开关提示词联想",
    "action.settings": "打开提示词联想设置",
    "action.apply": "应用",
    "settings.general": "常规",
    "settings.enabled": "启用提示词联想",
    "settings.enabledDesc": "在输入框中以内联灰色 ghost text 显示建议。",
    "settings.autoTrigger": "每轮回复结束后自动联想",
    "settings.autoTriggerDesc": "当会话完成并进入空闲状态时自动生成建议。",
    "settings.multiline": "允许多行建议",
    "settings.multilineDesc": "遇到列表或短代码片段时保留换行与缩进。",
    "settings.dedupe": "避免重复建议",
    "settings.dedupeDesc": "换一条返回相同建议时自动重试一次。",
    "settings.modelGroup": "模型与语言",
    "settings.mode": "生成模式",
    "settings.modeDesc": "会话模式复用完整上下文与凭证；独立无状态模式不计入会话开销。",
    "settings.modeExperimental": "独立无状态（experimental.generate.text）",
    "settings.modeSession": "会话上下文（session.generate）",
    "settings.model": "模型",
    "settings.modelDesc": "独立模式下使用。默认会自动选择最省的思考档位。",
    "settings.modelAuto": "自动（跟随默认模型）",
    "settings.effort": "思考档位",
    "settings.effortDesc": "自动模式会在模型公布档位里按 off → minimal → low 优先选择。",
    "settings.effortAuto": "自动（最省）",
    "settings.effortOff": "关闭（off）",
    "settings.effortMinimal": "极简（minimal）",
    "settings.effortLow": "低（low）",
    "settings.effortDefault": "跟随模型默认",
    "settings.language": "建议语言",
    "settings.languageDesc": "自动模式按最近几条用户消息识别，也可从 70+ 种语言中指定。",
    "settings.customLanguage": "自定义语言代码（BCP-47）",
    "settings.customLanguageDesc": "支持任意合法 BCP-47 代码，如 zh-SG、en-GB、pt-BR 或 auto。",
    "settings.customLanguagePlaceholder": "例如 zh-SG、en-GB、pt-BR、auto",
    "settings.customLanguageInvalid": "无效或无法识别的 BCP-47 语言代码。",
    "settings.uiLanguage": "插件界面语言",
    "settings.uiLanguageDesc": "跟随 OpenCode 应用语言，或固定为简体中文 / English。",
    "settings.uiLangAuto": "跟随应用语言",
    "settings.uiLangZh": "简体中文",
    "settings.uiLangEn": "English",
    "settings.langAuto": "自动",
    "settings.tuningGroup": "上下文与上限",
    "settings.maxMessages": "上下文条数",
    "settings.maxMessagesDesc": "发送给预测模型的最近用户/助手纯文本消息数。",
    "settings.outputChars": "字数预算",
    "settings.outputCharsDesc": "写入提示词的软字数上限。",
    "settings.timeoutSec": "超时（秒）",
    "settings.timeoutSecDesc": "单次预测请求的最大等待时间。",
    "settings.historyLimit": "历史条数",
    "settings.historyLimitDesc": "每轮保留供 ↑/↓ 切换的历史建议条数。",
    "settings.statusOffline": "当前服务离线，连接到 OpenCode 服务后可配置提示词联想。",
    "settings.statusLoading": "正在加载设置…",
    "settings.statusSaveFailed": "保存设置失败：{{error}}",
    "settings.shortcuts": "快捷键：Tab 采纳 · Esc 忽略 · ↑/↓ 切换 · Mod+Shift+Space 触发/换一条",
  },
}

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const Sessions = ctx.GetService("Sessions")
  const Composer = ctx.GetService("Composer")
  const Layout = ctx.GetService("Layout")
  const I18n = ctx.GetService("I18n")

  const changed = ctx.CreateSignal()

  let settings: PredictSettings = { ...DEFAULT_SETTINGS }
  let settingsLoaded = false
  let settingsError: string | null = null
  let customLangError: string | null = null
  let models: ModelItem[] = []
  let defaultModel: string | null = null
  const customLangEditor = ctx.CreateEditor("")

  const states = new Map<string, SessionState>()
  const requestSeq = new Map<string, number>()

  function getOrCreateState(sessionID: string): SessionState {
    let st = states.get(sessionID)
    if (!st) {
      st = {
        sessionID,
        round: null,
        history: [],
        index: 0,
        dismissed: false,
        loading: false,
        error: null,
        model: null,
        elapsedMs: null,
      }
      states.set(sessionID, st)
    }
    return st
  }

  function activeSessionId(): string | null {
    const routed = Sessions.Routed()
    return routed && routed.id ? routed.id : null
  }

  function activeSuggestion(st: SessionState | null): string | null {
    if (!st || !settings.enabled || st.dismissed) return null
    if (st.history.length === 0) return null
    const idx = Math.max(0, Math.min(st.history.length - 1, st.index))
    const text = st.history[idx]
    return typeof text === "string" && text.trim() ? text : null
  }

  function syncGhost() {
    const sid = activeSessionId()
    if (!sid || !settings.enabled || !Composer.Active()) {
      Composer.ClearGhostText()
      return
    }
    const st = states.get(sid) ?? null
    const text = activeSuggestion(st)
    if (!text || !Composer.IsEmpty() || Composer.Composing() || Composer.Picker() !== null) {
      Composer.ClearGhostText()
      return
    }
    // Append a lightweight inline Tab hint; acceptCurrent() always reads raw text from state.
    Composer.SetGhostText(`${text}  Tab`, { kind: "suggestion" })
  }

  function notifyChange() {
    syncGhost()
    changed.Fire()
  }

  function applySnapshot(snap: PendingSnapshot) {
    if (!snap || !snap.sessionID) return
    const st = getOrCreateState(snap.sessionID)
    st.round = snap.round ?? null
    st.dismissed = snap.dismissed === true
    st.history = Array.isArray(snap.history) ? snap.history.filter((h) => typeof h === "string" && h.trim()) : []
    if (st.history.length === 0 && typeof snap.suggestion === "string" && snap.suggestion.trim()) {
      st.history = [snap.suggestion]
    } else if (typeof snap.suggestion === "string" && snap.suggestion.trim()) {
      const existingIdx = st.history.indexOf(snap.suggestion)
      if (existingIdx > 0) {
        st.index = existingIdx
      } else {
        st.index = 0
      }
    } else {
      st.index = 0
    }
    st.model = snap.model ?? st.model
    st.elapsedMs = typeof snap.elapsedMs === "number" ? snap.elapsedMs : st.elapsedMs
    st.loading = false
    st.error = null
    notifyChange()
  }

  function currentLocale(): "zh" | "en" {
    if (settings.uiLanguage === "zh" || settings.uiLanguage === "en") return settings.uiLanguage
    const sample = I18n.T("pill.ready")
    return sample === "建议" ? "zh" : "en"
  }

  function tr(key: string, vars?: Record<string, string | number>): string {
    if (settings.uiLanguage === "zh" || settings.uiLanguage === "en") {
      const dict = UI_OVERRIDES[settings.uiLanguage]
      let text = dict[key] ?? UI_OVERRIDES.en[key] ?? key
      if (vars) {
        text = text.replace(/\{\{(\w+)\}\}/g, (_m, k) => (vars[k] === undefined || vars[k] === null ? `{{${k}}}` : String(vars[k])))
      }
      return text
    }
    return I18n.T(key, vars)
  }

  function applyCustomLanguage(rawValue?: string) {
    const trimmed = (rawValue ?? customLangEditor.Text()).trim()
    if (!trimmed) {
      customLangError = null
      changed.Fire()
      return
    }
    if (trimmed === "auto" || isSupportedLanguageCode(trimmed)) {
      const prevLang = settings.language
      customLangError = null
      customLangEditor.SetText(trimmed === "auto" ? "" : trimmed)
      settings = { ...settings, language: trimmed }
      settingsError = null
      notifyChange()
      task.spawn(async () => {
        const res = await Server.RpcAsync(RPC_ID, "updateSettings", { language: trimmed })
        const data = res.ok ? unwrapRpc<Partial<PredictSettings>>(res.json) : null
        if (res.ok && data) {
          settings = { ...DEFAULT_SETTINGS, ...data }
          settingsLoaded = true
          if (data.language !== trimmed) {
            customLangError = tr("settings.customLanguageInvalid")
            customLangEditor.SetText(trimmed)
          } else {
            customLangError = null
            settingsError = null
          }
        } else {
          settings = { ...settings, language: prevLang }
          customLangEditor.SetText(prevLang === "auto" ? "" : prevLang)
          settingsError = res.error ?? "Failed to update settings"
        }
        notifyChange()
      })
      return
    }
    customLangError = tr("settings.customLanguageInvalid")
    changed.Fire()
  }

  function unwrapRpc<T>(raw: unknown): T | null {
    if (!raw || typeof raw !== "object") return null
    if ("output" in raw) return (raw as { output: T }).output
    return raw as T
  }

  function loadSettingsAndModels() {
    if (!Server.IsLive()) return
    task.spawn(async () => {
      const [settingsRes, modelsRes] = await Promise.all([
        Server.RpcAsync(RPC_ID, "getSettings", {}),
        Server.RpcAsync(RPC_ID, "getModels", {}),
      ])
      const sData = settingsRes.ok ? unwrapRpc<Partial<PredictSettings>>(settingsRes.json) : null
      if (settingsRes.ok && sData) {
        settings = { ...DEFAULT_SETTINGS, ...sData }
        settingsLoaded = true
        settingsError = null
        if (!customLangEditor.Focused()) {
          customLangEditor.SetText(settings.language === "auto" ? "" : settings.language)
        }
      } else {
        settingsError = settingsRes.error ?? "RPC unavailable"
      }
      const mData = modelsRes.ok ? unwrapRpc<{ models?: ModelItem[]; defaultModel?: string | null }>(modelsRes.json) : null
      if (modelsRes.ok && mData) {
        models = Array.isArray(mData.models) ? mData.models : []
        defaultModel = typeof mData.defaultModel === "string" ? mData.defaultModel : null
      }
      notifyChange()
    })
  }

  function patchSettings(patch: Partial<PredictSettings>) {
    const previous = { ...settings }
    settings = { ...settings, ...patch }
    settingsError = null
    notifyChange()
    task.spawn(async () => {
      const res = await Server.RpcAsync(RPC_ID, "updateSettings", patch)
      const data = res.ok ? unwrapRpc<Partial<PredictSettings>>(res.json) : null
      if (res.ok && data) {
        settings = { ...DEFAULT_SETTINGS, ...data }
        settingsLoaded = true
        settingsError = null
      } else {
        settings = previous
        settingsError = res.error ?? "Failed to update settings"
      }
      notifyChange()
    })
  }

  function fetchPending(sessionID: string, opts?: { autoPredictIfMissing?: boolean }) {
    if (!sessionID || !Server.IsLive()) return
    const seqAtStart = requestSeq.get(sessionID) ?? 0
    task.spawn(async () => {
      const res = await Server.RpcAsync(RPC_ID, "getPending", { sessionID })
      const data = res.ok ? unwrapRpc<PendingSnapshot>(res.json) : null
      if (!res.ok || !data) return
      // Do not overwrite an active or newer prediction request with a stale pending snapshot.
      const currentSeq = requestSeq.get(sessionID) ?? 0
      if (currentSeq !== seqAtStart || states.get(sessionID)?.loading) return
      applySnapshot(data)
      const st = states.get(sessionID)
      const hasSuggestion = Boolean(data.suggestion && data.suggestion.trim()) || (Array.isArray(data.history) && data.history.length > 0)
      if (
        opts?.autoPredictIfMissing &&
        settings.enabled &&
        settings.autoTrigger &&
        !data.dismissed &&
        !hasSuggestion &&
        !st?.loading
      ) {
        requestPrediction(sessionID, { manual: false, forceDifferent: false })
      }
    })
  }

  function requestPrediction(sessionID: string, opts: { manual: boolean; forceDifferent: boolean }) {
    if (!sessionID || !Server.IsLive() || !settings.enabled) return
    const st = getOrCreateState(sessionID)
    const avoid = opts.forceDifferent ? activeSuggestion(st) ?? st.history[0] : undefined
    const seq = (requestSeq.get(sessionID) ?? 0) + 1
    requestSeq.set(sessionID, seq)
    st.loading = true
    st.error = null
    if (opts.forceDifferent) st.dismissed = false
    notifyChange()

    task.spawn(async () => {
      const res = await Server.RpcAsync(RPC_ID, "predict", {
        sessionID,
        manual: opts.manual,
        forceDifferent: opts.forceDifferent,
        locale: currentLocale(),
        ...(avoid ? { avoid } : {}),
      })
      if (requestSeq.get(sessionID) !== seq) return
      if (!res.ok) {
        st.loading = false
        st.error = res.error ?? "Request failed"
        notifyChange()
        return
      }
      const data = unwrapRpc<PredictResult>(res.json)
      if (!data) {
        st.loading = false
        st.error = "Empty RPC response"
        notifyChange()
        return
      }
      if (!data.ok) {
        st.loading = false
        st.error = data.skipped ? null : (data.error ?? "Prediction failed")
        notifyChange()
        return
      }
      if (data.skipped && !data.suggestion && st.history.length > 0 && st.round === data.round) {
        st.loading = false
        notifyChange()
        return
      }
      st.round = data.round ?? st.round
      st.history = Array.isArray(data.history) ? data.history.filter((h) => typeof h === "string" && h.trim()) : st.history
      if (typeof data.suggestion === "string" && data.suggestion.trim()) {
        const idx = st.history.indexOf(data.suggestion)
        st.index = idx >= 0 ? idx : 0
        if (idx < 0) {
          st.history = [data.suggestion, ...st.history]
          st.index = 0
        }
        st.dismissed = false
      }
      st.model = data.model ?? st.model
      st.elapsedMs = data.elapsedMs
      st.loading = false
      st.error = null
      notifyChange()
    })
  }

  function acceptCurrent(): boolean {
    const sid = activeSessionId()
    if (!sid || !settings.enabled || !Composer.Active()) return false
    if (!Composer.IsEmpty() || Composer.Composing() || Composer.Picker() !== null) return false
    const st = states.get(sid) ?? null
    const text = activeSuggestion(st)
    if (!text) return false
    Composer.SetText(text)
    Composer.Focus()
    Composer.ClearGhostText()
    if (st) {
      st.dismissed = true
      task.spawn(async () => {
        await Server.RpcAsync(RPC_ID, "dismiss", {
          sessionID: sid,
          ...(st.round ? { round: st.round } : {}),
        })
      })
    }
    notifyChange()
    return true
  }

  function dismissCurrent(): boolean {
    const sid = activeSessionId()
    if (!sid || !Composer.Active()) return false
    if (!Composer.IsEmpty() || Composer.Composing() || Composer.Picker() !== null) return false
    const st = states.get(sid) ?? null
    if (!activeSuggestion(st)) return false
    if (st) {
      st.dismissed = true
      st.error = null
      task.spawn(async () => {
        await Server.RpcAsync(RPC_ID, "dismiss", {
          sessionID: sid,
          ...(st.round ? { round: st.round } : {}),
        })
      })
    }
    notifyChange()
    return true
  }

  function cycleHistory(delta: number): boolean {
    const sid = activeSessionId()
    if (!sid || !settings.enabled || !Composer.Active()) return false
    if (!Composer.IsEmpty() || Composer.Composing() || Composer.Picker() !== null) return false
    const st = states.get(sid) ?? null
    if (!st || st.dismissed || st.history.length < 2) return false
    const len = st.history.length
    st.index = (st.index + delta + len) % len
    notifyChange()
    return true
  }

  // Commands & keybindings
  ctx.AddCommand({
    id: "accept",
    title: I18n.T("action.accept"),
    bind: "tab",
    editable: true,
    hidden: true,
    requiresSession: true,
    run: () => (acceptCurrent() ? undefined : false),
  })

  ctx.AddCommand({
    id: "dismiss",
    title: I18n.T("action.dismiss"),
    bind: "escape",
    editable: true,
    hidden: true,
    requiresSession: true,
    run: () => (dismissCurrent() ? undefined : false),
  })

  ctx.AddCommand({
    id: "next",
    title: I18n.T("action.next"),
    bind: "down",
    editable: true,
    hidden: true,
    requiresSession: true,
    run: () => (cycleHistory(1) ? undefined : false),
  })

  ctx.AddCommand({
    id: "prev",
    title: I18n.T("action.prev"),
    bind: "up",
    editable: true,
    hidden: true,
    requiresSession: true,
    run: () => (cycleHistory(-1) ? undefined : false),
  })

  ctx.AddCommand({
    id: "reroll",
    title: I18n.T("action.reroll"),
    bind: "mod+shift+space",
    editable: true,
    requiresSession: true,
    run: () => {
      const sid = activeSessionId()
      if (!sid) return false
      requestPrediction(sid, { manual: true, forceDifferent: true })
      return undefined
    },
  })

  ctx.AddCommand({
    id: "toggle",
    title: I18n.T("action.toggle"),
    run: () => {
      patchSettings({ enabled: !settings.enabled })
    },
  })

  // Minimal composer toolbar button: keep only a single ↻ trigger/reroll icon.
  // Accept (Tab), dismiss (Esc), and history cycling (↑/↓) work via keyboard.
  ctx.AddSlot({
    id: "toolbar-actions",
    at: "composer.toolbar",
    render: (view, props) => {
      const sid = props.sessionId ?? activeSessionId()
      if (!sid) return null
      const st = states.get(sid) ?? null
      const text = activeSuggestion(st)
      const empty = Composer.IsEmpty()
      const versionKey = [
        sid,
        settings.enabled ? "1" : "0",
        settings.uiLanguage,
        empty ? "e" : "d",
        st?.loading ? "L" : "",
        st?.error ?? "",
        text ? "T" : "",
        changed.Version(),
      ].join(":")

      return view.Memo("toolbar", versionKey, () => {
        if (!settings.enabled) {
          return ui.iconButton({
            key: "pp-enable",
            icon: "prompt",
            size: "small",
            variant: "ghost",
            help: tr("action.toggle"),
            onPress: view.Handler(() => patchSettings({ enabled: true })),
          })
        }

        if (st?.loading) {
          return ui.button({
            key: "pp-loading",
            size: "small",
            variant: "ghost",
            loading: true,
            disabled: true,
          })
        }

        if (st?.error) {
          return ui.iconButton({
            key: "pp-error-retry",
            icon: "warning",
            color: "status-warning",
            size: "small",
            variant: "ghost",
            help: `${tr("pill.error")}: ${st.error.slice(0, 80)}`,
            onPress: view.Handler(() => requestPrediction(sid, { manual: true, forceDifferent: false })),
          })
        }

        return ui.iconButton({
          key: "pp-reroll",
          icon: "refresh",
          size: "small",
          variant: "ghost",
          help: tr("action.reroll"),
          keybind: "prompt-predict.reroll",
          onPress: view.Handler(() =>
            requestPrediction(sid, { manual: true, forceDifferent: Boolean(text && empty) }),
          ),
        })
      })
    },
  })

  // Settings page
  ctx.AddSettingsPage({
    id: "prompt-predict",
    title: I18n.T("title"),
    description: I18n.T("description"),
    icon: "prompt",
    render: (view) => {
      const live = Server.IsLive()
      const locale = currentLocale()
      const versionKey = [
        live ? "1" : "0",
        settingsLoaded ? "1" : "0",
        settingsError ?? "",
        customLangError ?? "",
        settings.uiLanguage,
        settings.language,
        customLangEditor.Version(),
        changed.Version(),
        models.length,
      ].join(":")
      return view.Memo("settings", versionKey, () => {
        if (!live) {
          return ui.col({ w: "full", pad: 16, gap: 12 }, [
            ui.text(tr("settings.statusOffline"), { color: "text-weak" }),
          ])
        }
        const modelOptions = [
          {
            value: "auto",
            label: defaultModel ? `${tr("settings.modelAuto")} · ${defaultModel}` : tr("settings.modelAuto"),
          },
          ...models.map((m) => ({ value: m.key, label: m.name === m.key ? m.key : `${m.name} (${m.key})` })),
        ]
        const languageCodes = [...SUGGESTION_LANGUAGES]
        if (settings.language && settings.language !== "auto" && !languageCodes.includes(settings.language)) {
          languageCodes.unshift(settings.language)
        }
        const languageOptions = [
          { value: "auto", label: tr("settings.langAuto") },
          ...languageCodes.map((code) => ({
            value: code,
            label: formatLanguageLabel(code, locale),
          })),
        ]
        const uiLanguageOptions = [
          { value: "auto", label: tr("settings.uiLangAuto") },
          { value: "zh", label: tr("settings.uiLangZh") },
          { value: "en", label: tr("settings.uiLangEn") },
        ]
        const modeOptions = [
          { value: "session", label: tr("settings.modeSession") },
          { value: "experimental", label: tr("settings.modeExperimental") },
        ]
        const effortOptions = [
          { value: "auto", label: tr("settings.effortAuto") },
          { value: "off", label: tr("settings.effortOff") },
          { value: "minimal", label: tr("settings.effortMinimal") },
          { value: "low", label: tr("settings.effortLow") },
          { value: "default", label: tr("settings.effortDefault") },
        ]

        return ui.col({ w: "full", gap: 16 }, [
          ui.text(tr("settings.shortcuts"), { size: 12, color: "text-weak" }),
          ...(settingsError ? [ui.text(tr("settings.statusSaveFailed", { error: settingsError }), { size: 12, color: "status-danger" })] : []),
          ...(settingsLoaded ? [] : [ui.text(tr("settings.statusLoading"), { size: 12, color: "text-weak" })]),

          ui.text(tr("settings.general"), { size: 13, weight: "semibold" }),
          ui.settingsList({}, [
            ui.settingsRow(
              { id: "enabled", title: tr("settings.enabled"), description: tr("settings.enabledDesc") },
              ui.switch({
                checked: settings.enabled,
                onChange: view.Handler((ev) => patchSettings({ enabled: ev.checked === true })),
              }),
            ),
            ui.settingsRow(
              { id: "autoTrigger", title: tr("settings.autoTrigger"), description: tr("settings.autoTriggerDesc") },
              ui.switch({
                checked: settings.autoTrigger,
                onChange: view.Handler((ev) => patchSettings({ autoTrigger: ev.checked === true })),
              }),
            ),
            ui.settingsRow(
              { id: "multiline", title: tr("settings.multiline"), description: tr("settings.multilineDesc") },
              ui.switch({
                checked: settings.multiline,
                onChange: view.Handler((ev) => patchSettings({ multiline: ev.checked === true })),
              }),
            ),
            ui.settingsRow(
              { id: "dedupe", title: tr("settings.dedupe"), description: tr("settings.dedupeDesc") },
              ui.switch({
                checked: settings.dedupe,
                onChange: view.Handler((ev) => patchSettings({ dedupe: ev.checked === true })),
              }),
            ),
            ui.settingsRow(
              { id: "uiLanguage", title: tr("settings.uiLanguage"), description: tr("settings.uiLanguageDesc") },
              ui.select({
                value: settings.uiLanguage,
                options: uiLanguageOptions,
                onChange: view.Handler((ev) => {
                  if (ev.value === "auto" || ev.value === "zh" || ev.value === "en") {
                    patchSettings({ uiLanguage: ev.value })
                  }
                }),
              }),
            ),
          ]),

          ui.text(tr("settings.modelGroup"), { size: 13, weight: "semibold" }),
          ui.settingsList({}, [
            ui.settingsRow(
              { id: "mode", title: tr("settings.mode"), description: tr("settings.modeDesc") },
              ui.select({
                value: settings.mode,
                options: modeOptions,
                onChange: view.Handler((ev) => {
                  if (ev.value === "experimental" || ev.value === "session") patchSettings({ mode: ev.value })
                }),
              }),
            ),
            ui.settingsRow(
              { id: "model", title: tr("settings.model"), description: tr("settings.modelDesc") },
              ui.select({
                value: settings.model,
                options: modelOptions,
                onChange: view.Handler((ev) => {
                  if (ev.value) patchSettings({ model: ev.value })
                }),
              }),
            ),
            ui.settingsRow(
              { id: "effort", title: tr("settings.effort"), description: tr("settings.effortDesc") },
              ui.select({
                value: settings.reasoningEffort,
                options: effortOptions,
                onChange: view.Handler((ev) => {
                  if (ev.value === "auto" || ev.value === "off" || ev.value === "minimal" || ev.value === "low" || ev.value === "default") {
                    patchSettings({ reasoningEffort: ev.value })
                  }
                }),
              }),
            ),
            ui.settingsRow(
              { id: "language", title: tr("settings.language"), description: tr("settings.languageDesc") },
              ui.select({
                value: settings.language,
                options: languageOptions,
                onChange: view.Handler((ev) => {
                  if (ev.value) {
                    customLangError = null
                    customLangEditor.SetText(ev.value === "auto" ? "" : ev.value)
                    patchSettings({ language: ev.value })
                  }
                }),
              }),
            ),
            ui.settingsRow(
              {
                id: "customLanguage",
                title: tr("settings.customLanguage"),
                description: customLangError ?? tr("settings.customLanguageDesc"),
              },
              ui.row({ gap: 6, align: "center" }, [
                ui.field({
                  key: "custom-lang-field",
                  editor: customLangEditor,
                  w: 160,
                  size: "small",
                  placeholder: tr("settings.customLanguagePlaceholder"),
                  invalid: Boolean(customLangError),
                  clearable: Boolean(customLangEditor.Text()),
                  onSubmit: view.Handler((ev) => applyCustomLanguage(ev.text)),
                }),
                ui.button({
                  key: "custom-lang-apply",
                  size: "small",
                  text: tr("action.apply"),
                  onPress: view.Handler(() => applyCustomLanguage()),
                }),
              ]),
            ),
          ]),

          ui.text(tr("settings.tuningGroup"), { size: 13, weight: "semibold" }),
          ui.settingsList({}, [
            ui.settingsRow(
              { id: "maxMessages", title: tr("settings.maxMessages"), description: tr("settings.maxMessagesDesc") },
              ui.slider({
                key: "maxMessages",
                value: settings.maxMessages,
                min: 2,
                max: 20,
                step: 1,
                showValue: true,
                onChange: view.Handler((ev) => {
                  if (ev.committed && typeof ev.numberValue === "number") {
                    patchSettings({ maxMessages: Math.round(ev.numberValue) })
                  }
                }),
              }),
            ),
            ui.settingsRow(
              { id: "outputChars", title: tr("settings.outputChars"), description: tr("settings.outputCharsDesc") },
              ui.slider({
                key: "outputChars",
                value: settings.outputChars,
                min: 20,
                max: 400,
                step: 10,
                showValue: true,
                onChange: view.Handler((ev) => {
                  if (ev.committed && typeof ev.numberValue === "number") {
                    patchSettings({ outputChars: Math.round(ev.numberValue) })
                  }
                }),
              }),
            ),
            ui.settingsRow(
              { id: "timeoutSec", title: tr("settings.timeoutSec"), description: tr("settings.timeoutSecDesc") },
              ui.slider({
                key: "timeoutSec",
                value: Math.round(settings.timeoutMs / 1000),
                min: 3,
                max: 60,
                step: 1,
                showValue: true,
                onChange: view.Handler((ev) => {
                  if (ev.committed && typeof ev.numberValue === "number") {
                    patchSettings({ timeoutMs: Math.round(ev.numberValue) * 1000 })
                  }
                }),
              }),
            ),
            ui.settingsRow(
              { id: "historyLimit", title: tr("settings.historyLimit"), description: tr("settings.historyLimitDesc") },
              ui.slider({
                key: "historyLimit",
                value: settings.historyLimit,
                min: 0,
                max: 50,
                step: 1,
                showValue: true,
                onChange: view.Handler((ev) => {
                  if (ev.committed && typeof ev.numberValue === "number") {
                    patchSettings({ historyLimit: Math.round(ev.numberValue) })
                  }
                }),
              }),
            ),
          ]),
        ])
      })
    },
  })

  // Event subscriptions
  Server.Connected.Connect((connected) => {
    if (connected) {
      loadSettingsAndModels()
      const sid = activeSessionId()
      if (sid) fetchPending(sid, { autoPredictIfMissing: true })
    }
  })

  Sessions.RoutedChanged.Connect((session) => {
    if (session && session.id) {
      fetchPending(session.id, { autoPredictIfMissing: true })
    }
    notifyChange()
  })

  const handleTurnDone = (event: { data?: { sessionID?: string } }) => {
    const sid = event?.data?.sessionID
    if (!sid || sid !== activeSessionId()) return
    if (!settings.enabled || !settings.autoTrigger) return
    fetchPending(sid, { autoPredictIfMissing: true })
  }

  Server.OnEvent("session.execution.succeeded").Connect(handleTurnDone)
  Server.OnEvent("session.idle").Connect(handleTurnDone)

  Composer.TextChanged.Connect(() => {
    syncGhost()
  })

  Composer.PickerChanged.Connect(() => {
    syncGhost()
  })

  Composer.Submitted.Connect(() => {
    const sid = activeSessionId()
    if (!sid) return
    const st = states.get(sid)
    if (st) {
      st.dismissed = true
      st.error = null
    }
    Composer.ClearGhostText()
    changed.Fire()
  })

  Server.OnEvent("rpc.prompt-predict.suggestion").Connect((event) => {
    const payload = event.data as PendingSnapshot | undefined
    if (payload && payload.sessionID) {
      applySnapshot(payload)
    }
  })

  Server.OnEvent("rpc.prompt-predict.status").Connect((event) => {
    const payload = event.data as { sessionID?: string; state?: string; error?: string | null } | undefined
    if (!payload || !payload.sessionID) return
    const st = getOrCreateState(payload.sessionID)
    st.loading = payload.state === "loading"
    if (payload.state === "error") st.error = payload.error ?? "Prediction failed"
    else if (payload.state === "ready" || payload.state === "idle") st.error = null
    notifyChange()
  })

  I18n.Changed.Connect(() => changed.Fire())

  // Initial load
  loadSettingsAndModels()
  const initialSid = activeSessionId()
  if (initialSid) fetchPending(initialSid, { autoPredictIfMissing: true })
})
