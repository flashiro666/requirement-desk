# 文件索引与命名规范

> 目标：任何人（包括评委和你自己）都能在 30 秒内找到「某个功能在哪个文件」。
> 说明：本文件是项目全部文件的索引；新增 / 删除文件时请同步更新。

更新日期：2026-11-27 · 对应版本：v1.3

---

## 1. 目录总览

```text
requirement-desk/
├── README.md                       # 项目说明、运行、部署、验收摘要
├── package.json                    # npm scripts；无运行时依赖
├── .gitignore
├── site/                           # ★ 发布目录：部署 Qoder Sites 时只上传这一层
│   ├── index.html                  # 应用壳：header / #view / #dialog-root / #toast-root
│   ├── licenses.html               # 第三方开源库、版本、许可证与上游链接
│   └── assets/
│       ├── css/
│       │   ├── tokens.css          # 设计令牌：冷白中性色、字体、间距、发丝线、状态色
│       │   ├── base.css            # reset、基础排版、.doc-text、无障碍工具类
│       │   ├── layout.css          # 页面骨架：header/footer/home/workbench/双栏/results/export
│       │   ├── components.css      # 组件：按钮、状态、条款卡、段落、弹层、toast
│       │   ├── visual.css          # 视觉覆盖层：冷白表面、细线控件、文档标记、动效
│       │   └── print.css           # 打印样式：只保留报告正文
│       ├── vendor/                 # 自托管转换库（版本固定，含 LICENSE）
│       │   ├── fflate/             # 0.8.2 MIT：解压 DOCX/PPTX/XLSX
│       │   ├── pdfjs/              # 6.5.438 Apache-2.0：PDF 文字层 + cmaps/
│       │   └── sheetjs/            # CE 0.20.3 Apache-2.0：XLSX
│       └── js/
│           ├── main.js             # 入口：启动失败兜底
│           ├── app.js              # hash 路由、header 按钮、状态订阅
│           ├── core/               # 纯逻辑，不碰 DOM，可在 Node 中测试
│           │   ├── text.js         # 文本规范化、分段、分句、字数、偏移、转义
│           │   ├── clause-extractor.js # 把要求拆成条款 + 指标 + 原文偏移
│           │   └── matcher.js      # 条款 × 草稿段落：保守判定、证据、原因
│           ├── data/
│           │   ├── lexicon.js      # 概念词典、结构/格式/提交类词表、未完成标记
│           │   └── cases.js        # 3 个内置虚构案例 + 预期结果
│           ├── state/
│           │   └── store.js        # 单一状态源、localStorage、核对标记与报告模型
│           ├── features/
│           │   ├── exporter.js     # 报告模型、Markdown/HTML 生成、下载
│           │   ├── file-convert.js # 浏览器内文件 → 纯文本（DOCX/PDF/PPTX/XLSX/文本/HTML）
│           │   ├── file-import.js  # 文件读取门面：校验、转换、返回 {name,text,warnings}
│           │   └── model-assist.js # 可选模型：拆条款/找段落 + 原文校验
│           └── ui/
│               ├── dom.js          # el() 等轻量 DOM 工具
│               ├── nav.js          # 路由常量与导航
│               ├── toast.js        # 轻提示
│               ├── dialog.js       # 通用弹层
│               ├── dialogs.js      # 业务弹层：说明/模型/选段落/加条款
│               ├── home.js         # 首页：光谱 hero、动态对照演示、三步条与案例卡片
│               ├── workbench.js    # 工作台（双栏编辑、结果列表、事件）
│               └── export-view.js  # 清单预览页
├── scripts/
│   ├── serve.mjs                   # 本地静态服务器（零依赖）
│   ├── verify-cases.mjs            # 命令行校验 3 个案例的预期漏项
│   ├── make-fixtures.py            # 生成 tests/fixtures 下的最小 DOCX/PPTX/XLSX/PDF
│   └── browser-check.mjs           # Edge headless + CDP 真实浏览器验收
├── tests/                          # node:test，与被测模块同名
│   ├── text.test.mjs
│   ├── extractor.test.mjs
│   ├── matcher.test.mjs
│   ├── exporter.test.mjs
│   ├── store.test.mjs
│   ├── model.test.mjs
│   ├── file-convert.test.mjs       # 格式识别、DOCX/PPTX 抽取、编码回退、错误改法
│   ├── engine-regressions.test.mjs # 13 组复测与规则回归
│   └── fixtures/                   # 转换测试文件（全部虚构，可重新生成）
└── docs/
    ├── information-architecture.md # 信息架构、页面结构、规则策略、验收映射
    ├── competition-research.md     # 比赛规则调研与来源（内部材料，不入库）
    ├── file-index.md               # 本文件
    ├── verification.md             # 验证记录（测试/案例/浏览器/截图）
    ├── qoder-collaboration.md      # 开发过程记录 / Qoder 说明模板
    ├── competition-submission.md   # 天池作品帖草稿（内部材料，不入库）
    ├── ui-design-notes.md          # UI 参考来源、采用/舍弃、动效与结构说明
    └── screenshots/
        ├── 01-home.png
        ├── 02-workbench.png
        ├── 03-export.png
        ├── 04-print.png
        ├── 05-narrow.png          # 390px 手机首页
        ├── 06-results.png
        ├── 07-empty.png           # 空工作台
        ├── 08-verdict.png         # 结论区：直接列出缺项
        └── 09-mobile-results.png  # 390px 手机结果区
```

