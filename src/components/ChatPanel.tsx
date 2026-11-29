import {
  ArrowUp,
  BookOpen,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ImagePlus,
  KeyRound,
  RefreshCw,
  Sparkles,
  Square,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { STARTER_PROMPTS } from '../config/defaultGenome'
import { getActiveModelId, getActiveModelLabel } from '../config/providers'
import { shouldUseDemoMode } from '../services/aiClient'
import { READING_KIND_META } from '../services/readingEngine'
import { getModelReferenceRpd, makeUsageKey } from '../services/usageTracker'
import type {
  AppSettings,
  ChatMessage,
  DailyUsageStore,
  ImageAttachment,
  ReadingLog,
  RlhfRating,
} from '../types/aibo'
import { createId } from '../utils/id'
import { renderMarkdown } from '../utils/markdown'

interface ChatPanelProps {
  companionName: string
  ownerName: string
  stageLabel: string
  beliefCount: number
  lastReflectionSummary?: string
  lastReflectionQuestion?: string
  unsharedReading?: ReadingLog
  messages: ChatMessage[]
  isStreaming: boolean
  settings: AppSettings
  dailyUsage: DailyUsageStore
  onSend: (text: string, images: ImageAttachment[]) => void
  onStop: () => void
  onRegenerate: () => void
  onClearChat: () => void
  onRateMessage: (messageId: string, rating: RlhfRating) => void
  onDiscussReading: (log: ReadingLog) => void
  onOpenSettings: () => void
  onOpenMind: () => void
  onSwitchToCultivation: () => void
}

function AssistantProse({ content, isStreaming }: { content: string; isStreaming: boolean }) {
  const html = useMemo(() => renderMarkdown(content), [content])

  const handleClick = async (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null
    const btn = target?.closest<HTMLButtonElement>('[data-copy-code]')
    if (!btn) return
    const encoded = btn.getAttribute('data-copy-code')
    if (!encoded) return
    try {
      await navigator.clipboard.writeText(decodeURIComponent(encoded))
      const prev = btn.textContent
      btn.textContent = '已複製'
      setTimeout(() => {
        btn.textContent = prev || '複製'
      }, 1400)
    } catch {
      // Clipboard denied
    }
  }

  return (
    <div className="aibo-prose" onClick={handleClick}>
      <div dangerouslySetInnerHTML={{ __html: html }} />
      {isStreaming && <span className="streaming-cursor" aria-label="生成中" />}
    </div>
  )
}

async function fileToImageAttachment(file: File): Promise<ImageAttachment | null> {
  if (!file.type.startsWith('image/')) return null
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const match = result.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/)
      if (!match) {
        resolve(null)
        return
      }
      resolve({
        id: createId('img'),
        mimeType: match[1],
        base64: match[2],
        name: file.name,
      })
    }
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(file)
  })
}

