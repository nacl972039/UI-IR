import { useEditor } from '../store/useEditor'
import type { NodeData, AiConfig } from '../store/useEditor'

export async function refineWithAI(
  screen: NodeData,
  nodeId: string | null,
  note: string,
  config: AiConfig,
  scope: 'node' | 'global' = 'node'
): Promise<{ screen: NodeData; aiNote: string; rejected: boolean; props?: Record<string, any> }> {
  const res = await fetch('/api/refine', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      screen,
      nodeId: nodeId || '__global__',
      note,
      provider: config.provider,
      apiKey: config.apiKey,
      baseURL: config.baseURL,
      model: config.model,
      scope,
    }),
  })
  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err.error || 'AI 服务调用失败')
  }
  const data = await res.json()
  return { screen: data.screen, aiNote: data.aiNote || '', rejected: !!data.rejected, props: data.props }
}

export interface ProviderMeta {
  id: string
  label: string
  defaultBase: string
  defaultModel: string
}

export async function fetchProviders(): Promise<ProviderMeta[]> {
  const res = await fetch('/api/providers')
  if (!res.ok) return []
  const data = await res.json()
  return data.providers || []
}
