import { describe, expect, it, vi } from 'vitest'

import {
  createWebMetadataAnalystFromSearch, dateStatedIn, releaseTimeSearchKeyword, statedReleaseInstant
} from './marketCalendarWebMetadataAnalyst'
import { validateTimeEvidence } from './marketCalendarWebMetadataTick'

/**
 * 取证口（Chief 2026-12-10 判据②③）：入参只有三个字段、只回结构化四态、**不写库**。
 * 这里的用例只考「从原文读时刻」这一半——写入与校验在作业那一侧（`marketCalendarWebMetadataTick`）。
 */
const request = Object.freeze({ eventKey: 'US|US.EMPLOYMENT.SA|2026-11|2026-12-04',
  metricKey: 'US.EMPLOYMENT.SA', eventDate: '2026-12-04' })

const page = (content: string, url = 'https://www.bls.gov/news.release/empsit.nr0.htm') =>
  Object.freeze({ results: [Object.freeze({ title: 'release schedule', url, content })] })

describe('时间补齐的取证口', () => {
  it('官方页写了「12 月 4 日 8:30 a.m. (ET)」→ 交出 13:30Z 与逐字片段', async () => {
    const analyst = createWebMetadataAnalystFromSearch({
      searchWeb: vi.fn(async () => page('The Employment Situation for November 2026 is scheduled to be '
        + 'released on Friday, December 4, 2026, at 8:30 a.m. (ET).')),
      now: () => '2026-12-10T08:00:00.000Z'
    })
    const reply = await analyst(request, new AbortController().signal)
    expect(reply).toMatchObject({
      kind: 'found', scheduledAt: '2026-12-04T13:30:00.000Z', scheduledDate: '2026-12-04',
      sourceUrl: 'https://www.bls.gov/news.release/empsit.nr0.htm', fetchedAt: '2026-12-10T08:00:00.000Z'
    })
    if (reply.kind !== 'found') throw new Error('expected found')
    expect(reply.snippet).toContain('8:30 a.m. (ET)')
    // 作业侧那四项校验必须一次过：过不了就是「交了也白交」。
    expect(validateTimeEvidence(reply)).toBeUndefined()
  })

  it('夏令时由现成那一处换算：7 月 2 日 8:30 ET → 12:30Z（不是冬天的 13:30Z）', async () => {
    const analyst = createWebMetadataAnalystFromSearch({
      searchWeb: vi.fn(async () => page('The CPI for June 2026 will be released on Thursday, '
        + 'July 2, 2026 at 8:30 a.m. Eastern Time.'))
    })
    await expect(analyst({ ...request, eventDate: '2026-07-02' }, new AbortController().signal))
      .resolves.toMatchObject({ kind: 'found', scheduledAt: '2026-07-02T12:30:00.000Z' })
  })

  it('钟点没写时区 → 不猜，报 not-found', async () => {
    const analyst = createWebMetadataAnalystFromSearch({
      searchWeb: vi.fn(async () => page('Release on December 4, 2026 at 8:30.'))
    })
    await expect(analyst(request, new AbortController().signal)).resolves.toEqual({ kind: 'not-found' })
  })

  it('钟点旁边写的日期不是这一条事件 → 不收（官方页常并列好几期）', async () => {
    const analyst = createWebMetadataAnalystFromSearch({
      searchWeb: vi.fn(async () => page('December 11, 2026 at 8:30 a.m. (ET): next release.'))
    })
    await expect(analyst(request, new AbortController().signal)).resolves.toEqual({ kind: 'not-found' })
  })

  it('换算出来的瞬时跨到次日 → 不收（写回契约要求日期与瞬时同一天）', async () => {
    expect(statedReleaseInstant('December 4, 2026 at 8:00 p.m. (ET)', '2026-12-04')).toBeUndefined()
  })

  it('两个来源两个时刻 → 不替读者选，报 not-found', async () => {
    const analyst = createWebMetadataAnalystFromSearch({
      searchWeb: vi.fn(async () => Object.freeze({ results: [
        Object.freeze({ url: 'https://www.bls.gov/a', content: 'December 4, 2026 at 8:30 a.m. (ET)' }),
        Object.freeze({ url: 'https://www.bls.gov/b', content: 'December 4, 2026 at 10:00 a.m. (ET)' })
      ] }))
    })
    await expect(analyst(request, new AbortController().signal)).resolves.toEqual({ kind: 'not-found' })
  })

  it('没有检索口 / 开关没开 → no-means（不是「网上没有」）', async () => {
    await expect(createWebMetadataAnalystFromSearch({})(request, new AbortController().signal))
      .resolves.toMatchObject({ kind: 'no-means', reason: 'no-means' })
    await expect(createWebMetadataAnalystFromSearch({ searchWeb: vi.fn(), enabled: async () => false })(
      request, new AbortController().signal)).resolves.toMatchObject({ kind: 'no-means', reason: 'not-enabled' })
  })

  it('检索自己出错 → failed（该重试），与「网上没有」分开', async () => {
    const analyst = createWebMetadataAnalystFromSearch({
      searchWeb: vi.fn(async () => { throw new Error('network') })
    })
    await expect(analyst(request, new AbortController().signal))
      .resolves.toEqual({ kind: 'failed', failureCode: 'search-error' })
  })

  it('原文写的是 24 小时制 UTC → 直接就是瞬时', async () => {
    expect(statedReleaseInstant('Release on December 4, 2026 at 13:30 UTC', '2026-12-04'))
      .toMatchObject({ instant: '2026-12-04T13:30:00.000Z' })
  })

  it('http 来源不收：证据要求 https', async () => {
    const analyst = createWebMetadataAnalystFromSearch({
      searchWeb: vi.fn(async () => page('December 4, 2026 at 8:30 a.m. (ET)', 'http://www.bls.gov/x'))
    })
    await expect(analyst(request, new AbortController().signal)).resolves.toEqual({ kind: 'not-found' })
  })

  it('日期只认写明年的那种写法；检索词只有一处实现', () => {
    expect(dateStatedIn('released December 4, 2026')).toBe('2026-12-04')
    expect(dateStatedIn('released December 4th, 2026')).toBe('2026-12-04')
    expect(dateStatedIn('released 12/04/2026')).toBe('2026-12-04')
    expect(dateStatedIn('released December 4')).toBeUndefined()
    expect(releaseTimeSearchKeyword({ metricKey: 'US.EMPLOYMENT.SA', eventDate: '2026-12-04',
      nameOf: () => 'Employment Situation' })).toBe('Employment Situation release time 2026-12-04')
  })
})
