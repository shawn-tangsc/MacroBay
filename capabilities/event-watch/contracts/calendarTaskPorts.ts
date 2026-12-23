/**
 * 日历域写入任务/工作日志的端口形状（依赖产品实现，能力包只认结构）。
 *
 * 产品 `createEvidenceTaskRecorder` / `WorkLogWritePoints` 仍留产品；能力组件通过这里声明的
 * 最小接口接收注入，不 import 产品 store。
 */
export type EvidenceTaskRecorder = (input: Readonly<{
  requestKey: string
  status: 'running' | 'succeeded' | 'failed' | 'refused'
  step: 'accepted' | 'working' | 'final'
  occurredAt: string
  groupName?: string
  objectKey?: string
  reasonCode?: string
  sessionId?: string
}>) => boolean

export type WebBackfillRecordedEntry = Readonly<{
  action: 'consensus' | 'release-time' | 'official-source'
  objectKey: string
  occurredAt: string
  state: 'done' | 'skipped' | 'failed'
  reasonCode?: string
  domain?: string
  push?: Readonly<{ state: string; decision?: string; reason: string }>
  groupName?: string
  measure?: string
  value?: string
}>

export type CalendarWebBackfillWorkLog = Readonly<{
  webBackfillRecorded: (entry: WebBackfillRecordedEntry) => boolean
}>
