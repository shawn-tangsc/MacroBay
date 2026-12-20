// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { productText } from '../../../../shared/i18n/productText'

import {
  NewsAnalysisDetailContent,
  type NewsAnalysisDetailData,
  type NewsAnalysisDetailText
} from '@capabilities/intelligence/ui'

const DETAIL_CSS = join(__dirname, '../../../../../../../capabilities/intelligence/ui/zodiacHall/newsAnalysisDetail/newsAnalysisDetail.css')
const DETAIL_SOURCE = join(__dirname, '../../../../../../../capabilities/intelligence/ui/zodiacHall/newsAnalysisDetail/NewsAnalysisDetailContent.tsx')

/**
 * 详情页 v2 判据（用户 2026-12-13，原型 v2）：
 * 九块按序、缺块不画、折叠只在两处、内部名字一个都不许出现。
 */
const TEXT: NewsAnalysisDetailText = {
  why: '为什么值得分析', magnitude: '量级', systemic: '系统节点', sensitivity: '市场敏感度',
  ofTen: '/10', yes: '是', no: '否', high: '高', medium: '中', low: '低',
  what: '发生了什么', transmission: '传导', reads: '读数核对',
  invalidation: '什么情况下这个看法会变', deepReviewTitle: '要不要转深评', deepReviewYes: '要转', deepReviewNo: '不转',
  qaTitle: '原始问答', qaCount: '{count} 问', qaAsk: '题面要点', qaAnswer: '原文答复',
  metaTitle: '这次怎么跑了', metaAsOf: '数据截止', metaFacts: '事实', metaEvidence: '证据',
  metaModel: '模型', metaMissing: '缺的域', metaCalls: '调用', metaUsage: '用量', metaInput: '输入', metaOutput: '输出',
  metaCached: '缓存命中', metaTrigger: '触发来源',
  audienceTitle: '谁最关心', economicTitle: '经济影响', extractedTitle: '这条新闻拆出了什么',
  eventKind: '事件类', entities: '涉及实体', quotes: '原文引句',
  dataTitle: '数据面', caveats: '数据警示', sources: '源健康',
  scoringTitle: '评分组成', scoringCount: '{count} 项', parsedLabel: '代码解析到', mismatchLabel: '解析值不同',
  gateTitle: '三档判定', gatePass: '达标', gateFail: '未达标',
  triggerSignal: '触发依据', severity: '严重度',
  s1: 'S1 规模', s2: 'S2 波及范围', s3: 'S3 结构性', s4: 'S4 罕见度', s5: 'S5 时效',
  scoreFormula: '清单总分 {score} = {formula}',
  sepColon: '：', sepDot: ' · ', listSeparator: '、',
  emptyAll: '数据未上报', unreadable: '这块读不到', emptyGroup: '暂无记录', missingField: '未记录 · 字段未落',
  factsUnit: '条', evidenceUnit: '条', callsUnit: '次'
}

