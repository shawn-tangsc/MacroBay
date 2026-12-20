import { expect, it } from 'vitest'

import { marketEventOf } from '@capabilities/event-watch/ui'

/**
 * 抽屉小月历的事件对象**不再自己推 coverage**：宿主（标准表那一路）读回来是什么，这里就是什么。
 * 以前这里写死 `observed-unverified`，官方行于是被标成「未核验」——同一份数据两套标签。
 */
const row = (coverage: unknown) => ({
  eventKey: 'US.CPI.RELEASE.2026-M10', title: 'CPI', scheduledAt: '2026-11-10T13:30:00.000Z',
  eventType: 'economic-indicator', importance: 'high', source: 'Narwhal',
  sourceObservedAt: '2026-11-10T13:20:00.000Z', consensus: null, providerPrevious: null, providerActual: null,
  ...(coverage === undefined ? {} : { coverage })
})

it('passes the coverage it was given straight through, both ways', () => {
  expect(marketEventOf(row('available'))[0]?.coverage).toBe('available')
  expect(marketEventOf(row('observed-unverified'))[0]?.coverage).toBe('observed-unverified')
})

/** 缺省不是「未核验」：没有这一档就整行不收，别把官方行标错。 */
it('drops a row whose coverage is missing or unknown instead of assuming 未核验', () => {
  expect(marketEventOf(row(undefined))).toEqual([])
  expect(marketEventOf(row('verified'))).toEqual([])
})

/**
 * 来源闭集**只许有一处**（契约 `sourceFeeds`）。这里曾经手写 `'Narwhal' | '0xRouter'` 两个值，
 * 结果组合层把到期那一族并进页之后，界面这一层又把它丢掉了——真机上 2026-11-27 一个字都没有，
 * 而 IPC 那头查出来是有的。手写名单与契约分叉，就是这个症状。
 */
/**
 * 读者自己填的数要在这一层**跟着事件走**：少了 `periodKey` 这一行就没有身份（「国家｜指标码｜期次」
 * 三段不全），连铅笔都不画；少了 `valueSources`，行尾那个「· 人工」永远不出现——读者存完值回来一看
 * 还是源里的数，像是没存上（2026-11-28 指标抽屉那一面）。
 */
it('carries the value identity and the manual-source marker through to the renderer', () => {
  const [event] = marketEventOf({ ...row('available'), periodKey: '2026-M10', valueSources: { actual: 'manual' as const } })
  expect(event?.periodKey).toBe('2026-M10')
  expect(event?.valueSources?.actual).toBe('manual')
  // 没有覆盖时整块不出现：缺省不是「源给的」，也不是「人工」。
  expect(marketEventOf(row('available'))[0]).not.toHaveProperty('valueSources')
})

it('keeps an event whose source is in the contract closed set, e.g. the options venue', () => {
  const expiry = { ...row('observed-unverified'), eventKey: '00000000-0000-4000-8000-0000000000e2',
    title: 'BTC/ETH 期权月度到期', eventType: 'financial-event' as const, source: 'deribit-options',
    sourceFeedId: 'deribit-options', eventNameKey: 'evt.options-expiry', scheduledAt: '2026-11-27T08:00:00.000Z' }
  const kept = marketEventOf(expiry)
  expect(kept).toHaveLength(1)
  expect(kept[0]?.source).toBe('deribit-options')
  // 闭集外照旧不收：来源认不出就不进这一层，不是「随便一个字符串都行」。
  expect(marketEventOf({ ...expiry, source: 'some-other-venue' })).toEqual([])
})

/**
 * **`importance` 是可选键，缺了不许把行丢掉**（Chief 2026-11-30 实证）：规则日程那批行写库时不带
 * 重要性，这条渲染层过滤比契约更严，把它们整行丢了，月格里四巫日那几天连数字都没有——
 * 「界面少一天」比「少一个标签」严重得多。
 */
it('keeps a row whose importance is missing instead of dropping the whole event', () => {
  const withoutImportance: Record<string, unknown> = { ...row('observed-unverified') }
  delete withoutImportance.importance
  const kept = marketEventOf(withoutImportance)
  expect(kept).toHaveLength(1)
  expect(kept[0]?.title).toBe('CPI')
  // 缺省不写这一位：界面按「未提供」显示，不许替它编一个档。
  expect(kept[0]).not.toHaveProperty('importance')

  // 认不出的**非空**值仍不收：那是数据坏了，不是「没给」。
  expect(marketEventOf({ ...row('observed-unverified'), importance: 'urgent' })).toEqual([])
})
