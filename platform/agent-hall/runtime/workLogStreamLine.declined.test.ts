import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { analysisFailureSentenceOf } from '@platform/ai/analysis-run/run/runFailureDisplay'

import { readHallLines, resetHallStreamForTests } from './hallStreamLog'
import {
  appendWorkLogStreamLine,
  configureHallStreamTextResolvers,
  hallStreamLineInputOfRuntime,
  hallStreamLineTextOf
} from './workLogStreamLine'

const BASE = 'pages.intelligence.portal.dashboard.workLog'
const COPY: Readonly<Record<string, string>> = {
  [`${BASE}.status.declined`]: '已拒收',
  [`${BASE}.status.failed`]: '失败',
  [`${BASE}.status.stopped`]: '已中止',
  [`${BASE}.status.skipped`]: '已跳过',
  [`${BASE}.status.running`]: '进行中',
  [`${BASE}.status.succeeded`]: '已完成',
  [`${BASE}.hall.stream.line`]: '{title} · {result}',
  [`${BASE}.hall.stream.unknownActor`]: '未知角色',
  [`${BASE}.title.monkeyNewsA.aiAction`]: '白尾 · 情报黑市 · 新闻分析',
  [`${BASE}.hall.action.monkey`]: '新闻分析'
}

function resolve(key: string, params?: Readonly<Record<string, string | number>>): string {
  const template = COPY[key] ?? key
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (match, name: string) => (params[name] === undefined ? match : String(params[name])))
}

beforeEach(() => {
  resetHallStreamForTests()
  configureHallStreamTextResolvers({
    productOrSentiment: (_language, key, params) => resolve(key, params),
    product: (_language, key, params) => resolve(key, params)
  })
})

afterEach(() => {
  resetHallStreamForTests()
})

describe('规则拒收 → 实时流水：已拒收 + 完整原因，不标红', () => {
  it('事件过时：结果词是已拒收，后接同一句原因，失败词不进 failure 分段', () => {
    const detail = '不能：事件已过时效（2026-12-15 距今 4 天）'
    const line = hallStreamLineTextOf({
      actorKey: 'zodiac-monkey-news-a',
      titleKey: `${BASE}.title.monkeyNewsA.aiAction`,
      status: 'stopped',
      failureCode: 'analysis-event-stale',
      failureDetailCode: detail
    })
    expect(line.text).toBe(`白尾 · 情报黑市 · 新闻分析 · 已拒收 · ${analysisFailureSentenceOf('analysis-event-stale', detail)}`)
    expect(line.text).not.toContain('失败')
    expect(line.wrap).toBe(true)
    expect(line.actorKey).toBe('zodiac-monkey-news-a')
    expect(line.parts?.map((part) => part.text).join('')).toBe(line.text)
    expect(line.parts?.some((part) => part.kind === 'failure')).toBe(false)
    expect(line.parts?.at(-1)?.kind).toBe('result')
    expect(line.parts?.at(-1)?.text).toContain(analysisFailureSentenceOf('analysis-event-stale', detail)!)
  })

  it('有效低分：已拒收 + 含得分的原因', () => {
    const line = hallStreamLineTextOf({
      actorKey: 'zodiac-monkey-news-a',
      titleKey: `${BASE}.title.monkeyNewsA.aiAction`,
      status: 'skipped',
      failureCode: 'analysis-news-score-below-threshold',
      failureDetailCode: 'score=7'
    })
    expect(line.text).toContain('已拒收')
    expect(line.text).toContain('得分 7')
    expect(line.text).not.toContain('失败')
    expect(line.wrap).toBe(true)
  })

  it('真失败仍写失败、不追加原因（原因在详情）', () => {
    const line = hallStreamLineTextOf({
      actorKey: 'zodiac-monkey-news-a',
      titleKey: `${BASE}.title.monkeyNewsA.aiAction`,
      status: 'failed',
      failureCode: 'analysis-provider-error',
      failureDetailCode: 'dsh-run-timeout'
    })
    expect(line.text).toBe('白尾 · 情报黑市 · 新闻分析 · 失败')
    expect(line.text).not.toContain('已拒收')
    expect(line.wrap).toBeUndefined()
    expect(line.parts?.some((part) => part.kind === 'failure')).toBe(true)
  })

  it('未知作者不回落触发方：显示未知角色、无角色色与 actorKey', () => {
    const line = hallStreamLineTextOf({
      actorKey: 'zodiac-monkey',
      titleKey: `${BASE}.hall.action.monkey`,
      status: 'stopped',
      failureCode: 'analysis-event-stale',
      failureDetailCode: '不能：事件已过时效（2026-12-15 距今 4 天）',
      authorUnresolved: true
    })
    expect(line.text.startsWith('未知角色 · 新闻分析 · 已拒收 · ')).toBe(true)
    expect(line.text).not.toContain('申猴')
    expect(line.actorKey).toBeUndefined()
    expect(line.roleColor).toBeUndefined()
  })

  it('完整原因超过普通行上限也不截断；落盘保留 wrap', () => {
    const longDetail = `不能：事件已过时效（${'很长的说明'.repeat(80)}）`
    const sentence = analysisFailureSentenceOf('analysis-event-stale', longDetail)!
    appendWorkLogStreamLine({
      actorKey: 'zodiac-monkey-news-a',
      titleKey: `${BASE}.title.monkeyNewsA.aiAction`,
      status: 'stopped',
      failureCode: 'analysis-event-stale',
      failureDetailCode: longDetail
    })
    const line = readHallLines().at(-1)!
    expect(line.text.length).toBeGreaterThan(200)
    expect(line.text).toContain(sentence)
    expect(line.text.endsWith(sentence)).toBe(true)
    expect(line.wrap).toBe(true)
    expect(line.parts?.map((part) => part.text).join('')).toBe(line.text)
  })

  it('运行记录入参透传 detailRef 里的原因码', () => {
    const input = hallStreamLineInputOfRuntime({
      actorKey: 'zodiac-monkey-news-a',
      event: 'stop',
      titleKey: `${BASE}.title.monkeyNewsA.aiAction`,
      detailRef: {
        failureCode: 'analysis-event-stale',
        failureDetailCode: '不能：事件已过时效（2026-12-15 距今 4 天）'
      }
    })
    expect(input).toMatchObject({
      status: 'stopped',
      failureCode: 'analysis-event-stale',
      failureDetailCode: '不能：事件已过时效（2026-12-15 距今 4 天）'
    })
  })
})