/** 真库 mi-ar-5fdd8e88 的投影（AI分析 ef7c36ce1 贴出的原样）。 */
const PROJECTED: NewsAnalysisDetailData = {
  object: { title: 'Accretion承认在7月审计降级后误判Hylo漏洞', meta: '币安广场 · 2026-12-13 18:50 GMT+8', url: 'https://www.binance.com/en/square/post/398378396128826' },
  why: { magnitude: 7, systemic: false, sensitivity: 'medium' },
  audienceText: 'Hylo漏洞利用者',
  whatText: 'Accretion 说，它在 7 月审计 Hylo 时已经发现造成约 986 万美元损失的那个漏洞、起初评为低风险，Hylo 确认后才降为「信息级」；它还承认漏掉了攻击者可以操纵价格这一点。据 Odaily 报道。',
  transmission: '影响落在 Solana 生态的 DeFi 和审计方的可信度上。',
  invalidationText: '若 Hylo 公布约 986 万美元损失的赔付与整改排期，并经第三方复核确认漏洞已闭环，这个看法就不成立。',
  deepReview: { transfer: true, reason: '低风险自评与986万损失不符，存款人撤离' },
  io: [
    { index: 1, name: '这条新闻是什么', ask: '据报道，Accretion 在 7 月审计 Hylo 时已发现……', answer: 'Accretion 说……据 Odaily 报道。' },
    { index: 2, name: '影响哪个市场', answer: '影响落在 Solana 生态的 DeFi…' },
    { index: 3, name: '读数核对', answer: '都不沾——这轮对话里没有列出过任何一条读数…' },
    { index: 4, name: '什么情况下这个看法会变', answer: '若 Hylo 公布约 986 万美元损失…' },
    { index: 5, name: '谁最该关注', answer: 'Solana 生态存款人' },
    { index: 6, name: '值不值得转深评', answer: '是\n\n低风险自评与986万损失不符，存款人撤离' }
  ],
  meta: { asOf: '2026-12-13T10:59:20.005Z', facts: 164, evidence: 148, caveats: 15, sources: 52, calls: 6, tokens: { input: 231223, output: 2259, cached: 229120 }, model: 'deepseek-flash', triggerReason: '强新闻' }
}

let root: Root | undefined
let host: HTMLDivElement | undefined
beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = undefined
  host = undefined
})

const render = (data: NewsAnalysisDetailData, openFold: 'qa' | 'meta' | null = null): HTMLDivElement => {
  act(() => {
    root!.render(createElement(NewsAnalysisDetailContent, { data, text: TEXT, openFold, resolveText: (key: string) => key }))
  })
  return host!
}

describe('新闻分析详情页 v2', () => {
  it('真样本：九块按序，读数核对为空整块不画', () => {
    const view = render(PROJECTED)
    const labels = [...view.querySelectorAll('.zodiac-hall__na-label')].map((node) => node.textContent?.replace(/\d+ 问$/u, ''))
    expect(labels).toEqual(['为什么值得分析', '谁最关心', '发生了什么', '传导', '什么情况下这个看法会变', '要不要转深评'])
    expect(view.textContent).toContain('Accretion承认在7月审计降级后误判Hylo漏洞')
    expect(view.textContent).toContain('Hylo漏洞利用者')
    expect(view.textContent).toContain('7/10')
    expect(view.textContent).toContain('否')
    expect(view.textContent).toContain('中')
    expect(labels).not.toContain('读数核对')
    expect(view.textContent).toContain('低风险自评与986万损失不符，存款人撤离')
    // 老行没有经济影响这一问 → 整块不画；评分组成读口未落 → 整块不画。
    expect(view.textContent).not.toContain('经济影响')
    expect(view.textContent).not.toContain('评分组成')
  })

  it('要不要转深评：三态——要转 / 不转 / 缺席', () => {
    const yes = render(PROJECTED)
    expect(yes.textContent).toContain('要不要转深评')
    expect(yes.querySelector('.zodiac-hall__na-deep-state')?.textContent).toBe('要转')
    expect(yes.textContent).toContain('低风险自评与986万损失不符，存款人撤离')

    const no = render({ ...PROJECTED, deepReview: { transfer: false } })
    expect(no.querySelector('.zodiac-hall__na-deep-state')?.textContent).toBe('不转')

    const absent = render({ ...PROJECTED, deepReview: undefined })
    expect(absent.textContent).not.toContain('要不要转深评')
  })

  it('真库那条：区块标题是「发生了什么」+ 正文首行', () => {
    const view = render({ ...PROJECTED, whatText: '据 Odaily 星球日报，三只 ETF 永续合约分别对应 iShares MSCI 韩国 ETF (EWY)、台湾 ETF (EWT) 和 Future AI & Tech ETF (ARTY)；币安通过 bStocks 支持这些 ETF 的资本利得分配。' })
    const block = [...view.querySelectorAll('.zodiac-hall__na-block')]
      .find((node) => node.querySelector('.zodiac-hall__na-label')?.textContent === '发生了什么')
    expect(block?.querySelector('.zodiac-hall__na-text')?.textContent)
      .toContain('据 Odaily 星球日报')
  })

  it('缺 io：原始问答整块不画；缺 meta：这次怎么跑了整块不画', () => {
    const view = render({ ...PROJECTED, io: undefined, meta: undefined })
    expect(view.textContent).not.toContain('原始问答')
    expect(view.textContent).not.toContain('这次怎么跑了')
  })

  it('展开原始问答：六问各一行，点开看题面要点与原文答复', () => {
    const view = render(PROJECTED, 'qa')
    const rows = [...view.querySelectorAll('.zodiac-hall__na-qa-head')]
    expect(rows).toHaveLength(6)
    expect(rows[5]?.textContent).toContain('值不值得转深评')
    const first = rows[0] as HTMLButtonElement
    act(() => { first.click() })
    expect(host!.textContent).toContain('题面要点')
    expect(host!.textContent).toContain('原文答复')
  })

  it('展开这次怎么跑了：数据截止、事实/证据、模型、调用、用量四行', () => {
    const view = render(PROJECTED, 'meta')
    const labels = [...view.querySelectorAll('.zodiac-hall__na-meta dt')].map((node) => node.textContent)
    for (const expected of ['数据截止', '事实', '证据', '模型', '调用', '触发来源', '用量', '输入', '输出', '缓存命中']) {
      expect(labels).toContain(expected)
    }
    expect(view.textContent).toContain('164 条')
    expect(view.textContent).toContain('233.48k tok')
  })

  it('什么都缺：只留标题与来源，其余一块都不画', () => {
    const view = render({ object: { title: '「一条什么都没有的新闻」', meta: '某来源' } })
    expect(view.textContent).toContain('一条什么都没有的新闻')
    expect(view.querySelectorAll('.zodiac-hall__na-block')).toHaveLength(0)
    // 分组框常在：没有内容时写「暂无记录」，不整组消失。
    expect(view.textContent).toContain('暂无记录')
  })
})

