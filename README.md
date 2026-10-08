# UI Paradigm — 平台无关 UI 范式编辑器

一个**平台无关**的 UI 范式编辑器：用「语义意图 + Design Token」描述界面，AI 生成 / 人评判 / AI 改，循环迭代。目标是得到一套能复用到**任意软件**（不只 Android、不只 Web）的 UI 范式结构，而非某个 App 的专属界面。

## 核心思想

界面被拆成三层，AI 只改前两层（结构化 JSON），渲染器负责翻译：

| 层 | 内容 | 是否平台无关 |
|----|------|------|
| Layer 1 语义意图 | 组件类型（Button/Card/Input/Text/List/Sheet/Slider/ProgressBar/Switch/Icon/Image）及其 `props` | ✅ |
| Layer 2 Design Tokens | 颜色 / 圆角 / 间距 / 阴影 / 动效（W3C Design Tokens 格式） | ✅ |
| Layer 3 渲染器 | 把 1+2 翻译成具体平台的原生代码（当前有 Web-CSS 预览） | ❌ 每平台一份 |

**安全边界**：AI 只能编辑结构化 JSON 的 `props`，不能碰代码。服务端有代码级护栏（见下）。

## 快速开始

```bash
# 1. 安装前端 + 服务端依赖
npm install
cd server && npm install && cd ..

# 2. 启动（前端 5173 + AI 服务 8787）
npm run dev

# 或分别启动
npm run dev:web      # 前端 http://localhost:5173
npm run dev:server   # AI 服务 http://localhost:8787
```

打开 http://localhost:5173 即可。

> 不需要本地模型。AI 调用通过 `server/index.mjs` 转发到你配置的供应商。

## 配置 AI 提供商（运行时，无需改文件）

点击顶栏「供应商设置」：

- 选供应商：OpenAI / StepFun / Anthropic / 本地 Ollama
- 粘贴 API Key（仅存本机浏览器 `localStorage`，AES-GCM 加密，不上传服务器持久化）
- 可改 Base URL / Model（支持任意 OpenAI 兼容网关）

这样切换模型不需要改 `.env` 或重启服务。`.env` 仅作为可选兜底（见 `.env.example`）。

## 反馈闭环

1. 浏览器渲染 JSON → HTML/CSS 预览（最快迭代，不编译原生）
2. 点击预览区任意元素 → 右侧属性面板高亮该节点
3. **结构化编辑（主）**：属性面板用组件 schema 约束的枚举下拉 / token 下拉即时改 `props`，立即重渲
4. **结构操作**：向容器节点（List/Card）添加子节点，或删除节点
5. **撤销 / 重做**：Ctrl+Z / Ctrl+Y，或顶栏按钮
6. **AI 微调（副，可选）**：折叠区里写自然语言批注 → 提交给 AI 改 JSON
7. 也可「从自然语言生成整屏」或「让 AI 解释当前设计」（对应 `/api/generate`、`/api/explain`）
8. 重渲，循环

## 代码级护栏（防 AI 越界）

`server/index.mjs` 的 `applyGuardrail`：

- 只采用 AI 返回的**目标节点 props**，且按 schema 校验枚举合法性（非法值回退原值）
- `id` / `type` / `children` 强制保留原稿，AI 改不了其他节点、改不了类型、删不了子节点
- 若 AI 返回结构异常（缺节点 / null），整次修改被拒绝，保留原稿

## 目录结构

```
ui-paradigm/
├── index.html
├── vite.config.ts
├── tsconfig.json
├── public/tokens/            # 范式数据（运行时加载）
│   ├── tokens.json          # W3C Design Tokens（color/radius/space/shadow/motion）
│   ├── component-schema.json# 组件类型 + 属性约束（枚举/token/string/bool）
│   └── sample-screen.json   # 示例屏幕
├── src/
│   ├── App.tsx              # 顶栏 + 画布 + 面板布局
│   ├── store/useEditor.ts   # Zustand：节点树/历史栈/AI 配置（加密）
│   ├── render/RenderNode.tsx# JSON → HTML/CSS 渲染器（Web 平台）
│   ├── panels/
│   │   ├── PropertyPanel.tsx# 结构化编辑 + 增删 + AI 副区
│   │   └── ProviderSettings.tsx # 运行时供应商配置
│   ├── api/client.ts        # 前端 → 服务端请求
│   └── styles.css
└── server/
    └── index.mjs            # Express：/api/refine /generate /explain + 护栏 + CORS 限制本机
```

## 组件集（当前）

Button · Card · Input · Text · List · Sheet · Slider · ProgressBar · Switch · Icon · Image

每个组件由 `component-schema.json` 描述允许的属性与枚举，渲染器和 AI 约束都从同一来源读取，保证一致。

## 构建产物

```bash
npm run build     # 输出 dist/
npm run preview   # 预览生产构建（4173）
npm run typecheck # tsc --noEmit
```

## 安全说明

- API Key 用 Web Crypto（AES-GCM, PBKDF2）加密后存 `localStorage`，明文不再直接可读；密钥派生在前端，故属于「提高门槛」而非高安全方案。
- 服务端 CORS 仅允许 `localhost` 前端源，避免被部署成开放代理。如要公网部署，需自行加强鉴权。
- 服务端转发 AI 请求时按请求体里的 key 调用，用后即弃，不落盘。

## 路线图

- [x] codegen：JSON → Compose / SwiftUI / Flutter（已落地）
- [ ] 屏幕级历史（多屏管理）
## UI-IR package

UI-IR 已从应用研究工作台中抽离为 `packages/ui-ir` 独立包边界。Google Stitch 输入先通过该包 Normalize 为 canonical UI-IR，再 Project 到 Web、Compose、SwiftUI 或 Flutter，最后由 Verify 输出能力保留和显式 loss records。研究 benchmark、论文材料和归档仍属于工作台，不属于 UI-IR 核心模块。
