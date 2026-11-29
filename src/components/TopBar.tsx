import { Brain, Dna, Moon, SlidersHorizontal, Sun } from 'lucide-react'
import { getActiveModelLabel } from '../config/providers'
import { shouldUseDemoMode } from '../services/aiClient'
import type { AppSettings, ThemeMode } from '../types/aibo'

interface TopBarProps {
  companionName: string
  dnaVersion: number
  neuronCount: number
  settings: AppSettings
  mindOpen: boolean
  onToggleMind: () => void
  onOpenEvolution: () => void
  onOpenSettings: () => void
  onCycleTheme: (next: ThemeMode) => void
}

export function TopBar({
  companionName,
  dnaVersion,
  neuronCount,
  settings,
  mindOpen,
  onToggleMind,
  onOpenEvolution,
  onOpenSettings,
  onCycleTheme,
}: TopBarProps) {
  const modelLabel = getActiveModelLabel(settings)
  const isDemo = shouldUseDemoMode(settings)
  const isDark =
    settings.theme === 'dark' ||
    (settings.theme === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches)

  return (
    <header className="topbar">
      <div className="brand-group">
        <img
          src="./icons/aibo-icon.png"
          alt={companionName}
          className="brand-avatar"
        />
        <div style={{ minWidth: 0 }}>
          <h1 className="brand-title">{companionName} Web</h1>
          <div className="brand-subtitle">溫潤陪伴書房 · DNA v{dnaVersion}</div>
        </div>
      </div>

      <div className="topbar-center">
        <button
          id="btn-topbar-model"
          type="button"
          className="model-chip"
          onClick={onOpenSettings}
          aria-label="開啟模型與 API 設定"
        >
          <span className={`status-dot ${isDemo ? 'demo' : 'connected'}`} />
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {modelLabel}
          </span>
          {isDemo && <span className="chip-tag">體驗</span>}
        </button>
      </div>

      <nav className="topbar-actions" aria-label="主要功能">
        <button
          id="btn-open-mind"
          type="button"
          onClick={onToggleMind}
          className={`topbar-nav-btn ${mindOpen ? 'active' : ''}`}
          aria-label="開啟大腦與海馬體記憶抽屜"
          title="大腦與記憶"
        >
          <Brain size={17} />
          <span className="topbar-nav-label">記憶圖譜</span>
          <span className="topbar-count">{neuronCount}</span>
        </button>

        <button
          id="btn-open-evolution"
          type="button"
          onClick={onOpenEvolution}
          className="topbar-nav-btn"
          aria-label="開啟靈魂與安全演化管理"
          title="靈魂與演化"
        >
          <Dna size={17} />
          <span className="topbar-nav-label">靈魂演化</span>
        </button>

        <button
          id="btn-toggle-theme"
          type="button"
          className="icon-btn"
          onClick={() => onCycleTheme(isDark ? 'light' : 'dark')}
          aria-label="切換深淺色主題"
          title={isDark ? '切換為日間書房' : '切換為深夜書房'}
        >
          {isDark ? <Sun size={17} /> : <Moon size={17} />}
        </button>

        <button
          id="btn-open-settings"
          type="button"
          className="icon-btn"
          onClick={onOpenSettings}
          aria-label="開啟設定與用量管理"
          title="設定"
        >
          <SlidersHorizontal size={17} />
        </button>
      </nav>
    </header>
  )
}
