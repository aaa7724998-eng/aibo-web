import {
  BookOpenCheck,
  BookText,
  ChevronDown,
  ChevronRight,
  Coffee,
  ExternalLink,
  Feather,
  Film,
  Globe,
  ImagePlus,
  Loader2,
  MessageCircle,
  Newspaper,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Tv,
  Upload,
  X,
} from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { parseSubtitleFile } from '../../services/animeTools'
import { decideReadingKind, READING_KIND_META } from '../../services/readingEngine'
import type {
  ImageAttachment,
  MetabolismState,
  ReadingKind,
  ReadingLog,
  ReadingMediaFormat,
  SelfIdentity,
} from '../../types/aibo'
import { createId } from '../../utils/id'

export interface ReadingRequestOptions {
  preferredKind: 'auto' | ReadingKind
  customQuery?: string
  customTitle?: string
  customExcerpt?: string
  episodeLabel?: string
  mediaFormat?: ReadingMediaFormat
  mangaImages?: ImageAttachment[]
}

/**
 * Downscales large manga page scans slightly (max width 1280px) so multi-page uploads
 * stay fast on mobile and fit comfortably inside multimodal LLM requests.
 */
async function mangaFileToAttachment(file: File): Promise<ImageAttachment | null> {
  if (!file.type.startsWith('image/')) return null
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : ''
      if (!dataUrl) {
        resolve(null)
        return
      }
      const img = new Image()
      img.onload = () => {
        const maxWidth = 1280
        const scale = img.width > maxWidth ? maxWidth / img.width : 1
        const w = Math.max(1, Math.round(img.width * scale))
        const h = Math.max(1, Math.round(img.height * scale))
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/)
          resolve(
            match
              ? { id: createId('manga'), mimeType: match[1], base64: match[2], name: file.name }
              : null
          )
          return
        }
        ctx.drawImage(img, 0, 0, w, h)
        const jpegUrl = canvas.toDataURL('image/jpeg', 0.84)
        const match = jpegUrl.match(/^data:(image\/jpeg);base64,(.+)$/)
        resolve(
          match
            ? { id: createId('manga'), mimeType: match[1], base64: match[2], name: file.name }
            : null
        )
      }
      img.onerror = () => resolve(null)
      img.src = dataUrl
    }
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(file)
  })
}

interface ReadingRoomTabProps {
  companionName: string
  identity: SelfIdentity
  metabolism: MetabolismState
  readingLogs: ReadingLog[]
  isReadingWeb: boolean
  readingError: string | null
  isSyncingCloud: boolean
  cloudSyncNotice: string | null
  onRunAutonomousReading: (opts: ReadingRequestOptions) => void
  onSyncCloudDiary: () => void
  onDeleteReadingLog: (id: string) => void
  onDiscussReading: (log: ReadingLog) => void
  onSwitchToFriendship: () => void
}

