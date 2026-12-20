/* Built-in agent registry and frontend-only mode helpers.
   No remote shell, file access, or credential reading happens here; agent actions
   are limited to offline text formatting and the whitelisted local self-checks. */
(function () {
  'use strict';
  window.DSHGO = window.DSHGO || {};

  const AGENTS = [
    {
      id: 'chat',
      name: '通用对话',
      description: '连续多轮中文 / 英文问答，保持会话上下文与本地备注。',
      capabilities: ['多轮上下文', '中英文识别', '本地离线回复'],
      status: 'available',
      mode: 'chat',
      prompt: '以通用对话方式回答，参考会话历史，保持语言与用户一致。'
    },
    {
      id: 'summary',
      name: '摘要助手',
      description: '对当前会话或粘贴文本做要点提炼，全部在前端本地完成。',
      capabilities: ['要点提炼', '段落归纳', '本地文本处理'],
      status: 'available',
      mode: 'summary',
      prompt: '把输入整理成简短要点列表，保留关键结论，不补充外部事实。'
    },
    {
      id: 'translate',
      name: '翻译助手',
      description: '识别语言并给出翻译框架与对照思路；译文质量需远程模型或人工核对。',
      capabilities: ['语言识别', '翻译框架', '对照说明'],
      status: 'limited',
      mode: 'translate',
      prompt: '识别源语言与目标语言，给出翻译要点；本地引擎不保证译文准确。'
    },
    {
      id: 'code',
      name: '代码助手',
      description: '拆解报错、最小复现与排查方向；只分析思路，不执行代码。',
      capabilities: ['问题拆解', '调试思路', '风险提示'],
      status: 'available',
      mode: 'code',
      prompt: '按目标、现象、排查方向、所需信息四段回答；不运行代码，不声称未测试片段正确。'
    },
    {
      id: 'selfcheck',
      name: '系统自检',
      description: '运行页面内预定义状态检查（SDK、存储、额度、接口源、脚本加载），不访问 shell 或文件系统。',
      capabilities: ['白名单状态自检', '环境信息展示'],
      status: 'available',
      mode: 'selfcheck',
      prompt: '只运行预定义自检项，输出状态与说明；不提供命令行或文件读写。'
    },
    {
      id: 'prompt',
      name: '提示词辅助',
      description: '把任务整理成角色、目标、背景、约束与输出格式的结构化提示词草稿。',
      capabilities: ['目标拆解', '约束清单', '输出格式模板'],
      status: 'available',
      mode: 'prompt',
      prompt: '生成结构化提示词草稿，区分角色、任务目标、背景、限制条件与期望输出格式。'
    }
  ];

  const STATUS = new Set(['available', 'limited']);

  function list() { return AGENTS.map((a) => Object.assign({}, a)); }
  function get(id) { return AGENTS.find((a) => a.id === id) || AGENTS[0]; }
  const DEFAULT_ID = AGENTS[0].id;

  function splitSentences(text) {
    return String(text || '')
      .split(/[。！？!?\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function formatSummary(text) {
    const sentences = splitSentences(text).slice(0, 6);
    const body = sentences.length
      ? sentences.map((s) => `- ${s}`).join('\n')
      : '- 暂无可提炼的内容，请补充需要摘要的文本。';
    return `## 内容摘要\n${body}`;
  }

  function formatPromptDraft(text) {
    const source = String(text || '').trim();
    return [
      '## 提示词草稿',
      '**角色**：你需要扮演的助手身份。',
      `**任务目标**：${source || '描述要完成的任务。'}`,
      '**背景信息**：补充相关上下文、已有材料与限制。',
      '**约束条件**：必须遵守的规则、禁止事项与边界。',
      '**输出格式**：期望的结构、长度、语言与示例。'
    ].join('\n');
  }

  function translateFrame(text) {
    const source = String(text || '').trim();
    return [
      '## 翻译辅助',
      `原文：${source || '（未提供文本）'}`,
      '本地引擎只提供翻译框架，不保证译文准确；正式译文请交由远程模型或人工核对。',
      '建议步骤：确认源语言 → 明确目标语言 → 逐句对照 → 检查术语与语气。'
    ].join('\n');
  }

  window.DSHGO.agents = {
    list, get, DEFAULT_ID, STATUS: Array.from(STATUS),
    formatSummary, formatPromptDraft, translateFrame
  };
})();
