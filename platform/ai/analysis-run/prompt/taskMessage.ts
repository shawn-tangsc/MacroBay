import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

/**
 * 发给 DSH 生肖 bot 的通用任务消息外壳（从产品 `analysis/analysisDshTaskMessage` 的通用部分迁入平台）。
 *
 * 人设与写法归 bot 自己的 SKILL.md，不在这里重复；平台只拼「任务头 + 契约/说明正文 + 冻结证据」，
 * 也不生成系统消息。各角色的契约正文由能力/装配注入（市场那份在产品装配、新闻在 intelligence，
 * 平台不 import 能力、不内置任何领域文案）。
 */
export type AnalysisTask = Readonly<{
  /** 哪一档（与 agentRoles 的 zodiacKey 同一套）。 */
  role: string
  /**
   * 新档 profile id（如 `daily-strategy` / `intraday-review` / 旧 `session-open`）：
   * 由 hooks.buildPrompt 的 `AnalysisPromptSpec.profileId` 透传，任务消息按它分派契约正文。
   */
  profileId?: string
  /** 盘口是哪个开盘（asia/europe/us）；别的档没有。 */
  slot?: string
  asOf: string
  dataCutoff?: string
  language: 'zh-CN' | 'en-US'
  /** 读者设置时区：观测时刻展示串按它格式化；不给由调用方按自己的口径定。 */
  timeZone?: string
  /** 读者能看到这次为什么跑。 */
  trigger: string
}>

export type AnalysisTaskMessageInput = Readonly<{
  task: AnalysisTask
  facts: readonly unknown[]
  evidenceRefs: readonly unknown[]
  taskRules?: readonly string[]
  /** hooks.buildPrompt 返回的完整 JSON 形状与字段规则正文（新 profile 用）。 */
  outputContract?: string
  /** hooks.buildPrompt 返回的分段写作/口径说明（新 profile 用；每段 text 非空）。 */
  sections?: readonly Readonly<{ id: string; text: string }>[]
  factSummary?: Readonly<{ facts: string; quotes: readonly string[] }>
  newsBodyText?: string
  previousSession?: Readonly<{
    triggerKey: string
    asOf: string
    readings: readonly Readonly<{
      metric: string
      value: string | number | null
      unit: string | null
      observedAt: string | null
    }>[]
  }>
}>

export type AnalysisTaskMessageRenderer = (input: AnalysisTaskMessageInput) => readonly StructuredModelMessage[]

export function buildAnalysisTaskMessage(input: Readonly<{
  task: AnalysisTask
  /** 契约与写法正文：从「## 你要交什么」开始到证据段之前（内部空行原样保留，shell 负责与证据段之间的空行）。 */
  bodyLines: readonly string[]
  /** 本次运行的冻结证据载荷（已按该档口径切片/句柄化）。 */
  evidence: unknown
}>): readonly StructuredModelMessage[] {
  const { task } = input
  const lines = [
    '## 这次的任务',
    `- 角色：${task.role}${task.slot === undefined ? '' : `（${task.slot} 开盘）`}`,
    `- 触发：${task.trigger}`,
    `- 数据截止（asOf）：${task.asOf}${task.dataCutoff === undefined ? '' : `　数据窗截止：${task.dataCutoff}`}`,
    `- 正文语言：${task.language}`,
    '',
    ...input.bodyLines,
    '',
    '## 本次运行的冻结证据',
    JSON.stringify(input.evidence, null, 0)
  ]
  return [{ role: 'user', content: lines.join('\n') }]
}
