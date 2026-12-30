import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activeSessionFromRoute,
  activeSuggestionFromState,
  cycleHistoryIndex,
  formatSuggestionBarText,
  makeTuiT,
  resolveUiLocale,
} from '../src/tui-helpers.mjs';
import {
  SUGGESTION_LANGUAGES,
  buildPredictionRequest,
  charsToTokens,
  clampSettings,
  computeRoundKey,
  detectConversationLanguage,
  detectLanguage,
  extractOpenCodeMessages,
  formatLanguageLabel,
  normalizeSuggestion,
  parseModelRef,
  sameSuggestion,
  trimMessageText,
} from '../src/predict-core.mjs';

test('extractOpenCodeMessages keeps only plain user/assistant text', () => {
  const raw = [
    { id: 'm1', type: 'system', text: 'system prompt' },
    { id: 'm2', type: 'user', text: '帮我查一下测试失败原因' },
    { id: 'm3', type: 'synthetic', text: 'synthetic notice' },
    {
      id: 'm4',
      type: 'assistant',
      content: [
        { type: 'reasoning', text: 'internal reasoning' },
        { type: 'tool', id: 't1', name: 'shell', state: { status: 'completed' } },
        { type: 'text', text: '定位到 auth.test.ts 里的超时断言' },
      ],
    },
    { id: 'm5', type: 'idle' },
  ];

  const turns = extractOpenCodeMessages(raw);
  assert.equal(turns.length, 2);
  assert.deepEqual(turns[0], { id: 'm2', role: 'user', text: '帮我查一下测试失败原因' });
  assert.deepEqual(turns[1], { id: 'm4', role: 'assistant', text: '定位到 auth.test.ts 里的超时断言' });
});

test('extractOpenCodeMessages enforces maxMessages and maxChars budgets', () => {
  const raw = Array.from({ length: 12 }, (_, i) => ({
    id: `m${i + 1}`,
    type: i % 2 === 0 ? 'user' : 'assistant',
    ...(i % 2 === 0
      ? { text: `user message ${i + 1} ${'a'.repeat(500)}` }
      : { content: [{ type: 'text', text: `assistant message ${i + 1} ${'b'.repeat(500)}` }] }),
  }));

  const byCount = extractOpenCodeMessages(raw, { maxMessages: 4, maxChars: 10000 });
  assert.equal(byCount.length, 4);
  assert.equal(byCount[0].id, 'm9');

  const byChars = extractOpenCodeMessages(raw, { maxMessages: 12, maxChars: 1200 });
  assert.ok(byChars.length >= 1 && byChars.length < 4);
  assert.equal(byChars[byChars.length - 1].id, 'm12');
});

test('computeRoundKey advances on new user/assistant turns and ignores idle/switch events', () => {
  const base = [
    { id: 'm1', type: 'user', text: 'hi' },
    { id: 'm2', type: 'assistant', content: [{ type: 'text', text: 'hello' }] },
  ];
  const withNoise = [...base, { id: 'm3', type: 'idle' }, { id: 'm4', type: 'model-switched' }];
  assert.equal(computeRoundKey(base), 'oc-v1:2:m2');
  assert.equal(computeRoundKey(withNoise), 'oc-v1:2:m2');
  assert.notEqual(
    computeRoundKey([...withNoise, { id: 'm5', type: 'user', text: 'next' }]),
    'oc-v1:2:m2',
  );
  assert.equal(computeRoundKey([]), null);
});

test('detectLanguage and detectConversationLanguage vote by recent user turns', () => {
  assert.equal(detectLanguage('跑一下单元测试'), 'Chinese');
  assert.equal(detectLanguage('Run the unit tests'), 'English');
  const history = [
    { role: 'user', text: '帮我修复构建错误' },
    { role: 'assistant', text: 'Here is a long English compiler stack trace '.repeat(10) },
    { role: 'user', text: '再检查一下测试结果' },
  ];
  assert.equal(detectConversationLanguage(history), 'Chinese');
});

test('normalizeSuggestion strips labels, quotes, and fences while preserving structured multiline', () => {
  assert.equal(normalizeSuggestion('建议：“运行 npm test 确认一下”'), '运行 npm test 确认一下');
  assert.equal(normalizeSuggestion('Suggestion: "Run the smoke tests"'), 'Run the smoke tests');
  assert.equal(
    normalizeSuggestion('```ts\nconst a = 1\nconst b = 2\n```', 400, true),
    'const a = 1\nconst b = 2',
  );
  assert.equal(
    normalizeSuggestion('First line\nSecond line', 400, true),
    'First line Second line',
  );
});

