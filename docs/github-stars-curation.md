# GitHub Stars 精选筛选规范与入库清单

> **数据来源**：`https://github.com/JavaArthur?tab=stars`（全量 314 项 Star 仓库）  
> **基准时间**：`2026-12-07` ｜ **结构化数据集**：[`data/github-stars-curated.json`](../data/github-stars-curated.json) ｜ **导入工具**：[`scripts/import-github-stars.mjs`](../scripts/import-github-stars.mjs)

## 一、总览与筛选漏斗

| 指标 | 数量 | 说明 |
|---|---:|---|
| GitHub Star 原始总数 | **314** | 通过 `gh api --paginate` 全量去重统计 |
| 活跃度分布（近 3 月 / 3~6 月 / 超 6 月 / 已归档） | 228 / 19 / 60 / 7 | 严格以 `pushed_at` 与 `archived` 衡量 |
| **精选入选总数** | **79** (25.2%) | 100% 满足 `pushed_at >= 2026-10-18`、非归档、非 Fork、2026 主流生态 |
| ├─ 进入 `/tools`（工具收藏） | **45** | Top 20 首批公开（含 2 项草稿升级）+ 25 项私密草稿（`is_hidden=1`） |
| └─ 进入 `/admin/library` & `/labs` 参考 | **34** | 归入 5 个主题资料集（新建 3 个 + 复用 2 个） |
| **严格剔除总数** | **235** (74.8%) | 含 `n8n`/`dify`/`coze-studio`/`MaxKB`/`langchain` 等非主流或过时工具、停更/归档仓库、代理翻墙与无关杂项 |

## 二、核心筛选红线与安全边界

1. **强活跃度门槛**：离线精选数据集要求 `pushed_at >= 2026-10-18`（近 2 个月持续维护），`--sync-live` 增量同步要求近 6 个月（180 天）内活跃更新；一律拒绝 `archived=true`、`disabled=true` 与 `fork=true` 仓库。
2. **2026 主流生态导向**：聚焦 Code-first AI Agent Harness、Agent Skills、SDD 规范驱动、MCP/数据抽取、AI 设计/编程视频、内容自动化与 Cloudflare/Java AI 工程。
3. **明确黑名单剔除**：彻底拒绝 `n8n`（含 `n8n-workflows`、`n8n-mcp`）、`dify`、`coze-studio`、`MaxKB`、`langchain`、`bolt.diy`、旧代生图/静态提示词库、代理翻墙客户端（`v2rayN` / `clash-verge-rev` 等）及灰色中转引流仓库。
4. **链接与数据合规**：所有收录链接严格限制为无凭据 `https://` URL，100% 满足 `lib/url.ts` 与 `lib/library/validation.ts` 校验，不包含任何密钥、本地路径或旧 fork 身份信息。
5. **先备份再写生产 D1**：使用 `--target remote --apply` 时脚本会强制先执行 `wrangler d1 export` 备份到本地未追踪临时目录（`.wrangler/backups/`），备份失败立即中止。

## 三、现有生产库重叠处理策略

