import type { ReactElement } from 'react'
import { Settings } from 'lucide-react'

import { IconButton } from '@platform/ui/components/icon-button'

import monkeyOrb from './assets/monkey-orb.png'
import { BAZAAR_NEWS_SOURCE_COUNT, bazaarKey, type BazaarResolveText } from './bazaarModel'

export type BazaarTopBarProps = Readonly<{
  resolveText: BazaarResolveText
  /** 宿主需要避免嵌套 `<header>` 时用 `div`；默认 header。 */
  as?: 'header' | 'div'
  /** 抽屉里的平台标题已是 h2：品牌标题降为非 heading（视觉不变）；页面保留 h1。 */
  brandHeading?: 'h1' | 'div'
  /** 仅页面形态传：在 BUSY 药丸右侧渲染平台设置齿轮；殿里抽屉不传、不渲染。 */
  onOpenSettings?: () => void
}>

/** 顶栏（设计 `.top`）：品牌 + 状态一枚（BUSY · 班组在动）；页面形态可选设置齿轮。 */
export function BazaarTopBar(props: BazaarTopBarProps): ReactElement {
  const { resolveText: t, as = 'header', brandHeading = 'h1', onOpenSettings } = props
  const Tag = as
  const BrandTitle = brandHeading
  return (
    <Tag className="top">
      <div className="brand">
        <img className="mark" src={monkeyOrb} alt="" aria-hidden="true" />
        <div>
          <BrandTitle className="brand-title">{t(bazaarKey('brand.title'))} <em>{t(bazaarKey('brand.badge'))}</em></BrandTitle>
          <div className="sub">{t(bazaarKey('brand.sub'), { count: BAZAAR_NEWS_SOURCE_COUNT })}</div>
        </div>
      </div>
      <div className="pills">
        <div className="pill live">{t(bazaarKey('pill.busy'))}</div>
        {onOpenSettings === undefined ? null : (
          <IconButton
            ariaLabelKey={bazaarKey('settings.open')}
            tooltipKey={bazaarKey('settings.open')}
            icon={Settings}
            size="sm"
            variant="plain"
            resolveText={t}
            onSelect={() => { onOpenSettings() }}
          />
        )}
      </div>
    </Tag>
  )
}
