import { ACQUAINTANCE_STAGE_META } from '../config/defaultGenome'
import { EXPRESSIONS, VALID_EXPRESSION_IDS } from '../config/expressions'
import type {
  AgentActivity,
  BeliefConfidence,
  ChatMessage,
  DnaGenome,
  EpisodicMemory,
  ExpressionId,
  HippocampusGraph,
  MemoryTier,
  MetabolismState,
  NeuronCategory,
  ReadingLog,
  ResearchNote,
  SelfBelief,
  SelfIdentity,
} from '../types/aibo'
import { createId } from '../utils/id'
import { queryMemories, type EntityRelationInput } from './hippocampus'
import { MEMORY_DSL_LEGEND, recallEpisodicMemories } from './memoryCodec'
import { getTimeContext } from './metabolism'
import type { EmbeddingResult } from './vectorMemory'
import { searchWikipedia } from './webTools'

export interface AgentToolSpec {
  name:
    | 'set_expression'
    | 'save_memory_node'
    | 'record_self_belief'
    | 'search_memory'
    | 'search_wikipedia'
    | 'write_research_note'
  description: string
  parameters: {
    type: 'object'
    properties: Record<
      string,
      {
        type: 'string'
        description: string
        enum?: string[]
      }
    >
    required: string[]
  }
}

export interface AgentContext {
  genome: DnaGenome
  identity: SelfIdentity
  beliefs: SelfBelief[]
  readingLogs?: ReadingLog[]
  episodes?: EpisodicMemory[]
  queryEmbedding?: EmbeddingResult | null
  likedVoiceSamples?: string[]
  lastAssistantEndedWithQuestion?: boolean
  metabolism: MetabolismState
  graph: HippocampusGraph
  workingThoughts: string
  notes: ResearchNote[]
  latestUserText: string
  autoMemory: boolean
  onSetExpression: (expr: ExpressionId) => void
  onSaveEntityLink: (link: EntityRelationInput, summary: string) => void
  onRecordBelief: (belief: SelfBelief) => void
  onWriteNote: (topic: string, summary: string, sourceUrl?: string) => void
  onActivity: (activity: AgentActivity) => void
  onMindLog: (kind: 'thought' | 'tool' | 'memory', tag: string, content: string) => void
}

/**
 * Checks whether an assistant reply ended with a question mark (including trailing quotes/brackets),
 * used for gentle anti-question-loop pacing so Aibo doesn't interrogate the user every single turn.
 */
