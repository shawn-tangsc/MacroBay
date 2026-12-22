import { describe, expect, it } from 'vitest'

import {
  EMPTY_SOURCE_JOB_OWNERSHIP,
  needsSourceJob,
  projectJobRegistration,
  sourceJobIds,
  type SourceJobOwnership
} from './sourceJobRegistration'

const source = (sourceId: string, kind = 'official-calendar', collection = 'provider') => ({ sourceId, kind, collection })

/** 注入的归属表：`owned` 的源没有默认采集 id；`additional` 在默认采集 id 之外追加。 */
const ownership: SourceJobOwnership = {
  owned: { 'deribit-options': ['market-intelligence.collect-option-skew'] },
  additional: {
    'macro-calendar-bls': ['market-intelligence.syncBlsScheduleAndValues.automatic']
  }
}

describe('sourceJobIds', () => {
  it('derives the default collect definition id from the source id', () => {
    expect(sourceJobIds(source('coindesk-rss'), EMPTY_SOURCE_JOB_OWNERSHIP))
      .toEqual(['market-intelligence.collect:coindesk-rss'])
  })

  it('uses the injected owned ids instead of the default collect id', () => {
    expect(sourceJobIds(source('deribit-options'), ownership))
      .toEqual(['market-intelligence.collect-option-skew'])
  })

  it('appends the injected additional definition ids to the default collect id', () => {
    expect(sourceJobIds(source('macro-calendar-bls'), ownership)).toEqual([
      'market-intelligence.collect:macro-calendar-bls',
      'market-intelligence.syncBlsScheduleAndValues.automatic'
    ])
  })
})

describe('needsSourceJob', () => {
  it('needs a job for adapter/job collection and calendar kinds, not for plain polling providers', () => {
    expect(needsSourceJob(source('a', 'news', 'adapter'))).toBe(true)
    expect(needsSourceJob(source('a', 'news', 'job'))).toBe(true)
    expect(needsSourceJob(source('a', 'official-calendar', 'provider'))).toBe(true)
    expect(needsSourceJob(source('a', 'market-calendar', 'provider'))).toBe(true)
    expect(needsSourceJob(source('a', 'news', 'provider'))).toBe(false)
  })
})

/**
 * 「这个源有没有自动任务」只认 `listSchedules()`。
 *
 * 旧的实现还有一条兜底：`已启用 && 需要作业` 就算「已注册」。于是 [secret] 按决定停掉自动同步之后，
 * 设置页依然显示「已注册自动任务」——正好是那条硬规矩禁掉的「从开关反推状态」。
 */
describe('projectJobRegistration', () => {
  it('reports not-scheduled for a source whose definition is absent', () => {
    const result = projectJobRegistration([source('macro-calendar-bls')], new Set(['some-other-job']), ownership)
    expect(result).toEqual({ 'macro-calendar-bls': false })
  })

  it('reports scheduled only when the runtime really holds its definition', () => {
    expect(projectJobRegistration(
      [source('macro-calendar-bls')],
      new Set(['market-intelligence.syncBlsScheduleAndValues.automatic']),
      ownership
    )).toEqual({ 'macro-calendar-bls': true })
  })
})
