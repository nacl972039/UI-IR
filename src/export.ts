// 导出：UI-IR → 可复用产物（ui.json + UI.md + 目标平台代码）
// 当前支持：UI-IR JSON、UI.md、Compose/Kotlin、SwiftUI、Flutter、HTML/CSS（Web 渲染器静态导出）
import type { NodeData } from './store/useEditor'
import { createUiIrDocument, renderComposeKt, renderFlutterDart, renderSwiftUi, renderUiMd, serializeUiJson } from './ui-ir/index.js'

type TokensShape = {
  color?: Record<string, any>
  radius?: Record<string, any>
  space?: Record<string, any>
  shadow?: Record<string, any>
  motion?: Record<string, any>
}

// 递归读 W3C token 的 $value（兼容自定义 value）
function tv(t: any): string {
  if (t == null) return ''
  if (typeof t === 'string') return t
  if ('$value' in t) return t.$value
  if ('value' in t) return t.value
  return ''
}

// 把当前屏幕导出为 canonical UI-IR JSON
export function exportParadigmJson(screen: NodeData, tokens: TokensShape): string {
  return exportUiIrJson(screen, tokens)
}

export function exportUiIrJson(screen: NodeData, tokens: TokensShape): string {
  const doc = createUiIrDocument({
    name: screen.id || 'screen',
    screen,
    tokens,
    sourceUiMdPath: 'UI.md',
  })
  return serializeUiJson(doc)
}

export function exportUiMd(screen: NodeData, tokens: TokensShape): string {
  const doc = createUiIrDocument({
    name: screen.id || 'screen',
    screen,
    tokens,
    sourceUiMdPath: 'UI.md',
  })
  return renderUiMd(doc)
}

export function exportComposeKt(screen: NodeData, tokens: TokensShape): string {
  const doc = createUiIrDocument({
    name: screen.id || 'screen',
    screen,
    tokens,
    sourceUiMdPath: 'UI.md',
  })
  return renderComposeKt(doc)
}

export function exportSwiftUi(screen: NodeData, tokens: TokensShape): string {
  const doc = createUiIrDocument({
    name: screen.id || 'screen',
    screen,
    tokens,
    sourceUiMdPath: 'UI.md',
  })
  return renderSwiftUi(doc)
}

export function exportFlutterDart(screen: NodeData, tokens: TokensShape): string {
  const doc = createUiIrDocument({
    name: screen.id || 'screen',
    screen,
    tokens,
    sourceUiMdPath: 'UI.md',
  })
  return renderFlutterDart(doc)
}

// tokens 去掉 $type 等元数据，保留 $value，导出更干净
function stripTokens(t: TokensShape): any {
  const res: any = {}
  for (const [group, map] of Object.entries(t)) {
    res[group] = {}
    for (const [k, v] of Object.entries(map || {})) {
      res[group][k] = tv(v)
    }
  }
  return res
}

// ---- codegen: 范式 → 静态 HTML + 内联 CSS（Web 平台）----
// 复用渲染器同样的 token 解析与阴影逻辑
function resolve(t: TokensShape, ref: string): string {
  const parts = ref.split('.')
  let cur: any = t
  for (const p of parts) {
    if (cur && p in cur) cur = cur[p]
    else return ''
  }
  return tv(cur)
}

function dpToPx(s: string): number {
  const m = String(s).match(/-?\d+(\.\d+)?/)
  return m ? parseFloat(m[0]) : 0
}

function shadowCss(t: TokensShape, variant: string): string {
  const up = resolve(t, 'shadow.up')
  const dn = resolve(t, 'shadow.dn')
  if (variant === 'convex') return `inset 2px 2px 4px ${up}, inset -2px -2px 4px ${dn}`
  if (variant === 'concave') return `inset 3px 3px 6px ${dn}, inset -3px -3px 6px ${up}`
  if (variant === 'flat') return `3px 3px 8px ${up}, -3px -3px 8px ${dn}`
  return 'none'
}

