import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { Button } from 'antd'
import { Settings } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import {
  macroDrawerActionsText,
  pushManualMacroConclusion,
  readManualMacroState,
  startManualMacroRead,
  type ManualMacroConclusion
} from '@capabilities/macro-research/ui'

/**
 * 辰龙工作台页头右上角的两个动作：
 * - 「宏观解读」：与宏观抽屉的「叫辰龙解读」同一条手动解读链路；生成完成后自动推到已启用通道，
 *   正文由页内「最新宏观解读」卡片展示；
 * - 设置齿轮：打开辰龙模块设置（由产品页宿主的设置中心接手）。
 * 样式与位置参照巳蛇页头的「生成帖子」按钮；反馈改按钮文字 + 屏读 role=status。
 */
export type DragonWorkbenchTopActionsProps = Readonly<{
  /** 产品页设置了设置中心宿主时传入；不传则不出齿轮（与情报黑市页同一口径）。 */
  onOpenSettings?: () => void
  /** 一次新的宏观解读生成后通知工作台刷新「最新宏观解读」卡片。 */
  onMacroReadUpdated?: () => void
}>

type Phase = 'idle' | 'running' | 'done' | 'pushed' | 'pushFailed' | 'failed'

const TEXT = Object.freeze({
  'zh-CN': Object.freeze({
    read: '宏观解读',
    running: '解读中…',
    done: '已生成',
    pushed: '已推送',
    pushFailed: '没推出去',
    failed: '没解读成',
    settings: '设置'
  }),
  'en-US': Object.freeze({
    read: 'Macro read',
    running: 'Reading…',
    done: 'Generated',
    pushed: 'Pushed',
    pushFailed: 'Not pushed',
    failed: 'Not generated',
    settings: 'Settings'
  })
})

const SETTINGS_KEY = 'dragonWorkbench.settings'

export function DragonWorkbenchTopActions({ onOpenSettings, onMacroReadUpdated }: DragonWorkbenchTopActionsProps): ReactElement {
  const language = useShellLanguage()
  const copy = TEXT[language === 'en-US' ? 'en-US' : 'zh-CN']
  const actionsText = useMemo(
    () => macroDrawerActionsText(language === 'en-US' ? 'en-US' : 'zh-CN'),
    [language]
  )
  const [phase, setPhase] = useState<Phase>('idle')
  const [busy, setBusy] = useState(false)
  const [failureText, setFailureText] = useState<string | undefined>(undefined)
  const startedPushableRef = useRef<string | null | undefined>(undefined)
  const pushedRunRef = useRef<string | null>(null)
  const onMacroReadUpdatedRef = useRef(onMacroReadUpdated)
  const pollRef = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  const flashRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const mountedRef = useRef(true)

  useEffect(() => {
    onMacroReadUpdatedRef.current = onMacroReadUpdated
  }, [onMacroReadUpdated])

  const clearPoll = useCallback((): void => {
    if (pollRef.current !== undefined) {
      clearInterval(pollRef.current)
      pollRef.current = undefined
    }
  }, [])

  const clearFlash = useCallback((): void => {
    if (flashRef.current !== undefined) {
      clearTimeout(flashRef.current)
      flashRef.current = undefined
    }
  }, [])

  const flash = useCallback((next: Phase, failure?: string): void => {
    if (!mountedRef.current) return
    setPhase(next)
    if (failure !== undefined) setFailureText(failure)
    clearFlash()
    flashRef.current = setTimeout(() => {
      flashRef.current = undefined
      if (!mountedRef.current) return
      setPhase('idle')
      setFailureText(undefined)
    }, 4_000)
  }, [clearFlash])

  const finish = useCallback((statePushable: string | null, conclusion: ManualMacroConclusion | null | undefined): void => {
    clearPoll()
    if (!mountedRef.current) return
    setBusy(false)
    const changed = statePushable !== startedPushableRef.current
    if (!(changed && conclusion !== null && conclusion !== undefined)) {
      flash('failed')
      return
    }
    // 同一条运行只推一次：轮询的最后一个在途请求可能再次回到这里。
    if (statePushable !== null && pushedRunRef.current === statePushable) return
    pushedRunRef.current = statePushable
    flash('done')
    onMacroReadUpdatedRef.current?.()
    void (async (): Promise<void> => {
      const result = await pushManualMacroConclusion()
      if (!mountedRef.current) return
      if (result.state === 'accepted') flash('pushed')
      else flash('pushFailed', actionsText.failures[result.reason] ?? actionsText.failureFallback)
    })()
  }, [actionsText, clearPoll, flash])

  const beginPoll = useCallback((): void => {
    clearPoll()
    pollRef.current = setInterval(() => {
      void readManualMacroState().then((state) => {
        if (!mountedRef.current || state === undefined) return
        if (state.busy) return
        finish(state.pushableRunId, state.conclusion)
      })
    }, 2_000)
  }, [clearPoll, finish])

  useEffect(() => {
    mountedRef.current = true
    void readManualMacroState().then((state) => {
      if (!mountedRef.current || state === undefined) return
      if (state.busy) {
        setBusy(true)
        setPhase('running')
        beginPoll()
      }
    })
    return () => {
      mountedRef.current = false
      clearPoll()
      clearFlash()
    }
  }, [beginPoll, clearFlash, clearPoll])

  const run = useCallback(async (): Promise<void> => {
    if (busy) return
    clearFlash()
    setFailureText(undefined)
    const before = await readManualMacroState()
    startedPushableRef.current = before?.pushableRunId ?? null
    setBusy(true)
    setPhase('running')
    const result = await startManualMacroRead()
    if (!mountedRef.current) return
    if (result.state === 'failed') {
      setBusy(false)
      setFailureText(actionsText.failures[result.reason] ?? actionsText.failureFallback)
      flash('failed')
      return
    }
    pushedRunRef.current = null
    beginPoll()
  }, [actionsText, beginPoll, busy, clearFlash, flash])

  const shown = phase === 'idle'
    ? copy.read
    : phase === 'running'
      ? copy.running
      : phase === 'done'
        ? copy.done
        : phase === 'pushed'
          ? copy.pushed
          : phase === 'pushFailed'
            ? copy.pushFailed
            : copy.failed

  const resolveSettingsText = (key: string): string => (key === SETTINGS_KEY ? copy.settings : key)

  return (
    <>
      <div className="dw-top-actions__row">
        {onOpenSettings === undefined ? null : (
          <IconButton
            ariaLabelKey={SETTINGS_KEY}
            tooltipKey={SETTINGS_KEY}
            icon={Settings}
            size="sm"
            variant="plain"
            resolveText={resolveSettingsText}
            onSelect={() => { onOpenSettings() }}
          />
        )}
        <Button
          className="dw-top-read"
          type="text"
          size="small"
          loading={busy}
          disabled={busy}
          title={phase === 'idle' ? undefined : (failureText ?? shown)}
          onClick={() => { void run() }}
        >{shown}</Button>
        <span aria-live="polite" role="status" className="dw-sr-only">{failureText ?? (phase === 'idle' ? '' : shown)}</span>
      </div>
    </>
  )
}