test('buildPredictionRequest builds system, user, and combined prompts with avoid hint', () => {
  const req = buildPredictionRequest(
    [
      { role: 'user', text: '帮我实现 RPC' },
      { role: 'assistant', text: '已经写好 src/rpc.ts' },
    ],
    { language: 'zh-CN', outputChars: 60, multiline: false, avoid: '跑一下类型检查', forceDifferent: true },
  );
  assert.match(req.resolvedLanguage, /Simplified Chinese/);
  assert.match(req.system, /60 characters on one line/);
  assert.match(req.userPrompt, /<conversation>/);
  assert.match(req.userPrompt, /DIFFERENT suggestion/);
  assert.match(req.userPrompt, /跑一下类型检查/);
  assert.ok(req.combinedPrompt.includes(req.system));
  assert.ok(req.combinedPrompt.includes(req.userPrompt));
});

test('helpers handle token budget, trimming, dedupe comparison, model refs, and settings clamping', () => {
  assert.ok(charsToTokens(60, 'Chinese') >= 64);
  assert.ok(charsToTokens(60, 'English') <= 1024);

  const trimmed = trimMessageText('HEAD'.repeat(50) + 'TAIL'.repeat(50), 100);
  assert.ok(trimmed.length <= 100);
  assert.ok(trimmed.includes('[...trimmed...]'));

  assert.equal(sameSuggestion('运行 npm test!', '运行npm test。'), true);
  assert.equal(sameSuggestion('运行 npm test', '运行 npm run build'), false);

  assert.deepEqual(parseModelRef('openai/gpt-5-mini'), { providerID: 'openai', id: 'gpt-5-mini' });
  assert.equal(parseModelRef('auto'), null);
  assert.equal(parseModelRef('invalid-ref'), null);

  const clamped = clampSettings({ maxMessages: 999, timeoutMs: 100, outputChars: 5, mode: 'session', model: 'anthropic/claude-sonnet-4' });
  assert.equal(clamped.maxMessages, 20);
  assert.equal(clamped.timeoutMs, 3000);
  assert.equal(clamped.outputChars, 20);
  assert.equal(clamped.mode, 'session');
  assert.equal(clamped.model, 'anthropic/claude-sonnet-4');
});

test('tui helpers format suggestion bar text and manage selection state', () => {
  assert.equal(formatSuggestionBarText('line 1\nline 2\nline 3'), 'line 1 ↵ line 2 ↵ line 3');
  assert.equal(formatSuggestionBarText('a'.repeat(100), 20).length, 20);
  assert.ok(formatSuggestionBarText('a'.repeat(100), 20).endsWith('…'));

  assert.equal(cycleHistoryIndex(0, 3, -1), 2);
  assert.equal(cycleHistoryIndex(2, 3, 1), 0);
  assert.equal(cycleHistoryIndex(0, 0, 1), 0);

  assert.equal(activeSuggestionFromState({ history: ['first', 'second'], index: 1, dismissed: false }, true), 'second');
  assert.equal(activeSuggestionFromState({ history: ['first'], index: 0, dismissed: true }, true), null);
  assert.equal(activeSuggestionFromState({ history: ['first'], index: 0, dismissed: false }, false), null);

  assert.equal(activeSessionFromRoute({ type: 'session', sessionID: 'ses_123' }), 'ses_123');
  assert.equal(activeSessionFromRoute({ type: 'home' }), undefined);
});

test('language catalog, custom BCP-47 formatting, and UI locale switching work', () => {
  assert.ok(SUGGESTION_LANGUAGES.length > 50);
  assert.ok(SUGGESTION_LANGUAGES.includes('zh-CN'));
  assert.ok(SUGGESTION_LANGUAGES.includes('ja'));

  assert.equal(formatLanguageLabel('auto', 'zh'), '自动');
  assert.equal(formatLanguageLabel('auto', 'en'), 'Auto');
  assert.match(formatLanguageLabel('en', 'en'), /English/);
  assert.match(formatLanguageLabel('ja', 'zh'), /\(ja\)/);

  const clamped = clampSettings({ language: 'pt-BR', uiLanguage: 'zh' });
  assert.equal(clamped.language, 'pt-BR');
  assert.equal(clamped.uiLanguage, 'zh');
  const invalid = clampSettings({ language: 'not-a-lang!!', uiLanguage: 'fr' });
  assert.equal(invalid.language, 'auto');
  assert.equal(invalid.uiLanguage, 'auto');

  assert.equal(resolveUiLocale('zh', 'en_US.UTF-8'), 'zh');
  assert.equal(resolveUiLocale('en', 'zh_CN.UTF-8'), 'en');
  assert.equal(resolveUiLocale('auto', 'zh_CN.UTF-8'), 'zh');
  assert.equal(resolveUiLocale('auto', 'en_US.UTF-8'), 'en');

  const tZh = makeTuiT('zh');
  const tEn = makeTuiT('en');
  assert.match(tZh('toast.language', { lang: '日语 (ja)' }), /建议语言：日语 \(ja\)/);
  assert.match(tEn('toast.language', { lang: 'Japanese (ja)' }), /Suggestion language: Japanese \(ja\)/);
});
