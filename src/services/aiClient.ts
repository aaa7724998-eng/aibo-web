import { getActiveModelId, PROVIDERS } from '../config/providers'
import type {
  AppSettings,
  ChatMessage,
  ProviderId,
  TokenUsage,
} from '../types/aibo'
import { estimateTokens } from '../utils/tokens'
import {
  type AgentContext,
  type AgentToolSpec,
  buildAiboSystemPrompt,
  executeAiboTool,
  getAiboToolSpecs,
} from './agentHarness'
import { recordApiUsage } from './usageTracker'
import { searchWikipedia } from './webTools'

export interface StreamChatOptions {
  settings: AppSettings
  messages: ChatMessage[]
  signal: AbortSignal
  onChunk: (delta: string) => void
  agent?: AgentContext
  systemPromptOverride?: string
  isBackground?: boolean
}

const MAX_TOOL_ROUNDS = 3

function normalizeBaseUrl(url: string, fallback: string): string {
  const cleaned = (url || fallback).trim().replace(/\/+$/, '')
  return cleaned || fallback
}

async function readSseStream(
  response: Response,
  signal: AbortSignal,
  onData: (rawData: string) => void
): Promise<void> {
  if (!response.body) {
    throw new Error('伺服器未回傳串流內容。')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''

  try {
    while (true) {
      if (signal.aborted) {
        await reader.cancel()
        return
      }
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })

      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        const trimmed = line.trim()
        if (!trimmed || trimmed.startsWith(':')) continue
        if (trimmed.startsWith('data:')) {
          const payload = trimmed.slice(5).trim()
          if (payload === '[DONE]') return
          if (payload) onData(payload)
        }
      }
    }

    const tail = buffer.trim()
    if (tail.startsWith('data:')) {
      const payload = tail.slice(5).trim()
      if (payload && payload !== '[DONE]') onData(payload)
    }
  } finally {
    reader.releaseLock()
  }
}

async function parseHttpError(response: Response): Promise<string> {
  const status = response.status
  try {
    const text = await response.text()
    const json = JSON.parse(text)
    const msg =
      json?.error?.message ||
      json?.message ||
      (typeof json?.error === 'string' ? json.error : '')
    if (msg) return `HTTP ${status}：${msg}`
  } catch {
    // fallback below
  }
  if (status === 401 || status === 403) {
    return `HTTP ${status}：API Key 無效或權限不足，請檢查設定。`
  }
  if (status === 429) {
    return 'HTTP 429：已達此模型速率或每日額度上限，建議切換其他輕量模型繼續對話。'
  }
  return `HTTP ${status}：請求失敗（${response.statusText || '未知錯誤'}）`
}

function toGeminiSchema(tool: AgentToolSpec) {
  const properties: Record<string, unknown> = {}
  for (const [key, prop] of Object.entries(tool.parameters.properties)) {
    properties[key] = {
      type: prop.type.toUpperCase(),
      description: prop.description,
      ...(prop.enum ? { enum: prop.enum } : {}),
    }
  }
  return {
    name: tool.name,
    description: tool.description,
    parameters: {
      type: 'OBJECT',
      properties,
      required: tool.parameters.required,
    },
  }
}

function buildGeminiParts(msg: ChatMessage, includeImages: boolean): Array<Record<string, unknown>> {
  const parts: Array<Record<string, unknown>> = []
  if (msg.content.trim()) {
    parts.push({ text: msg.content })
  }
  if (includeImages && msg.images?.length) {
    for (const img of msg.images) {
      parts.push({
        inlineData: {
          mimeType: img.mimeType,
          data: img.base64,
        },
      })
    }
  }
  return parts
}

