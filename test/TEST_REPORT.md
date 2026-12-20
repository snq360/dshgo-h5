# DSHGO 测试报告

测试时间：2026-12-20（UTC+8）。环境：Cloud VM，Linux，4 vCPU，7.9 GiB RAM，磁盘 9.7 GiB 可用；Node 22.23.4，Python 3.12.11；Builda CLI 0.4.212，SDK 0.42.0，engine=h5，sdk-compat=ok。

## 验证级别说明

- **A · Node 运行时冒烟**：`test/smoke.js` 真实执行本地引擎、规则、Agent 注册表、适配层与桥接逻辑。
- **B · 无头 Chromium 启动检查**：真实浏览器加载静态产物，校验 DOM 渲染标记、控制台错误与禁用控件存在性。
- **C · 代码静态走查**：逻辑已审阅，但未在运行时点击触发。
- **D · 未复核**：真机 / Builda App 宿主运行时行为，本次环境无法覆盖。

## 一、接口与环境探测结果（实测，2026-12-20）

### 内置服务端点（OpenAI 兼容）

| 端点 / 方法 | VM 状态（2026-12-20） | 响应头与结论 | 浏览器 CORS |
| --- | --- | --- | --- |
| `GET /v1/models` | HTTP 503，envoy `upstream connect error ... connection timeout`；另一次探测返回空回复（curl 52） | 响应为纯文本，未出现 `Access-Control-Allow-Origin`；未取得模型列表 JSON；`config.service.apiKey` 为空，远程补全不可用，回退本地引擎 | 未复核 |
| `OPTIONS /v1/models`（预检） | HTTP 503 | 未返回 `Access-Control-Allow-Origin`、`Access-Control-Allow-Methods`、`Access-Control-Allow-Headers`；预检在当前不可达状态下无法通过 | 未复核 |
| `OPTIONS /v1/chat/completions`（预检） | HTTP 503 | 同上，无 CORS 响应头 | 未复核 |
| `POST /v1/chat/completions` | HTTP 503，上游连接超时 | 纯文本错误体，无 CORS 头；补全请求未在带合法密钥的浏览器环境跑通 | 未复核 |

**SDK 代理能力核对**：已读取 SDK 0.42.0 类型定义与指南，公开方法为 privateKV、配置表、runtime、音频、麦克风、广告、内购、排行榜、事件、whoami、requestToken、serverTime、roleInfo 等；**不存在通用 HTTP/fetch 代理或请求转发桥接**，无法借助宿主隐藏密钥或绕过 CORS。

**结论**：本次探测未从 VM 拉到模型列表，也未在浏览器端复核连通性。应用不预设、不硬编码任何模型名；模型选项只能来自服务端 `/models` 的真实返回。列表为空、请求失败或密钥无效时，界面如实显示失败原因，不伪造模型条目。已收到响应时错误按 401 / 403 / 429 / 5xx 分类；未收到响应时提示网络不可达或跨域拦截（浏览器对二者通常不暴露状态码），本地离线引擎兜底，不声明跨域已解决。

**上游恢复后待复核清单**：① `/models` 与 `/chat/completions` 的 `Access-Control-Allow-Origin`、`Access-Control-Allow-Methods`、`Access-Control-Allow-Headers`；② 预检 OPTIONS 状态码；③ 模型列表 JSON 结构（`data[].id` / 裸数组兼容路径）；④ 补全响应 `choices[0].message` 结构与流式 SSE 分块格式；⑤ 浏览器端真实可达性、首 token 延迟与 401/429/5xx 回退表现。

### 本地大模型评估

- 资源：4 CPU / 7.9 GiB 内存 / 9.7 GiB 磁盘；无已安装的 LLM 推理运行时与模型权重。
- 决策：**未接入本地模型**。在依赖安装、模型下载体积、内存占用与可运行性未全部实测通过前，不满足接入条件；避免伪造「本地大模型」能力。当前本地能力为规则 + 知识库离线引擎。

## 二、功能用例

