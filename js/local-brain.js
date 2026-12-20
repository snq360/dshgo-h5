/* DSHGO local offline reply engine — self-contained rules + knowledge base, no network, no external dependency. */
(function () {
  'use strict';
  window.DSHGO = window.DSHGO || {};

  const zh = (s) => /[一-鿿]/.test(s);

  function detectLang(text) { return zh(text) ? 'zh' : 'en'; }

  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

  function captureName(text, memory) {
    const m = text.match(/(?:我叫|我的名字是|我是)\s*([^\s,，。!！?？]{1,12})/) ||
              text.match(/my name is ([A-Za-z0-9_]{1,16})/i) ||
              text.match(/call me ([A-Za-z0-9_]{1,16})/i);
    if (m) { memory.name = m[1]; return true; }
    return false;
  }

  const rules = [
    {
      id: 'greeting',
      test: (t) => /^(hi|hello|hey|哈喽|你好|嗨|在吗|您好|hi there)/i.test(t.trim()) ? 3 : 0,
      answer: (ctx) => ctx.lang === 'zh'
        ? (ctx.memory.name ? `你好，${ctx.memory.name}！我在。今天想聊点什么，还是需要我帮你梳理一个问题？` : '你好！我在。可以直接发问题给我，无论是概念解释、思路梳理还是代码相关的讨论，我都会接着上下文回答。')
        : (ctx.memory.name ? `Hi ${ctx.memory.name}! I’m here. What would you like to work on today?` : 'Hello! I’m here. Send me your question, and I’ll keep the context from this conversation.'),
      suggestions: (l) => l === 'zh' ? ['介绍一下你的能力', '帮我梳理一个编程问题'] : ['What can you do?', 'Help me think through a coding problem']
    },
    {
      id: 'identity',
      test: (t) => /你是谁|介绍一下你|what are you|who are you|your name|about you/i.test(t) ? 3 : 0,
      answer: (ctx) => ctx.lang === 'zh'
        ? '我是 DSHGO 内置的本地离线回复引擎：运行在浏览器本地，不联网检索，基于内置规则与知识库组织回答。配置合法的远程 OpenAI 兼容接口后，应用可以切换到在线模型；远程不可用时会自动回退到我这里，保证对话不断答。\n\n回答边界：我不编造实时资讯、价格或未验证的事实；涉及具体代码、数据或外部服务时，我会说明需要哪些信息才能继续。'
        : 'I’m the local offline reply engine built into DSHGO. I run in the browser without network access and organize answers from built-in rules and a knowledge base. If a legal remote OpenAI-compatible endpoint is configured, the app can switch to an online model; when the remote fails, it falls back to me so the conversation never stops.\n\nBoundary: I don’t invent live news, prices, or unverified facts; for code, data, or external services I’ll say what information is needed to continue.',
      suggestions: (l) => l === 'zh' ? ['你能回答哪些类型的问题？', '如何切换远程模型？'] : ['What kinds of questions can you answer?', 'How do I switch to a remote model?']
    },
    {
      id: 'capability',
      test: (t) => /能做什么|可以做什么|功能|help|what can you do|capabilities|features/i.test(t) ? 3 : 0,
      answer: (ctx) => ctx.lang === 'zh'
        ? '当前版本可以完成：\n1. 连续多轮对话：记住本次会话的上下文和你提供的个人备注；\n2. 中英文问答：识别语言并以对应语言回复；\n3. 概念梳理与思路拆解：把问题分成背景、关键点、下一步；\n4. 代码讨论：解释思路、排查方向、需要补充的信息；\n5. 失败回退：远程接口报错、超时或被限流时，自动切回本地引擎并给出可重试入口。\n\n暂不支持：联网搜索、实时数据、图片生成、本地大模型推理（本环境资源未验证通过）。'
        : 'In this release I can:\n1. Multi-turn chat: keep this session’s context and notes you provide;\n2. Bilingual Q&A: detect the language and reply in it;\n3. Concept breakdown: split a question into background, key points, next step;\n4. Code discussion: explain approach, debugging directions, missing info;\n5. Fallback: if a remote endpoint errors, times out, or is rate-limited, the app switches back to the local engine with a retry entry.\n\nNot supported: web search, live data, image generation, or running a local LLM (this environment’s resources were not verified as sufficient).',
      suggestions: (l) => l === 'zh' ? ['解释一下多轮对话的上下文机制', '远程接口失败时会怎样？'] : ['Explain how multi-turn context works', 'What happens when the remote endpoint fails?']
    },
    {
      id: 'thanks',
      test: (t) => /谢谢|感谢|thanks|thank you|appreciated/i.test(t) ? 2 : 0,
      answer: (ctx) => ctx.lang === 'zh' ? '不客气。还有需要继续展开的地方，直接接着说就行。' : 'You’re welcome. If you want to go deeper on any part, just continue here.',
      suggestions: () => []
    },
    {
      id: 'farewell',
      test: (t) => /再见|拜拜|bye|goodbye|see you|退出/i.test(t) ? 2 : 0,
      answer: (ctx) => ctx.lang === 'zh' ? '再见，会话记录保存在本机浏览器；下次打开可以从侧边栏继续。' : 'Bye. The conversation is stored in this browser; you can resume it from the sidebar next time.',
      suggestions: () => []
    },
    {
      id: 'time',
      test: (t) => /几点|日期|今天|时间|date|time|today|day/i.test(t) ? 2 : 0,
      answer: (ctx) => {
        const d = new Date();
        const s = d.toLocaleString(ctx.lang === 'zh' ? 'zh-CN' : 'en-US', { hour12: false });
        return ctx.lang === 'zh'
          ? `按本机设备时间，当前是：${s}。注意这是浏览器所在设备的本地时间，不是联网校准的服务器时间。`
          : `According to this device’s clock it is: ${s}. This is the local device time, not a network-synced server time.`;
      },
      suggestions: () => []
    },
    {
      id: 'code',
      test: (t) => /代码|编程|程序|bug|报错|调试|函数|python|javascript|java|代码|code|program|debug|error|function|algorithm|script/i.test(t) ? 3 : 0,
      answer: (ctx) => ctx.lang === 'zh'
        ? '关于代码问题，我按这个思路帮你拆：\n1. 目标：这段代码要完成什么输入输出；\n2. 现象：报错信息、出错位置、期望行为与实际行为；\n3. 排查方向：先缩小到最小复现片段，再检查输入边界、类型、异步顺序和依赖版本；\n4. 需要你补充：语言/框架、关键代码片段、完整报错堆栈。\n\n把这些发过来，我可以继续逐段分析。本地引擎不执行代码，也不保证未运行过的片段正确。'
        : 'For a coding problem, I break it down this way:\n1. Goal: the expected input and output;\n2. Symptom: error message, failing location, expected vs actual behavior;\n3. Debug path: reduce to a minimal reproduction, then check input edges, types, async order, and dependency versions;\n4. What to send: language/framework, the key snippet, and the full error stack.\n\nShare those and I can continue step by step. The local engine does not execute code and does not claim untested snippets are correct.',
      suggestions: (l) => l === 'zh' ? ['如何写最小复现片段？', '异步顺序常见问题有哪些？'] : ['How to make a minimal reproduction?', 'Common async-ordering pitfalls?']
    },
    {
      id: 'name-set',
      test: (t, ctx) => captureName(t, ctx.memory) ? 4 : 0,
      answer: (ctx) => ctx.lang === 'zh'
        ? `好的，我记下了：${ctx.memory.name}。这个备注只保存在本次会话的本机存储里，不会对外发送。`
        : `Got it, I’ll remember ${ctx.memory.name}. This note stays in local storage for this session and is not sent anywhere.`,
      suggestions: () => []
    }
  ];

  function fallback(ctx) {
    const l = ctx.lang;
    const lastUser = (ctx.history || []).filter((m) => m.role === 'user').slice(-1)[0];
    if (l === 'zh') {
      let text = '这个问题我先按现有信息梳理：\n';
      text += '1. 直接回应：你提到的内容我已收到；由于本地引擎不联网检索，我无法核实外部实时事实。\n';
      text += '2. 进一步分析：可以把问题拆成「目标—约束—下一步」三段，先明确要解决什么，再列出已知条件和限制，最后给出可执行的小步骤。\n';
      text += '3. 边界说明：如果问题依赖最新资讯、价格、接口状态或未运行过的代码结果，需要切换到已配置并通过测试的远程模型，或补充更多上下文。\n';
      if (lastUser) text += `\n你刚才说的是：“${lastUser.content.slice(0, 80)}”。可以补充背景、目标或具体限制，我接着往下分析。`;
      return text;
    }
    let text = 'Here’s how I reason from what I have:\n';
    text += '1. Direct response: I received your message; the local engine has no web access, so I cannot verify live external facts.\n';
    text += '2. Analysis: split the question into goal, constraints, and next step — state the target, list known conditions and limits, then give a small actionable step.\n';
    text += '3. Boundary: if the answer depends on fresh news, pricing, endpoint status, or untested code output, switch to a configured and tested remote model, or add more context.\n';
    if (lastUser) text += `\nYour last message was: “${lastUser.content.slice(0, 80)}”. Add background, goal, or constraints and I’ll continue.`;
    return text;
  }

  function splitChunks(text) {
    const parts = text.match(/[^。！？!?\n]+[。！？!?\n]?/g) || [text];
    return parts.filter(Boolean);
  }

  const brain = {
    meta: { id: 'local', label: '本地离线引擎', offline: true },
    detectLang,

    async reply({ text, history, memory, signal, onChunk }) {
      const lang = detectLang(text);
      const ctx = { text, history, memory: memory || {}, lang };
      let best = null, bestScore = 0;
      for (const rule of rules) {
        const score = rule.test(text, ctx);
        if (score > bestScore) { best = rule; bestScore = score; }
      }
      const full = best ? best.answer(ctx) : fallback(ctx);
      const suggestions = best && best.suggestions ? best.suggestions(lang) :
        (lang === 'zh' ? ['补充更多背景信息', '切换到远程模型回答'] : ['Add more background', 'Switch to a remote model']);

      if (typeof onChunk === 'function') {
        for (const chunk of splitChunks(full)) {
          if (signal && signal.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
          onChunk(chunk);
          await sleep(18);
        }
      }
      return { text: full, suggestions, lang, source: 'local' };
    }
  };

  window.DSHGO.brain = brain;
})();
