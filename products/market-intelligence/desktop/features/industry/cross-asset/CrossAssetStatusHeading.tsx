import { Info } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'
import { IdentityBadge, IdentityBadgeName } from '@platform/ui/components/identity-badge'
import { Popover as FocusPopover } from '@platform/ui/components/popover'

import { cardZodiacIdentityFor } from '../../../pages/intelligence/cardZodiacIdentity'
import { crossAssetTextKeys } from './crossAssetTextKeys'
import type { Text } from './crossAssetStatusRows'

/**
 * 市场状态块的标题行：标题、代理说明的 ⓘ，以及**这一张卡唯一的「补数据」按钮**。
 *
 * 搬出主文件只为控体积（门禁 500 行），行为一字未改；按钮什么时候出现、说什么、
 * 那颗「补数据」按钮**不在这里**：它属于卡右缘（界面设计 2026-12-09 §5：只有右角动作才贴卡右边），
 * 由面板放进最右格。这里只负责「徽记 + 卡名 + ⓘ」，ⓘ 紧跟卡名。
 */
export function CrossAssetStatusHeading({ text, resolveProductText, statusLight }: Readonly<{
  text: Text
  resolveProductText: (key: string) => string
  /** 卡头状态灯（警告灯）：由调用方按行级状态算好 tone 再传进来，组件不认识数据。 */
  statusLight?: React.ReactNode
}>): React.ReactElement {
  // 身份解析仍在产品侧（哪只动物配这个模块由 `analysisPosterBadges` 决定）；画法在平台件里。
  const identity = cardZodiacIdentityFor({ moduleId: 'market-state' }, resolveProductText)
  return <div className="mi-cross-asset__header-left"><div className="mi-cross-asset__header-name" data-card-head><IdentityBadge {...identity} glyphOnly /><h2 data-card-title-with-zodiac><IdentityBadgeName {...identity} /><span className="identity-badge__card-name">{text.statusTitle}</span></h2>
    {/* 灯在徽记与卡名之间（用户 2026-12-09）。DOM 里它写在 h2 之后、靠 order 排到第 2 位：
        读屏先念卡名，再念状态词。 */}
    {statusLight === undefined ? null : <span data-card-head-light>{statusLight}</span>}
    {/* 这段是代理说明，一段话而不是一句：走浮层（多行走浮层），点一下钉住。
        原来它挂在 `Tooltip` 上、`onSelect` 是空的——一段远长于提示上限的话配一颗点了没反应的 ⓘ，
        两处都不对（界面设计 2026-11-07：补充说明要么有真动作，要么不该长成按钮）。
        没改成 dialog：dialog 是给成组的多行读数用的（那张表 8 行分三组），一段话说清的事用浮层就够。 */}
    <FocusPopover labelKey={crossAssetTextKeys.subtitle} resolveText={resolveProductText}
      trigger={(triggerProps) => (
        <IconButton
          ariaLabelKey={crossAssetTextKeys.subtitle}
          expanded={triggerProps.expanded}
          icon={Info}
          onBlur={triggerProps.onBlur}
          onFocus={triggerProps.onFocus}
          onMouseEnter={triggerProps.onMouseEnter}
          onMouseLeave={triggerProps.onMouseLeave}
          onSelect={triggerProps.onSelect}
          resolveText={resolveProductText}
          size="md"
          variant="plain"
        />
      )} /></div>
  </div>
}
