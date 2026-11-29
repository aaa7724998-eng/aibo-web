import { ChevronDown, ChevronUp, Sparkles, Sun, X, Zap } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { EXPRESSIONS, getExpressionMeta } from '../config/expressions'
import { getTimeContext } from '../services/metabolism'
import type { ExpressionId, MetabolismState } from '../types/aibo'

interface Live2DStageProps {
  companionName: string
  live2dEnabled: boolean
  activeExpression: ExpressionId
  metabolism: MetabolismState
  caption: string
  isSpeaking: boolean
  onClearCaption: () => void
  onSelectExpression: (expr: ExpressionId) => void
  onToggleLive2d: () => void
  onTapCompanion: () => void
}

interface PixiGlobal {
  Application: new (opts: Record<string, unknown>) => {
    view: HTMLCanvasElement
    stage: { addChild: (child: unknown) => void }
    renderer: { resize: (w: number, h: number) => void }
    destroy: (removeView?: boolean, stageOptions?: boolean) => void
  }
  live2d?: {
    Live2DModel: {
      from: (
        url: string,
        opts?: Record<string, unknown>
      ) => Promise<{
        anchor: { set: (x: number, y: number) => void }
        scale: { set: (s: number) => void; x: number; y: number }
        x: number
        y: number
        width: number
        height: number
        expression: (name?: string) => void
        motion: (group: string) => void
        internalModel?: {
          originalWidth?: number
          originalHeight?: number
          coreModel?: {
            setParameterValueById: (id: string, val: number) => void
          }
        }
        destroy: () => void
      }>
    }
  }
}

type Live2DModelInstance = Awaited<
  ReturnType<NonNullable<PixiGlobal['live2d']>['Live2DModel']['from']>
>

