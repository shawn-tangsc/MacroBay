import { describe, expect, it } from 'vitest'

import { briefingPosterTarget, posterUnavailableDetail } from './BriefingPosterWindow'

/**
 * 窗口参数只有一种合法形状：**哪一版**（日期＋期号＋语言）三件套齐全。
 *
 * 这一条守的不是解析，是「不猜」：少一个就渲染一张错的图交给读者，比这次没图糟得多。
 * 所以缺参、日期形状不对、语言认不出，都必须回 `null`（调用点据此落 `invalid-params`）。
 */
describe('briefing poster window target', () => {
  const valid = new URLSearchParams({ date: '2026-11-20', periodId: 'p1', locale: 'zh-CN' })

  it('reads the edition identity from the launch parameters', () => {
    expect(briefingPosterTarget(valid)).toEqual({ date: '2026-11-20', periodId: 'p1', locale: 'zh-CN' })
    expect(briefingPosterTarget(new URLSearchParams({ date: '2026-11-20', periodId: 'p1', locale: 'en-US' })))
      .toEqual({ date: '2026-11-20', periodId: 'p1', locale: 'en-US' })
  })

  it('refuses to guess a missing or malformed parameter', () => {
    expect(briefingPosterTarget(new URLSearchParams({ periodId: 'p1', locale: 'zh-CN' }))).toBeNull()
    expect(briefingPosterTarget(new URLSearchParams({ date: '2026-11-20', locale: 'zh-CN' }))).toBeNull()
    expect(briefingPosterTarget(new URLSearchParams({ date: '2026-11-20', periodId: 'p1' }))).toBeNull()
    expect(briefingPosterTarget(new URLSearchParams({ date: 'today', periodId: 'p1', locale: 'zh-CN' }))).toBeNull()
    expect(briefingPosterTarget(new URLSearchParams({ date: '2026-11-20', periodId: 'p1', locale: 'fr-FR' }))).toBeNull()
  })
})
/**
 * 出图失败时，海报行要能直接读出**是哪一类**（2026-12-08：只写 `edition-unavailable`，
 * 真因是文档校验不过，只能靠反推）。
 */
describe('海报行记哪个失败细节', () => {
  it('确实没有这一版 → edition-missing（不是「拿不到」）', () => {
    expect(posterUnavailableDetail({ state: 'missing' })).toBe('edition-missing')
  })

  it('读到了但不可用 → 原样记客户端码：文档非法 / 请求没回来', () => {
    expect(posterUnavailableDetail({ state: 'unavailable', failureCode: 'daily-briefing-document-invalid' }))
      .toBe('daily-briefing-document-invalid')
    expect(posterUnavailableDetail({ state: 'unavailable', failureCode: 'daily-briefing-request-failed' }))
      .toBe('daily-briefing-request-failed')
  })

  it('客户端没给码时才退回 edition-unavailable，不在这里编更具体的', () => {
    expect(posterUnavailableDetail({ state: 'unavailable' })).toBe('edition-unavailable')
  })
})
