import { useState } from 'react'
import { Button } from 'antd'

/**
 * 殿头部的「生成帖子」按钮（用户 2026-12-13）：紧挨「测试群能力」，与它并列一颗文本按钮。
 *
 * 它只做一件事：按一下，让主进程跑一条**新的**发帖线——从现有新闻库捞一条素材，
 * 交给「白鳞 · 选题 → 青鳞 · 快讯 → 巳蛇 · 审稿」这条群任务（走群任务运行时），
 * 结果全程写在殿里那一条记录上。**不碰巳蛇现有发帖链路。**
 *
 * 边界：不弹窗、不展开面板；主进程没接线时回「生成帖子未接线」，不留死按钮。
 */
type PostGenerationResult = Readonly<{ ok: boolean; detail: string; seconds: number }>

type PostGenerationBridge = Readonly<{ postGeneration: () => Promise<PostGenerationResult> }>

const bridgeOf = (): PostGenerationBridge | undefined =>
  (globalThis as unknown as { platform?: { bypassEmbed?: PostGenerationBridge } }).platform?.bypassEmbed

export function HallPostGenerationButton(props: Readonly<{ label: string }>): React.ReactElement {
  const [running, setRunning] = useState(false)

  const run = async (): Promise<void> => {
    const bridge = bridgeOf()
    if (bridge === undefined) return
    setRunning(true)
    try {
      await bridge.postGeneration()
    } catch {
      // 结果与失败都写在殿里那一条记录上（用户 2026-12-13：结果不进按钮旁边）。
    } finally {
      setRunning(false)
    }
  }

  return (
    <span className="mi-analysis-drawer__self-test">
      <Button disabled={running} onClick={() => void run()} size="small" type="text">{props.label}</Button>
    </span>
  )
}