---

## 2. 逐文件说明

### 2.1 根目录

| 文件 | 职责 | 关键内容 / 修改时注意 |
| --- | --- | --- |
| `README.md` | 对外说明 | 产品定位、三案例、运行/部署、验收摘要；在线地址 https://requirement-desk-7bt9z6i5u6v.qoder.zone |
| `.要求对照台.qoder.site` | Qoder Sites 绑定 | 由 Sites 工具生成，不要手写或改；发布目录固定为 `site/` |
| `package.json` | 命令入口 | 无 dependencies；`start/test/check:cases/check:browser/check:all` |
| `.gitignore` | 忽略规则 | `node_modules/`、`.tmp/`、日志、系统文件 |

### 2.2 发布目录 `site/`

| 文件 | 职责 | 关键内容 / 修改时注意 |
| --- | --- | --- |
| `site/index.html` | 应用壳 | 全站唯一应用 HTML；`#view` 挂页面，`#dialog-root`/`#toast-root` 挂弹层；script 为 `type="module"` |
| `site/licenses.html` | 第三方许可 | fflate / PDF.js / SheetJS 的版本、许可证、上游链接与 LICENSE 路径；与页脚「第三方许可」互链 |
| `site/assets/css/tokens.css` | 设计令牌 | 冷白中性色（冷灰/藏青/发丝线）、蓝紫强调色、文档标记色、状态色、动效时长；改配色只改这里 |
| `site/assets/css/base.css` | 基础层 | reset、`body` 排版、`.doc-text`、`.sr-only`、跳过链接 |
| `site/assets/css/layout.css` | 布局层 | `.page`、`.site-header`、`.workspace` 双栏、`.pane`、`.results-panel`、`.side-panel`、`.export-page`、响应式断点 1180/980/760 |
| `site/assets/css/components.css` | 组件层 | `.btn`、`.status-pill`、`.result-card`、`.paragraph`、`.app-dialog`、`.toast`；段落高亮与证据样式在此 |
| `site/assets/css/visual.css` | 视觉覆盖层 | 首页三层光谱与产品动效；工具页冷白表面、细线控件、文档标记、结果卡、移动端与减少动态效果适配；在 components 之后、print 之前加载 |
| `site/assets/css/print.css` | 打印 | 只显示 `.report-preview`；隐藏导航、工具栏、页脚；A4 边距 |
| `site/assets/js/main.js` | 启动入口 | 调 `initApp()`；启动失败时显示可读的空态并 `console.error` |
| `site/assets/js/app.js` | 路由与应用壳 | `#/`→home、`#/app`→workbench、`#/export`→export；绑定 `#btn-about`、`#btn-model`；只在 app 路由随状态重绘 |
| `site/assets/js/core/text.js` | 文本工具 | `normalizeNewlines`、`toHalfWidth`（1:1 标点映射，保持偏移）、`splitLines/Sentences/Paragraphs`、`countWordsApprox`、`escapeHtml`、`debounce` |
| `site/assets/js/core/clause-extractor.js` | 条款提取 | `extractClauses()` → `{clauses, groups, warnings, stats}`；`parseMetric()` 识别字数/文献篇数；`classifyKind()` 分 structure/content/format/submission/question/meta；所有 `start/end` 指回原文 |
| `site/assets/js/core/matcher.js` | 规则匹配 | `matchClauses()`、`summarize()`、`reevaluateClause()`；状态只有 covered/pending/missing；组合要求拆概念核验、未完成标记降级、字数/文献数量核验、格式类 selfCheck |
| `site/assets/js/data/lexicon.js` | 词典 | `CONCEPTS`（结构/内容/指标/格式/提交/元信息）、`findConcepts()`、`hasUnfinishedMarker()`、`extractFallbackTerms()`；新增概念优先加在这里 |
| `site/assets/js/data/cases.js` | 内置案例 | `CASES` / `CASES_BY_ID` / `getCase()` / `getCaseSummaries()`；每个案例含 `requirementText`、`draftText`、`expected`（标题片段 + 期望状态） |
| `site/assets/js/state/store.js` | 状态与持久化 | 单一状态对象；`runComparison()`、`setClauseStatus()`、`setManualParagraphs()`、`setReviewed()`、`confirmAll()`（仅测试用，页面无批量确认入口）、`addManualClause()`、`applyModelSuggestions()`、`clearAll()`；localStorage key 见下 |
| `site/assets/js/features/exporter.js` | 导出 | `buildReportModel()` 默认包含全部判断，未核对条目标注「未核对」；`reportToMarkdown()`、`reportToStandaloneHtml()`、`renderReportHtml()`、`reportFileName()`、`downloadText()`；免责声明常量 `DISCLAIMER` |
| `site/assets/js/features/file-convert.js` | 文件转文字 | `convertFileToText(file)`：魔数判型、25MB/200万字上限、DOCX/PPTX 自抽 XML、XLSX 用 SheetJS mini、PDF 用 PDF.js、HTML 去脚本样式、文本 UTF-8→GB18030；失败抛中文 Error |
| `site/assets/js/features/file-import.js` | 文件读取门面 | 导出 `ACCEPT_ATTR`、`readTextFile(file)`；返回 `{name,text,size,kind,warnings,meta}`；只读浏览器 File，不经过网络 |
| `site/assets/js/features/model-assist.js` | 可选模型 | OpenAI 兼容 `/chat/completions`；`suggestClauses()` / `suggestParagraphs()`；`validateQuote()` 要求逐字存在；失败抛中文 Error 由调用方回退 |
| `site/assets/vendor/fflate/fflate.js` | 解压库 | fflate 0.8.2 ESM（MIT）；只用于解 DOCX/PPTX/XLSX 的 ZIP，不改源码 |
| `site/assets/vendor/pdfjs/` | PDF 文字层 | pdfjs-dist 6.5.438 legacy：主包 + 同版本 worker（`.mjs` 仅重命名为 `.js`）+ cmaps + LICENSE；不要只升级其中一个 |
| `site/assets/vendor/sheetjs/xlsx.mini.min.js` | 表格库 | SheetJS CE 0.20.3 mini（Apache-2.0）；只读 XLSX，运行时才加载 |
| `site/assets/js/ui/dom.js` | DOM 工具 | `el(tag, props, ...children)`、`clear/replace/setHtml/qs/qsa/on`、`sectionTitle()`、`statusLabel()` |
| `site/assets/js/ui/nav.js` | 路由 | `ROUTES`、`currentRoute()`、`navigate()`、`routeFor()` |
| `site/assets/js/ui/toast.js` | 轻提示 | `showToast(message, tone)` |
| `site/assets/js/ui/dialog.js` | 通用弹层 | `openDialog({title,subtitle,body,actions})`；action 可 `close:false`；异常自动 toast |
| `site/assets/js/ui/dialogs.js` | 业务弹层 | 说明/隐私、模型设置、段落选择器、手动加条款、模型提议、判断依据 |
| `site/assets/js/ui/home.js` | 首页 | 光谱首屏、层叠对照演示、三步条、案例卡片（说明收进弹层） |
| `site/assets/js/ui/workbench.js` | 工作台 | 双栏编辑/原文与段落视图、文件导入、开始对照、统计、筛选、条款卡、指定段落、备注、模型按钮、侧栏 |
| `site/assets/js/ui/export-view.js` | 清单预览 | 清单预览、打印、下载 Markdown/HTML、未核对提示、免责声明 |

