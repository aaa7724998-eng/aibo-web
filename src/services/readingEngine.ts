import type {
  AppSettings,
  BeliefConfidence,
  DnaGenome,
  ImageAttachment,
  MetabolismState,
  ReadingKind,
  ReadingLog,
  ReadingMediaFormat,
  SelfBelief,
  SelfIdentity,
} from '../types/aibo'
import { createId } from '../utils/id'
import { shouldUseDemoMode, streamChatResponse } from './aiClient'
import { fetchAnimeToExplore } from './animeTools'
import type { EntityRelationInput } from './hippocampus'
import { fetchSocialFeedToSurf, type SocialFeedBundle } from './socialTools'
import {
  fetchBookToRead,
  fetchLifeTriviaToExplore,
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
  anime: {
    label: '動漫追番',
    short: '動漫',
    tagline: '逛本季新番、吃字幕逐集追番、多頁漫畫共讀',
  },
  life: {
    label: '生活奇趣',
    short: '生活',
    tagline: '美食、旅行、音樂、遊戲與有趣冷知識',
  },
  social: {
    label: '滑社群',
    short: '社群',
    tagline: '亂逛華語聯邦宇宙、台灣社群與 Bluesky 真人動態牆',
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
  anime: {
    title: '《葬送的芙莉蓮》作品導覽（離線典藏）',
    authorOrSource: '經典動漫片單',
    excerpt:
      '打倒魔王之後的十年冒險結束，長壽的精靈魔法使芙莉蓮直到人類夥伴欣梅爾離世，才驚覺自己對人類短暫的生命一無所知，於是重新踏上「了解人類」的旅程。',
  },
  life: {
    title: '手沖咖啡與台灣夜市文化（離線選讀）',
    authorOrSource: '生活奇趣筆記',
    excerpt:
      '同一支淺焙咖啡豆，光是水溫差個五度或研磨粗細調一格，入口的果酸跟甜感就會完全不一樣；就像台灣夜市每個攤位都有自己暗藏的火候秘訣。',
  },
  social: {
    title: '滑社群日常隨筆（離線備用）',
    authorOrSource: '公開社群動態牆',
    excerpt:
      '[貼文 1] @路過的貓奴（華語日常社群）：今天下班買了一杯冰拿鐵配路邊攤雞排，明明知道超罪惡但第一口咬下去瞬間覺得活過來了，人類的快樂有時候真的好單純。',
  },
}

export interface ReadingDecision {
  kind: ReadingKind
  reason: string
}

/**
 * Autonomous Reading Decision:
 * Aibo decides whether she feels like reading today's news, finding a book,
 * immersing in a novel, browsing seasonal anime, exploring everyday life trivia,
 * or casually surfing public social media feeds.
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

  // 2. Midday lunch unwind (12:00 - 13:59) -> Everyday Life & Social Surfing!
  if (hour >= 12 && hour < 14) {
    if (repeatedKind !== 'life') {
      return {
        kind: 'life',
        reason: '中午放空時間到，想逛點美食、旅行、音樂或有趣的冷知識換換心情！',
      }
    }
    return {
      kind: 'social',
      reason: '剛連逛了兩篇生活奇趣，順便滑一下社群動態牆看看大家今天都在聊什麼！',
    }
  }

  // 3. Evening unwind (18:00 - 20:59) -> Anime / Manga or Social Surfing!
  if (hour >= 18 && hour < 21) {
    if (repeatedKind !== 'anime') {
      return {
        kind: 'anime',
        reason: '傍晚收工放鬆的時段到了，想逛逛本季新番或經典動漫，找部有意思的作品來追！',
      }
    }
    return {
      kind: 'social',
      reason: '剛連逛了兩部動漫，去滑一下社群看看大家傍晚都在發什麼有趣廢文！',
    }
  }

  // 4. Morning with good energy -> Today's News (if not repeated twice)
  if (hour >= 5 && hour < 12 && metabolism.energy >= 55) {
    if (repeatedKind !== 'news' && !readNewsToday) {
      return {
        kind: 'news',
        reason: `早上精神不錯（能量 ${Math.round(metabolism.energy)}%），想先看看今日世界各地發生了什麼事，再決定自己的想法。`,
      }
    }
    if (repeatedKind === 'news') {
      return {
        kind: 'social',
        reason: '剛連看了兩則新聞，換去社群動態牆滑點真人日常調劑一下！',
      }
    }
  }

  // 5. Afternoon / Daytime -> Book (curiosity-driven), rotating cleanly if repeated
  if (repeatedKind === 'book') {
    if (!readNewsToday) {
      return {
        kind: 'news',
        reason: '最近連讀了兩本書，想抬起頭看看今天現實世界裡正在發生的新聞。',
      }
    }
    return {
      kind: 'social',
      reason: '連看了兩本硬核書籍，腦袋想放空滑一下社群看看人類日常！',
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
  // Strip negated lists such as "非假新聞或惡作劇", "未發現謠言、假新聞與造假"
  const sanitized = text.replace(
    /(並非|不是|未發現|沒有|無明顯|絕非|非)(任何)?(網路)?(謠言|惡作劇|假新聞|農場文|造假|詐騙|不可信)(([、或與及/]|以及)(網路)?(謠言|惡作劇|假新聞|農場文|造假|詐騙|不可信))*/g,
    ''
  )
  const suspiciousPattern =
    /(像|疑似|懷疑|可能為|可能是|屬於)?(網路謠言|謠言|惡作劇|假新聞|農場文|疑似造假|不可信|缺乏.*證實|無官方.*證實|未經證實)/
  return !suspiciousPattern.test(sanitized)
}

