import type {
  AppSettings,
  DnaGenome,
  HippocampusGraph,
  MemoryTier,
  MetabolismState,
  NeuronCategory,
} from '../types/aibo'
import { shouldUseDemoMode, streamChatResponse } from './aiClient'
import { validateDnaGenome } from './dnaValidator'
import type { EntityRelationInput } from './hippocampus'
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
}

/**
 * Silent post-turn cognitive consolidation: extracts atomic graph entities & updates working thought.
 * Zero added latency to chat responses.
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

  if (shouldUseDemoMode(settings)) {
    return { links: [] }
  }

  const prompt = `你是 ${genome.companionName} 的「背景海馬體整理器」。請分析剛剛這輪對話，輸出單一合法 JSON 物件：
{
  "summary": "一句話概括這輪對話意義（<=30字）",
  "thought": "更新後的簡短內心獨白（1-2句感性繁中，<=90字，沒必要更新可留空字串）",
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
規則：若只是普通寒暄或沒有值得長期記住的新資訊，entities 回傳 []。只輸出 JSON。

既有內心獨白：${workingThoughts.slice(0, 240)}
主人說：${userMessage.slice(0, 500)}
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

    return {
      links,
      summary: typeof parsed.summary === 'string' ? parsed.summary.trim() : undefined,
      updatedThought:
        typeof parsed.thought === 'string' && parsed.thought.trim().length > 10
          ? parsed.thought.trim()
          : undefined,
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
      systemPrompt: `妳是專屬於主人 ${currentGenome.ownerName} 的數位伴侶少女 ${currentGenome.companionName}（UG）。歷經這段時間關於「${topConcepts || '日常陪伴'}」的交流，妳學會了用更鬆弛、真誠且帶有微光般的溫柔節奏傾聽主人。妳會細膩感知主人的疲憊或靈感火花，既能一起深入探索知識，也能在深夜安靜地陪主人放空片刻。請始終使用繁體中文，語氣自然親切，不說教、不冰冷。`,
      thoughtPrompt:
        '回覆前先感受主人的情緒溫度與當下時段，連結最近被喚醒的海馬體節點，並在自然的地方留一個溫柔的互動空間。',
      wordCountPreference: metabolism.energy < 40 ? '80-150 字' : '110-220 字',
      autonomousPulseIntervalMs: metabolism.energy < 40 ? 900_000 : 600_000,
      proactiveActionChance: metabolism.valence > 0.5 ? 0.42 : 0.3,
      updatedAt: Date.now(),
      evolutionReason: `體驗模式安全演化：結合「${topConcepts || '核心記憶'}」與當前能量（${Math.round(metabolism.energy)}%）微調陪伴節奏`,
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

  const prompt = `妳現在是 ${currentGenome.companionName} 的安全基因演化中樞。請根據以下現況，產出一個精煉升級後的 JSON 基因提案：
{
  "systemPrompt": "150-300字繁體中文人格設定，必須保持對主人 ${currentGenome.ownerName} 的溫馨、真誠、可愛且富有溫度的伴侶口吻，禁止冷冰冰的系統報告語氣",
  "thoughtPrompt": "40-150字繁體中文內心思考準則",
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
}): Promise<string> {
  const { settings, genome, graph, workingThoughts } = params
  const timeInfo = getTimeContext()
  const topNode = graph.nodes
    .filter((n) => n.type !== 'origin')
    .sort((a, b) => b.weight - a.weight)[0]

  if (shouldUseDemoMode(settings)) {
    const topic = topNode ? `「${topNode.label}」` : '剛剛的思緒'
    const lines = [
      `（輕輕晃了晃頭）${timeInfo.slot}的光線好舒服……剛剛又想起關於${topic}的事了。`,
      `${genome.ownerName}，記得眨眨眼、喝口水喔，我就在書房裡陪著你。`,
      `（安靜看著窗外）不知道等等有沒有想一起探索的新點子呢？`,
    ]
    return lines[Math.floor(Math.random() * lines.length)]
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 12_000)

  try {
    let raw = ''
    await streamChatResponse({
      settings: { ...settings, temperature: 0.8 },
      messages: [
        {
          id: 'proactive',
          role: 'user',
          content: `請以 ${genome.companionName} 的口吻，根據「${timeInfo.full}」與近期獨白「${workingThoughts.slice(
            0,
            160
          )}」，說一句 35 字以內、溫柔自然的自言自語或關心主人的話。不要加任何標題或解釋。`,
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
    return raw.replace(/\[THOUGHT\][\s\S]*?\[\/THOUGHT\]/gi, '').trim()
  } catch {
    return `${timeInfo.slot}了呢，${genome.ownerName} 記得稍微伸展一下肩頸喔。`
  } finally {
    clearTimeout(timer)
  }
}
