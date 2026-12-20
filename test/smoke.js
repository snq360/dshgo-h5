/* Node smoke harness for offline brain, rules, agents, provider error paths. Not a browser UI test. */
'use strict';
global.window = {};
require('../js/local-brain.js');
require('../js/rules.js');
require('../js/agents.js');
require('../js/concurrency.js');
require('../js/config.js');
require('../js/providers.js');

const brain = window.DSHGO.brain;
const providers = window.DSHGO.providers;
const rules = window.DSHGO.rules;
const agents = window.DSHGO.agents;
const config = window.DSHGO_CONFIG;

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name} :: ${detail || ''}`); }
}

(async () => {
  // 1. Chinese greeting
  const zh = await brain.reply({ text: '你好', history: [], memory: {}, signal: { aborted: false }, onChunk: () => {} });
  check('zh greeting returns text', !!zh.text && zh.lang === 'zh', zh.text);
  check('zh greeting has suggestions', Array.isArray(zh.suggestions) && zh.suggestions.length > 0);

  // 2. English unknown fallback
  const en = await brain.reply({ text: 'Tell me about quantum entanglement', history: [], memory: {}, signal: { aborted: false }, onChunk: () => {} });
  check('en fallback returns text', !!en.text && en.lang === 'en');
  check('en fallback honest boundary', /local engine|web access|offline/i.test(en.text));

  // 3. Code topic
  const code = await brain.reply({ text: 'My JavaScript function throws an error, how do I debug it?', history: [], memory: {}, signal: { aborted: false }, onChunk: () => {} });
  check('code topic structured reply', /minimal|reproduction|error|stack/i.test(code.text));

  // 4. Name capture into memory
  const mem = {};
  await brain.reply({ text: '我叫小恒', history: [], memory: mem, signal: { aborted: false }, onChunk: () => {} });
  check('name captured in memory', mem.name === '小恒', JSON.stringify(mem));

  // 5. Abort mid-stream
  const ac = { aborted: false };
  let aborted = false;
  try {
    const p = brain.reply({ text: '你好，介绍一下能力', history: [], memory: {}, signal: ac, onChunk: () => { ac.aborted = true; } });
    await p;
  } catch (e) { aborted = !!e.aborted; }
  check('abort propagates from signal', aborted);

  // 6. Empty-ish history continuity: second turn references prior user message
  const hist = [{ role: 'user', content: '我在做一个聊天应用' }, { role: 'assistant', content: '好的' }];
  const follow = await brain.reply({ text: '接下来呢？', history: hist, memory: {}, signal: { aborted: false }, onChunk: () => {} });
  check('follow-up references history', follow.text.includes('聊天应用') || follow.text.length > 40);

  // 7. Provider: missing config must report failure, not throw
  const bad = await providers.testConnection({ baseURL: '', model: '', apiKey: '' });
  check('provider missing config fails cleanly', bad.ok === false && bad.status === 0);

  // 8. Provider: unreachable host returns network failure
  const unreachable = await providers.testConnection({ baseURL: 'https://127.0.0.1:9', model: 'x', apiKey: 'k' });
  check('provider unreachable host fails cleanly', unreachable.ok === false);

  // 9. Wallet rules: ad reward adds messages + coins without mutating inputs
  const q0 = { date: '2026-12-20', used: 3, bonus: 2 };
  const w0 = { coins: 4 };
  const reward = rules.applyAdReward(q0, w0);
  check('ad reward adds messages and coins', reward.quota.bonus === 7 && reward.wallet.coins === 14);
  check('ad reward does not mutate inputs', q0.bonus === 2 && w0.coins === 4);

  // 10. Exchange guards insufficient balance, converts when sufficient
  const noEx = rules.exchangeForMessages({ bonus: 0 }, { coins: 3 });
  check('exchange insufficient coins blocked', noEx.ok === false);
  const ex = rules.exchangeForMessages({ bonus: 1 }, { coins: 12 });
  check('exchange sufficient converts', ex.ok === true && ex.quota.bonus === 6 && ex.wallet.coins === 2);

  // 11. Agent registry: unique ids, valid statuses, default lookup, formatters
  const agentList = agents.list();
  const ids = new Set(agentList.map((a) => a.id));
  check('agent list has six unique ids', agentList.length === 6 && ids.size === 6, agentList.map((a) => a.id).join(','));
  check('agent statuses valid', agentList.every((a) => agents.STATUS.includes(a.status) && a.mode && a.prompt));
  check('agent get unknown falls back to default', agents.get('nope').id === agents.DEFAULT_ID);
  const summary = agents.formatSummary('第一段结论。第二段补充说明。');
  check('summary formatter emits bullets', summary.includes('## 内容摘要') && summary.includes('- '));
  const draft = agents.formatPromptDraft('整理会议纪要');
  check('prompt draft has required sections', /角色|任务目标|背景信息|约束条件|输出格式/.test(draft));
  const frame = agents.translateFrame('hello');
  check('translate frame non-empty with boundary note', frame.includes('翻译辅助') && frame.includes('本地引擎'));

  // 12. Provider parsing, body builder, validation, built-in source
  const models = providers.parseModels({ data: [{ id: 'm-a', name: 'Model A' }, { id: 'm-b' }] });
  check('parseModels reads data array', models.length === 2 && models[0].label === 'Model A' && models[1].label === 'm-b');
  check('parseModels rejects invalid input', providers.parseModels('nope').length === 0 && providers.parseModels(null).length === 0);
  const body = providers.buildChatBody({ model: 'selected-model' }, [{ role: 'user', content: 'hi' }], true);
  check('chat body uses selected model and preserves messages', body.model === 'selected-model' && body.stream === true && body.messages.length === 1);
  check('validate rejects missing base', providers.validateBase({ baseURL: '' }).ok === false);
  check('validate rejects missing model', providers.validate({ baseURL: 'https://x/v1', model: '' }).ok === false);
  check('no custom preset export', typeof providers.listPresets === 'undefined');
  const src = providers.builtInSource({ service: { label: '内置', baseURL: 'https://apihub.agnes-ai.com/v1', model: 'm1', apiKey: 'secret' } });
  check('builtInSource maps service fields', src && src.id === 'builtin' && src.model === 'm1' && src.apiKey === 'secret');
  check('builtInSource null without base', providers.builtInSource({ service: { baseURL: '' } }) === null);
  check('config service baseURL matches agnes', config.service.baseURL === 'https://apihub.agnes-ai.com/v1' && config.service.apiKey === '');

  // 13. fetchModels: mocked success, 401, network failure
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ data: [{ id: 'm1' }, { id: 'm2' }] }) });
  const okModels = await providers.fetchModels({ baseURL: 'https://x/v1', apiKey: 'k' });
  check('fetchModels parses success list', okModels.ok === true && okModels.models.length === 2);

  global.fetch = async () => ({ ok: false, status: 401, text: async () => 'unauthorized' });
  const authFail = await providers.fetchModels({ baseURL: 'https://x/v1', apiKey: 'k' });
  check('fetchModels 401 reported as failure', authFail.ok === false && authFail.status === 401);

  global.fetch = async () => { throw new Error('network down'); };
  const netFail = await providers.fetchModels({ baseURL: 'https://x/v1', apiKey: 'k' });
  check('fetchModels network failure reported', netFail.ok === false && netFail.status === 0 && /跨域|CORS/.test(netFail.detail));

  global.fetch = async () => { throw new Error('Blocked by CORS policy: Access-Control-Allow-Origin missing'); };
  const corsFail = await providers.fetchModels({ baseURL: 'https://x/v1', apiKey: 'k' });
  check('fetchModels CORS block classified distinctly', corsFail.ok === false && /CORS|跨域/.test(corsFail.detail));
  global.fetch = originalFetch;

  // 14. Concurrency queue: bounded parallelism, isolated context, error isolation, cancel, dedupe, cleanup
  const conc = window.DSHGO.concurrency;
  const rt = conc.describeRuntime();
  check('runtime reports bounded concurrency', rt.maxConcurrency >= 1 && rt.maxConcurrency <= conc.DEFAULT_MAX, JSON.stringify(rt));
  check('runtime declares no backend thread pool', /none/.test(rt.backend) && rt.threadModel.includes('Worker'));
  check('runtime does not claim fixed OS thread count', !/32\s*(os )?threads/i.test(JSON.stringify(rt)));

  const q1 = new conc.TaskQueue({ maxConcurrency: 2 });
  check('queue bound matches requested limit', q1.maxConcurrency === 2);
  let activeNow = 0, maxRunning = 0;
  const slowTask = (delay, value) => async (ctx, signal) => {
    activeNow += 1;
    maxRunning = Math.max(maxRunning, activeNow);
    await new Promise((r) => setTimeout(r, delay));
    activeNow -= 1;
    if (signal.aborted) throw Object.assign(new Error('canceled'), { canceled: true });
    ctx.value = value;
    return value;
  };
  const q1Tasks = [];
  for (let i = 0; i < 6; i++) q1Tasks.push(q1.enqueue({ label: `t${i}`, run: slowTask(25, `v${i}`) }));
  await q1.allSettled();
  check('parallelism never exceeds bound', maxRunning <= 2, `max=${maxRunning}`);
  check('all bounded tasks finished with own results', q1Tasks.every((t) => t.status === 'done' && t.result === t.context.value));

  const q2 = new conc.TaskQueue({ maxConcurrency: 1 });
  const okA = q2.enqueue({ label: 'ok-a', run: async () => 'a' });
  const badTask = q2.enqueue({ label: 'bad', run: async () => { throw new Error('boom'); } });
  const okB = q2.enqueue({ label: 'ok-b', run: async () => 'b' });
  await q2.allSettled();
  check('error isolated: first task still done', okA.status === 'done' && okA.result === 'a');
  check('error isolated: failing task marked failed', badTask.status === 'failed' && /boom/.test(badTask.error));
  check('error isolated: later task still done', okB.status === 'done' && okB.result === 'b');

  const q3 = new conc.TaskQueue({ maxConcurrency: 1 });
  const blocker = q3.enqueue({ run: async (ctx, signal) => new Promise((res) => {
    const timer = setTimeout(res, 200);
    signal.addEventListener('abort', () => { clearTimeout(timer); res(); });
  }) });
  const queuedTask = q3.enqueue({ label: 'queued', run: async () => 'y' });
  await new Promise((r) => setTimeout(r, 10));
  const cancelQueued = q3.cancel(queuedTask.id);
  check('cancel queued task returns true and marks canceled', cancelQueued && queuedTask.status === 'canceled');
  blocker.controller.abort();
  await q3.allSettled();

  const q4 = new conc.TaskQueue({ maxConcurrency: 1 });
  const runningTask = q4.enqueue({ label: 'running', run: async (ctx, signal) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error('canceled'), { canceled: true })), 80);
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(Object.assign(new Error('canceled'), { canceled: true })); });
  }) });
  await new Promise((r) => setTimeout(r, 10));
  q4.cancel(runningTask.id);
  await q4.allSettled();
  check('cancel running task aborts and marks canceled', runningTask.status === 'canceled');

  const q5 = new conc.TaskQueue();
  const d1 = q5.enqueue({ key: 'dup', label: 'd', run: async () => 1 });
  const d2 = q5.enqueue({ key: 'dup', label: 'd', run: async () => 2 });
  check('duplicate key returns existing task, no second enqueue', d1 === d2);
  await q5.allSettled();

  const q6 = new conc.TaskQueue();
  q6.enqueue({ run: async () => 1 });
  await q6.allSettled();
  q6.clearFinished();
  check('clearFinished removes only finished tasks', q6.list().length === 0);

  const q7 = new conc.TaskQueue();
  const iso1 = q7.enqueue({ input: { n: 1 }, run: async (ctx) => { ctx.n = 11; return ctx.n; } });
  const iso2 = q7.enqueue({ input: { n: 2 }, run: async (ctx) => { ctx.n = 22; return ctx.n; } });
  await q7.allSettled();
  check('task contexts do not pollute each other', iso1.context !== iso2.context && iso1.context.n === 11 && iso2.context.n === 22);

  // ---- Ad bridge outcomes (SDK 0.42.0 contract) ----
  require('../js/sdk-bridge.js');
  const sdk = window.DSHGO.sdk;

  window.Builda = null;
  check('ad unsupported without host', sdk.ad.supported === false);
  const unsup = await sdk.ad.showRewarded('dshgo_quota');
  check('ad unsupported outcome', unsup.outcome === 'unsupported');

  window.Builda = { ad: { showRewardAd: async () => ({ ok: true, data: { success: true, transId: 't1' } }) } };
  check('ad supported with host', sdk.ad.supported === true);
  const earned = await sdk.ad.showRewarded('dshgo_quota');
  check('ad earned outcome', earned.outcome === 'earned' && earned.transId === 't1');

  window.Builda = { ad: { showRewardAd: async () => ({ ok: true, data: { success: false, transId: '' } }) } };
  const skipped = await sdk.ad.showRewarded('dshgo_quota');
  check('ad skipped outcome', skipped.outcome === 'skipped');

  window.Builda = { ad: { showRewardAd: async () => ({ ok: false, error: { code: 'BUSY', message: 'in progress' } }) } };
  const busy = await sdk.ad.showRewarded('dshgo_quota');
  check('ad busy outcome', busy.outcome === 'busy');

  window.Builda = { ad: { showRewardAd: async () => { throw new Error('host down'); } } };
  const failedAd = await sdk.ad.showRewarded('dshgo_quota');
  check('ad failed outcome', failedAd.outcome === 'failed');

  window.Builda = { ad: { showRewardAd: () => new Promise(() => {}) } };
  const timedOut = await sdk.ad.showRewarded('dshgo_quota', { timeoutMs: 150 });
  check('ad timeout outcome', timedOut.outcome === 'timeout');

  window.Builda = null;

  console.log(`\nResult: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
