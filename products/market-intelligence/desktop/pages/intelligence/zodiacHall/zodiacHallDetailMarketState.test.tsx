import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { WorkLogDetail } from '../../../../service/intelligence/store/workLogStore'
import { marketStateDetailContent } from './zodiacHallDetailMarketState'

/**
 * 殿详情「子鼠 · 市场状态」的内容（用户 2026-12-12 点头的原型）。
 *
 * 这一组钉四件：顺序（结论 → 正文 → 触发 → 对象 → 失效）、空的块不画、触发句按方向取端、
 * 正文百分数收到两位。夹具用真库那一次运行的形状（`mi-ar-ab37fec4`：close 45705、下沿 46182.9、
 * 越界 −1.0456%、门槛 0.8%）。
 */
const P = 'pages.intelligence.portal.dashboard.workLog.hall.'
const WORDS: Record<string, string> = {
  [P + 'direction.bearish']: '偏空',
  [P + 'strength.weak']: '证据弱',
  [P + 'strength.medium']: '证据中等',
  [P + 'strength.strong']: '证据强',
  [P + 'detailTrigger']: '触发',
  [P + 'detailSubject']: '对象',
  [P + 'detailInvalidation']: '失效条件',
  [P + 'triggerRangeBreakLow']: '{leg} {minutes} 分钟收盘 {close}，跌破最近三日下沿 {bound}（越界 {breached}，门槛 {threshold}）',
  [P + 'triggerRangeBreakHigh']: '{leg} {minutes} 分钟收盘 {close}，升破最近三日上沿 {bound}（越界 {breached}，门槛 {threshold}）'
}
const resolve = (key: string, params?: Record<string, string | number>): string => {
  const template = WORDS[key] ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (params[name] === undefined ? match : String(params[name])))
}

function detailOf(overrides: Partial<WorkLogDetail> = {}): WorkLogDetail {
  return {
    workKey: 'run:mi-ar-ab37fec4',
    bodyState: 'ok',
    items: [{
      seq: 1, workKey: 'run:mi-ar-ab37fec4', revision: 1, actorKey: 'zodiac-rat', moduleId: 'market-state',
      eventKind: 'ai-action', status: 'succeeded', titleKey: 'pages.intelligence.portal.dashboard.workLog.title.rat.aiAction',
      titleParams: { object: 'BTC · 近三日区间' }, occurredAt: '2026-12-11T15:13:21.636Z', recordedAt: '2026-12-11T15:13:21.636Z',
      bodyState: 'ok', detailRef: { runId: 'mi-ar-ab37fec4' }
    }],
    analysisBody: {
      paragraphs: [
        '刚过去的 15 分钟 BTC 反弹 0.24413494%、ETH 同步 0.06196995%，但 2 小时口径 BTC -1.52298971%。',
        'BTC 与 ETH 在 2 小时口径同向下行，这是币内共振；美元 1 小时 +0.12890394% 反向走强。',
        '从 3 天窗口看，这波共振的时间很短：3 天口径 BTC -1.8716682%。',
        '建议：等美元这条腿翻向、确认后再进。'
      ]
    },
    marketStateDetail: {
      direction: 'bearish',
      strength: 3,
      leg: 'BTC',
      conditions: ['美元 1 小时转强且 BTC 收回下沿'],
      trigger: { close: 45705, bound: 46182.9, side: 'low', breachedPercent: 1.0456, thresholdPercent: 0.8, bucketMs: 900_000 }
    },
    ...overrides
  }
}

const html = (detail: WorkLogDetail): string => renderToStaticMarkup(<>{marketStateDetailContent(detail, resolve)}</>)

describe('殿详情 · 子鼠那一单', () => {
  it('顺序：结论行 → 正文四段 → 触发 → 对象 → 失效条件', () => {
    const out = html(detailOf())
    const verdict = out.indexOf('偏空 · 证据中等')
    const firstParagraph = out.indexOf('刚过去的 15 分钟')
    const trigger = out.indexOf('跌破最近三日下沿')
    const subject = out.indexOf('BTC · 近三日区间')
    const invalidation = out.indexOf('失效条件')
    expect(verdict).toBeGreaterThanOrEqual(0)
    expect(verdict).toBeLessThan(firstParagraph)
    expect(firstParagraph).toBeLessThan(trigger)
    expect(trigger).toBeLessThan(subject)
    expect(subject).toBeLessThan(invalidation)
    // 正文四段都在，且不加小标题
    for (const piece of ['BTC 与 ETH 在 2 小时口径', '从 3 天窗口看', '建议：等美元这条腿']) expect(out).toContain(piece)
    expect(out).not.toContain('<h4')
  })

  it('空的块不画：没有方向/强度/触发/对象/失效时整块不出现，也不写占位字', () => {
    // 连对象都没有：整块 null（有对象那是另一块，不能拿它当「空」）。
    const bare = detailOf()
    const empty = {
      ...bare,
      items: bare.items.map(item => ({ ...item, titleParams: {} })),
      analysisBody: undefined,
      marketStateDetail: undefined
    }
    expect(marketStateDetailContent(empty, resolve)).toBeNull()
    // 只有方向：只有结论行，没有字段表、没有正文块
    const withDirection = detailOf()
    const onlyDirection = {
      ...withDirection,
      items: withDirection.items.map(item => ({ ...item, titleParams: {} })),
      analysisBody: undefined,
      marketStateDetail: { direction: 'bearish' }
    }
    const out = html(onlyDirection)
    expect(out).toContain('偏空')
    expect(out).not.toContain('zodiac-hall__fields')
    expect(out).not.toContain('zodiac-hall__analysis')
    for (const placeholder of ['暂无', '未抓到', '请更新']) expect(out).not.toContain(placeholder)
  })

  it('触发句按方向取端：下破写下沿、上破写上沿，两端不同时出现', () => {
    const low = html(detailOf())
    expect(low).toContain('跌破最近三日下沿 46,182.9')
    expect(low).toContain('越界 1.05%，门槛 0.80%')
    expect(low).toContain('45,705')
    const high = html(detailOf({
      marketStateDetail: {
        direction: 'bullish', leg: 'BTC',
        trigger: { close: 51104.4, bound: 51104.4, side: 'high', breachedPercent: 0.9, thresholdPercent: 0.8, bucketMs: 900_000 }
      }
    }))
    expect(high).toContain('升破最近三日上沿')
    expect(high).not.toContain('下沿')
  })

  it('正文百分数收到两位，价格类数字原样', () => {
    const out = html(detailOf({
      analysisBody: { paragraphs: ['BTC -1.52298971%、ETH 0.06196995%；黄金只给到 3690.44544 美元/盎司。'] }
    }))
    expect(out).toContain('BTC −1.52%')
    expect(out).toContain('ETH 0.06%')
    expect(out).toContain('3690.44544')
    expect(out).not.toContain('1.52298971')
  })

  it('强度换词、不印分数；超范围的强度不画', () => {
    for (const [strength, word] of [[1, '证据弱'], [3, '证据中等'], [5, '证据强']] as const) {
      const out = html(detailOf({ marketStateDetail: { direction: 'bearish', strength } }))
      expect(out).toContain(word)
      expect(out).not.toMatch(/\d\/5/)
    }
    const outOfRange = html(detailOf({ marketStateDetail: { direction: 'bearish', strength: 6 } }))
    expect(outOfRange).toContain('偏空')
    expect(outOfRange).not.toContain('证据')
  })
})