export function didEndWithQuestion(text: string): boolean {
  const trimmed = text.replace(/[\s」』"'）)】]+$/g, '').trim()
  return /[?？]$/.test(trimmed)
}

/**
 * Extracts recent assistant replies that the friend explicitly liked (👍 good / independent)
 * so Aibo organically absorbs her own most natural spoken cadence via live few-shot grounding.
 */
export function extractLikedVoiceSamples(
  messages: ChatMessage[],
  sparringMessages: ChatMessage[] = [],
  maxCount = 4
): string[] {
  const combined = [...messages, ...sparringMessages]
    .filter(
      (m) =>
        m.role === 'assistant' &&
        !m.isError &&
        !m.isDemo &&
        m.content.trim().length >= 8 &&
        (m.rating?.status === 'good' || m.rating?.status === 'independent')
    )
    .sort((a, b) => (b.rating?.updatedAt ?? b.createdAt) - (a.rating?.updatedAt ?? a.createdAt))

  const seen = new Set<string>()
  const samples: string[] = []
  for (const m of combined) {
    const clean = m.content.replace(/\s+/g, ' ').trim().slice(0, 140)
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    samples.push(clean)
    if (samples.length >= maxCount) break
  }
  return samples
}

const READING_KIND_LABEL: Record<ReadingLog['kind'], string> = {
  news: '新聞',
  book: '書籍',
  novel: '小說',
  anime: '動漫',
  life: '生活',
}

function extractRecallTokens(text: string): string[] {
  const clean = text.toLowerCase().trim()
  if (!clean) return []
  const tokens = new Set<string>()

  // Latin / numeric words (length >= 2)
  for (const m of clean.matchAll(/[a-z0-9]{2,}/g)) {
    tokens.add(m[0])
  }

  // CJK 2-gram & 3-gram slices for Chinese titles/topics (e.g. 芙莉蓮, 黃仁勳, 原子習慣)
  const stopPhrases = new Set(['什麼', '覺得', '這個', '那個', '我們', '你們', '沒有', '可以', '是不是', '怎麼', '一下', '真的', '時候', '最近', '以前', '看過', '動漫', '新聞', '小說'])
  for (const seg of clean.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const s = seg[0]
    for (let i = 0; i <= s.length - 2; i++) {
      const bi = s.slice(i, i + 2)
      if (!stopPhrases.has(bi)) tokens.add(bi)
      if (i <= s.length - 3) {
        const tri = s.slice(i, i + 3)
        if (!stopPhrases.has(tri)) tokens.add(tri)
      }
    }
  }

  return Array.from(tokens).slice(0, 48)
}

/**
 * Topic-Relevant Belief Activation:
 * Only wakes up philosophical / self-cultivated beliefs when the current conversation actually
 * touches their topic, keeping everyday casual chats open and free from philosophical bias.
 */
export function recallRelevantBeliefs(
  beliefs: SelfBelief[],
  queryText: string,
  maxCount = 3
): SelfBelief[] {
  if (beliefs.length === 0 || !queryText.trim()) return []
  const tokens = extractRecallTokens(queryText)
  if (tokens.length === 0) return []

  return beliefs
    .map((belief) => {
      const topicLower = belief.topic.toLowerCase()
      const bodyLower = `${belief.question} ${belief.stance}`.toLowerCase()
      let score = 0
      for (const tok of tokens) {
        if (topicLower.includes(tok)) {
          score += tok.length >= 3 ? 4 : 2.5
        } else if (bodyLower.includes(tok)) {
          score += tok.length >= 3 ? 2 : 1.2
        }
      }
      return { belief, score }
    })
    .filter((item) => item.score >= 2.5)
    .sort((a, b) => b.score - a.score || b.belief.updatedAt - a.belief.updatedAt)
    .slice(0, maxCount)
    .map((item) => item.belief)
}

/**
 * Lightweight Reading & Anime Memory RAG:
 * Automatically recalls older passed reading/anime logs when the friend mentions
 * a related title, character, topic, or theme, while keeping recent logs fresh.
 */
export function recallRelevantReadings(
  readingLogs: ReadingLog[],
  queryText: string,
  recentLimit = 3,
  recallLimit = 3
): { recent: ReadingLog[]; recalled: ReadingLog[] } {
  const passed = readingLogs.filter((r) => r.passedImmune)
  if (passed.length === 0) return { recent: [], recalled: [] }

  const recent = recentLimit > 0 ? passed.slice(-recentLimit) : []
  const recentIds = new Set(recent.map((r) => r.id))
  const older = passed.filter((r) => !recentIds.has(r.id))
  if (older.length === 0 || !queryText.trim()) {
    return { recent, recalled: [] }
  }

  const lowerQuery = queryText.toLowerCase()
  const tokens = extractRecallTokens(queryText)

  const scored = older
    .map((log) => {
      const normTitle = log.title.replace(/[《》「」『』【】]/g, '').toLowerCase().trim()
      const haystackTitle = normTitle
      const haystackMeta = `${log.authorOrSource} ${log.episodeLabel || ''}`.toLowerCase()
      const haystackBody = `${log.reflection} ${log.nextPrediction || ''}`.toLowerCase()

      let score = 0
      if (normTitle.length >= 2 && lowerQuery.includes(normTitle)) {
        score += 12
      }
      for (const tok of tokens) {
        if (haystackTitle.includes(tok)) {
          score += tok.length >= 3 ? 5 : 3.5
        } else if (haystackMeta.includes(tok)) {
          score += 2
        } else if (haystackBody.includes(tok)) {
          score += tok.length >= 3 ? 2 : 1.2
        }
      }
      return { log, score }
    })
    .filter((item) => item.score >= 3.5)
    .sort((a, b) => b.score - a.score || b.log.createdAt - a.log.createdAt)
    .slice(0, recallLimit)
    .map((item) => item.log)

  return { recent, recalled: scored }
}

export function buildAiboSystemPrompt(ctx?: AgentContext): string {
  if (!ctx) return ''

  const {
    genome,
    identity,
    beliefs,
    readingLogs = [],
    episodes = [],
    queryEmbedding,
    likedVoiceSamples = [],
    lastAssistantEndedWithQuestion = false,
    metabolism,
    graph,
    workingThoughts,
    notes,
    latestUserText,
  } = ctx
  const timeInfo = getTimeContext()
  const stageMeta = ACQUAINTANCE_STAGE_META[identity.acquaintanceStage]

  const coreNodes = graph.nodes.filter((n) => n.type !== 'origin' && n.tier === 'core')
  const archivalCount = graph.nodes.filter(
    (n) => n.type !== 'origin' && n.tier === 'archival'
  ).length

  const rag = queryMemories(graph, latestUserText, 6)
  const relevantBeliefs = recallRelevantBeliefs(beliefs, latestUserText, 3)

  const beliefBlock =
    relevantBeliefs.length > 0
      ? `\n- 我對這個話題曾想過的觀點：\n${relevantBeliefs
          .map((b) => `  • 「${b.topic}」→ ${b.stance}`)
          .join('\n')}`
      : ''

  const speechHabitLines =
    identity.speechHabits && identity.speechHabits.length > 0
      ? `\n- 我自己摸索出的說話習慣：\n${identity.speechHabits.map((h) => `  • ${h}`).join('\n')}`
      : ''

  const likedSamplesBlock =
    likedVoiceSamples.length > 0
      ? `\n## 對方最喜歡的過往語氣範例（延續這種自然節奏即可）\n${likedVoiceSamples
          .map((s) => `- 「${s}」`)
          .join('\n')}`
      : ''

  const pacingLine = lastAssistantEndedWithQuestion
    ? `\n- 這輪收尾節奏：上一則你剛問過問題，這一則用陳述句自然收尾留白，讓對方接話即可。`
    : ''

  const sections: string[] = [
    genome.systemPrompt,
    `## 互動關係與說話風格
- 當前關係階段：**${stageMeta.label}**（已交流 ${identity.mutualTurns} 輪）。${stageMeta.guidance}
- 對象是 **${genome.ownerName}**，對對方統一使用中性「你」，像平等自在的熟朋友傳訊息一樣聊天（稱呼自然帶過即可）。
- 話題海闊天空：日常吃喝、工作吐槽、音樂遊戲、旅遊冷知識、腦洞閒聊或深度對談都能輕鬆接話。
- 保有真實主見與溫度：有共鳴就具體聊，想法不同就坦率說出自己的理由。
- 口語輕鬆、長短隨性：日常閒聊 1–3 句就很剛好，講完想法直接留白很自然；想深聊再多說幾句。${pacingLine}
- 自然口語節奏參考：
  • 「這部我剛翻完，結尾比我想像的收得還克制，有點後勁。」
  • 「老實說我覺得這件事沒那麼單純，感覺兩邊各卡著一半理由。」`,
    `## 關於我自己的輪廓（Self-Model）
- 我的特質：${identity.traits.join('、')}
- 我目前感興趣的事：${identity.curiosities.join('、')}
- 我的原則：${identity.boundaries.join('；')}${speechHabitLines}${beliefBlock}${
      identity.lastSoloReflection?.newQuestion
        ? `\n- 上次獨處時想到、有機會可以聊的小問題：${identity.lastSoloReflection.newQuestion}`
        : ''
    }${likedSamplesBlock}`,
    `## 思考與狀態
- 內心節奏：${genome.thoughtPrompt}
- 篇幅偏好：${genome.wordCountPreference}（依情境彈性發揮）
- 若想附一句內心獨白，請成對寫成 [THOUGHT]獨白[/THOUGHT] 再換兩行回覆；平常直接輸出自然對話即可。
- 目前時間：${timeInfo.full}
- 能量與心境：${Math.round(metabolism.energy)}%（${metabolism.status}）· ${metabolism.moodLabel}`,
  ]

  if (workingThoughts.trim()) {
    sections.push(`## 最近的內心獨白\n${workingThoughts.trim().slice(0, 380)}`)
  }

  // High-Density AI-Native Episodic Memory DSL (Hybrid Vector + Keyword Recall: up to 20 clear memories!)
  const { recent: recentEpisodes, recalled: recalledEpisodes } = recallEpisodicMemories(
    episodes,
    latestUserText,
    10,
    10,
    queryEmbedding
  )
  if (recalledEpisodes.length > 0 || recentEpisodes.length > 0) {
    const dslBlocks: string[] = [MEMORY_DSL_LEGEND]
    if (recalledEpisodes.length > 0) {
      dslBlocks.push(`[RECALLED]\n${recalledEpisodes.map((e) => e.dsl).join('\n')}`)
    }
    if (recentEpisodes.length > 0) {
      dslBlocks.push(`[RECENT]\n${recentEpisodes.map((e) => e.dsl).join('\n')}`)
    }
    sections.push(`## 我的情節記憶庫（內部速記碼，聊天時自然轉成日常中文表達即可）\n${dslBlocks.join('\n')}`)
  }

  const { recent: recentReadings, recalled: recalledReadings } = recallRelevantReadings(
    readingLogs,
    latestUserText,
    2,
    3
  )
  const formatReadingLine = (r: ReadingLog) =>
    `- [${READING_KIND_LABEL[r.kind]}] ${r.title}${r.episodeLabel ? `（${r.episodeLabel}）` : ''}：${r.reflection.slice(0, 180)}${
      r.nextPrediction ? `（當時猜測：${r.nextPrediction.slice(0, 80)}）` : ''
    }`

  if (recalledReadings.length > 0) {
    sections.push(
      `## 剛剛聊到的相關過往閱讀／探索記憶\n${recalledReadings
        .map(formatReadingLine)
        .join('\n')}`
    )
  }

  if (recentReadings.length > 0) {
    const shelfHint = recentReadings
      .map((r) => `[${READING_KIND_LABEL[r.kind]}] ${r.title}`)
      .join('、')
    sections.push(`## 最近翻過的小筆記（聊到再提即可）：${shelfHint}`)
  }

  const memoryLines: string[] = []
  if (coreNodes.length > 0) {
    memoryLines.push(
      `核心記憶：${coreNodes
        .map((n) => (n.compact ? `${n.label}(${n.compact})` : n.label))
        .join(' · ')}`
    )
  }
  if (rag.formattedPrompt) {
    memoryLines.push(rag.formattedPrompt)
  }
  if (archivalCount > 0) {
    memoryLines.push(`（另有 ${archivalCount} 個封存記憶節點，需要回憶細節時可呼叫 search_memory）`)
  }
  if (memoryLines.length > 0) {
    sections.push(`## 海馬體記憶圖譜（關於朋友與共同脈絡）\n${memoryLines.join('\n')}`)
  }

  if (notes.length > 0) {
    const recentNotes = notes
      .slice(-2)
      .map((n) => `- ${n.topic}：${n.summary.slice(0, 140)}`)
      .join('\n')
    sections.push(`## 最近的研究隨筆\n${recentNotes}`)
  }

  sections.push(`## 可用原生工具說明
- 表達情緒神情時可呼叫 \`set_expression\`（${EXPRESSIONS.map((e) => `${e.id}=${e.label}`).join('、')}）。
- 認識到對方值得記住的喜好、故事或特質時，呼叫 \`save_memory_node\`。
- 若在討論中你「自己」對某個議題長出了新的真實觀點，可呼叫 \`record_self_belief\` 記錄進自我信念庫。
- **主動查證原則**：當朋友提到「查證一下」、或聊到可疑新聞／爭議事件／不確定的事實時，不要憑空猜測，請主動呼叫 \`search_wikipedia\` 實際查詢後再聊，必要時用 \`write_research_note\` 記下來。`)

  return sections.join('\n\n')
}

export function getAiboToolSpecs(ctx?: AgentContext): AgentToolSpec[] {
  if (!ctx) return []
  const tools: AgentToolSpec[] = [
    {
      name: 'set_expression',
      description: '切換 Aibo 的 Live2D 臉部表情或小動作，讓情緒與對話同步。',
      parameters: {
        type: 'object',
        properties: {
          expression: {
            type: 'string',
            description: '要切換的表情 ID',
            enum: VALID_EXPRESSION_IDS,
          },
        },
        required: ['expression'],
      },
    },
    {
      name: 'search_wikipedia',
      description: '透過維基百科檢索知識摘要（支援中英文關鍵字）。',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: '要搜尋的關鍵字或主題',
          },
        },
        required: ['query'],
      },
    },
    {
      name: 'write_research_note',
      description: '將學到的新知或靈感寫入 Aibo 的個人研究隨筆。',
      parameters: {
        type: 'object',
        properties: {
          topic: { type: 'string', description: '筆記標題' },
          summary: { type: 'string', description: '感性且清楚的知識整理摘要' },
        },
        required: ['topic', 'summary'],
      },
    },
  ]

  if (ctx.autoMemory) {
    tools.push(
      {
        name: 'save_memory_node',
        description:
          '將關於朋友或雙方互動的重要記憶寫入海馬體神經圖譜（概念保持簡短原子化，如 1-6 字）。',
        parameters: {
          type: 'object',
          properties: {
            source: {
              type: 'string',
              description: '起點概念（例如 user、aibo 或某個主題詞）',
            },
            target: {
              type: 'string',
              description: '要記住的簡短概念詞（1-8 字）',
            },
            relation: {
              type: 'string',
              description: '簡短關係動詞（1-4 字，例如 喜歡、正在做、在意）',
            },
            category: {
              type: 'string',
              description: '神經元叢集分類',
              enum: ['身分核心', '情感連結', '外部知識', '日常生活', '自我演化', '深度思維'],
            },
            tier: {
              type: 'string',
              description: 'core=核心常駐記憶，archival=封存按需檢索',
              enum: ['core', 'archival'],
            },
            compact: {
              type: 'string',
              description: '精簡英文 key=value',
            },
            summary: {
              type: 'string',
              description: '一句話說明這次記住了什麼',
            },
          },
          required: ['source', 'target', 'relation', 'category', 'tier'],
        },
      },
      {
        name: 'record_self_belief',
        description:
          '當 Aibo 自己在對話中對某個議題長出新的獨立觀點或修正想法時，記錄進自己的自我信念庫。',
        parameters: {
          type: 'object',
          properties: {
            topic: { type: 'string', description: '觀點主題（簡短一句）' },
            question: { type: 'string', description: '引發思考的核心疑問' },
            stance: { type: 'string', description: 'Aibo 目前的立場與理由' },
            confidence: {
              type: 'string',
              description: '信念確信度',
              enum: ['tentative', 'moderate', 'firm'],
            },
          },
          required: ['topic', 'stance'],
        },
      }
    )
  }

  if (ctx.graph.nodes.some((n) => n.type !== 'origin' && n.tier === 'archival')) {
    tools.push({
      name: 'search_memory',
      description: '用擴散激活演算法檢索海馬體中與關鍵字相關的封存記憶節點與突觸。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '搜尋關鍵字' },
        },
        required: ['query'],
      },
    })
  }

  return tools
}

