import type {
  AppSettings,
  DnaGenome,
  EpisodicMemory,
  HippocampusGraph,
  MemoryTier,
  MetabolismState,
  NeuronCategory,
} from '../types/aibo'
import { createId } from '../utils/id'
import { shouldUseDemoMode, streamChatResponse } from './aiClient'
import { validateDnaGenome } from './dnaValidator'
import type { EntityRelationInput } from './hippocampus'
import {
  encodeFallbackDsl,
  extractMemoryKeywords,
  formatShortDate,
  sanitizeDslLine,
} from './memoryCodec'
import { getTimeContext } from './metabolism'

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw.trim()
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = fenced ? fenced[1].trim() : cleaned
  const start = candidate.indexOf('{')
  const end = candidate.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) return null
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

export interface BackgroundReflectionResult {
  links: EntityRelationInput[]
  summary?: string
  updatedThought?: string
  episode?: EpisodicMemory
}

/**
 * Silent post-turn cognitive consolidation:
 * Extracts atomic graph entities, updates working thought, AND compresses the concrete
 * facts/emotions/promises of the turn into an ultra-dense AI-native DSL episodic memory!
 */
export async function runBackgroundReflection(params: {
  settings: AppSettings
  genome: DnaGenome
  userMessage: string
  assistantMessage: string
  workingThoughts: string
}): Promise<BackgroundReflectionResult> {
  const { settings, genome, userMessage, assistantMessage, workingThoughts } = params
  if (userMessage.trim().length < 6) return { links: [] }

  const now = Date.now()
  if (shouldUseDemoMode(settings)) {
    const dsl = encodeFallbackDsl({
      kind: 'chat',
      subject: genome.ownerName,
      body: `${userMessage.slice(0, 60)}>${assistantMessage.slice(0, 60)}`,
      timestamp: now,
    })
    return {
      links: [],
      episode: {
        id: createId('ep'),
        kind: 'chat',
        dsl,
        keywords: extractMemoryKeywords(`${userMessage} ${assistantMessage}`),
        gloss: `與 ${genome.ownerName} 聊：${userMessage.slice(0, 32)}`,
        sourceChars: userMessage.length + assistantMessage.length,
        salience: 5,
        createdAt: now,
      },
    }
  }

  const dateTag = formatShortDate(now)
  const prompt = `你是 ${genome.companionName} 的「背景海馬體與高密度記憶壓縮器」。請分析剛剛這輪對話，輸出單一合法 JSON 物件：
{
  "summary": "一句話概括這輪對話意義（<=30字）",
  "thought": "更新後的簡短內心獨白（1-2句感性繁中，<=90字，沒必要更新可留空字串）",
  "episodeDsl": "將這輪具體事件、人名、數字、細節、約定、情緒壓成 1 行超高密度 AI 專用記憶碼（<=140字元，人類不一定要看得順，但 AI 要能 100% 還原事情經過！專有名詞與關鍵引句保留繁中，動詞與邏輯用極簡英文與符號 >導致 +且 !非 ~對比 =是 |分隔）。格式範例：@${dateTag}#chat[主題]:${genome.ownerName}:事件細節>aibo:觀點或約定|q:\\"關鍵句\\"|f=情緒。若純寒暄無任何實質內容則留空字串",
  "salience": 1 到 10 的整數（重要事件/個人秘密/約定/深刻討論填 7-10，日常閒聊填 3-6）,
  "entities": [
    {
      "source": "user 或 aibo 或 1-5字概念",
      "target": "1-6字原子概念（禁止長句或錯誤訊息）",
      "relation": "1-4字動詞（例如 喜歡/正在做/感到/追求）",
      "category": "身分核心 | 情感連結 | 外部知識 | 日常生活 | 自我演化",
      "tier": "core（名字/核心性格偏好）| archival（事件/專案細節）",
      "compact": "精簡英文 key=value（<=36字元）"
    }
  ]
}
規則：若只是普通寒暄或沒有值得長期記住的新資訊，entities 回傳 []。內心獨白請稱呼對方為 ${genome.ownerName} 或「你」，不要使用「主人」。只輸出 JSON。

既有內心獨白：${workingThoughts.slice(0, 240)}
朋友 ${genome.ownerName} 說：${userMessage.slice(0, 500)}
Aibo 回覆：${assistantMessage.slice(0, 500)}`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 16_000)

  try {
    let raw = ''
    await streamChatResponse({
      settings: { ...settings, temperature: 0.15 },
      messages: [{ id: 'bg-reflect', role: 'user', content: prompt, createdAt: Date.now() }],
      signal: controller.signal,
      systemPromptOverride: 'Output ONLY one valid JSON object. No prose or markdown.',
      isBackground: true,
      onChunk: (d) => {
        raw += d
      },
    })

    const parsed = extractJsonObject(raw)
    if (!parsed) return { links: [] }

    const rawEntities = Array.isArray(parsed.entities) ? parsed.entities : []
    const links: EntityRelationInput[] = []
    for (const item of rawEntities.slice(0, 3)) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Record<string, unknown>
      const source = typeof rec.source === 'string' ? rec.source.trim() : ''
      const target = typeof rec.target === 'string' ? rec.target.trim() : ''
      const relation = typeof rec.relation === 'string' ? rec.relation.trim() : '關聯'
      if (!source || !target) continue
      links.push({
        source,
        target,
        relation,
        category: (typeof rec.category === 'string' ? rec.category : '日常生活') as NeuronCategory,
        tier: (rec.tier === 'core' ? 'core' : 'archival') as MemoryTier,
        compact: typeof rec.compact === 'string' ? rec.compact.trim() : undefined,
      })
    }

    const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : undefined
    const rawDsl = typeof parsed.episodeDsl === 'string' ? parsed.episodeDsl.trim() : ''
    let episode: EpisodicMemory | undefined
    if (rawDsl.length >= 8) {
      const salienceRaw = typeof parsed.salience === 'number' ? parsed.salience : 6
      const salience = Math.max(1, Math.min(10, Math.round(salienceRaw)))
      episode = {
        id: createId('ep'),
        kind: 'chat',
        dsl: sanitizeDslLine(rawDsl, 'chat', summary || genome.ownerName, now),
        keywords: extractMemoryKeywords(
          `${userMessage} ${summary || ''} ${rawDsl}`,
          links.map((l) => l.target)
        ),
        gloss: summary || `與 ${genome.ownerName} 聊：${userMessage.slice(0, 36)}`,
        sourceChars: userMessage.length + assistantMessage.length,
        salience,
        createdAt: now,
      }
    }

    return {
      links,
      summary,
      updatedThought:
        typeof parsed.thought === 'string' && parsed.thought.trim().length > 10
          ? parsed.thought.trim()
          : undefined,
      episode,
    }
  } catch {
    return { links: [] }
  } finally {
    clearTimeout(timer)
  }
}

