import {
  useCallback,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react'
import { getActiveModelId } from '../config/providers'
import type { ReadingRequestOptions } from '../features/cultivation/ReadingRoomTab'
import { extractLikedVoiceSamples } from '../services/agentHarness'
import { splitThoughtAndSpeech, streamChatResponse } from '../services/aiClient'
import {
  buildSparringSystemPrompt,
  runSoloCultivation,
  runSoloReflection,
} from '../services/cultivationEngine'
import { upsertEntityLinks } from '../services/hippocampus'
import { buildEpisodeFromBelief, buildEpisodeFromReading } from '../services/memoryCodec'
import { READING_KIND_META, runAutonomousReading } from '../services/readingEngine'
import type { PersistedBrainState } from '../services/storage'
import type {
  AppMode,
  AppSettings,
  ChatMessage,
  EpisodicMemory,
  ExpressionId,
  MindLogEntry,
  ReadingLog,
} from '../types/aibo'
import { createId } from '../utils/id'

interface UseCultivationActionsOptions {
  settings: AppSettings
  isStreaming: boolean
  brainRef: MutableRefObject<PersistedBrainState>
  setBrain: Dispatch<SetStateAction<PersistedBrainState>>
  setMode: Dispatch<SetStateAction<AppMode>>
  setActiveExpression: Dispatch<SetStateAction<ExpressionId>>
  setCaption: Dispatch<SetStateAction<string>>
  attachEmbeddingToEpisode: (ep: EpisodicMemory) => void
  pushMindLog: (kind: MindLogEntry['kind'], tag: string, content: string) => void
}

/**
 * Encapsulates Aibo's Cultivation & Solo Reflection workflows:
 * - Solo independent thinking (自主思辨)
 * - Autonomous web reading / co-reading / anime & manga / social browsing (閱讀漫遊)
 * - Sparring debate thread (思辨對練)
 * - Post-chat solo reflection (獨處沉澱)
 */
export function useCultivationActions({
  settings,
  isStreaming,
  brainRef,
  setBrain,
  setMode,
  setActiveExpression,
  setCaption,
  attachEmbeddingToEpisode,
  pushMindLog,
}: UseCultivationActionsOptions) {
  const [isSparringStreaming, setIsSparringStreaming] = useState(false)
  const [isThinkingSolo, setIsThinkingSolo] = useState(false)
  const [soloError, setSoloError] = useState<string | null>(null)
  const [isReadingWeb, setIsReadingWeb] = useState(false)
  const [readingError, setReadingError] = useState<string | null>(null)
  const [isReflectingSolo, setIsReflectingSolo] = useState(false)

  const sparAbortRef = useRef<AbortController | null>(null)

  const stopSparring = useCallback(() => {
    sparAbortRef.current?.abort()
    sparAbortRef.current = null
    setIsSparringStreaming(false)
  }, [])

  const handleRunSoloTopic = useCallback(
    async (topic: string, useWiki: boolean) => {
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
        pushMindLog(
          'evolution',
          'SELF_BELIEF',
          `自主思辨完成：「${createdBelief.topic}」→ ${createdBelief.stance}`
        )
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
    },
    [
      attachEmbeddingToEpisode,
      brainRef,
      isThinkingSolo,
      pushMindLog,
      setActiveExpression,
      setBrain,
      setCaption,
      settings,
    ]
  )

  const handleRunAutonomousReading = useCallback(
    async (opts: ReadingRequestOptions) => {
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
          ? '正在自己決定要看今日新聞、找書、翻小說、逛動漫還是滑社群…'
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
        setCaption(
          `看完${READING_KIND_META[createdLog.kind].short}「${createdLog.title.slice(0, 18)}」，寫好了心得！`
        )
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
    },
    [
      attachEmbeddingToEpisode,
      brainRef,
      isReadingWeb,
      pushMindLog,
      setActiveExpression,
      setBrain,
      setCaption,
      settings,
    ]
  )

  const handleDiscussReading = useCallback(
    (log: ReadingLog) => {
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
    },
    [pushMindLog, setActiveExpression, setBrain, setCaption, setMode]
  )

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
    [brainRef, isSparringStreaming, pushMindLog, setActiveExpression, setBrain, settings]
  )

  const handleRunSoloReflection = useCallback(async () => {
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
  }, [brainRef, isReflectingSolo, isStreaming, pushMindLog, setActiveExpression, setBrain, setCaption, settings])

  return {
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
  }
}
