import { BookOpenCheck, Loader2, Shuffle, Sparkles, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { CURATED_THINKING_TOPICS } from '../../services/cultivationEngine'
import type { BeliefConfidence, SelfBelief } from '../../types/aibo'

const CONFIDENCE_LABEL: Record<BeliefConfidence, string> = {
  tentative: '保留猶豫',
  moderate: '傾向支持',
  firm: '堅定立場',
}

const ORIGIN_LABEL: Record<SelfBelief['origin'], string> = {
  solo: '自主思辨',
  sparring: '對練體悟',
  reflection: '獨處沉澱',
}

interface SoloThinkingTabProps {
  companionName: string
  beliefs: SelfBelief[]
  isThinkingSolo: boolean
  soloError: string | null
  onRunSoloTopic: (topic: string, useWiki: boolean) => void
  onDeleteBelief: (id: string) => void
  onSwitchToFriendship: () => void
}

export function SoloThinkingTab({
  companionName,
  beliefs,
  isThinkingSolo,
  soloError,
  onRunSoloTopic,
  onDeleteBelief,
  onSwitchToFriendship,
}: SoloThinkingTabProps) {
  const [topicInput, setTopicInput] = useState('')
  const [useWiki, setUseWiki] = useState(false)

  const pickRandomTopic = () => {
    const unused = CURATED_THINKING_TOPICS.filter(
      (t) => !beliefs.some((b) => b.topic === t.topic)
    )
    const pool = unused.length > 0 ? unused : CURATED_THINKING_TOPICS
    const picked = pool[Math.floor(Math.random() * pool.length)]
    setTopicInput(picked.topic)
  }

  const handleSoloSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!topicInput.trim() || isThinkingSolo) return
    onRunSoloTopic(topicInput.trim(), useWiki)
    setTopicInput('')
  }

  return (
    <div className="chat-scroll thin-scroll">
      <div className="chat-container">
        <form className="section-block" onSubmit={handleSoloSubmit}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <strong style={{ fontSize: 13.5 }}>讓 {companionName} 獨立思考一個問題</strong>
            <button
              type="button"
              className="btn btn-ghost"
              style={{ padding: '4px 8px', fontSize: 12 }}
              onClick={pickRandomTopic}
            >
              <Shuffle size={13} />
              <span>隨機抽題</span>
            </button>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)' }}>
            不幫她預設答案——讓她自己提出疑問、挑戰主流說法，再選擇自己的立場與理由，累積成真正的「自我觀點」。
          </p>

          <div style={{ display: 'flex', gap: 8 }}>
            <input
              id="input-solo-topic"
              type="text"
              className="field-input"
              value={topicInput}
              onChange={(e) => setTopicInput(e.target.value)}
              placeholder="輸入一個想讓她思考的議題（例如：效率重要還是過程重要？）"
            />
            <button
              id="btn-run-solo"
              type="submit"
              className="btn btn-primary"
              disabled={!topicInput.trim() || isThinkingSolo}
            >
              {isThinkingSolo ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
              <span>{isThinkingSolo ? '思辨中' : '開始思辨'}</span>
            </button>
          </div>

          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12,
              color: 'var(--text-secondary)',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={useWiki}
              onChange={(e) => setUseWiki(e.target.checked)}
            />
            <span>先查維基百科當背景再形成觀點</span>
          </label>

          <div className="topic-chip-row">
            {CURATED_THINKING_TOPICS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="expr-btn"
                onClick={() => setTopicInput(preset.topic)}
              >
                {preset.category}：{preset.topic.slice(0, 14)}…
              </button>
            ))}
          </div>

          {soloError && <div style={{ fontSize: 12, color: 'var(--danger)' }}>{soloError}</div>}
        </form>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
            已沉澱的自我觀點（聊到相關話題時自動喚醒）
          </span>
          <button
            type="button"
            className="footer-link-btn"
            onClick={onSwitchToFriendship}
          >
            切回交友模式聊聊 →
          </button>
        </div>

        {beliefs.length === 0 ? (
          <div className="section-block" style={{ textAlign: 'center', fontSize: 13, color: 'var(--text-muted)' }}>
            還沒有自我觀點，先選一題讓 {companionName} 開始獨立思考吧。
          </div>
        ) : (
          [...beliefs].reverse().map((b) => (
            <article key={b.id} className="belief-card">
              <div className="belief-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 14 }}>{b.topic}</strong>
                  <span className="chip-tag">{CONFIDENCE_LABEL[b.confidence]}</span>
                  <span className="chip-tag">{ORIGIN_LABEL[b.origin]}</span>
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => onDeleteBelief(b.id)}
                  aria-label={`刪除觀點 ${b.topic}`}
                >
                  <Trash2 size={14} />
                </button>
              </div>
              <div className="belief-line">
                <span className="belief-label">質疑</span>
                <span>{b.question}</span>
              </div>
              {b.counterpoint && (
                <div className="belief-line">
                  <span className="belief-label">反面</span>
                  <span>{b.counterpoint}</span>
                </div>
              )}
              <div className="belief-stance">
                <BookOpenCheck size={14} style={{ color: 'var(--accent)', flexShrink: 0, marginTop: 2 }} />
                <span>{b.stance}</span>
              </div>
            </article>
          ))
        )}
      </div>
    </div>
  )
}
