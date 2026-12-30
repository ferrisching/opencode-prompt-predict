// Pure helpers for the TUI suggestion bar, kept separate so Node unit tests
// can verify formatting, truncation, localization, and state transitions without OpenTUI.

const TUI_STRINGS = {
  en: {
    'bar.loading': '✦ Predicting next prompt…',
    'bar.failed': '✦ Predict failed: {{error}}  [/predict]',
    'bar.hints': '  [ctrl+y send · ctrl+alt+p reroll · /predict]',
    'toast.openSession': 'Open a session to view or trigger prompt suggestions.',
    'toast.enabled': 'Enabled',
    'toast.disabled': 'Disabled',
    'toast.mode': 'Mode: {{mode}}',
    'toast.language': 'Suggestion language: {{lang}}',
    'toast.uiLanguage': 'UI language: {{lang}}',
    'toast.invalidLanguage': 'Invalid BCP-47 language code: {{lang}}',
    'dialog.editDesc': 'Edit the predicted message and press Enter to send.',
    'dialog.editPlaceholder': 'Type your next message…',
    'dialog.menuPlaceholder': 'Choose an action or suggestion…',
    'dialog.langTitle': 'Suggestion language',
    'dialog.langPlaceholder': 'Search language or choose custom…',
    'dialog.customLangTitle': 'Custom language (BCP-47)',
    'dialog.customLangDesc': 'Enter any valid BCP-47 code such as zh-SG, en-GB, pt-BR, or auto.',
    'dialog.customLangPlaceholder': 'e.g. zh-SG, en-GB, pt-BR, auto',
    'dialog.uiLangTitle': 'Plugin UI language',
    'menu.send': 'Send suggestion',
    'menu.edit': 'Edit and send',
    'menu.editDesc': 'Open a prefilled prompt dialog before sending',
    'menu.dismiss': 'Dismiss suggestion',
    'menu.dismissDesc': 'Hide for the current turn',
    'menu.reroll': 'Generate another suggestion',
    'menu.predict': 'Predict next prompt',
    'menu.predictDesc': 'Call the server predictor for this session',
    'menu.disable': 'Disable predictions',
    'menu.enable': 'Enable predictions',
    'menu.mode': 'Switch mode (current: {{mode}})',
    'menu.modeDesc': 'Toggle between session context and stateless experimental mode',
    'menu.language': 'Suggestion language (current: {{lang}})',
    'menu.languageDesc': 'Auto-detect or pick from 70+ languages / custom BCP-47 code',
    'menu.uiLanguage': 'UI language (current: {{lang}})',
    'menu.uiLanguageDesc': 'Follow system locale or pin Chinese / English',
    'menu.customLang': 'Custom BCP-47 code…',
    'menu.customLangDesc': 'Enter any valid language tag such as zh-SG or en-GB',
    'menu.selected': 'Selected',
    'menu.historyItem': 'History #{{index}}',
    'cat.current': 'Current',
    'cat.actions': 'Actions',
    'cat.settings': 'Settings',
    'cat.history': 'History',
    'uiLang.auto': 'Auto',
    'uiLang.zh': '简体中文',
    'uiLang.en': 'English',
    'group.main': 'Prompt Predict',
    'cmd.menu': 'Prompt Predict menu',
    'cmd.menuDesc': 'Send, edit, reroll, browse history, or configure prompt suggestions',
    'cmd.send': 'Send predicted prompt',
    'cmd.sendDesc': 'Immediately submit the current prompt prediction',
    'cmd.edit': 'Edit and send predicted prompt',
    'cmd.editDesc': 'Open the current prediction in an editable prompt dialog',
    'cmd.reroll': 'Predict another next prompt',
    'cmd.rerollDesc': 'Generate a different prompt suggestion for the current session',
    'cmd.language': 'Set prediction language',
    'cmd.next': 'Next predicted prompt',
    'cmd.prev': 'Previous predicted prompt',
    'cmd.dismiss': 'Dismiss predicted prompt',
    'cmd.toggle': 'Toggle prompt predictions',
  },
  zh: {
    'bar.loading': '✦ 正在联想下一句话…',
    'bar.failed': '✦ 联想失败：{{error}}  [/predict]',
    'bar.hints': '  [ctrl+y 发送 · ctrl+alt+p 换一条 · /predict]',
    'toast.openSession': '请先打开一个会话再查看或触发联想。',
    'toast.enabled': '已启用',
    'toast.disabled': '已关闭',
    'toast.mode': '生成模式：{{mode}}',
    'toast.language': '建议语言：{{lang}}',
    'toast.uiLanguage': '界面语言：{{lang}}',
    'toast.invalidLanguage': '无效的 BCP-47 语言代码：{{lang}}',
    'dialog.editDesc': '可修改建议内容，按回车直接发送。',
    'dialog.editPlaceholder': '输入你的下一句话…',
    'dialog.menuPlaceholder': '选择操作或历史建议…',
    'dialog.langTitle': '建议语言',
    'dialog.langPlaceholder': '搜索语言或选择自定义代码…',
    'dialog.customLangTitle': '自定义语言代码（BCP-47）',
    'dialog.customLangDesc': '输入任意合法 BCP-47 代码，如 zh-SG、en-GB、pt-BR 或 auto。',
    'dialog.customLangPlaceholder': '例如 zh-SG、en-GB、pt-BR、auto',
    'dialog.uiLangTitle': '插件界面语言',
    'menu.send': '发送当前建议',
    'menu.edit': '编辑后发送',
    'menu.editDesc': '在预填对话框中修改后再发送',
    'menu.dismiss': '忽略当前建议',
    'menu.dismissDesc': '在本轮中隐藏',
    'menu.reroll': '换一条建议',
    'menu.predict': '预测下一句话',
    'menu.predictDesc': '为当前会话调用预测模型',
    'menu.disable': '关闭提示词联想',
    'menu.enable': '启用提示词联想',
    'menu.mode': '切换生成模式（当前：{{mode}}）',
    'menu.modeDesc': '在会话上下文模式与独立无状态模式间切换',
    'menu.language': '建议语言（当前：{{lang}}）',
    'menu.languageDesc': '自动检测，或从 70+ 语言 / 自定义 BCP-47 代码中选择',
    'menu.uiLanguage': '界面语言（当前：{{lang}}）',
    'menu.uiLanguageDesc': '跟随系统语言，或固定为中文 / English',
    'menu.customLang': '自定义 BCP-47 代码…',
    'menu.customLangDesc': '输入任意合法语言代码，如 zh-SG 或 en-GB',
    'menu.selected': '当前选中',
    'menu.historyItem': '历史 #{{index}}',
    'cat.current': '当前建议',
    'cat.actions': '操作',
    'cat.settings': '设置',
    'cat.history': '历史',
    'uiLang.auto': '自动',
    'uiLang.zh': '简体中文',
    'uiLang.en': 'English',
    'group.main': '提示词联想',
    'cmd.menu': '提示词联想菜单',
    'cmd.menuDesc': '发送、编辑、换一条、查看历史或配置提示词联想',
    'cmd.send': '发送当前建议',
    'cmd.sendDesc': '立即提交当前预测的下一句话',
    'cmd.edit': '编辑后发送建议',
    'cmd.editDesc': '在预填编辑框中修改当前建议后发送',
    'cmd.reroll': '换一条建议',
    'cmd.rerollDesc': '为当前会话重新生成一条不同的建议',
    'cmd.language': '设置建议语言',
    'cmd.next': '下一条建议',
    'cmd.prev': '上一条建议',
    'cmd.dismiss': '忽略当前建议',
    'cmd.toggle': '开关提示词联想',
  },
};

