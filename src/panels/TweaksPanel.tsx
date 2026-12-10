import React, { useState } from 'react'
import { useEditor } from '../store/useEditor'
import { refineWithAI } from '../api/client'

const THEMES = [
  { id: 'cat-rabbit', label: '猫兔微拟态', emoji: '🐱🐰', desc: '暖黄猫 accent / 冷蓝兔 accent' },
  { id: 'minimal-dark', label: '极简暗黑', emoji: '🌑', desc: '银白 accent / 深黑背景' },
  { id: 'tech', label: '未来科技', emoji: '🚀', desc: '霓虹青 accent / 深空蓝背景' },
]

const THEME_PROMPTS: Record<string, string> = {
  'cat-rabbit': '把整体 UI 风格改成猫兔主题：猫相关节点用暖琥珀色(#F5A623)，兔相关节点用冷蓝色(#7BB8E0)，整体保持微拟态风格，圆角偏大，阴影柔和',
  'minimal-dark': '把整体 UI 风格改成极简暗黑主题：背景改为深黑色(#1A1A1A)，强调色改为银白(#E0E0E0)，状态色改为灰色(#888888)，去掉圆角，改为锐利直角，阴影改为微弱发光边',
  'tech': '把整体 UI 风格改成未来科技主题：背景改为深空蓝(#0A0E1A)，强调色改为霓虹青(#00E5FF)，状态色同霓虹青，添加微弱发光效果，圆角改为小圆角，整体冷峻科技感',
}

export function TweaksPanel() {
  const { screen, aiConfig, replaceScreen } = useEditor()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [aiNote, setAiNote] = useState('')
  const [activeTheme, setActiveTheme] = useState<string | null>(null)

  async function handleThemeChange(themeId: string) {
    setLoading(true)
    setError('')
    setActiveTheme(themeId)
    try {
      const res = await refineWithAI(
        screen,
        null,
        THEME_PROMPTS[themeId],
        aiConfig,
        'global'
      )
      replaceScreen(res.screen)
      setAiNote(res.aiNote || '')
      if (res.rejected) setError('AI 返回异常，已保留原稿')
    } catch (e: any) {
      setError(e.message || '请求失败')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="tweaks-wrap">
      <button
        className="tweaks-toggle"
        onClick={() => setOpen((o) => !o)}
        title="主题风格切换面板"
      >
        🎨 主题
      </button>
      {open && (
        <div className="tweaks-popup">
          <h4>主题风格 Tweaks</h4>
          <p className="tweaks-desc">一键切换整体 UI 风格，实时刷新预览</p>
          <div className="tweaks-themes">
            {THEMES.map((t) => (
              <button
                key={t.id}
                className={`tweaks-theme-btn ${activeTheme === t.id ? 'active' : ''}`}
                onClick={() => handleThemeChange(t.id)}
                disabled={loading}
              >
                <span className="theme-emoji">{t.emoji}</span>
                <span className="theme-label">{t.label}</span>
                <span className="theme-desc">{t.desc}</span>
              </button>
            ))}
          </div>
          {loading && <div className="tweaks-loading">AI 重构中…</div>}
          {aiNote && !loading && (
            <div className="tweaks-note">
              <strong>AI：</strong>{aiNote}
            </div>
          )}
          {error && <div className="tweaks-error">{error}</div>}
        </div>
      )}
    </div>
  )
}