### 2.3 脚本 `scripts/`

| 文件 | 职责 | 关键内容 / 修改时注意 |
| --- | --- | --- |
| `scripts/serve.mjs` | 本地服务器 | `startServer({port})` 供浏览器验收复用；MIME、路径穿越防护、`no-store`、目录补 `index.html`；直接运行默认 4173 |
| `scripts/verify-cases.mjs` | 案例校验 | 读取 `CASES` 跑规则管线，按 `expected` 断言；额外断言实验报告案例的「误差分析」不得为 covered |
| `scripts/make-fixtures.py` | 测试文件生成 | 用 Python 标准库生成最小 DOCX/PPTX/XLSX/PDF/CSV/HTML；只改脚本即可重新生成 `tests/fixtures/` |
| `scripts/browser-check.mjs` | 浏览器验收 | 零依赖 CDP：启动 Edge headless、真实点击、截图、手机首屏与减少动态效果断言、下载、刷新恢复、文件转换/系统文件选择器导入、控制台/网络断言；失败退出码 1 |

### 2.4 测试 `tests/`

| 文件 | 覆盖 |
| --- | --- |
| `tests/text.test.mjs` | 规范化、偏移、分段分句、字数、转义、标题识别 |
| `tests/extractor.test.mjs` | 空/太短警告、分组、结构清单、小问题号、指标解析、偏移回切 |
| `tests/matcher.test.mjs` | 三案例预期、统计自洽、未完成标记、组合要求、字数口径、格式类待确认 |
| `tests/exporter.test.mjs` | 默认导出全部判断、未核对标注、自查分组、免责声明、HTML 转义、文件名清洗 |
| `tests/store.test.mjs` | 加载案例、改状态/手选段落/核对后结果一致、重置、刷新持久化 |
| `tests/model.test.mjs` | 配置校验、JSON 提取、摘句逐字校验、未配置时中文报错 |
| `tests/file-convert.test.mjs` | 扩展名/大小/旧格式拦截、魔数识别、编码回退、DOCX/PPTX 文本抽取、错误改法 |
| `tests/engine-regressions.test.mjs` | 13 组真实文本复测：垃圾行、空格归一化、兜底分类、标题匹配、指标多值等回归 |
| `tests/fixtures/*` | 浏览器验收和转换测试用的虚构文件；由 `scripts/make-fixtures.py` 生成，不包含真实作业 |

