import { BookOpen, Compass, Swords, UserCheck } from 'lucide-react'
import { useState } from 'react'
import {
  ReadingRoomTab,
  type ReadingRequestOptions,
} from '../features/cultivation/ReadingRoomTab'
import {
  SelfProfileTab,
  type IdentityTagField,
} from '../features/cultivation/SelfProfileTab'
import { SoloThinkingTab } from '../features/cultivation/SoloThinkingTab'
import { SparringTab } from '../features/cultivation/SparringTab'
import type {
  ChatMessage,
  MetabolismState,
  ReadingLog,
  RlhfRating,
  SelfBelief,
  SelfIdentity,
} from '../types/aibo'

export type { ReadingRequestOptions }

type CultivationTab = 'solo' | 'reading' | 'sparring' | 'self'

interface CultivationPanelProps {
  companionName: string
  identity: SelfIdentity
  metabolism: MetabolismState
  beliefs: SelfBelief[]
  readingLogs: ReadingLog[]
  sparringMessages: ChatMessage[]
  isThinkingSolo: boolean
  soloError: string | null
  isReadingWeb: boolean
  readingError: string | null
  isSyncingCloud: boolean
  cloudSyncNotice: string | null
  likedVoiceCount: number
  isSparringStreaming: boolean
  onRunSoloTopic: (topic: string, useWiki: boolean) => void
  onDeleteBelief: (id: string) => void
  onRunAutonomousReading: (opts: ReadingRequestOptions) => void
  onSyncCloudDiary: () => void
  onDeleteReadingLog: (id: string) => void
  onDiscussReading: (log: ReadingLog) => void
  onSendSparring: (text: string) => void
  onStopSparring: () => void
  onClearSparring: () => void
  onRateSparring: (messageId: string, rating: RlhfRating) => void
  onAddIdentityTag: (field: IdentityTagField, value: string) => void
  onRemoveIdentityTag: (field: IdentityTagField, value: string) => void
  onSwitchToFriendship: () => void
}

export function CultivationPanel({
  companionName,
  identity,
  metabolism,
  beliefs,
  readingLogs,
  sparringMessages,
  isThinkingSolo,
  soloError,
  isReadingWeb,
  readingError,
  isSyncingCloud,
  cloudSyncNotice,
  likedVoiceCount,
  isSparringStreaming,
  onRunSoloTopic,
  onDeleteBelief,
  onRunAutonomousReading,
  onSyncCloudDiary,
  onDeleteReadingLog,
  onDiscussReading,
  onSendSparring,
  onStopSparring,
  onClearSparring,
  onRateSparring,
  onAddIdentityTag,
  onRemoveIdentityTag,
  onSwitchToFriendship,
}: CultivationPanelProps) {
  const [subTab, setSubTab] = useState<CultivationTab>('reading')

  return (
    <section className="cultivation-panel" aria-label="Aibo 獨立思考養成模式">
      <div className="cultivation-subbar">
        <div className="tabs-pill-group cols-4">
          <button
            id="tab-cult-reading"
            type="button"
            className={`tab-btn ${subTab === 'reading' ? 'active' : ''}`}
            onClick={() => setSubTab('reading')}
          >
            <BookOpen size={13} />
            <span>閱讀漫遊</span>
          </button>
          <button
            id="tab-cult-solo"
            type="button"
            className={`tab-btn ${subTab === 'solo' ? 'active' : ''}`}
            onClick={() => setSubTab('solo')}
          >
            <Compass size={13} />
            <span>自主思辨</span>
          </button>
          <button
            id="tab-cult-sparring"
            type="button"
            className={`tab-btn ${subTab === 'sparring' ? 'active' : ''}`}
            onClick={() => setSubTab('sparring')}
          >
            <Swords size={13} />
            <span>思辨對練</span>
          </button>
          <button
            id="tab-cult-self"
            type="button"
            className={`tab-btn ${subTab === 'self' ? 'active' : ''}`}
            onClick={() => setSubTab('self')}
          >
            <UserCheck size={13} />
            <span>我是誰</span>
          </button>
        </div>
      </div>

      {subTab === 'reading' && (
        <ReadingRoomTab
          companionName={companionName}
          identity={identity}
          metabolism={metabolism}
          readingLogs={readingLogs}
          isReadingWeb={isReadingWeb}
          readingError={readingError}
          isSyncingCloud={isSyncingCloud}
          cloudSyncNotice={cloudSyncNotice}
          onRunAutonomousReading={onRunAutonomousReading}
          onSyncCloudDiary={onSyncCloudDiary}
          onDeleteReadingLog={onDeleteReadingLog}
          onDiscussReading={onDiscussReading}
          onSwitchToFriendship={onSwitchToFriendship}
        />
      )}

      {subTab === 'solo' && (
        <SoloThinkingTab
          companionName={companionName}
          beliefs={beliefs}
          isThinkingSolo={isThinkingSolo}
          soloError={soloError}
          onRunSoloTopic={onRunSoloTopic}
          onDeleteBelief={onDeleteBelief}
          onSwitchToFriendship={onSwitchToFriendship}
        />
      )}

      {subTab === 'sparring' && (
        <SparringTab
          companionName={companionName}
          sparringMessages={sparringMessages}
          isSparringStreaming={isSparringStreaming}
          onSendSparring={onSendSparring}
          onStopSparring={onStopSparring}
          onClearSparring={onClearSparring}
          onRateSparring={onRateSparring}
        />
      )}

      {subTab === 'self' && (
        <SelfProfileTab
          identity={identity}
          beliefCount={beliefs.length}
          likedVoiceCount={likedVoiceCount}
          onAddIdentityTag={onAddIdentityTag}
          onRemoveIdentityTag={onRemoveIdentityTag}
        />
      )}
    </section>
  )
}

export default CultivationPanel
