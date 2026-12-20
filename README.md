# DSHGO AI 对话（HTML5）

Builda H5 聊天演示应用 · 公开署名 `@snq360`。

## 简介

DSHGO 是一个可本地运行的 HTML5 AI 对话应用：

- **本地离线回复引擎**（`js/local-brain.js`）：浏览器内规则 + 知识库组织回答，不联网检索，无外部依赖；支持中英文识别、多轮上下文、会话内备注、流式分块输出与中断响应。
- **内置远程服务适配层**（`js/providers.js`）：OpenAI 兼容接口，模型列表由 `/models` 实时拉取，聊天走 `/chat/completions`，优先流式输出；失败、超时、跨域或无密钥时自动回退本地引擎。
- **Agent 面板**（`js/agents.js`）：通用对话、摘要、翻译、代码助手、系统自检、提示词辅助六个内置 Agent；选择后切换对应模式与提示词。Agent 只做前端文本处理与白名单自检，不提供 shell、文件读写或凭据访问。
- **有界并发任务队列**（`js/concurrency.js` + `js/worker.js`）：Web Worker 可用时把后台文本任务放到 Worker，不可用时主线程降级；队列按设备核心数限制在途任务，每个任务拥有独立上下文、结果与错误状态，可单独取消。
- **额度与 G 币**（`js/rules.js` 纯规则 + `js/app.js` 控制器）：每日免费条数、广告奖励消息与 G 币、G 币兑换消息；规则不依赖 DOM，可被冒烟测试直接验证。
- **Builda SDK 桥接**（`js/sdk-bridge.js`）：宿主环境存在时走 `Builda.runtime.ready()` 握手与 `Builda.privateKV` 存储；无宿主时降级本机浏览器存储。激励广告只调用真实 SDK 接口；宿主不可用或广告失败/关闭时不发放奖励，不模拟广告。

> 诚实边界：本地引擎是规则与知识库回答，不是训练出来的神经大模型；它不编造实时资讯、价格或未验证事实。远程模型的回答以服务商为准。

## 目录结构

```
index.html              页面入口（含 SDK 根路径引用 builda-sdk.js）
css/styles.css          样式（深浅色、响应式、安全区、Agent 卡片与面板）
js/local-brain.js       本地离线回复引擎
js/rules.js             额度 / G 币纯规则（无 DOM、无网络）
js/agents.js            内置 Agent 注册表与前端文本处理助手
js/concurrency.js       有界并发任务队列（隔离上下文 / 取消 / 错误隔离 / 去重）
js/worker.js            后台文本 Worker（仅离线格式化，无 DOM、无存储、无网络）
js/config.js            内置服务地址与构建期密钥占位（不允许在 UI 编辑）
js/providers.js         远程 OpenAI 兼容适配层（模型列表、错误分类、超时、流式、轮换）
js/sdk-bridge.js        Builda SDK 桥接（ready / privateKV / 激励广告 / 内购能力探测）
js/app.js               应用控制器：会话、额度、钱包、Agent、视图、主题、发送流水线、自检
test/smoke.js           Node 运行时冒烟测试
test/TEST_REPORT.md     测试结论、覆盖范围与未复核项
dist/                   打包后的运行时产物（仅 index.html / css / js）
dshgo-web.zip           上传用 H5 bundle
```

## 本地运行

方式一（Builda 本地 mock SDK，推荐用于联调）：

```bash
./.builda-agent/builda dev --web dist
```

方式二（纯静态服务器，无 SDK，桥接自动降级本机存储）：

```bash
cd dist && python3 -m http.server 18103
# 浏览器打开 http://127.0.0.1:18103/index.html
```

## 重新打包

```bash
rm -rf dist && mkdir -p dist/css dist/js
cp index.html dist/
cp css/styles.css dist/css/
cp js/local-brain.js js/rules.js js/agents.js js/concurrency.js js/worker.js js/config.js js/providers.js js/sdk-bridge.js js/app.js dist/js/
python3 - <<'PY'
import zipfile, pathlib
root = pathlib.Path('dist')
with zipfile.ZipFile('dshgo-web.zip', 'w', zipfile.ZIP_DEFLATED) as z:
    for p in sorted(root.rglob('*')):
        if p.is_file():
            z.write(p, p.relative_to(root))
PY
./.builda-agent/builda bundle-check dshgo-web.zip
./.builda-agent/builda publish dshgo-web.zip
```

bundle 只包含运行时文件；不含 `.builda-agent/`、测试源码以外的构建临时文件、`.env`、`node_modules`、sourcemap 或缓存。SDK 文件本身不打入 zip，运行时由 Builda 宿主按 manifest 契约注入。

## 内置服务与密钥边界

- 内置服务地址在 `js/config.js` 的 `service.baseURL`；模型 id 来自服务端 `/models` 返回，代码不硬编码模型名。
- `service.apiKey` 在本交付中为空；真实密钥应在构建期注入受保护的本地配置，**界面不展示也不提供密钥或地址输入框**，应用不支持添加第三方自定义 provider。
- **静态 H5 无法完全隐藏打包进前端的密钥**：浏览器开发者工具可读取前端代码与请求头。若密钥必须保密，请改为后端代理：前端只访问自有后端，后端持有密钥并转发请求。
- 本机浏览器存储清除后会丢失会话、设置、额度与余额；Builda 宿主运行时使用 `privateKV`。

## 跨域（CORS）边界

