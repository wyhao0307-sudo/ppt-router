# PPT Router (`ppt-router`)

一个开源的 **PPT 演示文稿智能路由与多工具协同插件（Agent Skill）**：先诊断你的真实交付需求，再实机探测当前环境可用能力，按 **4 层协同流水线**（大纲规范 + 配图图表 + 主排版引擎 + 质量验收）精准调度本地技能、开源 CLI 或在线 SaaS，并在安装外部工具前严格执行白名单安全审计；若用户拒绝任何外部安装，则自动启用零依赖单文件 HTML 兜底生成。

---

## 宿主支持矩阵（如实标注验证级别）

| 支持级别 | 宿主 / 运行环境 | 当前状态 | 发现路径与挂载机制 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| **Tier 1** | **Antigravity（Windows）** | 已实测通过 | 根目录 `plugin.json` + `skills/ppt-router/` | 本机 `probe_env.mjs`、`route_eval.mjs`、`audit_skill.mjs`、`install_allowlisted.mjs`、`pptx_static_qa.mjs`、`fallback_html.mjs` 与 `install.mjs` 均已实测跑通。 |
| **Tier 2** | **Claude Code** | 仅目录规范兼容（未在本机客户端实测） | `.claude-plugin/plugin.json` 或 `~/.claude/skills/ppt-router/` | 符合 Claude Code 插件/技能目录规范；在目标机器使用前请确认本地脚本执行权限。 |
| **Tier 2** | **Codex / 通用 `AGENTS.md` 代理** | 仅目录规范兼容（未在本机客户端实测） | `AGENTS.md` + `.agents/skills/ppt-router/` | 遵循开放 Agent Skills 标准；运行辅助脚本需要宿主具备终端命令（Shell）权限。 |
| **Tier 2** | **WorkBuddy / CodeBuddy** | 仅目录规范兼容（未在本机客户端实测） | `~/.codebuddy/skills/ppt-router/` 或 `.workbuddy/skills/` | 符合标准 `SKILL.md` Frontmatter 与目录规范。 |
| **Tier 2** | **Cursor** | 仅目录规范兼容（未在本机客户端实测） | `~/.cursor/skills/ppt-router/` 或 `.cursor/skills/` | 符合标准 `SKILL.md` 目录规范；请按需检查本地命令执行策略。 |
| **Tier 3** | **纯只读 / 无终端代理** | 降级运行 | 仅读取 `SKILL.md` + `references/` | 可完成需求分诊与大纲规划，但无法自动探测环境、调用本地 CLI 或执行 `.pptx` 静态质检脚本。 |

> **多 PPT 技能共存防抢占提示**：如果你本机同时安装了多个描述宽泛的 PPT Skill（如 `pptx`、`ppt-master`、`scientific-slides` 等），宿主调度器可能会绕过路由器直接触发子技能。建议显式使用 `/ppt-router` 调用，或在工作区规则中声明“所有演示文稿任务先通过 `ppt-router` 分诊路由”。

---

## 核心架构：4 层多工具协同流水线

制作高质量 PPT 往往不是单个工具能闭环的。`ppt-router` 将复杂任务拆分为 **4 个职责层** 协同配合，同时严禁同一渲染层多个工具互相冲突：

1. **L1 — 内容结构与表达规范层** *（可选，最多选 1 个）*
   - 例：`academic-pptx-skill`（论文答辩/学术论证链拆解）、`slide-skill`（Kapterev“少字高可读”信息密度约束）
2. **L2 — 视觉资产、架构图与数据图表层** *（可选，可按需组合 0~多个）*
   - 例：`image-generator`（封面/概念配图）、`drawio` / `excalidraw-diagram` / `diagram-design`（架构图与流程图）、`chart-visualization` / `data-visualization` / `antv-chart-mcp`（数据图表）
   - 先把图表与配图落盘到独立素材文件，再交给下游排版引擎引用。
3. **L3 — 主排版与编译导出层** *（必选，严格只选 1 个主引擎）*
   - 可二次编辑 `.pptx`：`pptx`、`ppt-master`
   - 代码 / Markdown 幻灯片：`slidev`、`marp-cli`
   - 高动效 / 图解 HTML 演示：`frontend-slides`、`visual-explainer`
   - 在线 AI SaaS *（受账号密钥或浏览器条件门控）*：`gamma`、`canva`
   - 零外部安装兜底：`fallback_html.mjs`
