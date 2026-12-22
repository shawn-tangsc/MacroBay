import { useEffect, useRef, useState } from 'react'
import { Button } from 'antd'

/**
 * 殿/首页头部的「生成帖子」按钮（用户 2026-12-13；2026-12-23 改投候选 + S4-UI 最小原位反馈）。
 *
 * 2026-12-23 起它只做一件事：按一下，让主进程把一条候选素材投给巳蛇（写 `pending_gate`），
 * **不再直接建单/跑 11 棒**；初读、挑选与后续起单都在巳蛇那条线。
 *
 * 边界（2026-12-18 用户真机 + 2026-12-23 界面设计 S4-UI）：
 * - **不弹窗、不展开面板、按钮旁不堆字**；反馈只借用按钮自身文字 + 一个屏读 `role="status"` 隐藏节点。
 * - **没接线**：按钮 `disabled`，可访问名说清「未接线」；不留静默死按钮。
 * - **成功**（`ok===true`）：按钮禁用并显示 `submittedText`，**4 秒**后恢复可点。
 * - **失败**（`ok===false` 或抛错）：按钮禁用并显示 `failedText`，**3 秒**后恢复可点。
 * - 计时器在卸载或再次点击前清掉；不用 interval、不画假进度；全程不产生候选 id 上屏、不改殿记录。
 * - 文案一律由调用方解析后传入（组件里零字面量）。
 */
type PostGenerationResult = Readonly<{ ok: boolean; detail: string; seconds: number }>

type PostGenerationBridge = Readonly<{ postGeneration: () => Promise<PostGenerationResult> }>

const bridgeOf = (): PostGenerationBridge | undefined =>
  (globalThis as unknown as { platform?: { dsh?: PostGenerationBridge } }).platform?.dsh

const SUBMITTED_FEEDBACK_MS = 4_000
const FAILED_FEEDBACK_MS = 3_000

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

type FeedbackPhase = 'idle' | 'running' | 'submitted' | 'failed'

export function HallPostGenerationButton(props: Readonly<{
  label: string
  notWiredText: string
  runningText: string
  /** 成功那 4 秒显示/播报的句子（可选；不传就只回到标签）。 */
  submittedText?: string
  /** 失败那 3 秒显示/播报的句子（可选；不传就只回到标签）。 */
  failedText?: string
}>): React.ReactElement {
  const [phase, setPhase] = useState<FeedbackPhase>('idle')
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

  const settle = (next: 'submitted' | 'failed'): void => {
    if (!aliveRef.current) return
    setPhase(next)
    const delay = next === 'submitted' ? SUBMITTED_FEEDBACK_MS : FAILED_FEEDBACK_MS
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      if (!aliveRef.current) return
      setPhase('idle')
      // 焦点留按钮：禁用期间浏览器把焦点丢到 body，恢复可点时放回原按钮。
      if (focusBeforeClickRef.current) {
        buttonRef.current?.focus()
        focusBeforeClickRef.current = false
      }
    }, delay)
  }

  const run = async (): Promise<void> => {
    const bridge = bridgeOf()
    if (bridge === undefined) return
    // 再点前清掉上一个计时器（正常情况计时器已走完、按钮才可点；这里兜住任何残留）。
    clearTimer()
    focusBeforeClickRef.current = document.activeElement === buttonRef.current
    setPhase('running')
    try {
      const result = await bridge.postGeneration()
      settle(result.ok === true ? 'submitted' : 'failed')
    } catch {
      settle('failed')
    }
  }

  const busy = phase !== 'idle'
  const shownText = phase === 'running'
    ? props.runningText
    : phase === 'submitted'
      ? (props.submittedText ?? props.label)
      : phase === 'failed'
        ? (props.failedText ?? props.label)
        : props.label
  const announcement = phase === 'submitted'
    ? (props.submittedText ?? '')
    : phase === 'failed'
      ? (props.failedText ?? '')
      : ''

  return (
    <span className="mi-analysis-drawer__self-test">
      <Button
        ref={buttonRef}
        aria-label={wired ? undefined : props.notWiredText}
        disabled={!wired || busy}
        /* 禁用态下悬停也看得到「为什么点不了」；接了线就不挂这条说明。 */
        title={wired ? undefined : props.notWiredText}
        onClick={() => void run()}
        size="small"
        type="text"
      >{shownText}</Button>
      <span aria-live="polite" role="status" style={SR_ONLY}>{announcement}</span>
    </span>
  )
}
