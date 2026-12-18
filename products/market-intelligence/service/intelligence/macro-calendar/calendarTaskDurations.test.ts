import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  calendarTaskDurations, consensusBackfillDurations, nextConsensusAttemptAt, officialSourceBackfillDurations,
  releaseTimeBackfillDurations, remainingAttempts, valueBackfillDurations
} from '@capabilities/event-watch'
import { webBackfillScope } from '@capabilities/event-watch'
import { webMetadataPolicy } from './marketCalendarWebMetadata'
import { webMetadataTickPolicy } from './marketCalendarWebMetadataTick'

/**
 * **时长表只在一处定义**（用户 2026-12-10 批准，Chief 定稿）：六条任务各自的「开始 / 间隔 / 上限 / 结束」
 * 都写在 `calendarTaskDurations`，作业与判据引用同一份。
 *
 * 每条上限/间隔各一条用例；红证是「把那一处常量改回无上限/别的小时数」——不是改测试。
 */
const { minute, hour, day } = calendarTaskDurations

describe('时长表：每条的间隔与上限', () => {
  it('值回补：发布后 10 分钟（事件型 5 分钟）起、每小时、6 次、发布后 24 小时止', () => {
    expect(valueBackfillDurations).toMatchObject({ indicatorStartAfterMs: 10 * minute, eventStartAfterMs: 5 * minute,
      intervalMs: hour, maximumAttempts: 6, deadlineAfterMs: day })
    // 作业读的是同一份（不是自己再写一个 6）。
    expect(webBackfillScope.maximumAttempts).toBe(valueBackfillDurations.maximumAttempts)
    expect(webBackfillScope.retryIntervalMs).toBe(valueBackfillDurations.intervalMs)
    expect(webBackfillScope.cutoffMs).toBe(valueBackfillDurations.deadlineAfterMs)
  })

  it('共识回补：前 12 小时每 2 小时、之后每小时、发布后 10 分钟收尾', () => {
    expect(consensusBackfillDurations.leadMs).toBe(day)
    expect(consensusBackfillDurations.phases.map((phase) => [phase.untilBeforeReleaseMs, phase.intervalMs, phase.maximumAttempts]))
      .toEqual([[12 * hour, 2 * hour, 6], [0, hour, 12]])
    expect(consensusBackfillDurations.tailAfterReleaseMs).toBe(10 * minute)
    expect(webBackfillScope.consensusLeadMs).toBe(consensusBackfillDurations.leadMs)
  })

  it('共识分段：离发布 20 小时时下一次在 +2 小时；离发布 3 小时时 +1 小时；过了收尾不再排', () => {
    const releaseAtMs = Date.parse('2026-12-10T13:30:00.000Z')
    expect(nextConsensusAttemptAt({ releaseAtMs, attemptedAtMs: releaseAtMs - 20 * hour, attempts: 1 }))
      .toBe(new Date(releaseAtMs - 18 * hour).toISOString())
    expect(nextConsensusAttemptAt({ releaseAtMs, attemptedAtMs: releaseAtMs - 3 * hour, attempts: 7 }))
      .toBe(new Date(releaseAtMs - 2 * hour).toISOString())
    // 发布后 5 分钟那一拍：下一次会越过「发布后 10 分钟」→ 不再排。
    expect(nextConsensusAttemptAt({ releaseAtMs, attemptedAtMs: releaseAtMs + 5 * minute, attempts: 17 })).toBeUndefined()
  })

  it('时间补齐：事件前 7 天起、每小时、6 次、入队+24h 与事件次日 00:00 取先到', () => {
    expect(releaseTimeBackfillDurations).toMatchObject({ leadMs: 7 * day, intervalMs: hour, maximumAttempts: 6,
      giveUpAfterEnqueueMs: day })
    expect(webMetadataPolicy.leadMs).toBe(releaseTimeBackfillDurations.leadMs)
    expect(webMetadataPolicy.maximumAttempts).toBe(releaseTimeBackfillDurations.maximumAttempts)
    expect(webMetadataTickPolicy.maximumPerTick).toBe(1)
  })

  it('官网补齐：每 6 小时、最多 4 次、事件后 24 小时停', () => {
    expect(officialSourceBackfillDurations).toMatchObject({ intervalMs: 6 * hour, maximumAttempts: 4,
      deadlineAfterEventMs: day })
  })

  it('次数判据只有一处：用完就是 0，不会出现负数', () => {
    expect(remainingAttempts(0, 6)).toBe(6)
    expect(remainingAttempts(5, 6)).toBe(1)
    expect(remainingAttempts(6, 6)).toBe(0)
    expect(remainingAttempts(9, 6)).toBe(0)
  })
})

/**
 * **上限与间隔只许在一处写死**（Chief 2026-12-10 判据②）：日历服务目录里，除
 * `calendarTaskDurations.ts` 与用例之外，不许再出现这些字面量。
 *
 * 红证：在任意一个作业文件里把 `maximumAttempts: 6` 抄一份 → 本用例红（列出文件名与行号）。
 * 说明：允许 `* 1_000` 这类**算式本身**出现在别处（那是分钟/小时换算），这里只钉
 * 「次数上限」与「小时数写死」这两类会漂的口径。
 */
describe('时长表：只在一处定义', () => {
  const productRoot = join(process.cwd(), 'products/market-intelligence/service/intelligence/macro-calendar')
  const capabilityRoot = join(process.cwd(), 'capabilities/event-watch/macro-calendar')
  const read = (file: string): string => readFileSync(existsSync(join(capabilityRoot, file)) ? join(capabilityRoot, file) : join(productRoot, file), 'utf8')
  const sources = () => [...new Set([...readdirSync(productRoot), ...readdirSync(capabilityRoot)])].filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))

  it('除时长表外，没有第二处写死「6 次上限」', () => {
    const offenders: string[] = []
    for (const file of sources()) {
      if (file === 'calendarTaskDurations.ts') continue
      const text = read(file)
      for (const [index, line] of text.split('\n').entries()) {
        // 只认「上限」这个词所在的行，且写法是数字 6：`maximumAttempts: 6` / `attempts >= 6`。
        if (/(maximumAttempts\s*[:=]\s*6\b|attempts\s*>=\s*6\b)/.test(line)) {
          offenders.push(`${file}:${index + 1} ${line.trim()}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('用这几档时长的模块必须从时长表取，不许自己写数', () => {
    // 只钉「谁该引用」：值回补、共识分段、时间补齐三处必须 import 时长表里的那一段。
    const wired: ReadonlyArray<readonly [string, readonly string[]]> = [
      ['marketCalendarWebBackfill.ts', ['valueBackfillDurations', 'consensusBackfillDurations']],
      ['marketCalendarWebBackfillDispatch.ts', ['nextConsensusAttemptAt']],
      ['marketCalendarWebMetadata.ts', ['releaseTimeBackfillDurations']],
      ['macroCalendarOfficialSourceOverrides.ts', ['officialSourceBackfillDurations']]
    ]
    for (const [file, expected] of wired) {
      const text = read(file)
      for (const name of expected) {
        expect({ file, name, imported: text.includes(name) }).toEqual({ file, name, imported: true })
      }
    }
  })
})