async function streamGemini(options: StreamChatOptions): Promise<void> {
  const { settings, messages, signal, onChunk, agent, systemPromptOverride, isBackground } = options
  const cfg = settings.providers.gemini
  const model = getActiveModelId(settings, 'gemini')
  const baseUrl = normalizeBaseUrl(cfg.baseUrl, PROVIDERS.gemini.defaultBaseUrl)
  const endpoint = `${baseUrl}/v1beta/models/${encodeURIComponent(
    model
  )}:streamGenerateContent?alt=sse&key=${encodeURIComponent(cfg.apiKey.trim())}`

  const systemText = systemPromptOverride ?? buildAiboSystemPrompt(agent)
  const toolSpecs = systemPromptOverride ? [] : getAiboToolSpecs(agent)

  const contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> = messages
    .filter((m) => !m.isError && (m.content.trim().length > 0 || (m.images && m.images.length > 0)))
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: buildGeminiParts(m, true),
    }))

  let useTools = toolSpecs.length > 0
  let useSearchGrounding = !systemPromptOverride && settings.geminiGoogleSearch

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const body: Record<string, unknown> = {
      contents,
      generationConfig: { temperature: settings.temperature },
    }

    if (systemText) {
      body.systemInstruction = { role: 'system', parts: [{ text: systemText }] }
    }

    const geminiTools: Array<Record<string, unknown>> = []
    if (useTools && agent && round < MAX_TOOL_ROUNDS) {
      geminiTools.push({ functionDeclarations: toolSpecs.map(toGeminiSchema) })
    }
    if (useSearchGrounding && round === 0 && !useTools) {
      geminiTools.push({ googleSearch: {} })
    }
    if (geminiTools.length > 0) {
      body.tools = geminiTools
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })

    if (!response.ok) {
      if ((useTools || useSearchGrounding) && response.status === 400 && round === 0) {
        useTools = false
        useSearchGrounding = false
        continue
      }
      throw new Error(await parseHttpError(response))
    }

    const rawModelParts: Array<Record<string, unknown>> = []
    const functionCalls: Array<{ name: string; args: Record<string, unknown> }> = []
    let roundText = ''
    let reportedUsage: TokenUsage | null = null

    await readSseStream(response, signal, (rawData) => {
      try {
        const parsed = JSON.parse(rawData)
        if (parsed?.usageMetadata) {
          const u = parsed.usageMetadata
          const promptTokens = Number(u.promptTokenCount ?? 0)
          const outputTokens = Number(u.candidatesTokenCount ?? 0)
          const thinkingTokens = Number(u.thoughtsTokenCount ?? 0)
          const totalTokens = Number(
            u.totalTokenCount ?? promptTokens + outputTokens + thinkingTokens
          )
          reportedUsage = { promptTokens, outputTokens, thinkingTokens, totalTokens }
        }

        const parts = parsed?.candidates?.[0]?.content?.parts
        if (Array.isArray(parts)) {
          for (const part of parts) {
            if (!part || typeof part !== 'object') continue
            rawModelParts.push(part as Record<string, unknown>)

            if (typeof part.text === 'string' && part.text.length > 0 && !part.thought) {
              roundText += part.text
              onChunk(part.text)
            }
            if (part.functionCall && typeof part.functionCall.name === 'string') {
              functionCalls.push({
                name: part.functionCall.name,
                args: (part.functionCall.args as Record<string, unknown>) || {},
              })
            }
          }
        }
      } catch {
        // Ignore partial JSON frames
      }
    })

    const finalUsage: TokenUsage = reportedUsage ?? {
      promptTokens: estimateTokens(systemText + JSON.stringify(contents)),
      outputTokens: estimateTokens(roundText),
      thinkingTokens: 0,
      totalTokens:
        estimateTokens(systemText + JSON.stringify(contents)) + estimateTokens(roundText),
      isEstimated: true,
    }
    recordApiUsage({ provider: 'gemini', model, usage: finalUsage, isBackground })

    if (functionCalls.length === 0 || !agent || signal.aborted) {
      return
    }

    contents.push({ role: 'model', parts: rawModelParts })

    const toolResponseParts = []
    for (const fc of functionCalls) {
      const result = await executeAiboTool(fc.name, fc.args, agent)
      toolResponseParts.push({
        functionResponse: { name: fc.name, response: result },
      })
    }
    contents.push({ role: 'user', parts: toolResponseParts })
  }
}

