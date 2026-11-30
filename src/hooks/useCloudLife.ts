import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react'
import { fetchCloudDiary, filterNewCloudEntries } from '../services/cloudDiary'
import { generateProactiveWhisper } from '../services/evolutionEngine'
import { upsertEntityLinks } from '../services/hippocampus'
import { buildEpisodeFromReading } from '../services/memoryCodec'
import { recoverMetabolism } from '../services/metabolism'
import { READING_KIND_META, runAutonomousReading } from '../services/readingEngine'
import type { PersistedBrainState } from '../services/storage'
import type {
  AppSettings,
  EpisodicMemory,
  ExpressionId,
  MindLogEntry,
  ReadingLog,
} from '../types/aibo'
import { createId } from '../utils/id'

interface UseCloudLifeOptions {
  hydrated: boolean
  settings: AppSettings
  isStreaming: boolean
  isSparringStreaming: boolean
  isReadingWeb: boolean
  brainRef: MutableRefObject<PersistedBrainState>
  initialLastActiveRef: MutableRefObject<number | null>
  lastInteractionRef: MutableRefObject<number>
  setBrain: Dispatch<SetStateAction<PersistedBrainState>>
  setActiveExpression: Dispatch<SetStateAction<ExpressionId>>
  setCaption: Dispatch<SetStateAction<string>>
  attachEmbeddingToEpisode: (ep: EpisodicMemory) => void
  pushMindLog: (kind: MindLogEntry['kind'], tag: string, content: string) => void
}

/**
 * Drives Aibo's autonomous life loop:
 * 1) One-way sync of GitHub Actions cloud diary on startup & on demand.
 * 2) Offline life catch-up when the user returns after >= 3 hours away.
 * 3) Idle autonomous pulse (50% real autonomous exploration + proactive share, 50% casual whisper).
 */
export function useCloudLife({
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
}: UseCloudLifeOptions) {
  const [isSyncingCloud, setIsSyncingCloud] = useState(false)
  const [cloudSyncNotice, setCloudSyncNotice] = useState<string | null>(null)

  const startupAutoRanRef = useRef(false)
  const syncingCloudRef = useRef(false)
  const pulseBusyRef = useRef(false)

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
            category:
              entry.kind === 'life' || entry.kind === 'social'
                ? ('日常生活' as const)
                : ('外部知識' as const),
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
    [attachEmbeddingToEpisode, brainRef, pushMindLog, setActiveExpression, setBrain, setCaption]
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
  }, [
    attachEmbeddingToEpisode,
    brainRef,
    hydrated,
    initialLastActiveRef,
    pushMindLog,
    setActiveExpression,
    setBrain,
    setCaption,
    settings,
    syncCloudDiary,
  ])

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
        pushMindLog('thought', 'PULSE-READ', '閒置自主脈動：自己去逛新聞、書單、生活奇趣或社群…')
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
    brainRef,
    hydrated,
    isReadingWeb,
    isSparringStreaming,
    isStreaming,
    lastInteractionRef,
    pushMindLog,
    setActiveExpression,
    setBrain,
    setCaption,
    settings,
  ])

  return {
    isSyncingCloud,
    cloudSyncNotice,
    syncCloudDiary,
  }
}