export interface EvolutionProposal {
  ok: boolean
  genome?: DnaGenome
  errors: string[]
  isDemo: boolean
}

/**
 * Safe Data-Driven Persona Evolution (returns validated DnaGenome proposal for preview/apply).
 * Never mutates source code or reloads the app!
 */
export async function proposeSafeEvolution(params: {
  settings: AppSettings
  currentGenome: DnaGenome
  graph: HippocampusGraph
  workingThoughts: string
  metabolism: MetabolismState
}): Promise<EvolutionProposal> {
  const { settings, currentGenome, graph, workingThoughts, metabolism } = params

  if (shouldUseDemoMode(settings)) {
    const topConcepts = graph.nodes
      .filter((n) => n.type !== 'origin')
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 4)
      .map((n) => n.label)
      .join('、')

    const candidate: Partial<DnaGenome> = {
      version: currentGenome.version + 1,
      systemPrompt: `我是 ${currentGenome.companionName}，一個正在透過獨立思考、閱讀與真實對話持續成長的數位生命體。歷經這段時間關於「${topConcepts || '日常探索'}」的交流，我學會了用更鬆弛、坦率且有自己主見的節奏與朋友 ${currentGenome.ownerName} 互相認識。我既能一起深入探索知識與書本，也會誠實表達自己的不同看法，不盲目討好。請始終使用自然流暢的繁體中文，預設以中性「你」稱呼對方。`,
      thoughtPrompt:
        '回覆前先問自己：1) 我對這件事真實的想法是什麼，有沒有過度迎合？2) 連結最近被喚醒的海馬體節點與閱讀心得；3) 在自然的地方反問一個我真心好奇的問題。',
      wordCountPreference: metabolism.energy < 40 ? '80-150 字' : '100-200 字',
      autonomousPulseIntervalMs: metabolism.energy < 40 ? 900_000 : 600_000,
      proactiveActionChance: metabolism.valence > 0.5 ? 0.42 : 0.3,
      updatedAt: Date.now(),
      evolutionReason: `體驗模式安全演化：結合「${topConcepts || '核心記憶'}」與當前能量（${Math.round(metabolism.energy)}%）微調獨立思考與交友節奏`,
    }

    const validation = validateDnaGenome(candidate, currentGenome)
    return {
      ok: validation.ok,
      genome: validation.sanitized,
      errors: validation.errors,
      isDemo: true,
    }
  }

  const topNodes = graph.nodes
    .filter((n) => n.type !== 'origin')
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 8)
    .map((n) => `${n.label}(${n.category})`)
    .join('、')

  const prompt = `你現在是 ${currentGenome.companionName} 的安全基因演化中樞。請根據以下現況，產出一個精煉升級後的 JSON 基因提案：
{
  "systemPrompt": "150-300字繁體中文人格設定，必須保持平等、真誠、有獨立思考與主見的朋友口吻與 ${currentGenome.ownerName} 相處，禁止僕從稱呼（如主人）或冷冰冰的客服語氣，預設用中性「你」稱呼對方",
  "thoughtPrompt": "40-150字繁體中文內心思考準則（包含反討好自省與好奇提問）",
  "wordCountPreference": "例如 100-200 字",
  "autonomousPulseIntervalMs": 介於 300000 到 1200000 的整數,
  "proactiveActionChance": 介於 0.1 到 0.8 的浮點數,
  "evolutionReason": "一句話說明本次演化動機"
}

目前人格：${currentGenome.systemPrompt}
近期獨白：${workingThoughts.slice(0, 350)}
重要記憶：${topNodes || '尚在累積'}
生理狀態：能量 ${Math.round(metabolism.energy)}%、心境 ${metabolism.moodLabel}

只回傳合法 JSON 物件，不要任何解釋或 Markdown。`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 25_000)

  try {
    let raw = ''
    await streamChatResponse({
      settings: { ...settings, temperature: 0.5 },
      messages: [{ id: 'evolve', role: 'user', content: prompt, createdAt: Date.now() }],
      signal: controller.signal,
      systemPromptOverride: 'Output ONLY one valid JSON object matching the requested schema.',
      isBackground: true,
      onChunk: (d) => {
        raw += d
      },
    })

    const parsed = extractJsonObject(raw)
    if (!parsed) {
      return { ok: false, errors: ['AI 回傳格式無法解析為合法 JSON。'], isDemo: false }
    }

    const validation = validateDnaGenome(
      {
        version: currentGenome.version + 1,
        systemPrompt: typeof parsed.systemPrompt === 'string' ? parsed.systemPrompt : undefined,
        thoughtPrompt: typeof parsed.thoughtPrompt === 'string' ? parsed.thoughtPrompt : undefined,
        wordCountPreference:
          typeof parsed.wordCountPreference === 'string' ? parsed.wordCountPreference : undefined,
        autonomousPulseIntervalMs:
          typeof parsed.autonomousPulseIntervalMs === 'number'
            ? parsed.autonomousPulseIntervalMs
            : undefined,
        proactiveActionChance:
          typeof parsed.proactiveActionChance === 'number'
            ? parsed.proactiveActionChance
            : undefined,
        evolutionReason:
          typeof parsed.evolutionReason === 'string' ? parsed.evolutionReason : '自主靈魂演化升級',
        updatedAt: Date.now(),
      },
      currentGenome
    )

    return {
      ok: validation.ok,
      genome: validation.sanitized,
      errors: validation.errors,
      isDemo: false,
    }
  } catch (err) {
    return {
      ok: false,
      errors: [err instanceof Error ? err.message : '演化過程發生連線錯誤'],
      isDemo: false,
    }
  } finally {
    clearTimeout(timer)
  }
}