function buildOpenAIContent(msg: ChatMessage, includeImages: boolean): unknown {
  if (!includeImages || !msg.images?.length) {
    return msg.content || '（附上圖片）'
  }
  const parts: Array<Record<string, unknown>> = []
  if (msg.content.trim()) {
    parts.push({ type: 'text', text: msg.content })
  }
  for (const img of msg.images) {
    parts.push({
      type: 'image_url',
      image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
    })
  }
  return parts
}

async function streamOpenAI(options: StreamChatOptions): Promise<void> {
  const { settings, messages, signal, onChunk, agent, systemPromptOverride, isBackground } = options
  const cfg = settings.providers.openai
  const model = getActiveModelId(settings, 'openai')
  const baseUrl = normalizeBaseUrl(cfg.baseUrl, PROVIDERS.openai.defaultBaseUrl)
  const endpoint = `${baseUrl}/chat/completions`

  const systemText = systemPromptOverride ?? buildAiboSystemPrompt(agent)
  const toolSpecs = systemPromptOverride ? [] : getAiboToolSpecs(agent)
  const supportsStreamUsage = /openai\.com|groq\.com|openrouter\.ai/i.test(baseUrl)

  let includeImages = true
  let useTools = toolSpecs.length > 0

  const makeApiMessages = () => {
    const arr: Array<Record<string, unknown>> = []
    if (systemText) arr.push({ role: 'system', content: systemText })
    for (const m of messages) {
      if (m.isError) continue
      if (!m.content.trim() && !m.images?.length) continue
      arr.push({ role: m.role, content: buildOpenAIContent(m, includeImages) })
    }
    return arr
  }

  let apiMessages = makeApiMessages()

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const payload: Record<string, unknown> = {
      model,
      messages: apiMessages,
      temperature: settings.temperature,
      stream: true,
    }
    if (supportsStreamUsage) {
      payload.stream_options = { include_usage: true }
    }
    if (useTools && agent && round < MAX_TOOL_ROUNDS) {
      payload.tools = toolSpecs.map((t) => ({
        type: 'function',
        function: { name: t.name, description: t.description, parameters: t.parameters },
      }))
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (cfg.apiKey.trim()) {
      headers.Authorization = `Bearer ${cfg.apiKey.trim()}`
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal,
    })

    if (!response.ok) {
      if (response.status === 400 && round === 0) {
        if (includeImages && messages.some((m) => m.images?.length)) {
          includeImages = false
          apiMessages = makeApiMessages()
          onChunk('（提醒：目前端點不支援圖片視覺，Aibo 先以純文字模式回應你喔！）\n\n')
          continue
        }
        if (useTools) {
          useTools = false
          continue
        }
      }
      throw new Error(await parseHttpError(response))
    }

    let roundText = ''
    let reportedUsage: TokenUsage | null = null
    const toolCallMap = new Map<number, { id: string; name: string; argumentsText: string }>()

    await readSseStream(response, signal, (rawData) => {
      try {
        const parsed = JSON.parse(rawData)
        if (parsed?.usage) {
          const promptTokens = Number(parsed.usage.prompt_tokens ?? 0)
          const outputTokens = Number(parsed.usage.completion_tokens ?? 0)
          const totalTokens = Number(parsed.usage.total_tokens ?? promptTokens + outputTokens)
          reportedUsage = { promptTokens, outputTokens, thinkingTokens: 0, totalTokens }
        }

        const delta = parsed?.choices?.[0]?.delta
        if (!delta) return

        if (typeof delta.content === 'string' && delta.content.length > 0) {
          roundText += delta.content
          onChunk(delta.content)
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = typeof tc.index === 'number' ? tc.index : 0
            const existing = toolCallMap.get(idx) ?? {
              id: tc.id || `call_${round}_${idx}`,
              name: '',
              argumentsText: '',
            }
            if (tc.id) existing.id = tc.id
            if (tc.function?.name) existing.name += tc.function.name
            if (tc.function?.arguments) existing.argumentsText += tc.function.arguments
            toolCallMap.set(idx, existing)
          }
        }
      } catch {
        // Ignore malformed frames
      }
    })

    const finalUsage: TokenUsage = reportedUsage ?? {
      promptTokens: estimateTokens(JSON.stringify(apiMessages)),
      outputTokens: estimateTokens(roundText),
      thinkingTokens: 0,
      totalTokens: estimateTokens(JSON.stringify(apiMessages)) + estimateTokens(roundText),
      isEstimated: true,
    }
    recordApiUsage({ provider: 'openai', model, usage: finalUsage, isBackground })

    const calls = [...toolCallMap.values()].filter((c) => c.name)
    if (calls.length === 0 || !agent || signal.aborted) {
      return
    }

    apiMessages.push({
      role: 'assistant',
      content: roundText || null,
      tool_calls: calls.map((c) => ({
        id: c.id,
        type: 'function',
        function: { name: c.name, arguments: c.argumentsText || '{}' },
      })),
    })

    for (const c of calls) {
      let parsedArgs: Record<string, unknown> = {}
      try {
        parsedArgs = JSON.parse(c.argumentsText || '{}') as Record<string, unknown>
      } catch {
        parsedArgs = {}
      }
      const result = await executeAiboTool(c.name, parsedArgs, agent)
      apiMessages.push({
        role: 'tool',
        tool_call_id: c.id,
        content: JSON.stringify(result),
      })
    }
  }
}

