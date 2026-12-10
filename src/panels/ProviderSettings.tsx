import React, { useEffect, useState } from 'react'
import { useEditor } from '../store/useEditor'
import { fetchProviders, ProviderMeta } from '../api/client'

export function ProviderSettings() {
  const { aiConfig, setAiConfig } = useEditor()
  const [providers, setProviders] = useState<ProviderMeta[]>([])
  const [open, setOpen] = useState(false)

  useEffect(() => {
    fetchProviders().then(setProviders).catch(() => {})
  }, [])

  const current = providers.find((p) => p.id === aiConfig.provider)

  function onProviderChange(id: string) {
    const meta = providers.find((p) => p.id === id)
    if (!meta) return
    setAiConfig({
      provider: id,
      baseURL: meta.defaultBase,
      model: meta.defaultModel,
    })
  }

  return (
    <div className="provider-bar">
      <button className="provider-toggle" onClick={() => setOpen((o) => !o)}>
        供应商设置 · {current?.label || aiConfig.provider}
      </button>

      {open && (
        <div className="provider-popup">
          <div className="field">
            <label>供应商</label>
            <select value={aiConfig.provider} onChange={(e) => onProviderChange(e.target.value)}>
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          {aiConfig.provider !== 'local' && (
            <div className="field">
              <label>API 密钥</label>
              <input
                type="password"
                value={aiConfig.apiKey}
                placeholder="粘贴你的 API 密钥（仅存本地浏览器）"
                onChange={(e) => setAiConfig({ apiKey: e.target.value })}
              />
            </div>
          )}

          <div className="field">
            <label>接口地址</label>
            <input
              value={aiConfig.baseURL}
              onChange={(e) => setAiConfig({ baseURL: e.target.value })}
            />
          </div>

          <div className="field">
            <label>模型名称</label>
            <input
              value={aiConfig.model}
              onChange={(e) => setAiConfig({ model: e.target.value })}
            />
          </div>

          <p className="hint">
            密钥仅保存在本机浏览器 localStorage（已加密），不进 git、不上传服务器（服务器转发用后即弃）。
          </p>
        </div>
      )}
    </div>
  )
}