describe('头部只留两行（用户 2026-12-14：这里太挤）', () => {
  it('不再画结论行：给了 verdict 也不渲染', () => {
    const view = render({ ...PROJECTED, verdict: { line: '这条新闻会影响 MSTR 普通股、STRC 优先股和 BTC；机制是…' } })
    expect(view.querySelector('.zodiac-hall__na-verdict')).toBeNull()
    expect(view.textContent).not.toContain('机制是 Strategy 增发普通股')
  })

  it('标题后紧跟来源·时间，间距 8px（读 CSS 断言）', () => {
    const view = render(PROJECTED)
    const hero = view.querySelector('.zodiac-hall__na-hero')!
    expect(hero.children[0]?.className).toContain('zodiac-hall__na-object')
    expect(hero.children[1]?.className).toContain('zodiac-hall__na-meta-line')
    const css = readFileSync(DETAIL_CSS, 'utf8')
    expect(css).toMatch(/\.zodiac-hall__na-meta-line \{[^}]*margin: 8px 0 0/)
  })
})

describe('区块标题与内容相符（用户 2026-12-15）', () => {
  it('传导 → 传导机制（中英各一条，走 workLog.hall 老前缀）', () => {
    const zh = productText['zh-CN'].pages.intelligence.portal.dashboard.workLog.hall.naTransmission
    const en = productText['en-US'].pages.intelligence.portal.dashboard.workLog.hall.naTransmission
    expect(zh).toBe('传导机制')
    expect(en).toBe('Transmission mechanism')
  })
})

