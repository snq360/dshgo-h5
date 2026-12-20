/* DSHGO application controller: chat flow, quota, wallet, built-in service, agents,
   views, theme, persistence. No custom provider address or key input exists in the UI. */
(function () {
  'use strict';
  const D = window.DSHGO;

  const R = D.rules;
  const FREE_DAILY = R.FREE_DAILY;
  const BONUS_PER_AD = R.BONUS_PER_AD;
  const COINS_PER_AD = R.COINS_PER_AD;
  const COINS_PER_EXCHANGE = R.COINS_PER_EXCHANGE;
  const MESSAGES_PER_EXCHANGE = R.MESSAGES_PER_EXCHANGE;
  const AD_TIMEOUT_MS = 12000;

  const STORE = {
    conv: 'dshgo.conversations', settings: 'dshgo.settings', memory: 'dshgo.memory',
    quota: 'dshgo.quota', wallet: 'dshgo.wallet'
  };

  const $ = (id) => document.getElementById(id);

  const els = {
    sidebar: $('sidebar'), mask: $('sidebar-mask'), convList: $('conv-list'), newChat: $('new-chat'),
    title: $('conv-title'), sourceChip: $('source-chip'), quotaChip: $('quota-chip'),
    messages: $('messages'), welcome: $('welcome'), suggestions: $('suggestions'),
    input: $('input'), sendBtn: $('send-btn'), stopBtn: $('stop-btn'), elapsed: $('elapsed'),
    quotaBanner: $('quota-banner'), quotaBannerText: $('quota-banner-text'), rewardEntry: $('reward-entry'),
    settingsModal: $('settings-modal'), settingsClose: $('settings-close'), openSettings: $('open-settings'),
    quotaStatus: $('quota-status'), adStatus: $('ad-status'),
    rewardModal: $('reward-modal'), rewardStatus: $('reward-status'), rewardCancel: $('reward-cancel'),
    themeToggle: $('theme-toggle'), menuToggle: $('menu-toggle'), sidebarClose: $('sidebar-close'),
    nav: $('view-nav'),
    agentList: $('agent-list'), serviceStatus: $('service-status'),
    walletCoins: $('wallet-coins'), walletQuota: $('wallet-quota'), walletBonus: $('wallet-bonus'),
    walletDemo: $('wallet-demo'), exchangeBtn: $('exchange-btn'), walletReward: $('wallet-reward'),
    iapNote: $('iap-note'),
    checkList: $('check-list'), runChecks: $('run-checks'),
    systemInfo: $('system-info'),
    taskList: $('task-list'), taskClear: $('task-clear'), taskRuntime: $('task-runtime')
  };

  const state = {
    conversations: [],
    activeId: null,
    settings: { theme: 'auto', agentId: D.agents.DEFAULT_ID, model: '' },
    service: { status: 'idle', models: [], detail: '', loaded: false },
    memory: {},
    quota: { date: todayKey(), used: 0, bonus: 0 },
    wallet: { coins: 0 },
    view: 'chat',
    abort: null,
    busy: false,
    ad: { status: 'idle', requestId: 0, timer: null },
    queue: null,
    runtime: null,
    worker: null
  };

  /* ---------- helpers ---------- */
  function todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  async function save() {
    await D.sdk.kvSet(STORE.conv, state.conversations);
    await D.sdk.kvSet(STORE.settings, state.settings);
    await D.sdk.kvSet(STORE.memory, state.memory);
    await D.sdk.kvSet(STORE.quota, state.quota);
    await D.sdk.kvSet(STORE.wallet, state.wallet);
  }
  function migrateSettings(saved) {
    const s = Object.assign({ theme: 'auto', agentId: D.agents.DEFAULT_ID, model: '' }, saved || {});
    if (!D.agents.get(s.agentId)) s.agentId = D.agents.DEFAULT_ID;
    delete s.provider;
    delete s.sources;
    return s;
  }
  async function load() {
    state.conversations = (await D.sdk.kvGet(STORE.conv)) || [];
    state.settings = migrateSettings(await D.sdk.kvGet(STORE.settings));
    state.memory = (await D.sdk.kvGet(STORE.memory)) || {};
    const savedQuota = await D.sdk.kvGet(STORE.quota);
    if (savedQuota) state.quota = Object.assign(state.quota, savedQuota);
    if (state.quota.date !== todayKey()) { state.quota.date = todayKey(); state.quota.used = 0; }
    const savedWallet = await D.sdk.kvGet(STORE.wallet);
    if (savedWallet) state.wallet = Object.assign(state.wallet, savedWallet);
  }
  function activeConv() { return state.conversations.find((c) => c.id === state.activeId) || null; }
  function remaining() { return Math.max(0, FREE_DAILY + state.quota.bonus - state.quota.used); }

  function currentSource() {
    const svc = Object.assign({}, window.DSHGO_CONFIG.service, { model: state.settings.model });
    const src = D.providers.builtInSource({ service: svc });
    if (!src || !src.apiKey || !src.model) return null;
    return src;
  }
  function readySources() { return currentSource() ? [currentSource()] : []; }

  /* ---------- theme ---------- */
  function applyTheme() {
    let t = state.settings.theme;
    if (t === 'auto') t = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
  }
  function cycleTheme() {
    const order = ['auto', 'light', 'dark'];
    const i = order.indexOf(state.settings.theme);
    state.settings.theme = order[(i + 1) % order.length];
    applyTheme(); save();
  }

  /* ---------- quota + wallet UI ---------- */
  function refreshQuotaUI() {
    const rem = remaining();
    els.quotaChip.textContent = `剩余 ${rem}`;
    const exhausted = rem <= 0;
    els.quotaBanner.hidden = !exhausted;
    els.sendBtn.disabled = exhausted || state.busy;
    const adLabel = D.sdk.ad.supported ? `看广告 +${BONUS_PER_AD} 条` : '广告奖励不可用';
    els.rewardEntry.textContent = adLabel;
    els.quotaBannerText.textContent = exhausted
      ? (D.sdk.ad.supported ? '今日免费额度已用完，观看激励视频可获得额外条数。' : '今日免费额度已用完；当前环境未提供激励广告能力。')
      : '';
    els.quotaStatus.textContent = `每日免费 ${FREE_DAILY} 条；已用 ${state.quota.used} 条，奖励额度 ${state.quota.bonus} 条。存储方式：${D.sdk.storageMode === 'sdk' ? 'Builda SDK 云端存储' : '本机浏览器存储（清除浏览器数据会丢失）'}。`;
    els.adStatus.textContent = D.sdk.ad.supported
      ? '激励视频：已检测到 SDK 广告接口。'
      : `激励视频：${D.sdk.ad.reason}`;
    renderWallet();
  }

  function renderWallet() {
    els.walletCoins.textContent = `${state.wallet.coins}`;
    els.walletQuota.textContent = `${remaining()}`;
    els.walletBonus.textContent = `${state.quota.bonus}`;
    els.walletDemo.hidden = D.sdk.iap.supported;
    els.iapNote.textContent = D.sdk.iap.supported
      ? '检测到宿主内购接口；本应用未配置内购商品（payPoints），不会发起真实购买订单。'
      : D.sdk.iap.reason;
    els.exchangeBtn.disabled = state.wallet.coins < COINS_PER_EXCHANGE;
    els.walletReward.textContent = D.sdk.ad.supported ? `看广告 +${BONUS_PER_AD} 条 / +${COINS_PER_AD} G 币` : '广告奖励不可用';
  }

  /* ---------- rendering: sidebar + messages ---------- */
  function renderSidebar() {
    els.convList.innerHTML = '';
    if (!state.conversations.length) {
      const empty = document.createElement('div');
      empty.className = 'setting-hint'; empty.textContent = '暂无历史会话';
      els.convList.appendChild(empty); return;
    }
    for (const c of state.conversations) {
      const btn = document.createElement('button');
      btn.className = 'conv-item' + (c.id === state.activeId ? ' active' : '');
      const title = document.createElement('span');
      title.className = 'conv-title'; title.textContent = c.title || '新会话';
      const del = document.createElement('button');
      del.className = 'conv-del'; del.type = 'button'; del.setAttribute('aria-label', '删除会话');
      del.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16"><path d="M5 7h14M9 7V5h6v2m-8 0 1 12h8l1-12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      btn.appendChild(title); btn.appendChild(del);
      btn.addEventListener('click', () => { state.activeId = c.id; closeSidebar(); renderAll(); });
      del.addEventListener('click', (e) => {
        e.stopPropagation();
        state.conversations = state.conversations.filter((x) => x.id !== c.id);
        if (state.activeId === c.id) state.activeId = state.conversations[0]?.id || null;
        save(); renderAll();
      });
      els.convList.appendChild(btn);
    }
  }

  function bubbleClass(msg) { return msg.status === 'error' ? 'bubble error' : 'bubble'; }

  function renderMessages() {
    const conv = activeConv();
    els.messages.innerHTML = '';
    els.welcome.hidden = !!(conv && conv.messages.length);
    if (!conv || !conv.messages.length) { renderWelcome(); return; }
    for (const msg of conv.messages) appendMessageEl(msg);
    scrollDown();
  }

  function renderWelcome() {
    els.suggestions.innerHTML = '';
    const chips = ['你好，介绍一下 DSHGO', 'What can you do?', '帮我梳理一个代码调试问题'];
    for (const text of chips) {
      const b = document.createElement('button'); b.className = 'suggestion'; b.type = 'button'; b.textContent = text;
      b.addEventListener('click', () => sendText(text));
      els.suggestions.appendChild(b);
    }
  }

  function appendMessageEl(msg) {
    const row = document.createElement('div'); row.className = 'msg ' + msg.role;
    const avatar = document.createElement('div'); avatar.className = 'msg-avatar';
    avatar.textContent = msg.role === 'user' ? '我' : 'AI';
    const body = document.createElement('div'); body.className = 'msg-body';
    const bubble = document.createElement('div'); bubble.className = bubbleClass(msg);
    bubble.textContent = msg.content || (msg.status === 'thinking' ? '' : '');
    body.appendChild(bubble);

    if (msg.status === 'thinking') {
      const t = document.createElement('span'); t.className = 'typing'; t.innerHTML = '<i></i><i></i><i></i>';
      bubble.appendChild(t);
    }

    const meta = document.createElement('div'); meta.className = 'msg-meta';
    if (msg.source === 'remote') meta.append(`远程 · ${msg.latencyMs || '—'} ms`);
    else if (msg.role === 'assistant') meta.append('本地离线');
    if (msg.agentId) {
      const agent = D.agents.get(msg.agentId);
      meta.append(` · ${agent.name}`);
    }
    if (msg.status === 'error') {
      const retry = document.createElement('button'); retry.type = 'button'; retry.textContent = '重试';
      retry.addEventListener('click', () => retryLast());
      meta.appendChild(retry);
    }
    if (msg.suggestions && msg.suggestions.length) {
      const rowS = document.createElement('div'); rowS.className = 'suggestion-row';
      for (const s of msg.suggestions) {
        const b = document.createElement('button'); b.className = 'suggestion'; b.type = 'button'; b.textContent = s;
        b.addEventListener('click', () => sendText(s));
        rowS.appendChild(b);
      }
      meta.appendChild(rowS);
    }
    if (meta.childNodes.length) body.appendChild(meta);

    row.appendChild(avatar); row.appendChild(body);
    els.messages.appendChild(row);
    row.dataset.id = msg.id;
  }

  function updateMsg(id, patch) {
    const conv = activeConv(); if (!conv) return;
    const msg = conv.messages.find((m) => m.id === id); if (!msg) return;
    Object.assign(msg, patch);
    const row = els.messages.querySelector(`[data-id="${id}"]`);
    if (row) row.remove();
    appendMessageEl(msg);
    scrollDown();
  }

  function renderAll() {
    const conv = activeConv();
    els.title.textContent = conv?.title || '新会话';
    renderSidebar(); renderMessages(); refreshQuotaUI();
  }

  function scrollDown() { els.messages.scrollTop = els.messages.scrollHeight; }

  function openSidebar() { els.sidebar.classList.add('open'); els.mask.hidden = false; }
  function closeSidebar() { els.sidebar.classList.remove('open'); els.mask.hidden = true; }

  /* ---------- conversation ---------- */
  function newConversation() {
    state.activeId = null;
    const conv = { id: uid(), title: '新会话', createdAt: Date.now(), messages: [] };
    state.conversations.unshift(conv); state.activeId = conv.id;
    save(); renderAll();
    els.input.focus();
  }

  function historyForRemote(conv, agent) {
    const rows = conv.messages
      .filter((m) => m.status !== 'error' && m.content)
      .map((m) => ({ role: m.role, content: m.content }));
    if (agent && agent.prompt) rows.unshift({ role: 'system', content: agent.prompt });
    return rows;
  }

  /* ---------- elapsed timer ---------- */
  let elapsedTimer = null, elapsedStart = 0;
  function startElapsed() {
    elapsedStart = performance.now();
    els.elapsed.hidden = false;
    elapsedTimer = setInterval(() => {
      els.elapsed.textContent = `${((performance.now() - elapsedStart) / 1000).toFixed(1)}s`;
    }, 200);
  }
  function stopElapsed() {
    clearInterval(elapsedTimer);
    elapsedTimer = null;
    els.elapsed.hidden = true; els.elapsed.textContent = '';
  }

  /* ---------- built-in service model list ---------- */
  async function loadServiceModels() {
    const svc = window.DSHGO_CONFIG.service;
    const base = (svc.baseURL || '').trim();
    if (!base) {
      state.service.status = 'error';
      state.service.detail = '未配置内置服务地址。';
      renderServiceStatus();
      return;
    }
    if (state.service.status === 'loading') return;
    state.service.status = 'loading';
    renderServiceStatus();
    const r = await D.providers.fetchModels({ baseURL: base, apiKey: svc.apiKey });
    state.service.models = r.models;
    state.service.status = r.ok ? 'ok' : 'error';
    state.service.detail = r.detail;
    if (r.ok) {
      const ids = new Set(r.models.map((m) => m.id));
      if (state.settings.model && !ids.has(state.settings.model)) state.settings.model = '';
    }
    state.service.loaded = true;
    save();
    renderServiceStatus();
    renderAgents();
  }

  function renderServiceStatus() {
    if (!els.serviceStatus) return;
    const s = state.service;
    const label = window.DSHGO_CONFIG.service.label;
    let statusText = '';
    if (s.status === 'loading') statusText = '正在拉取模型列表…';
    else if (s.status === 'ok') statusText = `模型列表可用：${s.models.length} 个模型。`;
    else if (s.status === 'error') statusText = `模型列表获取失败：${s.detail}`;
    else statusText = '模型列表尚未加载。';
    els.serviceStatus.textContent = `${label} · ${statusText}${state.settings.model ? ` · 当前模型：${state.settings.model}` : ''}`;
  }

  /* ---------- agents panel ---------- */
  function renderAgents() {
    if (!els.agentList) return;
    els.agentList.innerHTML = '';
    for (const agent of D.agents.list()) {
      const card = document.createElement('div');
      card.className = 'agent-card' + (agent.id === state.settings.agentId ? ' active' : '');
      const head = document.createElement('div');
      head.className = 'agent-card-head';
      const name = document.createElement('span'); name.className = 'agent-name'; name.textContent = agent.name;
      const badge = document.createElement('span');
      badge.className = `status-badge ${agent.status}`;
      badge.textContent = agent.status === 'available' ? '可用' : '受限';
      head.appendChild(name); head.appendChild(badge);

      const desc = document.createElement('p'); desc.className = 'agent-desc'; desc.textContent = agent.description;

      const chips = document.createElement('div'); chips.className = 'cap-row';
      for (const cap of agent.capabilities) {
        const chip = document.createElement('span'); chip.className = 'cap-chip'; chip.textContent = cap;
        chips.appendChild(chip);
      }

      const actions = document.createElement('div'); actions.className = 'task-actions';
      const action = document.createElement('button');
      action.type = 'button'; action.className = 'ghost-btn small';
      action.textContent = agent.id === state.settings.agentId ? '当前 Agent' : '切换到此 Agent';
      action.addEventListener('click', () => { state.settings.agentId = agent.id; save(); renderAgents(); });
      const spawn = document.createElement('button');
      spawn.type = 'button'; spawn.className = 'ghost-btn small';
      spawn.textContent = '派生并行任务';
      spawn.addEventListener('click', () => enqueueAgentTask(agent));
      actions.appendChild(action); actions.appendChild(spawn);

      card.appendChild(head); card.appendChild(desc); card.appendChild(chips); card.appendChild(actions);
      els.agentList.appendChild(card);
    }
    renderServiceStatus();
  }

  /* ---------- bounded concurrency task queue ---------- */
  const TASK_STATUS_LABEL = {
    queued: '排队中', running: '运行中', done: '已完成', failed: '失败', canceled: '已取消'
  };

  function createWorkerRunner() {
    if (!state.runtime.workerAvailable) return null;
    let worker;
    try { worker = new Worker('js/worker.js'); } catch (e) { return null; }
    const pending = new Map();
    let seq = 0;
    worker.onmessage = (e) => {
      const d = e.data || {};
      const p = pending.get(d.id);
      if (!p) return;
      pending.delete(d.id);
      if (d.type === 'result') p.resolve(d.text); else p.reject(new Error(d.message || 'Worker 执行出错'));
    };
    worker.onerror = () => {
      pending.forEach((p) => p.reject(new Error('后台 Worker 执行出错')));
      pending.clear();
    };
    return {
      run(mode, text, signal) {
        return new Promise((resolve, reject) => {
          const id = `w${++seq}`;
          pending.set(id, { resolve, reject });
          worker.postMessage({ id, type: 'format', mode, text });
          if (signal) signal.addEventListener('abort', () => {
            pending.delete(id);
            reject(Object.assign(new Error('canceled'), { canceled: true }));
          });
        });
      }
    };
  }

  function localFormat(agent, text) {
    if (agent.mode === 'summary') return D.agents.formatSummary(text);
    if (agent.mode === 'prompt') return D.agents.formatPromptDraft(text);
    if (agent.mode === 'translate') return D.agents.translateFrame(text);
    return text;
  }

  function enqueueAgentTask(agent) {
    const text = (els.input.value || '').trim() || `请基于「${agent.name}」整理当前任务要点。`;
    const task = state.queue.enqueue({
      key: `${agent.id}:${text.slice(0, 40)}`,
      label: agent.name,
      agentId: agent.id,
      input: { text, mode: agent.mode },
      run: async (context, signal) => {
        context.text = text;
        if (state.worker && ['summary', 'prompt', 'translate'].includes(agent.mode)) {
          return state.worker.run(agent.mode, text, signal);
        }
        await new Promise((r) => setTimeout(r, 0));
        if (signal.aborted) throw Object.assign(new Error('canceled'), { canceled: true });
        return localFormat(agent, text);
      }
    });
    renderTasks();
    return task;
  }

  function renderTasks() {
    if (!els.taskList) return;
    const runtime = state.runtime;
    els.taskRuntime.textContent =
      `核心数 ${runtime.hardwareConcurrency} · 并发上限 ${runtime.maxConcurrency} · ` +
      `Worker ${runtime.workerAvailable ? '可用' : '不可用（主线程降级）'} · ${runtime.backend}`;
    els.taskList.innerHTML = '';
    const tasks = state.queue.list();
    if (!tasks.length) {
      const empty = document.createElement('div');
      empty.className = 'task-empty';
      empty.textContent = '暂无并行子任务；在 Agent 卡片上点击「派生并行任务」加入队列。';
      els.taskList.appendChild(empty);
      return;
    }
    for (const task of tasks) {
      const card = document.createElement('div'); card.className = 'task-card';
      const head = document.createElement('div'); head.className = 'task-card-head';
      const label = document.createElement('span'); label.className = 'task-label'; label.textContent = task.label;
      const badge = document.createElement('span');
      badge.className = `task-status ${task.status}`;
      badge.textContent = TASK_STATUS_LABEL[task.status] || task.status;
      head.appendChild(label); head.appendChild(badge);

      const meta = document.createElement('div'); meta.className = 'task-meta';
      const agent = D.agents.get(task.agentId);
      meta.textContent = `Agent：${agent.name}${task.startedAt ? ` · 开始 ${new Date(task.startedAt).toLocaleTimeString()}` : ''}`;
      head.appendChild(meta);
      card.appendChild(head);

      if (task.status === 'done' && task.result != null) {
        const res = document.createElement('div'); res.className = 'task-result'; res.textContent = String(task.result);
        card.appendChild(res);
      } else if (task.status === 'failed' || task.status === 'canceled') {
        const err = document.createElement('div'); err.className = 'task-result error'; err.textContent = task.error || '任务结束';
        card.appendChild(err);
      } else {
        const pending = document.createElement('div'); pending.className = 'task-meta';
        pending.textContent = task.status === 'queued' ? '等待空闲槽位…' : '正在执行…';
        card.appendChild(pending);
      }

      const actions = document.createElement('div'); actions.className = 'task-actions';
      if (task.status === 'queued' || task.status === 'running') {
        const cancel = document.createElement('button'); cancel.type = 'button';
        cancel.className = 'ghost-btn small'; cancel.textContent = '取消任务';
        cancel.addEventListener('click', () => { state.queue.cancel(task.id); renderTasks(); });
        actions.appendChild(cancel);
      }
      card.appendChild(actions);
      els.taskList.appendChild(card);
    }
  }

  /* ---------- send pipeline ---------- */
  async function sendText(raw) {
    const text = (raw ?? els.input.value).trim();
    if (state.busy) return;
    if (!text) return;
    if (remaining() <= 0) { refreshQuotaUI(); openReward(); return; }

    if (!activeConv()) newConversation();
    const conv = activeConv();
    const agent = D.agents.get(state.settings.agentId);

    const userMsg = { id: uid(), role: 'user', content: text, status: 'done', source: 'local' };
    conv.messages.push(userMsg);
    if (conv.title === '新会话') conv.title = text.slice(0, 24);
    els.input.value = ''; autosize();

    const assistantMsg = { id: uid(), role: 'assistant', content: '', status: 'thinking', source: 'local', agentId: agent.id, suggestions: [], latencyMs: null };
    conv.messages.push(assistantMsg);
    save(); renderAll();

    state.busy = true;
    state.abort = new AbortController();
    els.stopBtn.hidden = false; els.sendBtn.disabled = true;
    startElapsed();

    const sources = readySources();
    let usedSource = 'local';

    try {
      if (sources.length) {
        try {
          const remote = await D.providers.chatWithFallbacks(sources, historyForRemote(conv, agent), {
            signal: state.abort.signal,
            onChunk: (chunk) => streamChunk(assistantMsg.id, chunk),
            onLatency: (ms) => { assistantMsg.latencyMs = Math.round(ms); }
          });
          usedSource = 'remote';
          assistantMsg.content = remote.text;
          assistantMsg.source = 'remote';
          assistantMsg.latencyMs = remote.latencyMs;
        } catch (e) {
          if (e && e.aborted) throw e;
          assistantMsg.error = e && e.message ? e.message : '远程接口调用失败，已回退本地引擎。';
        }
      }

      if (usedSource !== 'remote') {
        const brainRes = await D.brain.reply({
          text,
          history: conv.messages.filter((m) => m.role !== 'assistant' || m.status !== 'error').slice(0, -1),
          memory: state.memory,
          signal: state.abort.signal,
          onChunk: (chunk) => streamChunk(assistantMsg.id, chunk)
        });
        if (!assistantMsg.content) assistantMsg.content = brainRes.text;
        assistantMsg.suggestions = brainRes.suggestions || [];
        assistantMsg.source = 'local';
      } else {
        const brainMeta = await D.brain.detectLang(text);
        assistantMsg.suggestions = brainMeta === 'zh' ? ['继续深入这个话题', '补充更多背景'] : ['Go deeper on this', 'Add more background'];
      }

      applyAgentMode(agent, assistantMsg, text, usedSource);

      assistantMsg.status = 'done';
      assistantMsg.error = null;
      state.quota.used += 1;
    } catch (e) {
      if (e && e.aborted) {
        assistantMsg.status = assistantMsg.content ? 'done' : 'error';
        assistantMsg.error = assistantMsg.content ? null : '回复已中断。';
      } else {
        assistantMsg.status = 'error';
        assistantMsg.error = (e && e.message) || '回答过程中出现未知错误，可点击重试。';
      }
    } finally {
      stopElapsed();
      state.busy = false; state.abort = null;
      els.stopBtn.hidden = true;
      save(); renderAll();
      refreshQuotaUI();
    }
  }

  function applyAgentMode(agent, msg, text, usedSource) {
    if (agent.mode === 'summary') {
      msg.content = D.agents.formatSummary(msg.content || text);
    } else if (agent.mode === 'prompt') {
      msg.content = D.agents.formatPromptDraft(text);
    } else if (agent.mode === 'translate') {
      msg.content = D.agents.translateFrame(text);
    } else if (agent.mode === 'selfcheck') {
      runSelfChecks();
      msg.suggestions = ['打开系统面板查看自检结果', '继续描述需要检查的状态'];
    }
    if (usedSource === 'local' && agent.mode !== 'summary' && agent.mode !== 'prompt' && agent.mode !== 'translate') {
      /* local brain suggestions already attached */
    }
  }

  function streamChunk(id, chunk) {
    const conv = activeConv(); if (!conv) return;
    const msg = conv.messages.find((m) => m.id === id); if (!msg) return;
    msg.content += chunk;
    const row = els.messages.querySelector(`[data-id="${id}"]`);
    if (row) row.remove();
    appendMessageEl(msg);
    scrollDown();
  }

  function retryLast() {
    const conv = activeConv(); if (!conv || state.busy) return;
    const lastUser = [...conv.messages].reverse().find((m) => m.role === 'user');
    conv.messages = conv.messages.filter((m) => !(m.role === 'assistant' && m.status === 'error'));
    if (lastUser) {
      conv.messages = conv.messages.filter((m) => m.id !== lastUser.id);
      save();
      sendText(lastUser.content);
    }
  }

  /* ---------- wallet actions ---------- */
  function handleExchange() {
    const r = R.exchangeForMessages(state.quota, state.wallet);
    if (!r.ok) { renderWallet(); return; }
    state.quota = r.quota; state.wallet = r.wallet;
    save(); refreshQuotaUI();
  }

  /* ---------- system info + whitelist self-checks ---------- */
  function systemEnv() {
    const src = currentSource();
    return {
      sdkPresent: D.sdk.present,
      storageMode: D.sdk.storageMode,
      remaining: remaining(),
      bonus: state.quota.bonus,
      coins: state.wallet.coins,
      serviceOk: !!src,
      serviceDetail: src ? `已连接内置服务，模型 ${src.model}` : '内置服务未配置密钥或模型；当前使用本地离线引擎。',
      modelCount: state.service.models.length,
      maxConcurrency: state.runtime.maxConcurrency,
      running: state.queue.runningCount(),
      pending: state.queue.pendingCount(),
      scriptsLoaded: true
    };
  }

  const CHECKS = [
    { id: 'sdk', title: 'SDK 桥接', run: (env) => ({ ok: true, detail: env.sdkPresent ? '检测到 Builda SDK 宿主对象' : '无宿主，运行于浏览器降级模式' }) },
    { id: 'storage', title: '存储模式', run: (env) => ({ ok: true, detail: env.storageMode === 'sdk' ? 'Builda privateKV' : '本机浏览器 localStorage（清除数据会丢失）' }) },
    { id: 'quota', title: '额度与余额', run: (env) => ({ ok: true, detail: `剩余 ${env.remaining} 条，奖励额度 ${env.bonus}，G 币 ${env.coins}` }) },
    { id: 'service', title: '内置服务', run: (env) => ({ ok: env.serviceOk, detail: env.serviceDetail }) },
    { id: 'assets', title: '页面脚本', run: () => ({ ok: true, detail: 'local-brain、rules、agents、concurrency、providers、sdk-bridge、app 已在页面加载' }) },
    { id: 'queue', title: '并发队列', run: (env) => ({ ok: true, detail: `并发上限 ${env.maxConcurrency}，运行 ${env.running}，排队 ${env.pending}` }) }
  ];

  function renderSystemInfo() {
    const env = systemEnv();
    els.systemInfo.innerHTML = '';
    const rows = [
      ['SDK 宿主', env.sdkPresent ? '已检测' : '未检测（浏览器降级）'],
      ['存储方式', env.storageMode === 'sdk' ? 'Builda SDK 云端' : '本机浏览器存储'],
      ['内置服务', env.serviceOk ? `已配置（${env.modelCount} 个模型）` : '未启用，本地离线'],
      ['当前 Agent', D.agents.get(state.settings.agentId).name],
      ['并发模型', `核心 ${state.runtime.hardwareConcurrency} · 上限 ${state.runtime.maxConcurrency} · Worker ${state.runtime.workerAvailable ? '可用' : '主线程降级'}`],
      ['浏览器 UA', (navigator.userAgent || '未知').slice(0, 80)]
    ];
    for (const [k, v] of rows) {
      const row = document.createElement('div'); row.className = 'info-row';
      const kEl = document.createElement('span'); kEl.className = 'info-key'; kEl.textContent = k;
      const vEl = document.createElement('span'); vEl.className = 'info-val'; vEl.textContent = v;
      row.appendChild(kEl); row.appendChild(vEl);
      els.systemInfo.appendChild(row);
    }
  }

  async function runSelfChecks() {
    const env = systemEnv();
    els.checkList.innerHTML = '';
    for (const check of CHECKS) {
      const r = check.run(env);
      const row = document.createElement('div');
      row.className = 'check-row' + (r.ok ? ' ok' : ' warn');
      const badge = document.createElement('span'); badge.className = 'check-badge';
      badge.textContent = r.ok ? '通过' : '提示';
      const body = document.createElement('div');
      const title = document.createElement('div'); title.className = 'check-title'; title.textContent = check.title;
      const detail = document.createElement('div'); detail.className = 'check-detail'; detail.textContent = r.detail;
      body.appendChild(title); body.appendChild(detail);
      row.appendChild(badge); row.appendChild(body);
      els.checkList.appendChild(row);
    }
  }

  /* ---------- view switching ---------- */
  function switchView(name) {
    state.view = name;
    document.querySelectorAll('.view').forEach((v) => { v.hidden = v.id !== `view-${name}`; });
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
    closeSidebar();
    renderSystemInfo();
    if (name === 'agents' && !state.service.loaded) loadServiceModels();
  }

  /* ---------- settings ---------- */
  function openSettings() { refreshQuotaUI(); els.settingsModal.hidden = false; }
  function closeSettings() { els.settingsModal.hidden = true; }

  /* ---------- reward: state machine idle -> loading -> result, then reset to idle ---------- */
  function openReward() {
    if (state.ad.status === 'loading') return;
    els.rewardModal.hidden = false;
    els.rewardCancel.textContent = '取消';
    const ad = D.sdk.ad;

    if (!ad.supported) {
      els.rewardStatus.textContent = ad.reason || '当前环境不支持激励广告。';
      els.rewardCancel.textContent = '关闭';
      state.ad.status = 'idle';
      return;
    }

    state.ad.status = 'loading';
    const reqId = ++state.ad.requestId;
    els.rewardStatus.textContent = '广告加载中，请稍候…';
    state.ad.timer = setTimeout(() => {
      settleReward(reqId, { outcome: 'timeout', reason: `广告加载超过 ${AD_TIMEOUT_MS / 1000} 秒，已取消，未发放奖励。` });
    }, AD_TIMEOUT_MS);

    ad.showRewarded('dshgo_quota', { timeoutMs: AD_TIMEOUT_MS })
      .then((r) => settleReward(reqId, r))
      .catch((e) => settleReward(reqId, { outcome: 'failed', reason: String((e && e.message) || e) }));
  }

  function settleReward(reqId, r) {
    if (reqId !== state.ad.requestId) return;
    clearTimeout(state.ad.timer);
    state.ad.status = 'idle';
    els.rewardCancel.textContent = '关闭';

    if (r.outcome === 'earned') {
      const reward = R.applyAdReward(state.quota, state.wallet);
      state.quota = reward.quota; state.wallet = reward.wallet;
      els.rewardStatus.textContent = `奖励已发放：+${BONUS_PER_AD} 条消息，+${COINS_PER_AD} G 币。`;
      save(); refreshQuotaUI();
    } else {
      els.rewardStatus.textContent = r.reason || '本次未发放奖励。';
    }
  }

  function closeReward() {
    els.rewardModal.hidden = true;
    state.ad.requestId += 1;
    clearTimeout(state.ad.timer);
    state.ad.status = 'idle';
    els.rewardCancel.textContent = '关闭';
  }

  /* ---------- input ---------- */
  function autosize() {
    els.input.style.height = 'auto';
    els.input.style.height = Math.min(140, els.input.scrollHeight) + 'px';
  }

  /* ---------- wire up ---------- */
  async function init() {
    await D.sdk.init();
    await load();
    applyTheme();
    if (!state.activeId) { state.activeId = state.conversations[0]?.id || null; }
    state.runtime = D.concurrency.describeRuntime();
    state.queue = new D.concurrency.TaskQueue({ onChange: renderTasks });
    state.worker = createWorkerRunner();
    renderAll();
    renderAgents();
    renderTasks();
    renderSystemInfo();

    els.newChat.addEventListener('click', newConversation);
    els.menuToggle.addEventListener('click', openSidebar);
    els.sidebarClose.addEventListener('click', closeSidebar);
    els.mask.addEventListener('click', closeSidebar);
    els.themeToggle.addEventListener('click', cycleTheme);

    els.sendBtn.addEventListener('click', () => sendText());
    els.stopBtn.addEventListener('click', () => { if (state.abort) state.abort.abort(); });
    els.input.addEventListener('input', autosize);
    els.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendText(); }
    });

    els.openSettings.addEventListener('click', openSettings);
    els.settingsClose.addEventListener('click', closeSettings);
    els.rewardEntry.addEventListener('click', openReward);
    els.walletReward.addEventListener('click', openReward);
    els.rewardCancel.addEventListener('click', closeReward);
    els.rewardModal.addEventListener('click', (e) => { if (e.target === els.rewardModal) closeReward(); });

    els.exchangeBtn.addEventListener('click', handleExchange);
    els.taskClear.addEventListener('click', () => { state.queue.clearFinished(); renderTasks(); });
    els.runChecks.addEventListener('click', runSelfChecks);
    els.nav.addEventListener('click', (e) => {
      const btn = e.target.closest('.nav-btn');
      if (btn) switchView(btn.dataset.view);
    });

    window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
