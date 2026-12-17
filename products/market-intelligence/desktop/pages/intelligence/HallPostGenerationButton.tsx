import { useState } from 'react'
import { Button } from 'antd'

import { useProductTextKey } from '../../shared/i18n/productTextKey'

/**
 * 殿头部的「生成帖子」按钮（用户 2026-12-13）：紧挨「测试群能力」，与它并列一颗文本按钮。
 *
 * 它只做一件事：按一下，让主进程跑一条**新的**发帖线——从现有新闻库捞一条素材，
 * 交给「白鳞 · 选题 → 青鳞 · 快讯 → 巳蛇 · 审稿」这条群任务（走群任务运行时），
 * 结果全程写在殿里那一条记录上。**不碰巳蛇现有发帖链路。**
 *
 * 边界（2026-12-18 用户真机）：不弹窗、不展开面板、按钮旁不堆字。
 * - **没接线时不留死按钮**：主进程桥没连上 → 按钮 `disabled`，可访问名说清「未接线」，
 *   读屏用户听得到为什么点不了；以前这里是 `bridge === undefined → return`，点了毫无反应。
 * - **接了线但调用失败**：只把结果／失败写在殿里那一条记录上，按钮自己恢复可点（不弹提示、不堆字）。
 */
type PostGenerationResult = Readonly<{ ok: boolean; detail: string; seconds: number }>

type PostGenerationBridge = Readonly<{ postGeneration: () => Promise<PostGenerationResult> }>

const bridgeOf = (): PostGenerationBridge | undefined =>
  (globalThis as unknown as { platform?: { dsh?: PostGenerationBridge } }).platform?.dsh

const NOT_WIRED_KEY = 'pages.intelligence.portal.analysisTimeline.postGenerationNotWired'
const RUNNING_KEY = 'pages.intelligence.portal.analysisTimeline.postGenerationRunning'

export function HallPostGenerationButton(props: Readonly<{ label: string }>): React.ReactElement {
  const [running, setRunning] = useState(false)
  const resolveText = useProductTextKey()
  // 每次渲染都重取：桥在挂载前由 preload 装好，挂载时没有就是没有（不猜、不假装）。
  const wired = bridgeOf() !== undefined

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
      <Button
        aria-label={wired ? undefined : resolveText(NOT_WIRED_KEY)}
        disabled={!wired || running}
        /* 禁用态下悬停也看得到「为什么点不了」；接了线就不挂这条说明。 */
        title={wired ? undefined : resolveText(NOT_WIRED_KEY)}
        onClick={() => void run()}
        size="small"
        type="text"
      >{running ? resolveText(RUNNING_KEY) : props.label}</Button>
    </span>
  )
}