function nodeToHtml(n: NodeData, t: TokensShape, indent: string): string {
  const p = n.props || {}
  const bg = resolve(t, 'color.bg')
  const r = dpToPx(resolve(t, 'radius.' + (p.radius || 'sm')))
  const shadow = shadowCss(t, p.variant || 'flat')
  switch (n.type) {
    case 'Button':
      return `${indent}<button class="btn" style="border-radius:${r}px;background:${bg};box-shadow:${shadow}">${p.label || '按钮'}</button>`
    case 'Card':
      return `${indent}<div class="card" style="border-radius:${r}px;background:${bg};box-shadow:${shadow}">\n${childrenHtml(n, t, indent + '  ')}${indent}</div>`
    case 'Input':
      return `${indent}<input class="input" placeholder="${p.placeholder || ''}" style="border-radius:${r}px;background:${bg};box-shadow:${shadow}" />`
    case 'Text': {
      const sizes: any = { sm: 13, base: 15, lg: 18, title: 26 }
      const weights: any = { regular: 400, medium: 500, bold: 700 }
      return `${indent}<div class="txt" style="font-size:${sizes[p.size || 'base']}px;font-weight:${weights[p.weight || 'regular']};color:${resolve(t, 'color.text-primary')}">${p.content || ''}</div>`
    }
    case 'List':
      return `${indent}<div class="list" style="display:flex;flex-direction:column;gap:${dpToPx(resolve(t, 'space.' + (p.gap || 'md')))}px">\n${childrenHtml(n, t, indent + '  ')}${indent}</div>`
    case 'Sheet':
      return `${indent}<div class="sheet" style="border-radius:24px;background:${bg};box-shadow:${shadow}">\n${childrenHtml(n, t, indent + '  ')}${indent}</div>`
    case 'Slider':
      return `${indent}<div class="slider" style="background:${bg};box-shadow:${shadowCss(t, 'concave')}"><div style="width:${p.value || 0}%;background:${resolve(t, 'color.status-normal')}"></div></div>`
    case 'ProgressBar':
      return `${indent}<div class="progress" style="background:${bg};box-shadow:${shadowCss(t, 'concave')}"><div style="width:${p.value || 0}%;background:${resolve(t, 'color.status-normal')}"></div></div>`
    case 'Switch':
      return `${indent}<div class="switch" style="background:${p.checked ? resolve(t, 'color.status-normal') : bg};box-shadow:${shadowCss(t, 'concave')}"></div>`
    case 'Icon':
      return `${indent}<div class="icon" style="background:${bg};box-shadow:${shadow};color:${resolve(t, 'color.text-primary')}">${p.glyph || '+'}</div>`
    case 'Image':
      return `${indent}<div class="image" style="border-radius:${r}px;background:${bg};box-shadow:${shadow}">${p.src ? `<img src="${p.src}"/>` : '图片占位'}</div>`
    default:
      return `${indent}<!-- 未知组件 ${n.type} -->`
  }
}

function childrenHtml(n: NodeData, t: TokensShape, indent: string): string {
  if (!n.children) return ''
  return n.children.map((c) => nodeToHtml(c, t, indent)).join('\n') + '\n'
}

export function exportHtml(screen: NodeData, tokens: TokensShape): string {
  const body = nodeToHtml(screen, tokens, '    ')
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>UI-IR 导出</title>
<style>
  body { margin:0; background:${resolve(tokens, 'color.bg-sunken') || '#e0e4ea'}; font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif; display:flex; justify-content:center; padding:40px; }
  .phone { width:390px; background:${resolve(tokens, 'color.bg')}; border-radius:32px; padding:24px; box-shadow:0 20px 50px rgba(0,0,0,0.15); }
</style>
</head>
<body>
  <div class="phone">
${body}  </div>
</body>
</html>`
}

// 触发浏览器下载
export function download(filename: string, content: string, mime = 'application/json') {
  const blob = new Blob([content], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

// 复制到剪贴板（带降级）
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
