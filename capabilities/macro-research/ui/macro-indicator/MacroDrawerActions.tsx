import { useCallback, useEffect, useRef, useState } from 'react'
import { Send, Sparkles } from 'lucide-react'
import { LoadingSpinner } from '@platform/ui/components/loading'

import { macroDrawerActionsText } from './macroDrawerActionsCopy'

/**
 * 宏观抽屉右上角两个动作（用户 2026-12-07；落点按 Chief 2026-12-07 的更正放抽屉 `actions`）：
 * 左「叫辰龙解读」、右「发到已启用通道」。
 *
 * 三态说得出口：
 * - 进行中：解读按钮禁用 + 平台 `LoadingSpinner`（sm）+「辰龙正在读…」，并带 `aria-busy`；
 * - 失败：按钮回可点，动作行下**一行具名原因** + 行内「重试」，不弹 toast、不写「请稍后重试」；
 * - 推送不可用：按钮禁用，同位置同时有一句可见原因（不是只挂 title）。
 *
 * 窄档不换形态：文字始终在，不收成图标、不进溢出菜单。
 */
export type MacroDrawerActionsClient = Readonly<{
  readManualMacroState: () => Promise<Readonly<{ busy: boolean; pushableRunId: string | null }> | undefined>
  startManualMacroRead: () => Promise<
    | Readonly<{ state: 'queued'; eventGroupId: string }>
    | Readonly<{ state: 'failed'; reason: string }>
  >
  pushManualMacroConclusion: () => Promise<
    | Readonly<{ state: 'accepted'; runId: string; channelCount: number }>
    | Readonly<{ state: 'failed'; reason: string }>
  >
}>

export function MacroDrawerActions({ locale, readManualMacroState, startManualMacroRead, pushManualMacroConclusion }: Readonly<{
  locale: 'zh-CN' | 'en-US'
}> & MacroDrawerActionsClient): React.ReactElement {
  const text = macroDrawerActionsText(locale)
  const [busy, setBusy] = useState(false)
  const [pushableRunId, setPushableRunId] = useState<string | null>(null)
  const [failureCode, setFailureCode] = useState<string | undefined>()
  const [pushNote, setPushNote] = useState<string | undefined>()
  const [sending, setSending] = useState(false)
  const pollTimer = useRef<ReturnType<typeof setInterval> | undefined>(undefined)

  const refreshState = useCallback(async (): Promise<void> => {
    const state = await readManualMacroState()
    if (state === undefined) return
    setBusy(state.busy)
    setPushableRunId(state.pushableRunId)
  }, [readManualMacroState])

  useEffect(() => {
    void refreshState()
    return () => { if (pollTimer.current !== undefined) clearInterval(pollTimer.current) }
  }, [refreshState])

  // 进行中轮询到「不忙」为止：解读一完成，推送按钮就要能按。上限按最长一次模型超时留余量。
  useEffect(() => {
    if (!busy) {
      if (pollTimer.current !== undefined) { clearInterval(pollTimer.current); pollTimer.current = undefined }
      return
    }
    pollTimer.current = setInterval(() => { void refreshState() }, 2_000)
    return () => { if (pollTimer.current !== undefined) { clearInterval(pollTimer.current); pollTimer.current = undefined } }
  }, [busy, refreshState])

  const ask = useCallback(async (): Promise<void> => {
    setFailureCode(undefined)
    setPushNote(undefined)
    setBusy(true)
    const result = await startManualMacroRead()
    if (result.state === 'failed') {
      setBusy(false)
      setFailureCode(result.reason)
      return
    }
    await refreshState()
  }, [refreshState, startManualMacroRead])

  const push = useCallback(async (): Promise<void> => {
    setFailureCode(undefined)
    setPushNote(undefined)
    setSending(true)
    const result = await pushManualMacroConclusion()
    setSending(false)
    if (result.state === 'failed') { setFailureCode(result.reason); return }
    setPushNote(text.pushSent.replace('{count}', String(result.channelCount)))
    await refreshState()
  }, [refreshState, text.pushSent, pushManualMacroConclusion])

  const pushDisabled = pushableRunId === null || busy || sending
  const pushReason = busy ? text.pushBusy : pushableRunId === null ? text.pushEmpty : undefined
  const failureText = failureCode === undefined
    ? undefined
    : (text.failures[failureCode] ?? text.failureFallback)

  return (
    <div className="mk-act" data-macro-actions="">
      <div className="mk-act__row">
        <button
          type="button"
          className="mk-act__btn mk-act__btn--ask"
          onClick={() => { void ask() }}
          disabled={busy}
          aria-busy={busy}
          aria-label={text.ask}
        >
          {busy ? <LoadingSpinner size="sm" className="mk-act__spin" /> : <Sparkles size={14} aria-hidden="true" />}
          <span>{busy ? text.running : text.ask}</span>
        </button>
        <button
          type="button"
          className="mk-act__btn mk-act__btn--push"
          onClick={() => { void push() }}
          disabled={pushDisabled}
          aria-label={text.push}
        >
          <Send size={14} aria-hidden="true" />
          <span>{text.push}</span>
        </button>
      </div>
      {pushReason === undefined ? null : <p className="mk-act__note" data-macro-push-reason="">{pushReason}</p>}
      {failureText === undefined ? null : (
        <p className="mk-act__note mk-act__note--error" data-macro-failure="">
          <span>{failureText}</span>
          <button type="button" className="mk-act__retry" onClick={() => { void ask() }} disabled={busy}>{text.retry}</button>
        </p>
      )}
      {pushNote === undefined ? null : <p className="mk-act__note" data-macro-push-note="">{pushNote}</p>}
    </div>
  )
}
