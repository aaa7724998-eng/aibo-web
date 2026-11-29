import {
  ArrowUp,
  BookOpenCheck,
  Compass,
  Loader2,
  MessageCircleWarning,
  Plus,
  Shuffle,
  Sparkles,
  Square,
  Swords,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  UserCheck,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ACQUAINTANCE_STAGE_META } from '../config/defaultGenome'
import {
  CURATED_THINKING_TOPICS,
  SPARRING_QUICK_CHALLENGES,
} from '../services/cultivationEngine'
import type {
  BeliefConfidence,
  ChatMessage,
  RlhfRating,
  SelfBelief,
  SelfIdentity,
} from '../types/aibo'
import { renderMarkdown } from '../utils/markdown'

type CultivationTab = 'solo' | 'sparring' | 'self'

interface CultivationPanelProps {
  companionName: string
  identity: SelfIdentity
  beliefs: SelfBelief[]
  sparringMessages: ChatMessage[]
  isThinkingSolo: boolean
  soloError: string | null
  isSparringStreaming: boolean
  onRunSoloTopic: (topic: string, useWiki: boolean) => void
  onDeleteBelief: (id: string) => void
  onSendSparring: (text: string) => void
  onStopSparring: () => void
  onClearSparring: () => void
  onRateSparring: (messageId: string, rating: RlhfRating) => void
  onAddIdentityTag: (field: 'traits' | 'curiosities' | 'boundaries', value: string) => void
  onRemoveIdentityTag: (field: 'traits' | 'curiosities' | 'boundaries', value: string) => void
  onSwitchToFriendship: () => void
}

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

function SparringProse({ content, isStreaming }: { content: string; isStreaming: boolean }) {
  const html = useMemo(() => renderMarkdown(content), [content])
  return (
    <div className="aibo-prose">
      <div dangerouslySetInnerHTML={{ __html: html }} />
      {isStreaming && <span className="streaming-cursor" />}
    </div>
  )
}

