import React from 'react'
import { useEditor, NodeData } from '../store/useEditor'

// 把 dp 单位转成 CSS 可用的 px（设计基准 1dp=1px，预览按比例缩放）
function dpToPx(value: any): string {
  if (typeof value !== 'string') return String(value)
  if (value.endsWith('dp')) return value.replace('dp', 'px')
  if (value.endsWith('px')) return value
  return value
}

// 递归解析 token 引用，支持 "color.bg" 或 "shadow.convex.up" 多层
// 兼容自定义格式 {value} 与 W3C Design Tokens 格式 {$value}
function resolveToken(tokens: any, ref: string): string {
  const parts = ref.split('.')
  let cur: any = tokens
  for (const p of parts) {
    if (cur && typeof cur === 'object' && p in cur) cur = cur[p]
    else return ref
  }
  if (cur && typeof cur === 'object') {
    if ('$value' in cur) cur = cur.$value
    else if ('value' in cur) cur = cur.value
  }
  if (typeof cur === 'string' && cur.includes('.')) return resolveToken(tokens, cur)
  return String(cur)
}

// 解析主题化 token：优先 theme[mark].color.xxx，回退到全局 token
function resolveThemeToken(tokens: any, themeMark: string | undefined, path: string): string {
  if (themeMark && tokens?.theme?.[themeMark]?.color) {
    const parts = path.split('.')
    let cur: any = tokens.theme[themeMark].color
    for (const p of parts) {
      if (cur && typeof cur === 'object' && p in cur) cur = cur[p]
      else return resolveToken(tokens, path)
    }
    if (cur && typeof cur === 'object') {
      if ('$value' in cur) return String(cur.$value)
      if ('value' in cur) return String(cur.value)
    }
    if (typeof cur === 'string') return cur
  }
  return resolveToken(tokens, path)
}

function shadowCss(tokens: any, variant: string): string {
  const sh = tokens.shadow?.[variant]
  if (!sh) return 'none'
  const up = dpToPx(resolveToken(tokens, sh.up))
  const dn = dpToPx(resolveToken(tokens, sh.dn))
  const blur = dpToPx(sh.blur)
  const off = dpToPx(sh.offset)
  if (variant === 'convex') {
    return `${off} ${off} ${blur} ${dn}, -${off} -${off} ${blur} ${up}`
  }
  return `inset ${off} ${off} ${blur} ${dn}, inset -${off} -${off} ${blur} ${up}`
}

function getThemeBg(tokens: any, themeMark: string | undefined): string | null {
  if (!themeMark || !tokens?.theme?.[themeMark]?.color?.bg?.tint) return null
  const v = tokens.theme[themeMark].color.bg.tint
  return v.$value || v.value || v
}

