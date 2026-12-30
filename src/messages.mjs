/**
 * Server-side user-facing error messages (zh / en).
 * Kept aligned with dsh-prompt-predict's error wording.
 */

export const MESSAGES = {
  zh: {
    'err.disabled': '提示词联想已关闭',
    'err.missingSessionId': '缺少 sessionID',
    'err.sessionNotFound': 'Session 不存在',
    'err.noHistory': '没有可用于预测的会话文本',
    'err.noSuggestion': '模型未生成有效建议',
    'err.timeout': '预测超时（{seconds} 秒）',
    'err.callFailed': '模型调用失败：{detail}',
    'err.modelInvalid': '无效的模型配置，请使用 providerID/modelID',
  },
  en: {
    'err.disabled': 'Prompt prediction is turned off',
    'err.missingSessionId': 'Missing sessionID',
    'err.sessionNotFound': 'Session not found',
    'err.noHistory': 'No conversation text available for prediction',
    'err.noSuggestion': 'Model produced no usable suggestion',
    'err.timeout': 'Prediction timed out after {seconds}s',
    'err.callFailed': 'Model call failed: {detail}',
    'err.modelInvalid': 'Invalid model specification; use providerID/modelID',
  },
};

export function normalizeLocale(value) {
  const raw = Array.isArray(value) ? value[0] : value;
  const text = String(raw ?? '').trim().toLowerCase();
  if (text.startsWith('en')) return 'en';
  if (text.startsWith('zh')) return 'zh';
  return 'en';
}

export function makeT(locale) {
  const lang = normalizeLocale(locale);
  const dict = MESSAGES[lang] ?? MESSAGES.en;
  return function t(key, vars) {
    let text = dict[key] ?? MESSAGES.en[key] ?? MESSAGES.zh[key] ?? key;
    if (vars) {
      text = text.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k])));
    }
    return text;
  };
}
