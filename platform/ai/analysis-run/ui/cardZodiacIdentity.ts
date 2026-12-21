import type { IdentityBadgeData } from '@platform/ui/components/identity-badge'

import { analysisPosterBadgeFor, analysisPosterBadgeKeyFor } from './analysisPosterBadges'
import { analysisZodiacBadgeImageOf } from './zodiacBadgeImages'

/**
 * 产品侧的身份解析：**卡上那一枚徽记**用哪只动物、什么形状、什么色、什么名字。
 *
 * 「哪个模块配哪只」是产品的身份数据（`analysisPosterBadges` / `zodiacBadgeImages` 与产品
 * 词表），不是平台组件的知识——徽记组件搬进 `platform/ui/components/identity-badge` 后
 * 只收显式身份数据。C3 名册接管后这一处改成读注册表，组件与调用点都不用动。
 *
 * 三条与旧组件逐字相同的规矩：
 * 1. 键只从唯一表取（先模块 id、再非模块分类、都不认就是「来源未知」），不猜；
 * 2. 干支名走 `triggerOrigin.zodiac.<key>`，零字面量；
 * 3. 没有真头像的档不硬造图（`avatarUrl` 缺省，组件退回 emoji）。
 */
export function cardZodiacIdentityFor(
  input: Readonly<{ moduleId?: string; category?: string }>,
  resolveText: (key: string) => string
): IdentityBadgeData {
  const key = analysisPosterBadgeKeyFor(input)
  const badge = analysisPosterBadgeFor(input)
  const avatarUrl = analysisZodiacBadgeImageOf(key)
  return {
    shape: badge.shape,
    emoji: badge.emoji,
    color: badge.colorToken,
    label: resolveText(`pages.intelligence.portal.analysisWorkspace.triggerOrigin.zodiac.${key}`),
    ...(avatarUrl === undefined ? {} : { avatarUrl })
  }
}