| # | 用例 | 预期 | 结果 | 级别 |
| --- | --- | --- | --- | --- |
| 1 | 空输入发送 | 不产生消息、不扣额度 | 输入 trim 后为空直接返回；浏览器点击未触发 | C |
| 2 | 中文正常问答 | 中文回复、带建议条目 | PASS（问候规则命中，语言 zh，建议非空） | A |
| 3 | 英文正常问答 | 英文回复，标注离线边界 | PASS（回退路径命中，lang=en，含 offline/边界说明） | A |
| 4 | 代码类问题 | 结构化拆解：目标—现象—排查—补充信息 | PASS（复现片段/报错/堆栈关键词命中） | A |
| 5 | 会话内记忆姓名 | 备注写入会话 memory 并被后续引用 | PASS（`memory.name` 捕获成功） | A |
| 6 | 多轮上下文连续 | 回复参考上一轮用户消息 | PASS（follow-up 引用历史内容） | A |
| 7 | 回复中断 | AbortController 信号中止，不静默挂死 | PASS（abort 标记向上抛出） | A |
| 8 | 远程配置缺失 | 不抛异常，返回明确失败状态 | PASS（status=0，缺配置错误信息） | A |
| 9 | 远程主机不可达 | 归类为网络错误，本地回退 | PASS（连接拒绝，ok=false，未抛未捕获异常） | A |
| 10 | 广告奖励规则 | 完整观看 `+5` 条消息、`+10` G 币；纯规则不改入参 | PASS（bonus 2→7、coins 4→14，原对象不变异） | A |
| 11 | G 币兑换 | 余额不足拦截；足额扣 10 币加 5 条消息 | PASS（coins=3 拦截；coins=12 → coins=2、bonus 1→6） | A |
| 12 | Agent 注册表 | 6 个 Agent、id 唯一、状态合法、默认回退、模式与提示词齐全 | PASS（`list()` 长度 6，`STATUS` 校验通过，未知 id 回退默认） | A |
| 13 | Agent 文本助手 | 摘要输出要点列表；提示词草稿含角色/目标/背景/约束/格式；翻译框架含边界说明 | PASS（三个格式化函数输出非空且含约定小节） | A |
| 14 | 模型列表解析 | 兼容 `data[]` / 裸数组 / 名称缺省；非法输入返回空数组 | PASS（两种结构解析正确；字符串/null 输入返回 `[]`） | A |
| 15 | 请求体构造 | 使用选中模型、保留历史消息、标记流式 | PASS（`buildChatBody` model=selected-model，messages 完整，stream=true） | A |
| 16 | 校验与内置源 | 缺地址/缺模型被拒绝；内置源字段映射正确；无地址返回 null；无自定义预设导出 | PASS（validate/validateBase、builtInSource 分支全部通过；`listPresets` 不存在） | A |
| 17 | 模型列表获取（mock） | 成功解析 2 个模型；401 标记失败；网络拒绝标记 status=0；CORS 拦截错误单独归类 | PASS（注入 mock fetch 四路结果：成功 / 401 / 网络失败 / CORS 拦截，均符合预期） | A |
| 18 | 激励广告发奖 | 仅 SDK 返回 `success: true` 后 `+5`；其余结果不发奖 | 桥接层 PASS：`earned`；应用层额度累加与存档逻辑审阅通过，未在浏览器驱动 mock 弹窗 | A（桥接）/ C（UI） |
| 19 | 广告未完成 / 失败不发奖 | `ok:false`、`success:false`、异常、BUSY 均不增加额度 | 桥接层 PASS：`skipped` / `failed` / `busy` 三路分类正确；应用层不发奖分支审阅通过 | A（桥接）/ C（UI） |
| 20 | 广告加载超时 | SDK promise 不 settle 时不能永久停留「准备中」；12s 超时退出且不发奖 | 桥接层 PASS：永不 resolve 的 promise 在短测试超时下返回 `timeout`；应用层 watchdog 审阅通过 | A（桥接）/ C（UI） |
| 21 | 防重复请求与过期结果忽略 | 加载中拒绝二次打开；关闭后在途迟到结果不得改动额度 | 状态机 `state.ad = {status, requestId, timer}`：重入 return；关闭递增 requestId 使在途结果失效；`settleReward` 比对 reqId。代码审阅通过，未在浏览器连续点击实测 | C |
| 22 | 弹窗可见性与关闭路径 | 关闭按钮深浅色可见、最小触控高度 44px、安全区留白；遮罩点击可关闭；失败/不可用有明确文字 | `[hidden]{display:none!important}` 修复 `.modal{display:flex}` 覆盖问题；无头 Chromium 校验弹窗保留 `hidden`，控制台无 JS 错误；按钮点击与遮罩关闭未在浏览器触发 | B（DOM）/ C（交互） |
| 23 | 应用启动渲染 | 欢迎区、建议按钮、会话按钮、额度芯片、来源芯片出现在 DOM | PASS：无头 Chromium 加载后检测到欢迎区、建议、额度芯片（剩余 10）、奖励弹窗；stderr 无 uncaught/reference/type/syntax 错误 | B |
| 24 | Agent 面板 DOM | `agent-list`、`service-status` 容器渲染；四个视图容器齐全；非默认视图保留 `hidden` | PASS：无头 Chromium 检测到 `view-chat/agents/wallet/system`、`agent-list`、`service-status`、`wallet-coins`、`system-info`、`check-list` | B（DOM）/ C（交互） |
| 25 | 禁用控件检查 | 界面不存在密钥/地址输入框，不存在第三方自定义源卡片或预设下拉 | PASS：无头 DOM 中 `input[type=password]` 数量为 0；源码与 DOM 无 preset/source-list/source-save 残留标识 | B |
| 26 | 静态资源加载 | index.html / css / js 全部正常加载 | PASS（静态服务器探测；仅 favicon 404，无功能影响） | B |
| 27 | 包体校验 | bundle-check 通过，仅含运行时文件 | PASS：`bundle=ok`，`bundle-engine=h5`，`sdk-injected=ok`；包内文件清单见第四节 | A（CLI） |
| 28 | 运行时并发报告 | 上限 1–4、声明无后端线程池、不伪造固定 OS 线程数 | PASS：`describeRuntime` 返回核心数、上限、Worker 可用性与「无 Node 进程/线程池」说明 | A |
| 29 | 并发上限不突破 | 6 个任务在并发上限 2 下执行，在途峰值 ≤ 2 | PASS：`maxRunning ≤ 2`，全部任务 `done` 且结果与上下文一致 | A |
| 30 | 任务上下文隔离 | 每个任务独立上下文，互不污染 | PASS：两个任务 `context` 不同对象，各自 `context.n` 保留私有结果 | A |
| 31 | 错误隔离 | 单个任务失败不影响队列其他任务 | PASS：失败任务 `failed` 且错误含 `boom`；前后两个任务均 `done` | A |
| 32 | 取消排队任务 | 排队中任务可取消，状态置 `canceled`，不进入运行 | PASS：先占用唯一槽位，第二个任务保持排队后取消成功 | A |
| 33 | 取消运行任务 | 运行中任务经 AbortController 中止，状态 `canceled` | PASS：信号中止后任务标记 `canceled` | A |
| 34 | 重复请求去重 | 相同 `key` 的在途任务返回同一实例，不重复入队 | PASS：两次 `enqueue` 返回同一任务对象 | A |
| 35 | 结束清理与队列完成 | 已结束任务可清理；队列空闲后 `allSettled` 解除等待 | PASS：`clearFinished` 清空已结束任务；`allSettled` 在全部完成后 resolve | A |