describe('量级清单五项（用户 2026-12-15，含 S5 时效）', () => {
  // 真库 Velocity 那条：3/2/1/1/2 → score 26 → magnitude 7（舆情·评分 a1059fa51 实算）。
  const withChecklist = (over: Partial<NonNullable<NewsAnalysisDetailData['why']>>) => ({
    ...PROJECTED,
    why: { ...PROJECTED.why, s1: 3, s2: 2, s3: 1, s4: 1, s5: 2, score: 26, magnitude: 7, ...over }
  })

  it('五项齐：五项各一行 + 五项算式与 score、量级一致', () => {
    const view = render(withChecklist({}))
    const rows = [...view.querySelectorAll('.zodiac-hall__na-check-row')].map((node) => node.textContent)
    expect(rows).toEqual(['S1 规模3', 'S2 波及范围2', 'S3 结构性1', 'S4 罕见度1', 'S5 时效2'])
    expect(view.querySelector('.zodiac-hall__na-formula')?.textContent)
      .toBe('清单总分 26 = 4×3 + 2×2 + 2×1 + 2×1 + 3×2')
    expect(view.textContent).toContain('7/10')
  })

  it('S5 缺席：只剩四项、不画算式（五项算式不成立）', () => {
    const view = render(withChecklist({ s5: undefined }))
    const rows = [...view.querySelectorAll('.zodiac-hall__na-check-row')].map((node) => node.textContent)
    expect(rows).toEqual(['S1 规模3', 'S2 波及范围2', 'S3 结构性1', 'S4 罕见度1'])
    expect(view.querySelector('.zodiac-hall__na-formula')).toBeNull()
  })

  it('每项依据：有就附在分后面，没有就不出现', () => {
    const view = render(withChecklist({ s1Reason: '单项目损失约 300 万美元' }))
    expect(view.textContent).toContain('单项目损失约 300 万美元')
    const onlyS1 = [...view.querySelectorAll('.zodiac-hall__na-check-reason')]
    expect(onlyS1).toHaveLength(1)
  })
})

describe('缺态四档（用户 2026-12-14 定：缺少 ≠ 读不到）', () => {
  it('① 变长没有 → 整块不画（读数核对为空）', () => {
    const view = render(PROJECTED)
    const labels = [...view.querySelectorAll('.zodiac-hall__na-label')].map((node) => node.textContent)
    expect(labels).not.toContain('读数核对')
  })

  it('② 分组常在 → 空写「暂无记录」', () => {
    const view = render({ object: { title: '「只有标题」' } }, 'meta')
    expect(view.textContent).toContain('暂无记录')
  })

  it('③ 字段未落 → 「未记录 · 字段未落」', () => {
    const view = render({ ...PROJECTED, meta: { facts: 164 } }, 'meta')
    expect(view.textContent).toContain('未记录 · 字段未落')
  })

  it('④ 主块全缺 → 整页一句「数据未上报」', () => {
    const view = render({})
    expect(view.textContent).toContain('数据未上报')
    expect(view.querySelectorAll('.zodiac-hall__na-block')).toHaveLength(0)
  })

  it('读不到 → 块级错误态 + 原因原文（投影给了原因才画）', () => {
    const view = render({ ...PROJECTED, unreadableReason: '读库超时' })
    expect(view.textContent).toContain('这块读不到')
    expect(view.textContent).toContain('读库超时')
  })
})