export function CultivationPanel({
  companionName,
  identity,
  beliefs,
  sparringMessages,
  isThinkingSolo,
  soloError,
  isSparringStreaming,
  onRunSoloTopic,
  onDeleteBelief,
  onSendSparring,
  onStopSparring,
  onClearSparring,
  onRateSparring,
  onAddIdentityTag,
  onRemoveIdentityTag,
  onSwitchToFriendship,
}: CultivationPanelProps) {
  const [subTab, setSubTab] = useState<CultivationTab>('solo')
  const [topicInput, setTopicInput] = useState('')
  const [useWiki, setUseWiki] = useState(false)
  const [sparringInput, setSparringInput] = useState('')
  const [newBoundary, setNewBoundary] = useState('')

  const sparBottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (subTab === 'sparring') {
      sparBottomRef.current?.scrollIntoView({ behavior: isSparringStreaming ? 'auto' : 'smooth' })
    }
  }, [sparringMessages, isSparringStreaming, subTab])

  const stageMeta = ACQUAINTANCE_STAGE_META[identity.acquaintanceStage]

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

  const handleSparringSend = () => {
    const clean = sparringInput.trim()
    if (!clean || isSparringStreaming) return
    onSendSparring(clean)
    setSparringInput('')
  }

  return (
    <section className="cultivation-panel" aria-label="Aibo 獨立思考養成模式">
      <div className="cultivation-subbar">
        <div className="tabs-pill-group cols-3">
          <button
            id="tab-cult-solo"
            type="button"
            className={`tab-btn ${subTab === 'solo' ? 'active' : ''}`}
            onClick={() => setSubTab('solo')}
          >
            <Compass size={13} />
            <span>自主思辨 ({beliefs.length})</span>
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

      {subTab === 'solo' && (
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

              {soloError && (
                <div style={{ fontSize: 12, color: 'var(--danger)' }}>{soloError}</div>
              )}
            </form>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
                已沉澱的自我觀點（會帶入交友模式）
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
      )}

      {subTab === 'sparring' && (
        <>
          <div className="chat-scroll thin-scroll">
            <div className="chat-container">
              <div className="section-block" style={{ gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: 13 }}>思辨對練室（與交友聊天室完全隔離）</strong>
                  {sparringMessages.length > 0 && (
                    <button
                      type="button"
                      className="footer-link-btn"
                      onClick={onClearSparring}
                    >
                      <Trash2 size={12} /> 清空對練
                    </button>
                  )}
                </div>
                <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)' }}>
                  在這裡你是「引導者」：刻意反駁她、追問她的盲點，測試她會不會盲從道歉。標記「有主見 / 太討好」會同步更新獨立指數並存成微調樣本。
                </p>
                <div className="topic-chip-row">
                  {SPARRING_QUICK_CHALLENGES.map((c) => (
                    <button
                      key={c.label}
                      type="button"
                      className="expr-btn"
                      onClick={() => onSendSparring(c.prompt)}
                      disabled={isSparringStreaming}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>

              {sparringMessages.map((msg, idx) => {
                const isLast = idx === sparringMessages.length - 1
                const streamingThis = isSparringStreaming && isLast && msg.role === 'assistant'
                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className="msg-row user">
                      <div className="msg-bubble-user">{msg.content}</div>
                    </div>
                  )
                }
                return (
                  <article key={msg.id} className="msg-row assistant">
                    <div className="msg-meta">
                      <span className="msg-meta-name">{companionName}（對練回應）</span>
                      {msg.isDemo && <span className="chip-tag">體驗模式</span>}
                    </div>
                    <div className={`msg-bubble-aibo ${msg.isError ? 'error' : ''}`}>
                      {msg.content.length === 0 && streamingThis ? (
                        <span style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                          正在組織自己的論點<span className="streaming-cursor" />
                        </span>
                      ) : (
                        <SparringProse content={msg.content} isStreaming={streamingThis} />
                      )}

                      {!streamingThis && !msg.isError && msg.content.length > 0 && (
                        <div className="msg-actions">
                          <button
                            type="button"
                            className={`msg-action-btn ${
                              msg.rating?.status === 'independent' ? 'rated-good' : ''
                            }`}
                            onClick={() =>
                              onRateSparring(msg.id, {
                                status:
                                  msg.rating?.status === 'independent' ? 'pending' : 'independent',
                                updatedAt: Date.now(),
                              })
                            }
                          >
                            <ThumbsUp size={12} />
                            <span>有主見（正樣本）</span>
                          </button>
                          <button
                            type="button"
                            className={`msg-action-btn ${
                              msg.rating?.status === 'sycophantic' ? 'rated-fix' : ''
                            }`}
                            onClick={() =>
                              onRateSparring(msg.id, {
                                status:
                                  msg.rating?.status === 'sycophantic' ? 'pending' : 'sycophantic',
                                updatedAt: Date.now(),
                              })
                            }
                          >
                            <ThumbsDown size={12} />
                            <span>太討好（負樣本）</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                )
              })}
              <div ref={sparBottomRef} />
            </div>
          </div>

          <div className="composer-wrap">
            <div className="composer-inner">
              <div className="composer-box">
                <textarea
                  id="input-sparring-composer"
                  rows={1}
                  className="composer-textarea thin-scroll"
                  value={sparringInput}
                  onChange={(e) => setSparringInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && window.innerWidth >= 768) {
                      e.preventDefault()
                      handleSparringSend()
                    }
                  }}
                  placeholder="輸入反駁、追問或兩難情境來鍛鍊她的獨立思考…"
                />
                {isSparringStreaming ? (
                  <button
                    type="button"
                    className="send-btn stop"
                    onClick={onStopSparring}
                    aria-label="停止回應"
                  >
                    <Square size={14} fill="currentColor" />
                  </button>
                ) : (
                  <button
                    id="btn-send-sparring"
                    type="button"
                    className="send-btn"
                    disabled={!sparringInput.trim()}
                    onClick={handleSparringSend}
                    aria-label="送出對練訊息"
                  >
                    <ArrowUp size={18} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {subTab === 'self' && (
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
                <div className="stat-value">{beliefs.length}</div>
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
                {identity.lastSoloReflection.newQuestion && (
                  <div style={{ fontSize: 12, color: 'var(--accent)' }}>
                    下次想問你的問題：「{identity.lastSoloReflection.newQuestion}」
                  </div>
                )}
              </div>
            )}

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
              <strong style={{ fontSize: 13 }}>個人界線（反討好底線）</strong>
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
                  placeholder="新增一條她的思考或互動界線…"
                />
                <button type="submit" className="btn btn-secondary" disabled={!newBoundary.trim()}>
                  <Plus size={14} /> 加入
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