export function Live2DStage({
  companionName,
  live2dEnabled,
  activeExpression,
  metabolism,
  caption,
  isSpeaking,
  onClearCaption,
  onSelectExpression,
  onToggleLive2d,
  onTapCompanion,
}: Live2DStageProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const modelRef = useRef<Live2DModelInstance | null>(null)
  const gazeTargetRef = useRef({ x: 0, y: 0 })
  const gazeCurrentRef = useRef({ x: 0, y: 0 })

  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'fallback'>('loading')
  const [mobileCollapsed, setMobileCollapsed] = useState(false)
  const [timeSlot, setTimeSlot] = useState(() => getTimeContext().slot)

  useEffect(() => {
    const id = window.setInterval(() => setTimeSlot(getTimeContext().slot), 300_000)
    return () => window.clearInterval(id)
  }, [])

  // Auto-hide transient whisper caption after 5.5s so Aibo's face stays unobstructed
  useEffect(() => {
    if (!caption) return
    const timer = window.setTimeout(() => onClearCaption(), 5500)
    return () => window.clearTimeout(timer)
  }, [caption, onClearCaption])

  useEffect(() => {
    if (!live2dEnabled) {
      return
    }

    let cancelled = false
    let pixiApp: InstanceType<PixiGlobal['Application']> | null = null
    let rafId = 0
    let idleTimer = 0
    let resizeObserver: ResizeObserver | null = null

    const waitForRuntime = async (): Promise<PixiGlobal | null> => {
      for (let i = 0; i < 40; i++) {
        const w = window as unknown as { PIXI?: PixiGlobal }
        if (w.PIXI?.live2d?.Live2DModel) return w.PIXI
        await new Promise((r) => setTimeout(r, 120))
        if (cancelled) return null
      }
      return null
    }

    const init = async () => {
      const host = hostRef.current
      if (!host) return

      const PIXI = await waitForRuntime()
      if (!PIXI || !PIXI.live2d || cancelled) {
        if (!cancelled) setModelStatus('fallback')
        return
      }

      try {
        const rect = host.getBoundingClientRect()
        const width = Math.max(200, Math.round(rect.width))
        const height = Math.max(150, Math.round(rect.height))

        pixiApp = new PIXI.Application({
          autoStart: true,
          backgroundAlpha: 0,
          antialias: true,
          resolution: Math.min(window.devicePixelRatio || 1, 2),
          autoDensity: true,
          width,
          height,
        })

        host.innerHTML = ''
        host.appendChild(pixiApp.view)

        const model = await PIXI.live2d.Live2DModel.from('./models/ug/ugofficial.model3.json', {
          autoInteract: false,
        })

        if (cancelled) {
          model.destroy()
          return
        }

        modelRef.current = model
        // Center anchor makes framing predictable on both mobile bust view and desktop studio view
        model.anchor.set(0.5, 0.5)
        pixiApp.stage.addChild(model)

        const baseW = model.internalModel?.originalWidth || model.width || 2048
        const baseH = model.internalModel?.originalHeight || model.height || 2048

        const fitModel = () => {
          if (!hostRef.current || !pixiApp || !modelRef.current) return
          const r = hostRef.current.getBoundingClientRect()
          if (r.width < 20 || r.height < 20) return
          const w = Math.round(r.width)
          const h = Math.round(r.height)
          pixiApp.renderer.resize(w, h)

          const isCompact = h < 280
          // On compact mobile header, frame face & shoulders nicely; on desktop, show fuller upper body
          const scaleByH = (h * (isCompact ? 1.55 : 1.05)) / baseH
          const scaleByW = (w * (isCompact ? 0.95 : 0.96)) / baseW
          const scale = Math.max(0.05, Math.min(scaleByH, scaleByW))

          modelRef.current.scale.set(scale)
          modelRef.current.x = w * 0.5
          modelRef.current.y = isCompact ? h * 0.72 : h * 0.56
        }

        fitModel()
        resizeObserver = new ResizeObserver(fitModel)
        resizeObserver.observe(host)

        const tickGaze = () => {
          if (cancelled) return
          const core = modelRef.current?.internalModel?.coreModel
          if (core) {
            const cur = gazeCurrentRef.current
            const tgt = gazeTargetRef.current
            cur.x += (tgt.x - cur.x) * 0.09
            cur.y += (tgt.y - cur.y) * 0.09
            core.setParameterValueById('ParamEyeBallX', cur.x)
            core.setParameterValueById('ParamEyeBallY', cur.y)
            core.setParameterValueById('ParamAngleX', cur.x * 24)
            core.setParameterValueById('ParamAngleY', cur.y * 20)
          }
          rafId = requestAnimationFrame(tickGaze)
        }
        tickGaze()

        idleTimer = window.setInterval(() => {
          gazeTargetRef.current = {
            x: (Math.random() - 0.5) * 0.7,
            y: (Math.random() - 0.5) * 0.4,
          }
        }, 4200)

        setModelStatus('ready')
      } catch {
        if (!cancelled) setModelStatus('fallback')
      }
    }

    void init()

    return () => {
      cancelled = true
      cancelAnimationFrame(rafId)
      window.clearInterval(idleTimer)
      resizeObserver?.disconnect()
      if (modelRef.current) {
        try {
          modelRef.current.destroy()
        } catch {
          // ignore
        }
        modelRef.current = null
      }
      if (pixiApp) {
        try {
          pixiApp.destroy(true, true)
        } catch {
          // ignore
        }
      }
    }
  }, [live2dEnabled])

  useEffect(() => {
    const model = modelRef.current
    if (!model) return
    const meta = getExpressionMeta(activeExpression)
    try {
      if (meta.live2dName) {
        model.expression(meta.live2dName)
      }
    } catch {
      // ignore
    }
  }, [activeExpression, modelStatus])

  useEffect(() => {
    const model = modelRef.current
    if (!model || !isSpeaking) return
    try {
      model.motion('loop')
    } catch {
      // ignore
    }
  }, [isSpeaking])

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1
    const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1)
    gazeTargetRef.current = {
      x: Math.max(-1, Math.min(1, nx)),
      y: Math.max(-1, Math.min(1, ny)),
    }
  }

  const energyClass =
    metabolism.energy < 25 ? 'low' : metabolism.energy < 55 ? 'medium' : ''

  return (
    <section
      className={`stage-panel ${mobileCollapsed ? 'collapsed' : ''}`}
      aria-label="Aibo 伴侶互動舞台"
    >
      <div className="stage-top-bar">
        <div className="time-badge">
          <Sun size={12} />
          <span>{timeSlot}</span>
          {mobileCollapsed && (
            <span style={{ opacity: 0.75 }}>
              · {Math.round(metabolism.energy)}% · {metabolism.moodLabel}
            </span>
          )}
        </div>

        <div className="stage-controls">
          <button
            id="btn-toggle-live2d"
            type="button"
            onClick={onToggleLive2d}
            className={`expr-btn ${live2dEnabled ? 'active' : ''}`}
            title={live2dEnabled ? '切換為省電靜態頭像模式' : '啟用 Live2D 角色渲染'}
          >
            {live2dEnabled ? 'Live2D' : '靜態頭像'}
          </button>

          <button
            id="btn-collapse-stage"
            type="button"
            className="icon-btn stage-collapse-btn"
            onClick={() => setMobileCollapsed((v) => !v)}
            aria-label={mobileCollapsed ? '展開角色舞台' : '收合角色舞台'}
            title={mobileCollapsed ? '展開角色' : '收合角色'}
          >
            {mobileCollapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
          </button>
        </div>
      </div>

      <div
        className="stage-canvas-wrap"
        onPointerMove={handlePointerMove}
        onClick={onTapCompanion}
        role="button"
        tabIndex={0}
        aria-label={`點擊與 ${companionName} 互動`}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') onTapCompanion()
        }}
      >
        {live2dEnabled && (
          <div
            ref={hostRef}
            className="stage-canvas-host"
            style={{ opacity: modelStatus === 'ready' ? 1 : 0, transition: 'opacity 320ms ease' }}
          />
        )}

        {(!live2dEnabled || modelStatus !== 'ready') && (
          <div className="stage-fallback">
            <img
              src="./icons/aibo-icon.png"
              alt={`${companionName} 頭像`}
              className="stage-fallback-portrait"
            />
            <div className="stage-fallback-note">
              {live2dEnabled && modelStatus === 'loading'
                ? '正在喚醒 Live2D 模型…'
                : '輕量陪伴模式'}
            </div>
          </div>
        )}

        {caption && (
          <div className="stage-caption" onClick={(e) => e.stopPropagation()}>
            <span className="stage-caption-text">{caption}</span>
            <button
              type="button"
              className="stage-caption-close"
              onClick={onClearCaption}
              aria-label="關閉氣泡提示"
            >
              <X size={12} />
            </button>
          </div>
        )}
      </div>

      <div className="stage-footer">
        <div className="bio-strip">
          <div className="bio-energy-group">
            <div className="bio-energy-meta">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <Zap size={11} />
                {Math.round(metabolism.energy)}% · {metabolism.status}
              </span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10.5 }}>
                V {metabolism.valence >= 0 ? '+' : ''}
                {metabolism.valence.toFixed(2)}
              </span>
            </div>
            <div className="bio-bar-track">
              <div
                className={`bio-bar-fill ${energyClass}`}
                style={{ width: `${Math.max(4, Math.min(100, metabolism.energy))}%` }}
              />
            </div>
          </div>

          <span className="mood-tag">{metabolism.moodLabel}</span>
        </div>

        <div className="expression-strip thin-scroll" aria-label="快速切換角色表情">
          <Sparkles size={12} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
          {EXPRESSIONS.map((expr) => (
            <button
              key={expr.id}
              type="button"
              onClick={() => onSelectExpression(expr.id)}
              className={`expr-btn ${activeExpression === expr.id ? 'active' : ''}`}
              title={expr.hint}
            >
              {expr.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  )
}
