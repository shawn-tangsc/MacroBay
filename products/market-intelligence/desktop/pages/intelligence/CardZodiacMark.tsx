import './cardZodiacMark.css'

import { useProductTextKey } from '../../shared/i18n/productTextKey'
import { analysisPosterBadgeFor, analysisPosterBadgeKeyFor } from './analysisPosterBadges'

/**
 * 看板卡标题前的生肖徽记：**emoji＋干支名**（用户 2026-12-04：「这里几个标题前，也给我加上生肖和头像」）。
 *
 * 三条约束，缺一条就红：
 *
 * 1. **值只从唯一表取**：emoji 走 `analysisPosterBadgeFor`（与时间轴同一枚键），干支名走
 *    `triggerOrigin.zodiac.<key>`（与时间轴 `analysisPosterBadgeNameOf` 同一份文案表）。
 *    这里零 emoji、零干支字面量——写死一个，某天就会「时间轴是子鼠、卡片是牛」。
 * 2. **只在标题文字前插入，不改布局**：一个 `inline-flex` 组（`flex: none`、`nowrap`），
 *    与标题同一行；宽了先截标题（既有规则），ⓘ 与右侧动作的位置不动。
 * 3. **左缘对齐**：干支名占固定宽度位（`min-width` + 左对齐），四张卡的卡名第一个字因此对齐；
 *    长度参差只在很短的中文/很长的英文之间出现，固定位把它们拉平。
 *
 * 窄档降级（`max-width`）只收掉干支名、留 emoji：卡名与 ⓘ 任何时候都不许被挤掉。
 */
export function CardZodiacMark({ moduleId, category }: Readonly<{
  /** 模块 id（与徽记表同一闭集）。与 `category` 二选一，模块优先。 */
  moduleId?: string
  /** 非模块分类（`dailyBriefing` 这类）。 */
  category?: string
}>): React.ReactElement | null {
  const resolve = useProductTextKey()
  const key = analysisPosterBadgeKeyFor({
    ...(moduleId === undefined ? {} : { moduleId }),
    ...(category === undefined ? {} : { category })
  })
  const badge = analysisPosterBadgeFor({
    ...(moduleId === undefined ? {} : { moduleId }),
    ...(category === undefined ? {} : { category })
  })
  const zodiac = resolve(`pages.intelligence.portal.analysisWorkspace.triggerOrigin.zodiac.${key}`)
  // 来源未知不配生肖（用户 2026-12-03）：没有 emoji 也没有干支名时整枚不出现，不留空位。
  if (badge.emoji === '' || zodiac === '') return null
  return <span className="mi-card-zodiac" data-zodiac={key} aria-hidden="true">
    <span className="mi-card-zodiac__glyph">{badge.emoji}</span>
    <span className="mi-card-zodiac__name">{zodiac}</span>
    <span className="mi-card-zodiac__separator">{resolve('pages.intelligence.portal.analysisWorkspace.triggerOrigin.separator')}</span>
  </span>
}
