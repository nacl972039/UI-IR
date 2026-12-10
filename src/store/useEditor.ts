import { create } from 'zustand'

export interface NodeData {
  id: string
  type: string
  props: Record<string, any>
  note?: string
  role?: string
  subRole?: string
  themeMark?: 'cat' | 'rabbit' | 'neutral'
  tokens?: Record<string, string>
  deleted?: boolean
  children?: NodeData[]
}

export interface AiConfig {
  provider: string
  apiKey: string
  baseURL: string
  model: string
}

// types that may contain children
const CONTAINER_TYPES = ['List', 'Card']

interface EditorState {
  screen: NodeData
  tokens: any
  schema: any
  selectedId: string | null
  note: string
  aiConfig: AiConfig
  past: NodeData[]
  future: NodeData[]
  setScreen: (s: NodeData) => void
  setTokens: (t: any) => void
  setSchema: (s: any) => void
  select: (id: string | null) => void
  updateNodeProp: (id: string, key: string, value: any) => void
  addChild: (parentId: string, type: string) => void
  deleteNode: (id: string) => void
  undo: () => void
  redo: () => void
  setNote: (n: string) => void
  setAiConfig: (c: Partial<AiConfig>) => void
  replaceScreen: (s: NodeData) => void
}

function findNode(node: NodeData, id: string): NodeData | null {
  if (node.id === id) return node
  for (const c of node.children || []) {
    const r = findNode(c, id)
    if (r) return r
  }
  return null
}

function mapNode(node: NodeData, fn: (n: NodeData) => NodeData): NodeData {
  const next = fn(node)
  if (!next.children) return next
  return { ...next, children: next.children.map((c) => mapNode(c, fn)) }
}

function removeNode(node: NodeData, id: string): NodeData {
  if (!node.children) return node
  return {
    ...node,
    children: node.children.filter((c) => c.id !== id).map((c) => removeNode(c, id)),
  }
}

function genId(): string {
  return 'node_' + Math.random().toString(36).slice(2, 9)
}

function defaultPropsFor(type: string, schema: any): Record<string, any> {
  const def = schema?.[type]?.props || {}
  const out: Record<string, any> = {}
  for (const [k, spec] of Object.entries(def)) {
    out[k] = (spec as any).default
  }
  return out
}

const HISTORY_LIMIT = 50
const STORAGE_KEY = 'ui-paradigm-ai-config'
const ENC_PREFIX = 'enc::'

// 轻量加密：用固定派生密钥（本机浏览器）对 key 做 AES-GCM，避免明文存 localStorage 被 XSS 读取
// 注意：这不是高安全方案（密钥在前端代码中），只是提升门槛，避免明文泄露。
async function deriveKey(): Promise<CryptoKey> {
  const enc = new TextEncoder()
  const base = enc.encode('ui-paradigm-static-salt-v1')
  const keyMaterial = await crypto.subtle.importKey('raw', base, 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: enc.encode('ui-paradigm'), iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

async function encryptStr(plain: string): Promise<string> {
  try {
    const key = await deriveKey()
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain))
    const buf = new Uint8Array(iv.length + ct.byteLength)
    buf.set(iv, 0)
    buf.set(new Uint8Array(ct), iv.length)
    return ENC_PREFIX + btoa(String.fromCharCode(...buf))
  } catch {
    return plain // 降级：加密不可用时明文存储
  }
}

async function decryptStr(stored: string): Promise<string> {
  if (!stored.startsWith(ENC_PREFIX)) return stored
  try {
    const key = await deriveKey()
    const buf = Uint8Array.from(atob(stored.slice(ENC_PREFIX.length)), (c) => c.charCodeAt(0))
    const iv = buf.slice(0, 12)
    const ct = buf.slice(12)
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct)
    return new TextDecoder().decode(pt)
  } catch {
    return ''
  }
}