function RenderNodeInner({ node }: { node: NodeData }) {
  const { tokens, selectedId, select } = useEditor()
  const selected = selectedId === node.id
  const mark = node.themeMark
  const isDeleted = node.deleted === true

  const themeBg = getThemeBg(tokens, mark)
  const baseBg = themeBg || dpToPx(resolveToken(tokens, 'color.bg'))
  const sh = shadowCss(tokens, node.props.variant || 'flat')

  const base: React.CSSProperties = {
    background: baseBg,
    boxShadow: node.props.variant === 'flat' ? 'none' : sh,
    borderRadius: dpToPx(resolveToken(tokens, 'radius.' + (node.props.radius || 'btn'))),
    padding: '16px',
    position: 'relative',
    outline: selected ? '2px solid #5B8DEF' : 'none',
    cursor: 'pointer',
    opacity: isDeleted ? 0.35 : 1,
    textDecoration: isDeleted ? 'line-through' : 'none',
    transition: 'opacity 150ms, background 200ms',
  }

  const onClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    select(node.id)
  }

  switch (node.type) {
    case 'Button':
      return (
        <button
          data-node-id={node.id}
          onClick={onClick}
          style={{
            ...base,
            width: node.props.fullWidth ? '100%' : 'auto',
            height: '56px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: resolveToken(tokens, 'color.text-primary'),
            fontSize: '16px',
            fontWeight: 500,
            border: 'none',
            userSelect: 'none',
          }}
        >
          {node.props.label}
        </button>
      )
    case 'Card':
      return (
        <div data-node-id={node.id} onClick={onClick} style={base}>
          {node.children?.map((c) => <RenderNodeInner key={c.id} node={c} />)}
        </div>
      )
    case 'Input':
      return (
        <div
          data-node-id={node.id}
          onClick={onClick}
          style={{
            ...base,
            height: '56px',
            display: 'flex',
            alignItems: 'center',
            color: resolveToken(tokens, 'color.text-hint'),
            fontSize: '16px',
          }}
        >
          {node.props.placeholder || '请输入'}
        </div>
      )
    case 'Text': {
      const sizes: any = { sm: '14px', base: '16px', lg: '20px', title: '32px' }
      const weights: any = { regular: 400, medium: 500, bold: 700 }
      const textColor = (mark && node.role === 'title')
        ? resolveThemeToken(tokens, mark, 'accent')
        : resolveToken(tokens, 'color.text-primary')
      return (
        <div
          data-node-id={node.id}
          onClick={onClick}
          style={{
            background: 'transparent',
            boxShadow: 'none',
            padding: '4px 0',
            color: textColor,
            fontSize: sizes[node.props.size] || '16px',
            fontWeight: weights[node.props.weight] || 400,
            cursor: 'pointer',
            opacity: isDeleted ? 0.35 : 1,
            textDecoration: isDeleted ? 'line-through' : 'none',
          }}
        >
          {node.props.content}
        </div>
      )
    }
    case 'Sheet':
      return (
        <div
          data-node-id={node.id}
          onClick={onClick}
          style={{
            ...base,
            width: '100%',
            padding: '20px',
            borderTopLeftRadius: '24px',
            borderTopRightRadius: '24px',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
          }}
        >
          <div style={{ fontSize: '16px', fontWeight: 600, color: resolveToken(tokens, 'color.text-primary') }}>
            {node.props.title || '半屏面板'}
          </div>
          {node.children?.map((c) => <RenderNodeInner key={c.id} node={c} />)}
        </div>
      )
    case 'Slider': {
      const pct = (() => {
        const v = parseFloat(node.props.value || '0')
        const min = parseFloat(node.props.min || '0')
        const max = parseFloat(node.props.max || '100')
        return Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100))
      })()
      return (
        <div data-node-id={node.id} onClick={onClick} style={{ ...base, padding: '8px 12px' }}>
          <div style={{ height: '8px', borderRadius: '4px', background: resolveToken(tokens, 'color.bg-sunken'), boxShadow: shadowCss(tokens, 'concave'), overflow: 'hidden' }}>
            <div style={{ width: pct + '%', height: '100%', background: resolveThemeToken(tokens, mark, 'status') }} />
          </div>
          <div style={{ fontSize: '12px', color: resolveToken(tokens, 'color.text-hint'), marginTop: '4px' }}>
            {node.props.value} / {node.props.max}
          </div>
        </div>
      )
    }
    case 'ProgressBar': {
      const pv = parseFloat(node.props.value || '0')
      const statusColor = node.props.status === 'warning'
        ? resolveToken(tokens, 'color.status-warning')
        : node.props.status === 'danger'
        ? resolveToken(tokens, 'color.status-danger')
        : resolveThemeToken(tokens, mark, 'status')
      return (
        <div data-node-id={node.id} onClick={onClick} style={{ ...base, padding: '10px 14px' }}>
          <div style={{ height: '14px', borderRadius: '7px', background: resolveToken(tokens, 'color.bg-sunken'), boxShadow: shadowCss(tokens, 'concave'), overflow: 'hidden' }}>
            <div style={{ width: Math.max(0, Math.min(100, pv)) + '%', height: '100%', background: statusColor, transition: 'width 200ms cubic-bezier(0,0,0.2,1)' }} />
          </div>
          <div style={{ fontSize: '12px', color: resolveToken(tokens, 'color.text-hint'), marginTop: '4px' }}>{pv}%</div>
        </div>
      )
    }
    case 'Switch': {
      const on = !!node.props.checked
      return (
        <div data-node-id={node.id} onClick={onClick}>
          <div
            onClick={onClick}
            style={{
              ...base,
              width: '52px',
              height: '30px',
              borderRadius: '15px',
              padding: '3px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: on ? 'flex-end' : 'flex-start',
              background: on ? resolveThemeToken(tokens, mark, 'status') : resolveToken(tokens, 'color.bg-sunken'),
              boxShadow: shadowCss(tokens, 'concave'),
              cursor: 'pointer',
            }}
          >
            <div style={{ width: '24px', height: '24px', borderRadius: '12px', background: resolveToken(tokens, 'color.bg'), boxShadow: shadowCss(tokens, 'convex') }} />
          </div>
        </div>
      )
    }
    case 'Icon': {
      const glyphs: any = {
        plus: '+', minus: '−', check: '✓', gear: '⚙', trash: '🗑',
        edit: '✎', home: '⌂', bell: '🔔',
      }
      const iconColor = mark ? resolveThemeToken(tokens, mark, 'accent') : resolveToken(tokens, 'color.text-primary')
      return (
        <div
          data-node-id={node.id}
          onClick={onClick}
          style={{
            ...base,
            width: '40px',
            height: '40px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '20px',
            color: iconColor,
            userSelect: 'none',
          }}
        >
          {glyphs[node.props.glyph] || '+'}
        </div>
      )
    }
    case 'Image':
      return (
        <div data-node-id={node.id} onClick={onClick} style={{ ...base, padding: '0', overflow: 'hidden', height: '120px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {node.props.src
            ? <img src={node.props.src} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            : <div style={{ color: resolveToken(tokens, 'color.text-hint'), fontSize: '13px' }}>图片占位</div>}
        </div>
      )
    case 'List': {
      const gap = dpToPx(tokens.space?.[node.props.gap] || '16px')
      return (
        <div
          data-node-id={node.id}
          onClick={onClick}
          style={{
            background: 'transparent',
            boxShadow: 'none',
            padding: '0',
            display: 'flex',
            flexDirection: 'column',
            gap,
          }}
        >
          {node.children?.map((c) => <RenderNodeInner key={c.id} node={c} />)}
        </div>
      )
    }
    default:
      return (
        <div data-node-id={node.id} onClick={onClick} style={base}>
          未知组件 {node.type}
        </div>
      )
  }
}

export function RenderNode({ node }: { node: NodeData }) {
  return <RenderNodeInner node={node} />
}
