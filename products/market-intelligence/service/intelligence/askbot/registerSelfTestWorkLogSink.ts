/**
 * 「测试群能力」自测结果的**产品侧落点**（2026-12-13，用户要求做完）。
 *
 * 分工：
 * ```
 * 平台  跑自测（建群 → 只点第一个人 → 等它把活交给第二个人），结果通过 sink 交出来
 * 产品  这里写两行 mi_work_log、并把整单结论推一条出去
 * ```
 * 为什么自测要挑十二生肖当成员：记录契约只收 `zodiac-*` 的 actorKey，
 * 普通 bot 写进去会被写点判成 unmapped（一行都落不下）。
 *
 * 三条边界：
 * 1. 写失败/推失败**不作废自测结论**——记录是附带的，自测成败是它自己的事实；
 * 2. 映射不到生肖就跳过那一行并记日志，**不猜、不借名**；
 * 3. 只写成功路径的两行；失败路径写一行失败记录（说明卡在哪）。
 */
import { setGroupSelfTestOutcomeSink } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupSelfTestSink'

import type { WorkLogStore } from '../store/workLogStore'
import { writeAskBotWorkLog } from './askBotWorkLogSink'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

export function registerSelfTestWorkLogSink(input: Readonly<{
  workLog: Pick<WorkLogStore, 'appendWorkLog'>
  log?: LogFn
}>): void {
  setGroupSelfTestOutcomeSink((outcome) => {
    const requestKey = `group-self-test:${outcome.roomName}`
    const rows = outcome.steps.length > 0
      ? outcome.steps.map((step, index) => ({
        botName: step.actorKey,
        summary: step.summary,
        revision: index + 1
      }))
      : [{ botName: '', summary: outcome.detail, revision: 1 }]

    for (const row of rows) {
      // botName 用 actorKey 反查不到生肖时 writeAskBotWorkLog 会返回 unmapped——跳过并记一行日志，不借名。
      const result = writeAskBotWorkLog(input.workLog, {
        kind: 'analysis',
        status: outcome.ok ? 'succeeded' : 'failed',
        processText: null,
        deliverable: row.summary,
        botName: row.botName,
        requestKey: `${requestKey}:${String(row.revision)}`,
        at: Date.now(),
        revision: 1,
        object: outcome.roomName === '' ? '测试群能力' : `测试群能力 · ${outcome.roomName}`,
        summary: row.summary,
        step: 'final'
      })
      if (result === 'unmapped') {
        input.log?.('warn', 'bypass-embed.self-test-record-unmapped', { actorKey: row.botName })
      }
    }
  })
}