| 仓库 | 生产库现状 | 导入策略 |
|---|---|---|
| [`2dust/v2rayN`](https://github.com/2dust/v2rayN) | tool:4 (V2Ray) | 建议在后台改为私密（is_hidden=1），不适合公开工作室技术品牌 |
| [`baidu/Unlimited-OCR`](https://github.com/baidu/Unlimited-OCR) | tool:5 (Unlimited-OCR 2｜百度多页与超长文档解析模型) | 保留/转正公开并更新精选元数据 |
| [`langchain-ai/langchain`](https://github.com/langchain-ai/langchain) | inbox:agent-7919fc88ceb092ca307555029faf2671d482918672f81c18961296f78ed2c0b8 (待办：学习 LangChain) | 不建议入 `/tools`，保留为旧收集箱历史记录或归档 |
| [`Leonxlnx/taste-skill`](https://tasteskill.dev/) | tool:1 (Taste Skill) | 已公开保留，可按精选模板润色标题/简介/标签 |
| [`obra/superpowers`](https://github.com/obra/superpowers) | tool:14 (Superpowers：先把规格问清楚，再按计划让子代理做 TDD) | 保留/转正公开并更新精选元数据 |
| [`rtk-ai/rtk`](https://github.com/rtk-ai/rtk) | tool:3 (RTK token节省) | 已公开保留，可按精选模板润色标题/简介/标签 |
| [`Vincentwei1021/video-shotcraft`](https://github.com/Vincentwei1021/video-shotcraft/tree/main) | inbox:agent-b9b153edf64d43e1f51e52ce06c145d6453d47915fcee6b3834360af83027df0 (video-shotcraft｜产品宣传片镜头库与 Remotion 制作工作流) | 从收集箱整理归档至资料库对应主题资料集 |
| [`yzfly/awesome-design-html`](https://github.com/yzfly/awesome-design-html) | tool:2 (云中江树-前端Skill) | 已在 `/tools` 公开（#2，211★，2026-11 活跃）；热度偏小众，可保留作个人常用收藏或用 `awesome-design-md` / `taste-skill` 替代 |

## 四、精选进入 `/tools` 工具收藏清单（共 45 项）

> 默认 `--publish-tier top` 会将 **Top 20** 项（含全部 📌 置顶项及 `obra/superpowers`、`baidu/Unlimited-OCR` 草稿升级项）以 `is_hidden=0` 与完整 `published_payload` 公开上架 `/tools`，其余 **25** 项以 `is_hidden=1` 草稿入库供后台人工审校。

### 4.1 AI Agent 编排与运行时（8 项）

| 中文精炼名 | 仓库 / 链接 | Stars | 最后更新 | 类型 | 批次 | 状态 | 简介与推荐理由 |
|---|---|---:|---|---|---|---|---|
| **OpenClaw · 跨平台个人智能体** 📌 | [`openclaw/openclaw`](https://github.com/openclaw/openclaw) | 395,770 | 2026-12-07 | `repo` | 🚀 Top 20 首批公开 | 🆕 新增 | 跨操作系统、跨平台的开源个人 AI 智能体框架，拥有活跃的 Skills 插件注册生态。 **理由**：2026 年最具代表性的个人级通用 Agent 开源标杆（39.5 万 Star、日更），适合研究自主代理与本地执行边界。 |
| **DeepSeek Harness · 插件化智能体底座** 📌 | [`deepseek-ai/deepseek-harness`](https://github.com/deepseek-ai/deepseek-harness) | 291,824 | 2026-12-05 | `repo` | 🚀 Top 20 首批公开 | 🆕 新增 | DeepSeek 官方开源的「万物皆插件」AI Agent 运行底座，基于 Cordis 插件体系构建。 **理由**：头部大模型厂商官方推出的下一代 Agent Harness 架构，29 万+ Star，代表 2026 插件化代理演进方向。 |
| **Hermes Agent · 自成长智能体** 📌 | [`NousResearch/hermes-agent`](https://github.com/NousResearch/hermes-agent) | 268,905 | 2026-12-07 | `repo` | 🚀 Top 20 首批公开 | 🆕 新增 | 支持持续学习与长期协作的开源 AI Agent 系统，强调跨会话进化与个人知识协同。 **理由**：26.8 万 Star 头部开源 Agent，且与本站既有 Hermes 知识闭环高度同源，是工作室技术栈核心拼图。 |
| **OpenCode · 开源终端编码代理** 📌 | [`anomalyco/opencode`](https://github.com/anomalyco/opencode) | 231,549 | 2026-12-07 | `repo` | 🚀 Top 20 首批公开 | 🆕 新增 | 开源跨模型终端 Coding Agent，原生支持多 LLM 提供商、工具调用与现代 TUI 体验。 **理由**：23.1 万 Star、日更维护的开源 Coding Agent 旗舰，不绑定单一闭源厂商，是终端 AI 编程核心替代方案。 |
| **Orca · 多编码代理舰队编排** | [`stablyai/orca`](https://github.com/stablyai/orca) | 162,241 | 2026-12-07 | `repo` | 📝 草稿入库 | 🆕 新增 | 复用现有订阅（Claude Code、Codex、Agy 等），在桌面、移动端与远程统一编排多 Agent 舰队。 **理由**：16.2 万 Star 高活跃工程编排利器，把单代理对话升级为多 Worktree 并行调度与远程监控。 |
| **Gemini CLI · Google 官方终端代理** | [`google-gemini/gemini-cli`](https://github.com/google-gemini/gemini-cli) | 109,731 | 2026-12-07 | `repo` | 📝 草稿入库 | 🆕 新增 | Google 官方开源的终端 AI Agent，原生集成 Gemini 能力与 MCP 客户端生态。 **理由**：近 11 万 Star、持续日更的大厂官方开源 CLI Agent，架构清晰且具备完整 MCP 工具链支持。 |
| **Multica · 人机协同任务看板** | [`multica-ai/multica`](https://github.com/multica-ai/multica) | 59,411 | 2026-12-07 | `repo` | 📝 草稿入库 | 🆕 新增 | 可自托管的共享任务看板，让人类开发者与多个 AI Coding Agent 以队友身份协同交付。 **理由**：5.9 万 Star、Go 构建的高性能自托管协同平台，切中团队级 Agent 任务分发与状态追踪痛点。 |
| **Herdr · Rust 编码代理运行时** | [`herdrdev/herdr`](https://github.com/herdrdev/herdr) | 54,604 | 2026-12-05 | `repo` | 📝 草稿入库 | 🆕 新增 | 用 Rust 打造的轻量级 Coding Agent 专属运行时，统一管理终端会话、窗格与多代理并发。 **理由**：5.4 万 Star、高频迭代的底层运行时基础设施，适合长期驻留和编排多个命令行编码代理。 |

### 4.2 Agent Skills 与上下文工程（7 项）

| 中文精炼名 | 仓库 / 链接 | Stars | 最后更新 | 类型 | 批次 | 状态 | 简介与推荐理由 |
|---|---|---:|---|---|---|---|---|
| **Superpowers · 工程化 Agent Skills 方法论** 📌 | [`obra/superpowers`](https://github.com/obra/superpowers) | 334,228 | 2026-11-28 | `repo` | 🚀 Top 20 首批公开 | 📝 已有（草稿转正） | 面向编码代理的完整软件工程 Skills 体系：先澄清规格与计划，再驱动子代理按 TDD 交付。 **理由**：33.4 万 Star 现象级工程方法论，显著提升 Agent 交付确定性与代码质量（生产库已有私密草稿 #14，建议公开）。 |
| **ECC · Agent Harness 性能优化系统** | [`affaan-m/ECC`](https://github.com/affaan-m/ECC) | 317,983 | 2026-12-07 | `repo` | 🚀 Top 20 首批公开 | 🆕 新增 | 面向 Claude Code / Codex 的综合能力增强体系，涵盖 Skills、直觉记忆、安全护栏与研究优先开发流。 **理由**：31.8 万 Star、日更维护的顶级 Harness 工程实践集合，系统化解决长程编码代理的质量与安全问题。 |
| **Anthropic Skills · 官方 Agent Skills 标准库** | [`anthropics/skills`](https://github.com/anthropics/skills) | 205,365 | 2026-12-04 | `repo` | 🚀 Top 20 首批公开 | 🆕 新增 | Anthropic 官方维护的 Agent Skills 公开仓库，定义 Skill 目录规范与高频参考实现。 **理由**：20.5 万 Star 的行业事实标准仓库，编写与审计自定义 Skill 的权威第一手参考。 |
| **GitHub Spec Kit · 官方规范驱动开发工具包** | [`github/spec-kit`](https://github.com/github/spec-kit) | 154,276 | 2026-12-04 | `repo` | 🚀 Top 20 首批公开 | 🆕 新增 | GitHub 官方推出的 SDD（Spec-Driven Development）工具套件，打通 PRD、规格与 AI 实现闭环。 **理由**：15.4 万 Star 官方旗舰工具，将 AI 编程从「即兴提示词」升级为可评审、可追溯的规格驱动工程。 |
| **OpenSpec · 轻量级 AI 编程规格工作流** | [`Fission-AI/OpenSpec`](https://github.com/Fission-AI/OpenSpec) | 76,598 | 2026-12-07 | `repo` | 📝 草稿入库 | 🆕 新增 | 专为 AI 编程助手设计的轻量级规范驱动开发框架，用结构化变更提案约束复杂代码改动。 **理由**：7.6 万 Star、日更活跃，比传统重流程更贴合中小型仓库与个人全栈项目的日常迭代。 |
| **Claude-Mem · 跨会话持久化记忆引擎** | [`thedotmack/claude-mem`](https://github.com/thedotmack/claude-mem) | 122,096 | 2026-12-07 | `repo` | 📝 草稿入库 | 🆕 新增 | 自动捕获编码代理的会话操作，通过 AI 压缩沉淀并在新会话按需注入持久化上下文。 **理由**：12.2 万 Star、持续日更，有效解决长周期项目中 Agent 跨会话失忆与重复踩坑难题。 |
| **Claude HUD · 代理运行态实时抬头显示** | [`jarrodwatts/claude-hud`](https://github.com/jarrodwatts/claude-hud) | 29,352 | 2026-12-06 | `repo` | 📝 草稿入库 | 🆕 新增 | 在终端状态栏实时可视化上下文窗口占用、活跃工具调用、运行中子代理与待办进度。 **理由**：2.9 万 Star 高口碑轻量插件，让黑盒运行的 Coding Agent 拥有透明可观测的状态面板。 |

### 4.3 MCP、数据抽取与 LLM 网关（11 项）

| 中文精炼名 | 仓库 / 链接 | Stars | 最后更新 | 类型 | 批次 | 状态 | 简介与推荐理由 |
|---|---|---:|---|---|---|---|---|
| **Firecrawl · AI 网页知识抓取引擎** | [`firecrawl/firecrawl`](https://github.com/firecrawl/firecrawl) | 217,822 | 2026-12-06 | `repo` | 🚀 Top 20 首批公开 | 🆕 新增 | 把任意网站转换为干净 Markdown 与结构化数据的开源抓取与搜索基础设施，专为 AI Agent 设计。 **理由**：21.7 万 Star 行业标杆，解决 Agent 联网抓取动态网页与清洗噪音的核心痛点。 |
| **Ollama · 本地大模型运行引擎** | [`ollama/ollama`](https://github.com/ollama/ollama) | 189,461 | 2026-12-07 | `repo` | 📝 草稿入库 | 🆕 新增 | 一键拉取并本地运行 DeepSeek、Qwen、Kimi、GLM、Gemma 等主流开源模型的推理运行环境。 **理由**：18.9 万 Star 事实标准，本地隐私推理、离线实验与零成本模型联调的装机必备。 |
| **CC-Switch · 编码代理配置与环境切换器** 📌 | [`farion1231/cc-switch`](https://github.com/farion1231/cc-switch) | 159,658 | 2026-12-07 | `mac-app` | 🚀 Top 20 首批公开 | 🆕 新增 | Rust 打造的跨平台桌面工具，一站式管理并切换 Claude Code、Codex、OpenCode、DeepSeek Harness 配置。 **理由**：15.9 万 Star 爆款效率神器，彻底告别手动修改多套配置文件、Provider 与 MCP 注册表。 |
| **RTK · 开发命令 Token 压缩代理** | [`rtk-ai/rtk`](https://github.com/rtk-ai/rtk) | 89,010 | 2026-12-06 | `repo` | 🚀 Top 20 首批公开 | ✅ 已有（公开） | 零依赖单文件 Rust CLI 代理，自动压缩常见开发命令输出，降低 60%~90% LLM Token 消耗。 **理由**：8.9 万 Star 高实用省钱利器，直接提升长上下文会话吞吐（生产库已有公开记录 #3）。 |
| **Context7 · 实时第三方库文档 MCP** | [`upstash/context7`](https://github.com/upstash/context7) | 66,020 | 2026-12-07 | `repo` | 🚀 Top 20 首批公开 | 🆕 新增 | 为编码代理实时注入最新版框架与 SDK 官方文档的 MCP 服务，显著减少过时 API 幻觉。 **理由**：6.6 万 Star、日更维护的必装 MCP，写 Next.js 16 / Cloudflare Workers 等快迭代技术栈尤其关键。 |
| **Chrome DevTools MCP · 官方浏览器调试协议** | [`ChromeDevTools/chrome-devtools-mcp`](https://github.com/ChromeDevTools/chrome-devtools-mcp) | 61,613 | 2026-12-07 | `repo` | 🚀 Top 20 首批公开 | 🆕 新增 | Chrome 官方团队维护的 MCP Server，将真实浏览器 DOM、Console、Network 与性能剖析能力开放给 Agent。 **理由**：6.1 万 Star 官方标准实现，全面替代早期非官方 Chrome 扩展方案，前端联调与 QA 必备。 |
| **Agent Browser · 代理浏览器自动化 CLI** | [`vercel-labs/agent-browser`](https://github.com/vercel-labs/agent-browser) | 55,785 | 2026-12-07 | `repo` | 📝 草稿入库 | 🆕 新增 | Vercel Labs 用 Rust 打造的无头浏览器自动化 CLI，专为 AI Agent 的低 Token 网页交互优化。 **理由**：5.5 万 Star 大厂前沿项目，相比传统沉重浏览器脚本更轻量、更快且更适配编码代理调用。 |
| **New API · 自托管统一 LLM 网关** | [`QuantumNous/new-api`](https://github.com/QuantumNous/new-api) | 53,119 | 2026-12-06 | `repo` | 📝 草稿入库 | 🆕 新增 | 开源自托管 AI 网关，统一兼容 OpenAI / Claude / Gemini 协议，提供模型路由、权限控制与用量审计。 **理由**：5.3 万 Star 生产级网关底座，适合个人工作室与团队统一收口多模型 API Key 与成本监控。 |
| **Magpie · 多订阅池化模型路由** | [`yetone/magpie`](https://github.com/yetone/magpie) | 46,499 | 2026-12-07 | `repo` | 📝 草稿入库 | 🆕 新增 | 把已购的 Claude、ChatGPT、Copilot、GLM、Kimi 等订阅统一池化，并在任意 Coding Agent 中无缝调用。 **理由**：4.6 万 Star、Go 编写的高口碑聚合路由，支持协议兼容与多计划智能调度。 |
| **Unlimited-OCR · 超长文档一次性解析模型** | [`baidu/Unlimited-OCR`](https://github.com/baidu/Unlimited-OCR) | 33,256 | 2026-12-02 | `repo` | 🚀 Top 20 首批公开 | 📝 已有（草稿转正） | 百度开源的长程多页文档解析方案，支持复杂 PDF 与长文档的一体化高精度结构化抽取。 **理由**：3.3 万 Star 高热度文档解析项目，贴合企业知识库与 RAG 预处理链路（生产库已有草稿 #5，建议核校公开）。 |
| **Anydoc · Rust 全格式文档转 Markdown** | [`firecrawl/anydoc`](https://github.com/firecrawl/anydoc) | 23,887 | 2026-11-18 | `repo` | 📝 草稿入库 | 🆕 新增 | Rust 编写的高速文档转换引擎，将 Word/PPT/Excel/PDF/EPUB/CSV 统一转为干净 Markdown，附带 Node/Python 绑定。 **理由**：2.3 万 Star、Firecrawl 团队出品，轻量无臃肿依赖，极适合接入内容采集与 RAG 入库流水线。 |

### 4.4 AI 设计、图表与编程视频（6 项）

| 中文精炼名 | 仓库 / 链接 | Stars | 最后更新 | 类型 | 批次 | 状态 | 简介与推荐理由 |
|---|---|---:|---|---|---|---|---|
| **Excalidraw · 手绘风开源架构白板** | [`excalidraw/excalidraw`](https://excalidraw.com) | 137,039 | 2026-12-07 | `url` | 🚀 Top 20 首批公开 | 🆕 新增 | 极简高颜值的开源手绘风格虚拟白板，支持协作、组件库与 PNG/SVG 导出。 **理由**：13.7 万 Star 经久不衰且持续日更，技术博客绘制系统架构图与流程图的常青标配。 |
| **Taste Skill · 编码代理反模板审美技能** | [`Leonxlnx/taste-skill`](https://github.com/Leonxlnx/taste-skill) | 126,627 | 2026-12-04 | `repo` | 🚀 Top 20 首批公开 | ✅ 已有（公开） | 为编码代理注入艺术指导、参考图约束与浏览器视觉校验，彻底摆脱千篇一律的 AI 默认界面。 **理由**：12.6 万 Star 现象级设计技能，前端视觉质感立竿见影（生产库已有公开记录 #1）。 |
| **Open Design · 开源协同 AI 设计工作区** | [`nexu-io/open-design`](https://github.com/nexu-io/open-design) | 111,389 | 2026-12-07 | `repo` | 📝 草稿入库 | 🆕 新增 | 本地优先、开源的协同 AI 设计代理工作台，支持原型、网页、看板、演示稿与动效一体化创作。 **理由**：11.1 万 Star、2026 设计代理新标杆，打通自然语言意图到可交付视觉与前端产物。 |
| **Archify · 交互式架构图与单页解说技能** | [`tt-a1i/archify`](https://github.com/tt-a1i/archify) | 104,913 | 2026-12-07 | `repo` | 🚀 Top 20 首批公开 | 🆕 新增 | 把想法、方案或真实代码库转为 10 类交互式架构图、架构诊断与可分享的单页 HTML 讲解。 **理由**：10.4 万 Star 爆款工程可视化技能，写深度技术方案与博客配图极度提效。 |
| **Hyperframes · 开源 AI 编程视频编辑器** | [`heygen-com/hyperframes`](https://github.com/heygen-com/hyperframes) | 96,924 | 2026-12-07 | `repo` | 📝 草稿入库 | 🆕 新增 | 开源 AI 视频编辑器，支持结合 Claude Code / Codex 用 HTML 与代码剪辑、创作或重构视频。 **理由**：9.6 万 Star 头部视频代理工具，将视频生产纳入可版本控制的代码工作流。 |
| **Remotion · React 编程式视频框架** | [`remotion-dev/remotion`](https://github.com/remotion-dev/remotion) | 78,158 | 2026-12-07 | `repo` | 📝 草稿入库 | 🆕 新增 | 使用 React 与 TypeScript 以组件化代码精准生成可复用、可自动化渲染的高清视频。 **理由**：7.8 万 Star 行业底层标准，绝大多数 AI 视频生成 Skill 的核心渲染底座。 |

### 4.5 内容自动化与知识工作流（7 项）

| 中文精炼名 | 仓库 / 链接 | Stars | 最后更新 | 类型 | 批次 | 状态 | 简介与推荐理由 |
|---|---|---:|---|---|---|---|---|
| **Obsidian Skills · 官方知识库代理技能** | [`obsidianmd/obsidian-skills`](https://github.com/obsidianmd/obsidian-skills) | 56,984 | 2026-11-26 | `repo` | 🚀 Top 20 首批公开 | 🆕 新增 | Obsidian 官方维护的 Agent Skills，让编码代理规范操作 Markdown、Bases 与 JSON Canvas。 **理由**：5.7 万 Star 官方出品，无缝衔接 Obsidian 笔记库与本工作室写作发布工作流。 |
| **RSSHub · 万物皆可 RSS 聚合引擎** | [`DIYgod/RSSHub`](https://github.com/DIYgod/RSSHub) | 47,577 | 2026-12-07 | `repo` | 📝 草稿入库 | 🆕 新增 | 全球最大的开源 RSS 路由生成与聚合引擎，覆盖数千网站与内容源的标准化订阅。 **理由**：4.7 万 Star、持续日更，搭建自动化 AI 情报采集与行业雷达的底层信源管道。 |
| **Folo · AI 驱动信息流阅读器** | [`RSSNext/Folo`](https://github.com/RSSNext/Folo) | 39,436 | 2026-12-02 | `mac-app` | 📝 草稿入库 | 🆕 新增 | 与 RSSHub 同源的新一代 AI 信息阅读器，融合多平台订阅、AI 摘要翻译与信息降噪。 **理由**：3.9 万 Star 活跃开源客户端，把碎片化资讯收敛为可控的日常知识输入入口。 |
| **PicGo · 创作者多图床上传工具** | [`Molunerfinn/PicGo`](https://github.com/Molunerfinn/PicGo) | 27,546 | 2026-12-05 | `mac-app` | 📝 草稿入库 | 🆕 新增 | 面向 Markdown 创作者的高效图床上传客户端，原生兼容 Cloudflare R2、S3、Obsidian 等 60+ 服务。 **理由**：2.7 万 Star 长期活跃，与本站 Cloudflare R2 媒体存储及 Obsidian 写作完美配合。 |
| **Claudian · Obsidian 内嵌多代理协作插件** | [`YishenTu/claudian`](https://github.com/YishenTu/claudian) | 16,202 | 2026-12-07 | `repo` | 📝 草稿入库 | 🆕 新增 | 将 Claude Code、Codex、DeepSeek Harness 等编码代理直接嵌入 Obsidian Vault 协同写作与整理。 **理由**：1.6 万 Star、持续日更，把本地双链知识库直接升级为 AI Agent 原生工作台。 |
| **Doocs MD · 微信 Markdown 排版编辑器** | [`doocs/md`](https://md.doocs.org) | 13,589 | 2026-12-07 | `url` | 📝 草稿入库 | 🆕 新增 | 简洁高效的微信公众号 Markdown 排版编辑器，支持自定义主题、多图床与 AI 写作辅助。 **理由**：1.3 万 Star、日更维护的公众号排版常青工具，一键解决 Markdown 到微信富文本转换。 |
| **Defuddle · 网页正文极简抽取转 Markdown** | [`kepano/defuddle`](https://github.com/kepano/defuddle) | 10,290 | 2026-11-21 | `repo` | 📝 草稿入库 | 🆕 新增 | Obsidian CEO 开源的网页正文清洗与 Markdown 转换库/CLI，去除导航与广告杂质。 **理由**：1 万+ Star 轻量精品，极其适合作为网页剪藏与资料库入库清洗的核心组件。 |

### 4.6 全栈开发效率与桌面利器（6 项）

| 中文精炼名 | 仓库 / 链接 | Stars | 最后更新 | 类型 | 批次 | 状态 | 简介与推荐理由 |
|---|---|---:|---|---|---|---|---|
| **Mole · 开源 Mac/PC 系统深度清理** | [`tw93/Mole`](https://github.com/tw93/Mole) | 77,470 | 2026-12-07 | `mac-app` | 📝 草稿入库 | 🆕 新增 | 轻量开源的 Mac 与 Windows 系统清理与磁盘分析工具，同时提供极速 CLI 与原生桌面端。 **理由**：7.7 万 Star、日更活跃的开源替代方案，无需重型商业清理软件即可保持开发机轻快。 |
| **Ghostty · GPU 加速原生现代终端** | [`ghostty-org/ghostty`](https://github.com/ghostty-org/ghostty) | 64,997 | 2026-12-07 | `mac-app` | 🚀 Top 20 首批公开 | 🆕 新增 | Zig 编写的高性能跨平台终端模拟器，兼顾原生平台 UI 体验与 GPU 渲染速度。 **理由**：6.5 万 Star、持续日更，2026 年运行多终端 Coding Agent 的首选高帧率终端底座。 |
| **Starship · 极速跨 Shell 提示符** | [`starship/starship`](https://github.com/starship/starship) | 61,228 | 2026-12-07 | `repo` | 📝 草稿入库 | 🆕 新增 | Rust 打造的极简高响应命令行提示符，自动识别 Git 分支、运行时版本与云环境状态。 **理由**：6.1 万 Star 装机必备终端效率工具，毫秒级渲染、零卡顿且跨 Zsh/Fish/Bash 一致。 |
| **Cherry Studio · 多模型与 Agent 桌面工作台** | [`CherryHQ/cherry-studio`](https://github.com/CherryHQ/cherry-studio) | 54,202 | 2026-12-07 | `mac-app` | 📝 草稿入库 | 🆕 新增 | 集多模型对话、MCP 工具调用、Agent Skills 与本地知识库于一体的高完成度桌面 AI 工作台。 **理由**：5.4 万 Star、日更迭代的国产开源旗舰客户端，日常快速验证模型与知识问答体验极佳。 |
| **Lark CLI · 飞书官方人类与 Agent 双用 CLI** | [`larksuite/cli`](https://github.com/larksuite/cli) | 18,324 | 2026-12-07 | `repo` | 📝 草稿入库 | 🆕 新增 | 飞书官方团队维护的命令行工具，覆盖消息、文档与协作流，专为人类与 AI Agent 双向调用设计。 **理由**：1.8 万 Star 大厂官方原生 Agent CLI，轻松把 Agent 研发与汇报链路接入飞书办公流。 |
| **Cloudflare CF · 官方全量 API Agentic CLI** 📌 | [`cloudflare/cf`](https://github.com/cloudflare/cf) | 1,154 | 2026-12-07 | `repo` | 🚀 Top 20 首批公开 | 🆕 新增 | Cloudflare 官方开源的 Agentic CLI，以面向 AI Agent 的方式安全操作全套 Cloudflare API。 **理由**：Cloudflare 官方出品且日更，与本站 Workers / D1 / R2 / OpenNext 技术栈 100% 契合。 |

## 五、精选进入 `/admin/library` 与 `/labs` 参考清单（共 34 项）

### 资料集规划（5 个主题资料集）

| 资料集名称 | 稳定 ID | 策略 | 说明 |
|---|---|---|---|
| **AI Agent 架构与 Harness** | `col-gh-agent-harness` | 新建（已有则复用） | GitHub Stars 精选：AI Agent 运行时、Harness、协议规范与工程实战参考。 |
| **AI 知识库与检索工程** | `col-gh-knowledge-rag` | 新建（已有则复用） | GitHub Stars 精选：时序知识图谱、记忆系统、文档解析与 RAG 检索底座。 |
| **Java 与全栈工程参考** | `col-gh-java-fullstack` | 新建（已有则复用） | GitHub Stars 精选：Spring AI、云原生控制面与企业级全栈 AI 工程架构。 |
| **AI Prompt / 用法收藏** | `col-gh-prompt-skills` | 优先复用已有（缺失则新建） | 复用既有资料集：Agent Skills、设计规范与高杠杆工程思维模板。 |
| **视频制作 skills / 工具** | `col-gh-video-skills` | 优先复用已有（缺失则新建） | 复用既有资料集：编程式视频渲染、镜头配方与动效自动化实验参考。 |

### 5.1 AI Agent 架构与 Harness 参考（9 项）

| 资料标题 | 仓库链接 | Stars | 最后更新 | 建议资料集 | 状态 | 核心价值与实验启发 |
|---|---|---:|---|---|---|---|
| **《深入理解 AI Agent：设计原理与工程实践》开源全书** | [`bojieli/ai-agent-book`](https://github.com/bojieli/ai-agent-book) | 60,974 | 2026-12-07 | AI Agent 架构与 Harness | 🆕 新增 | 李博杰著 AI Agent 工程专著开源主仓库，含全书正文、PDF 与按章配套代码，覆盖记忆、上下文工程与编码代理。 **理由**：6.1 万 Star 中文圈系统性最强的 AI Agent 工程教材，非常适合沉淀为博客选题与架构复盘参考。 |
| **Pi · 极简统一 LLM API 与 Coding Agent 工具包** | [`earendil-works/pi`](https://github.com/earendil-works/pi) | 126,024 | 2026-12-07 | AI Agent 架构与 Harness | 🆕 新增 | 集统一 LLM API、核心 Agent Loop、TUI 交互与 Coding CLI 于一体的 TypeScript 工具包。 **理由**：12.6 万 Star，已被多款新一代开源桌面 Agent 选作底层内核，极佳的 Agent Loop 源码研读样本。 |
| **DSH Superagent Prototype · DeepSeek 自主超级智能体原型** | [`deepseek-ai/dsh-superagent-prototype`](https://github.com/deepseek-ai/dsh-superagent-prototype) | 25,259 | 2026-11-03 | AI Agent 架构与 Harness | 🆕 新增 | DeepSeek 开源的更自主 Agent 系统原型，展示基于 DeepSeek Harness 的高层编排设计。 **理由**：2.5 万 Star 官方原型，适合拆解其自主规划、工具权限与多步收敛机制。 |
| **DSH-Context · 上下文组合与多代理协作洞察插件** | [`bowenliang123/dsh-context`](https://github.com/bowenliang123/dsh-context) | 5,693 | 2026-12-07 | AI Agent 架构与 Harness | 🆕 新增 | DeepSeek Harness 官方推荐的上下文洞察插件，聚焦上下文组合、演化与多 Agent 协作机制。 **理由**：5.6k Star 官方背书插件，对设计 Studio 自身的上下文裁剪与多代理协作很有借鉴价值。 |
| **CopilotKit · Agent 前端栈与生成式 UI 框架** | [`CopilotKit/CopilotKit`](https://github.com/CopilotKit/CopilotKit) | 39,167 | 2026-12-07 | AI Agent 架构与 Harness | 🆕 新增 | 面向 React / Next.js 的 Agent 前端集成与 Generative UI 开源框架，AG-UI 协议发起方。 **理由**：3.9 万 Star 主流前端 Agent 框架，为 Next.js 项目落地对话式工作台与生成式 UI 提供参考。 |
| **AG-UI · 智能体-用户交互开放协议** | [`ag-ui-protocol/ag-ui`](https://github.com/ag-ui-protocol/ag-ui) | 22,721 | 2026-12-06 | AI Agent 架构与 Harness | 🆕 新增 | 标准化 Agent 后端与前端应用事件流、状态同步及人机协同交互的开源协议规范。 **理由**：2.2 万 Star 正在成为前端 Agent 通信事实协议，适合作为企业级 Agent 架构选型资料。 |
| **Claude Quickstarts · Anthropic 官方可部署应用范例** | [`anthropics/claude-quickstarts`](https://github.com/anthropics/claude-quickstarts) | 22,173 | 2026-11-06 | AI Agent 架构与 Harness | 🆕 新增 | Anthropic 官方维护的可直接部署应用模板集合，展示 Claude API 与 Agent 工具调用最佳实践。 **理由**：2.2 万 Star 官方样板工程，适合作为企业级原型搭建的参考基线。 |
| **Archon · 确定性可复现 AI 编程 Harness 构建器** | [`coleam00/Archon`](https://github.com/coleam00/Archon) | 24,077 | 2026-12-07 | AI Agent 架构与 Harness | 🆕 新增 | 首个专注「让 AI 编程确定且可复现」的开源 Harness 构建平台，基于 TypeScript/Bun 实现。 **理由**：2.4 万 Star，探讨如何用确定性工作流约束大模型随机性，极具架构启发。 |
| **Cursor Plugins · 官方插件规范与示例** | [`cursor/plugins`](https://github.com/cursor/plugins) | 22,220 | 2026-12-07 | AI Agent 架构与 Harness | 🆕 新增 | Cursor 官方发布的插件规范文档与官方插件源码集合。 **理由**：2.2 万 Star 主流 IDE 生态规范，方便做跨 Claude Code / Codex / Cursor 统一扩展设计。 |

### 5.2 RAG、记忆系统与知识工程（6 项）

| 资料标题 | 仓库链接 | Stars | 最后更新 | 建议资料集 | 状态 | 核心价值与实验启发 |
|---|---|---:|---|---|---|---|
| **Graphiti · AI Agent 实时时序知识图谱引擎** | [`getzep/graphiti`](https://github.com/getzep/graphiti) | 33,370 | 2026-12-07 | AI 知识库与检索工程 | 🆕 新增 | 专为 AI Agent 构建的实时动态知识图谱框架，支持增量更新与时序关系推理。 **理由**：3.3 万 Star 头部图谱记忆引擎，直接呼应「RAG 与企业知识工程」方向，超越传统静态切片 RAG。 |
| **MemOS · 自演进智能体记忆操作系统** | [`MemTensor/MemOS`](https://github.com/MemTensor/MemOS) | 12,589 | 2026-12-07 | AI 知识库与检索工程 | 🆕 新增 | 提供超长持久化记忆、混合检索与跨任务技能复用的开源记忆 OS，实测可节省约 35% Token。 **理由**：1.2 万 Star、日更活跃，为构建高命中率私人与企业记忆系统提供完整参考实现。 |
| **PaddleOCR · 工业级多语言 OCR 与文档版面解析** | [`PaddlePaddle/PaddleOCR`](https://github.com/PaddlePaddle/PaddleOCR) | 93,921 | 2026-12-03 | AI 知识库与检索工程 | 🆕 新增 | 将 PDF 与图像高精度解析为结构化数据的轻量工业级 OCR 工具套件，中文识别能力突出。 **理由**：9.3 万 Star 长期活跃的文档解析底座，企业级 RAG 复杂 PDF/表格入库必看方案。 |
| **Crawl4AI · 开源 AI 网页抓取与结构化抽取框架** | [`unclecode/crawl4ai`](https://github.com/unclecode/crawl4ai) | 88,602 | 2026-11-30 | AI 知识库与检索工程 | 🆕 新增 | 面向大模型与 AI Agent 的 Python 网页爬取、清洗与结构化提取开源引擎。 **理由**：8.8 万 Star 活跃项目，与 Firecrawl 互补，适合自建 Python 数据采集与知识入库管线。 |
| **PandaWiki · 大模型驱动开源知识库系统** | [`chaitin/PandaWiki`](https://github.com/chaitin/PandaWiki) | 10,643 | 2026-12-02 | AI 知识库与检索工程 | 🆕 新增 | 长亭开源的 AI 驱动知识库搭建系统，覆盖技术文档、FAQ、AI 创作、智能问答与检索。 **理由**：1 万+ Star 国产高质量开源知识库参考，可对照优化 Studio 的资料检索与知识展现体验。 |
| **SAG-Wiki · 面向人机协同的 Rust 高速轻量知识库** | [`Zleap-AI/SAG-Wiki`](https://github.com/Zleap-AI/SAG-Wiki) | 1,799 | 2026-12-07 | AI 知识库与检索工程 | 🆕 新增 | Rust 编写的轻量级人机共享知识库，强调极速索引与高精度图谱/混合检索。 **理由**：虽仅 1.8k Star 但持续日更，其「人与 Agent 共享知识库」理念与 Channing Studio 高度同频。 |

### 5.3 Agent Skills 与设计规范参考（6 项）

| 资料标题 | 仓库链接 | Stars | 最后更新 | 建议资料集 | 状态 | 核心价值与实验启发 |
|---|---|---:|---|---|---|---|
| **Ponytail · 克制过度设计的资深工程师思维技能** | [`DietrichGebert/ponytail`](https://github.com/DietrichGebert/ponytail) | 206,330 | 2026-11-22 | AI Prompt / 用法收藏 | 🆕 新增 | 引导编码代理像最讲究克制的资深工程师那样思考：优先删减与复用，拒绝无意义的过度抽象。 **理由**：20.6 万 Star 爆火工程心法，与本仓库「不做无关重构」协作规范高度契合。 |
| **Awesome DESIGN.md · 顶级品牌设计系统规范集** | [`VoltAgent/awesome-design-md`](https://github.com/VoltAgent/awesome-design-md) | 136,443 | 2026-12-06 | AI Prompt / 用法收藏 | 🆕 新增 | 收录众多知名产品拆解出的 `DESIGN.md` 设计令牌与规范文件，丢进项目即可让 Agent 产出统一视觉。 **理由**：13.6 万 Star 高实用设计规范库，做个人站点改版与独立产品 UI 时开箱即用。 |
| **Hallmark · Anti-AI-Slop 前端设计质量规范 Skill** | [`Nutlope/hallmark`](https://github.com/Nutlope/hallmark) | 68,086 | 2026-11-11 | AI Prompt / 用法收藏 | 🆕 新增 | 面向 Claude Code / Cursor / Codex 的反 AI 模板化设计技能，强化排版、层级与克制视觉。 **理由**：6.8 万 Star 精品设计 Skill，与已公开的 Taste Skill 互为补充对照。 |
| **Huashu Design · 92 种风格样张库的端到端设计技能** | [`alchaincyf/huashu-design`](https://github.com/alchaincyf/huashu-design) | 31,827 | 2026-12-05 | AI Prompt / 用法收藏 | 🆕 新增 | 内置 92 种带样张风格库，在 Agent 内一句指令交付网页原型、小红书图文、信息图与可编辑 PPTX。 **理由**：3.1 万 Star 中文创作者圈标杆设计 Skill，覆盖自媒体视觉与原型设计全场景。 |
| **Planning with Files · 文件化防崩溃长任务规划模式** | [`OthmanAdi/planning-with-files`](https://github.com/OthmanAdi/planning-with-files) | 28,414 | 2026-12-06 | AI Agent 架构与 Harness | 🆕 新增 | 把复杂长任务规划持久化为 Markdown 文件，在 `/clear` 或上下文压缩后仍可无损断点续跑。 **理由**：2.8 万 Star 高口碑实战范式，解决长程自主 Agent 上下文漂移与中断恢复痛点。 |
| **Khazix Skills · 中文实战 Agent Skills 合集** | [`KKKKhazix/khazix-skills`](https://github.com/KKKKhazix/khazix-skills) | 22,842 | 2026-11-18 | AI Prompt / 用法收藏 | 🆕 新增 | 开源高实用 Agent Skills 合集，包含 `leader` 目标拆解、`neat-freak` 文档洁癖治理与写作辅助技能。 **理由**：2.2 万 Star 中文社区高复用技能包，部分技能已在日常研发与收尾治理中验证有效。 |

### 5.4 /labs 内容自动化与视频实验参考（8 项）

| 资料标题 | 仓库链接 | Stars | 最后更新 | 建议资料集 | 状态 | 核心价值与实验启发 |
|---|---|---:|---|---|---|---|
| **AIHOT · 可定制信源的行业热点与 AI 日报框架** | [`KKKKhazix/AIHOT`](https://github.com/KKKKhazix/AIHOT) | 11,899 | 2026-12-07 | AI Agent 架构与 Harness | 🆕 新增 | 自动抓热点、按自定义标准筛选并生成行业日报的开源网站框架，附带 Docker Compose 部署方案。 **理由**：1.1 万 Star、日更活跃，与 Channing 个人 AI/科技简报自动化工作流高度契合。 **Labs 启发**：参考其信源筛选与日报聚合架构，升级 Studio 的 AI/科技简报自动化发布流水线。 |
| **Video Shotcraft · Remotion 产品宣传片镜头配方库** | [`Vincentwei1021/video-shotcraft`](https://github.com/Vincentwei1021/video-shotcraft) | 25,536 | 2026-12-05 | 视频制作 skills / 工具 | 📥 已有（收集箱） | 面向 Claude Code & Codex 的电影感产品宣传片 Skill：内置 124 张镜头配方卡与 150 个动效预览。 **理由**：2.5 万 Star 爆款视频技能（已在生产库收集箱 inbox，建议整理归档入「视频制作 skills / 工具」资料集）。 **Labs 启发**：结合 Remotion 构建自动化技术文章/项目发布宣传短视频实验流。 |
| **Lemo-Opuscar · 99 种纯代码风格短片创作 Skill** | [`lemomo-ai/lemo-opuscar`](https://github.com/lemomo-ai/lemo-opuscar) | 26,593 | 2026-11-26 | 视频制作 skills / 工具 | 🆕 新增 | 用代码直接导演和生成风格化短片的技能库，内置 99 种油画/水彩/卫星简报/拆解等可视化风格。 **理由**：2.6 万 Star 极具创意的代码视频工程参考，适合做技术科普与产品拆解短片实验。 **Labs 启发**：用于探索博客深度长文转 60 秒代码风格解说短片的自动化实验。 |
| **OpenMotion · 参考视频转可编辑品牌动效开源方案** | [`nexu-io/openmotion`](https://github.com/nexu-io/openmotion) | 19,036 | 2026-12-07 | 视频制作 skills / 工具 | 🆕 新增 | 开源动态图形创作工具，将参考视频转为套用自身品牌规范的可编辑动效并导出 MP4。 **理由**：1.9 万 Star、日更维护，补齐品牌视觉一致性的程序化动效生产环节。 **Labs 启发**：作为「晨启AI」统一品牌片头与动效卡片模板实验参考。 |
| **Guizang PPT Skill · 杂志风与瑞士风 HTML 演示稿技能** | [`op7418/guizang-ppt-skill`](https://github.com/op7418/guizang-ppt-skill) | 31,004 | 2026-10-30 | 视频制作 skills / 工具 | 🆕 新增 | 生成编辑部杂志风与瑞士网格风 HTML 幻灯片、配图提示词与社媒封面的 Agent Skill。 **理由**：3.1 万 Star 高审美演示稿生成方案，适合技术分享 PPT 与文章视觉卡片自动化。 **Labs 启发**：参考其版式系统，增强 Studio 文章一键生成分享卡片/演示稿能力。 |
| **MD2WeChat CLI · 面向 Agent 的公众号创作发布命令行** | [`geekjourneyx/md2wechat-skill`](https://github.com/geekjourneyx/md2wechat-skill) | 3,840 | 2026-12-04 | AI Agent 架构与 Harness | 🆕 新增 | Go 编写的 AI Agent 微信公众号创作发布 CLI，支持 Markdown 排版、AI 配图、预览与草稿箱创建。 **理由**：3.8k Star、持续更新，直接对标并启发 Studio 的多平台内容发布实验工具链。 **Labs 启发**：对比其微信草稿箱与知乎/掘金浏览器保存机制，补强 Blog Publish Skill。 |
| **GZH Design Skill · 公众号排版与双关卡校验技能** | [`isjiamu/gzh-design-skill`](https://github.com/isjiamu/gzh-design-skill) | 4,585 | 2026-10-21 | AI Prompt / 用法收藏 | 🆕 新增 | 把 Markdown 一键转为可粘贴进微信编辑器的精致 HTML，支持自定义主题库与双关卡质量校验。 **理由**：4.5k Star 精品中文排版技能，其「校验关卡 + 主题组件化」设计值得 Studio 微信导出模块借鉴。 **Labs 启发**：参考其双关卡 HTML 兼容性校验，优化 Studio 内置微信导出样式。 |
| **Answer Me with HTML · 单页可读 HTML 复杂问答技能** | [`QingYunA/answer-me-with-html`](https://github.com/QingYunA/answer-me-with-html) | 6,871 | 2026-12-04 | AI Prompt / 用法收藏 | 🆕 新增 | 让 AI Agent 把复杂技术问题渲染成一页结构清晰、可直接阅读分享的独立 HTML 解说页。 **理由**：6.8k Star 新锐互动讲解范式，适合探索博客文章之外的交互式「一页讲清」内容形态。 **Labs 启发**：结合 Archify 探索在 Studio 中发布交互式技术专题解说页。 |

### 5.5 Java AI 工程与全栈架构参考（5 项）

| 资料标题 | 仓库链接 | Stars | 最后更新 | 建议资料集 | 状态 | 核心价值与实验启发 |
|---|---|---:|---|---|---|---|
| **Spring AI · Java 企业级 AI 工程官方框架** | [`spring-projects/spring-ai`](https://github.com/spring-projects/spring-ai) | 9,734 | 2026-12-04 | Java 与全栈工程参考 | 🆕 新增 | Spring 官方维护的 Java AI 应用工程框架，统一抽象模型接入、RAG、工具调用与 MCP 支持。 **理由**：9.7k Star 官方主力项目，直接支撑「从 Java 后端到 AI Agent 企业级落地」核心技术主线。 |
| **Nacos · 演进为 AI/A2A Registry 的云原生控制面** | [`alibaba/nacos`](https://github.com/alibaba/nacos) | 33,566 | 2026-12-07 | Java 与全栈工程参考 | 🆕 新增 | 经典微服务注册配置中心，2026 版本已全面演进支持 MCP Registry 与 A2A Agent 注册发现。 **理由**：3.3 万 Star 且日更演进，是观察传统 Java 中间件向 AI Cloud Native 升级的绝佳架构样本。 |
| **T3 Code · 跨电脑与手机操控多编码代理工作台** | [`pingdotgg/t3code`](https://github.com/pingdotgg/t3code) | 91,857 | 2026-12-07 | AI Agent 架构与 Harness | 🆕 新增 | 支持从任意桌面或移动设备远程监控并操控 Claude Code、Codex 等编码代理的开源编排工具。 **理由**：9.1 万 Star 超高热度跨端控制方案，与 Orca 互补，适合作为移动端远程 Agent 交互架构参考。 |
| **Paseo · 桌面与移动端多编码代理协同编排器** | [`getpaseo/paseo`](https://github.com/getpaseo/paseo) | 27,374 | 2026-12-07 | AI Agent 架构与 Harness | 🆕 新增 | 开源多编码代理编排平台，提供工作区、计划任务、心跳监控与插件体系。 **理由**：2.7 万 Star 日更项目，其插件机制与远程工作区编排设计非常值得工程参考。 |
| **Awesome LLM Apps · 100+ 开源 Agent/Skills/RAG 实战案例** | [`Shubhamsaboo/awesome-llm-apps`](https://github.com/Shubhamsaboo/awesome-llm-apps) | 147,127 | 2026-12-05 | AI Agent 架构与 Harness | 🆕 新增 | 持续维护的 100+ 开源 AI Agent、Agent Skills 与 RAG 应用参考实现集合。 **理由**：14.7 万 Star、高频更新的高质量案例库，做业务场景调研与原型灵感检索非常高效。 |

## 六、代表性淘汰核对表（共列出 35 项 / 总剔除 235 项）

| 仓库 | Stars | 最后更新 | 归档/Fork | 剔除类别 | 剔除原因 |
|---|---:|---|---|---|---|
| [`Zie619/n8n-workflows`](https://github.com/Zie619/n8n-workflows) | 57,398 | 2026-06-24 | - | **过时/非主流工作流** | 用户明确点名剔除：n8n 属传统可视化低代码工作流，已非 2026 主流 Agent 工程生态，且近 6 个月无活跃演进。 |
| [`czlonkowski/n8n-mcp`](https://github.com/czlonkowski/n8n-mcp) | 23,353 | 2026-12-07 | - | **过时/非主流生态** | 依附于已过时的 n8n 传统低代码自动化生态，随 n8n 主体一并剔除。 |
| [`langgenius/dify`](https://github.com/langgenius/dify) | 162,567 | 2026-12-07 | - | **非当前主流范式** | 2023-2024 传统拖拽式可视化工作流/Chatbot 平台，2026 主流工程范式已转向 Code-first Agent Harness + Skills + MCP。 |
| [`coze-dev/coze-studio`](https://github.com/coze-dev/coze-studio) | 21,843 | 2026-07-29 | - | **过时/更新放缓** | 传统可视化 Bot 平台且近 4 个月停更放缓，不符合代码优先的高效工程定位。 |
| [`1Panel-dev/MaxKB`](https://github.com/1Panel-dev/MaxKB) | 23,270 | 2026-12-07 | - | **非当前主流范式** | 偏重传统企业知识问答后台，非当下新一代 Agentic 工具链主流。 |
| [`langchain-ai/langchain`](https://github.com/langchain-ai/langchain) | 150,467 | 2026-12-07 | - | **框架偏重/范式迭代** | 虽仍活跃且在生产库收集箱（inbox）有旧待办，但抽象过重、历史包袱大，当前主流更推荐原生 SDK + 轻量 Harness/Skills/MCP，故不推荐入 `/tools`。 |
| [`stackblitz-labs/bolt.diy`](https://github.com/stackblitz-labs/bolt.diy) | 20,186 | 2026-12-04 | FORK | **过时潮流/Fork 仓库** | 2024 浏览器内代码生成潮流的社区 Fork，2026 已被本地 Coding Agent Harness 全面替代。 |
| [`AUTOMATIC1111/stable-diffusion-webui`](https://github.com/AUTOMATIC1111/stable-diffusion-webui) | 165,416 | 2026-03-02 | - | **停更/旧代工具** | 最后更新 2026-03（停更超 9 个月），SD 1.5/SDXL 旧时代工具。 |
| [`lllyasviel/Fooocus`](https://github.com/lllyasviel/Fooocus) | 54,069 | 2025-12-01 | - | **停更/旧代工具** | 最后更新 2025-12（停更超 1 年），已被新一代多模态生成模型与工作流替代。 |
| [`PatrickJS/awesome-cursorrules`](https://github.com/PatrickJS/awesome-cursorrules) | 41,214 | 2026-05-30 | - | **停更/范式过时** | 最后更新 2026-05（停更超 6 个月），旧 `.cursorrules` 规范已被 `AGENTS.md` / `CLAUDE.md` / Agent Skills 取代。 |
| [`hangwin/mcp-chrome`](https://github.com/hangwin/mcp-chrome) | 12,574 | 2026-01-06 | - | **停更/已被官方替代** | 最后更新 2026-01（停更近 1 年），已被官方 `ChromeDevTools/chrome-devtools-mcp` 和 `vercel-labs/agent-browser` 全面取代。 |
| [`richards199999/Thinking-Claude`](https://github.com/richards199999/Thinking-Claude) | 17,000 | 2026-04-07 | - | **停更/能力过时** | 最后更新 2026-04，原生深度推理模型普及后已无存在必要。 |
| [`dair-ai/Prompt-Engineering-Guide`](https://github.com/dair-ai/Prompt-Engineering-Guide) | 80,625 | 2026-03-11 | - | **停更/旧代教程** | 最后更新 2026-03（停更近 9 个月），偏早期静态提示词工程。 |
| [`multica-ai/andrej-karpathy-skills`](https://github.com/multica-ai/andrej-karpathy-skills) | 239,118 | 2026-04-20 | - | **停更/内容单薄** | 最后更新 2026-04（停更超 7 个月），单文件规则已被完整工程化 Skills 体系超越。 |
| [`humanlayer/12-factor-agents`](https://github.com/humanlayer/12-factor-agents) | 27,581 | 2025-09-21 | - | **停更超 1 年** | 最后更新 2025-09，超过 1 年未更新。 |
| [`openai/codex-plugin-cc`](https://github.com/openai/codex-plugin-cc) | 35,757 | 2026-07-08 | - | **更新停滞/过渡插件** | 最后更新 2026-07（近 5 个月未更新），偏早期跨 CLI 临时桥接插件。 |
| [`zarazhangrui/frontend-slides`](https://github.com/zarazhangrui/frontend-slides) | 33,989 | 2026-06-23 | - | **停更/已有更优替代** | 最后更新 2026-06（近 6 个月未更新），已被更活跃的 `guizang-ppt-skill` 与 `open-design` 替代。 |
| [`Pimzino/spec-workflow-mcp`](https://github.com/Pimzino/spec-workflow-mcp) | 4,303 | 2026-07-03 | - | **更新停滞/已被主流替代** | 最后更新 2026-07，SDD 领域已被 `github/spec-kit` 和 `Fission-AI/OpenSpec` 主导。 |
| [`hexojs/hexo`](https://github.com/hexojs/hexo) | 41,788 | 2026-12-05 | - | **旧博客生态** | 老一代静态博客框架；本站已采用 Next.js 16 + Cloudflare OpenNext 现代全栈架构。 |
| [`NanmiCoder/MediaCrawler`](https://github.com/NanmiCoder/MediaCrawler) | 72,121 | 2026-12-07 | ARCHIVED | **已归档且清空源码** | GitHub 已标记 archived，作者永久停止维护并彻底清空全部历史代码。 |
| [`gsd-build/get-shit-done`](https://github.com/gsd-build/get-shit-done) | 64,074 | 2026-05-31 | ARCHIVED | **已归档** | GitHub 已标记 archived（2026-05 停维）。 |
| [`alibaba/easyexcel`](https://github.com/alibaba/easyexcel) | 33,509 | 2024-10-29 | ARCHIVED | **已归档** | GitHub 已标记 archived（2024-10 停维）。 |
| [`yzfly/douyin-mcp-server`](https://github.com/yzfly/douyin-mcp-server) | 1,287 | 2026-07-02 | ARCHIVED | **已归档** | GitHub 已标记 archived（2026-07 停维）。 |
| [`2dust/v2rayN`](https://github.com/2dust/v2rayN) | 122,318 | 2026-12-06 | - | **代理翻墙/合规风险** | 注意：生产库 `tools` #4 当前已公开收录！从工作室公开技术品牌与合规边界出发，不建议放在公开工具架，建议后台改为私密隐藏。 |
| [`clash-verge-rev/clash-verge-rev`](https://github.com/clash-verge-rev/clash-verge-rev) | 162,972 | 2026-12-07 | - | **代理翻墙/非公开定位** | 网络代理客户端，与 AI 平台工程公开品牌无关且存在合规风险。 |
| [`chatanywhere/GPT_API_free`](https://github.com/chatanywhere/GPT_API_free) | 47,324 | 2026-10-30 | - | **商业引流/灰色额度** | 第三方低价/免费额度 API 引流仓库，不具备开源技术工具收录价值。 |
| [`decolua/9router`](https://github.com/decolua/9router) | 33,240 | 2026-12-05 | - | **灰色免费路由** | 标榜「Unlimited FREE AI coding」的灰色聚合路由，稳定性与合规性不适合公开推荐。 |
| [`Wei-Shaw/sub2api`](https://github.com/Wei-Shaw/sub2api) | 47,105 | 2026-12-07 | - | **账号拼车中转/合规敏感** | 涉及订阅账号拼车共享与中转，公开工具架优先选用定位更干净的 `yetone/magpie` 与 `QuantumNous/new-api`。 |
| [`morluto/rea`](https://github.com/morluto/rea) | 492,069 | 2026-12-07 | - | **方向偏离** | 虽高达 49.2 万 Star 且活跃，但属原生二进制逆向工程工具，与 AI 平台工程/全栈开发主线无关。 |
| [`msitarzewski/agency-agents`](https://github.com/msitarzewski/agency-agents) | 173,473 | 2026-12-03 | - | **偏营销人设/工程密度低** | 17.3 万 Star 但偏向多角色营销/趣味提示词合集，工程落地价值低于 `superpowers` / `ECC` / `anthropics/skills`。 |
| [`open-webui/open-webui`](https://github.com/open-webui/open-webui) | 160,441 | 2026-12-07 | - | **同类冗余** | 已有桌面端 `CherryHQ/cherry-studio` 与 `ollama`，避免工具架堆叠过多同类聊天外壳。 |
| [`ZhuLinsen/daily_stock_analysis`](https://github.com/ZhuLinsen/daily_stock_analysis) | 76,560 | 2026-12-07 | - | **垂直投研/非通用工程** | 7.6 万 Star 股票分析应用，偏个人投资垂直场景，不纳入公开研发工具墙。 |
| [`codecrafters-io/build-your-own-x`](https://github.com/codecrafters-io/build-your-own-x) | 567,858 | 2026-11-19 | - | **泛编程百科** | 56.7 万 Star 经典综合教程列表，过泛且缺乏个人工作室策展辨识度。 |
| [`Anduin2017/HowToCook`](https://github.com/Anduin2017/HowToCook) | 104,603 | 2026-11-17 | - | **生活无关杂项** | 程序员做菜指南，与技术工作室定位无关。 |
| [`microsoft/PowerToys`](https://github.com/microsoft/PowerToys) | 141,875 | 2026-12-07 | - | **平台偏离（Windows 专属）** | Windows 系统效率工具套件，与当前 macOS + 云原生工具墙定位不符。 |

## 七、导入与增量同步命令

脚本位于 [`scripts/import-github-stars.mjs`](../scripts/import-github-stars.mjs)，默认以 `--dry-run` 只读预览运行，所有写入完全幂等（`/tools` 按规范化 URL 去重，`/admin/library` 按规范化 URL / 标题去重并幂等关联资料集）。

### 常用命令

```bash
# 1. 默认干跑预览（不修改任何数据库，自动探测 wrangler.local.toml）
node scripts/import-github-stars.mjs

# 2. 本地 D1 演练导入（Top 20 公开 + 25 草稿 + 34 资料库参考 + 5 资料集）
node scripts/import-github-stars.mjs --target local --apply

# 3. 远程生产 D1 导入（强制先自动 wrangler d1 export 备份到 .wrangler/backups/，失败即中止）
node scripts/import-github-stars.mjs --target remote --apply --publish-tier top --hide-proxy

# 4. 仅导入工具墙或仅导入资料库
node scripts/import-github-stars.mjs --target local --apply --scope tools --publish-tier top
node scripts/import-github-stars.mjs --target local --apply --scope library

# 5. 全部工具以草稿导入，或全部 45 项直接公开
node scripts/import-github-stars.mjs --target local --apply --publish-tier draft
node scripts/import-github-stars.mjs --target local --apply --publish-tier all

# 6. 增量同步最新 GitHub Stars（调 gh api 拉取并套用同一套近 6 个月活跃 + 黑名单过滤规则）
node scripts/import-github-stars.mjs --sync-live --dry-run
node scripts/import-github-stars.mjs --sync-live --target local --apply

# 7. 指定自定义 wrangler 配置或本地 SQLite 文件演练
node scripts/import-github-stars.mjs --config /path/to/wrangler.local.toml --dry-run
node scripts/import-github-stars.mjs --sqlite /tmp/rehearsal.sqlite --apply
```

### 参数说明

| 参数 | 默认值 | 说明 |
|---|---|---|
| `--dry-run` | 开启 | 仅输出变更计划，不写入数据库 |
| `--apply` | 关闭 | 实际执行数据库写入 |
| `--target local\|remote` | `local` | 指定本地或远程 Cloudflare D1；`remote --apply` 强制先导出备份 SQL |
| `--config <path>` | 自动探测 | 自动探测顺序：`--config` → `CF_CONFIG_PATH` → `./wrangler.local.toml` → `/Volumes/Storage/ai/30-projects/channing-studio/wrangler.local.toml` → `./wrangler.toml` |
| `--scope all\|tools\|library` | `all` | 控制仅导入工具、仅导入资料库或全部导入 |
| `--publish-tier top\|all\|draft` | `top` | `top` 公开 Top 20（含升级 `superpowers` / `Unlimited-OCR`），其余存草稿；`all` 全公开；`draft` 仅草稿 |
| `--hide-proxy` | 关闭 | 将生产库中已有的 `v2rayN` 等代理客户端记录设为 `is_hidden=1` |
| `--sync-live` | 关闭 | 通过 `gh api` 拉取最新 Star 仓库并按「近 6 个月活跃 + 高热度 + 主流黑名单（含 n8n 等）」筛选新增候选 |
| `--backup-dir <path>` | `.wrangler/backups` | `--target remote --apply` 导出备份 SQL 的本地未追踪目录 |
| `--sqlite <path>` | 未设置 | 直接针对指定本地 SQLite 文件执行（便于离线演练与自动化测试） |