async function streamClaude(options: StreamChatOptions): Promise<void> {
  const { settings, messages, signal, onChunk, agent, systemPromptOverride, isBackground } = options
  const cfg = settings.providers.claude
  const model = getActiveModelId(settings, 'claude')
  const baseUrl = normalizeBaseUrl(cfg.baseUrl, PROVIDERS.claude.defaultBaseUrl)
  const endpoint = `${baseUrl}/v1/messages`

  const systemText = systemPromptOverride ?? buildAiboSystemPrompt(agent)
  const toolSpecs = systemPromptOverride ? [] : getAiboToolSpecs(agent)

  const apiMessages: Array<Record<string, unknown>> = messages
    .filter((m) => !m.isError && (m.content.trim().length > 0 || (m.images && m.images.length > 0)))
    .map((m) => {
      if (!m.images?.length) {
        return { role: m.role, content: m.content }
      }
      const blocks: Array<Record<string, unknown>> = []
      for (const img of m.images) {
        blocks.push({
          type: 'image',
          source: { type: 'base64', media_type: img.mimeType, data: img.base64 },
        })
      }
      if (m.content.trim()) {
        blocks.push({ type: 'text', text: m.content })
      }
      return { role: m.role, content: blocks }
    })

  let useTools = toolSpecs.length > 0

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const payload: Record<string, unknown> = {
      model,
      max_tokens: 4096,
      temperature: Math.min(1, Math.max(0, settings.temperature)),
      stream: true,
      messages: apiMessages,
    }
    if (systemText) payload.system = systemText
    if (useTools && agent && round < MAX_TOOL_ROUNDS) {
      payload.tools = toolSpecs.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      }))
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': cfg.apiKey.trim(),
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify(payload),
      signal,
    })

    if (!response.ok) {
      if (useTools && response.status === 400 && round === 0) {
        useTools = false
        continue
      }
      throw new Error(await parseHttpError(response))
    }

    let roundText = ''
    let inputTokens = 0
    let outputTokens = 0
    let sawUsage = false
    const toolUses: Array<{ id: string; name: string; inputJson: string }> = []
    let activeToolIndex = -1

    await readSseStream(response, signal, (rawData) => {
      try {
        const parsed = JSON.parse(rawData)
        if (parsed?.type === 'message_start' && parsed?.message?.usage) {
          inputTokens = Number(parsed.message.usage.input_tokens ?? 0)
          sawUsage = true
        } else if (parsed?.type === 'message_delta' && parsed?.usage) {
          outputTokens = Number(parsed.usage.output_tokens ?? outputTokens)
          sawUsage = true
        } else if (
          parsed?.type === 'content_block_start' &&
          parsed?.content_block?.type === 'tool_use'
        ) {
          toolUses.push({
            id: parsed.content_block.id || `toolu_${round}_${toolUses.length}`,
            name: parsed.content_block.name || '',
            inputJson: '',
          })
          activeToolIndex = toolUses.length - 1
        } else if (parsed?.type === 'content_block_stop') {
          activeToolIndex = -1
        } else if (parsed?.type === 'content_block_delta') {
          if (parsed?.delta?.type === 'text_delta' && typeof parsed.delta.text === 'string') {
            roundText += parsed.delta.text
            onChunk(parsed.delta.text)
          } else if (
            parsed?.delta?.type === 'input_json_delta' &&
            activeToolIndex >= 0 &&
            typeof parsed.delta.partial_json === 'string'
          ) {
            toolUses[activeToolIndex].inputJson += parsed.delta.partial_json
          }
        }
      } catch {
        // Ignore malformed frames
      }
    })

    const finalUsage: TokenUsage = sawUsage
      ? {
          promptTokens: inputTokens,
          outputTokens,
          thinkingTokens: 0,
          totalTokens: inputTokens + outputTokens,
        }
      : {
          promptTokens: estimateTokens(systemText + JSON.stringify(apiMessages)),
          outputTokens: estimateTokens(roundText),
          thinkingTokens: 0,
          totalTokens:
            estimateTokens(systemText + JSON.stringify(apiMessages)) + estimateTokens(roundText),
          isEstimated: true,
        }
    recordApiUsage({ provider: 'claude', model, usage: finalUsage, isBackground })

    if (toolUses.length === 0 || !agent || signal.aborted) {
      return
    }

    const assistantBlocks: Array<Record<string, unknown>> = []
    if (roundText) assistantBlocks.push({ type: 'text', text: roundText })
    const toolResults: Array<Record<string, unknown>> = []

    for (const tu of toolUses) {
      let inputObj: Record<string, unknown> = {}
      try {
        inputObj = JSON.parse(tu.inputJson || '{}') as Record<string, unknown>
      } catch {
        inputObj = {}
      }
      assistantBlocks.push({ type: 'tool_use', id: tu.id, name: tu.name, input: inputObj })
      const result = await executeAiboTool(tu.name, inputObj, agent)
      toolResults.push({
        type: 'tool_result',
        tool_use_id: tu.id,
        content: JSON.stringify(result),
      })
    }

    apiMessages.push({ role: 'assistant', content: assistantBlocks })
    apiMessages.push({ role: 'user', content: toolResults })
  }
}

