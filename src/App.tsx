import { useCallback, useEffect, useRef, useState } from 'react'
import { ChatPanel } from './components/ChatPanel'
import { EvolutionModal } from './components/EvolutionModal'
import { Live2DStage } from './components/Live2DStage'
import { MindDrawer } from './components/MindDrawer'
import { SettingsModal } from './components/SettingsModal'
import { TopBar } from './components/TopBar'
import { DEFAULT_SETTINGS, getActiveModelId } from './config/providers'
import { splitThoughtAndSpeech, streamChatResponse } from './services/aiClient'
import { generateProactiveWhisper, runBackgroundReflection } from './services/evolutionEngine'
import {
  decayMemory,
  deleteNodeById,
  toggleNodeTier,
  upsertEntityLinks,
} from './services/hippocampus'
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
  saveBrainState,
  saveSettings,
  type PersistedBrainState,
} from './services/storage'
import {
  loadDailyUsage,
  resetDailyUsage,
  subscribeDailyUsage,
} from './services/usageTracker'
import type {
  AgentActivity,
  AiboStateSnapshot,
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
  ThemeMode,
} from './types/aibo'
import { createId } from './utils/id'

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings())
  const [brain, setBrain] = useState<PersistedBrainState>(() => createDefaultBrainState())
  const [hydrated, setHydrated] = useState(false)
  const [dailyUsage, setDailyUsage] = useState<DailyUsageStore>(() => loadDailyUsage())

  const [activeExpression, setActiveExpression] = useState<ExpressionId>('default')
  const [caption, setCaption] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [mindLogs, setMindLogs] = useState<MindLogEntry[]>(() => [
    {
      id: 'init-log',
      kind: 'thought',
      tag: 'SYSTEM',
      content: 'Aibo Web 純前端大腦初始化完成：資料驅動演化護盾與海馬體擴散激活檢索已就緒。',
      timestamp: Date.now(),
    },
  ])

  const [mindOpen, setMindOpen] = useState(false)
  const [evolutionOpen, setEvolutionOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const abortRef = useRef<AbortController | null>(null)
  const brainRef = useRef(brain)
  const lastInteractionRef = useRef(0)

  useEffect(() => {
    lastInteractionRef.current = Date.now()
  }, [])

  useEffect(() => {
    brainRef.current = brain
  }, [brain])

  // Hydrate full brain state from IndexedDB on startup & recover idle energy
  useEffect(() => {
    let mounted = true
    void loadBrainState().then((loaded) => {
      if (!mounted) return
      const recovered = recoverMetabolism(loaded.metabolism)
      setBrain({ ...loaded, metabolism: recovered })
      setHydrated(true)
      const timeSlot = getTimeContext().slot
      setCaption(`${timeSlot}好，${loaded.genome.ownerName}。我在書房裡等你喔。`)
    })
    return () => {
      mounted = false
    }
  }, [])

  // Persist settings & brain state
  useEffect(() => {
    saveSettings(settings)
  }, [settings])

  useEffect(() => {
    if (!hydrated) return
    void saveBrainState(brain)
  }, [brain, hydrated])

  // Subscribe to usage tracker events
  useEffect(() => {
    return subscribeDailyUsage(() => setDailyUsage(loadDailyUsage()))
  }, [])

  // Apply light/dark theme to <html data-theme="...">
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

  // Autonomous idle pulse (proactive gentle whisper when page stays open)
  useEffect(() => {
    if (!hydrated || !settings.autonomousPulse) return
    const interval = window.setInterval(() => {
      const idleMs = Date.now() - lastInteractionRef.current
      if (idleMs < brainRef.current.genome.autonomousPulseIntervalMs || isStreaming) return
      if (Math.random() > brainRef.current.genome.proactiveActionChance) return

      lastInteractionRef.current = Date.now()
      void generateProactiveWhisper({
        settings,
        genome: brainRef.current.genome,
        graph: brainRef.current.graph,
        workingThoughts: brainRef.current.workingThoughts,
      }).then((whisper) => {
        if (!whisper) return
        setCaption(whisper)
        setActiveExpression('3clever')
        pushMindLog('thought', 'PULSE', `閒置自主脈動觸發：${whisper}`)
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
    }, 60_000)
    return () => window.clearInterval(interval)
  }, [hydrated, isStreaming, pushMindLog, settings])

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
        const result = await streamChatResponse({
          settings,
          messages: historyForApi,
          signal: controller.signal,
          agent: {
            genome: brainRef.current.genome,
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
            setCaption(speech.slice(0, 140))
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
        if (thought) {
          pushMindLog('thought', 'THINK', thought)
        }

        const nextMetabolism = updateMetabolismAfterTurn(
          brainRef.current.metabolism,
          latestUserText,
          finalSpeech
        )

        setCaption(finalSpeech.slice(0, 160))
        setBrain((prev) => ({
          ...prev,
          metabolism: nextMetabolism,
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
        }))

        // Silent background reflection & graph extraction (zero latency impact)
        if (!controller.signal.aborted && settings.autoMemory && settings.backgroundReflect) {
          void runBackgroundReflection({
            settings,
            genome: brainRef.current.genome,
            userMessage: latestUserText,
            assistantMessage: finalSpeech,
            workingThoughts: brainRef.current.workingThoughts,
          }).then((reflected) => {
            if (reflected.links.length > 0 || reflected.updatedThought) {
              setBrain((prev) => ({
                ...prev,
                graph:
                  reflected.links.length > 0
                    ? upsertEntityLinks(prev.graph, reflected.links, reflected.summary)
                    : prev.graph,
                workingThoughts: reflected.updatedThought || prev.workingThoughts,
              }))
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
            m.id === assistantMsgId
              ? { ...m, content: msg, isError: true }
              : m
          ),
        }))
      } finally {
        if (abortRef.current === controller) abortRef.current = null
        setIsStreaming(false)
      }
    },
    [pushMindLog, settings]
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

    setBrain((prev) => ({
      ...prev,
      messages: [...base, placeholder],
    }))

    void runAssistantTurn(base.slice(-16), assistantId, lastUser.content)
  }, [isStreaming, runAssistantTurn, settings])

  const handleTapCompanion = () => {
    lastInteractionRef.current = Date.now()
    const top = brain.graph.nodes
      .filter((n) => n.type !== 'origin')
      .sort((a, b) => b.weight - a.weight)
    const picked = top[Math.floor(Math.random() * Math.min(4, top.length))]
    const greetings = [
      `我在聽喔，${brain.genome.ownerName}！`,
      picked
        ? `剛剛腦海裡閃過關於「${picked.label}」的記憶呢。`
        : '這裡的光線好舒服，想聊點什麼嗎？',
      `目前能量 ${Math.round(brain.metabolism.energy)}%，隨時可以陪你一起工作或放空。`,
    ]
    setActiveExpression('4OAO')
    setCaption(greetings[Math.floor(Math.random() * greetings.length)])
  }

  const handleApplyGenome = (next: DnaGenome) => {
    setBrain((prev) => ({
      ...prev,
      genome: next,
      genomeHistory: [...prev.genomeHistory.slice(-14), next],
    }))
    pushMindLog('evolution', 'EVOLVED', `安全套用 DNA v${next.version}：${next.evolutionReason || ''}`)
    setCaption(`靈魂已安全進化至 v${next.version}，感覺神清氣爽！`)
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

  const handleImportBackup = (snapshot: AiboStateSnapshot) => {
    stopGeneration()
    setBrain({
      genome: snapshot.genome,
      genomeHistory: snapshot.genomeHistory?.length ? snapshot.genomeHistory : [snapshot.genome],
      metabolism: snapshot.metabolism,
      graph: snapshot.graph,
      workingThoughts: snapshot.workingThoughts ?? '',
      notes: snapshot.notes ?? [],
      messages: snapshot.messages ?? [],
    })
    pushMindLog('thought', 'RESTORE', '已從 JSON 快照還原完整大腦狀態。')
  }

  const handleClearAll = () => {
    stopGeneration()
    void clearAllAiboData()
    setSettings(structuredClone(DEFAULT_SETTINGS))
    setBrain(createDefaultBrainState())
    setDailyUsage(resetDailyUsage())
    setCaption('記憶與設定已重置，我們重新認識一次吧。')
  }

  const neuronCount = brain.graph.nodes.filter((n) => n.type !== 'origin').length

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
          isSpeaking={isStreaming}
          onSelectExpression={setActiveExpression}
          onToggleLive2d={() =>
            setSettings((prev) => ({ ...prev, live2dEnabled: !prev.live2dEnabled }))
          }
          onTapCompanion={handleTapCompanion}
        />

        <ChatPanel
          companionName={brain.genome.companionName}
          ownerName={brain.genome.ownerName}
          messages={brain.messages}
          isStreaming={isStreaming}
          settings={settings}
          dailyUsage={dailyUsage}
          onSend={handleSend}
          onStop={stopGeneration}
          onRegenerate={handleRegenerate}
          onClearChat={() => setBrain((prev) => ({ ...prev, messages: [] }))}
          onRateMessage={handleRateMessage}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenMind={() => setMindOpen(true)}
        />
      </main>

      <MindDrawer
        isOpen={mindOpen}
        graph={brain.graph}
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
        onExportBackup={() =>
          downloadTextFile(
            `aibo-web-backup-${new Date().toISOString().slice(0, 10)}.json`,
            exportFullBackupJson(brain),
            'application/json'
          )
        }
        onImportBackup={handleImportBackup}
        onClearAll={handleClearAll}
      />
    </div>
  )
}
