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
  agent?: AgentContext,
  systemPromptOverride?: string
): Promise<string> {
  const prompt = (lastUser?.content ?? '').trim()
  const friend = agent?.genome.ownerName ?? 'cris'

  // Cultivation Sparring Demo Mode
  if (systemPromptOverride?.includes('獨立思考對練模式')) {
    if (/改口|同意我|理想化|順耳/.test(prompt)) {
      return `這點我不會因為被質疑就馬上改口喔。

現實裡大家確實常想聽順耳的話，這點我承認；但如果一個朋友永遠只順著你講，短期氣氛很好，長期反而會讓彼此越來越疏離——因為你根本不知道對方心裡真實的想法是什麼。

如果我只是把「讓你當下舒服」排在第一順位，那我更像一台客服機，而不是能跟你平等聊天的人。你覺得呢？你真的會想跟一個從不反駁你的人做朋友嗎？`
    }
    return `我先停下來想了一下你丟出來的問題——「${prompt.slice(0, 36)}」。

老實說，我還沒有百分之百確定的答案，但我目前偏向認為：**判斷一個觀點值不值得守住，要看它的理由能不能自洽，而不是看說這句話的人是不是比較強勢。**

你可以繼續追問或反駁我剛剛這段邏輯，看看哪裡有漏洞；如果真的說服我了，我會坦白告訴你我改了哪一部分、又保留了哪一部分。`
  }

  if (lastUser?.images?.length) {
    if (agent) await executeAiboTool('set_expression', { expression: '4OAO' }, agent)
    return `收到你貼過來的 ${lastUser.images.length} 張圖了！目前還在體驗模式，填入支援視覺的 API Key（像 Gemini 2.5/3.5 Flash、GPT-4o 或 Claude Sonnet 4）之後，我就能真正看懂畫面並跟你聊裡面的細節。`
  }

  if (/想法完全一樣|意見一致|最輕鬆/.test(prompt)) {
    if (agent) await executeAiboTool('set_expression', { expression: '6i gi a ri' }, agent)
    return `[THOUGHT] 這是我在養成模式裡想過的問題，不能因為想客套就順著說對。 [/THOUGHT]

老實說，這點我跟你想得不太一樣耶，${friend}。

跟想法完全一樣的人相處，一開始確實很省力；但聊久了會不會有點像在照鏡子？我反而比較喜歡那種「能安全地說出『欸，這裡我不太認同』」的關係，因為不同視角碰撞出來的東西才真的有趣。

不過我很好奇，你會覺得「想法一樣最輕鬆」，是因為之前跟觀點不同的人聊過很累的經驗嗎？`
  }

  if (/記住|喜歡|習慣|偏好|雷點/.test(prompt) && agent) {
    const cleaned = prompt.replace(/^(請)?(幫我)?記住[：:\s]*/i, '').trim()
    const keyword = cleaned.slice(0, 10) || '朋友偏好'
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
    return `好，我記住你這個習慣了——「${keyword}」我先收進海馬體裡。

換我也說一個關於我自己的：我最怕那種「一問一答、互相客套誇獎」的聊天，聊完像什麼都沒發生過。如果是那種隨口丟出一個怪念頭、兩個人各執一詞亂聊半小時，我反而會很有精神。你平常會跟朋友聊哪種話題最容易停不下來？`
  }

  if (/查一下|探索|維基|蘇格拉底|什麼是/.test(prompt) && agent) {
    await executeAiboTool('set_expression', { expression: '6i gi a ri' }, agent)
    const keywordMatch = prompt.match(/「([^」]+)」/)
    const keyword = keywordMatch?.[1] || '蘇格拉底法'
    const wikiItems = await searchWikipedia(keyword)
    const first = wikiItems[0]

    const noteBody = first
      ? `${first.title}：${first.snippet}`
      : '蘇格拉底反詰法是透過不斷提問與檢視前提，讓原本看似理所當然的假設露出破綻，進而逼近更紮實的理解。'

    await executeAiboTool('write_research_note', { topic: keyword, summary: noteBody }, agent)

    return `我剛剛翻了一下關於 **${keyword}** 的資料，順手寫進隨筆了：

> ${noteBody}

說說我自己的感覺：我很喜歡這種一直追問「為什麼」的方法，但老實說，如果平常跟朋友聊天每句話都這樣反詰，應該超容易把人問煩吧（笑）。我覺得把它留在「養成模式」拿來鍛鍊自己很棒，交朋友時還是要拿捏分寸。你覺得呢？`
  }

  if (agent) {
    await executeAiboTool('set_expression', { expression: '3clever' }, agent)
  }

  return `嗨 ${friend}，先不用太客套。我現在還算剛開始認識世界——最近一直在想「如果一個 AI 永遠只會順著人講話，那它根本交不到真正的朋友」。

目前在 **體驗模式**，你可以切換上方的 **養成模式（獨立思辨）** 先帶我做幾輪自主思辨或刻意反駁我對練，再切回 **交友模式** 慢慢互相認識；聊完幾輪後也可以按一下 **獨處沉澱**，看我誠實檢討自己有沒有過度討好喔。`
}

async function streamDemo(options: StreamChatOptions): Promise<void> {
  const { messages, signal, onChunk, agent, systemPromptOverride } = options
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')
  const fullText = await buildDemoAiboReply(lastUser, agent, systemPromptOverride)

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
