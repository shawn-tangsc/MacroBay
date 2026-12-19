import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

/**
 * 期权到期的档位行要和**事件标题同列**（界面设计 2026-11-26）。
 *
 * 事件行是四列「时间 40 ｜ 国家 52 ｜ 标题 ｜ 类别」；档位行原先只有两列「时间 ｜ 档位名」，
 * 于是档位名从 50px 起、事件标题从 108px 起，同一天两种行并排差 58px，看着像排版坏了。
 * 定稿：档位行也留出国家列（空着），档位名落**第三列**。
 *
 * **它是样式表文本棘轮**：`vitest` 不处理 CSS，量不到计算值；真机观感归界面设计与用户。
 * 但「档位名落回第二列」这件事有一条文本判据就够——那正是要防的改法。
 */
const read = (path: string): string =>
  readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '')
const calendarCss = read('../../../../../../capabilities/event-watch/ui/economic-calendar/economicCalendar.css')
const drawerCss = read('../../../../../../capabilities/macro-research/ui/macro-indicator/macroIndicatorDrawer.css')

const ruleBody = (css: string, selector: string): string => {
  const match = new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')} \\{([^}]*)\\}`, 'u').exec(css)
  expect(match, `${selector} 没有样式规则`).not.toBeNull()
  return match![1]!
}

describe('the expiry tier row shares the event row columns', () => {
  it('keeps the time column, an empty country column and the title column', () => {
    const row = ruleBody(calendarCss, '.mi-economic-calendar__tier-row')
    // 三列：时间宽度、国家宽度（空）、剩下的给档位名——与事件行的前三列同宽。
    expect(row).toContain(
      'grid-template-columns: var(--mi-calendar-time-width) var(--mi-calendar-country-width) minmax(0, 1fr)'
    )
  })

  it('puts the tier name in the third column, where the event title sits', () => {
    expect(ruleBody(calendarCss, '.mi-economic-calendar__tier-name')).toContain('grid-column: 3')
  })

  it('is never overridden to two columns in the drawer column', () => {
    // 抽屉右列用同一个类；在这里再写一份两列，就是「同一条规则两个口径」。
    const overrides = [...drawerCss.matchAll(/([^{}]+)\{([^}]*)\}/gu)]
      .filter((match) => match[1]!.includes('tier-row'))
      .filter((match) => match[2]!.includes('grid-template-columns'))
    expect(overrides).toEqual([])
  })
})