export function ReadingRoomTab({
  companionName,
  identity,
  metabolism,
  readingLogs,
  isReadingWeb,
  readingError,
  isSyncingCloud,
  cloudSyncNotice,
  onRunAutonomousReading,
  onSyncCloudDiary,
  onDeleteReadingLog,
  onDiscussReading,
  onSwitchToFriendship,
}: ReadingRoomTabProps) {
  const [readingQuery, setReadingQuery] = useState('')
  const [readingFilter, setReadingFilter] = useState<'all' | ReadingKind>('all')
  const [coReadOpen, setCoReadOpen] = useState(false)
  const [coReadKind, setCoReadKind] = useState<ReadingKind>('novel')
  const [coReadTitle, setCoReadTitle] = useState('')
  const [coReadExcerpt, setCoReadExcerpt] = useState('')

  const [animeStudioOpen, setAnimeStudioOpen] = useState(false)
  const [animeStudioMode, setAnimeStudioMode] = useState<'subtitle' | 'manga'>('subtitle')
  const [animeSeriesTitle, setAnimeSeriesTitle] = useState('')
  const [animeEpLabel, setAnimeEpLabel] = useState('')
  const [subtitleDialogue, setSubtitleDialogue] = useState('')
  const [subtitleMeta, setSubtitleMeta] = useState<string | null>(null)
  const [mangaPages, setMangaPages] = useState<ImageAttachment[]>([])

  const subtitleFileRef = useRef<HTMLInputElement>(null)
  const mangaFileRef = useRef<HTMLInputElement>(null)

  const currentInclination = useMemo(
    () => decideReadingKind({ metabolism, identity, recentLogs: readingLogs }),
    [identity, metabolism, readingLogs]
  )

  const filteredReadings = useMemo(() => {
    const list =
      readingFilter === 'all'
        ? readingLogs
        : readingLogs.filter((l) => l.kind === readingFilter)
    return [...list].reverse()
  }, [readingFilter, readingLogs])

  const priorAnimeMatch = useMemo(() => {
    const clean = animeSeriesTitle.replace(/[《》「」\s]/g, '').toLowerCase()
    if (clean.length < 2) return null
    return (
      [...readingLogs]
        .reverse()
        .find(
          (r) =>
            r.kind === 'anime' &&
            r.title.replace(/[《》「」\s]/g, '').toLowerCase() === clean
        ) ?? null
    )
  }, [animeSeriesTitle, readingLogs])

  const handleSubtitleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const parsed = parseSubtitleFile(text, file.name)
      if (!parsed.dialogue.trim()) {
        setSubtitleMeta('無法從這個檔案解析出對話字幕，請確認是 .srt / .ass / .vtt 或純文字逐字稿。')
        return
      }
      setSubtitleDialogue(parsed.dialogue)
      if (parsed.guessedSeries && !animeSeriesTitle.trim()) {
        setAnimeSeriesTitle(parsed.guessedSeries)
      }
      if (parsed.guessedEpisode && !animeEpLabel.trim()) {
        setAnimeEpLabel(parsed.guessedEpisode)
      }
      setSubtitleMeta(`已解析「${file.name}」（共 ${parsed.lineCount} 句對白）`)
    } catch {
      setSubtitleMeta('讀取字幕檔失敗，請再試一次。')
    }
  }

  const handleMangaFilesChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files) return
    const nextPages: ImageAttachment[] = []
    for (let i = 0; i < files.length; i++) {
      if (mangaPages.length + nextPages.length >= 6) break
      const att = await mangaFileToAttachment(files[i])
      if (att) nextPages.push(att)
    }
    if (nextPages.length > 0) {
      setMangaPages((prev) => [...prev, ...nextPages].slice(0, 6))
    }
    e.target.value = ''
  }

  const handleAnimeStudioSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (isReadingWeb) return
    if (animeStudioMode === 'subtitle') {
      if (!subtitleDialogue.trim()) return
      onRunAutonomousReading({
        preferredKind: 'anime',
        customTitle: animeSeriesTitle.trim() || '動漫字幕追番',
        episodeLabel: animeEpLabel.trim() || '本集字幕',
        customExcerpt: subtitleDialogue.trim(),
        mediaFormat: 'subtitle_ep',
      })
      setSubtitleDialogue('')
      setSubtitleMeta(null)
      setAnimeEpLabel('')
      setAnimeStudioOpen(false)
    } else {
      if (mangaPages.length === 0) return
      onRunAutonomousReading({
        preferredKind: 'anime',
        customTitle: animeSeriesTitle.trim() || '漫畫分鏡共讀',
        episodeLabel: animeEpLabel.trim() || `${mangaPages.length} 頁漫畫`,
        mediaFormat: 'manga_pages',
        mangaImages: mangaPages,
      })
      setMangaPages([])
      setAnimeEpLabel('')
      setAnimeStudioOpen(false)
    }
  }

  const handleCoReadSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!coReadExcerpt.trim() || isReadingWeb) return
    onRunAutonomousReading({
      preferredKind: coReadKind,
      customTitle: coReadTitle.trim() || undefined,
      customExcerpt: coReadExcerpt.trim(),
    })
    setCoReadTitle('')
    setCoReadExcerpt('')
    setCoReadOpen(false)
  }

  return (
    <div className="chat-scroll thin-scroll">
      <div className="chat-container">
        <div className="section-block">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 200 }}>
              <strong style={{ fontSize: 14 }}>
                讓 {companionName} 自己決定現在逛什麼
              </strong>
              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
                她會依時段與心情自主探索新聞、書單、小說、動漫、生活奇趣或公開社群動態牆，也能跟你一起匯入字幕追番或看漫畫頁！
              </p>
            </div>
            <button
              id="btn-reading-auto"
              type="button"
              className="btn btn-primary"
              disabled={isReadingWeb}
              onClick={() =>
                onRunAutonomousReading({
                  preferredKind: 'auto',
                  customQuery: readingQuery.trim() || undefined,
                })
              }
            >
              {isReadingWeb ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />}
              <span>{isReadingWeb ? '消化心得中…' : '讓她自己挑'}</span>
            </button>
          </div>

          <div className="reading-inclination">
            <span className="chip-tag">
              此刻直覺：{READING_KIND_META[currentInclination.kind].label}
            </span>
            <span>{currentInclination.reason}</span>
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <input
              id="input-reading-query"
              type="text"
              className="field-input"
              style={{ flex: 1, minWidth: 160 }}
              value={readingQuery}
              onChange={(e) => setReadingQuery(e.target.value)}
              placeholder="想指定書名、動漫、生活關鍵字或社群圈？（留空則完全由她自己逛）"
            />
          </div>

          <div className="reading-kind-row">
            <button
              id="btn-reading-news"
              type="button"
              className="btn btn-secondary"
              disabled={isReadingWeb}
              onClick={() => onRunAutonomousReading({ preferredKind: 'news' })}
            >
              <Newspaper size={14} />
              <span>今日新聞</span>
            </button>
            <button
              id="btn-reading-book"
              type="button"
              className="btn btn-secondary"
              disabled={isReadingWeb}
              onClick={() =>
                onRunAutonomousReading({
                  preferredKind: 'book',
                  customQuery: readingQuery.trim() || undefined,
                })
              }
            >
              <BookText size={14} />
              <span>找書來看</span>
            </button>
            <button
              id="btn-reading-novel"
              type="button"
              className="btn btn-secondary"
              disabled={isReadingWeb}
              onClick={() =>
                onRunAutonomousReading({
                  preferredKind: 'novel',
                  customQuery: readingQuery.trim() || undefined,
                })
              }
            >
              <Feather size={14} />
              <span>看小說</span>
            </button>
            <button
              id="btn-reading-anime"
              type="button"
              className="btn btn-secondary"
              disabled={isReadingWeb}
              onClick={() =>
                onRunAutonomousReading({
                  preferredKind: 'anime',
                  customQuery: readingQuery.trim() || undefined,
                })
              }
            >
              <Tv size={14} />
              <span>逛動漫新番</span>
            </button>
            <button
              id="btn-reading-life"
              type="button"
              className="btn btn-secondary"
              disabled={isReadingWeb}
              onClick={() =>
                onRunAutonomousReading({
                  preferredKind: 'life',
                  customQuery: readingQuery.trim() || undefined,
                })
              }
            >
              <Coffee size={14} />
              <span>生活奇趣</span>
            </button>
            <button
              id="btn-reading-social"
              type="button"
              className="btn btn-secondary"
              disabled={isReadingWeb}
              onClick={() =>
                onRunAutonomousReading({
                  preferredKind: 'social',
                  customQuery: readingQuery.trim() || undefined,
                })
              }
            >
              <Globe size={14} />
              <span>滑社群</span>
            </button>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              id="btn-toggle-anime-studio"
              type="button"
              className="thought-toggle"
              style={{ marginBottom: 0 }}
              onClick={() => {
                setAnimeStudioOpen((v) => !v)
                setCoReadOpen(false)
              }}
            >
              {animeStudioOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <Film size={12} />
              <span>動漫字幕追番 / 漫畫頁共讀</span>
            </button>

            <button
              type="button"
              className="thought-toggle"
              style={{ marginBottom: 0 }}
              onClick={() => {
                setCoReadOpen((v) => !v)
                setAnimeStudioOpen(false)
              }}
            >
              {coReadOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span>貼一段小說或文章共讀</span>
            </button>

            <button
              id="btn-sync-cloud-diary"
              type="button"
              className="thought-toggle"
              style={{ marginBottom: 0 }}
              disabled={isSyncingCloud}
              onClick={onSyncCloudDiary}
              title="從 GitHub Actions 雲端自主排程同步她離線時寫下的最新日記（單向公開資料，不傳私密對話）"
            >
              <RefreshCw size={12} className={isSyncingCloud ? 'spin' : undefined} />
              <span>{isSyncingCloud ? '同步雲端日記中…' : '同步雲端日記'}</span>
            </button>
          </div>

          {cloudSyncNotice && (
            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2, lineHeight: 1.5 }}>
              ☁ {cloudSyncNotice}
            </div>
          )}

          {animeStudioOpen && (
            <form onSubmit={handleAnimeStudioSubmit} className="anime-studio-box">
              <div className="tabs-pill-group cols-3" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <button
                  type="button"
                  className={`tab-btn ${animeStudioMode === 'subtitle' ? 'active' : ''}`}
                  onClick={() => setAnimeStudioMode('subtitle')}
                >
                  <Film size={13} />
                  <span>匯入字幕逐集追番</span>
                </button>
                <button
                  type="button"
                  className={`tab-btn ${animeStudioMode === 'manga' ? 'active' : ''}`}
                  onClick={() => setAnimeStudioMode('manga')}
                >
                  <ImagePlus size={13} />
                  <span>上傳漫畫頁共讀 (1-6頁)</span>
                </button>
              </div>

              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <input
                  id="input-anime-series"
                  type="text"
                  className="field-input"
                  style={{ flex: 2, minWidth: 140 }}
                  value={animeSeriesTitle}
                  onChange={(e) => setAnimeSeriesTitle(e.target.value)}
                  placeholder="作品名稱（例如：葬送的芙莉蓮）"
                />
                <input
                  id="input-anime-ep"
                  type="text"
                  className="field-input"
                  style={{ flex: 1, minWidth: 96 }}
                  value={animeEpLabel}
                  onChange={(e) => setAnimeEpLabel(e.target.value)}
                  placeholder={animeStudioMode === 'subtitle' ? '第 1 集' : '第 1 話'}
                />
              </div>

              {priorAnimeMatch && (
                <div style={{ fontSize: 11.5, color: 'var(--accent)' }}>
                  ✦ 已偵測到她先前追過「{priorAnimeMatch.title}」（{priorAnimeMatch.episodeLabel || '先前進度'}），這次會自動延續上一集的心得與預測！
                </div>
              )}

              {animeStudioMode === 'subtitle' ? (
                <>
                  <input
                    ref={subtitleFileRef}
                    type="file"
                    accept=".srt,.ass,.ssa,.vtt,.txt"
                    style={{ display: 'none' }}
                    onChange={handleSubtitleFileChange}
                  />
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      id="btn-upload-subtitle"
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: '6px 10px', fontSize: 12 }}
                      onClick={() => subtitleFileRef.current?.click()}
                    >
                      <Upload size={13} />
                      <span>選擇 .srt / .ass / .vtt 字幕檔</span>
                    </button>
                    {subtitleMeta && (
                      <span style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                        {subtitleMeta}
                      </span>
                    )}
                  </div>
                  <textarea
                    rows={4}
                    className="field-textarea"
                    value={subtitleDialogue}
                    onChange={(e) => setSubtitleDialogue(e.target.value)}
                    placeholder="選擇字幕檔會自動清掉時間軸載入對白，你也可以直接貼上本集逐字稿或台詞片段…"
                  />
                </>
              ) : (
                <>
                  <input
                    ref={mangaFileRef}
                    type="file"
                    accept="image/*"
                    multiple
                    style={{ display: 'none' }}
                    onChange={handleMangaFilesChange}
                  />
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      id="btn-upload-manga"
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: '6px 10px', fontSize: 12 }}
                      disabled={mangaPages.length >= 6}
                      onClick={() => mangaFileRef.current?.click()}
                    >
                      <ImagePlus size={13} />
                      <span>選擇漫畫頁截圖（{mangaPages.length}/6）</span>
                    </button>
                    <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                      支援直接看分鏡、表情與對話框
                    </span>
                  </div>

                  {mangaPages.length > 0 && (
                    <div className="manga-thumb-grid">
                      {mangaPages.map((pg, idx) => (
                        <div key={pg.id} className="manga-thumb-item">
                          <img
                            src={`data:${pg.mimeType};base64,${pg.base64}`}
                            alt={`漫畫第 ${idx + 1} 頁`}
                          />
                          <span className="manga-page-num">P{idx + 1}</span>
                          <button
                            type="button"
                            className="pending-image-remove"
                            aria-label={`移除第 ${idx + 1} 頁`}
                            onClick={() =>
                              setMangaPages((prev) => prev.filter((item) => item.id !== pg.id))
                            }
                          >
                            <X size={11} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setAnimeStudioOpen(false)}
                >
                  取消
                </button>
                <button
                  id="btn-submit-anime-studio"
                  type="submit"
                  className="btn btn-primary"
                  disabled={
                    isReadingWeb ||
                    (animeStudioMode === 'subtitle'
                      ? !subtitleDialogue.trim()
                      : mangaPages.length === 0)
                  }
                >
                  {animeStudioMode === 'subtitle'
                    ? `讓 ${companionName} 追完這集寫心得`
                    : `讓 ${companionName} 看這 ${mangaPages.length} 頁漫畫`}
                </button>
              </div>
            </form>
          )}

          {coReadOpen && (
            <form
              onSubmit={handleCoReadSubmit}
              style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}
            >
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <select
                  className="field-select"
                  style={{ width: 'auto', minWidth: 108 }}
                  value={coReadKind}
                  onChange={(e) => setCoReadKind(e.target.value as ReadingKind)}
                >
                  <option value="novel">小說片段</option>
                  <option value="book">書籍摘錄</option>
                  <option value="news">新聞文章</option>
                  <option value="life">生活奇趣</option>
                  <option value="social">社群貼文（Threads / Dcard / PTT）</option>
                </select>
                <input
                  type="text"
                  className="field-input"
                  style={{ flex: 1, minWidth: 140 }}
                  value={coReadTitle}
                  onChange={(e) => setCoReadTitle(e.target.value)}
                  placeholder="標題或貼文主題（選填）"
                />
              </div>
              <textarea
                rows={4}
                className="field-textarea"
                value={coReadExcerpt}
                onChange={(e) => setCoReadExcerpt(e.target.value)}
                placeholder="貼上一段小說、報導或 Threads / Dcard / PTT 貼文，讓她讀完跟你一起聊…"
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setCoReadOpen(false)}
                >
                  取消
                </button>
                <button
                  id="btn-submit-coread"
                  type="submit"
                  className="btn btn-primary"
                  disabled={!coReadExcerpt.trim() || isReadingWeb}
                >
                  交給 {companionName} 閱讀並寫心得
                </button>
              </div>
            </form>
          )}

          {readingError && (
            <div style={{ fontSize: 12, color: 'var(--danger)' }}>{readingError}</div>
          )}
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <div className="topic-chip-row">
            {(['all', 'social', 'life', 'news', 'book', 'novel', 'anime'] as const).map((f) => {
              const count =
                f === 'all'
                  ? readingLogs.length
                  : readingLogs.filter((l) => l.kind === f).length
              const label = f === 'all' ? '全部書架' : READING_KIND_META[f].short
              return (
                <button
                  key={f}
                  type="button"
                  className={`expr-btn ${readingFilter === f ? 'active' : ''}`}
                  onClick={() => setReadingFilter(f)}
                >
                  {label} ({count})
                </button>
              )
            })}
          </div>
          <button
            type="button"
            className="footer-link-btn"
            onClick={onSwitchToFriendship}
          >
            切回交友模式 →
          </button>
        </div>

        {filteredReadings.length === 0 ? (
          <div
            className="section-block"
            style={{ textAlign: 'center', fontSize: 13, color: 'var(--text-muted)' }}
          >
            書架還是空的！按上面的「讓她自己挑」，或點「滑社群／生活奇趣／逛動漫新番」跟 {companionName} 一起探索。
          </div>
        ) : (
          filteredReadings.map((log) => (
            <article key={log.id} className="reading-card">
              <div className="belief-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span className={`reading-kind-pill kind-${log.kind}`}>
                    {READING_KIND_META[log.kind].label}
                  </span>
                  {log.episodeLabel && <span className="chip-tag">{log.episodeLabel}</span>}
                  {!log.passedImmune && (
                    <span className="reading-kind-pill kind-novel">待查證</span>
                  )}
                  <strong style={{ fontSize: 14 }}>{log.title}</strong>
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => onDeleteReadingLog(log.id)}
                  aria-label={`刪除閱讀筆記 ${log.title}`}
                >
                  <Trash2 size={14} />
                </button>
              </div>

              <div className="reading-meta-row">
                <span>{log.authorOrSource}</span>
                {log.sourceUrl && (
                  <a
                    href={log.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="reading-source-link"
                  >
                    <span>原文來源</span>
                    <ExternalLink size={11} />
                  </a>
                )}
              </div>

              <div className="reading-reason">
                <strong>為什麼想看這篇：</strong>
                {log.decisionReason}
              </div>

              <div className="belief-stance">
                <BookOpenCheck
                  size={14}
                  style={{ color: 'var(--accent)', flexShrink: 0, marginTop: 2 }}
                />
                <span>{log.reflection}</span>
              </div>

              {log.nextPrediction && (
                <div className="reading-prediction">
                  <strong>下集預測：</strong>
                  {log.nextPrediction}
                </div>
              )}

              <div className="reading-immune-row">
                {log.passedImmune ? (
                  <ShieldCheck size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                ) : (
                  <ShieldAlert size={13} style={{ color: 'var(--warm)', flexShrink: 0 }} />
                )}
                <span>{log.immuneCheck}</span>
              </div>

              <div className="reading-card-footer">
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {new Date(log.createdAt).toLocaleString('zh-TW', {
                    month: 'numeric',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  style={{ padding: '5px 10px', fontSize: 12 }}
                  onClick={() => onDiscussReading(log)}
                >
                  <MessageCircle size={13} />
                  <span>
                    {log.sharedWithFriend ? '再去交友模式續聊' : '帶到交友模式聊這篇'}
                  </span>
                </button>
              </div>
            </article>
          ))
        )}
      </div>
    </div>
  )
}