## 三、SDK 能力核实（SDK 0.42.0 类型定义 + 指南文档）

| 能力 | 真实 API | 本应用处理 |
| --- | --- | --- |
| 启动握手 | `Builda.runtime.ready()` | 初始化首步调用；无宿主时静默降级 |
| 私密存储 | `Builda.privateKV.get/set` | 有宿主优先使用；失败/无宿主降级 localStorage |
| 激励广告 | `Builda.ad.showRewardAd(posId)` → `Result<{success, transId}>` | `success===true` 才发奖；`ok:false`、关闭、宿主不可用、超时、BUSY 均不发奖；桥接层 12s 超时 race，outcome 分类 `earned/skipped/failed/busy/timeout/unsupported`；`posId=dshgo_quota`，仅统计标识 |
| 内购能力 | `Builda.iap.showPayPanel(saleId, opts)` / `claim(orderId)` / `getPendingOrderIds()` | 仅探测宿主 `iap` 对象是否存在；manifest 未配置 `payPoints`，应用不调用支付面板、不构造订单；G 币余额为本地演示，不伪造支付回调或到账 |
| 身份 | `Builda.whoami()` | 本应用额度与会话不依赖玩家身份；未调用 |

未使用任何第三方广告 SDK、广告位 ID 或自造奖励校验接口。

