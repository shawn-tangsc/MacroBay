import { describe, expect, it } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import type { MarketAnalysisBriefingEntry, MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineViews'
import { analysisPosterBadgeForRun, analysisPosterBadgeNameOf } from './analysisPosterBadges'
import { activateOf, backgroundNewsOf, briefingExcerptOf, briefingOpenLabelOf, failureSentenceOf, runBadgeOf } from './hallBriefingRow'
import { briefingEntryOf, mergeHallEntries } from './useMarketAnalysisTimeline'

/**
 * 时间轴上的日报行（2026-12-04）。用户要看到的是「🐰 卯兔 · 日报」，点开进那一期。
 *
 * 三条反向都在这里：徽记被删即红、失败行不带具名原因即红、`briefings` 缺席被当成「没有」即红。
 */
const briefing = (overrides: Partial<MarketAnalysisBriefingEntry> = {}): MarketAnalysisBriefingEntry => ({
  id: 'briefing:2026-12-04:default', kind: 'briefing', status: 'published',
  occurredAt: '2026-12-04T00:30:00.000Z', eventGroupId: null, analysisRunId: null, summaryRef: null,
  safeTitle: 'default', safeExcerpt: null, version: 1, runKey: 'briefing:2026-12-04:default',
  category: 'dailyBriefing', briefingRef: { editionDate: '2026-12-04', periodId: 'default' },
  failureCode: null, ...overrides
})

const resolveText = (key: string): string => {
  const parts = key.split('.')
  let node: unknown = productText['zh-CN'].pages.intelligence.portal
  for (const part of parts.slice(3)) node = (node as Record<string, unknown> | undefined)?.[part]
  return typeof node === 'string' ? node : ''
}

describe('失败句子先说「谁写的」', () => {
  const resolve = (key: string): string => (key.endsWith('failureAuthor') ? '{who} 这一版：' : '这次没记录是谁写的：')
  const failed = (authorRoleKey?: string | null, moduleId?: string | null) => ({
    id: 'run:x', eventGroupId: 'g', analysisRunId: 'r', kind: 'analysis' as const, status: 'failed' as const,
    occurredAt: '2026-12-06T05:41:36.000Z', summaryRef: null, safeTitle: '', safeExcerpt: null, direction: null, version: 1,
    failureCode: 'analysis-missing-evidence',
    ...(authorRoleKey === undefined ? {} : { authorRoleKey }),
    ...(moduleId === undefined ? {} : { moduleId })
  }) as never
  const text = { failureReasons: { 'analysis-missing-evidence': '对不上' } }

  it('names the zodiac bot that wrote the version, taken from the role table', () => {
    expect(failureSentenceOf(failed('zodiac-rooster'), text, resolve)).toBe('🐔 酉鸡 · 开盘钟楼 这一版：对不上')
  })

  it('says it was not recorded when the run carries no author, instead of inventing one', () => {
    expect(failureSentenceOf(failed(null), text, resolve)).toBe('这次没记录是谁写的：对不上')
    expect(failureSentenceOf(failed(undefined), text, resolve)).toBe('这次没记录是谁写的：对不上')
  })

  /**
   * 用户 2026-12-07 09:5x：「立即分析」可以选链路，某档跑挂时失败文案要写清**是哪一档**。
   *
   * 作者那一列缺席（选了寅虎、却在作者解析之前就失败）时，按运行自己的模块归属署那一枚生肖——
   * 不写就成了「这次没记录是谁写的」，读者看不出自己点的是哪一档。
   */
  it('names the chain the reader picked even when the author column is empty', () => {
    expect(failureSentenceOf(failed(null, 'fear-greed'), text, resolve)).toBe('🐯 寅虎 · 情绪交易所 这一版：对不上')
    expect(failureSentenceOf(failed(null, 'market-state'), text, resolve)).toBe('🐭 子鼠 · 行情观察台 这一版：对不上')
    // 美债那一档的落款仍是辰龙（宏观发布含美债，2026-12-03 定的对应关系）。
    expect(failureSentenceOf(failed(undefined, 'ust-rates'), text, resolve)).toBe('🐉 辰龙 · 宏观研究所 这一版：对不上')
    // 认不出的模块 id 不猜：仍说「没记录」。
    expect(failureSentenceOf(failed(null, 'no-such-module'), text, resolve)).toBe('这次没记录是谁写的：对不上')
  })
})

/**
 * 背景新闻只属于**新闻驱动**的运行（用户 2026-12-07 16:1x：酉鸡 · 开盘钟楼那行下面挂着
 * 「背景新闻：Qantas…」）。盘口运行被挂进消息面组时，那条标题属于组、不属于这次运行。
 */
describe('背景新闻只属于新闻触发的运行', () => {
  const row = (triggerKey?: string, groupSubject: string | null = 'Qantas Wins Court Approval') => ({
    id: 'run:x', eventGroupId: 'g', analysisRunId: 'r', kind: 'analysis' as const, status: 'published' as const,
    occurredAt: '2026-12-07T08:03:31.000Z', summaryRef: 's', safeTitle: '', safeExcerpt: null, version: 1,
    groupType: 'sentiment', groupSubject,
    ...(triggerKey === undefined ? {} : { triggerKey })
  }) as never

  it('does not put the group headline under a session-open run', () => {
    expect(backgroundNewsOf(row('schedule.europe.open'))).toBeNull()
  })

  it('does not put it under a module signal or a manual chain pick either', () => {
    expect(backgroundNewsOf(row('signal.capital.stablecoin-shrink'))).toBeNull()
    expect(backgroundNewsOf(row('manual.refresh'))).toBeNull()
  })

  it('keeps it for the runs that really are about that news', () => {
    expect(backgroundNewsOf(row('news.manual'))).toBe('Qantas Wins Court Approval')
    expect(backgroundNewsOf(row('signal.news-sentiment.strong-story'))).toBe('Qantas Wins Court Approval')
  })

  it('leaves rows from the older main process alone, and needs a subject to show', () => {
    // 没有触发键的旧行照旧显示（不改写历史观感）；没有标题就没有可显示的东西。
    expect(backgroundNewsOf(row(undefined))).toBe('Qantas Wins Court Approval')
    expect(backgroundNewsOf(row('news.manual', null))).toBeNull()
    expect(backgroundNewsOf(row('news.manual', '   '))).toBeNull()
  })
})

describe('日报行', () => {
  it('takes its badge from the one table, so the row reads 🐰 卯兔 · 日报', () => {
    const row = briefingEntryOf(briefing())
    const badge = analysisPosterBadgeForRun({ moduleId: null, triggerKey: row.triggerKey })
    expect(badge?.badge.emoji).toBe('🐰')
    expect(badge?.key).toBe('dailyBriefing')
    // 名字由同一枚键拼出来：干支名 + 来源名。
    expect(analysisPosterBadgeNameOf(badge, resolveText)).toContain('卯兔')
    expect(analysisPosterBadgeNameOf(badge, resolveText)).toContain('日报')
  })

  it('carries the edition reference so the click opens that edition, not today', () => {
    const row = briefingEntryOf(briefing({ briefingRef: { editionDate: '2026-12-01', periodId: 'period_x' } }))
    expect(row.briefingRef).toEqual({ editionDate: '2026-12-01', periodId: 'period_x' })
    // 日报行**没有**组、没有运行：点它绝不能落到分析详情。
    expect(row.analysisRunId).toBeNull()
  })

  it('keeps the failure code on the row, so the sentence comes from the briefing copy and never the raw code', () => {
    const row = briefingEntryOf(briefing({ status: 'failed', failureCode: 'model-not-ready' }))
    expect(row.status).toBe('failed')
    expect(row.failureCode).toBe('model-not-ready')
    // 句子真的解析出来了：一个**非空**的原因句（空串会让「不带原因」这条判据悄悄绿掉）。
    const reason = resolveText('pages.intelligence.portal.dashboard.dailyBriefing.aiSettings.failure.model-not-ready')
    expect(reason).not.toBe('')
    const sentence = failureSentenceOf(row, { failureReasons: {} }, resolveText)
    expect(sentence).toContain(reason)
    // 裸码不上屏。
    expect(sentence).not.toContain('model-not-ready')
    // 码表里没有的码：照实说「原因没有记录」，也不印码。
    const unknown = failureSentenceOf(briefingEntryOf(briefing({ status: 'failed', failureCode: 'no-such-code' })), { failureReasons: {} }, resolveText)
    expect(unknown).toContain(resolveText('pages.intelligence.portal.analysisTimeline.briefingFailedUnknownReason'))
    expect(unknown).not.toContain('no-such-code')
  })

  it('shows the edition’s lede under the identity line, and an empty lede draws no line', () => {
    // 导读来自那一版（`document.lede.text`），由服务端投影带进这一行；渲染层只搬不算。
    const row = briefingEntryOf(briefing({ safeExcerpt: 'OpenAI 营收未达预期，全球科技股抛售。' }))
    expect(briefingExcerptOf(row)).toBe('OpenAI 营收未达预期，全球科技股抛售。')
    // 空导读：那一行干脆不画，不写「暂无导读」。
    expect(briefingExcerptOf(briefingEntryOf(briefing({ safeExcerpt: '   ' })))).toBeUndefined()
    // 失败行只放具名原因，导读不上屏。
    expect(briefingExcerptOf(briefingEntryOf(briefing({ status: 'failed', failureCode: 'model-not-ready', safeExcerpt: '这一句不该出现' })))).toBeUndefined()
    // 分析行不是日报行：这条判据不碰它。
    const entry = { id: 'run:1', occurredAt: '2026-12-04T02:00:00.000Z', status: 'published', safeExcerpt: '偏空。' } as unknown as MarketAnalysisTimelineEntry
    expect(briefingExcerptOf(entry)).toBeUndefined()
  })

  it('opens that very edition and never the analysis detail, and names the row for a screen reader', () => {
    const row = briefingEntryOf(briefing({ briefingRef: { editionDate: '2026-12-01', periodId: 'period_x' }, occurredAt: '2026-11-30T16:05:00.000Z' }))
    const opened: unknown[] = []
    const selected: unknown[] = []
    const activate = activateOf(row, {
      onOpenDailyBriefing: (edition) => opened.push(edition),
      onSelect: (entry) => selected.push(entry),
      select: () => selected.push('select')
    })
    activate?.()
    // 点开的是**那一期**，不是今天那一期；也不会落到分析详情。
    expect(opened).toEqual([{ editionDate: '2026-12-01', periodId: 'period_x' }])
    expect(selected).toEqual([])
    // 整行一个动作、没有可见按钮：可访问名要说清打开的是哪一期。
    const label = briefingOpenLabelOf(row, resolveText, '2026-12-01 00:05 GMT+8')
    expect(label).toContain('2026-12-01 00:05 GMT+8')
    expect(label).toContain('日报')
    // 分析行没有这一句（不能把可访问名贴到别人的行上）。
    expect(briefingOpenLabelOf({ ...row, briefingRef: undefined }, resolveText, 'x')).toBeUndefined()
    expect(runBadgeOf(row)?.key).toBe('dailyBriefing')
  })

  it('merges by time, and an absent briefings column means "unreadable", not "no briefing"', () => {
    const entry = { id: 'run:1', occurredAt: '2026-12-04T02:00:00.000Z', status: 'published' } as unknown as MarketAnalysisTimelineEntry
    const merged = mergeHallEntries([entry], [briefing()])
    expect(merged.map(row => row.id)).toEqual(['run:1', 'briefing:2026-12-04:default'])
    // 缺席（读不到）时**不造行**、也不假装「今天没有」——原样返回分析行，界面按错误态处理那一栏。
    expect(mergeHallEntries([entry], undefined)).toHaveLength(1)
  })
})


/**
 * 殿里能不能看见「新闻线」那一行（用户 2026-12-07 真机：手机上收到了，殿里没有）。
 *
 * 这一条钉的是**行到渲染层之后的事**：徽记要认出 `news-sentiment` → 申猴，整行要可点（点开进解读详情）。
 * 数据面（时间轴行有没有写、`listTimeline` 有没有过滤）在服务侧用例里，两边不许互相顶替。
 */
describe('殿里的新闻线那一行', () => {
  const newsRow = {
    id: 'mi-tl-news', eventGroupId: 'mi-eg-news', analysisRunId: 'mi-ar-d56bfe39-3c51-4956-b4af-06c24489722f',
    kind: 'analysis' as const, status: 'published' as const, occurredAt: '2026-12-07T15:24:00.988Z',
    summaryRef: 'mi-as-news', safeTitle: 'Qantas Wins Court Approval', safeExcerpt: '偏空。', version: 1,
    triggerStatus: null, moduleId: 'news-sentiment' as const, triggerKey: 'news.manual',
    groupType: 'sentiment', groupSubject: 'Qantas Wins Court Approval'
  }

  it('读到模块就贴申猴：`news-sentiment` 在模块→生肖那张表里，缺了它这一行就没徽记', () => {
    const badge = runBadgeOf(newsRow)
    expect(badge).toMatchObject({ key: 'news-sentiment' })
    expect(badge?.badge.emoji).toBe('🐵')
  })

  it('整行可点：点开进这条解读的详情，不是一个点不动的行', () => {
    const open = activateOf(newsRow, { select: () => undefined })
    expect(typeof open).toBe('function')
  })
})

describe('失败行要说清「哪一问、哪个数」', () => {
  /**
   * 用户 2026-12-08 07:3x：失败行只印「这一版的输出和本次冻结的证据对不上」，看不出谁失败、
   * 也看不出是哪个数编的。明细码里带着「哪一问 + 原因 + 命中的值」时，句子必须用它。
   */
  const resolve = (key: string): string => {
    if (key.endsWith('failureAuthor')) return '{who} 这一版：'
    if (key.endsWith('failureAuthorUnknown')) return '这次没记录是谁写的：'
    return resolveText(`pages.${key.startsWith('pages.') ? key.slice('pages.'.length) : key}`)
  }
  const entry = (failureDetailCode?: string) => ({
    id: 'run:y', eventGroupId: 'g', analysisRunId: 'r', kind: 'analysis' as const, status: 'failed' as const,
    occurredAt: '2026-12-08T07:02:57.000Z', summaryRef: null, safeTitle: '', safeExcerpt: null, direction: null, version: 1,
    failureCode: 'analysis-missing-evidence', authorRoleKey: 'zodiac-dog',
    ...(failureDetailCode === undefined ? {} : { failureDetailCode })
  }) as never
  const text = { failureReasons: { 'analysis-missing-evidence': '对不上' } }

  it('names the question and the number that could not be traced', () => {
    const sentence = failureSentenceOf(entry('dialogue-judgement:number-not-traced:3.7%'), text, resolve) ?? ''
    // 谁写的 + 哪一问 + 哪个数：三样都在，读者才知道要不要重跑。
    expect(sentence).toContain('戌狗')
    expect(sentence).toContain('第二问')
    expect(sentence).toContain('3.7%')
    // 不再退成那句通用话。
    expect(sentence).not.toContain('对不上')
  })

  it('falls back to the coarse sentence when the detail is not a dialogue one', () => {
    expect(failureSentenceOf(entry('shape:conclusion'), text, resolve)).toContain('对不上')
  })
})
