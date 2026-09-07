import React, { useState } from 'react'
import { useEditor } from '../store/useEditor'
import { refineWithAI } from '../api/client'

const ADDABLE = ['Button', 'Card', 'Input', 'Text', 'List', 'Sheet', 'Slider', 'ProgressBar', 'Switch', 'Icon', 'Image']

// 属性 key → 中文标签
const PROP_LABELS: Record<string, string> = {
  variant: '样式风格',
  radius: '圆角',
  label: '文字',
  fullWidth: '占满宽度',
  placeholder: '占位提示',
  content: '内容',
  size: '字号',
  weight: '字重',
  gap: '间距',
  title: '标题',
  value: '当前值',
  min: '最小值',
  max: '最大值',
  checked: '开启',
  glyph: '图标',
  src: '图片地址',
  status: '状态',
}

// 组件类型 → 中文名
const TYPE_LABELS: Record<string, string> = {
  Button: '按钮',
  Card: '卡片',
  Input: '输入框',
  Text: '文本',
  List: '列表',
  Sheet: '半屏面板',
  Slider: '滑块',
  ProgressBar: '进度条',
  Switch: '开关',
  Icon: '图标',
  Image: '图片',
}

export function PropertyPanel() {
  const {
    screen, schema, selectedId, note, aiConfig, setNote, updateNodeProp,
    addChild, deleteNode, undo, redo, past, future,
  } = useEditor()
  const [aiNote, setAiNote] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  function find(node: any, id: string): any {
    if (node.id === id) return node
    for (const c of node.children || []) {
      const r = find(c, id)
      if (r) return r
    }
    return null
  }
  const node = selectedId ? find(screen, selectedId) : null
  const def = node ? schema[node.type] : null
  const canHaveChildren = node && ['List', 'Card'].includes(node.type)

  async function handleSubmit() {
    if (!node) return
    setLoading(true)
    setError('')
    try {
      const res = await refineWithAI(screen, node.id, note, aiConfig, 'node')
      // 节点模式：优先用 AI 返回的 props diff 逐条合并（可靠，绕开整树往返）
      if (res.props && Object.keys(res.props).length) {
        for (const [k, v] of Object.entries(res.props)) {
          updateNodeProp(node.id, k, v)
        }
      } else {
        // 兜底：用整树
        useEditor.getState().replaceScreen(res.screen)
      }
      setAiNote(res.aiNote)
      if (res.rejected) setError('AI 返回异常，已自动保留原稿（见 AI 理解说明）')
      else setError('')
    } catch (e: any) {
      setError(e.message || '请求失败')
    } finally {
      setLoading(false)
    }
  }

  if (!node) {
    return (
      <aside className="panel">
        <h3>属性面板</h3>
        <p className="hint">点击预览区任意元素以编辑其属性</p>
        <div className="history-btns-side">
          <button onClick={undo} disabled={!past.length}>↶ 撤销</button>
          <button onClick={redo} disabled={!future.length}>↷ 重做</button>
        </div>
      </aside>
    )
  }

  return (
    <aside className="panel">
      <h3>属性面板 · {TYPE_LABELS[node.type] || node.type}</h3>
      <div className="field">
        <label>节点 ID</label>
        <code>{node.id}</code>
      </div>

      {/* 结构化快捷编辑：主区，即时生效 */}
      {def &&
        Object.entries(def.props).map(([key, spec]: any) => {
          const val = node.props[key]
          return (
            <div className="field" key={key}>
              <label>{PROP_LABELS[key] || key}</label>
              {spec.type === 'enum' && (
                <select value={val} onChange={(e) => updateNodeProp(node.id, key, e.target.value)}>
                  {spec.options.map((o: string) => (
                    <option key={o} value={o}>{o}</option>
                  ))}
                </select>
              )}
              {spec.type === 'token' && (
                <select value={val} onChange={(e) => updateNodeProp(node.id, key, e.target.value)}>
                  {spec.options.map((o: string) => (
                    <option key={o} value={o}>{PROP_LABELS[key] || key}：{o}</option>
                  ))}
                </select>
              )}
              {spec.type === 'string' && (
                <input value={val || ''} onChange={(e) => updateNodeProp(node.id, key, e.target.value)} />
              )}
              {spec.type === 'bool' && (
                <input type="checkbox" checked={!!val} onChange={(e) => updateNodeProp(node.id, key, e.target.checked)} />
              )}
            </div>
          )
        })}

      {/* 结构操作 */}
      <div className="struct-actions">
        {canHaveChildren && (
          <div className="add-row">
            <label>添加子节点</label>
            <select
              value=""
              onChange={(e) => { if (e.target.value) addChild(node.id, e.target.value) }}
            >
              <option value="">选择类型…</option>
              {ADDABLE.map((t) => (
                <option key={t} value={t}>{TYPE_LABELS[t] || t}</option>
              ))}
            </select>
          </div>
        )}
        {node.id !== screen.id && (
          <button className="danger" onClick={() => deleteNode(node.id)}>删除此节点</button>
        )}
      </div>

      {/* AI 微调：副区 */}
      <hr className="sep" />
      <details className="ai-section">
        <summary>AI 微调（可选）</summary>
        <div className="field">
          <label>修改批注（发给 AI）</label>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="例如：阴影再柔一点 / 圆角更大 / 按下时变凹陷"
          />
        </div>
        <button className="submit" disabled={loading || !note.trim()} onClick={handleSubmit}>
          {loading ? 'AI 处理中…' : '提交给 AI 修改'}
        </button>
        {aiNote && (
          <div className="ai-note">
            <strong>AI 理解：</strong>
            {aiNote}
          </div>
        )}
      </details>

      {error && <div className="error">{error}</div>}
    </aside>
  )
}
