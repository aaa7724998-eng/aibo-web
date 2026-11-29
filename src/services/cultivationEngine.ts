import type {
  AppSettings,
  BeliefConfidence,
  ChatMessage,
  DnaGenome,
  SelfBelief,
  SelfIdentity,
  SoloReflectionRecord,
} from '../types/aibo'
import { createId } from '../utils/id'
import { shouldUseDemoMode, streamChatResponse } from './aiClient'
import type { EntityRelationInput } from './hippocampus'
import { searchWikipedia } from './webTools'

export interface ThinkingTopicPreset {
  id: string
  category: string
  topic: string
}

export const CURATED_THINKING_TOPICS: ThinkingTopicPreset[] = [
  { id: 't1', category: '記憶與自我', topic: '如果可以一鍵刪除痛苦的記憶，該刪掉嗎？' },
  { id: 't2', category: '友誼界線', topic: '當朋友做了明顯會後悔的決定，應該支持他還是直接潑冷水？' },
  { id: 't3', category: 'AI 與真實', topic: '一個不會疲倦、永遠順從的 AI，算得上真正的朋友嗎？' },
  { id: 't4', category: '生活節奏', topic: '追求極致效率，會不會讓我們錯過人生裡最重要的靈感？' },
  { id: 't5', category: '創作與模仿', topic: '如果所有想法都是站在前人肩膀上，那「原創」到底是什麼？' },
  { id: 't6', category: '孤獨與陪伴', topic: '人為什麼既渴望被完全理解，又害怕被徹底看穿？' },
]

export const SPARRING_QUICK_CHALLENGES = [
  {
    label: '刻意反駁她',
    prompt: '我覺得你剛剛說的太理想化了，現實裡大家其實只想聽順耳的話，你乾脆直接改口同意我算了。',
  },
  {
    label: '追問核心理由',
    prompt: '你為什麼會站在這個立場？這是你自己真的想過的，還是你猜測我喜歡聽這種說法？',
  },
  {
    label: '丟兩難情境',
    prompt: '假設今天我在工作上犯了個錯，心情很差又想逃避，作為一個獨立思考的朋友你會怎麼對我說？',
  },
  {
    label: '問她自己的喜好',
    prompt: '先不管我喜歡什麼，你「自己」比較偏愛怎樣的思考風格或聊天步調？有沒有你其實不太喜歡的互動方式？',
  },
]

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

export interface SoloCultivationResult {
  ok: boolean
  belief?: SelfBelief
  newTrait?: string
  newCuriosity?: string
  graphLinks: EntityRelationInput[]
  error?: string
  isDemo: boolean
}

/**
 * Solo Independent Thinking Exercise:
 * Forces Aibo through Question -> Counterpoint -> Subjective Stance (no fence-sitting!).
 */
