import type { DatabaseSync } from 'node:sqlite'

import { dragonWorkLogContentOfRun } from './dragonWorkLogContent'
import { capitalWorkLogContentOfRun } from './capitalWorkLogContentOfRun'
import { analysisWorkLogContentOfRun } from './analysisWorkLogContentOfRun'
import { fearGreedWorkLogContentOfRun } from './fearGreedWorkLogContentOfRun'
import { newsWorkLogContentOfRun } from './workLogNewsContent'
import { isSessionOpenTrigger } from './sessionOpenWorkLogContent'
import { sessionOpenRowContent } from './workLogLateRows'
import { runTokensOf, type RunCallUsage } from './workLogRunTokens'

/**
 * 「运行那一行写什么内容」的**唯一拼法**（从 `workLogWritePoints` 抽出来，Chief 2026-12-12）。
 *
 * 为什么单独一个模块：那支写点文件已经贴着 500 行门禁，而这里是六个内容分支 + 用量合并；
 * 抽出来以后主文件只留一行调用。**只搬不改**：分支顺序与各自的判据一个字没动。
 *
 * 顺序就是判据：一条运行只归一个分支（各自先认自己的模块/触发键，认不出返回 `undefined`），
 * 所以顺序不改变结果；挪动它们之前先确认这一点仍然成立。
 */
export type RunContent = Readonly<{
  titleParams?: Readonly<Record<string, string | number>>
  payload?: Readonly<Record<string, unknown>>
}>

export function runContentOf(input: Readonly<{
  database: DatabaseSync
  runId: string
  status: 'running' | 'succeeded' | 'failed' | 'abandoned'
  triggerKey: string
  newsJudgementOf?: (itemId: string) => import('../../../contracts/newsWorkLogContent').NewsWorkLogJudgement | undefined
  runUsagesOf?: (runId: string) => readonly RunCallUsage[] | undefined
}>): RunContent | undefined {
  const { database, runId, status, triggerKey } = input
  const content = dragonWorkLogContentOfRun(database, runId)  // 辰龙：快照里主指标 + 读数
    ?? capitalWorkLogContentOfRun(database, runId)  // 未羊：资金面，从本跑快照算，不继承触发行
    ?? analysisWorkLogContentOfRun(database, runId)  // 戌狗：永续持仓与资金费率，读不到不留占位
    // 酉鸡：盘口成功那行写四段正文前两段；取不到就不写 summary（产品裁决 2026-12-11）。
    ?? (status === 'succeeded' && isSessionOpenTrigger(triggerKey) ? sessionOpenRowContent(database, runId) : undefined)
    // 寅虎：情绪研判，读不到留空 + completeness（Chief 2026-12-11）。
    ?? fearGreedWorkLogContentOfRun(database, runId)
    // 申猴：运行 → itemId → 判定 → 「对象 + 结果」；跨库取值由注入的读口给（Chief 2026-12-11）。
    ?? newsWorkLogContentOfRun(database, runId, input.newsJudgementOf)
  // 这一次花了多少（用户 2026-12-12）：与服务端报的用量同一个事务落进 payload；拿不到就不写这个键。
  const tokens = runTokensOf(database, runId, input.runUsagesOf?.(runId))
  if (tokens === undefined) return content
  return { ...(content ?? {}), payload: { ...(content?.payload ?? {}), tokens } }
}
