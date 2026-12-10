import dotenv from 'dotenv'
import path from 'path'
import fs from 'fs'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
dotenv.config({ path: path.resolve(__dirname, '..', '.env') })
import express from 'express'
import cors from 'cors'
import OpenAI from 'openai'
import { buildResearchExportPack, validateUiIrCase } from '../src/ui-ir/index.js'
import { writeEvidenceArchive, writeResearchArchive } from '../src/ui-ir/research-archive.js'
import { runWebEvidenceCase } from '../packages/ui-ir/src/web-evidence.js'

const app = express()
// 仅允许本机前端（vite dev 5173 / 预览端口），避免部署成开放代理
const ALLOWED_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4173']
app.use(cors({ origin: (origin, cb) => {
  if (!origin || ALLOWED_ORIGINS.includes(origin)) return cb(null, true)
  cb(null, false)
} }))
app.use(express.json({ limit: '2mb' }))

const PORT = 8787

// ---- load component schema once (source of truth for per-node enum constraints) ----
let SCHEMA = {}
try {
  const p = path.resolve(__dirname, '..', 'public', 'tokens', 'component-schema.json')
  SCHEMA = JSON.parse(fs.readFileSync(p, 'utf-8'))
} catch (e) {
  console.warn('component-schema.json not loaded:', e.message)
}

// 支持前端运行时传入 apiKey / baseURL，不再依赖 .env（.env 仅作兜底）
function buildClient({ provider, apiKey, baseURL }) {
  if (provider === 'local') {
    return new OpenAI({ apiKey: 'ollama', baseURL: baseURL || process.env.LOCAL_BASE_URL || 'http://localhost:11434/v1' })
  }
  if (provider === 'anthropic') {
    return new OpenAI({
      apiKey: apiKey || process.env.ANTHROPIC_API_KEY,
      baseURL: 'https://api.anthropic.com/v1',
    })
  }
  // openai-compatible: stepfun / openai / 任意兼容网关
  return new OpenAI({
    apiKey: apiKey || process.env.OPENAI_API_KEY,
    baseURL: baseURL || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
  })
}

const DEFAULT_MODEL = {
  openai: 'gpt-4o-mini',
  local: 'llama3',
  anthropic: 'claude-3-5-sonnet-20241022',
  stepfun: 'step-3.7-flash',
}

function resolveModel(provider, model) {
  if (model) return model
  if (provider === 'stepfun') return DEFAULT_MODEL.stepfun
  return DEFAULT_MODEL[provider] || process.env.AI_MODEL || 'step-3.7-flash'
}

function decodePngBase64(value) {
  if (!value) return null
  const raw = String(value)
  const match = raw.match(/^data:image\/png;base64,(.+)$/i)
  const encoded = match ? match[1] : raw
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error('expectedPngBase64 must contain valid base64 PNG data')
  return Buffer.from(encoded, 'base64')
}

function findNode(node, id) {
  if (node.id === id) return node
  for (const c of node.children || []) {
    const r = findNode(c, id)
    if (r) return r
  }
  return null
}

function mapNode(node, fn) {
  const next = fn(node)
  if (!next.children) return next
  return { ...next, children: next.children.map((c) => mapNode(c, fn)) }
}

// ---- per-node enum constraint text (fixes P0-2: dynamic, not hardcoded) ----
function enumConstraintText(type) {
  const def = SCHEMA[type]
  if (!def || !def.props) return ''
  const parts = []
  for (const [k, spec] of Object.entries(def.props)) {
    if (spec.type === 'enum') parts.push(`${k}∈[${spec.options.join(',')}]`)
    else if (spec.type === 'token') parts.push(`${k}∈token(${spec.tokenGroup}):[${spec.options.join(',')}]`)
    else if (spec.type === 'bool') parts.push(`${k}∈[true,false]`)
  }
  return parts.join('；')
}

// ---- per-node meta-field whitelist ----
// 契约字段（不走枚举校验，直接写入 props）：role / subRole / themeMark / tokens / deleted
const META_KEYS = ['role', 'subRole', 'themeMark', 'tokens', 'deleted']