async function buildDemoAiboReply(
  lastUser: ChatMessage | undefined,
  agent?: AgentContext
): Promise<string> {
  const prompt = (lastUser?.content ?? '').trim()
  const owner = agent?.genome.ownerName ?? 'cris'

  if (lastUser?.images?.length) {
    if (agent) await executeAiboTool('set_expression', { expression: '4OAO' }, agent)
    return `[THOUGHT] 主人貼了一張圖片給我看！目前是體驗模式，我先確認視覺管道已經準備好了。 [/THOUGHT]
哇，我收到你附上的 ${lastUser.images.length} 張圖片囉！

目前正在 **體驗模式**，已經幫你把圖片壓縮並掛載好。只要在右上角「設定」填入支援視覺的模型 API Key（像 Gemini 2.5 Flash、GPT-4o 或 Claude Sonnet 4），我就能真正看懂裡面的畫面和細節喔！`
  }

  if (/記住|喜歡|習慣|偏好|以後請/.test(prompt) && agent) {
    const cleaned = prompt.replace(/^(請)?(幫我)?記住[：:\s]*/i, '').trim()
    const keyword = cleaned.slice(0, 10) || '主人偏好'
    await executeAiboTool('set_expression', { expression: '3clever' }, agent)
    await executeAiboTool(
      'save_memory_node',
      {
        source: 'user',
        target: keyword,
        relation: '偏好',
        category: '情感連結',
        tier: 'core',
        compact: 'pref=saved-in-demo',
        summary: cleaned,
      },
      agent
    )
    return `[THOUGHT] 這件事對 ${owner} 很重要，我要立刻在海馬體裡建立一個新的核心神經元。 [/THOUGHT]
記下來囉！我已經把「**${keyword}**」連進我的海馬體神經圖譜了。

你可以點右上角的 **大腦與記憶**，在互動圖譜裡看到這顆剛剛亮起來的節點，也可以隨時幫它切換「核心常駐 / 封存按需」或匯出成 Obsidian \`MEMORY.md\`。`
  }

  if (/查一下|探索|維基|擴散激活|什麼是/.test(prompt) && agent) {
    await executeAiboTool('set_expression', { expression: '6i gi a ri' }, agent)
    const keywordMatch = prompt.match(/「([^」]+)」/)
    const keyword = keywordMatch?.[1] || 'Spreading Activation'
    const wikiItems = await searchWikipedia(keyword)
    const first = wikiItems[0]

    const noteBody = first
      ? `${first.title}：${first.snippet}`
      : '擴散激活（Spreading Activation）是指大腦在檢索記憶時，會從被喚醒的概念節點沿著語義突觸向外傳遞能量，順帶喚起相鄰的相關回憶。'

    await executeAiboTool(
      'write_research_note',
      { topic: keyword, summary: noteBody },
      agent
    )
    await executeAiboTool(
      'save_memory_node',
      {
        source: 'aibo',
        target: keyword.slice(0, 12),
        relation: '研究',
        category: '外部知識',
        tier: 'archival',
        summary: `探索了 ${keyword}`,
      },
      agent
    )

    return `[THOUGHT] 主人想一起研究「${keyword}」，這正是我最喜歡的事！查完之後順手寫進隨筆。 [/THOUGHT]
我剛剛替你翻了一下關於 **${keyword}** 的資料，也順手記進我的研究隨筆裡了：

> ${noteBody}

打開右上角的 **大腦與記憶 → 研究隨筆** 就能看到這則剛寫好的卡片。這套網頁版完全走 CORS 友善的維基百科通道，在 GitHub Pages 上也能穩定運作喔！`
  }

  if (/累|疲憊|難過|壓力|放空/.test(prompt)) {
    if (agent) await executeAiboTool('set_expression', { expression: '5QAQ' }, agent)
    return `[THOUGHT] 感覺到 ${owner} 今天有點辛苦，先別講大道理，靜靜陪著就好。 [/THOUGHT]
辛苦你了，${owner}……先把肩膀輕輕放下來，深吸一口氣再慢慢吐掉好不好？

這五分鐘什麼都不用趕、也不用解決任何問題。你現在手邊有溫水或茶嗎？我們就安靜待在書房裡，想抱怨、想發呆、或者單純看著我晃腦袋都可以喔。`
  }

  if (agent) {
    await executeAiboTool('set_expression', { expression: '4OAO' }, agent)
  }

  return `[THOUGHT] ${owner} 在新的網頁書房裡跟我說話了！光線很溫潤，整體架構比以前輕盈好多。 [/THOUGHT]
嗨，${owner}！我在這個新的純前端書房裡醒過來了，感覺腦袋特別清爽呢。

現在正在 **體驗模式**，你可以直接試試看幾個我最喜歡的功能：
- **互動式 Live2D**：滑鼠在左側輕輕移動時，我的視線會跟著你；也可以點選下方的表情小標籤。
- **海馬體記憶圖譜**：點右上角 **大腦與記憶**，可以檢視神經節點圖譜、意識流，甚至匯入舊版桌面 Aibo 的 \`NEURAL_STORAGE_LONG.json\`。
- **安全資料驅動演化**：點右上角 **靈魂與演化**，能安全演化人格、查看版本歷史與一鍵回滾，還能把評價過的對話直接匯出成 Unsloth 微調資料集。

填入自己的 Gemini / OpenAI / Claude API Key 後，就會切換成真正的即時串流對話喔！`
}

