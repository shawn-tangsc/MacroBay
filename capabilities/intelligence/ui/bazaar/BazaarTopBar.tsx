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
  /** 仅页面形态传：在状态药丸右侧渲染平台设置齿轮；殿里抽屉不传、不渲染。 */
  onOpenSettings?: () => void
  /** 真实存在 pending+running 的舆情分析时才显示「{who} · 正在分析」药丸；否则不渲染。 */
  running?: boolean
  /** 当前 running 新闻的实际作者（按角色表顺序去重、读者语言分隔）；作者未知传空串，只显示通用状态词。 */
  runningWho?: string
}>

/** 顶栏（设计 `.top`）：品牌 + 真实 running 药丸（实际作者；无 running 不渲染）；页面形态可选设置齿轮。 */
export function BazaarTopBar(props: BazaarTopBarProps): ReactElement {
  const { resolveText: t, as = 'header', brandHeading = 'h1', onOpenSettings, running = false, runningWho = '' } = props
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
        {running ? (
          <div className="pill live">
            {runningWho.trim() === ''
              ? t(bazaarKey('analysisState.label.running'))
              : t(bazaarKey('pill.running'), { who: runningWho })}
          </div>
        ) : null}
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