export function ChatPanel({
  companionName,
  ownerName,
  stageLabel,
  beliefCount,
  lastReflectionSummary,
  lastReflectionQuestion,
  unsharedReading,
  messages,
  isStreaming,
  settings,
  dailyUsage,
  onSend,
  onStop,
  onRegenerate,
  onClearChat,
  onRateMessage,
  onDiscussReading,
  onOpenSettings,
  onOpenMind,
  onSwitchToCultivation,
}: ChatPanelProps) {
  const [input, setInput] = useState('')
  const [pendingImages, setPendingImages] = useState<ImageAttachment[]>([])
  const [expandedThoughts, setExpandedThoughts] = useState<Record<string, boolean>>({})
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState('')

  const bottomRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: isStreaming ? 'auto' : 'smooth' })
  }, [messages, isStreaming])

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 132)}px`
  }, [input])

  const isDemo = shouldUseDemoMode(settings)
  const activeModelLabel = getActiveModelLabel(settings)
  const activeModelId = getActiveModelId(settings)
  const activeUsage = dailyUsage.models[makeUsageKey(settings.activeProvider, activeModelId)]
  const refRpd = getModelReferenceRpd(settings.activeProvider, activeModelId)
  const canSend = (input.trim().length > 0 || pendingImages.length > 0) && !isStreaming

  const submitCurrent = () => {
    if (!canSend) return
    onSend(input.trim(), pendingImages)
    setInput('')
    setPendingImages([])
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      if (window.innerWidth >= 768) {
        e.preventDefault()
        submitCurrent()
      }
    }
  }

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items
    if (!items) return
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      if (item.type.startsWith('image/')) {
        e.preventDefault()
        const file = item.getAsFile()
        if (!file) continue
        const att = await fileToImageAttachment(file)
        if (att) setPendingImages((prev) => [...prev.slice(-2), att])
      }
    }
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files) return
    for (let i = 0; i < files.length; i++) {
      const att = await fileToImageAttachment(files[i])
      if (att) setPendingImages((prev) => [...prev.slice(-2), att])
    }
    e.target.value = ''
  }

  const copyMessage = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content)
      setCopiedId(msg.id)
      setTimeout(() => setCopiedId((prev) => (prev === msg.id ? null : prev)), 1400)
    } catch {
      // ignore
    }
  }

  return (
    <section className="chat-panel" aria-label="與 Aibo 的對等交友空間">
      <div className="chat-scroll thin-scroll">
        <div className="chat-container">
          {unsharedReading && (
            <div className="reading-opener-banner">
              <div className="reading-opener-head">
                <span className="reading-opener-tag">
                  <BookOpen size={12} />
                  <span>
                    {companionName} 剛自己看了{READING_KIND_META[unsharedReading.kind].short}：
                    {unsharedReading.title}
                  </span>
                </span>
                <button
                  id="btn-chat-discuss-reading"
                  type="button"
                  className="btn btn-primary"
                  style={{ padding: '4px 10px', fontSize: 11.5 }}
                  onClick={() => onDiscussReading(unsharedReading)}
                >
                  跟她聊聊這篇
                </button>
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                「{unsharedReading.shareOpener}」
              </div>
            </div>
          )}

          {lastReflectionSummary && messages.length > 0 && (
            <div className="reflection-strip">
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent)' }}>
                {companionName} 上次獨處沉澱的想法
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                {lastReflectionSummary}
              </div>
              {lastReflectionQuestion && (
                <button
                  type="button"
                  className="footer-link-btn"
                  style={{ marginTop: 2, color: 'var(--accent)' }}
                  onClick={() => onSend(`關於你上次想問我的問題：「${lastReflectionQuestion}」，我的想法是…`, [])}
                >
                  接續她想問的問題：「{lastReflectionQuestion}」
                </button>
              )}
            </div>
          )}

          {messages.length === 0 ? (
            <div className="welcome-state">
              <div>
                <h2 className="welcome-heading">
                  嗨 {ownerName}，從「互相認識」開始吧。
                </h2>
                <p className="welcome-desc">
                  目前關係為「{stageLabel}」，{companionName} 已累積 {beliefCount} 個獨立思辨觀點。你可以先切到上方的「養成模式」鍛鍊她的獨立思考，或直接以平等朋友的身分跟她聊聊。
                </p>
              </div>

              <div className="welcome-banner">
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                  <Sparkles size={17} style={{ color: 'var(--accent)', marginTop: 2 }} />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>先養成獨立思考，再交朋友</div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      在「養成模式」裡讓她自主思辨、刻意反駁對練，長出不盲從的觀點與個人界線。
                    </div>
                  </div>
                </div>
                <button
                  id="btn-welcome-cultivation"
                  type="button"
                  className="btn btn-secondary"
                  onClick={onSwitchToCultivation}
                >
                  前往養成模式
                </button>
              </div>

              {isDemo && (
                <div className="welcome-banner">
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                    <KeyRound size={17} style={{ color: 'var(--warm)', marginTop: 2 }} />
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600 }}>目前為免設定體驗模式</div>
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        填入 Gemini / OpenAI / Claude API Key 後，自主思辨、對練與交友都會走真實模型推理。
                      </div>
                    </div>
                  </div>
                  <button
                    id="btn-welcome-settings"
                    type="button"
                    className="btn btn-primary"
                    onClick={onOpenSettings}
                  >
                    填入 API Key
                  </button>
                </div>
              )}

              <div className="starter-grid">
                {STARTER_PROMPTS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="starter-card"
                    onClick={() => onSend(item.prompt, [])}
                  >
                    <span className="starter-title">{item.title}</span>
                    <span className="starter-sub">{item.subtitle}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const isLast = idx === messages.length - 1
              const isStreamingThis = isStreaming && isLast && msg.role === 'assistant'

              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="msg-row user">
                    <div className="msg-bubble-user">
                      {msg.content}
                      {msg.images && msg.images.length > 0 && (
                        <div className="msg-images">
                          {msg.images.map((img) => (
                            <img
                              key={img.id}
                              src={`data:${img.mimeType};base64,${img.base64}`}
                              alt={img.name || '附圖'}
                              className="msg-image-thumb"
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )
              }

              const thoughtExpanded = Boolean(expandedThoughts[msg.id])

              return (
                <article key={msg.id} className="msg-row assistant">
                  <div className="msg-meta">
                    <span className="msg-meta-name">{companionName}</span>
                    {msg.isProactive && <span className="chip-tag">主動喃喃自語</span>}
                    {msg.isDemo && <span className="chip-tag">體驗模式</span>}
                    {msg.model && <span>{msg.model}</span>}
                  </div>

                  <div className={`msg-bubble-aibo ${msg.isError ? 'error' : ''}`}>
                    {msg.activities && msg.activities.length > 0 && (
                      <div className="activity-list">
                        {msg.activities.map((act) => (
                          <button
                            key={act.id}
                            type="button"
                            className="activity-chip"
                            onClick={onOpenMind}
                            title={act.detail}
                          >
                            <Sparkles size={12} />
                            <span>{act.label}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    {msg.thought && (
                      <>
                        <button
                          type="button"
                          className="thought-toggle"
                          onClick={() =>
                            setExpandedThoughts((prev) => ({
                              ...prev,
                              [msg.id]: !prev[msg.id],
                            }))
                          }
                        >
                          {thoughtExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                          <Brain size={12} />
                          <span>內心獨白</span>
                        </button>
                        {thoughtExpanded && <div className="thought-box">{msg.thought}</div>}
                      </>
                    )}

                    {msg.content.length === 0 && isStreamingThis ? (
                      <span style={{ fontSize: 13.5, color: 'var(--text-muted)' }}>
                        正在感受與思考中<span className="streaming-cursor" />
                      </span>
                    ) : (
                      <AssistantProse content={msg.content} isStreaming={isStreamingThis} />
                    )}

                    {!isStreamingThis && !msg.isError && msg.content.length > 0 && (
                      <div className="msg-actions">
                        <button
                          type="button"
                          className="msg-action-btn"
                          onClick={() => copyMessage(msg)}
                        >
                          {copiedId === msg.id ? <Check size={13} /> : <Copy size={13} />}
                          <span>{copiedId === msg.id ? '已複製' : '複製'}</span>
                        </button>

                        {isLast && (
                          <button
                            type="button"
                            className="msg-action-btn"
                            onClick={onRegenerate}
                          >
                            <RefreshCw size={13} />
                            <span>重新回覆</span>
                          </button>
                        )}

                        <button
                          type="button"
                          className={`msg-action-btn ${
                            msg.rating?.status === 'good' ? 'rated-good' : ''
                          }`}
                          onClick={() =>
                            onRateMessage(msg.id, {
                              status: msg.rating?.status === 'good' ? 'pending' : 'good',
                              updatedAt: Date.now(),
                            })
                          }
                          title="標記為微調正面樣本"
                        >
                          <ThumbsUp size={12} />
                          <span>滿意</span>
                        </button>

                        <button
                          type="button"
                          className={`msg-action-btn ${
                            msg.rating?.status === 'needs_fix' ? 'rated-fix' : ''
                          }`}
                          onClick={() => {
                            setEditingNoteId(msg.id)
                            setNoteDraft(msg.rating?.note ?? '')
                          }}
                          title="留下 RLHF 精修指令，供匯出微調數據集使用"
                        >
                          <ThumbsDown size={12} />
                          <span>
                            {msg.rating?.status === 'needs_fix' ? '已標記待精修' : '待精修'}
                          </span>
                        </button>
                      </div>
                    )}

                    {editingNoteId === msg.id && (
                      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                        <input
                          type="text"
                          className="field-input"
                          value={noteDraft}
                          onChange={(e) => setNoteDraft(e.target.value)}
                          placeholder="寫下想微調的方向（例如：語氣更自然溫柔一點）"
                        />
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => {
                            onRateMessage(msg.id, {
                              status: 'needs_fix',
                              note: noteDraft.trim(),
                              updatedAt: Date.now(),
                            })
                            setEditingNoteId(null)
                          }}
                        >
                          儲存
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost"
                          onClick={() => setEditingNoteId(null)}
                        >
                          取消
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              )
            })
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      <div className="composer-wrap">
        <div className="composer-inner">
          {pendingImages.length > 0 && (
            <div className="pending-images">
              {pendingImages.map((img) => (
                <div key={img.id} className="pending-image-item">
                  <img src={`data:${img.mimeType};base64,${img.base64}`} alt="待傳送圖片" />
                  <button
                    type="button"
                    className="pending-image-remove"
                    aria-label="移除圖片"
                    onClick={() =>
                      setPendingImages((prev) => prev.filter((item) => item.id !== img.id))
                    }
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="composer-box">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              style={{ display: 'none' }}
              onChange={handleFileChange}
            />
            <button
              id="btn-attach-image"
              type="button"
              className={`icon-btn ${pendingImages.length > 0 ? 'active' : ''}`}
              onClick={() => fileInputRef.current?.click()}
              aria-label="上傳圖片或截圖"
              title="上傳圖片（也支援直接 Ctrl+V 貼上截圖）"
            >
              <ImagePlus size={18} />
            </button>

            <textarea
              id="input-chat-composer"
              ref={textareaRef}
              rows={1}
              className="composer-textarea thin-scroll"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={`跟 ${companionName} 說說話，或 Ctrl+V 貼上截圖…`}
            />

            {isStreaming ? (
              <button
                id="btn-stop-stream"
                type="button"
                className="send-btn stop"
                onClick={onStop}
                aria-label="停止回覆"
              >
                <Square size={14} fill="currentColor" />
              </button>
            ) : (
              <button
                id="btn-send-chat"
                type="button"
                className="send-btn"
                disabled={!canSend}
                onClick={submitCurrent}
                aria-label="傳送訊息"
              >
                <ArrowUp size={18} />
              </button>
            )}
          </div>

          <div className="composer-footer">
            <span className="composer-footer-meta">
              {isDemo ? `體驗 · ${activeModelLabel}` : activeModelLabel}
              {!isDemo && activeUsage
                ? ` · ${activeUsage.requests}${refRpd ? `/${refRpd}` : '次'}`
                : ''}
            </span>

            <div className="composer-footer-links">
              {messages.length > 0 && (
                <button
                  id="btn-clear-chat"
                  type="button"
                  className="footer-link-btn"
                  onClick={onClearChat}
                >
                  <Trash2 size={12} />
                  <span>清空</span>
                </button>
              )}
              <button type="button" className="footer-link-btn" onClick={onOpenMind}>
                <Brain size={12} />
                <span>海馬體</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
