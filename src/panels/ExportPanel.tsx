import React, { useState } from 'react'
import { useEditor } from '../store/useEditor'
import { exportUiIrJson, exportUiMd, exportComposeKt, exportSwiftUi, exportFlutterDart, exportHtml, download, copyText } from '../export'

type Format = 'ui-json' | 'ui-md' | 'compose-kt' | 'swiftui' | 'flutter' | 'html'

export function ExportPanel() {
  const { screen, tokens } = useEditor()
  const [open, setOpen] = useState(false)
  const [format, setFormat] = useState<Format>('ui-json')
  const [copied, setCopied] = useState(false)

  function getContent(): { text: string; mime: string; filename: string } {
    if (format === 'ui-json') {
      return {
        text: exportUiIrJson(screen, tokens),
        mime: 'application/json',
        filename: 'ui.json',
      }
    }
    if (format === 'ui-md') {
      return {
        text: exportUiMd(screen, tokens),
        mime: 'text/markdown',
        filename: 'UI.md',
      }
    }
    if (format === 'compose-kt') {
      return {
        text: exportComposeKt(screen, tokens),
        mime: 'text/x-kotlin',
        filename: 'UiIrScreen.kt',
      }
    }
    if (format === 'swiftui') {
      return {
        text: exportSwiftUi(screen, tokens),
        mime: 'text/plain',
        filename: 'UiIrScreen.swift',
      }
    }
    if (format === 'flutter') {
      return {
        text: exportFlutterDart(screen, tokens),
        mime: 'text/plain',
        filename: 'ui_ir_screen.dart',
      }
    }
    return {
      text: exportHtml(screen, tokens),
      mime: 'text/html',
      filename: 'screen.html',
    }
  }

  async function handleCopy() {
    const ok = await copyText(getContent().text)
    setCopied(ok)
    setTimeout(() => setCopied(false), 1500)
  }

  function handleDownload() {
    const c = getContent()
    download(c.filename, c.text, c.mime)
  }

  return (
    <div className="export-wrap">
      <button className="export-toggle" onClick={() => setOpen((o) => !o)}>
        {open ? '收起' : '导出 UI'}
      </button>
      {open && (
        <div className="export-popup">
          <h4>导出当前界面</h4>
          <div className="export-formats">
            <button className={format === 'ui-json' ? 'active' : ''} onClick={() => setFormat('ui-json')}>
              UI-IR JSON
            </button>
            <button className={format === 'ui-md' ? 'active' : ''} onClick={() => setFormat('ui-md')}>
              UI.md
            </button>
            <button className={format === 'compose-kt' ? 'active' : ''} onClick={() => setFormat('compose-kt')}>
              Compose / Kotlin
            </button>
            <button className={format === 'swiftui' ? 'active' : ''} onClick={() => setFormat('swiftui')}>
              SwiftUI
            </button>
            <button className={format === 'flutter' ? 'active' : ''} onClick={() => setFormat('flutter')}>
              Flutter / Dart
            </button>
            <button className={format === 'html' ? 'active' : ''} onClick={() => setFormat('html')}>
              HTML / CSS 代码
            </button>
          </div>
          <p className="hint">
            {format === 'ui-json'
              ? 'canonical UI IR，给 agent 和编译器读取。'
              : format === 'ui-md'
                ? 'human-readable companion document for the same IR.'
                : format === 'compose-kt'
                  ? 'Android Compose source generated from the same canonical IR.'
                  : format === 'swiftui'
                    ? 'SwiftUI source generated from the same canonical IR.'
                    : format === 'flutter'
                      ? 'Flutter source generated from the same canonical IR.'
                : '当前 Web 渲染器的静态导出，证明跨平台 codegen 流程可用。'}
          </p>
          <div className="export-actions">
            <button onClick={handleDownload}>下载文件</button>
            <button onClick={handleCopy}>{copied ? '已复制' : '复制到剪贴板'}</button>
          </div>
        </div>
      )}
    </div>
  )
}