// ---- code-level guardrail (fixes P0-1) ----
// Only the target node's PROPS are taken from AI (sanitized against schema).
// id / type / children are forced from the original. All other nodes untouched.
function sanitizeTargetProps(origNode, aiNode) {
  const def = SCHEMA[origNode.type]?.props || {}
  const origProps = origNode.props || {}
  const mergedProps = { ...origProps }
  if (aiNode && typeof aiNode === 'object') {
    const aiProps = aiNode.props || {}
    for (const [k, v] of Object.entries(aiProps)) {
      const spec = def[k]
      if (!spec) {
        // unknown prop: keep only if it already existed in original
        if (k in origProps) mergedProps[k] = v
        continue
      }
      if (spec.type === 'enum' || spec.type === 'token') {
        if (spec.options.includes(v)) mergedProps[k] = v
        else if (k in origProps) mergedProps[k] = origProps[k] // revert invalid enum
      } else if (spec.type === 'bool') {
        mergedProps[k] = !!v
      } else {
        mergedProps[k] = v // string / number
      }
    }
  }
  const result = { id: origNode.id, type: origNode.type, props: mergedProps }
  // meta fields pass through at the Node level (not inside props) — matches the contract schema
  if (aiNode && typeof aiNode === 'object') {
    for (const k of META_KEYS) {
      if (k in aiNode) result[k] = aiNode[k]
    }
  }
  // children forced from original (AI must not touch descendants)
  if (origNode.children) result.children = origNode.children
  return result
}

function applyGuardrail(origScreen, aiScreen, nodeId) {
  if (!aiScreen || typeof aiScreen !== 'object' || !aiScreen.props) {
    return { screen: origScreen, rejected: true } // structure invalid → keep original
  }
  const origTarget = findNode(origScreen, nodeId)
  if (!origTarget) return { screen: origScreen, rejected: true }
  const aiTarget = findNode(aiScreen, nodeId)
  if (!aiTarget) return { screen: origScreen, rejected: true } // AI dropped target → reject
  const newTarget = sanitizeTargetProps(origTarget, aiTarget)
  const guarded = mapNode(origScreen, (n) => (n.id === nodeId ? newTarget : n))
  return { screen: guarded, rejected: false }
}

// ---- 全局护栏：允许改任意节点 props + 增删节点，但锁定每个节点的 type 与 root.id/root.type ----
function sanitizePropsAgainstSchema(node) {
  const def = SCHEMA[node.type]?.props || {}
  const props = {}
  for (const [k, v] of Object.entries(node.props || {})) {
    const spec = def[k]
    if (!spec) continue // 未知 prop 丢弃（保持范式干净）
    if (spec.type === 'enum' || spec.type === 'token') {
      if (spec.options.includes(v)) props[k] = v
    } else if (spec.type === 'bool') {
      props[k] = !!v
    } else {
      props[k] = v
    }
  }
  // 契约元字段透传（不走枚举校验）：role / subRole / themeMark / tokens / deleted
  for (const k of META_KEYS) {
    if (k in node) props[k] = node[k]
  }
  return { ...node, props }
}

function applyGlobalGuardrail(origScreen, aiScreen) {
  // 结构必须合法
  if (!aiScreen || typeof aiScreen !== 'object' || !aiScreen.id) {
    return { screen: origScreen, rejected: true }
  }
  // 递归校验：每个节点 type 必须存在于 schema（不允许改成未知组件），root 锁定
  function checkAndClean(node, isRoot) {
    if (!node || typeof node !== 'object' || !node.type) return null
    if (!(node.type in SCHEMA)) return null // 未知组件 → 整次拒绝
    if (isRoot) {
      if (node.id !== 'root' || node.type !== 'List') return null // 根锁定
    }
    const cleaned = sanitizePropsAgainstSchema(node)
    if (node.children) {
      const kids = node.children.map((c) => checkAndClean(c, false)).filter((x) => x)
      cleaned.children = kids
    }
    return cleaned
  }
  const guarded = checkAndClean(aiScreen, true)
  if (!guarded) return { screen: origScreen, rejected: true }
  return { screen: guarded, rejected: false }
}

