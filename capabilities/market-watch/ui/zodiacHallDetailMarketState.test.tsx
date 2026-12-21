import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import type { WorkLogDetail as PlatformWorkLogDetail } from '@platform/agent-hall/read/workLogShapes'
import type { MarketStateDetail } from '@capabilities/market-watch'
import { marketStateDetailContent } from '@capabilities/market-watch/ui'

type WorkLogDetail = PlatformWorkLogDetail & Readonly<{ marketStateDetail?: MarketStateDetail }>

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
  ,
  [P + 'direction.bullish']: '偏多',
  [P + 'direction.range']: '震荡',
  [P + 'direction.undecided']: '暂不判断',
  [P + 'direction.mixed']: '分歧',
  [P + 'detailReads']: '这次的读数',
  [P + 'detailReadsWindow24h']: '24 小时',
  [P + 'detailReadsMissing']: '这次没读到：{legs}',
  [P + 'legBitcoin']: '比特币',
  [P + 'legEthereum']: '以太坊',
  [P + 'legNasdaq']: '纳指',
  [P + 'legDollar']: '美元',
  [P + 'legGold']: '黄金',
  [P + 'legIndexProxy']: 'QQQ 代理',
  [P + 'detailTrace']: '它是怎么想到的',
  [P + 'detailTraceMeta']: '{count} 步',
  [P + 'detailJudgedUndecided']: '判不出',
  [P + 'detailStepMove']: '谁在动',
  [P + 'detailStepNature']: '是什么结构',
  [P + 'detailStepSync']: '来路',
  [P + 'detailStepWatch']: '什么时候作废',
  [P + 'detailStepDirection']: '方向',
  [P + 'detailStepConclusion']: '结论',
  [P + 'detailStepAction']: '动作',
  [P + 'detailStepReport']: '整理成报道'
}
/**
 * 抽屉里的 `resolveText` **只解析键、不认参数**（TaskDetailDrawer.tsx:58-62）。
 * 桩照这个真实行为写：参数一律忽略——模板里的占位符必须由渲染器自己填，填漏了这里就会漏到屏幕上。
 */