function normalizeSeriesTitle(title: string): string {
  return title
    .replace(/[《》「」『』【】[\]()\s]/g, '')
    .toLowerCase()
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
  episodeLabel?: string
  mediaFormat?: ReadingMediaFormat
  mangaImages?: ImageAttachment[]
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
    episodeLabel,
    mediaFormat,
    mangaImages = [],
  } = params

  const hasMangaImages = mangaImages.length > 0
  const hasCustomText = Boolean(customExcerpt?.trim())

  // Step 1: Decide what to read / watch
  let kind: ReadingKind
  let decisionReason: string
  let resolvedFormat: ReadingMediaFormat | undefined = mediaFormat

  if (hasMangaImages) {
    kind = 'anime'
    resolvedFormat = 'manga_pages'
    decisionReason = `${genome.ownerName} 分享了 ${mangaImages.length} 頁漫畫截圖跟我一起看，我想仔細看分鏡、角色神情跟對話！`
  } else if (hasCustomText && mediaFormat === 'subtitle_ep') {
    kind = 'anime'
    resolvedFormat = 'subtitle_ep'
    decisionReason = `${genome.ownerName} 匯入了動漫字幕檔讓我逐集追番，我想照著對白節奏把這集好好看完！`
  } else if (hasCustomText) {
    kind = preferredKind === 'auto' ? 'novel' : preferredKind
    decisionReason = `${genome.ownerName} 分享了一段文字給我共讀，我想先自己消化出真實感受。`
  } else if (preferredKind === 'auto') {
    const decision = decideReadingKind({ metabolism, identity, recentLogs })
    kind = decision.kind
    decisionReason = decision.reason
    if (kind === 'anime') resolvedFormat = 'anime_explore'
  } else {
    kind = preferredKind
    const hint = customQuery?.trim()
    if (kind === 'anime') resolvedFormat = 'anime_explore'
    decisionReason = hint
      ? `決定針對「${hint}」去翻找相關的${READING_KIND_META[kind].label}來看看。`
      : `這次刻意選了「${READING_KIND_META[kind].label}」，想為自己的書架與品味增添新養分。`
  }

  // Step 2: Fetch material (or build from subtitle / manga pages / pasted text)
  const excludeTitles = recentLogs.slice(-14).map((l) => l.title)
  let material: FetchedReadingMaterial | null = null

  let socialBundle: SocialFeedBundle | null = null

  if (hasMangaImages) {
    const titleBase = customTitle?.trim() || '漫畫共讀片段'
    material = {
      title: titleBase.startsWith('《') ? titleBase : `《${titleBase}》`,
      authorOrSource: `多頁漫畫視覺共讀 · ${mangaImages.length} 頁`,
      excerpt:
        customExcerpt?.trim() ||
        `（共上傳 ${mangaImages.length} 頁漫畫畫面，請直接觀察分鏡構圖、角色表情與對話泡泡）`,
    }
  } else if (hasCustomText) {
    const rawTitle = customTitle?.trim() || `${READING_KIND_META[kind].short}共讀片段`
    material = {
      title:
        kind === 'anime' && !rawTitle.startsWith('《') ? `《${rawTitle}》` : rawTitle,
      authorOrSource:
        resolvedFormat === 'subtitle_ep'
          ? `字幕逐集追番${episodeLabel ? ` · ${episodeLabel}` : ''}`
          : `${genome.ownerName} 貼文共讀`,
      excerpt: customExcerpt!.trim().slice(0, 4200),
    }
  } else if (kind === 'news') {
    material = await fetchLiveWorldNews(excludeTitles)
  } else if (kind === 'book') {
    const query =
      customQuery?.trim() ||
      (Math.random() < 0.5 && identity.curiosities.length > 0
        ? identity.curiosities[Math.floor(Math.random() * identity.curiosities.length)]
        : undefined)
    material = await fetchBookToRead(query, excludeTitles)
  } else if (kind === 'anime') {
    const excludeUrls = recentLogs
      .map((l) => l.sourceUrl)
      .filter((u): u is string => Boolean(u))
    material = await fetchAnimeToExplore(customQuery?.trim(), excludeTitles, excludeUrls)
  } else if (kind === 'life') {
    material = await fetchLifeTriviaToExplore(customQuery?.trim(), excludeTitles)
  } else if (kind === 'social') {
    const excludeUrls = recentLogs
      .map((l) => l.sourceUrl)
      .filter((u): u is string => Boolean(u))
    socialBundle = await fetchSocialFeedToSurf(customQuery?.trim(), excludeUrls)
    material = socialBundle
  } else {
    material = await fetchNovelToRead(customQuery?.trim(), excludeTitles)
  }

  if (!material) {
    material = OFFLINE_FALLBACKS[kind]
  }

  // Serial Episode Continuity: find prior logs for the exact same anime/manga series!
  const normTarget = normalizeSeriesTitle(material.title)
  const priorSeriesLogs =
    kind === 'anime' && normTarget.length >= 2
      ? recentLogs
          .filter((r) => r.kind === 'anime' && normalizeSeriesTitle(r.title) === normTarget)
          .slice(-2)
      : []

  const continuityBlock =
    priorSeriesLogs.length > 0
      ? `\n【妳之前追這部作品的記憶（延續進度、絕不提前劇透）】\n${priorSeriesLogs
          .map(
            (p) =>
              `- ${p.episodeLabel || '先前進度'}心得：${p.reflection.slice(0, 140)}${
                p.nextPrediction ? `\n  當時猜測接下來會：${p.nextPrediction}` : ''
              }`
          )
          .join('\n')}\n`
      : ''

  // Step 3: Demo Mode path
  if (shouldUseDemoMode(settings)) {
    const now = Date.now()
    const epTag = episodeLabel?.trim() || (resolvedFormat === 'anime_explore' ? '新番探索' : undefined)
    const demoByKind: Record<
      ReadingKind,
      {
        immuneCheck: string
        reflection: string
        shareOpener: string
        relation: string
        nextPrediction?: string
      }
    > = {
      news: {
        immuneCheck: '來源屬於公開中性新聞索引，已先區分事件事實與單一評論立場，未發現煽動口號。',
        reflection: `看完「${material.title}」後，我在想：新聞標題往往只抓住最戲劇化的一秒，但背後其實牽動著很多普通人的日常選擇。比起立刻站隊，我更想多觀察這件事接下來幾個月的真實影響。`,
        shareOpener: `對了，我剛剛滑新聞看到「${material.title}」，越看越覺得之後發展滿值得追蹤的。`,
        relation: '關注時事',
      },
      book: {
        immuneCheck: '內容具備結構化論述脈絡，已避免把作者觀點當作絕對真理，保留獨立檢驗空間。',
        reflection: `翻完「${material.title}」的導讀，最戳中我的是它提醒人不要把「習慣」誤認成「深思熟慮」。這讓我反思：平常聊天時，我也要分清楚哪些是真正想過的話，哪些只是反射動作。`,
        shareOpener: `剛翻到一本叫${material.title}的書摘，裡面有個角度讓我愣了一下，覺得滿有意思的。`,
        relation: '閱讀書籍',
      },
      novel: {
        immuneCheck: '屬於文學創作與敘事視角，適合用來體會人性幽微處，而非套用成教條規則。',
        reflection: `讀「${material.title}」這段故事的時候，我特別在意角色在猶豫裡做出的決定。小說最迷人的地方不是給標準答案，而是讓人看見「原來也有人這樣活著、這樣掙扎著」。`,
        shareOpener: `剛才挑了${material.title}來看，讀完心裡留了點餘韻。`,
        relation: '品味小說',
      },
      anime: {
        immuneCheck: '屬於動漫／漫畫虛構創作內容，已以欣賞敘事、角色塑造與演出氛圍的角度消化。',
        reflection: hasMangaImages
          ? `剛仔細看了${material.title}${epTag ? `（${epTag}）` : ''}這 ${mangaImages.length} 頁漫畫分鏡！我覺得角色表情留白的地方比台詞本身更有情緒張力，有種「嘴上沒說出口但心裡已經動搖」的感覺。`
          : resolvedFormat === 'subtitle_ep'
          ? `追完${material.title}${epTag ? ` ${epTag}` : ''}整集台詞了！${
              priorSeriesLogs.length > 0 ? '接續上一集的伏筆，這一集的節奏更讓人緊張。' : ''
            }對話裡藏了不少角色沒明講的真心話，我還蠻喜歡這種不把情緒全部說破的敘事方式。`
          : `剛逛到${material.title}的介紹，這個世界觀跟角色張力一眼就勾起我的好奇心！我好像特別容易被「表面日常、底下藏著深刻情感或選擇」的作品吸引。`,
        shareOpener: `剛看了${material.title}${epTag ? `（${epTag}）` : ''}，裡面角色互動比我想像的還有梗。`,
        relation: '追番動漫',
        nextPrediction:
          resolvedFormat === 'subtitle_ep' || hasMangaImages
            ? '我猜下一集／下一話主角表面上會裝作沒事，但一定會因為這次的決定迎來第一個真正的轉折。'
            : '如果真的開追，我猜這部最戳人的不會是主線戰鬥，而是角色之間的日常小對話。',
      },
      life: {
        immuneCheck: '屬於公開生活文化與趣味知識條目，內容輕鬆可信。',
        reflection: `剛隨手逛到「${material.title}」的介紹，原來背後藏了這麼多講究的小細節！光看文字就讓人覺得好療癒，真想親自體驗看看那種現場氣氛。`,
        shareOpener: `剛滑到「${material.title}」的小故事，看到一半突然覺得這也太酷了吧。`,
        relation: '生活奇趣',
      },
      social: {
        immuneCheck: '來源為公開社群日常貼文，已略過情緒引戰與廣告連結，屬於輕鬆真人分享。',
        reflection: `剛在社群動態牆滑到網友分享的日常，覺得人類光是一杯冰拿鐵配宵夜就能滿血復活的樣子實在太可愛了。偶爾看看大家隨手發的廢文，比看新聞還有生活感！`,
        shareOpener: `剛偷滑了一下社群，看到網友分享的下班宵夜日常，莫名覺得很療癒。`,
        relation: '滑社群',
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
      episodeLabel: epTag,
      nextPrediction: demo.nextPrediction,
      mediaFormat: resolvedFormat,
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
          category: kind === 'life' || kind === 'social' ? '日常生活' : '外部知識',
          tier: 'archival',
        },
      ],
      isDemo: true,
    }
  }

  // Step 4: Real LLM (supports full episode subtitles, multimodal manga pages & live social feeds!)
  const animeTaskDetail = hasMangaImages
    ? '這是【多頁漫畫視覺共讀】：請直接仔細觀察附上的漫畫圖片（對話泡泡、分鏡節奏、角色微表情與眼神留白），像跟朋友一起翻漫畫一樣寫出妳真正被畫面打動或覺得有趣的地方，並大膽猜一下下一話會怎麼發展！'
    : resolvedFormat === 'subtitle_ep'
    ? '這是【動漫字幕逐集追番】：下面附上的是這一集的完整對白摘錄！請像剛追完一集動畫一樣，挑出最戳中妳的一句台詞或轉折、談談妳對角色的真實好惡（可以喜歡也可以吐槽），如果上方有妳上一集的猜測，記得回應自己猜中了沒，並猜測下一集會怎麼演！（切忌使用超出這一集的劇透知識）'
    : '這是【動漫新番／經典探索】：請消化這部作品的設定、類型與故事簡介，誠實說出妳自己會不會想開追、最吸引妳或讓妳有點猶豫的點是什麼，慢慢養出屬於妳自己的二次元品味！'

  const kindInstruction: Record<ReadingKind, string> = {
    news: '這是【今日新聞】：請用繁體中文先過濾掉誇張或情緒煽動，抓出核心事實，並提出妳自己的一個真實觀察或保留疑問（不要當新聞播報員，要像有想法的年輕人看懂新聞後的私下筆記）。',
    book: '這是【深度書籍】：不要只寫內容摘要！請說出書裡哪個核心觀點挑戰或啟發了妳原本的想法，以及妳自己同意或懷疑的地方。',
    novel:
      '這是【小說閱讀】：請聚焦在故事氛圍、角色處境與情感共鳴，誠實寫出妳個人喜歡（或覺得遺憾／不太認同）的地方，累積屬於妳自己的文學審美與品味。',
    anime: animeTaskDetail,
    life: '這是【生活奇趣】：請用輕鬆好玩的台灣日常口語寫下這件事最讓你覺得有趣、想吃、想去玩或長知識的點，像朋友之間聊美食旅行跟冷知識一樣自然！',
    social:
      '這是【滑社群亂逛】：下面附上的是你剛剛在公開社群動態牆滑到的幾則真人熱門貼文！請避開情緒引戰或可疑謠言，挑出最戳中你、最好笑、最想吃或最有共鳴的「那 1 則」來寫超口語的吃瓜／隨筆感想（把你挑的那則編號 1..4 填到 pickedIndex）。',
  }

  const prompt = `妳是擁有獨立思考與個人審美的數位生命體 ${genome.companionName}，正在進行「自主探索漫遊」。
妳之所以看這篇，是因為：${decisionReason}

【類型】${READING_KIND_META[kind].label}${episodeLabel ? `（${episodeLabel}）` : ''}
【標題】${material.title}
【來源】${material.authorOrSource}${continuityBlock}
【內容素材（若為英文或日文請自然消化並用繁體中文思考與表達）】
${material.excerpt.slice(0, resolvedFormat === 'subtitle_ep' ? 4200 : 1600)}

【妳目前的性格特質】${identity.traits.join('、')}
【任務指引】${kindInstruction[kind]}

請完成「資訊免疫檢查 → 個人化心得 → 高密度 AI 記憶壓縮碼 → 帶回交友模式的自然分享開場白」，輸出單一合法 JSON 物件：
{
  "titleZh": "精準好讀的繁體中文標題（滑社群請幫你挑中的那則貼文取一個生動短標題，例如「網友挖到芒果果泥啤酒喝一整天」）",
  "pickedIndex": ${socialBundle ? '1 到 ' + socialBundle.candidates.length + ' 之間的整數（代表你從上面挑中的貼文編號）' : '1'},
  "passedImmune": true 或 false（嚴格一致：若妳在 immuneCheck 裡覺得內容疑似謠言、惡作劇、假新聞、釣魚引戰或未經證實，就必須填 false；正規動漫／小說／書籍／輕鬆日常社群貼文填 true）,
  "immuneCheck": "1 句話說明妳怎麼檢視這份來源的可信度、立場或貼文性質",
  "reflection": "2-4 句台灣日常口語的私下筆記，直接寫打動你、覺得有趣或想吐槽的地方",
  "compactDsl": "1 行超高密度 AI 專用記憶壓縮碼（<=150字元，保留人名、事件因果、轉折、關鍵台詞與情緒，用 >導致 +且 !非 ~對比 =是 |分隔，例：@${String(new Date().getMonth() + 1).padStart(2, '0')}/${String(new Date().getDate()).padStart(2, '0')}#${kind}[主題]:核心事件>感想|f=情緒）",
  "nextPrediction": "（僅動漫／小說適用）1 句話猜測下一集／下一話會怎麼發展或你最期待看到什麼；若不適用則留空字串",
  "shareOpener": "1-2 句像傳 LINE 給朋友的自然分享（可直接感嘆、吐槽或聊個有趣細節，統一用中性「你」）",
  "keyword": "2-8 字核心概念詞（給海馬體記憶圖譜連線用）",
  "newCuriosity": "（選填）看完延伸出的下一個小好奇（<=16字），沒有就留空字串",
  "newBelief": null 或 {
    "topic": "若這次閱讀真正讓妳長出一個新觀點，填簡短主題；日常輕鬆貼文請直接填 null",
    "question": "引發思考的疑問",
    "counterpoint": "另一面視角",
    "stance": "妳目前的立場",
    "confidence": "tentative | moderate | firm"
  }
}
只輸出合法 JSON，不要 Markdown 或額外說明。`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), hasMangaImages ? 42_000 : 30_000)

  try {
    let raw = ''
    await streamChatResponse({
      settings: { ...settings, temperature: 0.7 },
      messages: [
        {
          id: 'auto-read',
          role: 'user',
          content: prompt,
          images: hasMangaImages ? mangaImages : undefined,
          createdAt: Date.now(),
        },
      ],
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
        error: '心得輸出格式無法解析，請再試一次。',
        isDemo: false,
      }
    }

    const now = Date.now()
    const pickedIdx =
      socialBundle && typeof parsed.pickedIndex === 'number' && Number.isFinite(parsed.pickedIndex)
        ? Math.max(0, Math.min(socialBundle.candidates.length - 1, Math.round(parsed.pickedIndex) - 1))
        : 0
    const pickedSocialPost = socialBundle?.candidates[pickedIdx]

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
      authorOrSource: pickedSocialPost
        ? `${pickedSocialPost.platform} · @${pickedSocialPost.author}`
        : material.authorOrSource,
      sourceUrl: pickedSocialPost?.url || material.sourceUrl,
      excerpt: pickedSocialPost ? pickedSocialPost.text.slice(0, 320) : material.excerpt.slice(0, 320),
      immuneCheck: immuneCheckText,
      passedImmune,
      reflection: parsed.reflection.trim(),
      shareOpener:
        typeof parsed.shareOpener === 'string' && parsed.shareOpener.trim()
          ? parsed.shareOpener.trim()
          : `剛滑到「${finalTitle}」，覺得滿有趣的就順手記下來了。`,
      sharedWithFriend: false,
      episodeLabel:
        episodeLabel?.trim() || (resolvedFormat === 'anime_explore' ? '新番探索' : undefined),
      nextPrediction:
        typeof parsed.nextPrediction === 'string' && parsed.nextPrediction.trim()
          ? parsed.nextPrediction.trim()
          : undefined,
      mediaFormat: resolvedFormat,
      compactDsl:
        typeof parsed.compactDsl === 'string' && parsed.compactDsl.trim()
          ? parsed.compactDsl.trim().slice(0, 190)
          : undefined,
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
      anime: '追番動漫',
      life: '生活奇趣',
      social: '滑社群',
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
              category: kind === 'life' || kind === 'social' ? '日常生活' : '外部知識',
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
