import { beforeEach, describe, expect, it, vi } from 'vitest'

import { dshAnalysisAuthorFor, registerDshAnalysisAuthor, resetDshAnalysisAuthors } from './analysisDshAuthors'

/** 只有登记过的触发键族才换作者；没登记的模块必须回到产品侧，不猜。 */
describe('分析作者的登记点', () => {
  beforeEach(() => resetDshAnalysisAuthors())

  it('routes only the registered trigger family to the DSH author', () => {
    const author = { invoke: vi.fn() }
    registerDshAnalysisAuthor({ matches: (run) => (run.triggerKey ?? '').startsWith('schedule.'), author })
    expect(dshAnalysisAuthorFor({ triggerKey: 'schedule.asia.open' })).toBe(author)
    expect(dshAnalysisAuthorFor({ triggerKey: 'schedule.europe.open' })).toBe(author)
    expect(dshAnalysisAuthorFor({ triggerKey: 'signal.market-state.x' })).toBeUndefined()
    expect(dshAnalysisAuthorFor({})).toBeUndefined()
  })

  it('keeps the product-side author when nothing is registered', () => {
    expect(dshAnalysisAuthorFor({ triggerKey: 'schedule.asia.open' })).toBeUndefined()
  })
})