- 已核对 Builda SDK 0.42.0 类型定义：公开方法仅覆盖 privateKV、配置表、运行时、音频、麦克风、广告、内购、排行榜、事件、身份与资源 URL，**不提供通用 HTTP / fetch 请求代理**；本应用没有可转发远程请求、隐藏密钥的官方桥接通道。
- 纯静态前端无法绕过服务端 CORS：浏览器会拦截缺少 `Access-Control-Allow-Origin` 的响应读取；当请求根本没有收到响应时，「网络不可达」与「跨域被拦截」在浏览器侧表现为同类 `TypeError`，前端不能可靠拆分这两种失败，错误提示如实合并说明。
- 2026-12-20 服务端探测：上游 `https://apihub.agnes-ai.com/v1` 的 `/models`、`/chat/completions`（GET、POST、OPTIONS）均返回 503（envoy `upstream connect error ... connection timeout`），响应头中未出现 `Access-Control-Allow-Origin` 等 CORS 字段。上游恢复前无法核验正式响应头、预检行为与返回 JSON 格式。
- 错误分类：已收到 HTTP 响应时按 401（密钥无效）、403（访问拒绝）、429（限流）、5xx（服务端错误）分别归类；未收到响应时提示网络不可达或跨域拦截，并回退本地离线引擎。应用不声明「跨域已解决」；上游恢复后需重新核验两个端点的 CORS 响应头、状态码与返回结构。

## Agent 清单

| Agent | 职责 | 能力 | 状态 |
| --- | --- | --- | --- |
| 通用对话 | 多轮中英问答，保持上下文 | 上下文、语言识别、离线回复 | 可用 |
| 摘要助手 | 本地文本要点提炼 | 要点提炼、段落归纳 | 可用 |
| 翻译助手 | 翻译框架与对照思路 | 语言识别、翻译框架；译文需远程模型或人工核对 | 受限 |
| 代码助手 | 报错拆解与排查方向 | 问题拆解、调试思路、风险提示；不执行代码 | 可用 |
| 系统自检 | 预定义状态检查 | SDK / 存储 / 额度 / 服务 / 脚本加载 | 可用 |
| 提示词辅助 | 结构化提示词草稿 | 角色、目标、背景、约束、输出格式模板 | 可用 |

## 并发模型（前端边界）

- **线程模型**：纯静态 H5，**没有 Node 进程、后端线程池或操作系统线程**。主线程负责 UI 渲染与异步请求；Web Worker（浏览器支持时）承担摘要 / 提示词 / 翻译草稿等后台文本任务；Worker 不可用时自动降级为主线程异步执行，UI 状态如实标注。
- **并行度**：并发上限取 `min(设备核心数 navigator.hardwareConcurrency, 内置上限 4)`，资源不足不会硬凑固定线程数；实际核心数、上限与 Worker 可用性显示在 Agent 面板队列头部与系统自检中。
- **任务隔离**：每个子任务持有独立上下文对象、结果与错误状态；任务失败只影响自身，不污染队列中其他任务；重复 `key` 的在途任务不会重复入队。
- **取消与清理**：排队中或运行中的任务可单独取消（`AbortController` 中止信号）；已完成 / 失败 / 取消的任务可一键清理；队列空闲后 `allSettled` 解除等待。
- **请求边界**：模型请求沿用适配层的 30 秒超时、错误分类与信号中止；队列限制在途并发以避免请求风暴；远程接口失败仅回退对应任务，不拖垮整个队列。
- **未实现项**：当前不存在后端沙箱、进程池或多机调度；未来若接入后端，需先做命令白名单、参数校验、破坏性操作确认与审计记录。

## 参考开源项目（仅借鉴交互与分类思路，未复制源码、图片或文案）

- [LibreChat](https://github.com/danny-avila/LibreChat) — MIT License；参考会话组织与多 Agent 分区的界面思路。
- [AnythingLLM](https://github.com/Mintplex-Labs/anything-llm) — MIT License；参考任务型工作区的分类方式。
- [Ollama](https://github.com/ollama/ollama) — MIT License；本地模型运行方式的背景参考；本项目未捆绑其代码或模型。

## 额度、G 币与激励广告

- 每日免费 10 条消息；激励广告完整观看后 `+5` 条消息、`+10` G 币；`10` G 币兑换 `5` 条消息。
- 广告加载有 12 秒超时；超时、中途关闭、失败、宿主无广告或并发 BUSY 均不发奖；关闭弹窗会使在途请求失效，迟到结果不会改动额度或余额。
- 无宿主 / SDK 未提供广告能力时，奖励入口显示为不可用状态，不模拟播放、不预发奖励。
- **支付边界**：本应用 manifest 未配置内购商品（`payPoints`），不发起真实购买订单、不伪造支付回调或到账；G 币余额为本地演示数据。宿主内购接口仅做能力探测，未在缺少商品配置时调用 `showPayPanel`。

## 安全边界

- 应用运行在浏览器前端，**不提供**远程 Linux Shell、命令拼接、系统目录读写、凭据/密钥文件读取或外联下载执行。
- Agent 的摘要、翻译、提示词整理均为前端本地文本处理；系统面板自检只运行预定义状态检查，不是终端模拟器。
- 未来若接入后端沙箱，必须先具备命令白名单、参数校验、破坏性操作确认与审计记录；当前版本不开放此类通道。

## 已验证与未复核

见 `test/TEST_REPORT.md`。重点未复核项：真机手机浏览器布局、Builda App 内真实广告、内购与 KV 行为、内置服务在浏览器端的连通性与 CORS、模型列表真实返回、长文本与并发会话的真机性能。
