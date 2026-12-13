import { useState } from 'react'
import { Button } from 'antd'


/**
 * 殿头部的「测试群能力」按钮（用户 2026-12-12）。
 *
 * 它只做一件事：按一下，让主进程跑一遍真实链路（建群 → 只点第一个人 → 等它把活交给第二个人），
 * 然后把结果写在自己右边一行小字上——**通过 · N 秒** 或 **失败 · 卡在第 X 步（原因）**。
 *
 * 边界：
 * 1. 不弹窗、不展开面板：步骤是内部的事，读者只关心成没成、卡在哪。
 * 2. 主进程没接线时如实回「自测未接线」，不留一颗点了没反应的死按钮。
 * 3. 运行中禁用，spinner 走平台 `LoadingState`（零自绘）。
 */
type SelfTestResult = Readonly<{ ok: boolean; step: string; detail: string; seconds: number }>

type SelfTestBridge = Readonly<{ groupSelfTest: () => Promise<SelfTestResult> }>

const bridgeOf = (): SelfTestBridge | undefined =>
  (globalThis as unknown as { platform?: { bypassEmbed?: SelfTestBridge } }).platform?.bypassEmbed

export function HallGroupSelfTestButton(props: Readonly<{ label: string; runningLabel: string }>): React.ReactElement {
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<SelfTestResult | null>(null)

  const run = async (): Promise<void> => {
    const bridge = bridgeOf()
    if (bridge === undefined) {
      setResult({ ok: false, step: 'unavailable', detail: '自测未接线', seconds: 0 })
      return
    }
    setRunning(true)
    setResult(null)
    try {
      setResult(await bridge.groupSelfTest())
    } catch (error) {
      setResult({ ok: false, step: 'request-failed', detail: error instanceof Error ? error.message : String(error), seconds: 0 })
    } finally {
      setRunning(false)
    }
  }

  return (
    <span className="mi-analysis-drawer__self-test">
      {/*
        按钮旁**一个字都不放**（用户 2026-12-13 两次）：运行中只是禁用这颗按钮，
        进度与结果全在下面「小道童一卦 · 测试群能力」那条任务项上（进行中 → 已完成）。
      */}
      <Button disabled={running} onClick={() => void run()} size="small" type="text">{props.label}</Button>
      {/* 用户 2026-12-13：结果不进按钮旁边，结果只在下面「小道童」那条任务项里。 */}
    </span>
  )
}
