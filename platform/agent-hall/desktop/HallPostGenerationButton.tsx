import { useEffect, useRef, useState } from 'react'
import { Button } from 'antd'

/**
 * 殿/首页/新闻编辑部顶栏的「生成帖子」按钮（2026-12-24 手动触发挑选；界面设计 4fc4a28 定稿）。
 *
 * 按钮只负责这一次点击的同步回执：主进程按固定 code 返回
 * handed（已按评分选定并起单）/ busy / empty / scoring / unreadable / failed / not-wired；
 * 组件按 code 映射原位态，**绝不读 detail 猜**。
 *
 * 边界（PRD §2.9 / A61）：
 * - 不弹窗、不展开、按钮旁不堆字、不显示候选 id 或单号；无颜色变化；反馈只借用按钮文字 + 屏读 role=status。
 * - 等待期 AntD `Button loading` 环 + runningText（真实耗时，不设最短延迟/不造假进度）。
 * - handed→started 4s、empty 4s、busy 4s、scoring 3s、unreadable 3s、failed 3s 后回 idle；反馈期禁用，恢复后焦点回按钮。
 * - not-wired（桥没连上或主进程端口未接线）常驻禁用 + notWiredText 可访问名/title。
 * - 计时器在卸载或再次点击前清掉；不用 interval、不轮询。
 * - 文案一律由调用方解析后传入（组件里零字面量）。
 */
type PostGenerationResult = Readonly<{ ok?: boolean; code?: string; detail?: string }>

type PostGenerationBridge = Readonly<{ postGeneration: () => Promise<PostGenerationResult> }>

const bridgeOf = (): PostGenerationBridge | undefined =>
  (globalThis as unknown as { platform?: { dsh?: PostGenerationBridge } }).platform?.dsh

/** 读屏专用隐藏样式：视觉上不占位，DOM 里保留给 aria-live 播报。 */
const SR_ONLY: React.CSSProperties = Object.freeze({
  position: 'absolute',
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0
})

type ResultPhase = 'started' | 'empty' | 'scoring' | 'unreadable' | 'busy' | 'failed'
type FeedbackPhase = 'idle' | 'running' | ResultPhase

const RESULT_DELAY_MS: Readonly<Record<ResultPhase, number>> = Object.freeze({
  started: 4_000,
  empty: 4_000,
  scoring: 3_000,
  unreadable: 3_000,
  busy: 4_000,
  failed: 3_000
})

export type HallPostGenerationButtonProps = Readonly<{
  label: string
  notWiredText: string
  runningText: string
  startedText: string
  scoringText: string
  poolEmptyText: string
  unreadableText: string
  busyText: string
  failedText: string
}>

function resultPhaseOf(code: string | undefined): ResultPhase {
  switch (code) {
    case 'handed': return 'started'
    case 'empty': return 'empty'
    case 'scoring': return 'scoring'
    case 'unreadable': return 'unreadable'
    case 'busy': return 'busy'
    default: return 'failed'
  }
}

export function HallPostGenerationButton(props: HallPostGenerationButtonProps): React.ReactElement {
  const [phase, setPhase] = useState<FeedbackPhase>('idle')
  const [runtimeNotWired, setRuntimeNotWired] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const focusBeforeClickRef = useRef(false)
  const aliveRef = useRef(true)
  // 每次渲染都重取：桥在挂载前由 preload 装好，挂载时没有就是没有（不猜、不假装）。
  const wired = bridgeOf() !== undefined

  const clearTimer = (): void => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
      clearTimer()
    }
  }, [])

  const settle = (next: ResultPhase): void => {
    if (!aliveRef.current) return
    setPhase(next)
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      if (!aliveRef.current) return
      setPhase('idle')
      // 焦点留按钮：禁用期间浏览器把焦点丢到 body，恢复可点时放回原按钮。
      if (focusBeforeClickRef.current) {
        buttonRef.current?.focus()
        focusBeforeClickRef.current = false
      }
    }, RESULT_DELAY_MS[next])
  }

  const run = async (): Promise<void> => {
    const bridge = bridgeOf()
    if (bridge === undefined || runtimeNotWired) return
    // 再点前清掉上一个计时器（正常情况计时器已走完、按钮才可点；这里兜住任何残留）。
    clearTimer()
    focusBeforeClickRef.current = document.activeElement === buttonRef.current
    setPhase('running')
    try {
      const result = await bridge.postGeneration()
      if (!aliveRef.current) return
      if (result?.code === 'not-wired') {
        setRuntimeNotWired(true)
        setPhase('idle')
        return
      }
      settle(resultPhaseOf(result?.code))
    } catch {
      settle('failed')
    }
  }

  const notWired = !wired || runtimeNotWired
  const busy = phase !== 'idle'
  const resultText = (next: ResultPhase): string => {
    switch (next) {
      case 'started': return props.startedText
      case 'empty': return props.poolEmptyText
      case 'scoring': return props.scoringText
      case 'unreadable': return props.unreadableText
      case 'busy': return props.busyText
      case 'failed': return props.failedText
    }
  }
  const shownText = phase === 'idle'
    ? props.label
    : phase === 'running'
      ? props.runningText
      : resultText(phase)
  const announcement = phase === 'idle'
    ? ''
    : phase === 'running'
      ? props.runningText
      : resultText(phase)

  return (
    <span className="mi-analysis-drawer__self-test">
      <Button
        ref={buttonRef}
        aria-label={notWired ? props.notWiredText : undefined}
        disabled={notWired || busy}
        /* 禁用态下悬停也看得到「为什么点不了」；接了线就不挂这条说明。 */
        title={notWired ? props.notWiredText : undefined}
        loading={phase === 'running'}
        onClick={() => void run()}
        size="small"
        type="text"
      >{shownText}</Button>
      <span aria-live="polite" role="status" style={SR_ONLY}>{announcement}</span>
    </span>
  )
}
