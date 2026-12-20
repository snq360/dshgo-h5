/* Bounded concurrency task queue for the static H5 app.
   Honest runtime model: the browser main thread handles UI and async requests; an
   optional Web Worker runs background text jobs when available. This module does not
   claim OS threads, does not spawn a Node/backend process, and isolates every task's
   context, result and error so one failure cannot corrupt another task. */
(function () {
  'use strict';
  window.DSHGO = window.DSHGO || {};

  const DEFAULT_MAX = 4;
  const MIN_CONC = 1;
  const FINISHED = ['done', 'failed', 'canceled'];

  function detectCores() {
    if (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) {
      return navigator.hardwareConcurrency;
    }
    if (typeof require === 'function') {
      try { return require('os').cpus().length; } catch (e) { return 2; }
    }
    return 2;
  }

  function resolveConcurrency(limit) {
    const cores = detectCores();
    const requested = Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_MAX;
    const max = Math.max(MIN_CONC, Math.min(DEFAULT_MAX, cores || 2, requested));
    return {
      cores,
      maxConcurrency: max,
      reason: `并发上限取 min(设备核心数 ${cores}, 内置上限 ${DEFAULT_MAX})；纯静态 H5 不声明操作系统线程数量。`
    };
  }

  function describeRuntime() {
    const c = resolveConcurrency();
    return {
      backend: 'none — 纯静态 H5，无 Node 进程、无后端线程池或子进程',
      threadModel: '主线程负责 UI 与异步请求；独立 Web Worker（可用时）承担后台文本任务；任务队列限制在途数量。不伪造操作系统线程。',
      hardwareConcurrency: c.cores,
      maxConcurrency: c.maxConcurrency,
      workerAvailable: typeof Worker !== 'undefined',
      reason: c.reason
    };
  }

  class TaskQueue {
    constructor(opts) {
      opts = opts || {};
      const c = resolveConcurrency(opts.maxConcurrency);
      this.maxConcurrency = c.maxConcurrency;
      this.cores = c.cores;
      this.queue = [];
      this.tasks = new Map();
      this.running = 0;
      this._seq = 0;
      this._settlers = [];
      this.onChange = typeof opts.onChange === 'function' ? opts.onChange : null;
    }

    /* job: { key?, label, agentId, input, run(context, signal) => Promise<result> } */
    enqueue(job) {
      if (!job || typeof job.run !== 'function') throw new Error('任务缺少 run 函数');
      if (job.key) {
        const existing = [...this.tasks.values()].find(
          (t) => t.key === job.key && (t.status === 'queued' || t.status === 'running')
        );
        if (existing) return existing;
      }
      const id = `t${++this._seq}`;
      const controller = new AbortController();
      const task = {
        id,
        key: job.key || null,
        label: job.label || '子任务',
        agentId: job.agentId || '',
        input: job.input != null ? JSON.parse(JSON.stringify(job.input)) : null,
        context: {},
        status: 'queued',
        result: null,
        error: null,
        controller,
        startedAt: null,
        finishedAt: null,
        _run: job.run
      };
      this.tasks.set(id, task);
      this.queue.push(task);
      this._pump();
      this._emit();
      return task;
    }

    _pump() {
      while (this.running < this.maxConcurrency && this.queue.length) {
        const task = this.queue.shift();
        if (task.status !== 'queued') continue;
        this.running += 1;
        task.status = 'running';
        task.startedAt = Date.now();
        this._runTask(task).finally(() => {
          this.running -= 1;
          this._pump();
        });
      }
      this._checkSettled();
    }

    async _runTask(task) {
      const signal = task.controller.signal;
      try {
        if (signal.aborted) throw Object.assign(new Error('canceled'), { canceled: true });
        const result = await task._run(task.context, signal);
        if (signal.aborted) throw Object.assign(new Error('canceled'), { canceled: true });
        task.result = result;
        task.status = 'done';
      } catch (e) {
        if (e && e.canceled) {
          task.status = 'canceled';
          task.error = '任务已取消。';
        } else {
          task.status = 'failed';
          task.error = (e && e.message) || '任务执行失败。';
        }
      } finally {
        task.finishedAt = Date.now();
        task._run = null;
        this._checkSettled();
        this._emit();
      }
    }

    cancel(id) {
      const task = this.tasks.get(id);
      if (!task) return false;
      if (task.status === 'queued') {
        this.queue = this.queue.filter((t) => t.id !== id);
        task.controller.abort();
        task.status = 'canceled';
        task.error = '任务已取消。';
        task.finishedAt = Date.now();
        this._checkSettled();
        this._emit();
        return true;
      }
      if (task.status === 'running') {
        task.controller.abort();
        this._emit();
        return true;
      }
      return false;
    }

    clearFinished() {
      for (const [id, t] of this.tasks) {
        if (FINISHED.includes(t.status)) this.tasks.delete(id);
      }
      this._checkSettled();
      this._emit();
    }

    list() { return [...this.tasks.values()]; }
    pendingCount() { return this.queue.length; }
    runningCount() { return this.running; }

    allSettled() {
      if (this.running === 0 && this.queue.length === 0) return Promise.resolve();
      return new Promise((resolve) => { this._settlers.push(resolve); });
    }

    _checkSettled() {
      if (this.running === 0 && this.queue.length === 0) {
        const pending = this._settlers;
        this._settlers = [];
        pending.forEach((resolve) => resolve());
      }
    }

    _emit() {
      if (typeof this.onChange === 'function') this.onChange();
    }
  }

  window.DSHGO.concurrency = {
    TaskQueue,
    describeRuntime,
    resolveConcurrency,
    DEFAULT_MAX,
    FINISHED
  };
})();
