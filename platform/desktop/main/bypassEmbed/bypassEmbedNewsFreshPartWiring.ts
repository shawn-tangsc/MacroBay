/**
 * 申猴的「一单结束 → 换一段干净会话」接线（2026-12-11，按巳蛇实验的同一条语义）。
 *
 * 触发由产品侧在**收尾点**调用 `noteNewsAnalysisFinished()`（新闻分析的推送/写回完成之后），
 * 这里只负责：找申猴、延时几秒、调一次 `new-part { manual, clean }`、成功/忙/失败各落一行日志。
 * 不删任何东西，旧 part 留档；失败不重试、不阻塞、不影响那次投递。
 *
 * 开关：`MACROBAY_FRESH_PART_AFTER_NEWS`，**默认开**（用户 2026-12-12 要做这个实验）；
 * 设成 `0/false/no/off` 即关掉。与巳蛇那条实验的开关分开，各自回滚。
 */

import {
  createFreshPartExperiment,
  FRESH_PART_NEWS_EXPERIMENT_ENV,
  FRESH_PART_NEWS_ROLE_KEY,
  type FreshPartExperiment,
  type FreshPartOutcome
} from './bypassEmbedFreshPartExperiment'
import { findBypassBotIdByName, startFreshPartViaBypass } from './bypassEmbedFreshPartStart'
import { readGeneratedBypassRoles } from './bypassEmbedGeneratedRoles'

export type NewsAnalysisFinishedSink = () => void

/**
 * 这个实验**默认开**：用户 2026-12-12 要的就是「每分析完一次就 new-part 一次」，
 * 观察上下文不再累积。想关掉就设 `MACROBAY_FRESH_PART_AFTER_NEWS=0`（与巳蛇那条互不影响）。
 */
export function newsFreshPartEnabled(env: Readonly<Record<string, string | undefined>>): boolean {
  const raw = env[FRESH_PART_NEWS_EXPERIMENT_ENV]
  if (raw === undefined) return true
  return !['0', 'false', 'no', 'off'].includes(raw.trim().toLowerCase())
}

let sink: NewsAnalysisFinishedSink | undefined

/** 组合根装一次；测试可传 `undefined` 清掉。 */
export function setNewsAnalysisFinishedSink(next: NewsAnalysisFinishedSink | undefined): void {
  sink = next
}

/** 新闻分析真正收尾时调用：排一次延时换 part（开关关着时内部直接返回）。 */
export function noteNewsAnalysisFinished(): void {
  sink?.()
}

export function wireNewsFreshPartExperiment(input: Readonly<{
  log: (event: string, fields: Record<string, unknown>) => void
  env?: Readonly<Record<string, string | undefined>>
  /** 测试接缝：默认从构建期角色表取申猴的名字。 */
  botName?: string
  findBotId?: (botName: string) => string | undefined | Promise<string | undefined>
  startFreshPart?: (botId: string) => Promise<FreshPartOutcome>
  schedule?: (run: () => Promise<void> | void, delayMs: number) => unknown
  /** 测试接缝：不传就按环境变量判。 */
  enabled?: boolean
}>): FreshPartExperiment {
  const experiment = createFreshPartExperiment({
    enabled: input.enabled ?? newsFreshPartEnabled(input.env ?? globalThis.process.env),
    botName: input.botName ?? readGeneratedBypassRoles().find((role) => role.id === FRESH_PART_NEWS_ROLE_KEY)?.name,
    findBotId: input.findBotId ?? findBypassBotIdByName,
    startFreshPart: input.startFreshPart ?? startFreshPartViaBypass,
    log: input.log,
    ...(input.schedule === undefined ? {} : { schedule: input.schedule })
  })
  setNewsAnalysisFinishedSink(() => experiment.noteUnitFinished())
  return experiment
}
