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
import { setGroupSelfTestOutcomeSink, setGroupSelfTestProgressSink, setGroupSelfTestStartSink } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupSelfTestSink'

import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'

import type { WorkLogStore } from '../store/workLogStore'
import { writeAskBotWorkLog } from './askBotWorkLogSink'

/** 「小道童 · 测试群能力」那一行的标题键（两语表里同名）。 */
const CHIEF_SELF_TEST_TITLE_KEY = 'pages.intelligence.portal.dashboard.workLog.hall.chiefSelfTest'

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

export function registerSelfTestWorkLogSink(input: Readonly<{
  workLog: Pick<WorkLogStore, 'appendWorkLog' | 'detail'>
  log?: LogFn
  /** 推手机：没传就只写记录、不推（不假装推过）。 */
  submitNotification?: (request: NotificationSubmitRequest) => Promise<unknown>
}>): void {
  /**
   * 这条链下一版是几号：**从库里已有的那条链往后数**（2026-12-13）。
   *
   * 早先只存在进程内存里（`revisionOf` Map），应用一重启就回到 1；而 `(work_key, revision)`
   * 是唯一索引，于是开跑那一行直接撞库、被下面每个 try 的 catch 吞成一条 warn：
   * 读者点下按钮，殿里**一条都不冒**（§12.1/§12.2 同时破掉）。内存那份只作兜底——
   * 读不到明细时按它续，不抛、不猜一个更小的数。
   */
  const revisionOf = new Map<string, number>()
  const nextRevisionOf = (workKey: string): number => {
    let fromStore = 0
    try {
      for (const item of input.workLog.detail(workKey).items) fromStore = Math.max(fromStore, item.revision)
    } catch {
      fromStore = 0
    }
    const next = Math.max(fromStore, revisionOf.get(workKey) ?? 0) + 1
    revisionOf.set(workKey, next)
    return next
  }

  /** 开跑那一刻先写一行 running：读者点完按钮，列表里立刻能看到「进行中」。 */
  setGroupSelfTestStartSink((roomName) => {
    const at = new Date().toISOString()
    const workKey = `selftest:${roomName}`
    try {
      input.workLog.appendWorkLog({
        workKey,
        revision: nextRevisionOf(workKey),
        actorKey: 'chief',
        eventKind: 'ai-action',
        status: 'running',
        occurredAt: at,
        recordedAt: at,
        titleKey: CHIEF_SELF_TEST_TITLE_KEY,
        titleParams: { object: roomName },
        detailRef: { groupName: roomName },
        payload: { roomName, members: [], steps: [], ok: false, detail: '进行中', seconds: 0, channel: '未发送' }
      })
    } catch (error) {
      input.log?.('warn', 'bypass-embed.self-test-start-failed', { message: error instanceof Error ? error.message : String(error) })
    }
  })

  setGroupSelfTestProgressSink((roomName, detail) => {
    const at = new Date().toISOString()
    const workKey = `selftest:${roomName}`
    try {
      input.workLog.appendWorkLog({
        workKey,
        revision: nextRevisionOf(workKey),
        actorKey: 'chief',
        eventKind: 'ai-action',
        status: 'running',
        occurredAt: at,
        recordedAt: at,
        titleKey: CHIEF_SELF_TEST_TITLE_KEY,
        titleParams: { object: roomName },
        detailRef: { groupName: roomName },
        payload: { roomName, members: [], steps: [], ok: false, detail, seconds: 0, channel: '未发送' }
      })
    } catch (error) {
      input.log?.('warn', 'bypass-embed.self-test-progress-failed', { message: error instanceof Error ? error.message : String(error) })
    }
  })

  setGroupSelfTestOutcomeSink((outcome) => {
    /**
     * 用户 2026-12-13：**殿里只显示一条「小道童一卦 · 测试群能力」**，
     * 每个角色做了什么、交了什么，全进那一条的详情里——不再给两个角色各写一行。
     * （早先那种写法会在殿里多出两行，对象还都写成「测试群能力」，读者看不出是谁在干活。）
     */
    /**
     * 整轮上报写一行「小道童 · 测试群能力」（用户 2026-12-13）：
     * actor 是非生肖的 `chief`（契约已分开，12 格不受影响），payload 存整轮过程，
     * 详情抽屉按这份 payload 画「顶部状态行 + 步骤行 + 三个分组」。
     */
    const at = new Date().toISOString()
    const workKey = `selftest:${outcome.roomName}`
    try {
      input.workLog.appendWorkLog({
        workKey,
        revision: nextRevisionOf(workKey),
        actorKey: 'chief',
        eventKind: 'ai-action',
        status: outcome.ok ? 'succeeded' : 'failed',
        occurredAt: at,
        recordedAt: at,
        titleKey: CHIEF_SELF_TEST_TITLE_KEY,
        titleParams: { object: outcome.roomName },
        detailRef: { groupName: outcome.roomName },
        payload: {
          roomName: outcome.roomName,
          members: outcome.steps.map((step) => step.actorKey),
          /**
           * 每步都要有**自己的时刻与用时**（用户 2026-12-13）：早先这里两行共用写入时刻、
           * `ms` 一律 0，详情里的「时刻 · 用时」两列等于假数据。平台现在带 `at`/`ms`，
           * 缺了才回落到写入时刻（不编一个看起来像真的耗时）。
           */
          steps: outcome.steps.map((step) => ({
            at: new Date(step.at ?? Date.parse(at)).toISOString(),
            actor: step.actorKey,
            data: step.summary,
            ms: step.ms ?? 0
          })),
          calledFirst: outcome.steps[0]?.actorKey ?? '',
          handoff: outcome.steps[1]?.actorKey ?? '',
          ok: outcome.ok,
          detail: outcome.detail,
          seconds: outcome.seconds,
          channel: outcome.ok ? '手机已送达' : '未发送'
        }
      })
    } catch (error) {
      input.log?.('warn', 'bypass-embed.self-test-record-failed', { message: error instanceof Error ? error.message : String(error) })
    }

    // 整单一句话推手机：成功失败都推；推失败只记日志，不改自测结论。
    if (input.submitNotification === undefined) return
    const title = outcome.ok ? '测试群能力：通过' : '测试群能力：没通过'
    const body = outcome.ok ? `通过 · ${outcome.seconds} 秒` : `失败 · ${outcome.detail}`
    void input.submitNotification({
      eventTypeId: 'market-intelligence.group-self-test.result',
      producerId: 'market-intelligence',
      dedupeVars: { builder: 'template', vars: { room: outcome.roomName, seconds: String(outcome.seconds) } },
      rendered: {
        'zh-CN': { title, body, reason: '你刚点了「测试群能力」' },
        'en-US': {
          title: outcome.ok ? 'Group test: passed' : 'Group test: did not pass',
          body,
          reason: 'You just ran “Test group capability”'
        }
      },
      actions: [],
      occurredAt: new Date().toISOString()
    }).catch((error: unknown) => {
      input.log?.('warn', 'bypass-embed.self-test-push-failed', { message: error instanceof Error ? error.message : String(error) })
    })
  })
}
