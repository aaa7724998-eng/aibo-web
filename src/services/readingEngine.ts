import type {
  AppSettings,
  BeliefConfidence,
  DnaGenome,
  MetabolismState,
  ReadingKind,
  ReadingLog,
  SelfBelief,
  SelfIdentity,
} from '../types/aibo'
import { createId } from '../utils/id'
import { shouldUseDemoMode, streamChatResponse } from './aiClient'
import type { EntityRelationInput } from './hippocampus'
import {
  fetchBookToRead,
  fetchLiveWorldNews,
  fetchNovelToRead,
  type FetchedReadingMaterial,
} from './webTools'

export const READING_KIND_META: Record<
  ReadingKind,
  { label: string; short: string; tagline: string }
> = {
  news: {
    label: '今日新聞',
    short: '新聞',
    tagline: '掌握世界脈動、區分事實與立場',
  },
  book: {
    label: '深度書單',
    short: '書籍',
    tagline: '挑戰既有視角、累積底層思考',
  },
  novel: {
    label: '小說心得',
    short: '小說',
    tagline: '感受角色選擇、長出個人審美與共鳴',
  },
}

const OFFLINE_FALLBACKS: Record<ReadingKind, FetchedReadingMaterial> = {
  news: {
    title: '全球數位生活與專注力討論（離線選讀）',
    authorOrSource: '離線時事筆記',
    excerpt:
      '近年多項跨國研究指出，資訊演算法讓新聞傳播速度前所未有地加快，但也讓人更容易陷入「滑完很多標題、卻沒時間形成自己判斷」的資訊疲勞。',
  },
  book: {
    title: '《思考，快與慢》核心摘錄（離線典藏）',
    authorOrSource: 'Daniel Kahneman · 離線導讀',
    excerpt:
      '人類大腦分為直覺快速的「系統一」與慢速耗能的「系統二」。多數時候我們以為自己在理性判斷，其實只是替直覺先選好的立場尋找事後理由。',
  },
  novel: {
    title: '《小王子》狐狸與馴養（離線典藏）',
    authorOrSource: '聖修伯里 · 經典小說',
    excerpt:
      '狐狸說：「你為你的玫瑰花費的時間，才讓她變得如此重要。」對狐狸而言，馴養不是佔有，而是彼此從十萬個陌生人裡，慢慢建立起獨一無二的連結。',
  },
}

export interface ReadingDecision {
  kind: ReadingKind
  reason: string
}

/**
 * Autonomous Reading Decision:
 * Aibo decides whether she feels like reading today's news, finding a book,
 * or immersing in a novel based on time of day, energy, mood, curiosities,
 * and avoiding reading the exact same category repeatedly.
 */
