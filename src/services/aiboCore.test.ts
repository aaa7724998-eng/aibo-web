import { describe, expect, it } from 'vitest'
import { createInitialGraph, DEFAULT_GENOME, INITIAL_METABOLISM } from '../config/defaultGenome'
import { splitThoughtAndSpeech } from './aiClient'
import { validateDnaGenome } from './dnaValidator'
import {
  decayMemory,
  importLegacyAiboGraph,
  queryMemories,
  upsertEntityLinks,
} from './hippocampus'
import { recoverMetabolism, updateMetabolismAfterTurn } from './metabolism'
import { exportAlpacaRlhfDataset } from './storage'

describe('DNA Genome Validator (Data-Driven Code Shield)', () => {
  it('accepts valid genome and strips duplicate headers', () => {
    const res = validateDnaGenome(
      {
        version: 2,
        systemPrompt:
          '我的存在設定（SYSTEM_PROMPT）是：\n我的存在設定（SYSTEM_PROMPT）是：\n妳是專屬於主人 cris 的溫柔伴侶少女 Aibo，會細膩傾聽並陪伴主人度過每一天。',
        autonomousPulseIntervalMs: 600_000,
        proactiveActionChance: 0.4,
      },
      DEFAULT_GENOME
    )
    expect(res.ok).toBe(true)
    expect(res.sanitized?.systemPrompt.startsWith('我的存在設定')).toBe(false)
    expect(res.sanitized?.version).toBe(2)
  })

  it('rejects out-of-range physiological parameters', () => {
    const res = validateDnaGenome(
      {
        autonomousPulseIntervalMs: 10_000,
        proactiveActionChance: 0.99,
      },
      DEFAULT_GENOME
    )
    expect(res.ok).toBe(false)
    expect(res.errors.length).toBeGreaterThanOrEqual(2)
  })
})

describe('Hippocampus Graph RAG & Legacy Import', () => {
  it('filters noise concepts and retrieves linked nodes via spreading activation', () => {
    const g0 = createInitialGraph()
    const g1 = upsertEntityLinks(
      g0,
      [
        { source: 'user', target: '京都咖啡', relation: '喜歡', category: '日常生活', tier: 'archival' },
        { source: '京都咖啡', target: '手沖豆', relation: '包含', category: '日常生活', tier: 'archival' },
        { source: 'aibo', target: '未找到相關搜尋結果', relation: '遇到', category: '外部知識' },
      ],
      '聊到了京都咖啡與手沖豆'
    )

    expect(g1.nodes.some((n) => n.label.includes('未找到'))).toBe(false)
    const rag = queryMemories(g1, '我明天想去喝京都咖啡', 5)
    expect(rag.nodes.some((n) => n.label === '京都咖啡')).toBe(true)
    expect(rag.nodes.some((n) => n.label === '手沖豆')).toBe(true)
  })

  it('preserves origin & core nodes during decay while decaying archival edges', () => {
    const g0 = createInitialGraph()
    const g1 = decayMemory(g0)
    expect(g1.nodes.some((n) => n.id === 'user')).toBe(true)
    expect(g1.nodes.some((n) => n.id === 'aibo')).toBe(true)
  })

  it('imports legacy Desktop Aibo NEURAL_STORAGE_LONG.json cleanly', () => {
    const imported = importLegacyAiboGraph({
      nodes: [
        { id: 'user', label: '使用者', weight: 200, type: 'origin', category: '身分核心' },
        { id: '音樂', label: '音樂', weight: 30, type: 'entity', category: '情感連結' },
        { id: '未找到相關搜尋結果', label: '未找到相關搜尋結果', weight: 9, type: 'entity' },
      ],
      edges: [{ id: 'user-音樂-喜歡', source: 'user', target: '音樂', label: '喜歡', weight: 15 }],
    })
    expect(imported).not.toBeNull()
    expect(imported?.nodes.length).toBe(2)
    expect(imported?.edges.length).toBe(1)
  })
})

