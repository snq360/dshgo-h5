/* Background text worker: offline formatting only.
   No DOM, no localStorage, no network access. Mirrors the local formatters in
   js/agents.js so summary / prompt / translate drafts can run off the main thread. */
self.onmessage = (e) => {
  const job = e.data || {};
  try {
    if (job.type !== 'format') throw new Error('unknown job type');
    const text = String(job.text || '');
    let out;
    if (job.mode === 'summary') {
      const sentences = text.split(/[。！？!?\n]+/).map((s) => s.trim()).filter(Boolean).slice(0, 6);
      const body = sentences.length
        ? sentences.map((s) => `- ${s}`).join('\n')
        : '- 暂无可提炼的内容，请补充需要摘要的文本。';
      out = `## 内容摘要\n${body}`;
    } else if (job.mode === 'prompt') {
      out = [
        '## 提示词草稿',
        '**角色**：你需要扮演的助手身份。',
        `**任务目标**：${text || '描述要完成的任务。'}`,
        '**背景信息**：补充相关上下文、已有材料与限制。',
        '**约束条件**：必须遵守的规则、禁止事项与边界。',
        '**输出格式**：期望的结构、长度、语言与示例。'
      ].join('\n');
    } else if (job.mode === 'translate') {
      out = [
        '## 翻译辅助',
        `原文：${text || '（未提供文本）'}`,
        '本地引擎只提供翻译框架，不保证译文准确；正式译文请交由远程模型或人工核对。',
        '建议步骤：确认源语言 → 明确目标语言 → 逐句对照 → 检查术语与语气。'
      ].join('\n');
    } else {
      out = text;
    }
    self.postMessage({ type: 'result', id: job.id, text: out });
  } catch (err) {
    self.postMessage({ type: 'error', id: job.id, message: String((err && err.message) || err) });
  }
};
