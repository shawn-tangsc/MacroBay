import { describe, expect, it } from 'vitest'

import { projectJobRegistration, sourceJobIds } from '@capabilities/data-sources'

const source = (sourceId: string, kind = 'official-calendar', collection = 'provider') => ({ sourceId, kind, collection })

/**
 * 本文件只钉**产品装配层注入的归属表**：机制本身（默认采集 id、投影、按需作业判据）在
 * `capabilities/data-sources/application/sourceJobRegistration.test.ts`。
 *
 * 「这个源有没有自动任务」只认 `listSchedules()`。
 */
describe('product source job ownership', () => {
  it('knows the [secret] sync job is the definition that owns that source', () => {
    expect(sourceJobIds(source('macro-calendar-bls'))).toContain('market-intelligence.syncBlsScheduleAndValues.automatic')
  })

  it('maps a calendar feed source to its own feed definition id', () => {
    expect(sourceJobIds(source('macro-calendar-0xrouter-economic-data')))
      .toContain('market-intelligence.refreshMarketCalendar.automatic.economic-data')
  })

  it('reports not-scheduled for a source whose definition is absent', () => {
    const result = projectJobRegistration([source('macro-calendar-bls')], new Set(['some-other-job']))
    expect(result).toEqual({ 'macro-calendar-bls': false })
  })

  it('reports scheduled only when the runtime really holds its definition', () => {
    expect(projectJobRegistration([source('macro-calendar-bls')], new Set(['market-intelligence.syncBlsScheduleAndValues.automatic'])))
      .toEqual({ 'macro-calendar-bls': true })
  })
})
