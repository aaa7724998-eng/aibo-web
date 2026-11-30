import { ArrowUp, Square, ThumbsDown, ThumbsUp, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { SPARRING_QUICK_CHALLENGES } from '../../services/cultivationEngine'
import type { ChatMessage, RlhfRating } from '../../types/aibo'
import { renderMarkdown } from '../../utils/markdown'

function SparringProse({ content, isStreaming }: { content: string; isStreaming: boolean }) {
  const html = useMemo(() => renderMarkdown(content), [content])
  return (
    <div className="aibo-prose">
      <div dangerouslySetInnerHTML={{ __html: html }} />
      {isStreaming && <span className="streaming-cursor" />}
    </div>
  )
}

interface SparringTabProps {
  companionName: string
  sparringMessages: ChatMessage[]
  isSparringStreaming: boolean
  onSendSparring: (text: string) => void
  onStopSparring: () => void
  onClearSparring: () => void
  onRateSparring: (messageId: string, rating: RlhfRating) => void
}

export function SparringTab({
  companionName,
  sparringMessages,
  isSparringStreaming,
  onSendSparring,
  onStopSparring,
  onClearSparring,
  onRateSparring,
}: SparringTabProps) {
  const [sparringInput, setSparringInput] = useState('')
  const sparBottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    sparBottomRef.current?.scrollIntoView({ behavior: isSparringStreaming ? 'auto' : 'smooth' })
  }, [sparringMessages, isSparringStreaming])

  const handleSparringSend = () => {
    const clean = sparringInput.trim()
    if (!clean || isSparringStreaming) return
    onSendSparring(clean)
    setSparringInput('')
  }

  return (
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
  )
}
