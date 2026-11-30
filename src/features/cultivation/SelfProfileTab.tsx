import { MessageCircle, MessageCircleWarning, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { ACQUAINTANCE_STAGE_META } from '../../config/defaultGenome'
import type { SelfIdentity } from '../../types/aibo'

export type IdentityTagField = 'traits' | 'curiosities' | 'boundaries' | 'speechHabits'

interface SelfProfileTabProps {
  identity: SelfIdentity
  beliefCount: number
  likedVoiceCount: number
  onAddIdentityTag: (field: IdentityTagField, value: string) => void
  onRemoveIdentityTag: (field: IdentityTagField, value: string) => void
}

export function SelfProfileTab({
  identity,
  beliefCount,
  likedVoiceCount,
  onAddIdentityTag,
  onRemoveIdentityTag,
}: SelfProfileTabProps) {
  const [newBoundary, setNewBoundary] = useState('')
  const [newSpeechHabit, setNewSpeechHabit] = useState('')
  const stageMeta = ACQUAINTANCE_STAGE_META[identity.acquaintanceStage]

  return (
    <div className="chat-scroll thin-scroll">
      <div className="chat-container">
        <div className="stat-row">
          <div className="stat-cell">
            <div className="stat-value" style={{ color: 'var(--accent)' }}>
              {identity.antiSycophancyScore}
            </div>
            <div className="stat-label">獨立思考指數</div>
          </div>
          <div className="stat-cell">
            <div className="stat-value">{beliefCount}</div>
            <div className="stat-label">自我觀點數</div>
          </div>
          <div className="stat-cell">
            <div className="stat-value" style={{ fontSize: 13.5 }}>
              {stageMeta.label}
            </div>
            <div className="stat-label">交流 {identity.mutualTurns} 輪</div>
          </div>
        </div>

        {identity.lastSoloReflection && (
          <div className="section-block" style={{ borderColor: 'var(--accent)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 13, color: 'var(--accent)' }}>
                最近一次「獨處沉澱」自省
              </strong>
              <span className="chip-tag">
                {identity.lastSoloReflection.wasSycophantic ? '偵測到略顯迎合' : '保持獨立真誠'}
              </span>
            </div>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.6 }}>
              {identity.lastSoloReflection.summary}
            </p>
            <div style={{ display: 'flex', gap: 6, fontSize: 12, color: 'var(--text-secondary)' }}>
              <MessageCircleWarning size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{identity.lastSoloReflection.sycophancyCheck}</span>
            </div>
            {identity.lastSoloReflection.speechCritique && (
              <div style={{ display: 'flex', gap: 6, fontSize: 12, color: 'var(--text-secondary)' }}>
                <MessageCircle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                <span>{identity.lastSoloReflection.speechCritique}</span>
              </div>
            )}
            {identity.lastSoloReflection.newQuestion && (
              <div style={{ fontSize: 12, color: 'var(--accent)' }}>
                上次想到的小話題：「{identity.lastSoloReflection.newQuestion}」
              </div>
            )}
          </div>
        )}

        <div className="section-block">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 13 }}>說話習慣與口語語感（去 AI 模板學習）</strong>
            <span className="chip-tag">👍 語氣範例 {likedVoiceCount} 則生效中</span>
          </div>
          <p style={{ margin: 0, fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
            對你覺得最自然的回覆按 👍，或執行「獨處沉澱」讓她自我檢視語氣，她會自動吸收節奏與習慣。
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {(identity.speechHabits ?? []).map((h) => (
              <div
                key={h}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: 12.5,
                  padding: '6px 10px',
                  borderRadius: 10,
                  backgroundColor: 'var(--bg-elevated)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <span>{h}</span>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 26, height: 26 }}
                  onClick={() => onRemoveIdentityTag('speechHabits', h)}
                  aria-label={`移除說話習慣 ${h}`}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
          <form
            style={{ display: 'flex', gap: 6 }}
            onSubmit={(e) => {
              e.preventDefault()
              if (!newSpeechHabit.trim()) return
              onAddIdentityTag('speechHabits', newSpeechHabit.trim())
              setNewSpeechHabit('')
            }}
          >
            <input
              type="text"
              className="field-input"
              value={newSpeechHabit}
              onChange={(e) => setNewSpeechHabit(e.target.value)}
              placeholder="新增一條說話習慣（例如：多用短句、少用書面語）…"
            />
            <button type="submit" className="btn btn-secondary" disabled={!newSpeechHabit.trim()}>
              <Plus size={14} /> 加入
            </button>
          </form>
        </div>

        <div className="section-block">
          <strong style={{ fontSize: 13 }}>性格特質（由思辨與互動逐步長出）</strong>
          <div className="topic-chip-row">
            {identity.traits.map((t) => (
              <span key={t} className="identity-pill">
                <span>{t}</span>
                <button
                  type="button"
                  onClick={() => onRemoveIdentityTag('traits', t)}
                  aria-label={`移除特質 ${t}`}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        </div>

        <div className="section-block">
          <strong style={{ fontSize: 13 }}>目前著迷探索的主題</strong>
          <div className="topic-chip-row">
            {identity.curiosities.map((c) => (
              <span key={c} className="identity-pill">
                <span>{c}</span>
                <button
                  type="button"
                  onClick={() => onRemoveIdentityTag('curiosities', c)}
                  aria-label={`移除好奇主題 ${c}`}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        </div>

        <div className="section-block">
          <strong style={{ fontSize: 13 }}>個人原則（反討好底線）</strong>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {identity.boundaries.map((b) => (
              <div
                key={b}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: 12.5,
                  padding: '6px 10px',
                  borderRadius: 10,
                  backgroundColor: 'var(--bg-elevated)',
                  border: '1px solid var(--border-hairline)',
                }}
              >
                <span>{b}</span>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 26, height: 26 }}
                  onClick={() => onRemoveIdentityTag('boundaries', b)}
                  aria-label={`移除界線 ${b}`}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
          <form
            style={{ display: 'flex', gap: 6 }}
            onSubmit={(e) => {
              e.preventDefault()
              if (!newBoundary.trim()) return
              onAddIdentityTag('boundaries', newBoundary.trim())
              setNewBoundary('')
            }}
          >
            <input
              type="text"
              className="field-input"
              value={newBoundary}
              onChange={(e) => setNewBoundary(e.target.value)}
              placeholder="新增一條她的思考或互動原則…"
            />
            <button type="submit" className="btn btn-secondary" disabled={!newBoundary.trim()}>
              <Plus size={14} /> 加入
            </button>
          </form>
        </div>
      </div>
    </div>
  )
}