### 2.5 文档 `docs/`

| 文件 | 内容 |
| --- | --- |
| `docs/information-architecture.md` | 目标、路由、页面结构、数据模型、规则策略、空/错误矩阵、验收映射 |
| `docs/competition-research.md` | 比赛事实、赛程、作品要求、Qoder Sites 限制、风险与来源链接 |
| `docs/file-index.md` | 本文件：逐文件职责 + 命名规范 |
| `docs/verification.md` | 测试命令与结果、浏览器验收路径、截图、复现方法 |
| `docs/qoder-collaboration.md` | 开发过程记录、AI 与人工分工、Qoder 说明模板 |
| `docs/competition-submission.md` | 天池作品帖草稿与提交前检查清单 |
| `docs/ui-design-notes.md` | 浅色 UI 的参考来源（Notion/Linear/Stripe/GitHub）、采用/舍弃、动效与结构说明 |
| `docs/screenshots/*.png` | 首页、工作台、结果区、导出页、打印、窄屏、空态、导出弹层与手机结果截图，供 README / 作品帖引用 |

---

## 3. 命名规范

### 3.1 目录

- 一律小写；多词用 `-` 连接（kebab-case）：`model-assist`、`export-view`。
- 分层固定：`core`（纯逻辑）/ `data`（静态数据）/ `state`（状态）/ `features`（可复用能力）/ `ui`（页面与组件）。
- 新增文件先判断属于哪一层，不要把所有逻辑堆进 `ui/`。

### 3.2 JavaScript 文件

| 类型 | 规则 | 示例 |
| --- | --- | --- |
| 纯逻辑模块 | 名词或「名词-动词」 | `text.js`、`clause-extractor.js`、`matcher.js` |
| 能力模块 | 动词短语或领域名词 | `exporter.js`、`file-convert.js`、`file-import.js`、`model-assist.js` |
| 页面/组件 | 页面名或组件名 | `home.js`、`workbench.js`、`export-view.js`、`dialog.js` |
| 测试 | 与被测文件同名 + `.test.mjs` | `matcher.test.mjs` ↔ `matcher.js` |
| 脚本 | 动词-对象 + `.mjs` | `serve.mjs`、`verify-cases.mjs`、`browser-check.mjs` |
| 测试文件 | 场景或格式名 | `tests/fixtures/实验报告要求.docx`；由生成脚本维护，不手改二进制 |