// 固定供应商清单（前端设置面板用）
const PROVIDERS = [
  { id: 'openai', label: 'OpenAI', defaultBase: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini' },
  { id: 'stepfun', label: 'StepFun', defaultBase: 'https://api.stepfun.com/step_plan/v1', defaultModel: 'step-3.7-flash' },
  { id: 'anthropic', label: 'Anthropic', defaultBase: 'https://api.anthropic.com/v1', defaultModel: 'claude-3-5-sonnet-20241022' },
  { id: 'local', label: '本地 Ollama', defaultBase: 'http://localhost:11434/v1', defaultModel: 'llama3' },
]

app.get('/api/providers', (req, res) => {
  res.json({ providers: PROVIDERS })
})

app.post('/api/refine', async (req, res) => {
  try {
    const { screen, nodeId, note, provider, apiKey, baseURL, model, scope } = req.body
    if (!screen || !note) {
      return res.status(400).json({ error: '缺少 screen / note' })
    }
    // 全局模式：不需要 nodeId（或传 __global__）
    const isGlobal = scope === 'global' || nodeId === '__global__'
    if (!isGlobal && !nodeId) {
      return res.status(400).json({ error: '缺少 nodeId' })
    }
    if (!apiKey && !process.env.OPENAI_API_KEY && provider !== 'local') {
      return res.status(400).json({ error: '缺少 API Key（请在设置面板填写，或配置 .env）' })
    }

    const client = buildClient({ provider: provider || 'openai', apiKey, baseURL })

    // ===== 全局模式：AI 对整个屏幕做修改 =====
    if (isGlobal) {
      const sys = `你是 UI 范式编辑器里的全局修改引擎。你只输出 JSON，结构如下：
{
  "screen": <完整的、修改后的整棵节点树>,
  "aiNote": "用中文逐条说明你对整屏做了哪些修改，并逐条回应用户诉求"
}
## 节点契约
每个节点输出必须包含 {id, type, props, children?}，并可携带以下契约元字段（护栏会透传，不校验枚举）：
- role: 语义角色（如 title/amount/budgetCard/progress/showcase）
- subRole: 细分角色（如 cat/rabbit）
- themeMark: 主题标记 ∈ ["cat","rabbit","neutral"]
- tokens: {propKey: tokenKey} 节点级 token 引用
- deleted: true — 标记删掉的节点（保留空位，不要直接移除 children 中的条目，否则会破坏锚点）

## 锚点保护（强制）
- 严禁篡改任何已有节点的 id。
- 需要移除某节点时，必须保留该节点并设置 "deleted: true"，不能直接删去 children 中的条目。
- 新增节点不得复用已有 id。

## 全局意图简报
以下是本轮修改的全局上下文，你必须在改结构前充分理解：
${buildIntentBrief(note, screen)}

## 主题策略
- 当用户表达主题倾向（例如"猫兔主题"），你必须把所有相关视觉节点显式标注 themeMark: "cat"/"rabbit"，并通过 tokens 引用主题 token（如有）。
- 当用户表达删减倾向（例如"不需要展示卡片"），你应通过 deleted: true 标记对应节点，而非直接移除。

规则：
1. 你可以修改任意节点的 props、增删任意节点（包括改布局结构），但：
   - 根节点必须是 List，id 必须是 "root"，不得改名或改类型。
   - 每个节点的 type 必须来自允许组件列表，不得改成未知组件。
   - 严禁篡改任何节点的 id——即保持节点树锚点稳定性。
2. 所有 props 修改必须落在枚举或 token 引用上。允许组件与约束：
${schemaSummary()}
3. 用户诉求中的每一条都必须逐条落实；无法用枚举表达时必须在 aiNote 说明原因，不得静默忽略。
4. 输出必须是合法 JSON，不要包含 markdown 代码块标记。`

      const user = `当前节点树：
${JSON.stringify(screen, null, 2)}

用户诉求：${note}

请逐条落实用户对整个界面（布局、配色风格、组件增删、属性）的修改，返回完整修改后的 screen 与 aiNote（aiNote 需逐条说明每条诉求的落实情况）。`

      const completion = await client.chat.completions.create({
        model: resolveModel(provider, model),
        messages: [
          { role: 'system', content: sys },
          { role: 'user', content: user },
        ],
        temperature: 0.4,
        response_format: { type: 'json_object' },
      })

      const raw = completion.choices[0].message.content
      let parsed
      try { parsed = JSON.parse(raw) } catch (e) {
        parsed = JSON.parse(raw.replace(/```json|```/g, '').trim())
      }
      if (!parsed.screen) return res.status(500).json({ error: 'AI 未返回 screen' })

      // 全局护栏：锁 type / root，校验所有节点枚举
      const { screen: guardedScreen, rejected } = applyGlobalGuardrail(screen, parsed.screen)
      let aiNote = parsed.aiNote || ''
      if (rejected) aiNote = '（AI 返回结构异常，已忽略修改，保留原稿）' + aiNote
      return res.json({ screen: guardedScreen, aiNote, rejected })
    }

    // ===== 节点模式：AI 只返回目标节点的 props 修改 diff（前端直接合并，绕开整树往返）=====
    const target = findNode(screen, nodeId)
    if (!target) return res.status(404).json({ error: '节点不存在: ' + nodeId })

    const enumText = enumConstraintText(target.type)
    const sys = `你是 UI 范式编辑器里针对单个节点的修改引擎。你只输出 JSON，结构如下：
{
  "props": { <只放需要修改的属性键值对，键必须来自下方允许列表，值必须是合法枚举/token/类型> },
  "aiNote": "用中文一句话说明你对目标节点做了哪些属性修改，并逐条回应用户批注是否落实"
}
## 节点契约
每个节点可携带以下契约元字段（护栏会透传，不校验枚举）：
- role: 语义角色（如 title/amount/budgetCard/progress/showcase）
- subRole: 细分角色（如 cat/rabbit）
- themeMark: 主题标记 ∈ ["cat","rabbit","neutral"]
- tokens: {propKey: tokenKey} 节点级 token 引用

## 锚点保护（强制）
- 只能修改 id="${nodeId}" 这个节点的 props，不要输出其他结构。
- 严禁篡改本节点的 id。

## 全局意图简报
以下是本轮修改的全局上下文，你必须在改属性前充分理解：
${buildIntentBrief(note, screen)}

## 主题策略
- 当用户表达主题倾向（例如"猫兔主题"），你必须为当前节点显式标注 themeMark: "cat"/"rabbit"（如适用）。

规则：
1. 只能修改 id="${nodeId}" 这个节点的 props，不要输出其他结构。
2. 允许修改的属性与合法取值（超出范围一律无效，会被忽略）：
${enumText}
3. 用户批注中的每一条诉求都必须落实到 props 上；若某条无法用上述属性表达（例如纯文案、布局），必须在 aiNote 说明原因，不得静默忽略。
4. 只输出合法 JSON，不要包含 markdown 代码块标记。`

    const user = `目标节点 id=${nodeId}，类型「${target.type}」，当前 props：
${JSON.stringify(target.props, null, 2)}

用户批注：${note}

请只返回要修改的 props（键必须在上方可选列表内，值必须合法），以及 aiNote。不要返回整棵树。`

    const completion = await client.chat.completions.create({
      model: resolveModel(provider, model),
      messages: [
        { role: 'system', content: sys },
        { role: 'user', content: user },
      ],
      temperature: 0.3,
      response_format: { type: 'json_object' },
    })

    const raw = completion.choices[0].message.content
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch (e) {
      const cleaned = raw.replace(/```json|```/g, '').trim()
      parsed = JSON.parse(cleaned)
    }

    // 前端会用 props-diff 直接合并；这里也做一次服务端校验，只保留合法 props
    const def = SCHEMA[target.type]?.props || {}
    const cleanProps = {}
    let rejected = false
    for (const [k, v] of Object.entries(parsed.props || {})) {
      const spec = def[k]
      if (!spec) { rejected = true; continue }
      if ((spec.type === 'enum' || spec.type === 'token')) {
        if (spec.options.includes(v)) cleanProps[k] = v
        else rejected = true // 非法枚举 → 忽略该项
      } else if (spec.type === 'bool') {
        cleanProps[k] = !!v
      } else {
        cleanProps[k] = v
      }
    }
    let aiNote = parsed.aiNote || ''
    if (rejected) aiNote = '（部分属性因不合法被忽略）' + aiNote

    // 返回 props-diff，前端合并到当前 screen；并附带完整 screen 兜底
    const merged = mapNode(screen, (n) => (n.id === nodeId ? { ...n, props: { ...n.props, ...cleanProps } } : n))
    res.json({ screen: merged, props: cleanProps, aiNote, rejected: false })
  } catch (e) {
    console.error('refine error:', e)
    res.status(500).json({ error: e.message || 'AI 服务异常' })
  }
})

// ---- shared: call model ----
async function callModel(provider, apiKey, baseURL, model, messages) {
  const client = buildClient({ provider: provider || 'openai', apiKey, baseURL })
  const completion = await client.chat.completions.create({
    model: resolveModel(provider, model),
    messages,
    temperature: 0.3,
    response_format: { type: 'json_object' },
  })
  return completion.choices[0].message.content
}

// 构建全局意图简报（注入 system prompt）
function buildIntentBrief(note, screen) {
  const deleted = collectDeleted(screen)
  const marks = collectThemeMarks(screen)
  const brief = [
    `### 本轮修改诉求`,
    note,
    ``,
    `### 当前已删减节点（deleted: true，保留空位）`,
    deleted.length ? deleted.map((id) => `- ${id}`).join('\n') : '(无)',
    ``,
    `### 当前主题标记分布`,
    marks.length ? marks.map(([id, m]) => `- ${id}: ${m}`).join('\n') : '(无显式主题标记)',
  ]
  return brief.join('\n')
}

function collectDeleted(node, out = []) {
  if (node.deleted === true) out.push(node.id)
  for (const c of node.children || []) collectDeleted(c, out)
  return out
}

function collectThemeMarks(node, out = []) {
  if (node.themeMark) out.push([node.id, node.themeMark])
  for (const c of node.children || []) collectThemeMarks(c, out)
  return out
}

// 把 schema 转成给模型的"可读约束摘要"
function schemaSummary() {
  const lines = []
  for (const [type, def] of Object.entries(SCHEMA)) {
    const props = Object.entries(def.props || {}).map(([k, spec]) => {
      const s = spec
      if (s.type === 'enum') return `${k}∈[${s.options.join(',')}]`
      if (s.type === 'token') return `${k}∈token(${s.tokenGroup}):[${s.options.join(',')}]`
      if (s.type === 'bool') return `${k}∈[true,false]`
      return `${k}:${s.type}`
    })
    lines.push(`- ${type}(${def.children === false ? 'leaf' : 'container'}): ${props.join('；')}`)
  }
  return lines.join('\n')
}

app.post('/api/generate', async (req, res) => {
  try {
    const { prompt, provider, apiKey, baseURL, model } = req.body
    if (!prompt) return res.status(400).json({ error: '缺少 prompt' })
    if (!apiKey && !process.env.OPENAI_API_KEY && provider !== 'local')
      return res.status(400).json({ error: '缺少 API Key（请在设置面板填写，或配置 .env）' })

    const sys = `你是 UI 范式生成器。根据自然语言描述，生成一棵 UI 节点树 JSON。
可用组件与约束：
${schemaSummary()}

## 节点契约
每个节点输出必须包含 {id, type, props, children?}，并可携带以下契约元字段（护栏会透传，不校验枚举）：
- role: 语义角色（如 title/amount/budgetCard/progress/showcase）
- subRole: 细分角色（如 cat/rabbit）
- themeMark: 主题标记 ∈ ["cat","rabbit","neutral"]
- tokens: {propKey: tokenKey} 节点级 token 引用
- deleted: true — 标记删掉的节点（保留空位，不要直接移除 children 中的条目，否则会破坏锚点）

## 锚点保护（强制）
- 每个节点必须有唯一且稳定的 id（推荐语义化命名，如 budget_cat_title）。
- 根节点 id 必须是 "root"，type 必须是 "List"。

## 主题策略
- 当用户表达主题倾向（例如"猫兔主题"），你必须把所有相关视觉节点显式标注 themeMark: "cat"/"rabbit"，并通过 tokens 引用主题 token（如有）。
- 当用户表达删减倾向（例如"不需要展示卡片"），你应通过 deleted: true 标记对应节点，而非直接移除。

输出格式：
{"screen": {"id":"root","type":"List","props":{"gap":"md"},"children":[ ... 符合上述组件与枚举的节点 ... ]}, "aiNote":"一句话说明布局思路"}
规则：
1. 根必须是 List。
2. 每个节点只能用上面列出的组件类型和枚举值（radius/space 取 token 选项）。
3. 输出合法 JSON，不要 markdown 代码块。`
    const raw = await callModel(provider, apiKey, baseURL, model, [
      { role: 'system', content: sys },
      { role: 'user', content: '请生成：' + prompt },
    ])
    let parsed
    try { parsed = JSON.parse(raw) } catch { parsed = JSON.parse(raw.replace(/```json|```/g, '').trim()) }
    if (!parsed.screen) return res.status(500).json({ error: 'AI 未返回 screen' })
    res.json({ screen: parsed.screen, aiNote: parsed.aiNote || '' })
  } catch (e) {
    console.error('generate error:', e)
    res.status(500).json({ error: e.message || 'AI 服务异常' })
  }
})

app.post('/api/explain', async (req, res) => {
  try {
    const { screen, provider, apiKey, baseURL, model } = req.body
    if (!screen) return res.status(400).json({ error: '缺少 screen' })
    if (!apiKey && !process.env.OPENAI_API_KEY && provider !== 'local')
      return res.status(400).json({ error: '缺少 API Key' })
    const sys = `你是 UI 范式评审。用中文简洁说明这棵 UI 节点树的设计意图、组件用法、是否符合范式（语义意图+token），并指出可改进点。只输出纯文本。`
    const raw = await callModel(provider, apiKey, baseURL, model, [
      { role: 'system', content: sys },
      { role: 'user', content: '节点树：\n' + JSON.stringify(screen, null, 2) },
    ])
    res.json({ explanation: raw })
  } catch (e) {
    console.error('explain error:', e)
    res.status(500).json({ error: e.message || 'AI 服务异常' })
  }
})

app.post('/api/validate', async (req, res) => {
  try {
    const { caseId, platform, sourceDoc, projectedCode, provider, apiKey, baseURL, model, capabilityMatrix } = req.body
    if (!sourceDoc || !projectedCode) {
      return res.status(400).json({ error: '缺少 sourceDoc / projectedCode' })
    }

    const semanticScorer = apiKey || process.env.OPENAI_API_KEY || provider === 'local'
      ? async ({ sourceDoc: doc, projectedCode: code, platform: targetPlatform }) => {
          const sys = '你是 UI-IR 理论验证器中的语义评分器。只输出 JSON：' +
            '{"score":0到1之间的小数,"observation":"一句中文结论","rootCause":"一句中文根因"}。' +
            '你要判断 projectedCode 是否仍然保留 sourceDoc 的主要界面意图、组件语义、状态感知和可读性。不要写长解释。'
          const user = 'sourceDoc:\n' + JSON.stringify(doc, null, 2) +
            '\n\nplatform: ' + targetPlatform + '\n\nprojectedCode:\n' + code
          const raw = await callModel(provider, apiKey, baseURL, model, [
            { role: 'system', content: sys },
            { role: 'user', content: user },
          ])
          let parsed
          try {
            parsed = JSON.parse(raw)
          } catch {
            const fence = String.fromCharCode(96).repeat(3)
            parsed = JSON.parse(raw.replaceAll(fence + 'json', '').replaceAll(fence, '').trim())
          }
          return {
            score: typeof parsed.score === 'number' ? parsed.score : 0,
            observation: parsed.observation || '',
            rootCause: parsed.rootCause || '',
          }
        }
      : undefined

    const report = await validateUiIrCase(
      { caseId, platform, sourceDoc, projectedCode, capabilityMatrix },
      { semanticScorer, capabilityMatrix },
    )

    res.json({ report })
  } catch (e) {
    console.error('validate error:', e)
    res.status(500).json({ error: e.message || 'AI 服务异常' })
  }
})

app.post('/api/research', async (req, res) => {
  try {
    const {
      screen,
      tokens,
      platform,
      caseId,
      archive,
      archiveRootDir,
      capabilityMatrix,
      provenance,
      lossBudget,
      states,
      events,
      transitions,
      bindings,
      extensions,
      projectedCode,
    } = req.body

    if (!screen) {
      return res.status(400).json({ error: '缺少 screen' })
    }

    const pack = await buildResearchExportPack(screen, tokens || {}, {
      platform: platform || 'compose',
      caseId,
      capabilityMatrix,
      provenance,
      lossBudget,
      states,
      events,
      transitions,
      bindings,
      extensions,
      projectedCode,
    })

    let archiveResult = null
    if (archive === true || archive === 'true') {
      archiveResult = await writeResearchArchive(pack, { rootDir: archiveRootDir })
    }

    res.json({ pack, archive: archiveResult })
  } catch (e) {
    console.error('research error:', e)
    res.status(500).json({ error: e.message || 'AI 服务异常' })
  }
})

app.post('/api/research/web-evidence', async (req, res) => {
  try {
    const {
      document,
      workflow,
      caseId,
      family,
      archive,
      archiveRootDir,
      capabilityContract,
      requiredRuntimeChannels,
      viewport,
      environment,
      screenshotDir,
      browserExecutablePath,
      expectedPngBase64,
      visualRegions,
      threshold,
    } = req.body

    if (!document || !workflow) {
      return res.status(400).json({ error: '缺少 document / workflow' })
    }

    const result = await runWebEvidenceCase(document, workflow, {
      caseId,
      family,
      capabilityContract,
      requiredRuntimeChannels,
      viewport,
      environment,
      screenshotDir,
      browserExecutablePath,
      expectedPng: decodePngBase64(expectedPngBase64),
      regions: visualRegions,
      threshold,
    })

    let archiveResult = null
    if (archive === true || archive === 'true') {
      const visualObservation = result.evidenceRun?.evidence?.visual || result.visual
      const artifacts = [
        { kind: 'source-ui-ir', filename: 'source-ui-ir.json', mime: 'application/json', text: JSON.stringify(document, null, 2) },
        { kind: 'projected-artifact', filename: 'projected-artifact.html', mime: 'text/html', text: result.projection.artifact },
        { kind: 'runtime-observation', filename: 'runtime-observation.json', mime: 'application/json', text: JSON.stringify(result.workflow, null, 2) },
        { kind: 'workflow-observation', filename: 'workflow-observation.json', mime: 'application/json', text: JSON.stringify(result.workflow, null, 2) },
        { kind: 'visual-observation', filename: 'visual-observation.json', mime: 'application/json', text: JSON.stringify(visualObservation, null, 2) },
        { kind: 'verification-report', filename: 'verification-report.json', mime: 'application/json', text: JSON.stringify(result.report, null, 2) },
      ]
      if (result.visual?.artifacts?.actualPngBase64) artifacts.push({ kind: 'visual-actual', filename: 'visual-actual.png', mime: 'image/png', data: result.visual.artifacts.actualPngBase64, encoding: 'base64' })
      if (result.visual?.artifacts?.referencePngBase64) artifacts.push({ kind: 'visual-reference', filename: 'visual-reference.png', mime: 'image/png', data: result.visual.artifacts.referencePngBase64, encoding: 'base64' })
      if (result.visual?.artifacts?.diffPngBase64) artifacts.push({ kind: 'visual-diff', filename: 'visual-diff.png', mime: 'image/png', data: result.visual.artifacts.diffPngBase64, encoding: 'base64' })
      archiveResult = await writeEvidenceArchive({
        manifest: result.manifest,
        evidenceRun: result.evidenceRun,
        metrics: result.metrics,
        artifacts,
      }, { rootDir: archiveRootDir })
    }

    res.json({ result, archive: archiveResult })
  } catch (e) {
    console.error('web evidence error:', e)
    res.status(500).json({ error: e.message || 'Web evidence experiment failed' })
  }
})

app.listen(PORT, () => {
  console.log('UI Paradigm AI server on http://localhost:' + PORT)
})