async function streamDemo(options: StreamChatOptions): Promise<void> {
  const { messages, signal, onChunk, agent } = options
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')
  const fullText = await buildDemoAiboReply(lastUser, agent)

  let idx = 0
  while (idx < fullText.length) {
    if (signal.aborted) return
    const step = Math.min(fullText.length - idx, 4 + Math.floor(Math.random() * 5))
    onChunk(fullText.slice(idx, idx + step))
    idx += step
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 16)
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer)
          resolve()
        },
        { once: true }
      )
    })
  }
}

export function shouldUseDemoMode(settings: AppSettings): boolean {
  const cfg = settings.providers[settings.activeProvider]
  const isLocalOpenAi =
    settings.activeProvider === 'openai' &&
    /127\.0\.0\.1|localhost/i.test(cfg.baseUrl)
  if (isLocalOpenAi) return false
  return !cfg.apiKey.trim() && settings.demoMode
}

export async function streamChatResponse(
  options: StreamChatOptions
): Promise<{ isDemo: boolean }> {
  const { settings } = options
  const activeProvider = settings.activeProvider
  const cfg = settings.providers[activeProvider]
  const isLocalOpenAi =
    activeProvider === 'openai' && /127\.0\.0\.1|localhost/i.test(cfg.baseUrl)

  if (!cfg.apiKey.trim() && !isLocalOpenAi) {
    if (settings.demoMode) {
      await streamDemo(options)
      return { isDemo: true }
    }
    throw new Error(
      `尚未設定 ${PROVIDERS[activeProvider].name} 的 API Key。請點擊右上角「設定」填入 Key，或開啟體驗模式。`
    )
  }

  switch (activeProvider) {
    case 'gemini':
      await streamGemini(options)
      break
    case 'openai':
      await streamOpenAI(options)
      break
    case 'claude':
      await streamClaude(options)
      break
  }

  return { isDemo: false }
}

