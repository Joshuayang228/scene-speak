/**
 * 内置模型服务商入口注册表（移植自 ../my-agent/src/shared/provider-presets.ts）
 * 设计意图：提供稳定的服务商分组与默认 Base URL，选定服务商后自动填充端点，避免手敲地址出错。
 */

export type ProviderPresetGroup = '国内服务商' | '海外直连' | '本地 / 自定义'

export interface ProviderPreset {
  id: string
  group: ProviderPresetGroup
  label: string
  baseUrl: string
  defaultModel: string
  provider: 'auto' | 'openai' | 'gemini' | 'anthropic'
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'deepseek',
    group: '国内服务商',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-flash',
    provider: 'openai',
  },
  {
    id: 'siliconflow',
    group: '国内服务商',
    label: '硅基流动 SiliconFlow',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
    provider: 'openai',
  },
  {
    id: 'moonshot',
    group: '国内服务商',
    label: 'Kimi / Moonshot',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
    provider: 'openai',
  },
  {
    id: 'zhipu',
    group: '国内服务商',
    label: '智谱 AI',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    provider: 'openai',
  },
  {
    id: 'dashscope',
    group: '国内服务商',
    label: '阿里云百炼',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    provider: 'openai',
  },
  {
    id: 'volces',
    group: '国内服务商',
    label: '火山引擎 Ark',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: '',
    provider: 'openai',
  },
  {
    id: 'openai',
    group: '海外直连',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    provider: 'openai',
  },
  {
    id: 'gemini',
    group: '海外直连',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    provider: 'gemini',
  },
  {
    id: 'anthropic',
    group: '海外直连',
    label: 'Anthropic Claude',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-3-5-haiku-latest',
    provider: 'anthropic',
  },
  {
    id: 'ollama',
    group: '本地 / 自定义',
    label: 'Ollama 本地服务',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:7b',
    provider: 'openai',
  },
  {
    id: 'custom',
    group: '本地 / 自定义',
    label: '自定义 OpenAI 兼容地址',
    baseUrl: '',
    defaultModel: '',
    provider: 'auto',
  },
] as const

export const PROVIDER_PRESET_GROUPS: readonly ProviderPresetGroup[] = [
  '国内服务商',
  '海外直连',
  '本地 / 自定义',
]

export function detectPresetIdFromBaseUrl(baseUrl: string): string {
  const normalized = baseUrl.trim().replace(/\/+$/, '').toLowerCase()
  const matched = PROVIDER_PRESETS.find(
    (p) => p.baseUrl && p.baseUrl.replace(/\/+$/, '').toLowerCase() === normalized,
  )
  return matched ? matched.id : 'custom'
}
