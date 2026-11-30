import { Coffee, Compass, Crown, Loader2, Users } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { ChatPanel } from './components/ChatPanel'
import { Live2DStage } from './components/Live2DStage'
import { TopBar } from './components/TopBar'
import {
  ACQUAINTANCE_STAGE_META,
  deriveAcquaintanceStage,
} from './config/defaultGenome'
import { DEFAULT_SETTINGS, getActiveModelId } from './config/providers'
import type { GameRoomTab } from './features/games/GameRoomPanel'
import { useCloudLife } from './hooks/useCloudLife'
import { useCultivationActions } from './hooks/useCultivationActions'
import { useGameMemories } from './hooks/useGameMemories'
import { useVectorBackfill } from './hooks/useVectorBackfill'
import { didEndWithQuestion, extractLikedVoiceSamples } from './services/agentHarness'
import { splitThoughtAndSpeech, streamChatResponse } from './services/aiClient'
import { runBackgroundReflection } from './services/evolutionEngine'
import {
  decayMemory,
  deleteNodeById,
  toggleNodeTier,
  upsertEntityLinks,
} from './services/hippocampus'
import {
  buildEpisodeFromBelief,
  buildEpisodeFromReading,
  recallEpisodicMemories,
} from './services/memoryCodec'
import {
  getTimeContext,
  recoverMetabolism,
  suggestExpressionFromContext,
  updateMetabolismAfterTurn,
} from './services/metabolism'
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
import { embedText, getAvailableEmbeddingProvider } from './services/vectorMemory'
import type {
  AgentActivity,
  AiboStateSnapshot,
  AppMode,
  AppSettings,
  ChatMessage,
  DailyUsageStore,
  DnaGenome,
  ExpressionId,
  HippocampusGraph,
  ImageAttachment,
  MindLogEntry,
  NeuronCategory,
  RlhfRating,
  SelfBelief,
  ThemeMode,
} from './types/aibo'
import { createId } from './utils/id'

const GameRoomPanel = lazy(() => import('./features/games/GameRoomPanel'))
const CultivationPanel = lazy(() => import('./components/CultivationPanel'))
const MindDrawer = lazy(() =>
  import('./components/MindDrawer').then((m) => ({ default: m.MindDrawer }))
)
const EvolutionModal = lazy(() =>
  import('./components/EvolutionModal').then((m) => ({ default: m.EvolutionModal }))
)
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
)

function LazyPanelFallback({ label }: { label: string }) {
  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        padding: 32,
        color: 'var(--text-secondary)',
        fontSize: 13,
      }}
    >
      <Loader2 size={15} className="spin" />
      <span>{label}</span>
    </div>
  )
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings())
  const [brain, setBrain] = useState<PersistedBrainState>(() => createDefaultBrainState())
  const [hydrated, setHydrated] = useState(false)
  const [dailyUsage, setDailyUsage] = useState<DailyUsageStore>(() => loadDailyUsage())

  const [mode, setMode] = useState<AppMode>('friendship')
  const [gameTab, setGameTab] = useState<GameRoomTab>('gomoku')
  const [activeExpression, setActiveExpression] = useState<ExpressionId>('default')
  const [caption, setCaption] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)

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
  const brainRef = useRef(brain)
  const lastInteractionRef = useRef(0)
  const initialLastActiveRef = useRef<number | null>(null)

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

  const {
    isBackfillingVectors,
    vectorNotice,
    attachEmbeddingToEpisode,
    handleBackfillVectors,
  } = useVectorBackfill({
    settings,
    brainRef,
    setBrain,
    pushMindLog,
  })

  const {
    gomokuStats,
    chessStats,
    handleGomokuFinished,
    handleChessFinished,
    handleDiscussGame,
  } = useGameMemories({
    brainRef,
    setBrain,
    setMode,
    setActiveExpression,
    setCaption,
    attachEmbeddingToEpisode,
    pushMindLog,
  })

  const {
    isSparringStreaming,
    isThinkingSolo,
    soloError,
    isReadingWeb,
    readingError,
    isReflectingSolo,
    stopSparring,
    handleRunSoloTopic,
    handleRunAutonomousReading,
    handleDiscussReading,
    handleSendSparring,
    handleRunSoloReflection,
  } = useCultivationActions({
    settings,
    isStreaming,
    brainRef,
    setBrain,
    setMode,
    setActiveExpression,
    setCaption,
    attachEmbeddingToEpisode,
    pushMindLog,
  })

  const { isSyncingCloud, cloudSyncNotice, syncCloudDiary } = useCloudLife({
    hydrated,
    settings,
    isStreaming,
    isSparringStreaming,
    isReadingWeb,
    brainRef,
    initialLastActiveRef,
    lastInteractionRef,
    setBrain,
    setActiveExpression,
    setCaption,
    attachEmbeddingToEpisode,
    pushMindLog,
  })

  const stopGeneration = useCallback(() => {
    abortRef.current?.abort()
    abortRef.current = null
    setIsStreaming(false)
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

  const handleClearAll = () => {
    stopGeneration()
    stopSparring()
    void clearAllAiboData()
    setSettings(structuredClone(DEFAULT_SETTINGS))
    setBrain(createDefaultBrainState())
    setDailyUsage(resetDailyUsage())
    setCaption('記憶與自我檔案已重置，我們重新開始互相認識吧。')
  }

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
            <Suspense fallback={<LazyPanelFallback label="正在準備棋盤…" />}>
              <GameRoomPanel
                companionName={brain.genome.companionName}
                ownerName={brain.genome.ownerName}
                gameTab={gameTab}
                gomokuStats={gomokuStats}
                chessStats={chessStats}
                onSelectGameTab={setGameTab}
                onSetExpression={setActiveExpression}
                onSetCaption={setCaption}
                onGomokuFinished={handleGomokuFinished}
                onChessFinished={handleChessFinished}
                onDiscussGame={handleDiscussGame}
              />
            </Suspense>
          ) : (
            <Suspense fallback={<LazyPanelFallback label="正在開啟養成空間…" />}>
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
            </Suspense>
          )}
        </div>
      </main>

      {mindOpen && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {evolutionOpen && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {settingsOpen && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}
    </div>
  )
}
