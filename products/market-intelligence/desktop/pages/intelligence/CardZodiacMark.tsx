import { IdentityBadge, IdentityBadgeName } from '@platform/ui/components/identity-badge'

import { useProductTextKey } from '../../shared/i18n/productTextKey'
import { cardZodiacIdentityFor } from './cardZodiacIdentity'

/**
 * 看板卡标题前的身份徽记 —— **产品侧适配层**。
 *
 * 画法已经搬进 `platform/ui/components/identity-badge`（四个消费者里有三个不在本产品里，
 * 放产品里会逼它们反向 import）。这里只剩本产品的**身份解析**：模块 id → 那枚徽记的形状 /
 * emoji / 色 token / 干支名 / 头像，全部来自 `analysisPosterBadges`、`zodiacBadgeImages`
 * 与产品词表，零字面量（`cardZodiacIdentityFor` 里有三条逐字相同的规矩）。
 *
 * 为什么还留一层而不是让调用点直接渲染平台件：驾驶舱那条链按 `zodiac.mark` / `zodiac.name`
 * 的形状注入（`DerivativesUiRuntime`），这一层就是那个形状的实现；等驾驶舱改直接 import
 * 平台件（S4），这个文件随之删掉。
 *
 * 几何与文案在平台件里，这里**一个字都不写**：22px 框、分隔符、身份名继承标题字号都在
 * `identityBadge.css` / `identityBadgeText.ts`。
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
  const identity = cardZodiacIdentityFor({
    ...(moduleId === undefined ? {} : { moduleId }),
    ...(category === undefined ? {} : { category })
  }, resolve)
  return <IdentityBadge {...identity} glyphOnly={glyphOnly} />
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
  const identity = cardZodiacIdentityFor({
    ...(moduleId === undefined ? {} : { moduleId }),
    ...(category === undefined ? {} : { category })
  }, resolve)
  return <IdentityBadgeName {...identity} />
}
