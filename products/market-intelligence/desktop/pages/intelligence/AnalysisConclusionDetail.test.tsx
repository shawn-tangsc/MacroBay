// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { productText } from '../../shared/i18n/productText'
import type { MarketAnalysisTimelineDetail } from '../../shared/ipc/marketAnalysisTimelineClient'
import { AnalysisConclusionDetail } from './AnalysisConclusionDetail'

/**
 * 「生成时是英语」只在一件事成立时出现：**记录里知道生成语言，且与当前界面语言不同**。
 *
 * 三条边界一起钉住：
 * - 旧记录（v1，没有字段）→ 不标注、不崩；
 * - 语言一致 → 不标注、不加按钮（正常情况不多一行噪音）；
 * - 语言不同 → 一句事实 + 「重新生成」，点它走宿主给的那一个动作。
 */
const zh = productText['zh-CN'].pages.intelligence.portal
const text = { ...zh.analysisTimeline, ...zh.analysisWorkspace, readableLocale: 'zh-CN' as const }
const asOf = '2026-10-04T00:00:00.000Z'

function detail(
  summary: Record<string, unknown>,
  triggerKey: string | null = 'schedule.asia.open',
  triggerEvidence?: Readonly<{ ruleId?: string; values: Readonly<Record<string, number>> }>,
  dataSources?: readonly Readonly<{ sourceId: string; label: string; registered: boolean }>[]
): MarketAnalysisTimelineDetail {
  return {
    run: { id: 'mi-ar-1', eventGroupId: 'mi-eg-1', analysisPhase: 'initial', status: 'succeeded', asOf, dataCutoff: asOf, evidenceCount: 1, change: null, ...(triggerKey === null ? {} : { triggerKey }), ...(triggerEvidence === undefined ? {} : { triggerEvidence }), ...(dataSources === undefined ? {} : { dataSources }) },
    summary: {
      id: 'mi-as-1', version: 1, evidenceCount: 1, dataCaveats: [], createdAt: asOf,
      knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [], nextCatalysts: [],
      conclusion: {
        direction: 'bearish', summary: '偏空。', change: 'ETF 净流出。', causalChain: '资金流出 → 承压。',
        conditions: ['持续流出。'], macro: null, evidenceStrength: null, dataGaps: []
      },
      ...summary
    },
    predictions: []
  } as unknown as MarketAnalysisTimelineDetail
}

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

function render(input: MarketAnalysisTimelineDetail, onRegenerate?: () => void): void {
  act(() => root.render(<AnalysisConclusionDetail detail={input} text={text} {...(onRegenerate ? { onRegenerate } : {})} />))
}

