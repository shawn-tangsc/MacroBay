import type { DatabaseSync } from 'node:sqlite'

import type { JobRuntime } from '@platform/jobs'

import { runWebMetadataTick } from './marketCalendarWebMetadataTick'
import { runWebBackfillTick } from './marketCalendarWebBackfillDispatch'

/**
 * **丑牛的网上取证两拍**（Chief 2026-12-11 从 `macroCalendarScheduleJobRuntime` 抽出来）。
 *
 * 为什么单独成模块：这两拍原先挂在 6 小时那轮采集作业里、一拍只派一条，于是「重试时长表」
 * （共识前 12h 每 2h、之后每 1h；时刻每小时）根本走不到——6 小时才推进一条。抽出来之后由
 * `webEvidenceIntervalDefinition` 按 10 分钟节拍调用，采集那一轮只管采集与值回补。
 *
 * 两条口径没变：采集成败与它无关（只有值回补看采集那道门）；一拍仍只派一条。
 */
export type WebEvidenceTickDeps = Readonly<{
  webBackfill?: Readonly<{
    database: DatabaseSync
    askAnalyst: Parameters<typeof runWebBackfillTick>[1]['askAnalyst']
    timeoutMs?: number
  }> & import('./marketCalendarWebBackfillDispatch').WebBackfillPushDeps
  webMetadata?: Readonly<{
    database: DatabaseSync
    store: Parameters<typeof runWebMetadataTick>[1]['store']
    askAnalyst: Parameters<typeof runWebMetadataTick>[1]['askAnalyst']
    timeoutMs?: number
  }>
  hall?: Parameters<typeof runWebMetadataTick>[1]['hall']
  workLog?: Parameters<typeof runWebMetadataTick>[1]['workLog']
  /** 小弟实体（派单前 ensure/claim、跑完 settle）：两拍共用同一份。 */
  members?: NonNullable<Parameters<typeof runWebBackfillTick>[1]['members']>
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>

/** 一拍的实际产出：手动测试按钮与日志都读它（`0` 是「没有可派」，不是失败）。 */
export type WebEvidenceRunOutcome = Readonly<{ enqueued: number; expired: number; dispatched: number }>

export function createWebEvidenceTicks(deps: WebEvidenceTickDeps): {
  run: (signal: AbortSignal) => Promise<WebEvidenceRunOutcome>
} {
  /** 两条取证 tick 的空转心跳（每小时一行）：证明「它在跑、只是没活可干」，与「没跑」分开。 */
  let lastIdleLoggedMs = 0

  async function run(signal: AbortSignal): Promise<WebEvidenceRunOutcome> {
    // 两条 tick 各派一条；「派了几条」要能被手动按钮回执读到，所以在这里累计（不改派单行为）。
    const tally = { enqueued: 0, expired: 0, dispatched: 0 }

    /**
     * **丑牛的两个网上取证 tick 不看采集是否成功**（Chief 2026-12-10 改口径）：它们是派小弟上网取证，
     * 既不读采集结果、也不写「值」的终态，采集失败与它们无关。以前跟着值回补一起被
     * `failures.length === 0` 挡着，真机后果是：采集连续失败 → tick 全跳过 → 读者点了「补今天缺的」，
     * 队列到点一条都不动（`last_attempt_at` 不更新），看起来像「派了等于没派」。
     * 采集失败那道门只留给**值回补（FRED）**——那条会把读失败写成「来源没给」的终态。
     * 一次 tick 仍只派一条（`maximumPerTick`），失败不拖累采集作业本身。
     */
    let tickWorked = false
    if (deps.webBackfill && !signal.aborted) {
      try {
        const outcome = await runWebBackfillTick(deps.webBackfill.database, {
          now: () => new Date(),
          askAnalyst: deps.webBackfill.askAnalyst,
          ...(deps.members === undefined ? {} : { members: deps.members }),
          ...(deps.webBackfill.timeoutMs === undefined ? {} : { timeoutMs: deps.webBackfill.timeoutMs }),
          /**
           * **殿行（W7）必须真的传下去**（2026-12-12 真机抓到的缺口）：这一拍此前只把 `workLog`
           * 传给「时间补齐」那一支，值回补这一支一次都没写殿——殿里永远只有那 2 行老行，
           * 而日志里每 10 分钟都在派单（18:09 `actual` not-found、18:19 `previous` not-found）。
           * 一次尝试一行是已定口径，缺的就是这一行转发。
           */
          ...(deps.workLog === undefined ? {} : { workLog: deps.workLog }),
          // 「该不该推」三件套原样转给派单那一层：这一拍只管节拍，不在这里判断。
          ...(deps.webBackfill.judgeValueFilled === undefined ? {} : { judgeValueFilled: deps.webBackfill.judgeValueFilled }),
          ...(deps.webBackfill.submitNotification === undefined ? {} : { submitNotification: deps.webBackfill.submitNotification }),
          ...(deps.webBackfill.pushGate === undefined ? {} : { pushGate: deps.webBackfill.pushGate }),
          ...(deps.log === undefined ? {} : { log: deps.log })
        })
        tally.enqueued += outcome.enqueued
        tally.expired += outcome.expired
        if (outcome.dispatched !== undefined) tally.dispatched += 1
        if (outcome.enqueued > 0 || outcome.dispatched !== undefined || outcome.expired > 0) {
          tickWorked = true
          deps.log?.('info', 'macro-calendar.web-backfill.tick', {
            enqueued: outcome.enqueued, expired: outcome.expired,
            ...(outcome.dispatched === undefined ? {} : { measure: outcome.dispatched.measure,
              result: outcome.dispatched.result })
          })
        }
      } catch (error) {
        // 回补失败不是采集失败：采集已经成功，这一条下一轮还会再来。
        deps.log?.('warn', 'macro-calendar.web-backfill.tick-failed', {
          failureCode: error instanceof Error ? error.message : 'threw'
        })
      }
    }
    if (deps.webMetadata && !signal.aborted) {
      try {
        const outcome = await runWebMetadataTick(deps.webMetadata.database, {
          now: () => new Date(), store: deps.webMetadata.store, askAnalyst: deps.webMetadata.askAnalyst,
          ...(deps.hall === undefined ? {} : { hall: deps.hall }),
          ...(deps.workLog === undefined ? {} : { workLog: deps.workLog }),
          ...(deps.members === undefined ? {} : { members: deps.members }),
          ...(deps.webMetadata.timeoutMs === undefined ? {} : { timeoutMs: deps.webMetadata.timeoutMs }),
          ...(deps.log === undefined ? {} : { log: deps.log })
        })
        tally.enqueued += outcome.enqueued
        tally.expired += outcome.expired
        if (outcome.dispatched !== undefined) tally.dispatched += 1
        if (outcome.enqueued > 0 || outcome.dispatched !== undefined || outcome.expired > 0) {
          tickWorked = true
          deps.log?.('info', 'macro-calendar.web-metadata.tick', {
            enqueued: outcome.enqueued, expired: outcome.expired,
            ...(outcome.dispatched === undefined ? {} : { result: outcome.dispatched.result })
          })
        }
      } catch (error) {
        // 补时刻失败不是采集失败：采集已经成功，这一条下一轮还会再来。
        deps.log?.('warn', 'macro-calendar.web-metadata.tick-failed', {
          failureCode: error instanceof Error ? error.message : 'threw'
        })
      }
    }
    if (!tickWorked && (deps.webBackfill !== undefined || deps.webMetadata !== undefined)
      && Date.now() - lastIdleLoggedMs > 60 * 60 * 1_000) {
      lastIdleLoggedMs = Date.now()
      deps.log?.('info', 'macro-calendar.ticks.idle', { webBackfill: deps.webBackfill !== undefined,
        webMetadata: deps.webMetadata !== undefined })
    }
    return Object.freeze({ ...tally })
  }

  return { run }
}
