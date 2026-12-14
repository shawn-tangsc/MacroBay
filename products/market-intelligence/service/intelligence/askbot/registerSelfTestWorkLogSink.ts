/**
 * 「测试群能力」在**产品侧**的落点（2026-12-13，改成群任务运行时的 sink）。
 *
 * 运行时把两件事交过来：
 * ```
 * record  这一版该写什么（revision 递增，同一 workKey 折叠后只显示最新一版）
 * notify  这一单结束了、该推手机（运行时按 workflow.push 决定叫不叫）
 * ```
 * 产品这边只做两件：写一行 `mi_work_log`（挂在小道童名下，payload 存整轮过程）、推一句话。
 *
 * 边界：
 * 1. 写失败/推失败**不作废自测结论**——记录是附带的，自测成败是它自己的事实；
 * 2. 不替任何角色编结论：每步原文就是运行时从群里读到的那两条；
 * 3. 灰着的生肖没有写点（`enabled:false`），运行时只在「一条主记录」上留痕，
 *    所以不再出现「两条角色记录写不进、静默跳过」那种半截状态。
 */
import { setGroupTaskSink } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskSink'

import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'

import type { WorkLogStore } from '../store/workLogStore'

/** 「小道童 · 测试群能力」那一行的标题键（两语表里同名）。 */
const CHIEF_SELF_TEST_TITLE_KEY = 'pages.intelligence.portal.dashboard.workLog.hall.chiefSelfTest'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

export function registerSelfTestWorkLogSink(input: Readonly<{
  workLog: Pick<WorkLogStore, 'appendWorkLog'>
  log?: LogFn
  /** 推手机：没传就只写记录、不推（不假装推过）。 */
  submitNotification?: (request: NotificationSubmitRequest) => Promise<unknown>
}>): void {
  setGroupTaskSink((event) => {
    if (event.kind === 'notify') {
      const run = event.run
      if (input.submitNotification === undefined) return
      const title = run.ok ? '测试群能力：通过' : '测试群能力：没通过'
      const body = run.ok ? `通过 · ${String(run.seconds)} 秒` : `失败 · ${run.detail}`
      void input.submitNotification({
        eventTypeId: 'market-intelligence.group-self-test.result',
        producerId: 'market-intelligence',
        dedupeVars: { builder: 'template', vars: { room: run.roomName, seconds: String(run.seconds) } },
        rendered: {
          'zh-CN': { title, body, reason: '你刚点了「测试群能力」' },
          'en-US': {
            title: run.ok ? 'Group test: passed' : 'Group test: did not pass',
            body,
            reason: 'You just ran “Test group capability”'
          }
        },
        actions: [],
        occurredAt: new Date().toISOString()
      }).catch((error: unknown) => {
        input.log?.('warn', 'bypass-embed.self-test-push-failed', { message: error instanceof Error ? error.message : String(error) })
      })
      return
    }

    const { run, revision } = event
    const at = new Date().toISOString()
    const members = run.workflow.members.map((member) => member.name)
    try {
      input.workLog.appendWorkLog({
        workKey: run.workKey,
        revision: revision.revision,
        actorKey: 'chief',
        eventKind: 'ai-action',
        status: revision.status,
        occurredAt: at,
        recordedAt: at,
        titleKey: CHIEF_SELF_TEST_TITLE_KEY,
        titleParams: { object: run.roomName },
        detailRef: { groupName: run.roomName, ...(run.roomId === '' ? {} : { roomId: run.roomId }) },
        payload: {
          roomName: run.roomName,
          members,
          steps: run.steps,
          calledFirst: run.workflow.lead?.name ?? run.workflow.members[0]?.name ?? '',
          handoff: members[1] ?? '',
          ok: run.ok,
          detail: run.detail,
          seconds: run.seconds,
          nudges: run.nudges,
          channel: run.ok ? '手机已送达' : '未发送',
          // 兜底监看状态（用户 2026-12-14）：三态 + 理由 + 最后进展 + 升级次数，与业务字段并列。
          ...(revision.monitor === undefined ? {} : { monitor: revision.monitor })
        }
      })
    } catch (error) {
      input.log?.('warn', 'bypass-embed.self-test-record-failed', { message: error instanceof Error ? error.message : String(error) })
    }
  })
}