4. **L4 — 统一质量验收层（QA Gate）** *（必选）*
   - `.pptx` 路线：必跑 `scripts/pptx_static_qa.mjs`（检查负坐标、画布越界、未填充占位符与字数密度溢出风险）；若本机装有 LibreOffice（`soffice`）与 `pdftoppm`，再联动转图做视觉检查，缺失时明确前置告知，绝不伪造验收结论。
   - HTML / Marp / Slidev 路线：校验产物文件存在、非空及本地资源引用完整。

---

## 安装方式

### 方式一：通过 `npx skills` 安装（开放 Agent Skills 标准）
```bash
npx skills add wyhao0307-sudo/ppt-router
```
> **Windows PowerShell 提示**：如果系统执行策略禁止运行 `npx.ps1`，改用 `npx.cmd skills add wyhao0307-sudo/ppt-router` 即可。

### 方式二：跨宿主本地分发脚本（无符号链接拷贝，Windows 安全）
```bash
# 先预览将安装到的目标路径
node scripts/install.mjs --dry-run

# 安装到用户全局 .agents/skills（默认）
node scripts/install.mjs --target agents --scope global

# 按需安装到 Claude Code / WorkBuddy / Cursor
node scripts/install.mjs --target claude --scope global
node scripts/install.mjs --target workbuddy --scope global
node scripts/install.mjs --target cursor --scope global
```

### 方式三：作为 Antigravity 插件挂载
将本仓库目录注册到 `plugins.json`，或直接放置在 `~/.gemini/config/plugins/ppt-router`。

---

## 安全策略（策略 A：白名单 + 静态审计 + 禁止盲装）

- **仅白名单来源** 可在用户明确确认后执行安装（安装前展示仓库地址、可信级别、系统依赖及目标作用域）。
- **非白名单外部检索结果**（来自 `npx skills find` 或网页搜索）**严格只展示仓库信息与风险提示，禁止自动安装**，由用户自行审阅源码后手动决定。
- 任何新下载或待挂载的第三方 Skill 目录，均可先用内置静态安全审计脚本扫描；对于白名单 Git 技能，可使用隔离暂存 + 审计 + Commit 锁定的一体化安装脚本：
  ```bash
  node skills/ppt-router/scripts/audit_skill.mjs <skill-dir>
  node skills/ppt-router/scripts/install_allowlisted.mjs --id pptx --target agents --scope global --dry-run
  ```

---

## 本地测试与环境自检

无需任何第三方 npm 依赖，使用 Node.js（`>= 18`）直接运行全套单元测试与路由基准评测：

```bash
# 运行全部单元测试
node --test tests/*.test.mjs

# 运行 16 条基准路由评测（确定性模式 / 或传入 LLM 预测文件做端到端打分）
node scripts/run_evals.mjs --mode deterministic
# node scripts/run_evals.mjs --mode judge --predictions path/to/llm_predictions.json
```

查看当前机器已安装的 PPT 技能、CLI 工具与 SaaS 凭证状态（密钥仅输出是否存在布尔值，绝不读取明文）：

```bash
node skills/ppt-router/scripts/probe_env.mjs
```

---

## 多模型盲测基准（16 条自然语言用例 `T1–T16`）

使用隔离的盲测子代理（仅允许读取 `SKILL.md`、`routing-matrix.md` 与 `catalog.json`，屏蔽 `evals/` 与路由源码）对比“**先抽约束再走 `route_eval.mjs`（Pass A）**”与“**跳过脚本、纯 LLM 直算（Pass B）**”的准确率：

| 模型档位 | Pass A：抽约束 → `route_eval.mjs` | Pass B：跳过脚本直算 | 关键实测差异 |
| :--- | :---: | :---: | :--- |
| **`Hydrogen (High)`** | **16 / 16（100%）** | **15 / 16（93.75%）** | Pass B 在 `T12`（缺 Python）把 `status` 错判为 `degraded`。 |
| **`flash`** | **16 / 16（100%）** | **14 / 16（87.5%）** | Pass B 在 `T4` 漏配 L2 素材、在 `T12` 错判 `status`。 |
| **`flash_lite`** | **15 / 16（93.75%）** | **6 / 16（37.5%）** | Pass A 仅 `T4` 漏抽图表/架构图约束；Pass B 大量出现 `l4` 命名漂移与漏判 SaaS 降级。 |

> **评测边界说明**：以上结果均在 Gemini 模型体系的三档规格上测得，尚未覆盖跨厂商模型（如 Claude / Codex / DeepSeek）及下游实际渲染成品的视觉评分；数据充分验证了 **`route_eval.mjs` 确定性路由对中轻量模型的稳定性增益**。