function loadConfig(): AiConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const obj = JSON.parse(raw)
      // apiKey 字段若是加密串则解密（同步降级：解密是异步，这里先原样返回，由 store 初始化后补解密）
      return obj
    }
  } catch {}
  return { provider: 'stepfun', apiKey: '', baseURL: 'https://api.stepfun.com/step_plan/v1', model: 'step-3.7-flash' }
}

export const useEditor = create<EditorState>((set, get) => ({
  screen: { id: 'root', type: 'List', props: {}, children: [] },
  tokens: {},
  schema: {},
  selectedId: null,
  note: '',
  aiConfig: loadConfig(),
  past: [],
  future: [],
  setScreen: (s) => set({ screen: s }),
  setTokens: (t) => set({ tokens: t }),
  setSchema: (s) => set({ schema: s }),
  select: (id) => set({ selectedId: id, note: '' }),
  updateNodeProp: (id, key, value) =>
    set((st) => {
      const past = [...st.past, st.screen].slice(-HISTORY_LIMIT)
      return {
        past,
        future: [],
        screen: mapNode(st.screen, (n) =>
          n.id === id ? { ...n, props: { ...n.props, [key]: value } } : n
        ),
      }
    }),
  addChild: (parentId, type) =>
    set((st) => {
      const parent = findNode(st.screen, parentId)
      if (!parent || !CONTAINER_TYPES.includes(parent.type)) return {}
      const newNode: NodeData = {
        id: genId(),
        type,
        props: defaultPropsFor(type, st.schema),
        children: CONTAINER_TYPES.includes(type) ? [] : undefined,
      }
      const past = [...st.past, st.screen].slice(-HISTORY_LIMIT)
      return {
        past,
        future: [],
        screen: mapNode(st.screen, (n) =>
          n.id === parentId ? { ...n, children: [...(n.children || []), newNode] } : n
        ),
      }
    }),
  deleteNode: (id) =>
    set((st) => {
      if (id === st.screen.id) return {}
      const past = [...st.past, st.screen].slice(-HISTORY_LIMIT)
      return {
        past,
        future: [],
        screen: removeNode(st.screen, id),
        selectedId: st.selectedId === id ? null : st.selectedId,
      }
    }),
  undo: () =>
    set((st) => {
      if (!st.past.length) return {}
      const prev = st.past[st.past.length - 1]
      return {
        past: st.past.slice(0, -1),
        future: [st.screen, ...st.future].slice(0, HISTORY_LIMIT),
        screen: prev,
      }
    }),
  redo: () =>
    set((st) => {
      if (!st.future.length) return {}
      const next = st.future[0]
      return {
        future: st.future.slice(1),
        past: [...st.past, st.screen].slice(-HISTORY_LIMIT),
        screen: next,
      }
    }),
  setNote: (n) => set({ note: n }),
  setAiConfig: (c) =>
    set((st) => {
      const next = { ...st.aiConfig, ...c }
      // apiKey 加密存储（避免明文 XSS 可读）；非 apiKey 字段原样
      const toStore = { ...next }
      if (typeof toStore.apiKey === 'string' && toStore.apiKey && !toStore.apiKey.startsWith(ENC_PREFIX)) {
        encryptStr(toStore.apiKey).then((enc) => {
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...next, apiKey: enc })) } catch {}
        })
      } else {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(toStore)) } catch {}
      }
      return { aiConfig: next }
    }),
  replaceScreen: (s) =>
    set((st) => ({
      past: [...st.past, st.screen].slice(-HISTORY_LIMIT),
      future: [],
      screen: s,
    })),
}))

// 初始化后：若持久化的 aiConfig.apiKey 是加密串，解密到内存（保证发送给模型的是明文）
;(async () => {
  const cfg = useEditor.getState().aiConfig
  if (cfg.apiKey && cfg.apiKey.startsWith(ENC_PREFIX)) {
    const plain = await decryptStr(cfg.apiKey)
    if (plain) useEditor.setState({ aiConfig: { ...cfg, apiKey: plain } })
  }
})()
