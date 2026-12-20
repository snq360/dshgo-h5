/* Built-in OpenAI-compatible provider adapter.
   Only the built-in service from js/config.js is wired up; the UI exposes no custom
   provider address or key inputs. Model ids come from the live /models response.
   Browser CORS and completion success are reported separately and are not claimed
   as verified from a server-side probe. */
(function () {
  'use strict';
  window.DSHGO = window.DSHGO || {};

  const REQUEST_TIMEOUT_MS = 30000;

  function normalizeBase(url) {
    return (url || '').trim().replace(/\/+$/, '');
  }

  function classifyError(status, bodyText, err) {
    if (!status) {
      const msg = (err && err.message) || '';
      const looksCors = /cors|access-control|cross-origin/i.test(msg);
      if (looksCors) {
        return { kind: 'cors-blocked', message: '请求被浏览器跨域(CORS)策略拦截：上游响应缺少允许来源的响应头；前端无法绕过，已回退本地引擎。' };
      }
      return {
        kind: 'network',
        message: '请求未收到服务端响应：网络不可达、连接被重置，或跨域(CORS)被浏览器拦截（浏览器对这两类失败通常不暴露状态码）；已回退本地引擎。'
      };
    }
    if (status === 401) return { kind: 'auth', message: '接口返回 401：服务密钥无效或缺失。' };
    if (status === 403) return { kind: 'forbidden', message: '接口返回 403：访问被拒绝（地区或权限限制）。' };
    if (status === 429) return { kind: 'rate', message: '接口返回 429：请求过于频繁或额度受限，请稍后重试。' };
    if (status >= 500) return { kind: 'server', message: `接口返回 ${status}：服务端错误，稍后可重试。` };
    return { kind: 'http', message: `接口返回 ${status}：${(bodyText || '').slice(0, 120)}` };
  }

  function parseModels(json) {
    if (!json || typeof json !== 'object') return [];
    const raw = Array.isArray(json) ? json : (json.data || json.models || json.items || []);
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const out = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const id = item.id || item.model || item.name || '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const label = item.name || item.display_name || item.title || id;
      out.push({ id: String(id), label: String(label) });
    }
    return out;
  }

  function validateBase(cfg) {
    const base = normalizeBase(cfg && cfg.baseURL);
    return base ? { ok: true, base } : { ok: false, message: '未配置内置服务地址。' };
  }

  function validate(cfg) {
    const base = validateBase(cfg);
    if (!base.ok) return base;
    if (!(cfg && cfg.model)) return { ok: false, message: '尚未选择模型。' };
    return { ok: true, base: base.base };
  }

  function buildChatBody(cfg, messages, stream) {
    return { model: cfg.model, messages, stream: stream !== false, temperature: 0.7 };
  }

  async function fetchModels(cfg) {
    const base = validateBase(cfg);
    if (!base.ok) return { ok: false, status: 0, models: [], detail: base.message };
    try {
      const res = await fetch(`${base.base}/models`, {
        method: 'GET',
        headers: cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        return { ok: false, status: res.status, models: [], detail: classifyError(res.status, body).message };
      }
      const json = await res.json().catch(() => null);
      const models = parseModels(json);
      if (!models.length) return { ok: false, status: res.status, models: [], detail: '模型列表为空，或返回结构无法解析。' };
      return { ok: true, status: res.status, models, detail: `已获取 ${models.length} 个模型。` };
    } catch (e) {
      return { ok: false, status: 0, models: [], detail: classifyError(0, '', e).message };
    }
  }

  async function postChat(cfg, messages, { signal, onChunk, onLatency }) {
    const check = validate(cfg);
    if (!check.ok) throw { kind: 'config', message: check.message };
    const base = check.base;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const onAbort = () => controller.abort();
    if (signal) signal.addEventListener('abort', onAbort);

    const started = performance.now();
    let firstToken = false;

    try {
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {})
        },
        body: JSON.stringify(buildChatBody(cfg, messages, true)),
        signal: controller.signal
      });

      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        throw classifyError(res.status, bodyText);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let full = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || !trimmed.startsWith('data:')) continue;
          const data = trimmed.slice(5).trim();
          if (data === '[DONE]') continue;
          let json;
          try { json = JSON.parse(data); } catch { continue; }
          const delta = json.choices && json.choices[0] && json.choices[0].delta;
          const content = delta && delta.content;
          if (content) {
            if (!firstToken) { firstToken = true; onLatency && onLatency(performance.now() - started); }
            full += content;
            onChunk && onChunk(content);
          }
        }
      }
      onLatency && onLatency(performance.now() - started);
      return { text: full, source: 'remote', latencyMs: Math.round(performance.now() - started) };
    } catch (e) {
      if (e && e.name === 'AbortError') {
        if (signal && signal.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
        throw { kind: 'timeout', message: `请求超过 ${REQUEST_TIMEOUT_MS / 1000} 秒未响应，已回退本地引擎。` };
      }
      if (e && e.kind) throw e;
      throw classifyError(0, '', e);
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }

  async function testConnection(cfg) {
    const check = validate(cfg);
    if (!check.ok) return { ok: false, status: 0, detail: check.message };
    const base = check.base;
    const started = performance.now();
    try {
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {})
        },
        body: JSON.stringify(buildChatBody(cfg, [{ role: 'user', content: 'ping' }], false))
      });
      const latency = Math.round(performance.now() - started);
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        return { ok: false, status: res.status, latencyMs: latency, detail: classifyError(res.status, body).message };
      }
      const json = await res.json().catch(() => null);
      const hasChoice = json && json.choices && json.choices[0];
      if (!hasChoice) return { ok: false, status: res.status, latencyMs: latency, detail: '返回格式缺少 choices，未通过格式校验。' };
      return { ok: true, status: res.status, latencyMs: latency, detail: `连接成功，模型 ${cfg.model}，延迟 ${latency} ms。` };
    } catch (e) {
      const latency = Math.round(performance.now() - started);
      return { ok: false, status: 0, latencyMs: latency, detail: classifyError(0, '', e).message };
    }
  }

  function enabledSources(sources) {
    return (sources || []).filter((s) => s && s.enabled && s.baseURL && s.model);
  }

  async function chatWithFallbacks(sources, messages, opts) {
    const list = enabledSources(sources);
    const errors = [];
    for (const src of list) {
      try {
        const res = await postChat(src, messages, opts);
        return Object.assign({}, res, { sourceId: src.id });
      } catch (e) {
        if (e && e.aborted) throw e;
        errors.push({ id: src.id, kind: e && e.kind, message: e && e.message ? e.message : String(e) });
      }
    }
    const err = new Error(errors.length ? errors[errors.length - 1].message : '没有可用的内置远程服务，已使用本地引擎。');
    err.kind = 'no-source';
    err.errors = errors;
    throw err;
  }

  function builtInSource(config) {
    const svc = config && config.service;
    const base = normalizeBase(svc && svc.baseURL);
    if (!svc || !base) return null;
    return {
      id: 'builtin',
      label: svc.label || '内置服务',
      baseURL: base,
      model: svc.model || '',
      apiKey: svc.apiKey || '',
      enabled: true,
      tested: !!svc.model,
      ok: !!svc.model
    };
  }

  window.DSHGO.providers = {
    REQUEST_TIMEOUT_MS,
    parseModels,
    fetchModels,
    validateBase,
    validate,
    buildChatBody,
    testConnection,
    chat: postChat,
    chatWithFallbacks,
    enabledSources,
    builtInSource
  };
})();