export function resolveUiLocale(uiLanguage = 'auto', envLocale = '') {
  if (uiLanguage === 'zh' || uiLanguage === 'en') return uiLanguage;
  const candidate = String(
    envLocale || (typeof process !== 'undefined' ? (process.env?.LC_ALL || process.env?.LC_MESSAGES || process.env?.LANG || '') : ''),
  ).trim().toLowerCase();
  return candidate.startsWith('zh') ? 'zh' : 'en';
}

export function makeTuiT(locale) {
  const lang = locale === 'zh' ? 'zh' : 'en';
  const dict = TUI_STRINGS[lang];
  return function t(key, vars) {
    let text = dict[key] ?? TUI_STRINGS.en[key] ?? key;
    if (vars) {
      text = text.replace(/\{\{(\w+)\}\}/g, (_m, k) => (vars[k] === undefined || vars[k] === null ? `{{${k}}}` : String(vars[k])));
    }
    return text;
  };
}

/**
 * Flatten a potentially multiline suggestion into one compact preview line
 * suitable for the `session.composer.top` bar.
 */
export function formatSuggestionBarText(suggestion, maxChars = 72) {
  const raw = String(suggestion ?? '').replace(/\r\n/g, '\n').trim();
  if (!raw) return '';
  const hasNewline = raw.includes('\n');
  const flat = hasNewline
    ? raw.split('\n').map((line) => line.trim()).filter(Boolean).join(' ↵ ')
    : raw.replace(/\s+/g, ' ');
  const cap = Math.max(12, Math.round(Number(maxChars) || 72));
  if (flat.length <= cap) return flat;
  return `${flat.slice(0, cap - 1).trimEnd()}…`;
}

export function cycleHistoryIndex(current, length, delta) {
  if (!Number.isFinite(length) || length <= 0) return 0;
  const idx = Number.isFinite(current) ? current : 0;
  return ((idx + delta) % length + length) % length;
}

export function activeSuggestionFromState(state, enabled = true) {
  if (!enabled || !state || state.dismissed) return null;
  const history = Array.isArray(state.history) ? state.history : [];
  if (history.length === 0) return null;
  const idx = Math.max(0, Math.min(history.length - 1, Number(state.index) || 0));
  const value = history[idx];
  return typeof value === 'string' && value.trim() ? value : null;
}

export function activeSessionFromRoute(route) {
  if (route && route.type === 'session' && typeof route.sessionID === 'string' && route.sessionID.trim()) {
    return route.sessionID;
  }
  return undefined;
}