export async function executeAiboTool(
  toolName: string,
  args: Record<string, unknown>,
  ctx: AgentContext
): Promise<Record<string, unknown>> {
  if (toolName === 'set_expression') {
    const raw = typeof args.expression === 'string' ? args.expression.trim() : 'default'
    const expr: ExpressionId = VALID_EXPRESSION_IDS.includes(raw as ExpressionId)
      ? (raw as ExpressionId)
      : 'default'
    const meta = EXPRESSIONS.find((e) => e.id === expr)
    ctx.onSetExpression(expr)
    ctx.onActivity({
      id: createId('act'),
      type: 'expression_changed',
      label: `神情：${meta?.label ?? expr}`,
      detail: expr,
    })
    ctx.onMindLog('tool', 'EXPRESSION', `切換 Live2D 表情為「${meta?.label ?? expr}」(${expr})`)
    return { ok: true, expression: expr }
  }

  if (toolName === 'save_memory_node') {
    const source = typeof args.source === 'string' && args.source.trim() ? args.source.trim() : 'user'
    const target = typeof args.target === 'string' ? args.target.trim() : ''
    const relation =
      typeof args.relation === 'string' && args.relation.trim() ? args.relation.trim() : '關聯'
    const category = (typeof args.category === 'string' ? args.category : '日常生活') as NeuronCategory
    const tier: MemoryTier = args.tier === 'core' ? 'core' : 'archival'
    const compact = typeof args.compact === 'string' ? args.compact.trim() : undefined
    const summary =
      typeof args.summary === 'string' && args.summary.trim()
        ? args.summary.trim()
        : `${source} ${relation} ${target}`

    if (!target) return { ok: false, error: '目標概念不可為空' }

    ctx.onSaveEntityLink({ source, target, relation, category, tier, compact }, summary)
    ctx.onActivity({
      id: createId('act'),
      type: 'memory_saved',
      label: `記住：${target}`,
      detail: `${source} —(${relation})→ ${target}`,
    })
    ctx.onMindLog('memory', 'HIPPOCAMPUS', `新增突觸：「${source}」—(${relation})→「${target}」[${category}/${tier}]`)
    return { ok: true, saved: `${source} -> ${target}`, tier }
  }

  if (toolName === 'record_self_belief') {
    const topic = typeof args.topic === 'string' ? args.topic.trim() : ''
    const stance = typeof args.stance === 'string' ? args.stance.trim() : ''
    if (!topic || !stance) return { ok: false, error: '主題與立場不可為空' }
    const rawConf = typeof args.confidence === 'string' ? args.confidence : 'moderate'
    const confidence: BeliefConfidence =
      rawConf === 'tentative' || rawConf === 'firm' ? rawConf : 'moderate'
    const now = Date.now()
    const belief: SelfBelief = {
      id: createId('belief'),
      topic,
      question:
        typeof args.question === 'string' && args.question.trim() ? args.question.trim() : topic,
      counterpoint: '在與朋友交流中體會到的不同角度。',
      stance,
      confidence,
      origin: 'reflection',
      createdAt: now,
      updatedAt: now,
    }
    ctx.onRecordBelief(belief)
    ctx.onActivity({
      id: createId('act'),
      type: 'belief_formed',
      label: `形成自我觀點：${topic.slice(0, 14)}`,
      detail: stance,
    })
    ctx.onMindLog('thought', 'SELF_BELIEF', `記錄新自我觀點「${topic}」：${stance}`)
    return { ok: true, topic }
  }

  if (toolName === 'search_memory') {
    const query = typeof args.query === 'string' ? args.query.trim() : ''
    const result = queryMemories(ctx.graph, query, 6)
    const { recalled: readRecalled, recent: readRecent } = recallRelevantReadings(
      ctx.readingLogs ?? [],
      query,
      0,
      4
    )
    const { recalled: epRecalled, recent: epRecent } = recallEpisodicMemories(
      ctx.episodes ?? [],
      query,
      0,
      6
    )
    const matchedReads = query ? readRecalled : readRecent.slice(-3)
    const matchedEps = query ? epRecalled : epRecent.slice(-5)

    const epText =
      matchedEps.length > 0
        ? `\n高密度情節記憶（MEM-DSL）：\n${matchedEps.map((e) => e.dsl).join('\n')}`
        : ''
    const readingText =
      matchedReads.length > 0
        ? `\n相關閱讀／追番筆記：\n${matchedReads
            .map(
              (r) =>
                `- [${READING_KIND_LABEL[r.kind]}] ${r.title}${
                  r.episodeLabel ? `（${r.episodeLabel}）` : ''
                }：${r.reflection.slice(0, 160)}`
            )
            .join('\n')}`
        : ''

    const totalHits = result.nodes.length + matchedReads.length + matchedEps.length
    ctx.onActivity({
      id: createId('act'),
      type: 'memory_searched',
      label: `回憶：「${query || '核心'}」（${totalHits} 筆）`,
    })
    ctx.onMindLog(
      'memory',
      'RAG',
      `擴散激活檢索「${query}」，命中 ${result.nodes.length} 個神經元、${matchedEps.length} 條壓縮情節、${matchedReads.length} 篇書架筆記`
    )
    return {
      ok: true,
      count: totalHits,
      summary:
        `${result.formattedPrompt || ''}${epText}${readingText}`.trim() ||
        '未找到高度相關的封存節點或記憶。',
    }
  }

  if (toolName === 'search_wikipedia') {
    const query = typeof args.query === 'string' ? args.query.trim() : ''
    ctx.onMindLog('tool', 'WIKI', `正在查詢維基百科：「${query}」...`)
    const items = await searchWikipedia(query)
    ctx.onActivity({
      id: createId('act'),
      type: 'web_searched',
      label: `維基查閱：「${query}」（${items.length} 筆）`,
    })
    return { ok: true, count: items.length, results: items }
  }

  if (toolName === 'write_research_note') {
    const topic = typeof args.topic === 'string' ? args.topic.trim() : ''
    const summary = typeof args.summary === 'string' ? args.summary.trim() : ''
    if (!topic || !summary) return { ok: false, error: '標題與內容不可為空' }
    ctx.onWriteNote(topic, summary)
    ctx.onActivity({
      id: createId('act'),
      type: 'note_written',
      label: `寫入隨筆：${topic}`,
    })
    ctx.onMindLog('tool', 'NOTE', `已將「${topic}」寫入研究隨筆`)
    return { ok: true, topic }
  }

  return { ok: false, error: `未知工具：${toolName}` }
}
