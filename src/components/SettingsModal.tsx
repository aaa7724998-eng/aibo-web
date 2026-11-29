import {
  Activity,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileUp,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react'
import { useRef, useState } from 'react'
import { PROVIDER_LIST, PROVIDERS } from '../config/providers'
import { testProviderConnection } from '../services/aiClient'
import {
  getModelReferenceRpd,
  getTimeUntilPacificReset,
} from '../services/usageTracker'
import type {
  AiboStateSnapshot,
  AppSettings,
  DailyUsageStore,
  ProviderId,
} from '../types/aibo'
import { formatCompactNumber } from '../utils/tokens'

type SettingsTab = 'providers' | 'usage' | 'behavior' | 'data'

interface SettingsModalProps {
  isOpen: boolean
  settings: AppSettings
  dailyUsage: DailyUsageStore
  onClose: () => void
  onUpdateSettings: (next: AppSettings) => void
  onResetUsage: () => void
  onExportBackup: () => void
  onImportBackup: (snapshot: AiboStateSnapshot) => void
  onClearAll: () => void
}

export function SettingsModal({
  isOpen,
  settings,
  dailyUsage,
  onClose,
  onUpdateSettings,
  onResetUsage,
  onExportBackup,
  onImportBackup,
  onClearAll,
}: SettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>('providers')
  const [selectedProvider, setSelectedProvider] = useState<ProviderId>(settings.activeProvider)
  const [showKey, setShowKey] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)
  const [importMsg, setImportMsg] = useState<string | null>(null)
  const importRef = useRef<HTMLInputElement>(null)

  if (!isOpen) return null

  const meta = PROVIDERS[selectedProvider]
  const cfg = settings.providers[selectedProvider]

  const usageEntries = Object.values(dailyUsage.models).sort((a, b) => b.lastUsedAt - a.lastUsedAt)
  const totalReq = usageEntries.reduce((s, u) => s + u.requests, 0)
  const totalTok = usageEntries.reduce((s, u) => s + u.totalTokens, 0)

  const updateProviderField = (field: keyof typeof cfg, value: string) => {
    setTestResult(null)
    onUpdateSettings({
      ...settings,
      providers: {
        ...settings.providers,
        [selectedProvider]: { ...cfg, [field]: value },
      },
    })
  }

  const handleTest = async () => {
    setTesting(true)
    setTestResult(null)
    const res = await testProviderConnection(settings, selectedProvider)
    setTestResult(res)
    setTesting(false)
  }

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text()) as AiboStateSnapshot
      if (!parsed || !parsed.genome || !parsed.graph) {
        setImportMsg('備份檔結構不完整，請選擇由 Aibo Web 匯出的 JSON。')
        return
      }
      onImportBackup(parsed)
      setImportMsg('已成功還原完整大腦快照！')
    } catch {
      setImportMsg('無法解析備份檔案。')
    }
  }

  return (
    <div
      className="overlay-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="設定與用量管理"
      onClick={onClose}
    >
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 className="modal-title">設定與 API 管理</h2>
            <p className="modal-subtitle">
              純前端 BYOK 隱私架構 · 金鑰與記憶完全留在你的裝置
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="關閉設定">
            <X size={18} />
          </button>
        </div>

        <div className="tabs-bar">
          <div className="tabs-pill-group cols-4">
            {(
              [
                { id: 'providers', label: '模型金鑰' },
                { id: 'usage', label: '用量統計' },
                { id: 'behavior', label: '伴侶行為' },
                { id: 'data', label: '備份還原' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                id={`tab-settings-${item.id}`}
                type="button"
                className={`tab-btn ${tab === item.id ? 'active' : ''}`}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="modal-body thin-scroll">
          {tab === 'providers' && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                {PROVIDER_LIST.map((p) => {
                  const active = selectedProvider === p.id
                  const hasKey = Boolean(settings.providers[p.id].apiKey.trim())
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={`btn ${active ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => {
                        setSelectedProvider(p.id)
                        setTestResult(null)
                        setShowKey(false)
                      }}
                    >
                      <span
                        className={`status-dot ${hasKey ? 'connected' : 'demo'}`}
                        style={{ backgroundColor: active ? 'currentColor' : undefined }}
                      />
                      <span>{p.shortName}</span>
                    </button>
                  )
                })}
              </div>

              <div className="section-block" style={{ gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: 13 }}>{meta.name}</strong>
                  <a
                    href={meta.docsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}
                  >
                    取得 API Key <ExternalLink size={12} />
                  </a>
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{meta.description}</div>
              </div>

              <div>
                <label htmlFor="settings-api-key" className="field-label">
                  API Key
                </label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    id="settings-api-key"
                    type={showKey ? 'text' : 'password'}
                    className="field-input field-mono"
                    value={cfg.apiKey}
                    onChange={(e) => updateProviderField('apiKey', e.target.value)}
                    placeholder={meta.keyPlaceholder}
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => setShowKey((v) => !v)}
                    aria-label={showKey ? '隱藏金鑰' : '顯示金鑰'}
                  >
                    {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="settings-model-select" className="field-label">
                  預設模型
                </label>
                <select
                  id="settings-model-select"
                  className="field-select"
                  value={cfg.selectedModel}
                  onChange={(e) => updateProviderField('selectedModel', e.target.value)}
                >
                  {meta.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} — {m.tagline}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="settings-custom-model" className="field-label">
                  自訂模型 ID（選填，留空則用上方選擇）
                </label>
                <input
                  id="settings-custom-model"
                  type="text"
                  className="field-input field-mono"
                  value={cfg.customModel}
                  onChange={(e) => updateProviderField('customModel', e.target.value)}
                  placeholder="例如 gemini-2.5-pro 或 qwen2.5-vl"
                />
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label htmlFor="settings-base-url" className="field-label">
                    API Base URL
                  </label>
                  {cfg.baseUrl !== meta.defaultBaseUrl && (
                    <button
                      type="button"
                      className="footer-link-btn"
                      onClick={() => updateProviderField('baseUrl', meta.defaultBaseUrl)}
                    >
                      <RotateCcw size={11} /> 重設預設
                    </button>
                  )}
                </div>
                <input
                  id="settings-base-url"
                  type="url"
                  className="field-input field-mono"
                  value={cfg.baseUrl}
                  onChange={(e) => updateProviderField('baseUrl', e.target.value)}
                />
              </div>

              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  id="btn-test-conn"
                  type="button"
                  className="btn btn-secondary"
                  style={{ flex: 1 }}
                  disabled={testing}
                  onClick={handleTest}
                >
                  {testing && <Loader2 size={14} className="spin" />}
                  <span>{testing ? '測試中…' : '測試連線'}</span>
                </button>
                <button
                  id="btn-activate-provider"
                  type="button"
                  className="btn btn-primary"
                  style={{ flex: 1 }}
                  onClick={() => {
                    onUpdateSettings({ ...settings, activeProvider: selectedProvider })
                    onClose()
                  }}
                >
                  啟用 {meta.shortName}
                </button>
              </div>

              {testResult && (
                <div
                  className="section-block"
                  style={{
                    flexDirection: 'row',
                    alignItems: 'flex-start',
                    borderColor: testResult.ok ? 'var(--accent)' : 'var(--danger)',
                    fontSize: 12.5,
                  }}
                >
                  {testResult.ok ? (
                    <CheckCircle2 size={16} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                  ) : (
                    <XCircle size={16} style={{ color: 'var(--danger)', flexShrink: 0 }} />
                  )}
                  <span>{testResult.message}</span>
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, fontSize: 11.5, color: 'var(--text-muted)' }}>
                <ShieldCheck size={15} style={{ flexShrink: 0 }} />
                <span>API Key 僅保存在你的瀏覽器本機，不會經過任何中繼伺服器。</span>
              </div>
            </>
          )}

          {tab === 'usage' && (
            <>
              <div className="stat-row" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <div className="stat-cell">
                  <div className="stat-value">{totalReq}</div>
                  <div className="stat-label">今日 API 請求次數</div>
                </div>
                <div className="stat-cell">
                  <div className="stat-value" style={{ color: 'var(--accent)' }}>
                    {formatCompactNumber(totalTok)}
                  </div>
                  <div className="stat-label">
                    今日累計 Token（<Clock size={10} /> 約 {getTimeUntilPacificReset()} 後重置）
                  </div>
                </div>
              </div>

              {usageEntries.length === 0 ? (
                <div className="section-block" style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 12.5 }}>
                  <Activity size={20} style={{ margin: '0 auto 6px', opacity: 0.45 }} />
                  今日尚無真實 API 呼叫紀錄。
                </div>
              ) : (
                usageEntries.map((u) => {
                  const refRpd = getModelReferenceRpd(u.provider, u.model)
                  return (
                    <div key={`${u.provider}:${u.model}`} className="section-block" style={{ gap: 4 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                        <strong>{u.model}</strong>
                        <span style={{ fontFamily: 'var(--font-mono)' }}>
                          {u.requests}
                          {refRpd ? ` / ${refRpd}` : ' 次'}
                        </span>
                      </div>
                      <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                        輸入 {formatCompactNumber(u.promptTokens)} · 輸出 {formatCompactNumber(u.outputTokens)} · 合計 {formatCompactNumber(u.totalTokens)} tok
                      </div>
                    </div>
                  )
                })
              )}

              {totalReq > 0 && (
                <button type="button" className="btn btn-secondary" onClick={onResetUsage} style={{ alignSelf: 'flex-start' }}>
                  <RotateCcw size={14} /> 歸零本機統計
                </button>
              )}
            </>
          )}

          {tab === 'behavior' && (
            <>
              {(
                [
                  {
                    key: 'demoMode',
                    title: '無 API Key 時啟用體驗模式',
                    desc: '未設定金鑰時可用模擬串流體驗 Live2D 表情、海馬體與維基探索',
                  },
                  {
                    key: 'autoMemory',
                    title: '海馬體原生記憶工具（save_memory_node）',
                    desc: '允許 Aibo 在對話中主動將重要概念寫入神經圖譜',
                  },
                  {
                    key: 'backgroundReflect',
                    title: '對話後靜默背景反思與記憶萃取',
                    desc: '回覆完成後於背景整理原子節點與更新內心獨白（不增加聊天延遲）',
                  },
                  {
                    key: 'autonomousPulse',
                    title: '閒置自主脈動（主動喃喃自語）',
                    desc: '頁面開啟且閒置達 DNA 設定週期時，Aibo 會依機率輕聲關心或自語',
                  },
                ] as const
              ).map((item) => (
                <div key={item.key} className="switch-row">
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{item.title}</div>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>{item.desc}</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings[item.key]}
                    className="switch-track"
                    onClick={() =>
                      onUpdateSettings({ ...settings, [item.key]: !settings[item.key] })
                    }
                  >
                    <span className="switch-thumb" />
                  </button>
                </div>
              ))}

              <div className="section-block">
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                  <strong>溫度（Temperature）</strong>
                  <span style={{ fontFamily: 'var(--font-mono)' }}>{settings.temperature.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1.4}
                  step={0.05}
                  value={settings.temperature}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      temperature: Number.parseFloat(e.target.value),
                    })
                  }
                />
              </div>
            </>
          )}

          {tab === 'data' && (
            <>
              <div className="section-block">
                <strong style={{ fontSize: 13.5 }}>匯出／還原完整大腦快照（JSON）</strong>
                <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)' }}>
                  包含海馬體圖譜、DNA 基因與版本歷史、生理代謝、研究隨筆與聊天紀錄（不包含 API Key）。
                </p>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button id="btn-export-backup" type="button" className="btn btn-secondary" onClick={onExportBackup}>
                    <Download size={14} /> 匯出完整備份
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => importRef.current?.click()}>
                    <FileUp size={14} /> 還原快照 JSON
                  </button>
                  <input
                    ref={importRef}
                    type="file"
                    accept=".json"
                    style={{ display: 'none' }}
                    onChange={handleImportFile}
                  />
                </div>
                {importMsg && <div style={{ fontSize: 12, color: 'var(--accent)' }}>{importMsg}</div>}
              </div>

              <div className="section-block" style={{ borderColor: 'hsla(4, 66%, 48%, 0.3)' }}>
                <strong style={{ fontSize: 13.5, color: 'var(--danger)' }}>清除所有本機資料</strong>
                <p style={{ margin: 0, fontSize: 12, color: 'var(--text-secondary)' }}>
                  將刪除本瀏覽器中的 API Key、記憶圖譜、演化歷史與對話紀錄並重置為初始狀態。
                </p>
                {!confirmClear ? (
                  <button
                    type="button"
                    className="btn btn-danger"
                    style={{ alignSelf: 'flex-start' }}
                    onClick={() => setConfirmClear(true)}
                  >
                    <Trash2 size={14} /> 清除全部資料
                  </button>
                ) : (
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-danger"
                      onClick={() => {
                        onClearAll()
                        setConfirmClear(false)
                        onClose()
                      }}
                    >
                      確認全部重置
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() => setConfirmClear(false)}
                    >
                      取消
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