describe('the data source line', () => {
  it('lists every source the snapshot actually used, once each', () => {
    // 三个来源就列三个（去重发生在快照投影那一侧：同一源被引两次不会变成两行）。
    render(detail({}, 'schedule.asia.open', undefined, [
      { sourceId: 'binance-spot', label: 'Binance 现货', registered: true },
      { sourceId: 'defillama', label: 'DefiLlama', registered: true },
      { sourceId: 'coindesk-rss', label: 'CoinDesk', registered: true }
    ]))
    act(() => { host.querySelector('[data-role="trigger-origin"] button')!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const items = [...document.body.querySelectorAll('[data-role="data-sources"] li')].map(item => item.textContent ?? '')
    expect(items).toEqual(['Binance 现货', 'DefiLlama', 'CoinDesk'])
  })

  it('leaves a source that could not be read out of the list, and keeps it in the gaps', () => {
    // 读不到的那一路本来就不在快照证据里 ⇒ 不进列表；它是缺口里的一句话，不在这一行凑数。
    render(detail({
      conclusion: {
        direction: 'bearish', summary: '偏空。', change: '资金流出。', causalChain: '流出 → 承压。',
        conditions: [], macro: null, evidenceStrength: null,
        dataGaps: ['Deribit 期权偏斜这次读不到：接口返回空。']
      }
    }, 'schedule.asia.open', undefined, [{ sourceId: 'binance-spot', label: 'Binance 现货', registered: true }]))
    act(() => { host.querySelector('[data-role="trigger-origin"] button')!.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const line = document.body.querySelector('[data-role="data-sources"]')!.textContent ?? ''
    expect(line).toContain('Binance 现货')
    expect(line).not.toContain('Deribit')
    expect(host.textContent).toContain('Deribit 期权偏斜这次读不到')
  })

  it('renders no line at all when the snapshot carried no source', () => {
    render(detail({}, 'schedule.asia.open'))
    expect(document.body.querySelector('[data-role="data-sources"]')).toBeNull()
  })
})

describe('the trigger origin line', () => {
  it('says what triggered this run, between the title row and the conclusion sentence', () => {
    // 用户 2026-11-27：结论最上面要能看出「因为什么触发的」。位置是标题行下面、结论句上面。
    render(detail({}))
    const trigger = host.querySelector('.mi-analysis-conclusion__trigger')!
    expect(trigger).not.toBeNull()
    // 定时盘口没有触发证据：第三段如实写「这次没记录触发依据」，不编一条判据。
    expect(trigger.textContent).toBe('触发来源：酉鸡 · 定时盘口 · 亚洲盘开盘 · 这次没记录触发依据')
    const head = host.querySelector('header.mi-analysis-conclusion__head')!
    const body = host.querySelector('.mi-analysis-conclusion__body')!
    expect(head.compareDocumentPosition(trigger) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(trigger.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('writes the rule and the recorded readings, never a number computed at display time', () => {
    // 用户 2026-11-27：判据要带读数，且数字来自记录（阈值 0.9 是记录里的，不是今天的常量）。
    render(detail({}, 'signal.market-state.move', { ruleId: 'move', values: { observedPct: -0.92, thresholdPct: 0.9 } }))
    const line = host.querySelector('.mi-analysis-conclusion__trigger')!.textContent ?? ''
    expect(line).toContain('15 分钟急动')
    expect(line).toContain('-0.92%')
    // 「阈值」只念一次：模板带语境，占位只传纯数字。
    expect(line.split('阈值').length - 1).toBe(1)
    // 去多余零：0.90% 是同一个数，但念出来像另一种精度。
    expect(line).toContain('0.9%')
    expect(line).not.toContain('0.90%')
  })

  it('says the basis was not recorded when the run carries no evidence', () => {
    render(detail({}, 'manual.refresh'))
    expect(host.querySelector('.mi-analysis-conclusion__trigger')!.textContent).toContain('这次没记录触发依据')
  })

  it('never leaves the rule segment empty or leaks the raw rule id', () => {
    render(detail({}, 'signal.unknown-module.unknown-rule', { ruleId: 'unknown-rule', values: { mystery: 7 } }))
    const line = host.querySelector('.mi-analysis-conclusion__trigger')!.textContent ?? ''
    expect(line).toContain('规则未记录')
    expect(line).not.toContain('unknown-rule')
    expect(line).not.toContain('mystery')
  })

  it('tells a review apart from the first run instead of repeating the trigger', () => {
    /* 复盘与首份是同一次触发（`triggerKey` 一样），照旧印触发来源就会两屏一模一样；
       用户看不出自己在看第二份。复盘那行写「本次为复盘 · 首份 …」，时间由服务端算好带来。 */
    const base = detail({})
    render({ ...base, run: { ...base.run, analysisPhase: 'review', initialRunCompletedAt: '2026-10-04T01:30:00.000Z' } })
    const line = host.querySelector('.mi-analysis-conclusion__trigger')!
    expect(line.textContent).toContain('本次为复盘')
    expect(line.textContent).toContain('首份')
    expect(line.textContent).not.toContain('触发来源')
  })

  it('does not invent a first-run time when the service did not send one', () => {
    const base = detail({})
    render({ ...base, run: { ...base.run, analysisPhase: 'review' } })
    expect(host.querySelector('.mi-analysis-conclusion__trigger')!.textContent).toBe('本次为复盘')
  })

  it('is a line of text, not a control: no button, no link, no expander', () => {
    render(detail({}))
    const trigger = host.querySelector('.mi-analysis-conclusion__trigger')!
    // 一行小字：本身是段落，里面没有可点的东西，也没有 aria-expanded / role 这类控件特征。
    expect(trigger.tagName).toBe('P')
    expect(trigger.querySelector('button, a, summary')).toBeNull()
    expect(trigger.getAttribute('role')).toBeNull()
    expect(trigger.hasAttribute('aria-expanded')).toBe(false)
    // 它不在任何可折叠块里：折叠块只有下面那六个，触发来源不属于它们。
    expect(trigger.closest('[data-analysis-group]')).toBeNull()
  })

  it('writes 来源未知 when the key cannot be translated, and never shows the raw key', () => {
    render(detail({}, 'macro.actual.first-confirmed'))
    const trigger = host.querySelector('.mi-analysis-conclusion__trigger')!
    expect(trigger.textContent).toBe('来源未知 · 这次没记录触发依据')
    // 触发器名是内部词：认不出时宁可只写「来源未知」，也不把键原文端给读者。
    expect(host.textContent).not.toContain('macro.actual.first-confirmed')
  })

  it('shows no line at all for a record that carries no trigger key', () => {
    render(detail({}, null))
    expect(host.querySelector('.mi-analysis-conclusion__trigger')).toBeNull()
    // 缺字段不等于「来源未知」：这一行整行不出现，别处也不补一句。
    expect(host.textContent).not.toContain('来源未知')
  })
})

describe('the conclusion language note', () => {
  it('keeps the note in the icon and puts that icon inside the header, before the title', () => {
    // 用户 2026-11-20：ⓘ 掉到标题下面一行了。判据是 DOM 位置，不是截图。
    const onRegenerate = vi.fn()
    render(detail({ schemaVersion: 2, proseLanguage: 'en-US' }), onRegenerate)
    const header = host.querySelector('header.mi-analysis-conclusion__head')!
    expect(header).not.toBeNull()
    const info = header.querySelector('button[aria-label]') as HTMLButtonElement
    expect(info.getAttribute('aria-label')).toBe('语言说明')
    // ⓘ 必须在 header 里（不是外面那个块级段落），并且是 header 子树里的第一个按钮、排在标题前面。
    // 注意：Popover 规定触发器包在 `span.platform-popover__anchor` 里（浮层定位锚点），所以 DOM 上
    // 它的父元素是那个 span、span 才是 firstElementChild；按字面「parentElement === header」得改
    // 平台 Popover，这里用等价判据。
    expect(info.closest('header.mi-analysis-conclusion__head')).toBe(header)
    expect(header.firstElementChild?.contains(info)).toBe(true)
    expect(header.querySelector('button')).toBe(info)
    const title = header.querySelector('.mi-analysis-timeline__section-label')!
    expect(info.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // 标题在窄屏会省略（CSS ellipsis）：全名必须拿得到，否则「AI CON…」就没有出处。
    expect(title.getAttribute('title')).toBe(text.conclusion)
    // 说明句只在浮层里，不进标题行正文；原来那个块级段落也不留空壳。
    const note = text.conclusionLanguageNote.replace('{language}', '英语')
    expect(header.textContent).not.toContain(note)
    expect(host.querySelector('.mi-analysis-conclusion__language')).toBeNull()
    // 「重新生成」在这一屏自己的标题行里，并且是这一行的最后一格（用户 2026-11-27：挪到右上角）。
    const regenerate = [...host.querySelectorAll('button')].find(button => button.textContent === text.regenerateConclusion)!
    expect(header.contains(regenerate)).toBe(true)
    expect(header.lastElementChild?.contains(regenerate)).toBe(true)
    expect(title.compareDocumentPosition(regenerate) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // 标题行只多这一格：挪进来之后没有在 header 外面再留一份。
    expect([...host.querySelectorAll('button')].filter(button => button.textContent === text.regenerateConclusion)).toHaveLength(1)
    act(() => { regenerate.click() })
    expect(onRegenerate).toHaveBeenCalledTimes(1)
  })

  it('says nothing about language when the record carries none (older summaries), and still offers regenerate', () => {
    // 旧记录没有语言字段：不标注、不猜。但「重新生成」与语言无关，它必须还在——这条动作曾因为
    // 被嵌进语言说明的条件里而一起消失。
    render(detail({ schemaVersion: 1 }), vi.fn())
    expect(host.querySelector('header.mi-analysis-conclusion__head button[aria-label]')).toBeNull()
    expect([...host.querySelectorAll('button')].some(button => button.textContent === text.regenerateConclusion)).toBe(true)
  })

  it('says nothing when the recorded language is the one being read', () => {
    render(detail({ schemaVersion: 2, proseLanguage: 'zh-CN' }), vi.fn())
    expect(host.querySelector('header.mi-analysis-conclusion__head button[aria-label]')).toBeNull()
  })
})

/**
 * 用户 2026-11-27：详情里**只有结论本身不折叠**，其余全部默认收起。
 *
 * 这一组钉的是「打开详情那一刻的默认态」，不是能不能展开——展开由平台 `CollapsibleGroup`
 * 自己的用例负责。覆盖四件事：默认全收起、头行有名称与条数、空块不出现、数据截止在页脚不进折叠块。
 */
describe('the detail opens with only the conclusion expanded', () => {
  const rich = () => detail({
    knownFacts: [{ factId: 'f1', statement: 'ETF 净流出。', evidenceRefIds: ['e1'] }],
    transmissionHypotheses: [{ statement: '资金流出 → 承压。', evidenceRefIds: ['e1'] }],
    supportingEvidence: [{ statement: '实际利率高位。', evidenceRefId: 'e1' }],
    nextCatalysts: [{ statement: '关注下次会议。', evidenceRefIds: ['e1'] }],
    conclusion: {
      direction: 'bearish', summary: '偏空。', change: 'ETF 净流出。', causalChain: '资金流出 → 承压。',
      conditions: ['持续流出。'], macro: null, evidenceStrength: null, dataGaps: []
    }
  })

  const headers = () => [...host.querySelectorAll<HTMLElement>('[data-analysis-group] .ant-collapse-header')]

  it('keeps every block collapsed, and shows only the verdict in the conclusion', () => {
    render(rich())

    expect(headers()).toHaveLength(5)
    for (const header of headers()) expect(header.getAttribute('aria-expanded')).toBe('false')
    // 结论正文里只剩那句判断：因果链、判断前提、本次变化都已经搬进折叠块。
    const body = host.querySelector('.mi-analysis-conclusion__body')!
    expect(body.textContent).toContain('偏空。')
    expect(body.textContent).not.toContain('资金流出 → 承压。')
    expect(body.textContent).not.toContain('持续流出。')
  })

  it('names each block and its count on the header row', () => {
    render(rich())

    const titles = headers().map(header => header.querySelector('.collapsible-group__title')?.textContent)
    expect(titles).toEqual(['判断前提', '因果链', '证据与推导', '本次变化', '情景与后续关注'])
    const metas = headers().map(header => header.querySelector('.collapsible-group__meta')?.textContent)
    // 条目型块带条数；叙述型块（因果链、本次变化）不带——标题上不出现「· N 条」。
    // 证据与推导 = 1 已确认 + 1 传导 + 1 支撑 + 0 行情 + 0 反证；情景与后续关注 = 1 条后续关注。
    expect(metas).toEqual(['1 条', undefined, '3 条', undefined, '1 条'])
  })

  it('hides a block with nothing in it instead of showing an empty one', () => {
    render(rich())
    // 这份记录没有数据缺口，也没有数据限制：整块不出现。
    expect(host.querySelector('[data-analysis-group="data-gaps"]')).toBeNull()
  })

  it('shows the data cutoff as one footer line, and the advice disclaimer as the second', () => {
    render(rich())
    const footer = host.querySelector('footer.mi-analysis-timeline__data-cutoff')!
    expect(footer).not.toBeNull()
    // 页脚恰好两行：数据截止 + 「不构成操作建议」，都是小字，都不进折叠块。
    expect(footer.children).toHaveLength(2)
    expect(footer.children[0].textContent).toContain('数据截止')
    expect(footer.children[1].textContent).toBe('不构成操作建议')
    // 常驻那一份只在页脚出现一次：正文与折叠块里都不许再说一遍。
    expect([...host.querySelectorAll('*')].filter(node => node.textContent === '不构成操作建议')).toHaveLength(1)
    const groups = [...host.querySelectorAll('[data-analysis-group]')].map(node => node.getAttribute('data-analysis-group'))
    expect(groups).not.toContain('data-cutoff')
  })

  it('keeps the six claim kinds inside the evidence block, each under its own heading', () => {
    // 六类主张合并进「证据与推导」，块内仍各占一个小节。证据强弱原来是正文里的一块，
    // 没有别处可去，也落在这一块里（它是同一件事的另一种说法），所以这里是七个小节。
    render(detail({
      knownFacts: [{ factId: 'f1', statement: 'ETF 净流出。', evidenceRefIds: ['e1'] }],
      transmissionHypotheses: [{ statement: '资金流出 → 承压。', evidenceRefIds: ['e1'] }],
      marketReaction: [{ statement: 'BTC 走弱。', factIds: ['f1'], evidenceRefIds: ['e1'] }],
      supportingEvidence: [{ statement: '实际利率高位。', evidenceRefId: 'e1' }],
      counterEvidence: [{ statement: '现货仍抗跌。', evidenceRefId: 'e1' }],
      conclusion: {
        direction: 'bearish', summary: '偏空。', change: '', causalChain: '',
        conditions: [], macro: '政策定价偏高。', evidenceStrength: '空头侧证据更强。', dataGaps: []
      }
    }))
    const evidence = host.querySelector('[data-analysis-group="evidence"]')!
    const headings = [...evidence.querySelectorAll('h3')].map(node => node.textContent)
    expect(headings).toEqual(['已确认事实', '传导判断', '市场反应', '支撑证据', '反向证据', '宏观侧', '证据强弱'])
  })

  it('opens by keyboard from the header row, like the platform group', async () => {
    render(rich())
    const header = headers()[0]!
    expect(header.getAttribute('role')).toBe('button')
    expect(header.getAttribute('tabindex')).toBe('0')
    await act(async () => { header.click() })
    expect(header.getAttribute('aria-expanded')).toBe('true')
  })
})

describe('every collapsed block opens to its own content', () => {
  it('expands each block on click and shows what that block holds', async () => {
    render(detail({
      knownFacts: [{ factId: 'f1', statement: 'ETF 净流出。', evidenceRefIds: ['e1'] }],
      nextCatalysts: [{ statement: '关注下次会议。', evidenceRefIds: ['e1'] }],
      conclusion: {
        direction: 'bearish', summary: '偏空。', change: 'ETF 净流出。', causalChain: '资金流出 → 承压。',
        conditions: ['持续流出。'], macro: null, evidenceStrength: null, dataGaps: ['成交量不可用。']
      }
    }))
    const expected: Record<string, string> = {
      premises: '持续流出。',
      'causal-chain': '资金流出 → 承压。',
      evidence: 'ETF 净流出。',
      'data-gaps': '成交量不可用。',
      change: 'ETF 净流出。',
      scenarios: '关注下次会议。'
    }
    for (const [id, content] of Object.entries(expected)) {
      const group = host.querySelector<HTMLElement>(`[data-analysis-group="${id}"]`)!
      expect(group, id).not.toBeNull()
      const header = group.querySelector<HTMLElement>('.ant-collapse-header')!
      expect(header.getAttribute('aria-expanded')).toBe('false')
      await act(async () => { header.click() })
      expect(header.getAttribute('aria-expanded')).toBe('true')
      expect(group.textContent, id).toContain(content)
    }
  })
})

describe('the scenario block', () => {
  const scenarios = [
    { asset: 'BTC' as const, horizon: '0-15m', baseCase: '快速下探后收回。', conditions: ['成交量放大'], invalidation: '高频 CPI 读数掉回 3.0 以下。' },
    { asset: 'ETH' as const, horizon: '1d-3d', baseCase: '跟随 BTC 走在区间里。', conditions: ['资金费率转负'], invalidation: 'ETH 跌破 1,500。' }
  ]

  it('shows every scenario with its trigger conditions and invalidation sentence', () => {
    // 模型被要求写「什么情况下我错了」；这一段此前一个字都不显示，这里是它落屏的唯一一处。
    render(detail({ scenarios }))
    const group = host.querySelector<HTMLElement>('[data-analysis-group="scenarios"]')!
    expect(group).not.toBeNull()
    // 默认收起，但内容已经在 DOM 里：读者展开就能看到两条与它们各自的失效条件。
    expect(group.textContent).toContain('快速下探后收回。')
    expect(group.textContent).toContain('跟随 BTC 走在区间里。')
    expect(group.textContent).toContain('高频 CPI 读数掉回 3.0 以下。')
    expect(group.textContent).toContain('ETH 跌破 1,500。')
    expect(group.textContent).toContain('成交量放大')
  })

  it('names the horizon in words instead of printing its id', () => {
    render(detail({ scenarios }))
    const group = host.querySelector<HTMLElement>('[data-analysis-group="scenarios"]')!
    expect(group.textContent).toContain('15 分钟内')
    expect(group.textContent).toContain('1–3 天')
    expect(group.textContent).not.toContain('0-15m')
    expect(group.textContent).not.toContain('1d-3d')
  })

  it('renders no scenario block at all when the summary carries none', () => {
    // 旧摘要/空段：整组不出现，也不报错——其它内容照旧。
    render(detail({ scenarios: [] }))
    expect(host.querySelector('[data-analysis-group="scenarios"]')).toBeNull()
    expect(host.textContent).toContain('偏空。')
    render(detail({}))
    expect(host.querySelector('[data-analysis-group="scenarios"]')?.textContent ?? '').not.toContain('15 分钟内')
  })
})

describe('data sources live in the trigger line’s ⓘ, not in the body', () => {
  const sources = [
    { sourceId: 'alternative-fear-greed', label: '恐惧与贪婪指数', registered: true },
    { sourceId: 'fred-rates-liquidity', label: 'FRED 利率与流动性', registered: true },
    { sourceId: 'retired-source-x', label: 'retired-source-x', registered: false }
  ] as const

  it('renders no data-source line above the body', () => {
    render(detail({}, 'schedule.asia.open', undefined, sources))
    // 2026-12-02 Chief：正文上方不再铺「数据来源：A · B · C」。
    expect(host.querySelector('.mi-analysis-conclusion__body')!.textContent).not.toContain('数据来源')
    expect(document.body.querySelector('[data-role="data-sources"]')).toBeNull()
  })

  it('has exactly one ⓘ at the end of the trigger row, and it lists human names only', () => {
    render(detail({}, 'schedule.asia.open', undefined, sources))
    const triggerRow = host.querySelector('[data-role="trigger-origin"]')!
    expect(triggerRow).not.toBeNull()
    expect(triggerRow.querySelectorAll('button')).toHaveLength(1)
    const button = triggerRow.querySelector('button')!
    expect(button.getAttribute('aria-label')).toBe(text.triggerOrigin.dataSourcesAria)
    // 点开：十条显示名都在浮层里，且没有内部 id 形态的字样（小写连串如 fred-rates-liquidity）。
    act(() => { button.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
    const panel = document.body.querySelector('[data-role="data-sources"]')!
    expect(panel).not.toBeNull()
    expect(panel.textContent).toContain('恐惧与贪婪指数')
    // 登记过的源必须说人话：整块里**内部 id 形态**的字样只允许出现一次，就是那条未登记的源
    // （照原样显示是刻意的，不是漏改）。
    const idShaped = panel.textContent!.match(/[a-z]+-[a-z]+(?:-[a-z]+)*/g) ?? []
    expect(idShaped).toEqual(['retired-source-x'])
    // 没登记的源照原样显示，并就地标出来——不静默丢。
    expect(panel.textContent).toContain('retired-source-x')
    expect(panel.textContent).toContain(text.triggerOrigin.unregisteredSource)
  })

  it('shows no ⓘ at all for a run that recorded no data sources', () => {
    // 历史记录没有这份投影 → 不画空浮层（与「不猜」一致）。
    render(detail({}, 'schedule.asia.open'))
    expect(host.querySelector('[data-role="trigger-origin"]')!.querySelectorAll('button')).toHaveLength(0)
    expect(document.body.querySelector('[data-role="data-sources"]')).toBeNull()
  })
})

/**
 * 盘口详情四段（用户 2026-12-06 21:3x）：有 `sessionNarrative` 就按四段显示（过去 8 小时 →
 * 后面 8 小时预期 → 原因 → 操作建议），没有的旧记录照旧六块；缺段写缺口句、不留空标题。
 */
describe('盘口四段', () => {
  const narrative = {
    previous: 'BTC 过去 8 小时涨 2.79%，ETH 涨 3.70%。',
    judgement: '杠杆在加仓，现货没跟。',
    expectation: '后面 8 小时偏震荡。',
    plan: '别追第一根。'
  }
  const sessionDetail = (overrides: Record<string, unknown> = {}) => detail({
    sessionNarrative: narrative,
    sessionPlan: { suggested: '等回踩确认再分批', avoid: '在第一根放量里追' },
    ...overrides
  })
  const groupIds = () => [...host.querySelectorAll('[data-analysis-group]')].map(node => node.getAttribute('data-analysis-group'))
  const titles = () => [...host.querySelectorAll<HTMLElement>('[data-analysis-group] .collapsible-group__title')].map(node => node.textContent)

  it('renders the four sections in the reader order, and does not fall back to the six blocks', () => {
    render(sessionDetail())
    expect(titles()).toEqual(['过去 8 小时', '后面 8 小时预期', '原因', '操作建议'])
    expect(groupIds()).toEqual(['session-past', 'session-expectation', 'session-cause', 'session-plan'])
    // 反向：有记录却仍按六块渲染 → 红。
    for (const six of ['判断前提', '因果链', '证据与推导', '数据缺口', '本次变化', '情景与后续关注']) {
      expect(titles()).not.toContain(six)
    }
  })

  it('puts 建议 and 避免 on their own lines under 操作建议', async () => {
    render(sessionDetail())
    const plan = host.querySelector<HTMLElement>('[data-analysis-group="session-plan"] .ant-collapse-header')!
    await act(async () => { plan.click() })
    const lines = [...host.querySelectorAll('[data-session-line]')].map(node => node.textContent)
    expect(lines).toEqual(['建议：等回踩确认再分批', '避免：在第一根放量里追'])
  })

  it('keeps the heading and writes the gap sentence when a section came back empty', async () => {
    render(sessionDetail({ sessionNarrative: { ...narrative, expectation: '   ' } }))
    // 标题照旧在（顺序不乱），正文是缺口句——不许出现空标题。
    expect(titles()).toContain('后面 8 小时预期')
    const expectation = host.querySelector<HTMLElement>('[data-analysis-group="session-expectation"] .ant-collapse-header')!
    await act(async () => { expectation.click() })
    const body = host.querySelector('[data-analysis-group="session-expectation"]')!.textContent ?? ''
    expect(body).toContain(text.sessionNarrative.missing)
  })

  it('still renders the six blocks for a record without the four sections (history is not rewritten)', () => {
    render(detail({}))
    // 旧记录：六块照旧（这份摘要只有部分块有内容，所以只核「哪些块在」而不是全等）。
    expect(titles()).toContain('判断前提')
    expect(titles()).toContain('因果链')
    expect(titles()).toContain('本次变化')
    expect(titles()).not.toContain('过去 8 小时')
    expect(groupIds()).not.toContain('session-past')
  })
})

/**
 * 辰龙那档（日历发布解读，用户 2026-12-06 22:2x）：同样是四段，但标题换成发布解读的四块。
 */
describe('发布解读四段', () => {
  it('uses the release headings when the narrative says it is a calendar event', () => {
    render(detail({
      sessionNarrative: {
        kind: 'calendar-event',
        previous: '美国 11 月 CPI 年率 3.3%，高于预期 3.2%。',
        judgement: '10 年实际利率 1.92%，阈值 2.00%。',
        expectation: 'CPI 超预期 → 加息预期升温；时滞 1–3 天。\n\n降息概率 42%。',
        plan: '乐观：低；中性：中；悲观：低。'
      },
      sessionPlan: { suggested: '等确认再分批', avoid: '追第一根' }
    }))
    const titles = [...host.querySelectorAll<HTMLElement>('[data-analysis-group] .collapsible-group__title')].map(node => node.textContent)
    expect(titles).toEqual(['这场发布', '关键变量', '传导与定价', '情景与动作'])
    // 盘口那套标题一个都不许出现。
    expect(titles).not.toContain('过去 8 小时')
    expect(titles).not.toContain('后面 8 小时预期')
  })
})

describe('the trigger basis line names the reading a reader acts on', () => {
  /**
   * 一条**真实账本行**（2026-12-05T12:15Z 那次 ETH 强平嫌疑，medium），values 原样照抄
   * `mi_analysis_trigger_ledger.evidence_json`。用真行而不是手捏两只数，是为了钉住生产者的
   * 键名与文案表对得上——这一处错的表现是「句子照样出，最关键的那个数不见了」，
   * 界面上看起来完全正常（2026-12-07 实测发现持仓跌幅整句丢了）。
   */
  const realRow = {
    ruleId: 'oi-liquidation-proxy',
    values: {
      dropPct: -2.26,
      volumeMultiple: 2.91,
      notionalUsd: 3698720294.089145,
      priceUsd: 1329.97,
      priceChangePct: -1.66
    }
  } as const

  it('renders the open interest drop and the volume multiple, not just the rule name', () => {
    // 运行行带 `moduleId`（2026-12-05 那批新增行都带）→ 分类念「戌狗 · 永续持仓」；
    // 缺 moduleId 的老行落「来源未知」，但依据那半句照样得念全。
    const base = detail({}, 'signal.open-interest.oi-liquidation-proxy', realRow)
    render({ ...base, run: { ...base.run, moduleId: 'open-interest' } } as MarketAnalysisTimelineDetail)
    const row = host.querySelector('[data-role="trigger-origin"]')!
    const rendered = row.textContent ?? ''
    // 规则名说「是什么」，这两条说「有多大」——只有规则名的那一行判不出要不要接飞刀。
    expect(rendered).toContain(text.triggerOrigin.rule['oi-liquidation-proxy']!)
    expect(rendered).toContain(`${text.triggerOrigin.value.dropPct} ${(-2.26).toLocaleString('zh-CN', { maximumFractionDigits: 4 })}%`)
    expect(rendered).toContain(`${text.triggerOrigin.value.volumeMultiple} ${(2.91).toLocaleString('zh-CN', { maximumFractionDigits: 4 })}`)
  })

  it('keeps observation names apart from threshold names', () => {
    // 观测值与当时用的线不许同名：同名那句话读起来就是「跌幅 −2.26，超过跌幅 −1.5」。
    const values = text.triggerOrigin.value as Readonly<Record<string, string>>
    for (const key of ['dropPct', 'volumeMultiple', 'notionalUsd']) {
      expect(values[key], key).toBeTruthy()
    }
    expect(values.dropPct).not.toBe(values.strongDropPct)
    expect(values.dropPct).not.toBe(values.thresholdPct)
    expect(values.volumeMultiple).not.toBe(values.thresholdPct)
  })
})
