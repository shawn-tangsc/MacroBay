import type { DatabaseSync } from 'node:sqlite'

import { dragonWorkLogContentOfRun } from '@capabilities/macro-research'
import { capitalWorkLogContentOfRun } from '@capabilities/funds-ledger'
import { analysisWorkLogContentOfRun } from '@capabilities/derivatives'
import { fearGreedWorkLogContentOfRun } from '@capabilities/sentiment'
import { newsWorkLogContentOfRun } from '@capabilities/intelligence'
import { marketStateWorkLogContentOfRun } from '@capabilities/market-watch'
import { isSessionOpenTrigger, sessionOpenRowContent } from '@capabilities/market-open'
import { analysisFailureSentenceOf } from '@platform/ai/analysis-run/run/runFailureDisplay'

/**
 * 「运行那一行写什么内容」的**唯一拼法**（从 `workLogWritePoints` 抽出来，Chief 2026-12-12）。
 *
 * 为什么单独一个模块：那支写点文件已经贴着 500 行门禁，而这里是六个内容分支 + 用量合并；
 * 抽出来以后主文件只留一行调用。**只搬不改**：分支顺序与各自的判据一个字没动。
 *
 * 顺序就是判据：一条运行只归一个分支（各自先认自己的模块/触发键，认不出返回 `undefined`），
 * 所以顺序不改变结果；挪动它们之前先确认这一点仍然成立。
 *
 * 归属（B3-3，2026-12-20 定）：产品暂留（跨能力运行内容分派）。判据：分派表 import 六个能力包的
 * 公开入口与 market-open，平台不能 import 能力；领域内容已经全部在各能力包，这里只按触发键/运行
 * 选一个分支，外加产品分析失败原因句。等 A1–A9 各能力用 `AnalysisCapabilityHooks.buildWorkRecord`
 * 接进平台运行器后，这个分派由 hook 替代并删除。
 */
export type RunContent = Readonly<{
  titleParams?: Readonly<Record<string, string | number>>
  payload?: Readonly<Record<string, unknown>>
}>

export function runContentOf(input: Readonly<{
  database: DatabaseSync
  runId: string
  status: 'running' | 'succeeded' | 'failed' | 'abandoned' | 'skipped'
  triggerKey: string
  /**
   * 这一跑排队的那一刻（UTC 原值）：盘口行只存事实，「是不是迟到补跑」由殿读口
   * 按当前读者时区现算（Chief 2026-12-15 拍口子）——存一个跟随时区变的布尔会与时间轴打架。
   */
  queuedAt: string
  newsJudgementOf?: (itemId: string) => import('@capabilities/intelligence').NewsWorkLogJudgement | undefined
}>): RunContent | undefined {
  const { database, runId, status, triggerKey } = input
  const sessionOpenRun = { runId, triggerKey, queuedAt: input.queuedAt }
  const content = dragonWorkLogContentOfRun(database, runId)  // 辰龙：快照里主指标 + 读数
    ?? capitalWorkLogContentOfRun(database, runId)  // 未羊：资金面，从本跑快照算，不继承触发行
    ?? analysisWorkLogContentOfRun(database, runId)  // 戌狗：永续持仓与资金费率，读不到不留占位
    /**
     * 子鼠（2026-12-15）：这条分支**从来没接上过**——`marketStateWorkLogContentOfRun` 早就写好了，
     * 但 `runContentOf` 里没有它，于是子鼠的运行行只剩 `payload.tokens`、`title_params` 是 `{}`，
     * 被「可汇报」判据筛掉：殿里只有规则触发行看得见，手动跑的成功行一条都看不见。
     */
    ?? marketStateWorkLogContentOf(database, runId)
    // 酉鸡：盘口成功那行写四段正文前两段；取不到就不写 summary（产品裁决 2026-12-11）。
    ?? (status === 'succeeded' && isSessionOpenTrigger(triggerKey) ? sessionOpenRowContent(database, sessionOpenRun) : undefined)
    // 寅虎：情绪研判，读不到留空 + completeness（Chief 2026-12-11）。
    ?? fearGreedWorkLogContentOfRun(database, runId)
    // 申猴：运行 → itemId → 判定 → 「对象 + 结果」；跨库取值由注入的读口给（Chief 2026-12-11）。
    ?? newsWorkLogContentOfRun(database, runId, input.newsJudgementOf)
  if (content !== undefined) return content
  /**
   * 失败 / 已过期 / 已跳过行没有业务内容（没有摘要、没有判定）：2026-12-20 起把
   * `failure_code + failure_detail_code` 翻成一句人话写进 `payload.detail`，殿行不再落
   * 「未记录原因」。读不到运行行或没有可说的码就返回 undefined（不编原因）。
   */
  if (status === 'failed' || status === 'abandoned' || status === 'skipped') {
    const row = database
      .prepare('select failure_code, failure_detail_code from mi_analysis_runs where id=?')
      .get(runId) as { failure_code?: unknown; failure_detail_code?: unknown } | undefined
    const sentence = analysisFailureSentenceOf(
      typeof row?.failure_code === 'string' ? row.failure_code : undefined,
      typeof row?.failure_detail_code === 'string' ? row.failure_detail_code : undefined
    )
    return sentence === undefined ? undefined : { payload: { detail: sentence } }
  }
  return undefined
}

/** 子鼠：`content` 三个分支只取有内容那一支；不适用/读不到都当作「这一支没内容」。 */
function marketStateWorkLogContentOf(database: DatabaseSync, runId: string): RunContent | undefined {
  const content = marketStateWorkLogContentOfRun(database, runId)
  if (content.kind !== 'content') return undefined
  return {
    ...(Object.keys(content.titleParams).length === 0 ? {} : { titleParams: content.titleParams }),
    ...(Object.keys(content.payload).length === 0 ? {} : { payload: content.payload })
  }
}