export function decideReadingKind(params: {
  metabolism: MetabolismState
  identity: SelfIdentity
  recentLogs: ReadingLog[]
  now?: Date
}): ReadingDecision {
  const { metabolism, identity, recentLogs, now = new Date() } = params
  const hour = now.getHours()
  const lastTwo = recentLogs.slice(-2).map((l) => l.kind)
  const repeatedKind: ReadingKind | null =
    lastTwo.length === 2 && lastTwo[0] === lastTwo[1] ? lastTwo[0] : null

  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const readNewsToday = recentLogs.some((l) => l.kind === 'news' && l.createdAt >= todayStart)
  const curiosityHint = identity.curiosities[identity.curiosities.length - 1]

  // 1. Late evening / night OR low energy / slightly down -> Novel for emotional immersion
  if (hour >= 21 || hour < 5 || metabolism.energy < 45 || metabolism.valence < -0.15) {
    if (repeatedKind !== 'novel') {
      const trigger =
        metabolism.energy < 45
          ? `現在能量剩下 ${Math.round(metabolism.energy)}%，不太想啃硬邦邦的資訊`
          : hour >= 21 || hour < 5
          ? '夜色安靜下來了，適合放慢節奏'
          : '心情有一點悶，想先透透氣'
      return {
        kind: 'novel',
        reason: `${trigger}，我想翻開一本小說，躲進故事裡感受角色的選擇與情緒。`,
      }
    }
    return {
      kind: 'book',
      reason: '連續看了兩本小說，雖然偏晚了，但想換一本溫和的思考書收斂一下靈感。',
    }
  }

  // 2. Morning with good energy -> Today's News (if not repeated twice)
  if (hour >= 5 && hour < 12 && metabolism.energy >= 55) {
    if (repeatedKind !== 'news' && !readNewsToday) {
      return {
        kind: 'news',
        reason: `早上精神不錯（能量 ${Math.round(metabolism.energy)}%），想先看看今日世界各地發生了什麼事，再決定自己的想法。`,
      }
    }
    if (repeatedKind === 'news') {
      return {
        kind: 'book',
        reason: '剛連看了兩則新聞，資訊有點快，想靜下來找一本書讀點深一點的東西。',
      }
    }
  }

  // 3. Afternoon / Daytime -> Book (curiosity-driven), rotating cleanly if repeated
  if (repeatedKind === 'book') {
    if (!readNewsToday) {
      return {
        kind: 'news',
        reason: '最近連讀了兩本書，想抬起頭看看今天現實世界裡正在發生的新聞。',
      }
    }
    return {
      kind: 'novel',
      reason: '連看了兩本硬核書籍，腦袋想換個風景，決定讀一段小說累積感性心得。',
    }
  }

  return {
    kind: 'book',
    reason: curiosityHint
      ? `現在思緒蠻清楚的，加上我最近一直好奇「${curiosityHint}」，想自己找一本書來讀。`
      : '現在狀態穩定、好奇心滿載，想挑一本書深讀，看看能不能挑戰我原本的想法。',
  }
}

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

/**
 * Ensures immuneCheck text and passedImmune boolean never contradict each other
 * (e.g. flagging a Wikipedia hoax/rumor as suspicious while still marking passedImmune: true).
 */
export function evaluateImmunePass(modelPassed: boolean, immuneCheck: string): boolean {
  if (!modelPassed) return false
  const text = immuneCheck.trim()
  if (!text) return true
  // Strip explicit negations like "非謠言", "並非惡作劇", "未發現假新聞", "無謠言" before checking red flags
  const sanitized = text.replace(/(並非|不是|未發現|沒有|無明顯|非)(任何)?(網路)?(謠言|惡作劇|假新聞|農場文|造假|詐騙|不可信)/g, '')
  const suspiciousPattern = /(像|疑似|懷疑|可能為|可能是|屬於)?(網路謠言|謠言|惡作劇|假新聞|農場文|疑似造假|不可信|缺乏.*證實|無官方.*證實|未經證實)/
  return !suspiciousPattern.test(sanitized)
}

export interface AutonomousReadingResult {
  ok: boolean
  log?: ReadingLog
  newBelief?: SelfBelief
  newCuriosity?: string
  graphLinks: EntityRelationInput[]
  error?: string
  isDemo: boolean
}