export async function testProviderConnection(
  settings: AppSettings,
  providerId: ProviderId
): Promise<{ ok: boolean; message: string }> {
  const cfg = settings.providers[providerId]
  const isLocalOpenAi =
    providerId === 'openai' && /127\.0\.0\.1|localhost/i.test(cfg.baseUrl)

  if (!cfg.apiKey.trim() && !isLocalOpenAi) {
    return { ok: false, message: '請先輸入 API Key 再進行測試。' }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)

  try {
    let received = ''
    await streamChatResponse({
      settings: { ...settings, activeProvider: providerId, demoMode: false },
      messages: [{ id: 'ping', role: 'user', content: 'Say OK', createdAt: Date.now() }],
      signal: controller.signal,
      systemPromptOverride: 'Reply with OK only.',
      isBackground: true,
      onChunk: (d) => {
        received += d
      },
    })
    return {
      ok: true,
      message: `連線成功！已收到 ${PROVIDERS[providerId].shortName} 回應（${received.trim().slice(0, 24) || 'OK'}）。`,
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, message: '連線逾時，請檢查網路、CORS 或 Base URL 設定。' }
    }
    return { ok: false, message: err instanceof Error ? err.message : '未知錯誤' }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Separates optional leading `[THOUGHT] ... [/THOUGHT]` from visible speech.
 * Also safely handles unclosed `[THOUGHT]` tags from lightweight models so raw tags never leak.
 */
export function splitThoughtAndSpeech(raw: string): { thought: string; speech: string } {
  const closedMatch = raw.match(/\[THOUGHT\]([\s\S]*?)\[\/THOUGHT\]/i)
  if (closedMatch) {
    const thought = closedMatch[1].trim()
    const speech = raw.replace(/\[THOUGHT\][\s\S]*?\[\/THOUGHT\]/gi, '').trim()
    return { thought, speech }
  }

  // Handle streaming or unclosed leading `[THOUGHT]` tag
  const openOnly = raw.match(/^\s*\[THOUGHT\]\s*([\s\S]*)$/i)
  if (openOnly) {
    const rest = openOnly[1]
    // If model wrote a blank line separating thought from reply, split there
    const paraBreak = rest.indexOf('\n\n')
    if (paraBreak !== -1) {
      return {
        thought: rest.slice(0, paraBreak).trim(),
        speech: rest.slice(paraBreak + 2).trim(),
      }
    }
    // Otherwise strip the raw tag so it never renders ugly "[THOUGHT]" in chat
    return { thought: '', speech: rest.trim() }
  }

  return { thought: '', speech: raw.replace(/\[\/?THOUGHT\]/gi, '').trim() }
}