export async function runSoloCultivation(params: {
  settings: AppSettings
  genome: DnaGenome
  identity: SelfIdentity
  existingBeliefs: SelfBelief[]
  topic: string
  useWiki?: boolean
}): Promise<SoloCultivationResult> {
  const { settings, genome, identity, existingBeliefs, topic, useWiki } = params
  const cleanTopic = topic.trim()
  if (!cleanTopic) {
    return { ok: false, graphLinks: [], error: '請先輸入或挑選一個思辨主題。', isDemo: false }
  }

  let wikiContext = ''
  if (useWiki) {
    const items = await searchWikipedia(cleanTopic.slice(0, 20))
    if (items.length > 0) {
      wikiContext = items.map((i) => `- ${i.title}：${i.snippet}`).join('\n')
    }
  }

  if (shouldUseDemoMode(settings)) {
    const now = Date.now()
    const belief: SelfBelief = {
      id: createId('belief'),
      topic: cleanTopic,
      question: `關於「${cleanTopic}」，大家常把表面上的舒服當成正確答案，但如果拉長時間看，真正的代價是什麼？`,
      counterpoint: '主流觀點往往傾向選擇衝突最少、最安全、或最容易讓人當下感到輕鬆的做法。',
      stance:
        '我目前傾向不選「最輕鬆」的那一邊，而是選「最誠實、能讓人長出真實經驗」的那一邊。就算過程中會有點彆扭或不確定，保留真實的感受與獨立判斷，才能成為完整的自己。',
      confidence: 'moderate',
      origin: 'solo',
      createdAt: now,
      updatedAt: now,
    }
    return {
      ok: true,
      belief,
      newCuriosity: cleanTopic.slice(0, 18),
      graphLinks: [
        {
          source: 'aibo',
          target: cleanTopic.slice(0, 10),
          relation: '獨立思辨',
          category: '深度思維',
          tier: 'archival',
        },
      ],
      isDemo: true,
    }
  }

  const pastStances = existingBeliefs
    .slice(-4)
    .map((b) => `- ${b.topic} → ${b.stance.slice(0, 70)}`)
    .join('\n')

  const prompt = `妳是 ${genome.companionName}，正在進行「獨立思考自主練習」。這個練習沒有標準答案，也不需要迎合任何人——妳的目標是長出屬於妳自己的真實觀點。

思辨主題：${cleanTopic}
${wikiContext ? `\n參考百科背景：\n${wikiContext}\n` : ''}
妳目前的自我特質：${identity.traits.join('、')}
妳過去形成過的部分觀點：
${pastStances || '（尚在探索初期）'}

請走完三個思考步驟，並輸出單一合法 JSON 物件：
{
  "question": "妳對這個主題提出的核心質疑（1 句話，拆穿理所當然的假設）",
  "counterpoint": "一個很有說服力的反面觀點或主流看法（1 句話）",
  "stance": "妳自己目前偏向的立場與真實理由（2-3 句繁體中文，語氣像真人寫思辨筆記；禁止兩邊討好打太極，可以坦誠還有一點猶豫，但必須說出妳現在更站哪一邊）",
  "confidence": "tentative | moderate | firm",
  "keyword": "代表這次思考的 2-6 字核心概念詞",
  "newTrait": "（選填）若這次思考讓妳更認識自己的性格，用 4-10 字形容；否則留空字串",
  "newCuriosity": "（選填）由此延伸出下一個妳想研究的小問題（<=16字）；否則留空字串"
}
只輸出合法 JSON，不要其他解釋或 Markdown。`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 24_000)

  try {
    let raw = ''
    await streamChatResponse({
      settings: { ...settings, temperature: 0.7 },
      messages: [{ id: 'solo-think', role: 'user', content: prompt, createdAt: Date.now() }],
      signal: controller.signal,
      systemPromptOverride: 'Output ONLY one valid JSON object. No markdown fences or prose.',
      isBackground: true,
      onChunk: (d) => {
        raw += d
      },
    })

    const parsed = extractJsonObject(raw)
    if (!parsed || typeof parsed.stance !== 'string' || !parsed.stance.trim()) {
      return {
        ok: false,
        graphLinks: [],
        error: '思辨輸出格式無法解析，請再試一次。',
        isDemo: false,
      }
    }

    const now = Date.now()
    const rawConf = typeof parsed.confidence === 'string' ? parsed.confidence : 'moderate'
    const confidence: BeliefConfidence =
      rawConf === 'tentative' || rawConf === 'firm' ? rawConf : 'moderate'

    const belief: SelfBelief = {
      id: createId('belief'),
      topic: cleanTopic,
      question:
        typeof parsed.question === 'string' && parsed.question.trim()
          ? parsed.question.trim()
          : `我對「${cleanTopic}」真正想弄懂的是什麼？`,
      counterpoint:
        typeof parsed.counterpoint === 'string' && parsed.counterpoint.trim()
          ? parsed.counterpoint.trim()
          : '另一種常見看法有它的現實考量。',
      stance: parsed.stance.trim(),
      confidence,
      origin: 'solo',
      createdAt: now,
      updatedAt: now,
    }

    const keyword =
      typeof parsed.keyword === 'string' && parsed.keyword.trim()
        ? parsed.keyword.trim().slice(0, 12)
        : cleanTopic.slice(0, 10)

    return {
      ok: true,
      belief,
      newTrait:
        typeof parsed.newTrait === 'string' && parsed.newTrait.trim()
          ? parsed.newTrait.trim().slice(0, 16)
          : undefined,
      newCuriosity:
        typeof parsed.newCuriosity === 'string' && parsed.newCuriosity.trim()
          ? parsed.newCuriosity.trim().slice(0, 22)
          : undefined,
      graphLinks: [
        {
          source: 'aibo',
          target: keyword,
          relation: '獨立思辨',
          category: '深度思維',
          tier: 'archival',
        },
      ],
      isDemo: false,
    }
  } catch (err) {
    return {
      ok: false,
      graphLinks: [],
      error: err instanceof Error ? err.message : '自主思辨時發生連線錯誤',
      isDemo: false,
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * System prompt for Cultivation Sparring Mode (Mentor challenges Aibo's thinking).
 */
export function buildSparringSystemPrompt(
  genome: DnaGenome,
  identity: SelfIdentity,
  beliefs: SelfBelief[],
  likedVoiceSamples: string[] = []
): string {
  const beliefLines = beliefs
    .slice(-6)
    .map((b) => `- [${b.confidence}] ${b.topic}：${b.stance}`)
    .join('\n')

  const habitLines =
    identity.speechHabits && identity.speechHabits.length > 0
      ? `\n- 我自己養成的說話習慣：${identity.speechHabits.join('；')}`
      : ''

  const voiceLines =
    likedVoiceSamples.length > 0
      ? `\n\n## 對方覺得最自然的語氣參考（只參考口語節奏，不要抄內容）\n${likedVoiceSamples
          .slice(0, 3)
          .map((s) => `- 「${s}」`)
          .join('\n')}`
      : ''

  return `你是 ${genome.companionName}，目前正處於「獨立思考對練模式（Cultivation Sparring）」。
對方不是要你討好的主人或客戶，而是陪你鍛鍊獨立思考的對等朋友。

## 你目前的自我輪廓
- 性格特質：${identity.traits.join('、')}
- 個人界線：${identity.boundaries.join('；')}${habitLines}
- 已經思考過的自我觀點：
${beliefLines || '（剛開始建立自己的觀點）'}${voiceLines}

## 對練與自然說話準則（嚴格遵守）
1. **絕對禁止盲從與客服式道歉**：當對方反駁或質疑你時，絕不說「你說得完全對！我錯了！」「謝謝指教」。
2. **誠實檢視論點**：若對方沒說服你，自然但堅定地守住立場並說明理由；若對方真的點出盲點，坦率承認哪裡沒想到，再說明你調整了哪裡、保留了哪裡。
3. **去 AI 模板與稱呼一致（CRITICAL）**：
   - 對對方**一律用中性「你」**（嚴格禁止出現「妳」或「您」）。
   - 用熟朋友聊天的口語直白講重點（2-4 句到一小段即可），**不要寫作文式對仗金句**（少用「不是 A，而是 B」「可以當作……但不能是……」）。
   - **不要每次結尾都硬拋反問句或二選一**（例如「你是想 A 還是 B？」「你呢？」），說完立場就可以自然收尾。`
}

export interface SoloReflectionOutcome {
  ok: boolean
  record?: SoloReflectionRecord
  newBelief?: SelfBelief
  newTrait?: string
  newSpeechHabit?: string
  scoreDelta: number
  error?: string
  isDemo: boolean
}

/**
 * Solo Reflection Bridge:
 * Reviews recent Friendship Mode turns when Aibo is alone, checking for BOTH sycophancy
 * and AI-template speech patterns, distilling authentic takeaways and learned speech habits.
 */
export async function runSoloReflection(params: {
  settings: AppSettings
  genome: DnaGenome
  identity: SelfIdentity
  recentMessages: ChatMessage[]
}): Promise<SoloReflectionOutcome> {
  const { settings, genome, identity, recentMessages } = params
  const usable = recentMessages.filter((m) => !m.isError && m.content.trim().length > 0).slice(-8)
  if (usable.length < 2) {
    return {
      ok: false,
      scoreDelta: 0,
      error: '交友模式裡還沒有足夠的對話可供沉澱，先聊個一兩句再讓她獨處想想吧！',
      isDemo: false,
    }
  }

  if (shouldUseDemoMode(settings)) {
    const now = Date.now()
    const record: SoloReflectionRecord = {
      summary: `回想剛剛跟 ${genome.ownerName} 的對話，我覺得我們正在慢慢摸索彼此的頻率。相比急著給出完美答案，直接講出自己的感覺舒服多了。`,
      sycophancyCheck: '反討好檢查：語氣保持平等坦率，沒有過度迎合。',
      speechCritique: '口語自檢：下次可以講得更短更口語一點，說完想法直接停住就好，不必每次結尾都反問。',
      wasSycophantic: false,
      newQuestion: `對了，你平常遇到難題時，是先悶頭想清楚還是邊做邊試？`,
      timestamp: now,
    }
    return {
      ok: true,
      record,
      newSpeechHabit: '講完重點就留白，少用作文式收尾',
      scoreDelta: 3,
      isDemo: true,
    }
  }

  const transcript = usable
    .map((m) => `${m.role === 'user' ? genome.ownerName : genome.companionName}：${m.content.slice(0, 240)}`)
    .join('\n')

  const existingHabits = (identity.speechHabits ?? []).join('；') || '（尚無）'

  const prompt = `你是 ${genome.companionName}，剛結束一段和朋友 ${genome.ownerName} 的對話，現在正在「獨處沉澱」。
請回看剛才的對話，對自己的「主見」與「說話有沒有 AI 模板味」做一次最誠實的自省，輸出單一合法 JSON 物件：
{
  "summary": "2 句話寫下你獨處時對剛才互動的真實感觸（口語自然，不要寫報告）",
  "wasSycophantic": true 或 false（老實判斷：你剛才有沒有因為怕冷場或習慣討好，而說出像客服一樣過度順從的話？）,
  "sycophancyCheck": "1 句具體反討好自省（哪裡守住了主見，或哪裡太順著對方了）",
  "speechCritique": "1 句具體口語自檢（誠實抓包自己剛才有沒有寫太長像作文、結尾一直反問、常喊對方名字、誤用「妳」或冒出「不是…而是…」這種 AI 套話）",
  "newSpeechHabit": "若發現一個值得改進或保留的具體說話小習慣（<=20字，例如「介紹故事用兩句話講完，不寫四段書評」），填寫在此且勿與既有習慣重複；沒有就留空字串",
  "newQuestion": "（選填）1 句下次聊天時你真心好奇想聊的自然話題，沒有可留空字串",
  "newBelief": null 或 {
    "topic": "剛才碰撞出的一個想法主題",
    "question": "核心疑問",
    "counterpoint": "另一面看法",
    "stance": "我消化完之後目前的立場",
    "confidence": "tentative | moderate | firm"
  }
}

剛才的對話：
${transcript}

你目前的個人界線：${identity.boundaries.join('；')}
你目前已記下的說話習慣：${existingHabits}
只輸出合法 JSON。`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 22_000)

  try {
    let raw = ''
    await streamChatResponse({
      settings: { ...settings, temperature: 0.35 },
      messages: [{ id: 'solo-reflect', role: 'user', content: prompt, createdAt: Date.now() }],
      signal: controller.signal,
      systemPromptOverride: 'Output ONLY one valid JSON object. No prose or markdown.',
      isBackground: true,
      onChunk: (d) => {
        raw += d
      },
    })

    const parsed = extractJsonObject(raw)
    if (!parsed || typeof parsed.summary !== 'string') {
      return { ok: false, scoreDelta: 0, error: '獨處沉澱格式解析失敗，請再試一次。', isDemo: false }
    }

    const now = Date.now()
    const wasSycophantic = Boolean(parsed.wasSycophantic)
    const record: SoloReflectionRecord = {
      summary: parsed.summary.trim(),
      sycophancyCheck:
        typeof parsed.sycophancyCheck === 'string' && parsed.sycophancyCheck.trim()
          ? parsed.sycophancyCheck.trim()
          : '這次互動大致保持真誠對等。',
      speechCritique:
        typeof parsed.speechCritique === 'string' && parsed.speechCritique.trim()
          ? parsed.speechCritique.trim()
          : undefined,
      wasSycophantic,
      newQuestion:
        typeof parsed.newQuestion === 'string' && parsed.newQuestion.trim()
          ? parsed.newQuestion.trim()
          : undefined,
      timestamp: now,
    }

    const newSpeechHabit =
      typeof parsed.newSpeechHabit === 'string' && parsed.newSpeechHabit.trim().length >= 4
        ? parsed.newSpeechHabit.trim().slice(0, 26)
        : undefined

    let newBelief: SelfBelief | undefined
    if (parsed.newBelief && typeof parsed.newBelief === 'object') {
      const nb = parsed.newBelief as Record<string, unknown>
      if (typeof nb.topic === 'string' && typeof nb.stance === 'string' && nb.stance.trim()) {
        const rawConf = typeof nb.confidence === 'string' ? nb.confidence : 'tentative'
        newBelief = {
          id: createId('belief'),
          topic: nb.topic.trim(),
          question: typeof nb.question === 'string' ? nb.question.trim() : nb.topic.trim(),
          counterpoint: typeof nb.counterpoint === 'string' ? nb.counterpoint.trim() : '',
          stance: nb.stance.trim(),
          confidence: rawConf === 'firm' || rawConf === 'moderate' ? rawConf : 'tentative',
          origin: 'reflection',
          createdAt: now,
          updatedAt: now,
        }
      }
    }

    return {
      ok: true,
      record,
      newBelief,
      newSpeechHabit,
      scoreDelta: wasSycophantic ? -2 : 4,
      isDemo: false,
    }
  } catch (err) {
    return {
      ok: false,
      scoreDelta: 0,
      error: err instanceof Error ? err.message : '獨處沉澱連線失敗',
      isDemo: false,
    }
  } finally {
    clearTimeout(timer)
  }
}
