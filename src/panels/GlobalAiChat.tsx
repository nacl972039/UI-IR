import React, { useState } from 'react'
import { useEditor } from '../store/useEditor'
import { refineWithAI } from '../api/client'

export function GlobalAiChat() {
  const { screen, aiConfig, selectedId, replaceScreen } = useEditor()
  const [note, setNote] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [aiNote, setAiNote] = useState('')
  const [mode, setMode] = useState<'global' | 'selected'>('global')

  // 当选择了节点且切到"选中节点"模式时，自动带上节点 id
  async function handleSend() {
    if (!note.trim() || loading) return
    setLoading(true)
    setError('')
    try {
      const useGlobal = mode === 'global' || !selectedId
      const res = await refineWithAI(
        screen,
        useGlobal ? null : selectedId,
        note,
        aiConfig,
        useGlobal ? 'global' : 'node'
      )
      replaceScreen(res.screen)
      setAiNote(res.aiNote)
      if (res.rejected) setError('AI 返回异常，已保留原稿（见 AI 回复）')
      else setError('')
    } catch (e: any) {
      setError(e.message || '请求失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="global-ai">
      <div className="global-ai-tabs">
        <button
          className={mode === 'global' ? 'active' : ''}
          onClick={() => setMode('global')}
        >
          全局修改
        </button>
        <button
          className={mode === 'selected' ? 'active' : ''}
          onClick={() => setMode('selected')}
          disabled={!selectedId}
          title={selectedId ? '仅改选中节点' : '先选中一个节点'}
        >
          仅改选中节点{mode === 'selected' && selectedId ? `（${selectedId}）` : ''}
        </button>
      </div>
      <div className="global-ai-input">
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={
            mode === 'global'
              ? '对整屏说需求，例如：把整体改成更柔和的凹陷风格 / 加一个底部导航栏 / 顶部加搜索框'
              : '对选中节点说需求，例如：圆角更大 / 改成凹陷态'
          }
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') handleSend()
          }}
        />
        <button className="send" onClick={handleSend} disabled={loading || !note.trim()}>
          {loading ? '生成中…' : '发送'}
        </button>
      </div>
      {aiNote && (
        <div className="global-ai-note">
          <strong>AI：</strong>
          {aiNote}
        </div>
      )}
      {error && <div className="error">{error}</div>}
    </div>
  )
}