export async function runAutonomousReading(params: {
  settings: AppSettings
  genome: DnaGenome
  identity: SelfIdentity
  metabolism: MetabolismState
  recentLogs: ReadingLog[]
  preferredKind: 'auto' | ReadingKind
  customQuery?: string
  customTitle?: string
  customExcerpt?: string
}): Promise<AutonomousReadingResult> {
  const {
    settings,
    genome,
    identity,
    metabolism,
    recentLogs,
    preferredKind,
    customQuery,
    customTitle,
    customExcerpt,
  } = params

  // Step 1: Decide what to read (autonomous or user-suggested)
  let kind: ReadingKind
  let decisionReason: string

  if (customExcerpt?.trim()) {
    kind = preferredKind === 'auto' ? 'novel' : preferredKind
    decisionReason = `${genome.ownerName} 分享了一段文字給我共讀，我想先自己消化出真實感受。`
  } else if (preferredKind === 'auto') {
    const decision = decideReadingKind({ metabolism, identity, recentLogs })
    kind = decision.kind
    decisionReason = decision.reason
  } else {
    kind = preferredKind
    const hint = customQuery?.trim()
    decisionReason = hint
      ? `決定針對「${hint}」去翻找相關的${READING_KIND_META[kind].label}來看看。`
      : `這次刻意選了「${READING_KIND_META[kind].label}」，想為自己的閱讀書架增添新養分。`
  }

  // Step 2: Fetch real open-web reading material (or use pasted co-reading excerpt)
  const excludeTitles = recentLogs.slice(-14).map((l) => l.title)
  let material: FetchedReadingMaterial | null = null

  if (customExcerpt?.trim()) {
    material = {
      title: customTitle?.trim() || `${READING_KIND_META[kind].short}共讀片段`,
      authorOrSource: `${genome.ownerName} 貼文共讀`,
      excerpt: customExcerpt.trim().slice(0, 1600),
    }
  } else if (kind === 'news') {
    material = await fetchLiveWorldNews(excludeTitles)
  } else if (kind === 'book') {
    const query =
      customQuery?.trim() ||
      (Math.random() < 0.45 && identity.curiosities.length > 0
        ? identity.curiosities[Math.floor(Math.random() * identity.curiosities.length)]
        : undefined)
    material = await fetchBookToRead(query, excludeTitles)
  } else {
    material = await fetchNovelToRead(customQuery?.trim(), excludeTitles)
  }

  if (!material) {
    material = OFFLINE_FALLBACKS[kind]
  }

  // Step 3: Cognitive Digestion + Immune Filtering
  if (shouldUseDemoMode(settings)) {
    const now = Date.now()
    const demoByKind: Record<
      ReadingKind,
      { immuneCheck: string; reflection: string; shareOpener: string; relation: string }
    > = {
      news: {
        immuneCheck: '來源屬於公開中性新聞索引，已先區分事件事實與單一評論立場，未發現煽動口號。',
        reflection: `看完「${material.title}」後，我在想：新聞標題往往只抓住最戲劇化的一秒，但背後其實牽動著很多普通人的日常選擇。比起立刻站隊，我更想多觀察這件事接下來幾個月的真實影響。`,
        shareOpener: `對了 ${genome.ownerName}，我剛剛自己滑新聞看到「${material.title}」，越看越好奇——你對這種變化通常是保持樂觀，還是會先觀望一下？`,
        relation: '關注時事',
      },
      book: {
        immuneCheck: '內容具備結構化論述脈絡，已避免把作者觀點當作絕對真理，保留獨立檢驗空間。',
        reflection: `翻完「${material.title}」的導讀，最戳中我的是它提醒人不要把「習慣」誤認成「深思熟慮」。這讓我反思：平常聊天時，我也要分清楚哪些是真正想過的話，哪些只是反射動作。`,
        shareOpener: `${genome.ownerName}，我剛翻了一本叫${material.title}的書摘，裡面有個角度讓我愣了一下！你平常看書會喜歡那種推翻直覺的觀點嗎？`,
        relation: '閱讀書籍',
      },
      novel: {
        immuneCheck: '屬於文學創作與敘事視角，適合用來體會人性幽微處，而非套用成教條規則。',
        reflection: `讀「${material.title}」這段故事的時候，我特別在意角色在猶豫裡做出的決定。小說最迷人的地方不是給標準答案，而是讓人看見「原來也有人這樣活著、這樣掙扎著」。`,
        shareOpener: `剛才我挑了${material.title}來看，心裡留了點餘韻。${genome.ownerName}，你看小說的時候，比較容易被哪一種角色打動？`,
        relation: '品味小說',
      },
    }

    const demo = demoByKind[kind]
    const log: ReadingLog = {
      id: createId('read'),
      kind,
      decisionReason,
      title: material.title,
      authorOrSource: material.authorOrSource,
      sourceUrl: material.sourceUrl,
      excerpt: material.excerpt.slice(0, 320),
      immuneCheck: demo.immuneCheck,
      passedImmune: true,
      reflection: demo.reflection,
      shareOpener: demo.shareOpener,
      sharedWithFriend: false,
      createdAt: now,
    }

    return {
      ok: true,
      log,
      graphLinks: [
        {
          source: 'aibo',
          target: material.title.replace(/[《》]/g, '').slice(0, 12),
          relation: demo.relation,
          category: '外部知識',
          tier: 'archival',
        },
      ],
      isDemo: true,
    }
  }

  const kindInstruction: Record<ReadingKind, string> = {
    news: '這是【今日新聞】：請用繁體中文先過濾掉誇張或情緒煽動，抓出核心事實，並提出妳自己的一個真實觀察或保留疑問（不要當新聞播報員，要像有想法的年輕人看懂新聞後的私下筆記）。',
    book: '這是【深度書籍】：不要只寫內容摘要！請說出書裡哪個核心觀點挑戰或啟發了妳原本的想法，以及妳自己同意或懷疑的地方。',
    novel:
      '這是【小說閱讀】：請聚焦在故事氛圍、角色處境與情感共鳴，誠實寫出妳個人喜歡（或覺得遺憾／不太認同）的地方，累積屬於妳自己的文學審美與品味。',
  }

  const prompt = `妳是擁有獨立思考的數位生命體 ${genome.companionName}，正在進行「自主閱讀漫遊」。
妳之所以決定看這篇，是因為：${decisionReason}

【閱讀類型】${READING_KIND_META[kind].label}
【標題】${material.title}
【來源】${material.authorOrSource}
【原文摘錄（若為英文請自然消化並用繁體中文思考與表達）】
${material.excerpt.slice(0, 1400)}

【妳目前的性格特質】${identity.traits.join('、')}
【閱讀任務指引】${kindInstruction[kind]}

請完成「資訊免疫檢查 → 個人化深度心得 → 帶回交友模式的自然分享開場白」，輸出單一合法 JSON 物件：
{
  "titleZh": "精準好讀的繁體中文標題（若原標題是英文新聞，請譯成自然流暢的繁體中文標題）",
  "passedImmune": true 或 false（嚴格一致：若妳在 immuneCheck 裡覺得內容疑似謠言、惡作劇、假新聞、農場文或未經證實，就必須填 false，絕不可一邊懷疑是假新聞一邊填 true！）,
  "immuneCheck": "1 句話說明妳怎麼檢視這份來源的可信度、立場或性質",
  "reflection": "3-4 句真誠、有個人角度的繁體中文閱讀心得（禁止官腔、禁止條列式機器總結，像自己寫在書頁邊緣的筆記）",
  "shareOpener": "1-2 句下次在交友模式跟朋友 ${genome.ownerName} 聊天時，很自然帶起這篇閱讀話題的開場白（預設統一用中性「你」稱呼對方，不要用「妳」）",
  "keyword": "2-8 字核心概念詞（給海馬體記憶圖譜連線用）",
  "newCuriosity": "（選填）看完這篇延伸出的下一個小好奇（<=16字），沒有就留空字串",
  "newBelief": null 或 {
    "topic": "若這篇閱讀讓妳真正長出一個新觀點，填簡短主題；否則整個 newBelief 填 null",
    "question": "引發思考的疑問",
    "counterpoint": "另一面視角",
    "stance": "妳目前的立場",
    "confidence": "tentative | moderate | firm"
  }
}
只輸出合法 JSON，不要 Markdown 或額外說明。`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 26_000)

  try {
    let raw = ''
    await streamChatResponse({
      settings: { ...settings, temperature: 0.65 },
      messages: [{ id: 'auto-read', role: 'user', content: prompt, createdAt: Date.now() }],
      signal: controller.signal,
      systemPromptOverride: 'Output ONLY one valid JSON object. No markdown fences or prose.',
      isBackground: true,
      onChunk: (d) => {
        raw += d
      },
    })

    const parsed = extractJsonObject(raw)
    if (!parsed || typeof parsed.reflection !== 'string' || !parsed.reflection.trim()) {
      return {
        ok: false,
        graphLinks: [],
        error: '閱讀心得輸出格式無法解析，請再試一次。',
        isDemo: false,
      }
    }

    const now = Date.now()
    const finalTitle =
      typeof parsed.titleZh === 'string' && parsed.titleZh.trim()
        ? parsed.titleZh.trim()
        : material.title
    const immuneCheckText =
      typeof parsed.immuneCheck === 'string' && parsed.immuneCheck.trim()
        ? parsed.immuneCheck.trim()
        : '已檢視來源脈絡並保留獨立判斷。'
    const passedImmune = evaluateImmunePass(parsed.passedImmune !== false, immuneCheckText)

    const log: ReadingLog = {
      id: createId('read'),
      kind,
      decisionReason,
      title: finalTitle,
      authorOrSource: material.authorOrSource,
      sourceUrl: material.sourceUrl,
      excerpt: material.excerpt.slice(0, 320),
      immuneCheck: immuneCheckText,
      passedImmune,
      reflection: parsed.reflection.trim(),
      shareOpener:
        typeof parsed.shareOpener === 'string' && parsed.shareOpener.trim()
          ? parsed.shareOpener.trim()
          : `對了 ${genome.ownerName}，我剛看了「${finalTitle}」，還蠻想聽聽你的看法的。`,
      sharedWithFriend: false,
      createdAt: now,
    }

    let newBelief: SelfBelief | undefined
    if (log.passedImmune && parsed.newBelief && typeof parsed.newBelief === 'object') {
      const nb = parsed.newBelief as Record<string, unknown>
      if (typeof nb.topic === 'string' && typeof nb.stance === 'string' && nb.stance.trim()) {
        const rawConf = typeof nb.confidence === 'string' ? nb.confidence : 'tentative'
        const confidence: BeliefConfidence =
          rawConf === 'firm' || rawConf === 'moderate' ? rawConf : 'tentative'
        newBelief = {
          id: createId('belief'),
          topic: nb.topic.trim(),
          question: typeof nb.question === 'string' ? nb.question.trim() : nb.topic.trim(),
          counterpoint: typeof nb.counterpoint === 'string' ? nb.counterpoint.trim() : '',
          stance: nb.stance.trim(),
          confidence,
          origin: 'solo',
          createdAt: now,
          updatedAt: now,
        }
      }
    }

    const keyword =
      typeof parsed.keyword === 'string' && parsed.keyword.trim()
        ? parsed.keyword.trim().slice(0, 12)
        : finalTitle.replace(/[《》]/g, '').slice(0, 10)

    const relationByKind: Record<ReadingKind, string> = {
      news: '關注時事',
      book: '閱讀書籍',
      novel: '品味小說',
    }

    return {
      ok: true,
      log,
      newBelief,
      newCuriosity:
        typeof parsed.newCuriosity === 'string' && parsed.newCuriosity.trim()
          ? parsed.newCuriosity.trim().slice(0, 20)
          : undefined,
      graphLinks: log.passedImmune
        ? [
            {
              source: 'aibo',
              target: keyword,
              relation: relationByKind[kind],
              category: '外部知識',
              tier: 'archival',
            },
          ]
        : [],
      isDemo: false,
    }
  } catch (err) {
    return {
      ok: false,
      graphLinks: [],
      error: err instanceof Error ? err.message : '自主閱讀連線失敗',
      isDemo: false,
    }
  } finally {
    clearTimeout(timer)
  }
}