## 四、打包与上传记录

- `builda check`：engine=h5，sdk=ok，sdk-compat=ok，builda-notices=0，grant=present。
- `bundle-check dshgo-web.zip`：`bundle=ok`，`bundle-engine=h5`，`sdk-injected=ok`；包内运行时文件为 `index.html`、`css/styles.css`、`js/local-brain.js`、`js/rules.js`、`js/agents.js`、`js/concurrency.js`、`js/worker.js`、`js/config.js`、`js/providers.js`、`js/sdk-bridge.js`、`js/app.js`（共 11 个）。
- `builda publish dshgo-web.zip`：`action=update-draft`，`sync=ok`，stage=`pending-app-publish`；gameId `GD:46855180:2`；orientation `portrait`；bundleVersion `409c50feb198ee3d0d92b5811910a660`；bundleSize 34865 字节；bundleMd5 `74c12d630d78dc8eeb53dd5ae0dbf0c7`；bundle-compat=ok。上传包不含源码文档、`.env`、缓存、`node_modules`、sourcemap 与 SDK 文件本体。

### 公开仓库

- 仓库：https://github.com/snq360/dshgo-h5 （公开，MIT License，署名 `@snq360`）
- 仓库文件：`index.html`、`css/styles.css`、`js/` 九个脚本（local-brain、rules、agents、concurrency、worker、config、providers、sdk-bridge、app）、`test/smoke.js`、`test/TEST_REPORT.md`、`README.md`、`LICENSE`、`.gitignore`；`.builda-agent/`、`dist/`、zip、依赖与本地密钥配置不入库。
- 参考开源项目与许可证见 README「参考开源项目」一节：LibreChat（MIT）、AnythingLLM（MIT）、Ollama（MIT）；仅借鉴交互与分类思路，未复制源码、图片或文案。

## 五、未复核 / 限制清单

1. **内置服务真实连通性**：VM 探测 503 / 空回复；浏览器端可达性、CORS、模型列表真实条目、补全流式表现与首 token 延迟均未复核（D）。
2. **Agent 切换交互**：卡片渲染与选中态由代码生成；无头环境未模拟点击切换、未验证切换后远程 system prompt 注入效果（C）。
3. **真机手机布局**：竖屏优先、侧边栏折叠、触控目标、安全区与横竖屏适配为代码实现；未在真实手机浏览器或 WebView 截图复核（D）。
4. **Builda App 宿主行为**：`privateKV` 持久化、激励广告弹窗、发奖回执、宿主安全区胶囊按钮避让，需在 App 草稿预览中验证（D）。
5. **远程模型浏览器表现**：延迟、流式 SSE、CORS、401/429/5xx 回退仅做了 Node 层错误分类；未接真实 Key 在浏览器端跑通（D）。
6. **额度持久化**：本机 localStorage 清除即丢失；宿主环境 KV 行为未实测（D）。
7. **长文本与并发**：队列隔离、取消、错误回收与上限已在 Node 层验证；未执行超长消息、多会话并发压测；真机上 Worker 线程调度、后台任务生命周期与并行远程请求表现未复核（C/D）。
8. **本地引擎深度**：规则知识库覆盖常见问候、能力介绍、代码思路与诚实回退；不具备事实检索、数学计算执行与联网信息更新能力。
9. **界面参考来源**：公开检索到的通用聊天形态（会话列表、消息流、模型/状态切换、打字与排队态）；本应用布局、图标、文案均为原创，未复制受版权保护的素材。
10. **前端安全边界**：应用不提供远程 Linux Shell、命令拼接、系统目录读写、凭据/密钥文件读取或外联下载执行；Agent 摘要/翻译/提示词整理为本地文本处理，自检只运行预定义状态检查，不是终端模拟器。未来后端沙箱必须先具备命令白名单、参数校验、破坏性操作确认与审计记录，当前版本不开放此类通道。
11. **静态密钥限制**：静态 H5 无法完全隐藏打包进前端的密钥；密钥保密应通过后端代理实现（见 README「内置服务与密钥边界」）。
