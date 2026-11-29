import type { AppSettings, ProviderId, ProviderMeta } from '../types/aibo'

export const PROVIDERS: Record<ProviderId, ProviderMeta> = {
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    shortName: 'Gemini',
    description: '支援多模態看圖、原生工具呼叫與免費額度，還可開啟 Google 搜尋即時檢索',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    keyPlaceholder: 'AIzaSy...',
    docsUrl: 'https://aistudio.google.com/apikey',
    models: [
      {
        id: 'gemini-2.5-flash-lite',
        label: 'Gemini 2.5 Flash-Lite',
        tagline: '輕快低延遲 · 適合日常高頻陪伴對話',
        freeRpd: 500,
        freeRpm: 15,
      },
      {
        id: 'gemini-2.5-flash',
        label: 'Gemini 2.5 Flash',
        tagline: '均衡主力 · 多模態看圖與語意理解佳',
        freeRpd: 250,
        freeRpm: 10,
      },
      {
        id: 'gemini-3.5-flash-lite',
        label: 'Gemini 3.5 Flash-Lite',
        tagline: '次世代輕量主力 · 500 RPD 長對話流暢',
        freeRpd: 500,
        freeRpm: 15,
      },
      {
        id: 'gemma-4-26b-a4b-it',
        label: 'Gemma 4 26B (MoE)',
        tagline: '高配額短問答 · 30 RPM / 14.4K RPD',
        freeRpd: 14400,
        freeRpm: 30,
      },
    ],
  },
  openai: {
    id: 'openai',
    name: 'OpenAI / 相容端點',
    shortName: 'OpenAI',
    description: '支援 GPT 系列，也可自訂 Base URL 接 OpenRouter、DeepSeek、Groq 或本機 LM Studio',
    defaultBaseUrl: 'https://api.openai.com/v1',
    keyPlaceholder: 'sk-...',
    docsUrl: 'https://platform.openai.com/api-keys',
    models: [
      {
        id: 'gpt-4o-mini',
        label: 'GPT-4o mini',
        tagline: '快速省費 · 支援看圖與原生工具呼叫',
      },
      {
        id: 'gpt-4o',
        label: 'GPT-4o',
        tagline: '全能多模態旗艦 · 細膩中文與視覺理解',
      },
      {
        id: 'local-model',
        label: '本機模型 (LM Studio / Ollama)',
        tagline: '將 Base URL 改為 http://127.0.0.1:1234/v1 並開啟 CORS 即可使用',
      },
    ],
  },
  claude: {
    id: 'claude',
    name: 'Anthropic Claude',
    shortName: 'Claude',
    description: '情感表達自然、文筆溫潤細膩，非常適合深度陪伴與自我反思',
    defaultBaseUrl: 'https://api.anthropic.com',
    keyPlaceholder: 'sk-ant-...',
    docsUrl: 'https://console.anthropic.com/settings/keys',
    models: [
      {
        id: 'claude-sonnet-4-20250514',
        label: 'Claude Sonnet 4',
        tagline: '溫潤細膩 · 角色陪伴與深度對話首選',
      },
      {
        id: 'claude-3-5-haiku-latest',
        label: 'Claude 3.5 Haiku',
        tagline: '輕快回應 · 適合高頻日常聊天',
      },
    ],
  },
}

export const PROVIDER_LIST: ProviderMeta[] = [
  PROVIDERS.gemini,
  PROVIDERS.openai,
  PROVIDERS.claude,
]

export const DEFAULT_SETTINGS: AppSettings = {
  activeProvider: 'gemini',
  providers: {
    gemini: {
      apiKey: '',
      baseUrl: PROVIDERS.gemini.defaultBaseUrl,
      selectedModel: 'gemini-2.5-flash',
      customModel: '',
    },
    openai: {
      apiKey: '',
      baseUrl: PROVIDERS.openai.defaultBaseUrl,
      selectedModel: 'gpt-4o-mini',
      customModel: '',
    },
    claude: {
      apiKey: '',
      baseUrl: PROVIDERS.claude.defaultBaseUrl,
      selectedModel: 'claude-sonnet-4-20250514',
      customModel: '',
    },
  },
  temperature: 0.75,
  theme: 'system',
  demoMode: true,
  live2dEnabled: true,
  geminiGoogleSearch: false,
  autoMemory: true,
  backgroundReflect: true,
  autonomousPulse: true,
}

export function getActiveModelId(
  settings: AppSettings,
  providerId = settings.activeProvider
): string {
  const cfg = settings.providers[providerId]
  return cfg.customModel.trim() || cfg.selectedModel
}

export function getActiveModelLabel(
  settings: AppSettings,
  providerId = settings.activeProvider
): string {
  const modelId = getActiveModelId(settings, providerId)
  const preset = PROVIDERS[providerId].models.find((m) => m.id === modelId)
  return preset ? preset.label : modelId
}
