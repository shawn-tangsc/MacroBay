import './cardZodiacMark.css'

import { useProductTextKey } from '../../shared/i18n/productTextKey'
import { analysisPosterBadgeFor, analysisPosterBadgeKeyFor } from './analysisPosterBadges'
import { analysisZodiacBadgeImageOf } from './zodiacBadgeImages'

/**
 * 看板卡标题前的生肖徽记：**22px 圆框 + emoji + 干支名**（用户 2026-12-04「这里几个标题前，
 * 也给我加上生肖和头像」；形态由界面设计 2026-12-04 签字，与时间轴同一套几何）。
 *
 * 五条约束，缺一条就红：
 *
 * 1. **值只从唯一表取**：emoji 与色 token 走 `analysisPosterBadgeFor`（与时间轴同一枚键），
 *    干支名走 `triggerOrigin.zodiac.<key>`（与 `analysisPosterBadgeNameOf` 同一份文案）。零字面量。
 * 2. **颜色靠注入**：根节点写 `--mi-badge-color`，与 `AnalysisEntryBadge` 一字不差——
 *    不注入就退回 `var(--border)`，十二枚色等于没用。
 * 3. **不改布局**：`inline-flex` + `flex: none`，与标题同一行；不加新行、不动 ⓘ 与右角动作。
 * 4. **左缘对齐靠框**：框固定 `--mi-badge-box`（22px）。**不给干支名设固定宽度**——
 *    中文干支都是两字天然齐，设了固定位英文（Rat / Tiger / Dragon）反而空出一截。
 * 5. **窄档不写降级**：承载「卡宽」的容器今天不存在（唯有看板级容器，拿它顶替就是一条
 *    从未匹配过任何节点的死规则）；四档实测全部放得下。将来真出现更窄的卡档再加 `@container`。
 */
export function CardZodiacMark({ moduleId, category, glyphOnly = false }: Readonly<{
  /** 模块 id（与徽记表同一闭集）。与 `category` 二选一，模块优先。 */
  moduleId?: string
  /** 非模块分类（`dailyBriefing` 这类）。 */
  category?: string
  /**
   * 只画头像框，干支名与分隔符交给卡名那一行（`CardZodiacName`）。
   *
   * 用户 2026-12-09：灯要排在「头像」和「名字」之间。头像与干支名原来同在一个
   * `aria-hidden` 块里，灯插不进去；拆开后卡头是「头像 → 灯 → 干支名 · 卡名」，
   * 而 `h2` 里只有名字，读屏顺序仍是「卡名 → 状态词」。
   */
  glyphOnly?: boolean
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
  // 来源未知不配生肖（用户 2026-12-03）：没有 emoji 也没有干支名时整枚不出现，不留空框占位。
  if (badge.emoji === '' || zodiac === '') return null
  /**
   * 有真头像的生肖画图（用户 2026-12-06：鸡、兔换 agent 头像，三处同一张图）。
   * 这里**只换图源，不动尺寸**——卡标题位固定 22px（2026-12-09 改），与时间轴那 26px 不是一个档，
   * 也不该并成一档。
   */
  const image = analysisZodiacBadgeImageOf(key)
  return <span
    className="mi-card-zodiac"
    data-zodiac={key}
    /* 卡头顺序的第一位（用户 2026-12-09：灯挪到徽记与卡名之间）。
       属性放这里，五张卡一处生效；视觉顺序由 `cardZodiacMark.css` 的 order 给，
       DOM 顺序仍是「徽记 → 卡名 → 灯」，读屏先念卡名再念状态词。 */
    data-card-head-mark=""
    aria-hidden="true"
    // 与 `AnalysisEntryBadge` 同一写法：色值不在组件里，只注入 token 名。
    style={{ '--mi-badge-color': `var(${badge.colorToken})` } as React.CSSProperties}
  >
    <span className="mi-card-zodiac__glyph">{image === undefined ? badge.emoji : <img src={image} alt="" />}</span>
    {glyphOnly ? null : <>
      <span className="mi-card-zodiac__name">{zodiac}</span>
      <span className="mi-card-zodiac__separator">{resolve('pages.intelligence.portal.analysisWorkspace.triggerOrigin.separator')}</span>
    </>}
  </span>
}

/**
 * 卡名里的干支名与分隔符（「干支 · 」这一截）。
 *
 * 灯要在头像与名字之间，而名字必须住在 `h2` 里，所以这两段从徽记块里拆出来，
 * 由卡头写成 `<CardZodiacMark glyphOnly /> + 灯 + <h2><CardZodiacName />卡名</h2>`。
 * 它们**不带** `aria-hidden`：标题读出来就是「干支 · 卡名」，与视觉一致。
 * （这里不写具体干支名：本组件不许自己拼名字，名字一律来自那张表——用例会扫源码。）
 */
export function CardZodiacName({ moduleId, category }: Readonly<{
  moduleId?: string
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
  if (badge.emoji === '' || zodiac === '') return null
  return <>
    <span className="mi-card-zodiac__name">{zodiac}</span>
    <span className="mi-card-zodiac__separator">{resolve('pages.intelligence.portal.analysisWorkspace.triggerOrigin.separator')}</span>
  </>
}