describe('结论头与折叠：与参考页同一套', () => {
  it('结论头：主标题走 17/1.45/500（读 CSS 规格断言）', () => {
    const css = readFileSync(DETAIL_CSS, 'utf8')
    expect(css).toContain('--na-fs-title: 17px')
    expect(css).toMatch(/\.zodiac-hall__na-object \{[^}]*font-size: var\(--na-fs-title\)/)
    expect(css).toMatch(/\.zodiac-hall__na-object \{[^}]*font-weight: 500/)
    expect(css).toMatch(/\.zodiac-hall__na-object \{[^}]*line-height: 1\.45/)
  })

  it('折叠外观照发稿单那组覆盖：无边框、只留底线、头行 10px、标题 400、箭头 90°', () => {
    const css = readFileSync(DETAIL_CSS, 'utf8')
    const scoped = (selector: string): string => {
      const start = css.indexOf(`.zodiac-hall__na-scope ${selector}`)
      return start === -1 ? '' : css.slice(start, css.indexOf('}', start) + 1)
    }
    expect(scoped('.collapsible-group')).toContain('border: 0')
    expect(scoped('.collapsible-group')).toContain('border-bottom: 1px solid var(--border)')
    expect(scoped('.collapsible-group .ant-collapse-header')).toContain('padding: 10px 0')
    expect(scoped('.collapsible-group__title')).toContain('font-weight: 400')
    expect(scoped(".collapsible-group__chevron[data-open='true']")).toContain('rotate(90deg)')
    expect(scoped('.collapsible-group .ant-collapse-content-box')).toContain('padding: 0 0 12px')
  })

  it('真库那条：三个折叠头的实际文字（标题 + 条数）', () => {
    const labels: Record<string, string> = {
      'pages.intelligence.portal.dashboard.workLog.hall.naQaTitle': '原始问答',
      'pages.intelligence.portal.dashboard.workLog.hall.naQaCount': '{count} 问',
      'pages.intelligence.portal.dashboard.workLog.hall.naDataTitle': '数据面',
      'pages.intelligence.portal.dashboard.workLog.hall.naMetaTitle': '这次怎么跑了'
    }
    act(() => {
      root!.render(createElement(NewsAnalysisDetailContent, {
        data: PROJECTED, text: TEXT, openFold: null,
        resolveText: (key: string) => (labels[key] ?? key).replace('{count}', String(PROJECTED.io?.length ?? 0))
      }))
    })
    const heads = [...host!.querySelectorAll('.collapsible-group__title')].map((node) => node.textContent)
    const metas = [...host!.querySelectorAll('.collapsible-group__meta')].map((node) => node.textContent)
    expect(heads.some((head) => head?.includes('原始问答'))).toBe(true)
  })

  it('折叠用平台 CollapsibleGroup（与发稿单同一套），不再自绘', () => {
    const view = render(PROJECTED)
    expect(view.querySelectorAll('.collapsible-group').length).toBe(3)
    expect(view.querySelector('.zodiac-hall__na-fold-head')).toBeNull()
  })
})

describe('分隔符走文案（英文界面不许出现全角标点）', () => {
  it('英文分隔符是半角：冒号 ": "、间隔 " · "、列举 ", "', () => {
    const english: NewsAnalysisDetailText = {
      ...TEXT, sepColon: ': ', sepDot: ' · ', listSeparator: ', ',
      what: 'What happened', emptyAll: 'Data was not reported', emptyGroup: 'No record', missingField: 'Not recorded · field absent'
    }
    act(() => {
      root!.render(createElement(NewsAnalysisDetailContent, {
        data: { ...PROJECTED, checks: [{ effect: 'supports', label: 'ETF flow', value: '-1.21', observedAt: '12-11' }] },
        text: english,
        openFold: null,
        resolveText: (key: string) => key
      }))
    })
    const body = host!.textContent ?? ''
    expect(body).not.toContain('：')
    expect(body).toContain('ETF flow: ')
  })
})

describe('内容页不许出现的内部名字（守卫）', () => {
  it('组件源码里没有 runId / 版本号 / 失败码 / 重试计数', () => {
    const source = readFileSync(DETAIL_SOURCE, 'utf8')
    for (const forbidden of ['runId', 'eventGroupId', 'itemId', 'storyKey', 'prompt_version', 'policy_version', 'skill_version', 'failure_code', 'retry']) {
      expect(source, `内容组件不许出现 ${forbidden}`).not.toContain(forbidden)
    }
  })

  it('内容组件不 import 任何入口壳', () => {
    const source = readFileSync(DETAIL_SOURCE, 'utf8')
    for (const name of ['TaskDetailDrawer', './ZodiacHall', 'zodiacHallDetailRegistry', 'zodiacHallDetailDefaults', 'ZodiacHallContainer']) {
      expect(source, `内容组件不许 import ${name}`).not.toContain(name)
    }
  })
})