补充：

- 每个文件顶部写一段 `/** ... */` 职责注释；导出的函数用动词开头（`extractClauses`、`runComparison`、`renderWorkbench`）。
- 避免无意义缩写（`utils2.js`、`misc.js` 不允许）；`ui/css/js` 等行业通用缩写可用。
- 一个文件只负责一件事；`workbench.js` 已经偏大，后续拆分应新建 `ui/result-card.js`、`ui/editor-pane.js` 这类具名文件，而不是继续堆。

### 3.3 标识符与常量

| 对象 | 规则 | 示例 |
| --- | --- | --- |
| 条款 id | `c_序号` | `c_3` |
| 草稿段落 id / 序号 | `p_序号` / 从 1 开始的 `index` | `p_4`、`¶4` |
| 手动条款 id | `manual_计数_hash` | `manual_1_a1b2c3` |
| 状态值 | 机器值小写，展示文案单独映射 | `covered` → 「可能已覆盖」 |
| CSS 变量 | `--语义名` | `--vermilion`、`--font-doc` |
| CSS 类 | 小写 kebab-case；状态加 `is-` 前缀 | `.result-card`、`.is-missing`、`.is-evidence` |
| DOM 数据属性 | `data-动作` / `data-字段` | `data-action="status"`、`data-para-id` |
| localStorage | `requirement-desk:<域>:v1` | `requirement-desk:state:v1` |

### 3.4 CSS 分层

- `tokens` 只放变量；`base` 只做全局与文档排版；`layout` 只做页面骨架；`components` 只做可复用组件；`visual` 只做本次视觉主题的覆盖；`print` 只做打印。
- 组件样式按「组件名 + 状态类」组织；不要用元素选择器做业务样式。
- 颜色、字号、圆角、阴影一律引用 `tokens.css` 变量，禁止散落魔法值。

### 3.5 文档与截图

- 文档：小写 kebab-case `.md`，如 `information-architecture.md`。
- 截图：`序号-页面名.png`（`01-home.png`、`02-workbench.png`、`03-export.png`、`04-print.png`、`05-narrow.png`、`06-results.png`、`07-empty.png`、`08-verdict.png`、`09-mobile-results.png`）；编号不重复，失败截图用 `99-failure.png`，修复后删除，不留在发布物里。
- Qoder 过程截图单独用 `qoder-proof-NN.png`，必须是完整窗口（保留客户区边框、项目名、会话标题与账号），不做裁剪拼接，用来证明作品确实在 Qoder 里完成。
- 文档内引用截图使用相对路径；引用代码文件使用仓库相对路径。

---

## 4. 常见修改入口（速查）

| 想改什么 | 改哪里 |
| --- | --- |
| 首页文案 / 案例入口 | `site/assets/js/ui/home.js` |
| 案例正文 / 预期漏项 | `site/assets/js/data/cases.js`（同步 `tests/matcher.test.mjs` 与 `scripts/verify-cases.mjs` 的断言） |
| 拆条款规则 | `site/assets/js/core/clause-extractor.js` |
| 判断“是否覆盖”的规则 | `site/assets/js/core/matcher.js` |
| 新增概念词（如「误差分析」同义词） | `site/assets/js/data/lexicon.js` |
| 状态文案与颜色 | `site/assets/js/core/matcher.js` 的 `STATUS_LABELS` + `tokens.css` / `components.css` |
| 导出报告格式 | `site/assets/js/features/exporter.js` |
| 工作台布局与交互 | `site/assets/js/ui/workbench.js` + `layout.css` / `components.css` |
| 整体视觉主题 / 动效 | `site/assets/css/visual.css`（变量在 `tokens.css`，取舍说明在 `docs/ui-design-notes.md`） |
| 模型接口与校验 | `site/assets/js/features/model-assist.js`、`ui/dialogs.js` |
| 文件格式支持 / 提取规则 | `site/assets/js/features/file-convert.js`（库在 `site/assets/vendor/`，注意版本与 LICENSE） |
| 第三方许可 | `site/licenses.html`（新增库时同步库目录 LICENSE 与本页） |
| 隐私说明文案 | `ui/dialogs.js`、`ui/home.js`、`export-view.js` 与 `exporter.js` 的 `DISCLAIMER` |
