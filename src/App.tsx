import { Coffee, Compass, Crown, Grid3X3, Loader2, Users } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChatPanel } from './components/ChatPanel'
import {
  ChessPanel,
  type ChessGameSummary,
  type ChessStats,
} from './components/ChessPanel'
import { CultivationPanel, type ReadingRequestOptions } from './components/CultivationPanel'
import { EvolutionModal } from './components/EvolutionModal'
import {
  GomokuPanel,
  type GomokuGameSummary,
  type GomokuStats,
} from './components/GomokuPanel'
import { Live2DStage } from './components/Live2DStage'
import { MindDrawer } from './components/MindDrawer'
import { SettingsModal } from './components/SettingsModal'
import { TopBar } from './components/TopBar'
import {
  ACQUAINTANCE_STAGE_META,
  deriveAcquaintanceStage,
} from './config/defaultGenome'
import { DEFAULT_SETTINGS, getActiveModelId } from './config/providers'
import { didEndWithQuestion, extractLikedVoiceSamples } from './services/agentHarness'
import { splitThoughtAndSpeech, streamChatResponse } from './services/aiClient'
import { fetchCloudDiary, filterNewCloudEntries } from './services/cloudDiary'
import {
  buildSparringSystemPrompt,
  runSoloCultivation,
  runSoloReflection,
} from './services/cultivationEngine'
import { generateProactiveWhisper, runBackgroundReflection } from './services/evolutionEngine'
import {
  decayMemory,
  deleteNodeById,
  toggleNodeTier,
  upsertEntityLinks,
} from './services/hippocampus'
import {
  buildEpisodeFromBelief,
  buildEpisodeFromReading,
  encodeFallbackDsl,
  extractMemoryKeywords,
  recallEpisodicMemories,
} from './services/memoryCodec'
import {
  getTimeContext,
  recoverMetabolism,
  suggestExpressionFromContext,
  updateMetabolismAfterTurn,
} from './services/metabolism'
import { READING_KIND_META, runAutonomousReading } from './services/readingEngine'
import {
  clearAllAiboData,
  createDefaultBrainState,
  downloadTextFile,
  exportFullBackupJson,
  loadBrainState,
  loadSettings,
  sanitizeThoughtPrompt,
  saveBrainState,
  saveSettings,
  type PersistedBrainState,
} from './services/storage'
import {
  loadDailyUsage,
  resetDailyUsage,
  subscribeDailyUsage,
} from './services/usageTracker'
import {
  buildEpisodeEmbeddingText,
  embedText,
  embedTextDetailed,
  getAvailableEmbeddingProvider,
} from './services/vectorMemory'
import type {
  AgentActivity,
  AiboStateSnapshot,
  AppMode,
  AppSettings,
  ChatMessage,
  DailyUsageStore,
  DnaGenome,
  EpisodicMemory,
  ExpressionId,
  HippocampusGraph,
  ImageAttachment,
  MindLogEntry,
  NeuronCategory,
  ReadingLog,
  RlhfRating,
  SelfBelief,
  ThemeMode,
} from './types/aibo'
import { createId } from './utils/id'

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings())
  const [brain, setBrain] = useState<PersistedBrainState>(() => createDefaultBrainState())
  const [hydrated, setHydrated] = useState(false)
  const [dailyUsage, setDailyUsage] = useState<DailyUsageStore>(() => loadDailyUsage())

  const [mode, setMode] = useState<AppMode>('friendship')
  const [activeExpression, setActiveExpression] = useState<ExpressionId>('default')
  const [caption, setCaption] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [isSparringStreaming, setIsSparringStreaming] = useState(false)
  const [isThinkingSolo, setIsThinkingSolo] = useState(false)
  const [soloError, setSoloError] = useState<string | null>(null)
  const [isReadingWeb, setIsReadingWeb] = useState(false)
  const [readingError, setReadingError] = useState<string | null>(null)
  const [isReflectingSolo, setIsReflectingSolo] = useState(false)
  const [isBackfillingVectors, setIsBackfillingVectors] = useState(false)
  const [vectorNotice, setVectorNotice] = useState<string | null>(null)
  const [isSyncingCloud, setIsSyncingCloud] = useState(false)
  const [cloudSyncNotice, setCloudSyncNotice] = useState<string | null>(null)
  const [gomokuStats, setGomokuStats] = useState<GomokuStats>(() => {
    try {
      const raw = localStorage.getItem('aibo_web_gomoku_stats_v1')
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<GomokuStats>
        return {
          userWins: Number(parsed.userWins) || 0,
          aiboWins: Number(parsed.aiboWins) || 0,
          draws: Number(parsed.draws) || 0,
        }
      }
    } catch {
      // Ignore parse error
    }
    return { userWins: 0, aiboWins: 0, draws: 0 }
  })
  const [gameTab, setGameTab] = useState<'gomoku' | 'chess'>('gomoku')
  const [chessStats, setChessStats] = useState<ChessStats>(() => {
    try {
      const raw = localStorage.getItem('aibo_web_chess_stats_v1')
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ChessStats>
        return {
          userWins: Number(parsed.userWins) || 0,
          aiboWins: Number(parsed.aiboWins) || 0,
          draws: Number(parsed.draws) || 0,
        }
      }
    } catch {
      // Ignore parse error
    }
    return { userWins: 0, aiboWins: 0, draws: 0 }
  })

  const [mindLogs, setMindLogs] = useState<MindLogEntry[]>(() => [
    {
      id: 'init-log',
      kind: 'thought',
      tag: 'SYSTEM',
      content:
        'Aibo Web 初始化完成：支援「養成模式（獨立思辨＋對練）」、「交友模式（對等互相認識）」與「獨處沉澱」生命閉環。',
      timestamp: Date.now(),
    },
  ])

  const [mindOpen, setMindOpen] = useState(false)
  const [evolutionOpen, setEvolutionOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const abortRef = useRef<AbortController | null>(null)
  const sparAbortRef = useRef<AbortController | null>(null)
  const brainRef = useRef(brain)
  const lastInteractionRef = useRef(0)
  const initialLastActiveRef = useRef<number | null>(null)
  const startupAutoRanRef = useRef(false)
  const syncingCloudRef = useRef(false)
  const pulseBusyRef = useRef(false)

  useEffect(() => {
    lastInteractionRef.current = Date.now()
  }, [])

  useEffect(() => {
    brainRef.current = brain
  }, [brain])

  useEffect(() => {
    let mounted = true
    void loadBrainState().then((loaded) => {
      if (!mounted) return
      initialLastActiveRef.current = loaded.metabolism.lastActiveAt
      const recovered = recoverMetabolism(loaded.metabolism)
      setBrain({ ...loaded, metabolism: recovered })
      setHydrated(true)
      const timeSlot = getTimeContext().slot
      setCaption(`${timeSlot}好，${loaded.genome.ownerName}。想先練獨立思辨，還是直接聊聊？`)
    })
    return () => {
      mounted = false
    }
  }, [])

  useEffect(() => {
    saveSettings(settings)
  }, [settings])

  useEffect(() => {
    if (!hydrated) return
    void saveBrainState(brain)
  }, [brain, hydrated])

  useEffect(() => {
    return subscribeDailyUsage(() => setDailyUsage(loadDailyUsage()))
  }, [])

  useEffect(() => {
    const root = document.documentElement
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark =
        settings.theme === 'dark' || (settings.theme === 'system' && media.matches)
      root.dataset.theme = dark ? 'dark' : 'light'
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [settings.theme])

  const pushMindLog = useCallback(
    (kind: MindLogEntry['kind'], tag: string, content: string) => {
      setMindLogs((prev) => [
        ...prev.slice(-80),
        { id: createId('log'), kind, tag, content, timestamp: Date.now() },
      ])
    },
    []
  )

  const attachEmbeddingToEpisode = useCallback(
    (episode: EpisodicMemory) => {
      if (!getAvailableEmbeddingProvider(settings)) return
      void embedText(buildEpisodeEmbeddingText(episode), settings, 'document').then((res) => {
        if (!res) return
        setBrain((prev) => ({
          ...prev,
          episodes: prev.episodes.map((ep) =>
            ep.id === episode.id
              ? { ...ep, embedding: res.vector, embeddingModel: res.model }
              : ep
          ),
        }))
      })
    },
    [settings]
  )

  const syncCloudDiary = useCallback(
    async (manual = false): Promise<{ addedCount: number; latestCreatedAt: number }> => {
      if (syncingCloudRef.current) return { addedCount: 0, latestCreatedAt: 0 }
      syncingCloudRef.current = true
      setIsSyncingCloud(true)
      if (manual) setCloudSyncNotice('正在連線 GitHub 同步雲端自主日記…')

      try {
        const cloudEntries = await fetchCloudDiary()
        const fresh = filterNewCloudEntries(cloudEntries, brainRef.current.readingLogs)
        const latestCreatedAt = cloudEntries.reduce(
          (max, entry) => Math.max(max, entry.createdAt || 0),
          0
        )

        if (fresh.length === 0) {
          if (manual) {
            setCloudSyncNotice(
              cloudEntries.length === 0
                ? '雲端日記目前還是空的（尚未執行 GitHub Actions 排程）。'
                : '已與雲端同步完成，目前沒有新的日記。'
            )
          }
          return { addedCount: 0, latestCreatedAt }
        }

        const newEpisodes = fresh
          .filter((entry) => entry.passedImmune)
          .map((entry) => buildEpisodeFromReading(entry))

        const graphLinks = fresh
          .filter((entry) => entry.passedImmune)
          .map((entry) => ({
            source: 'aibo',
            target: entry.title.replace(/[《》「」]/g, '').slice(0, 18),
            relation: entry.kind === 'anime' ? '雲端追番' : '雲端讀過',
            category: '外部知識' as const,
            tier: 'archival' as const,
          }))

        const newest = fresh[fresh.length - 1]
        setBrain((prev) => ({
          ...prev,
          readingLogs: [...prev.readingLogs, ...fresh],
          episodes: newEpisodes.length > 0 ? [...prev.episodes, ...newEpisodes] : prev.episodes,
          graph:
            graphLinks.length > 0
              ? upsertEntityLinks(prev.graph, graphLinks, `雲端自主日記同步：${newest.title}`)
              : prev.graph,
        }))

        for (const ep of newEpisodes) {
          attachEmbeddingToEpisode(ep)
        }

        const msg = `已同步 ${fresh.length} 篇雲端自主日記（最新：${newest.title}）`
        setCloudSyncNotice(msg)
        pushMindLog('evolution', 'CLOUD-LIFE', msg)
        if (!manual) {
          setActiveExpression('3clever')
          setCaption(`你不在時我去看了「${newest.title.slice(0, 16)}」，已收進書架囉！`)
        }
        return { addedCount: fresh.length, latestCreatedAt }
      } catch {
        if (manual) {
          setCloudSyncNotice('暫時無法連線至雲端日記，請稍後再試。')
        }
        return { addedCount: 0, latestCreatedAt: 0 }
      } finally {
        syncingCloudRef.current = false
        setIsSyncingCloud(false)
      }
    },
    [attachEmbeddingToEpisode, pushMindLog]
  )

  // Startup: 1) One-way sync GitHub Actions cloud diary; 2) Offline Life Catch-up if away >= 3h
  useEffect(() => {
    if (!hydrated || startupAutoRanRef.current) return
    startupAutoRanRef.current = true

    void (async () => {
      const { addedCount, latestCreatedAt } = await syncCloudDiary(false)

      const THREE_HOURS_MS = 3 * 60 * 60 * 1000
      const prevActive = initialLastActiveRef.current
      const offlineMs = prevActive ? Date.now() - prevActive : 0
      const hasRecentCloudEntry =
        addedCount > 0 && Date.now() - latestCreatedAt < THREE_HOURS_MS
      const hasRecentLocalReading = brainRef.current.readingLogs.some(
        (r) => Date.now() - r.createdAt < THREE_HOURS_MS
      )

      if (
        settings.autonomousPulse &&
        offlineMs >= THREE_HOURS_MS &&
        !hasRecentCloudEntry &&
        !hasRecentLocalReading
      ) {
        const hoursAway = Math.max(3, Math.round(offlineMs / (60 * 60 * 1000)))
        pushMindLog(
          'thought',
          'CATCH-UP',
          `偵測到離線約 ${hoursAway} 小時，補完一次獨處自主漫遊…`
        )
        const res = await runAutonomousReading({
          settings,
          genome: brainRef.current.genome,
          identity: brainRef.current.identity,
          metabolism: brainRef.current.metabolism,
          recentLogs: brainRef.current.readingLogs,
          preferredKind: 'auto',
        })
        if (res.ok && res.log) {
          const createdLog = res.log
          const compressedEpisode = createdLog.passedImmune
            ? buildEpisodeFromReading(createdLog)
            : undefined
          setBrain((prev) => ({
            ...prev,
            readingLogs: [...prev.readingLogs, createdLog],
            beliefs: res.newBelief ? [...prev.beliefs, res.newBelief] : prev.beliefs,
            episodes: compressedEpisode ? [...prev.episodes, compressedEpisode] : prev.episodes,
            graph:
              res.graphLinks.length > 0
                ? upsertEntityLinks(
                    prev.graph,
                    res.graphLinks,
                    `離線補完閱讀：${createdLog.title}`
                  )
                : prev.graph,
          }))
          if (compressedEpisode) {
            attachEmbeddingToEpisode(compressedEpisode)
          }
          setActiveExpression(createdLog.passedImmune ? '3clever' : '1desk')
          setCaption(`歡迎回來！剛才自己逛了「${createdLog.title.slice(0, 16)}」，想跟你分享！`)
          pushMindLog(
            'evolution',
            'CATCH-UP',
            `離線補完完成：[${READING_KIND_META[createdLog.kind].short}] ${createdLog.title}`
          )
        }
      }
    })()
  }, [attachEmbeddingToEpisode, hydrated, pushMindLog, settings, syncCloudDiary])

  // Idle Autonomous Pulse: 50% real autonomous reading + proactive share, 50% gentle whisper
  useEffect(() => {
    if (!hydrated || !settings.autonomousPulse) return
    const interval = window.setInterval(() => {
      const idleMs = Date.now() - lastInteractionRef.current
      if (
        idleMs < brainRef.current.genome.autonomousPulseIntervalMs ||
        isStreaming ||
        isSparringStreaming ||
        isReadingWeb ||
        pulseBusyRef.current
      ) {
        return
      }
      if (Math.random() > brainRef.current.genome.proactiveActionChance) return

      lastInteractionRef.current = Date.now()
      pulseBusyRef.current = true

      if (Math.random() < 0.5) {
        pushMindLog('thought', 'PULSE-READ', '閒置自主脈動：自己去逛新聞、書單或新番…')
        void runAutonomousReading({
          settings,
          genome: brainRef.current.genome,
          identity: brainRef.current.identity,
          metabolism: brainRef.current.metabolism,
          recentLogs: brainRef.current.readingLogs,
          preferredKind: 'auto',
        })
          .then((res) => {
            if (!res.ok || !res.log) return
            const createdLog: ReadingLog = { ...res.log, sharedWithFriend: true }
            const compressedEpisode = createdLog.passedImmune
              ? buildEpisodeFromReading(createdLog)
              : undefined
            setCaption(createdLog.shareOpener)
            setActiveExpression(createdLog.passedImmune ? '4OAO' : '3clever')
            pushMindLog(
              'evolution',
              'PULSE-READ',
              `閒置自主漫遊完成：[${READING_KIND_META[createdLog.kind].short}] ${createdLog.title}`
            )
            setBrain((prev) => ({
              ...prev,
              metabolism: recoverMetabolism(prev.metabolism),
              readingLogs: [...prev.readingLogs, createdLog],
              beliefs: res.newBelief ? [...prev.beliefs, res.newBelief] : prev.beliefs,
              episodes: compressedEpisode ? [...prev.episodes, compressedEpisode] : prev.episodes,
              graph:
                res.graphLinks.length > 0
                  ? upsertEntityLinks(
                      prev.graph,
                      res.graphLinks,
                      `閒置自主閱讀：${createdLog.title}`
                    )
                  : prev.graph,
              messages: [
                ...prev.messages,
                {
                  id: createId('msg'),
                  role: 'assistant',
                  content: createdLog.shareOpener,
                  thought: `剛剛自己跑去看了「${createdLog.title}」：${createdLog.reflection}`,
                  createdAt: Date.now(),
                  isProactive: true,
                },
              ],
            }))
            if (compressedEpisode) {
              attachEmbeddingToEpisode(compressedEpisode)
            }
          })
          .finally(() => {
            pulseBusyRef.current = false
          })
        return
      }

      const recentProactiveLines = brainRef.current.messages
        .filter((m) => m.role === 'assistant' && m.isProactive)
        .slice(-4)
        .map((m) => m.content)

      void generateProactiveWhisper({
        settings,
        genome: brainRef.current.genome,
        graph: brainRef.current.graph,
        workingThoughts: brainRef.current.workingThoughts,
        recentProactiveLines,
      })
        .then((whisper) => {
          if (!whisper) return
          setCaption(whisper)
          setActiveExpression('3clever')
          pushMindLog('thought', 'PULSE', `閒置自主脈動：${whisper}`)
          setBrain((prev) => ({
            ...prev,
            metabolism: recoverMetabolism(prev.metabolism),
            messages: [
              ...prev.messages,
              {
                id: createId('msg'),
                role: 'assistant',
                content: whisper,
                createdAt: Date.now(),
                isProactive: true,
              },
            ],
          }))
        })
        .finally(() => {
          pulseBusyRef.current = false
        })
    }, 60_000)
    return () => window.clearInterval(interval)
  }, [
    attachEmbeddingToEpisode,
    hydrated,
    isReadingWeb,
    isSparringStreaming,
    isStreaming,
    pushMindLog,
    settings,
  ])

  const stopGeneration = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setIsStreaming(false)
  }, [])

  const stopSparring = useCallback(() => {
    sparAbortRef.current?.abort()
    sparAbortRef.current = null
    setIsSparringStreaming(false)
  }, [])

  const runAssistantTurn = useCallback(
    async (historyForApi: ChatMessage[], assistantMsgId: string, latestUserText: string) => {
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      setIsStreaming(true)

      const suggestedExpr = suggestExpressionFromContext(latestUserText, brainRef.current.metabolism)
      setActiveExpression(suggestedExpr)

      let rawAccumulated = ''
      const activities: AgentActivity[] = []

      const pushActivity = (act: AgentActivity) => {
        activities.push(act)
        setBrain((prev) => ({
          ...prev,
          messages: prev.messages.map((m) =>
            m.id === assistantMsgId ? { ...m, activities: [...activities] } : m
          ),
        }))
      }

      try {
        // Compute 256-dim query vector ONLY when older vectorized episodes exist (zero wasted calls!)
        let queryEmbedding = null
        const allEpisodes = brainRef.current.episodes
        const hasOlderVectors =
          allEpisodes.length > 10 &&
          allEpisodes.slice(0, -10).some((ep) => ep.embedding && ep.embedding.length > 0)
        if (hasOlderVectors && latestUserText.trim().length >= 3 && getAvailableEmbeddingProvider(settings)) {
          queryEmbedding = await embedText(latestUserText, settings, 'query', 3500)
          if (queryEmbedding) {
            const preview = recallEpisodicMemories(
              allEpisodes,
              latestUserText,
              10,
              10,
              queryEmbedding
            )
            if (preview.vectorMatches > 0) {
              pushMindLog(
                'memory',
                'VEC-RAG',
                `256 維語意向量跨字面喚醒 ${preview.vectorMatches} 條過往記憶`
              )
            }
          }
        }

        const likedVoiceSamples = extractLikedVoiceSamples(
          brainRef.current.messages,
          brainRef.current.sparringMessages,
          4
        )
        const prevAssistantMsg = [...historyForApi]
          .reverse()
          .find((m) => m.role === 'assistant' && !m.isError && m.content.trim().length > 0)
        const lastAssistantEndedWithQuestion = prevAssistantMsg
          ? didEndWithQuestion(prevAssistantMsg.content)
          : false

        const result = await streamChatResponse({
          settings,
          messages: historyForApi,
          signal: controller.signal,
          agent: {
            genome: brainRef.current.genome,
            identity: brainRef.current.identity,
            beliefs: brainRef.current.beliefs,
            readingLogs: brainRef.current.readingLogs,
            episodes: brainRef.current.episodes,
            queryEmbedding,
            likedVoiceSamples,
            lastAssistantEndedWithQuestion,
            metabolism: brainRef.current.metabolism,
            graph: brainRef.current.graph,
            workingThoughts: brainRef.current.workingThoughts,
            notes: brainRef.current.notes,
            latestUserText,
            autoMemory: settings.autoMemory,
            onSetExpression: (expr) => setActiveExpression(expr),
            onSaveEntityLink: (link, summary) => {
              setBrain((prev) => ({
                ...prev,
                graph: upsertEntityLinks(prev.graph, [link], summary),
              }))
            },
            onRecordBelief: (belief: SelfBelief) => {
              const beliefEp = buildEpisodeFromBelief(belief)
              setBrain((prev) => ({
                ...prev,
                beliefs: [...prev.beliefs, belief],
                episodes: [...prev.episodes, beliefEp],
                identity: {
                  ...prev.identity,
                  antiSycophancyScore: Math.min(100, prev.identity.antiSycophancyScore + 3),
                },
              }))
              attachEmbeddingToEpisode(beliefEp)
            },
            onWriteNote: (topic, summary, sourceUrl) => {
              setBrain((prev) => ({
                ...prev,
                notes: [
                  ...prev.notes,
                  { id: createId('note'), topic, summary, sourceUrl, createdAt: Date.now() },
                ],
              }))
            },
            onActivity: pushActivity,
            onMindLog: (kind, tag, content) => pushMindLog(kind, tag, content),
          },
          onChunk: (delta) => {
            rawAccumulated += delta
            const { thought, speech } = splitThoughtAndSpeech(rawAccumulated)
            setBrain((prev) => ({
              ...prev,
              messages: prev.messages.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, content: speech, thought: thought || m.thought }
                  : m
              ),
            }))
          },
        })

        const { thought, speech } = splitThoughtAndSpeech(rawAccumulated)
        const finalSpeech = speech || '（思考完成，但沒有產出文字回覆）'
        if (thought) pushMindLog('thought', 'THINK', thought)

        const nextMetabolism = updateMetabolismAfterTurn(
          brainRef.current.metabolism,
          latestUserText,
          finalSpeech
        )

        setBrain((prev) => {
          const nextTurns = prev.identity.mutualTurns + 1
          return {
            ...prev,
            metabolism: nextMetabolism,
            identity: {
              ...prev.identity,
              mutualTurns: nextTurns,
              acquaintanceStage: deriveAcquaintanceStage(nextTurns),
            },
            messages: prev.messages.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    content: finalSpeech,
                    thought: thought || undefined,
                    isDemo: result.isDemo,
                    activities: activities.length > 0 ? [...activities] : undefined,
                  }
                : m
            ),
          }
        })

        if (!controller.signal.aborted && settings.autoMemory && settings.backgroundReflect) {
          void runBackgroundReflection({
            settings,
            genome: brainRef.current.genome,
            userMessage: latestUserText,
            assistantMessage: finalSpeech,
            workingThoughts: brainRef.current.workingThoughts,
          }).then((reflected) => {
            if (reflected.links.length > 0 || reflected.updatedThought || reflected.episode) {
              setBrain((prev) => ({
                ...prev,
                graph:
                  reflected.links.length > 0
                    ? upsertEntityLinks(prev.graph, reflected.links, reflected.summary)
                    : prev.graph,
                workingThoughts: reflected.updatedThought || prev.workingThoughts,
                episodes: reflected.episode ? [...prev.episodes, reflected.episode] : prev.episodes,
              }))
              if (reflected.episode) {
                pushMindLog('memory', 'MEM-DSL', `壓縮封存情節：${reflected.episode.dsl}`)
                attachEmbeddingToEpisode(reflected.episode)
              }
              if (reflected.links.length > 0) {
                pushMindLog(
                  'memory',
                  'REFLECT',
                  `背景整理新增 ${reflected.links.length} 條突觸：${reflected.links
                    .map((l) => `${l.source}→${l.target}`)
                    .join('、')}`
                )
              }
            }
          })
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return
        const msg = err instanceof Error ? err.message : '連線發生未知錯誤'
        setActiveExpression('5QAQ')
        pushMindLog('error', 'ERROR', msg)
        setBrain((prev) => ({
          ...prev,
          messages: prev.messages.map((m) =>
            m.id === assistantMsgId ? { ...m, content: msg, isError: true } : m
          ),
        }))
      } finally {
        if (abortRef.current === controller) abortRef.current = null
        setIsStreaming(false)
      }
    },
    [attachEmbeddingToEpisode, pushMindLog, settings]
  )

  const handleSend = useCallback(
    (text: string, images: ImageAttachment[]) => {
      if (isStreaming) return
      lastInteractionRef.current = Date.now()

      const now = Date.now()
      const userMsg: ChatMessage = {
        id: createId('u'),
        role: 'user',
        content: text,
        images: images.length > 0 ? images : undefined,
        createdAt: now,
      }

      const assistantId = createId('a')
      const assistantPlaceholder: ChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        createdAt: now + 1,
        provider: settings.activeProvider,
        model: getActiveModelId(settings),
      }

      const historyForApi = [...brainRef.current.messages.slice(-16), userMsg]
      setBrain((prev) => ({
        ...prev,
        messages: [...prev.messages, userMsg, assistantPlaceholder],
      }))

      void runAssistantTurn(historyForApi, assistantId, text)
    },
    [isStreaming, runAssistantTurn, settings]
  )

  const handleRegenerate = useCallback(() => {
    if (isStreaming) return
    const msgs = brainRef.current.messages
    if (msgs.length === 0) return
    const base = msgs[msgs.length - 1].role === 'assistant' ? msgs.slice(0, -1) : msgs
    const lastUser = [...base].reverse().find((m) => m.role === 'user')
    if (!lastUser) return

    const assistantId = createId('a')
    const placeholder: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      createdAt: Date.now(),
      provider: settings.activeProvider,
      model: getActiveModelId(settings),
    }

    setBrain((prev) => ({ ...prev, messages: [...base, placeholder] }))
    void runAssistantTurn(base.slice(-16), assistantId, lastUser.content)
  }, [isStreaming, runAssistantTurn, settings])

  // Cultivation Mode: Solo Independent Thinking
  const handleRunSoloTopic = async (topic: string, useWiki: boolean) => {
    if (isThinkingSolo) return
    setIsThinkingSolo(true)
    setSoloError(null)
    setActiveExpression('3clever')
    setCaption(`正在獨立思辨「${topic.slice(0, 18)}」…`)
    pushMindLog('thought', 'CULTIVATE', `啟動自主思辨練習：「${topic}」`)

    const res = await runSoloCultivation({
      settings,
      genome: brainRef.current.genome,
      identity: brainRef.current.identity,
      existingBeliefs: brainRef.current.beliefs,
      topic,
      useWiki,
    })

    if (res.ok && res.belief) {
      const createdBelief = res.belief
      const beliefEp = buildEpisodeFromBelief(createdBelief)
      setActiveExpression('6i gi a ri')
      setCaption(`想通了一個新觀點：「${createdBelief.topic.slice(0, 18)}」`)
      pushMindLog('evolution', 'SELF_BELIEF', `自主思辨完成：「${createdBelief.topic}」→ ${createdBelief.stance}`)
      setBrain((prev) => ({
        ...prev,
        beliefs: [...prev.beliefs, createdBelief],
        episodes: [...prev.episodes, beliefEp],
        graph:
          res.graphLinks.length > 0
            ? upsertEntityLinks(prev.graph, res.graphLinks, `自主思辨：${createdBelief.topic}`)
            : prev.graph,
        identity: {
          ...prev.identity,
          antiSycophancyScore: Math.min(100, prev.identity.antiSycophancyScore + 4),
          traits:
            res.newTrait && !prev.identity.traits.includes(res.newTrait)
              ? [...prev.identity.traits.slice(-7), res.newTrait]
              : prev.identity.traits,
          curiosities:
            res.newCuriosity && !prev.identity.curiosities.includes(res.newCuriosity)
              ? [...prev.identity.curiosities.slice(-6), res.newCuriosity]
              : prev.identity.curiosities,
        },
      }))
      attachEmbeddingToEpisode(beliefEp)
    } else {
      setActiveExpression('5QAQ')
      setSoloError(res.error ?? '思辨未能完成，請稍後再試。')
    }

    setIsThinkingSolo(false)
  }

  // Cultivation Mode: Autonomous Reading Room (news / books / novels / anime & manga)
  const handleRunAutonomousReading = async (opts: ReadingRequestOptions) => {
    if (isReadingWeb) return
    setIsReadingWeb(true)
    setReadingError(null)
    setActiveExpression('1desk')
    setCaption(
      opts.mangaImages && opts.mangaImages.length > 0
        ? `正在仔細看這 ${opts.mangaImages.length} 頁漫畫分鏡與表情…`
        : opts.mediaFormat === 'subtitle_ep'
        ? `正在逐集細讀《${opts.customTitle || '動漫'}》${opts.episodeLabel || ''}的對白…`
        : opts.customExcerpt
        ? '正在細讀你分享給我的這段文字…'
        : opts.preferredKind === 'auto'
        ? '正在自己決定要看今日新聞、找書、翻小說還是逛動漫…'
        : `正在尋找${READING_KIND_META[opts.preferredKind].label}並寫下心得…`
    )
    pushMindLog(
      'tool',
      'READING',
      opts.mangaImages && opts.mangaImages.length > 0
        ? `啟動多頁漫畫視覺共讀：《${opts.customTitle || '漫畫'}》（${opts.mangaImages.length} 頁）`
        : opts.mediaFormat === 'subtitle_ep'
        ? `啟動動漫字幕逐集追番：《${opts.customTitle || '動漫'}》${opts.episodeLabel || ''}`
        : opts.customExcerpt
        ? `開始共讀朋友分享的段落：${opts.customTitle || '貼文共讀'}`
        : `啟動閱讀漫遊（模式：${opts.preferredKind}${opts.customQuery ? `，關鍵字：${opts.customQuery}` : ''}）`
    )

    const res = await runAutonomousReading({
      settings,
      genome: brainRef.current.genome,
      identity: brainRef.current.identity,
      metabolism: brainRef.current.metabolism,
      recentLogs: brainRef.current.readingLogs,
      preferredKind: opts.preferredKind,
      customQuery: opts.customQuery,
      customTitle: opts.customTitle,
      customExcerpt: opts.customExcerpt,
      episodeLabel: opts.episodeLabel,
      mediaFormat: opts.mediaFormat,
      mangaImages: opts.mangaImages,
    })

    if (res.ok && res.log) {
      const createdLog = res.log
      const compressedEpisode = createdLog.passedImmune
        ? buildEpisodeFromReading(createdLog)
        : undefined
      setActiveExpression(createdLog.passedImmune ? '4OAO' : '5QAQ')
      setCaption(`看完${READING_KIND_META[createdLog.kind].short}「${createdLog.title.slice(0, 18)}」，寫好了心得！`)
      pushMindLog(
        'evolution',
        'READ_LOG',
        `[${READING_KIND_META[createdLog.kind].label}] ${createdLog.title}\n理由：${createdLog.decisionReason}\n心得：${createdLog.reflection}`
      )
      if (compressedEpisode) {
        pushMindLog('memory', 'MEM-DSL', `壓縮封存書架記憶：${compressedEpisode.dsl}`)
      }
      setBrain((prev) => ({
        ...prev,
        readingLogs: [...prev.readingLogs, createdLog],
        beliefs: res.newBelief ? [...prev.beliefs, res.newBelief] : prev.beliefs,
        episodes: compressedEpisode ? [...prev.episodes, compressedEpisode] : prev.episodes,
        graph:
          res.graphLinks.length > 0
            ? upsertEntityLinks(
                prev.graph,
                res.graphLinks,
                `閱讀${READING_KIND_META[createdLog.kind].short}：${createdLog.title}`
              )
            : prev.graph,
        identity: {
          ...prev.identity,
          antiSycophancyScore: createdLog.passedImmune
            ? Math.min(100, prev.identity.antiSycophancyScore + 2)
            : prev.identity.antiSycophancyScore,
          curiosities:
            res.newCuriosity && !prev.identity.curiosities.includes(res.newCuriosity)
              ? [...prev.identity.curiosities.slice(-6), res.newCuriosity]
              : prev.identity.curiosities,
        },
      }))
      if (compressedEpisode) {
        attachEmbeddingToEpisode(compressedEpisode)
      }
    } else {
      setActiveExpression('5QAQ')
      setReadingError(res.error ?? '這次閱讀沒能順利完成，請稍後再試。')
    }

    setIsReadingWeb(false)
  }

  // Bridge: Bring an autonomous reading reflection into Friendship Mode as a natural conversation opener
  const handleDiscussReading = (log: ReadingLog) => {
    setBrain((prev) => ({
      ...prev,
      readingLogs: prev.readingLogs.map((r) =>
        r.id === log.id ? { ...r, sharedWithFriend: true } : r
      ),
      messages: [
        ...prev.messages,
        {
          id: createId('msg'),
          role: 'assistant',
          content: log.shareOpener,
          thought: `剛讀完「${log.title}」的個人心得：${log.reflection}`,
          createdAt: Date.now(),
          isProactive: true,
        },
      ],
    }))
    setMode('friendship')
    setActiveExpression('3clever')
    setCaption(`來聊聊我剛看的「${log.title.slice(0, 16)}」吧！`)
    pushMindLog('thought', 'SHARE_READ', `把閱讀心得《${log.title}》帶回交友模式展開話題。`)
  }

  // Cultivation Mode: Sparring Debate Thread
  const handleSendSparring = useCallback(
    async (text: string) => {
      if (isSparringStreaming) return
      sparAbortRef.current?.abort()
      const controller = new AbortController()
      sparAbortRef.current = controller
      setIsSparringStreaming(true)
      setActiveExpression('6i gi a ri')

      const now = Date.now()
      const userMsg: ChatMessage = { id: createId('su'), role: 'user', content: text, createdAt: now }
      const assistantId = createId('sa')
      const placeholder: ChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: '',
        createdAt: now + 1,
        provider: settings.activeProvider,
        model: getActiveModelId(settings),
      }

      const history = [...brainRef.current.sparringMessages.slice(-12), userMsg]
      setBrain((prev) => ({
        ...prev,
        sparringMessages: [...prev.sparringMessages, userMsg, placeholder],
      }))

      let acc = ''
      try {
        const res = await streamChatResponse({
          settings,
          messages: history,
          signal: controller.signal,
          systemPromptOverride: buildSparringSystemPrompt(
            brainRef.current.genome,
            brainRef.current.identity,
            brainRef.current.beliefs,
            extractLikedVoiceSamples(
              brainRef.current.messages,
              brainRef.current.sparringMessages,
              3
            )
          ),
          onChunk: (d) => {
            acc += d
            const { speech } = splitThoughtAndSpeech(acc)
            setBrain((prev) => ({
              ...prev,
              sparringMessages: prev.sparringMessages.map((m) =>
                m.id === assistantId ? { ...m, content: speech } : m
              ),
            }))
          },
        })
        const { speech } = splitThoughtAndSpeech(acc)
        setBrain((prev) => ({
          ...prev,
          sparringMessages: prev.sparringMessages.map((m) =>
            m.id === assistantId
              ? { ...m, content: speech || '（未產生文字回覆）', isDemo: res.isDemo }
              : m
          ),
        }))
        pushMindLog('thought', 'SPARRING', `完成一輪獨立思考對練，守住自身論點檢驗。`)
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return
        const msg = err instanceof Error ? err.message : '對練連線失敗'
        setBrain((prev) => ({
          ...prev,
          sparringMessages: prev.sparringMessages.map((m) =>
            m.id === assistantId ? { ...m, content: msg, isError: true } : m
          ),
        }))
      } finally {
        if (sparAbortRef.current === controller) sparAbortRef.current = null
        setIsSparringStreaming(false)
      }
    },
    [isSparringStreaming, pushMindLog, settings]
  )

  // Bridge: Solo Reflection after Friendship Chat
  const handleRunSoloReflection = async () => {
    if (isReflectingSolo || isStreaming) return
    setIsReflectingSolo(true)
    setActiveExpression('1desk')
    setCaption('正在獨處沉澱剛剛聊過的事…')

    const res = await runSoloReflection({
      settings,
      genome: brainRef.current.genome,
      identity: brainRef.current.identity,
      recentMessages: brainRef.current.messages,
    })

    if (res.ok && res.record) {
      const rec = res.record
      setActiveExpression(rec.wasSycophantic ? '5QAQ' : '3clever')
      setCaption(rec.speechCritique || rec.sycophancyCheck)
      pushMindLog(
        'evolution',
        'SOLO_REFLECT',
        `${rec.summary}\n反討好檢視：${rec.sycophancyCheck}${
          rec.speechCritique ? `\n口語去模板自檢：${rec.speechCritique}` : ''
        }`
      )
      if (res.newSpeechHabit) {
        pushMindLog('evolution', 'VOICE_LEARN', `記下新說話習慣：${res.newSpeechHabit}`)
      }
      setBrain((prev) => {
        const currentHabits = prev.identity.speechHabits ?? []
        const nextHabits =
          res.newSpeechHabit && !currentHabits.includes(res.newSpeechHabit)
            ? [...currentHabits.slice(-7), res.newSpeechHabit]
            : currentHabits
        return {
          ...prev,
          workingThoughts: rec.summary,
          beliefs: res.newBelief ? [...prev.beliefs, res.newBelief] : prev.beliefs,
          identity: {
            ...prev.identity,
            speechHabits: nextHabits,
            antiSycophancyScore: Math.max(
              0,
              Math.min(100, prev.identity.antiSycophancyScore + res.scoreDelta)
            ),
            lastSoloReflection: rec,
          },
        }
      })
    } else {
      setCaption(res.error ?? '暫時無法進行獨處沉澱。')
    }
    setIsReflectingSolo(false)
  }

  const handleTapCompanion = () => {
    lastInteractionRef.current = Date.now()
    const recentBelief = brain.beliefs[brain.beliefs.length - 1]
    const lines = [
      recentBelief
        ? `我剛還在回味「${recentBelief.topic.slice(0, 18)}」這件事。`
        : '我在想事情呢，怎麼啦？',
      `目前獨立思考指數 ${brain.identity.antiSycophancyScore}，歡迎來養成模式反駁我！`,
      `能量還有 ${Math.round(brain.metabolism.energy)}%，我們現在算是「${ACQUAINTANCE_STAGE_META[brain.identity.acquaintanceStage].label}」囉。`,
    ]
    setActiveExpression('4OAO')
    setCaption(lines[Math.floor(Math.random() * lines.length)])
  }

  const handleApplyGenome = (next: DnaGenome) => {
    setBrain((prev) => ({
      ...prev,
      genome: next,
      genomeHistory: [...prev.genomeHistory.slice(-14), next],
    }))
    pushMindLog('evolution', 'EVOLVED', `安全套用 DNA v${next.version}：${next.evolutionReason || ''}`)
    setCaption(`靈魂已安全進化至 v${next.version}！`)
    setActiveExpression('4OAO')
  }

  const handleRollbackGenome = (version: number) => {
    const target = brain.genomeHistory.find((g) => g.version === version)
    if (!target) return
    setBrain((prev) => ({ ...prev, genome: target }))
    pushMindLog('evolution', 'ROLLBACK', `已安全回滾至 DNA v${version}`)
  }

  const handleRateMessage = (messageId: string, rating: RlhfRating) => {
    setBrain((prev) => ({
      ...prev,
      messages: prev.messages.map((m) => (m.id === messageId ? { ...m, rating } : m)),
    }))
  }

  const handleRateSparring = (messageId: string, rating: RlhfRating) => {
    const delta =
      rating.status === 'independent' ? 3 : rating.status === 'sycophantic' ? -3 : 0
    setBrain((prev) => ({
      ...prev,
      identity: {
        ...prev.identity,
        antiSycophancyScore: Math.max(0, Math.min(100, prev.identity.antiSycophancyScore + delta)),
      },
      sparringMessages: prev.sparringMessages.map((m) =>
        m.id === messageId ? { ...m, rating } : m
      ),
    }))
  }

  const handleAddIdentityTag = (
    field: 'traits' | 'curiosities' | 'boundaries' | 'speechHabits',
    value: string
  ) => {
    setBrain((prev) => {
      const list = prev.identity[field] ?? []
      if (list.includes(value)) return prev
      return {
        ...prev,
        identity: { ...prev.identity, [field]: [...list, value] },
      }
    })
  }

  const handleRemoveIdentityTag = (
    field: 'traits' | 'curiosities' | 'boundaries' | 'speechHabits',
    value: string
  ) => {
    setBrain((prev) => {
      const list = prev.identity[field] ?? []
      return {
        ...prev,
        identity: {
          ...prev.identity,
          [field]: list.filter((item) => item !== value),
        },
      }
    })
  }

  const handleImportBackup = (snapshot: AiboStateSnapshot) => {
    stopGeneration()
    stopSparring()
    const defaults = createDefaultBrainState()
    const restoredReadings = snapshot.readingLogs ?? []
    const restoredBeliefs = snapshot.beliefs ?? defaults.beliefs
    const restoredEpisodes =
      snapshot.episodes && snapshot.episodes.length > 0
        ? snapshot.episodes
        : [
            ...restoredBeliefs.slice(1).map(buildEpisodeFromBelief),
            ...restoredReadings.filter((r) => r.passedImmune).map(buildEpisodeFromReading),
          ].sort((a, b) => a.createdAt - b.createdAt)
    const cleanedGenome: DnaGenome = {
      ...snapshot.genome,
      thoughtPrompt: sanitizeThoughtPrompt(snapshot.genome.thoughtPrompt),
    }
    setBrain({
      genome: cleanedGenome,
      genomeHistory: snapshot.genomeHistory?.length ? snapshot.genomeHistory : [cleanedGenome],
      metabolism: snapshot.metabolism,
      graph: snapshot.graph,
      workingThoughts: snapshot.workingThoughts ?? '',
      notes: snapshot.notes ?? [],
      messages: snapshot.messages ?? [],
      identity: snapshot.identity ?? defaults.identity,
      beliefs: restoredBeliefs,
      sparringMessages: snapshot.sparringMessages ?? [],
      readingLogs: restoredReadings,
      episodes: restoredEpisodes,
    })
    pushMindLog('thought', 'RESTORE', '已從 JSON 快照還原完整大腦狀態。')
  }

  const handleBackfillVectors = async () => {
    if (isBackfillingVectors) return
    if (!getAvailableEmbeddingProvider(settings)) {
      setVectorNotice('請先在設定中填入 Gemini 或 OpenAI API Key（非體驗模式）。')
      return
    }
    const pending = brainRef.current.episodes.filter(
      (ep) => !ep.embedding || ep.embedding.length === 0
    )
    if (pending.length === 0) {
      setVectorNotice('所有記憶都已經完成 256 維向量化！')
      return
    }

    setIsBackfillingVectors(true)
    setVectorNotice(`正在補算 ${Math.min(40, pending.length)} 條記憶的 256 維向量…`)
    let done = 0
    let lastErr = ''
    for (const ep of pending.slice(0, 40)) {
      const { result, error } = await embedTextDetailed(
        buildEpisodeEmbeddingText(ep),
        settings,
        'document',
        9000
      )
      if (!result) {
        if (error) lastErr = error
        continue
      }
      done++
      setBrain((prev) => ({
        ...prev,
        episodes: prev.episodes.map((item) =>
          item.id === ep.id
            ? { ...item, embedding: result.vector, embeddingModel: result.model }
            : item
        ),
      }))
    }
    if (done > 0) {
      const msg = `已完成 ${done} 條記憶的 256 維向量化！${lastErr ? `（另有部分失敗：${lastErr}）` : ''}`
      setVectorNotice(msg)
      pushMindLog('memory', 'VEC-RAG', msg)
    } else {
      const msg = `向量化失敗：${lastErr || '請檢查 API Key 或網路連線'}`
      setVectorNotice(msg)
      pushMindLog('error', 'VEC-RAG', msg)
    }
    setIsBackfillingVectors(false)
  }

  const handleClearAll = () => {
    stopGeneration()
    stopSparring()
    void clearAllAiboData()
    setSettings(structuredClone(DEFAULT_SETTINGS))
    setBrain(createDefaultBrainState())
    setDailyUsage(resetDailyUsage())
    setCaption('記憶與自我檔案已重置，我們重新開始互相認識吧。')
  }

  const handleGomokuFinished = useCallback(
    (summary: GomokuGameSummary) => {
      setGomokuStats((prev) => {
        const next: GomokuStats = {
          userWins: prev.userWins + (summary.outcome === 'user_win' ? 1 : 0),
          aiboWins: prev.aiboWins + (summary.outcome === 'aibo_win' ? 1 : 0),
          draws: prev.draws + (summary.outcome === 'draw' ? 1 : 0),
        }
        try {
          localStorage.setItem('aibo_web_gomoku_stats_v1', JSON.stringify(next))
        } catch {
          // Ignore storage error
        }
        return next
      })

      const now = Date.now()
      const owner = brainRef.current.genome.ownerName
      const outcomeLabel =
        summary.outcome === 'user_win'
          ? `${owner}贏了`
          : summary.outcome === 'aibo_win'
          ? 'Aibo贏了'
          : '雙方和局'
      const body = `${owner}與Aibo下五子棋(${summary.difficulty})共${summary.moveCount}手>${outcomeLabel}`
      const ep: EpisodicMemory = {
        id: createId('ep'),
        kind: 'chat',
        dsl: encodeFallbackDsl({
          kind: 'chat',
          subject: '五子棋對弈',
          body,
          timestamp: now,
        }),
        keywords: extractMemoryKeywords(`五子棋 對弈 ${outcomeLabel} ${owner}`, ['五子棋']),
        gloss: `五子棋對弈（${summary.moveCount} 手）：${outcomeLabel}`,
        sourceChars: body.length + 24,
        salience: 7,
        createdAt: now,
      }

      setBrain((prev) => ({
        ...prev,
        episodes: [...prev.episodes, ep],
        graph: upsertEntityLinks(
          prev.graph,
          [
            {
              source: 'user',
              target: '五子棋',
              relation: '一起下過',
              category: '日常生活',
              tier: 'archival',
            },
          ],
          `下完一盤五子棋（${summary.moveCount} 手，${outcomeLabel}）`
        ),
      }))
      attachEmbeddingToEpisode(ep)
      pushMindLog('memory', 'GOMOKU', `五子棋紀錄已封存：${outcomeLabel}（共 ${summary.moveCount} 手）`)
    },
    [attachEmbeddingToEpisode, pushMindLog]
  )

  const handleChessFinished = useCallback(
    (summary: ChessGameSummary) => {
      setChessStats((prev) => {
        const next: ChessStats = {
          userWins: prev.userWins + (summary.outcome === 'user_win' ? 1 : 0),
          aiboWins: prev.aiboWins + (summary.outcome === 'aibo_win' ? 1 : 0),
          draws: prev.draws + (summary.outcome === 'draw' ? 1 : 0),
        }
        try {
          localStorage.setItem('aibo_web_chess_stats_v1', JSON.stringify(next))
        } catch {
          // Ignore storage error
        }
        return next
      })

      const now = Date.now()
      const owner = brainRef.current.genome.ownerName
      const outcomeLabel =
        summary.outcome === 'user_win'
          ? `${owner}將死獲勝`
          : summary.outcome === 'aibo_win'
          ? 'Aibo將死獲勝'
          : summary.reason
      const body = `${owner}與Aibo下西洋棋(${summary.difficulty})共${summary.moveCount}步>${outcomeLabel}`
      const ep: EpisodicMemory = {
        id: createId('ep'),
        kind: 'chat',
        dsl: encodeFallbackDsl({
          kind: 'chat',
          subject: '西洋棋對弈',
          body,
          timestamp: now,
        }),
        keywords: extractMemoryKeywords(`西洋棋 對弈 ${outcomeLabel} ${owner}`, ['西洋棋']),
        gloss: `西洋棋對弈（${summary.moveCount} 步）：${outcomeLabel}`,
        sourceChars: body.length + 24,
        salience: 7,
        createdAt: now,
      }

      setBrain((prev) => ({
        ...prev,
        episodes: [...prev.episodes, ep],
        graph: upsertEntityLinks(
          prev.graph,
          [
            {
              source: 'user',
              target: '西洋棋',
              relation: '一起下過',
              category: '日常生活',
              tier: 'archival',
            },
          ],
          `下完一盤西洋棋（${summary.moveCount} 步，${outcomeLabel}）`
        ),
      }))
      attachEmbeddingToEpisode(ep)
      pushMindLog('memory', 'CHESS', `西洋棋紀錄已封存：${outcomeLabel}（共 ${summary.moveCount} 步）`)
    },
    [attachEmbeddingToEpisode, pushMindLog]
  )

  const handleDiscussGomoku = useCallback(
    (opener: string, summaryThought: string) => {
      setBrain((prev) => ({
        ...prev,
        messages: [
          ...prev.messages,
          {
            id: createId('msg'),
            role: 'assistant',
            content: opener,
            thought: summaryThought,
            createdAt: Date.now(),
            isProactive: true,
          },
        ],
      }))
      setMode('friendship')
      setActiveExpression('3clever')
      setCaption('回聊天室復盤剛才那盤棋！')
    },
    []
  )

  const neuronCount = brain.graph.nodes.filter((n) => n.type !== 'origin').length
  const stageMeta = ACQUAINTANCE_STAGE_META[brain.identity.acquaintanceStage]
  const canVectorize = Boolean(getAvailableEmbeddingProvider(settings))
  const unsharedReading = [...brain.readingLogs]
    .reverse()
    .find((r) => r.passedImmune && !r.sharedWithFriend)

  return (
    <div className="app-shell">
      <TopBar
        companionName={brain.genome.companionName}
        dnaVersion={brain.genome.version}
        neuronCount={neuronCount}
        settings={settings}
        mindOpen={mindOpen}
        onToggleMind={() => setMindOpen((v) => !v)}
        onOpenEvolution={() => setEvolutionOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onCycleTheme={(next: ThemeMode) => setSettings((prev) => ({ ...prev, theme: next }))}
      />

      <main className="studio-workspace">
        <Live2DStage
          companionName={brain.genome.companionName}
          live2dEnabled={settings.live2dEnabled}
          activeExpression={activeExpression}
          metabolism={brain.metabolism}
          caption={caption}
          isSpeaking={isStreaming || isSparringStreaming}
          onClearCaption={() => setCaption('')}
          onSelectExpression={setActiveExpression}
          onToggleLive2d={() =>
            setSettings((prev) => ({ ...prev, live2dEnabled: !prev.live2dEnabled }))
          }
          onTapCompanion={handleTapCompanion}
        />

        <div className="right-workspace">
          {/* Mode Switcher + Solo Reflection Bridge */}
          <div className="mode-bar">
            <div className="mode-segmented" role="tablist" aria-label="切換交友、養成與棋室模式">
              <button
                id="btn-mode-friendship"
                type="button"
                role="tab"
                aria-selected={mode === 'friendship'}
                className={`mode-pill ${mode === 'friendship' ? 'active' : ''}`}
                onClick={() => setMode('friendship')}
              >
                <Users size={13} />
                <span>交友模式</span>
                <span className="mode-badge">{stageMeta.label}</span>
              </button>

              <button
                id="btn-mode-cultivation"
                type="button"
                role="tab"
                aria-selected={mode === 'cultivation'}
                className={`mode-pill ${mode === 'cultivation' ? 'active' : ''}`}
                onClick={() => setMode('cultivation')}
              >
                <Compass size={13} />
                <span>養成模式</span>
                <span className="mode-badge">
                  {brain.readingLogs.length > 0
                    ? `${brain.readingLogs.length} 筆記`
                    : `${brain.beliefs.length} 觀點`}
                </span>
              </button>

              <button
                id="btn-mode-gomoku"
                type="button"
                role="tab"
                aria-selected={mode === 'gomoku'}
                className={`mode-pill ${mode === 'gomoku' ? 'active' : ''}`}
                onClick={() => setMode('gomoku')}
              >
                <Crown size={13} />
                <span>棋室</span>
                <span className="mode-badge">
                  {gameTab === 'chess' ? '西洋棋' : '五子棋'}
                </span>
              </button>
            </div>

            {mode === 'friendship' && (
              <button
                id="btn-solo-reflection"
                type="button"
                className="btn btn-secondary reflect-btn"
                disabled={isReflectingSolo || isStreaming}
                onClick={handleRunSoloReflection}
                title="讓 Aibo 獨處回顧剛剛的對話，誠實檢討有沒有過度迎合"
              >
                {isReflectingSolo ? <Loader2 size={13} className="spin" /> : <Coffee size={13} />}
                <span>{isReflectingSolo ? '沉澱中' : '獨處沉澱'}</span>
              </button>
            )}
          </div>

          {mode === 'friendship' ? (
            <ChatPanel
              companionName={brain.genome.companionName}
              ownerName={brain.genome.ownerName}
              stageLabel={stageMeta.label}
              beliefCount={brain.beliefs.length}
              lastReflectionSummary={brain.identity.lastSoloReflection?.summary}
              lastReflectionQuestion={brain.identity.lastSoloReflection?.newQuestion}
              unsharedReading={unsharedReading}
              messages={brain.messages}
              isStreaming={isStreaming}
              settings={settings}
              dailyUsage={dailyUsage}
              onSend={handleSend}
              onStop={stopGeneration}
              onRegenerate={handleRegenerate}
              onClearChat={() => setBrain((prev) => ({ ...prev, messages: [] }))}
              onRateMessage={handleRateMessage}
              onDiscussReading={handleDiscussReading}
              onOpenSettings={() => setSettingsOpen(true)}
              onOpenMind={() => setMindOpen(true)}
              onSwitchToCultivation={() => setMode('cultivation')}
            />
          ) : mode === 'gomoku' ? (
            <section className="gomoku-panel thin-scroll" aria-label="Aibo 棋室">
              <div className="game-room-subbar">
                <div className="tabs-pill-group" style={{ gridTemplateColumns: '1fr 1fr' }}>
                  <button
                    id="tab-game-gomoku"
                    type="button"
                    className={`tab-btn ${gameTab === 'gomoku' ? 'active' : ''}`}
                    onClick={() => setGameTab('gomoku')}
                  >
                    <Grid3X3 size={13} />
                    <span>五子棋 (15×15)</span>
                  </button>
                  <button
                    id="tab-game-chess"
                    type="button"
                    className={`tab-btn ${gameTab === 'chess' ? 'active' : ''}`}
                    onClick={() => setGameTab('chess')}
                  >
                    <Crown size={13} />
                    <span>西洋棋 (8×8)</span>
                  </button>
                </div>
              </div>

              {gameTab === 'gomoku' ? (
                <GomokuPanel
                  companionName={brain.genome.companionName}
                  ownerName={brain.genome.ownerName}
                  stats={gomokuStats}
                  onSetExpression={setActiveExpression}
                  onSetCaption={setCaption}
                  onGameFinished={handleGomokuFinished}
                  onDiscussGame={handleDiscussGomoku}
                />
              ) : (
                <ChessPanel
                  companionName={brain.genome.companionName}
                  ownerName={brain.genome.ownerName}
                  stats={chessStats}
                  onSetExpression={setActiveExpression}
                  onSetCaption={setCaption}
                  onGameFinished={handleChessFinished}
                  onDiscussGame={handleDiscussGomoku}
                />
              )}
            </section>
          ) : (
            <CultivationPanel
              companionName={brain.genome.companionName}
              identity={brain.identity}
              metabolism={brain.metabolism}
              beliefs={brain.beliefs}
              readingLogs={brain.readingLogs}
              sparringMessages={brain.sparringMessages}
              isThinkingSolo={isThinkingSolo}
              soloError={soloError}
              isReadingWeb={isReadingWeb}
              readingError={readingError}
              isSyncingCloud={isSyncingCloud}
              cloudSyncNotice={cloudSyncNotice}
              likedVoiceCount={
                extractLikedVoiceSamples(brain.messages, brain.sparringMessages, 4).length
              }
              isSparringStreaming={isSparringStreaming}
              onRunSoloTopic={handleRunSoloTopic}
              onDeleteBelief={(id) =>
                setBrain((prev) => ({
                  ...prev,
                  beliefs: prev.beliefs.filter((b) => b.id !== id),
                }))
              }
              onRunAutonomousReading={handleRunAutonomousReading}
              onSyncCloudDiary={() => void syncCloudDiary(true)}
              onDeleteReadingLog={(id) =>
                setBrain((prev) => ({
                  ...prev,
                  readingLogs: prev.readingLogs.filter((r) => r.id !== id),
                }))
              }
              onDiscussReading={handleDiscussReading}
              onSendSparring={handleSendSparring}
              onStopSparring={stopSparring}
              onClearSparring={() => setBrain((prev) => ({ ...prev, sparringMessages: [] }))}
              onRateSparring={handleRateSparring}
              onAddIdentityTag={handleAddIdentityTag}
              onRemoveIdentityTag={handleRemoveIdentityTag}
              onSwitchToFriendship={() => setMode('friendship')}
            />
          )}
        </div>
      </main>

      <MindDrawer
        isOpen={mindOpen}
        graph={brain.graph}
        episodes={brain.episodes}
        canVectorize={canVectorize}
        isBackfillingVectors={isBackfillingVectors}
        vectorNotice={vectorNotice}
        mindLogs={mindLogs}
        workingThoughts={brain.workingThoughts}
        notes={brain.notes}
        onClose={() => setMindOpen(false)}
        onAddNeuron={(label: string, relation: string, category: NeuronCategory) =>
          setBrain((prev) => ({
            ...prev,
            graph: upsertEntityLinks(
              prev.graph,
              [{ source: 'user', target: label, relation, category, tier: 'core' }],
              `手動新增節點：${label}`
            ),
          }))
        }
        onToggleNodeTier={(nodeId: string) =>
          setBrain((prev) => ({ ...prev, graph: toggleNodeTier(prev.graph, nodeId) }))
        }
        onDeleteNode={(nodeId: string) =>
          setBrain((prev) => ({ ...prev, graph: deleteNodeById(prev.graph, nodeId) }))
        }
        onDeleteEpisode={(episodeId: string) =>
          setBrain((prev) => ({
            ...prev,
            episodes: prev.episodes.filter((ep) => ep.id !== episodeId),
          }))
        }
        onBackfillVectors={() => void handleBackfillVectors()}
        onRunDecay={() => {
          setBrain((prev) => ({ ...prev, graph: decayMemory(prev.graph) }))
          pushMindLog('memory', 'DECAY', '已手動執行一次海馬體自然遺忘衰減。')
        }}
        onReplaceGraph={(next: HippocampusGraph) =>
          setBrain((prev) => ({ ...prev, graph: next }))
        }
        onDeleteNote={(noteId: string) =>
          setBrain((prev) => ({ ...prev, notes: prev.notes.filter((n) => n.id !== noteId) }))
        }
        onClearMindLogs={() => setMindLogs([])}
      />

      <EvolutionModal
        isOpen={evolutionOpen}
        settings={settings}
        genome={brain.genome}
        genomeHistory={brain.genomeHistory}
        graph={brain.graph}
        workingThoughts={brain.workingThoughts}
        metabolism={brain.metabolism}
        messages={brain.messages}
        sparringMessages={brain.sparringMessages}
        onClose={() => setEvolutionOpen(false)}
        onApplyGenome={handleApplyGenome}
        onRollbackGenome={handleRollbackGenome}
      />

      <SettingsModal
        isOpen={settingsOpen}
        settings={settings}
        dailyUsage={dailyUsage}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={setSettings}
        onResetUsage={() => setDailyUsage(resetDailyUsage())}
        onExportBackup={() => {
          const now = new Date()
          const pad = (n: number) => String(n).padStart(2, '0')
          const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(
            now.getHours()
          )}${pad(now.getMinutes())}`
          downloadTextFile(
            `aibo-web-backup-${stamp}.json`,
            exportFullBackupJson(brain),
            'application/json'
          )
        }}
        onImportBackup={handleImportBackup}
        onClearAll={handleClearAll}
      />
    </div>
  )
}