const resolve = (key: string): string => WORDS[key] ?? key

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
    const verdict = out.indexOf('偏空')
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

  it('触发句的占位符必须由渲染器自己填：抽屉的 resolveText 不认参数', () => {
    // 2026-12-15 真机：截图里那一行原样印出「（leg）(minutes) 分钟收盘 (close)…」。
    const out = html(detailOf())
    for (const placeholder of ['{leg}', '{minutes}', '{close}', '{bound}', '{breached}', '{threshold}']) {
      expect(out, `屏幕上不该出现 ${placeholder}`).not.toContain(placeholder)
    }
    // 四个数都要真的落到句子里。
    expect(out).toContain('BTC')
    expect(out).toContain('15 分钟')
    expect(out).toContain('46,182.9')
    expect(out).toContain('1.05%')
    expect(out).toContain('0.80%')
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

  it('这次的读数按腿给出值与时点，纳指那一行标出 QQQ 代理', () => {
    // 2026-12-15 原型 v2「这次的读数」：五条腿、各自的 24 小时读数、各自的时刻。
    const out = html(detailOf({
      marketStateDetail: {
        direction: 'bullish',
        readings: [
          { leg: 'btc', value: 2.134, unit: 'percent', atMs: '2026-12-14T14:35:00.000Z' },
          { leg: 'eth', value: 1.842, unit: 'percent', atMs: '2026-12-14T14:35:00.000Z' },
          { leg: 'index', value: 0.921, unit: 'percent', atMs: '2026-12-14T14:35:00.000Z' },
          { leg: 'dollar', value: -0.421, unit: 'percent', atMs: '2026-12-14T14:30:00.000Z' },
          { leg: 'gold', value: -0.312, unit: 'percent', atMs: '2026-12-14T14:30:00.000Z' }
        ]
      }
    }))
    expect(out).toContain('这次的读数')
    for (const word of ['比特币', '以太坊', '纳指', '美元', '黄金']) expect(out).toContain(word)
    expect(out).toContain('+2.13%')
    expect(out).toContain('−0.42%')
    expect(out).toContain('24 小时 · 14:35')
    // 「QQQ 代理」是说明句（这行不是纳指自己的点位）：按稿只许进 ⓘ，不许写在正文里。
    // 三件事一起断：正文没有、读者点得到那颗 ⓘ、那句话仍在浮层里（不是被删掉）。
    expect(out).not.toContain('QQQ 代理')
    expect(out).toContain('查看说明')
  })

  it('缺的腿单独写「这次没读到」，不写 0、也不拿别的窗口凑', () => {
    const out = html(detailOf({
      marketStateDetail: {
        direction: 'undecided',
        readings: [{ leg: 'btc', value: -1.62, unit: 'percent', atMs: '2026-12-14T14:35:00.000Z' }],
        missing: ['dollar', 'gold']
      }
    }))
    expect(out).toContain('这次没读到：美元、黄金')
    // 缺口不许被写成 0，也不许给缺口腿编一个时刻。
    expect(out).not.toContain('0.00%')
    expect(out.match(/24 小时 · /gu)?.length).toBe(1)
  })

  it('八步：完整时八行都在，缺一步就整块不画', () => {
    const steps = [
      { questionId: 'move', text: 'BTC 在领涨。' },
      { questionId: 'nature', text: '四条同向。' },
      { questionId: 'sync', text: '走风险偏好那条路。' },
      { questionId: 'watch', text: '美元转正并站住。' },
      { questionId: 'direction', text: '方向：偏多。' },
      { questionId: 'conclusion', text: '风险偏好环境。' },
      { questionId: 'action', text: '建议：等回踩。' },
      { questionId: 'report', text: '收成一篇报道。' }
    ] as const
    const full = html(detailOf({ marketStateDetail: { direction: 'bullish', steps } }))
    expect(full).toContain('它是怎么想到的')
    // 默认**展开**（界面设计 2026-12-15 第 3 条）：同一页里两种默认会让人以为「这块坏了」。
    expect(full).toContain('data-open="true"')
    for (const word of ['谁在动', '是什么结构', '来路', '什么时候作废', '方向', '结论', '动作', '整理成报道']) expect(full).toContain(word)
    // 缺一步（投影那边整块不给 → 渲染层也就不画），不写「这一步没记录」。
    const partial = html(detailOf({ marketStateDetail: { direction: 'bullish', steps: steps.slice(0, 7) } }))
    expect(partial).not.toContain('它是怎么想到的')
  })

  it('显式判读状态：判不出时多一行，有判断时不画', () => {
    const undecided = html(detailOf({ marketStateDetail: { direction: 'bearish', judged: { state: 'undecided', reasonCode: 'legs-missing' } } }))
    expect(undecided).toContain('判不出')
    const judged = html(detailOf({ marketStateDetail: { direction: 'bearish', judged: { state: 'judged' } } }))
    expect(judged).not.toContain('判不出')
  })

  /**
   * 方向牌 2026-12-15 换成平台 `StatusPill`（界面设计裁定①）：四档映射到五档 tone，
   * 「暂不判断」退成 muted、**虚线没有了**——这页只留一种药丸。断言按 tone class 判，
   * 不再认 `data-dir`（那是手写药丸的标记，已随 CSS 一起删）。
   */
  it('方向牌四档走 StatusPill 的 tone：偏多 ok、偏空 bad、震荡 info、暂不判断 muted', () => {
    const tag = (direction: string): string => html(detailOf({ marketStateDetail: { direction, strength: undefined, leg: 'BTC' } }))
    expect(tag('bullish')).toContain('status-pill--ok')
    expect(tag('bearish')).toContain('status-pill--bad')
    expect(tag('range')).toContain('status-pill--info')
    expect(tag('undecided')).toContain('status-pill--muted')
    // 手写药丸的标记与 cls 都不许回来。
    for (const direction of ['bullish', 'bearish', 'range', 'undecided', 'mixed']) {
      expect(tag(direction)).not.toContain('zodiac-hall__dir-word')
      expect(tag(direction)).not.toContain('data-dir=')
    }
    // 结论里给的是「信号冲突」（mixed）：词照原样写，形态走中性（info），不许静默改成暂不判断。
    const mixed = tag('mixed')
    expect(mixed).toContain('分歧')
    expect(mixed).toContain('status-pill--info')
  })
})