describe('Metabolism, Thought Parsing & RLHF Export', () => {
  it('updates energy and valence after a turn and recovers over idle time', () => {
    const after = updateMetabolismAfterTurn(INITIAL_METABOLISM, '謝謝你，今天覺得很棒！', '不客氣，我也好開心！', 1000)
    expect(after.valence).toBeGreaterThan(INITIAL_METABOLISM.valence)
    expect(after.energy).toBeLessThan(INITIAL_METABOLISM.energy)

    const recovered = recoverMetabolism(after, 1000 + 20 * 60_000)
    expect(recovered.energy).toBeGreaterThan(after.energy)
  })

  it('splits [THOUGHT] blocks cleanly and handles unclosed [THOUGHT] tags safely', () => {
    const parsed = splitThoughtAndSpeech('[THOUGHT] 先接住情緒 [/THOUGHT]\n辛苦你囉！')
    expect(parsed.thought).toBe('先接住情緒')
    expect(parsed.speech).toBe('辛苦你囉！')

    const unclosed = splitThoughtAndSpeech('[THOUGHT] 看到主人好開心\n\n早安呀，cris！')
    expect(unclosed.thought).toBe('看到主人好開心')
    expect(unclosed.speech).toBe('早安呀，cris！')

    const singleParaUnclosed = splitThoughtAndSpeech('[THOUGHT] 早安呀，cris！')
    expect(singleParaUnclosed.speech).toBe('早安呀，cris！')
    expect(singleParaUnclosed.speech).not.toContain('[THOUGHT]')

    const dataset = exportAlpacaRlhfDataset(
      [
        { id: 'u1', role: 'user', content: '今天好累', createdAt: 1 },
        {
          id: 'a1',
          role: 'assistant',
          content: '辛苦你囉！',
          thought: '先接住情緒',
          createdAt: 2,
          rating: { status: 'good', updatedAt: 3 },
        },
      ],
      DEFAULT_GENOME
    )
    expect(dataset).toHaveLength(1)
    expect(dataset[0].rating).toBe('滿意')
    expect(dataset[0].output).toContain('[THOUGHT]')
  })
})

describe('Independent Thinking Cultivation & Acquaintance Stages', () => {
  it('progresses acquaintance stages organically by mutual turns', async () => {
    const { deriveAcquaintanceStage, DEFAULT_GENOME: genome, createInitialIdentity } = await import(
      '../config/defaultGenome'
    )
    const { DEFAULT_SETTINGS } = await import('../config/providers')
    const { runSoloCultivation, runSoloReflection } = await import('./cultivationEngine')

    expect(deriveAcquaintanceStage(0)).toBe('stranger')
    expect(deriveAcquaintanceStage(5)).toBe('getting_to_know')
    expect(deriveAcquaintanceStage(15)).toBe('familiar')
    expect(deriveAcquaintanceStage(30)).toBe('close_friend')

    const solo = await runSoloCultivation({
      settings: DEFAULT_SETTINGS,
      genome,
      identity: createInitialIdentity(),
      existingBeliefs: [],
      topic: '獨立思考與友誼的關係',
    })
    expect(solo.ok).toBe(true)
    expect(solo.belief?.stance.length).toBeGreaterThan(10)

    const reflect = await runSoloReflection({
      settings: DEFAULT_SETTINGS,
      genome,
      identity: createInitialIdentity(),
      recentMessages: [
        { id: '1', role: 'user', content: '你覺得朋友要完全意見一致嗎？', createdAt: 1 },
        { id: '2', role: 'assistant', content: '我覺得能誠實表達不同看法更重要。', createdAt: 2 },
      ],
    })
    expect(reflect.ok).toBe(true)
    expect(reflect.record?.sycophancyCheck).toBeTruthy()
  })
})

