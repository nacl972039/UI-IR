import React, { useEffect } from 'react'
import './styles.css'
import { useEditor } from './store/useEditor'
import { RenderNode } from './render/RenderNode'
import { PropertyPanel } from './panels/PropertyPanel'
import { ProviderSettings } from './panels/ProviderSettings'
import { ExportPanel } from './panels/ExportPanel'
import { TweaksPanel } from './panels/TweaksPanel'
import { GlobalAiChat } from './panels/GlobalAiChat'

async function loadJson(url: string) {
  const r = await fetch(url)
  if (!r.ok) throw new Error('加载失败: ' + url)
  return r.json()
}

export function App() {
  const { screen, tokens, schema, setScreen, setTokens, setSchema, select, selectedId, undo, redo, past, future } =
    useEditor()

  useEffect(() => {
    Promise.all([
      loadJson('/tokens/tokens.json'),
      loadJson('/tokens/component-schema.json'),
      loadJson('/tokens/sample-screen.json'),
    ])
      .then(([t, s, sc]) => {
        setTokens(t)
        setSchema(s)
        setScreen(sc.root)
      })
      .catch((e) => console.error(e))
  }, [setScreen, setTokens, setSchema])

  // 键盘撤销/重做
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault(); undo()
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault(); redo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo])

  return (
    <div className="app">
      <header className="topbar">
        <span className="logo">UI Paradigm</span>
        <span className="sub">平台无关 UI 范式编辑器 · AI 反馈闭环</span>
        <div className="history-btns">
          <button onClick={undo} disabled={!past.length} title="撤销 (Ctrl+Z)">↶ 撤销</button>
          <button onClick={redo} disabled={!future.length} title="重做 (Ctrl+Y)">↷ 重做</button>
        </div>
        <TweaksPanel />
        <ProviderSettings />
        <ExportPanel />
      </header>
      <main className="layout">
        <section className="canvas" onClick={() => select(null)}>
          <div className="phone">
            <RenderNode node={screen} />
          </div>
        </section>
        <PropertyPanel />
      </main>
      <GlobalAiChat />
    </div>
  )
}