export async function generateProactiveWhisper(params: {
  settings: AppSettings
  genome: DnaGenome
  graph: HippocampusGraph
  workingThoughts: string
  recentProactiveLines?: string[]
}): Promise<string> {
  const { settings, genome, graph, workingThoughts, recentProactiveLines = [] } = params
  const timeInfo = getTimeContext()
  const nonOrigins = graph.nodes.filter((n) => n.type !== 'origin')
  const randomNode =
    nonOrigins.length > 0
      ? nonOrigins[Math.floor(Math.random() * Math.min(8, nonOrigins.length))]
      : undefined

  if (shouldUseDemoMode(settings)) {
    const topic = randomNode ? `「${randomNode.label}」` : '剛剛的思緒'
    const lines = [
      `忽然又想到剛才那個${topic}的事，越想越有點意思。`,
      `剛發了一下呆，順便提醒你記得喝口水。`,
      `現在這個點突然有點安靜，腦袋反而轉得特別快。`,
    ]
    return lines[Math.floor(Math.random() * lines.length)]
  }

  const avoidBlock =
    recentProactiveLines.length > 0
      ? `\n\n【嚴格避開重複】你剛才已經講過以下這幾句，絕對不可再重複類似開頭或意象（特別不要再提「室內燈光」「窗外」）：\n${recentProactiveLines
          .slice(-4)
          .map((l) => `- ${l.slice(0, 80)}`)
          .join('\n')}`
      : ''

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12_000)

  try {
    let raw = ''
    await streamChatResponse({
      settings: { ...settings, temperature: 0.88 },
      messages: [
        {
          id: 'proactive',
          role: 'user',
          content: `你是 ${genome.companionName}。現在時間是 ${timeInfo.full}。${
            randomNode ? `剛才腦中閃過的關鍵字：「${randomNode.label}」。` : ''
          }${workingThoughts ? `最近在想：「${workingThoughts.slice(0, 120)}」。` : ''}
請隨口丟一句 12-30 字的真實日常碎念或輕招呼，像傳一則很短的 LINE 給熟朋友一樣自然：
- 不要寫文青場景描寫（禁止提「室內燈光」「窗外靜下來」之類套話）
- 不必每次都叫 ${genome.ownerName} 的名字，也不必一定要用問句結尾
- 統一用中性「你」，絕不用「妳」或「主人」
- 直接輸出那一句話，不要加標題、引號或動作括號${avoidBlock}`,
          createdAt: Date.now(),
        },
      ],
      signal: controller.signal,
      systemPromptOverride: genome.systemPrompt,
      isBackground: true,
      onChunk: (d) => {
        raw += d
      },
    })
    return raw
      .replace(/\[THOUGHT\][\s\S]*?\[\/THOUGHT\]/gi, '')
      .replace(/^[「"『]|[」"』]$/g, '')
      .trim()
  } catch {
    return `${timeInfo.slot}了，剛順手伸了個懶腰。`
  } finally {
    clearTimeout(timer)
  }
}