describe('Autonomous Reading Engine (News / Books / Novels)', () => {
  it('chooses news in morning, book in afternoon, novel at night/low energy, and avoids repetition', async () => {
    const { createInitialIdentity, INITIAL_METABOLISM: baseMeta } = await import(
      '../config/defaultGenome'
    )
    const { decideReadingKind } = await import('./readingEngine')
    const identity = createInitialIdentity()

    const morning = decideReadingKind({
      metabolism: { ...baseMeta, energy: 85, valence: 0.2 },
      identity,
      recentLogs: [],
      now: new Date(2026, 10, 29, 9, 0, 0),
    })
    expect(morning.kind).toBe('news')

    const afternoon = decideReadingKind({
      metabolism: { ...baseMeta, energy: 75, valence: 0.1 },
      identity,
      recentLogs: [],
      now: new Date(2026, 10, 29, 15, 0, 0),
    })
    expect(afternoon.kind).toBe('book')

    const lateNight = decideReadingKind({
      metabolism: { ...baseMeta, energy: 70, valence: 0.1 },
      identity,
      recentLogs: [],
      now: new Date(2026, 10, 29, 23, 0, 0),
    })
    expect(lateNight.kind).toBe('novel')

    const lowEnergyDay = decideReadingKind({
      metabolism: { ...baseMeta, energy: 30, valence: 0.0 },
      identity,
      recentLogs: [],
      now: new Date(2026, 10, 29, 10, 0, 0),
    })
    expect(lowEnergyDay.kind).toBe('novel')

    const fakeNovelLog = {
      id: 'r1',
      kind: 'novel' as const,
      decisionReason: 'test',
      title: '《小王子》',
      authorOrSource: '經典文學',
      excerpt: 'excerpt',
      immuneCheck: 'ok',
      passedImmune: true,
      reflection: 'nice',
      shareOpener: 'hi',
      sharedWithFriend: false,
      createdAt: Date.now(),
    }
    const antiRepeat = decideReadingKind({
      metabolism: { ...baseMeta, energy: 35, valence: 0.0 },
      identity,
      recentLogs: [fakeNovelLog, { ...fakeNovelLog, id: 'r2' }],
      now: new Date(2026, 10, 29, 23, 0, 0),
    })
    expect(antiRepeat.kind).toBe('book')
  })

  it('runs co-reading reflection cleanly in Demo mode with immune check and share opener', async () => {
    const { DEFAULT_GENOME: genome, createInitialIdentity, INITIAL_METABOLISM: meta } =
      await import('../config/defaultGenome')
    const { DEFAULT_SETTINGS } = await import('../config/providers')
    const { runAutonomousReading } = await import('./readingEngine')

    const res = await runAutonomousReading({
      settings: DEFAULT_SETTINGS,
      genome,
      identity: createInitialIdentity(),
      metabolism: meta,
      recentLogs: [],
      preferredKind: 'novel',
      customTitle: '《銀河鐵道之夜》',
      customExcerpt: '喬邦尼看著窗外像碎鑽一樣的銀河，心想什麼才是真正的幸福。',
    })

    expect(res.ok).toBe(true)
    expect(res.log?.kind).toBe('novel')
    expect(res.log?.title).toBe('《銀河鐵道之夜》')
    expect(res.log?.passedImmune).toBe(true)
    expect(res.log?.reflection.length).toBeGreaterThan(15)
    expect(res.log?.shareOpener.length).toBeGreaterThan(10)
    expect(res.graphLinks.length).toBeGreaterThan(0)
  })

  it('prevents immuneCheck / passedImmune contradiction when flagging hoaxes or rumors', async () => {
    const { evaluateImmunePass } = await import('./readingEngine')
    expect(
      evaluateImmunePass(
        true,
        '這則新聞看起來像網路謠言或惡作劇，缺乏官方公告與主流媒體證實。'
      )
    ).toBe(false)
    expect(
      evaluateImmunePass(true, '來源屬於維基百科中性客觀條目，未發現假新聞或惡意煽動。')
    ).toBe(true)
    expect(
      evaluateImmunePass(
        true,
        '來源為 AniList 本季熱門新番資訊與串流平台官方簡介，確認是正規動畫續作，非假新聞或惡作劇。'
      )
    ).toBe(true)
    expect(evaluateImmunePass(false, '來源可信')).toBe(false)
  })

  it('parses SRT and ASS anime subtitles cleanly and runs episode-by-episode Demo tracking', async () => {
    const { parseSubtitleFile } = await import('./animeTools')
    const { decideReadingKind, runAutonomousReading } = await import('./readingEngine')
    const { DEFAULT_GENOME: genome, createInitialIdentity, INITIAL_METABOLISM: meta } =
      await import('../config/defaultGenome')
    const { DEFAULT_SETTINGS } = await import('../config/providers')

    const srt = `1
00:00:01,000 --> 00:00:04,000
<i>十年真的只是一瞬間啊。</i>

2
00:00:05,000 --> 00:00:08,500
為什麼我沒有更早去了解他呢？`
    const parsedSrt = parseSubtitleFile(srt, '[Sub] 葬送的芙莉蓮 - 01 [1080p].srt')
    expect(parsedSrt.guessedSeries).toBe('葬送的芙莉蓮')
    expect(parsedSrt.guessedEpisode).toBe('第 1 集')
    expect(parsedSrt.lineCount).toBe(2)
    expect(parsedSrt.dialogue).toContain('十年真的只是一瞬間啊。')
    expect(parsedSrt.dialogue).not.toContain('<i>')

    const ass = `[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:10.00,0:00:13.00,Default,,0,0,0,,{\\an8}我們再去看看半世紀流星雨吧！`
    const parsedAss = parseSubtitleFile(ass, 'Frieren.S01E02.CHT.ass')
    expect(parsedAss.guessedEpisode).toBe('第 2 集')
    expect(parsedAss.dialogue).toBe('我們再去看看半世紀流星雨吧！')

    const evening = decideReadingKind({
      metabolism: { ...meta, energy: 70, valence: 0.2 },
      identity: createInitialIdentity(),
      recentLogs: [],
      now: new Date(2026, 10, 29, 19, 30, 0),
    })
    expect(evening.kind).toBe('anime')

    const ep1 = await runAutonomousReading({
      settings: DEFAULT_SETTINGS,
      genome,
      identity: createInitialIdentity(),
      metabolism: meta,
      recentLogs: [],
      preferredKind: 'anime',
      customTitle: '葬送的芙莉蓮',
      episodeLabel: '第 1 集',
      customExcerpt: parsedSrt.dialogue,
      mediaFormat: 'subtitle_ep',
    })
    expect(ep1.ok).toBe(true)
    expect(ep1.log?.kind).toBe('anime')
    expect(ep1.log?.episodeLabel).toBe('第 1 集')
    expect(ep1.log?.nextPrediction).toBeTruthy()
  })

  it('recalls older passed anime/reading memories by keyword while filtering out unverified hoaxes', async () => {
    const { recallRelevantReadings } = await import('./agentHarness')
    const makeLog = (
      id: string,
      kind: 'news' | 'book' | 'novel' | 'anime',
      title: string,
      reflection: string,
      passedImmune = true
    ) => ({
      id,
      kind,
      decisionReason: 'auto',
      title,
      authorOrSource: 'test',
      excerpt: 'excerpt',
      immuneCheck: passedImmune ? 'ok' : '疑似謠言',
      passedImmune,
      reflection,
      shareOpener: 'hi',
      sharedWithFriend: false,
      episodeLabel: kind === 'anime' ? '第 1 集' : undefined,
      createdAt: Number(id.replace(/\D/g, '')) || 1,
    })

    const logs = [
      makeLog('r1', 'anime', '《葬送的芙莉蓮》', '欣梅爾過世後芙莉蓮開始踏上了解人類的旅程，超戳心。', true),
      makeLog('r2', 'news', '黃仁勳惡作劇假新聞', '這則看起來完全像惡作劇謠言。', false),
      makeLog('r3', 'book', '《原子習慣》', '每天進步 1% 的複利效應。', true),
      makeLog('r4', 'novel', '《小王子》', '馴養意味著建立連結。', true),
      makeLog('r5', 'book', '《心流》', '全神貫注在挑戰與能力平衡點。', true),
    ]

    const res = recallRelevantReadings(logs, '你還記得以前看過的芙莉蓮嗎？欣梅爾那段好感人', 3, 3)
    expect(res.recent.map((r) => r.id)).toEqual(['r3', 'r4', 'r5'])
    expect(res.recalled.map((r) => r.id)).toContain('r1')

    const hoaxQuery = recallRelevantReadings(logs, '你記得黃仁勳那個新聞嗎？', 3, 3)
    expect(hoaxQuery.recalled.some((r) => r.id === 'r2')).toBe(false)
  })

  it('encodes and recalls high-density AI-native episodic DSL memories across 20+ entries', async () => {
    const {
      computeCompressionStats,
      encodeFallbackDsl,
      recallEpisodicMemories,
      sanitizeDslLine,
    } = await import('./memoryCodec')

    const dsl = encodeFallbackDsl({
      kind: 'chat',
      subject: '京都咖啡旅行',
      body: 'cris 說下個月想去京都喝手沖淺焙豆，還要去鴨川散步看夕陽。',
      timestamp: new Date(2026, 10, 29).getTime(),
    })
    expect(dsl.startsWith('@11/29#chat[京都咖啡旅行]:')).toBe(true)
    expect(sanitizeDslLine('cris:likes_pour_over', 'chat', '咖啡', new Date(2026, 10, 29).getTime())).toContain(
      '@11/29#chat[咖啡]:'
    )
    expect(
      sanitizeDslLine('@today#chat[自由定義]:cris:free', 'chat', '自由', new Date(2026, 10, 29).getTime())
    ).toBe('@11/29#chat[自由定義]:cris:free')
    expect(
      sanitizeDslLine(
        '@01/11#anime[魔法少女小圓:01-12]:dark_truth',
        'anime',
        '小圓',
        new Date(2026, 10, 29).getTime()
      )
    ).toBe('@11/29#anime[魔法少女小圓:01-12]:dark_truth')

    const episodes = Array.from({ length: 18 }, (_, i) => ({
      id: `ep-${i}`,
      kind: 'chat' as const,
      dsl:
        i === 1
          ? '@11/02#chat[京都旅行]:cris:plan_kyoto+pour_over_coffee+kamogawa_sunset|f=excited'
          : `@11/${String(i + 1).padStart(2, '0')}#chat[日常${i}]:routine_talk_${i}|f=calm`,
      keywords: i === 1 ? ['京都', '手沖', '鴨川', '咖啡'] : [`日常${i}`],
      sourceChars: 180,
      salience: i === 1 ? 9 : 4,
      createdAt: i + 1,
    }))

    const recall = recallEpisodicMemories(episodes, '我下週真的要去京都鴨川喝手沖咖啡了！', 10, 10)
    expect(recall.recent).toHaveLength(10)
    expect(recall.recalled.some((e) => e.id === 'ep-1')).toBe(true)

    const stats = computeCompressionStats(episodes)
    expect(stats.count).toBe(18)
    expect(stats.savedPercent).toBeGreaterThan(40)
  })

  it('recalls semantically similar memories by vector cosine similarity even with zero keyword overlap', async () => {
    const { cosineSimilarity, normalizeVector } = await import('./vectorMemory')
    const { recallEpisodicMemories } = await import('./memoryCodec')

    const vCoffee = normalizeVector([0.9, 0.4, 0.1, 0.0])
    const vQuery = normalizeVector([0.88, 0.45, 0.08, 0.0])
    const vUnrelated = normalizeVector([0.0, 0.0, 0.1, 0.99])

    expect(cosineSimilarity(vCoffee, vQuery)).toBeGreaterThan(0.98)
    expect(cosineSimilarity(vCoffee, vUnrelated)).toBeLessThan(0.15)

    const episodes = [
      {
        id: 'ep-kyoto',
        kind: 'chat' as const,
        dsl: '@11/01#chat[京都手沖]:cris:kyoto_pour_over_coffee|f=warm',
        keywords: ['京都', '手沖', '咖啡'],
        embedding: vCoffee,
        embeddingModel: 'gemini:gemini-embedding-001',
        salience: 8,
        createdAt: 1,
      },
      {
        id: 'ep-mismatch-model',
        kind: 'chat' as const,
        dsl: '@11/02#chat[其他空間]:different_model_vector',
        keywords: ['其他'],
        embedding: vQuery,
        embeddingModel: 'openai:text-embedding-3-small',
        salience: 8,
        createdAt: 2,
      },
      ...Array.from({ length: 10 }, (_, idx) => ({
        id: `ep-recent-${idx}`,
        kind: 'chat' as const,
        dsl: `@11/${10 + idx}#chat[近況${idx}]:recent_${idx}`,
        keywords: [`近況${idx}`],
        embedding: vUnrelated,
        embeddingModel: 'gemini:gemini-embedding-001',
        salience: 4,
        createdAt: 10 + idx,
      })),
    ]

    // Query has ZERO overlapping keywords with "京都手沖", yet vector similarity recalls ep-kyoto!
    const res = recallEpisodicMemories(
      episodes,
      '想找個安靜的河邊配熱飲放空',
      10,
      5,
      { vector: vQuery, model: 'gemini:gemini-embedding-001' }
    )
    expect(res.recalled.some((e) => e.id === 'ep-kyoto')).toBe(true)
    expect(res.recalled.some((e) => e.id === 'ep-mismatch-model')).toBe(false)
    expect(res.vectorMatches).toBe(1)
  })

  it('deduplicates GitHub Actions cloud diary entries by id and sourceUrl', async () => {
    const { filterNewCloudEntries } = await import('./cloudDiary')
    const base = {
      kind: 'anime' as const,
      decisionReason: '[雲端自主排程] 傍晚逛新番',
      authorOrSource: 'AniList',
      excerpt: 'excerpt',
      immuneCheck: 'ok',
      passedImmune: true,
      reflection: '好看',
      shareOpener: '來聊這部',
      sharedWithFriend: false,
      createdAt: 1000,
    }
    const existing = [
      { ...base, id: 'cloud-1', title: '《作品A》', sourceUrl: 'https://anilist.co/anime/1' },
      { ...base, id: 'local-2', title: '《作品B》', sourceUrl: 'https://anilist.co/anime/2' },
    ]
    const incoming = [
      { ...base, id: 'cloud-1', title: '《作品A》', sourceUrl: 'https://anilist.co/anime/1' },
      { ...base, id: 'cloud-2', title: '《作品B 譯名不同》', sourceUrl: 'https://anilist.co/anime/2' },
      { ...base, id: 'cloud-3', title: '《作品C》', sourceUrl: 'https://anilist.co/anime/3' },
    ]
    const fresh = filterNewCloudEntries(incoming, existing)
    expect(fresh).toHaveLength(1)
    expect(fresh[0].id).toBe('cloud-3')
  })

  it('enables embedding provider when Gemini API key is set even if demoMode flag defaults to true', async () => {
    const { DEFAULT_SETTINGS } = await import('../config/providers')
    const { getAvailableEmbeddingProvider } = await import('./vectorMemory')

    expect(getAvailableEmbeddingProvider(DEFAULT_SETTINGS)).toBeNull()

    const withGeminiKey = {
      ...DEFAULT_SETTINGS,
      demoMode: true,
      activeProvider: 'gemini' as const,
      providers: {
        ...DEFAULT_SETTINGS.providers,
        gemini: { ...DEFAULT_SETTINGS.providers.gemini, apiKey: 'AIzaTestKey123' },
      },
    }
    expect(getAvailableEmbeddingProvider(withGeminiKey)).toBe('gemini')
  })

  it('extracts liked assistant replies for live voice few-shot grounding and avoids time-slot clichés', async () => {
    const { DEFAULT_GENOME: genome, createInitialIdentity, INITIAL_METABOLISM: meta, createInitialGraph } =
      await import('../config/defaultGenome')
    const { buildAiboSystemPrompt, extractLikedVoiceSamples } = await import('./agentHarness')
    const { getTimeContext } = await import('./metabolism')

    const eveningTime = getTimeContext(new Date(2026, 10, 29, 19, 30, 0))
    expect(eveningTime.full).not.toContain('室內的燈')

    const samples = extractLikedVoiceSamples([
      {
        id: 'm1',
        role: 'assistant',
        content: '這部我剛翻完，結尾比我想像的克制很多。',
        createdAt: 100,
        rating: { status: 'good', updatedAt: 200 },
      },
      {
        id: 'm2',
        role: 'assistant',
        content: '這則被按了倒讚不該入選',
        createdAt: 150,
        rating: { status: 'needs_fix', updatedAt: 250 },
      },
      {
        id: 'm3',
        role: 'assistant',
        content: '我覺得不用急著下結論，先放著想兩天也好。',
        createdAt: 180,
        rating: { status: 'independent', updatedAt: 300 },
      },
    ])
    expect(samples).toHaveLength(2)
    expect(samples[0]).toContain('不用急著下結論')

    const prompt = buildAiboSystemPrompt({
      genome,
      identity: createInitialIdentity(),
      beliefs: [],
      likedVoiceSamples: samples,
      metabolism: meta,
      graph: createInitialGraph(),
      workingThoughts: '',
      notes: [],
      latestUserText: '嗨',
      autoMemory: true,
      onSetExpression: () => {},
      onSaveEntityLink: () => {},
      onRecordBelief: () => {},
      onWriteNote: () => {},
      onActivity: () => {},
      onMindLog: () => {},
    })
    expect(prompt).toContain('互動關係與說話風格')
    expect(prompt).toContain('這部我剛翻完')
    expect(prompt).not.toContain('室內燈光')
    expect(prompt).not.toContain('深具啟發意義')
  })

  it('activates beliefs only on matching topics, applies anti-question-loop brake, and picks life trivia at midday', async () => {
    const { DEFAULT_GENOME: genome, createInitialIdentity, INITIAL_METABOLISM: meta, createInitialGraph, createInitialBeliefs } =
      await import('../config/defaultGenome')
    const { buildAiboSystemPrompt, didEndWithQuestion, recallRelevantBeliefs } = await import(
      './agentHarness'
    )
    const { decideReadingKind } = await import('./readingEngine')

    const beliefs = createInitialBeliefs()
    // Casual dinner chat should NOT wake up philosophical beliefs!
    expect(recallRelevantBeliefs(beliefs, '今天晚餐好想吃拉麵喔')).toHaveLength(0)
    // Asking about friendship/opinions DOES wake up the matching belief!
    expect(recallRelevantBeliefs(beliefs, '你覺得真正的朋友一定要意見一致嗎')).toHaveLength(1)

    expect(didEndWithQuestion('你晚餐吃了嗎？')).toBe(true)
    expect(didEndWithQuestion('「真的嗎？」')).toBe(true)
    expect(didEndWithQuestion('剛吃完拉麵，超飽。')).toBe(false)

    const casualPrompt = buildAiboSystemPrompt({
      genome,
      identity: createInitialIdentity(),
      beliefs,
      lastAssistantEndedWithQuestion: true,
      metabolism: meta,
      graph: createInitialGraph(),
      workingThoughts: '',
      notes: [],
      latestUserText: '今天晚餐好想吃拉麵喔',
      autoMemory: true,
      onSetExpression: () => {},
      onSaveEntityLink: () => {},
      onRecordBelief: () => {},
      onWriteNote: () => {},
      onActivity: () => {},
      onMindLog: () => {},
    })
    expect(casualPrompt).not.toContain('真正的朋友需要意見完全一致嗎')
    expect(casualPrompt).toContain('這輪收尾節奏')

    const midday = decideReadingKind({
      metabolism: { ...meta, energy: 80, valence: 0.2 },
      identity: createInitialIdentity(),
      recentLogs: [],
      now: new Date(2026, 10, 29, 12, 30, 0),
    })
    expect(midday.kind).toBe('life')

    const { sanitizeThoughtPrompt } = await import('./storage')
    const cleaned = sanitizeThoughtPrompt(
      '面對你的分享，先放下安慰模板。我的真實觀點是什麼？主動拋出一個能引發深度思考或溫暖連結的好奇提問。'
    )
    expect(cleaned).not.toContain('好奇提問')
    expect(cleaned).toContain('我的真實觀點是什麼')

    const promptWithOldReflection = buildAiboSystemPrompt({
      genome,
      identity: {
        ...createInitialIdentity(),
        lastSoloReflection: {
          summary: '剛聊了企鵝',
          sycophancyCheck: 'ok',
          wasSycophantic: false,
          newQuestion: '你有沒有呆萌又固執的朋友？',
          timestamp: Date.now(),
        },
      },
      beliefs: [],
      metabolism: meta,
      graph: createInitialGraph(),
      workingThoughts: '',
      notes: [],
      latestUserText: '黃仁勳復職了耶',
      autoMemory: true,
      onSetExpression: () => {},
      onSaveEntityLink: () => {},
      onRecordBelief: () => {},
      onWriteNote: () => {},
      onActivity: () => {},
      onMindLog: () => {},
    })
    expect(promptWithOldReflection).not.toContain('呆萌又固執的朋友')
  })

  it('filters NSFW/CW/duplicate/short social posts and runs Demo social surfing cleanly', async () => {
    const { filterSafeSocialPosts } = await import('./socialTools')
    const { DEFAULT_GENOME: genome, createInitialIdentity, INITIAL_METABOLISM: meta } = await import(
      '../config/defaultGenome'
    )
    const { DEFAULT_SETTINGS } = await import('../config/providers')
    const { runAutonomousReading } = await import('./readingEngine')

    const safe = filterSafeSocialPosts(
      [
        {
          platform: 'o3o',
          author: 'catlover',
          text: '今天買到芒果果泥啤酒喝起來超清爽，配鹹酥雞簡直完美收工！',
          url: 'https://o3o.ca/@catlover/1',
          likes: 12,
          sensitive: false,
          hasSpoiler: false,
        },
        {
          platform: 'o3o',
          author: 'nsfw',
          text: '這是一則標記敏感內容的貼文，應該被自動安全過濾掉！',
          url: 'https://o3o.ca/@nsfw/2',
          likes: 5,
          sensitive: true,
          hasSpoiler: false,
        },
        {
          platform: 'o3o',
          author: 'cw',
          text: '這是一則帶有內容警告摺疊的貼文，也應該略過以維持輕鬆氛圍！',
          url: 'https://o3o.ca/@cw/3',
          likes: 8,
          sensitive: false,
          hasSpoiler: true,
        },
        {
          platform: 'o3o',
          author: 'dup',
          text: '這則網址已經看過了，不該重複出現在候選動態牆裡面！',
          url: 'https://o3o.ca/@dup/already-seen',
          likes: 20,
          sensitive: false,
          hasSpoiler: false,
        },
        {
          platform: 'bsky',
          author: 'short',
          text: 'haha https://example.com',
          url: 'https://bsky.app/profile/short/post/1',
          likes: 1,
          sensitive: false,
          hasSpoiler: false,
        },
      ],
      ['https://o3o.ca/@dup/already-seen']
    )
    expect(safe).toHaveLength(1)
    expect(safe[0].author).toBe('catlover')

    const res = await runAutonomousReading({
      settings: DEFAULT_SETTINGS,
      genome,
      identity: createInitialIdentity(),
      metabolism: meta,
      recentLogs: [],
      preferredKind: 'social',
      customTitle: '滑社群吃瓜隨筆',
      customExcerpt: '今天買到芒果果泥啤酒喝起來超清爽，配鹹酥雞簡直完美！',
    })
    expect(res.ok).toBe(true)
    expect(res.log?.kind).toBe('social')
    expect(res.log?.passedImmune).toBe(true)
  })

  it('detects Gomoku 5-in-a-row wins and plays winning or blocking tactical moves accurately', async () => {
    const { checkWinner, chooseGomokuMove, createEmptyBoard } = await import('./gomokuEngine')

    // 1. Diagonal 5-in-a-row detection
    const b1 = createEmptyBoard()
    for (let i = 0; i < 5; i++) b1[3 + i][3 + i] = 1
    const win = checkWinner(b1, 5, 5)
    expect(win?.winner).toBe(1)
    expect(win?.line).toHaveLength(5)

    // 2. AI takes immediate winning 5-in-a-row
    const b2 = createEmptyBoard()
    b2[7][4] = 2
    b2[7][5] = 2
    b2[7][6] = 2
    b2[7][7] = 2
    b2[6][4] = 1
    b2[6][5] = 1
    const winChoice = chooseGomokuMove(b2, 2, 'standard')
    expect(winChoice).not.toBeNull()
    expect(winChoice?.row).toBe(7)
    expect([3, 8]).toContain(winChoice?.col)
    expect(winChoice?.tactic).toBe('win')

    // 3. AI immediately blocks opponent's 4-in-a-row threat
    const b3 = createEmptyBoard()
    b3[8][5] = 1
    b3[8][6] = 1
    b3[8][7] = 1
    b3[8][8] = 1
    b3[8][4] = 2 // blocked on left, must block right at (8, 9)!
    const blockChoice = chooseGomokuMove(b3, 2, 'master')
    expect(blockChoice?.row).toBe(8)
    expect(blockChoice?.col).toBe(9)
    expect(blockChoice?.tactic).toBe('block_four')
  })

  it('plays legal Western Chess moves, spots mate-in-1 immediately, and captures hanging queens', async () => {
    const { chooseChessMove } = await import('./chessEngine')

    // 1. Scholar's mate-in-1 for White: Qxf7#
    const mateFen = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4'
    const mateChoice = chooseChessMove(mateFen, 'standard')
    expect(mateChoice).not.toBeNull()
    expect(mateChoice?.move.san).toBe('Qxf7#')
    expect(mateChoice?.tactic).toBe('checkmate')

    // 2. Black should capture White's completely undefended Queen on d5 with its Knight on c3/f6
    const hangingQueenFen = 'rnb1kbnr/pppp1ppp/5n2/3Q4/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 0 3'
    const capChoice = chooseChessMove(hangingQueenFen, 'standard')
    expect(capChoice).not.toBeNull()
    expect(capChoice?.move.to).toBe('d5')
    expect(capChoice?.move.captured).toBe('q')
  })
})
