import { IconButton } from '@platform/ui/components/icon-button'
import { IdentityBadge, IdentityBadgeName } from '@platform/ui/components/identity-badge'
import { CardStatusLight } from '@platform/ui/components/card-status-light'
import { Info, Maximize2 } from 'lucide-react'

import { Popover } from '@platform/ui/components/popover'

import { useDerivativesText } from '../../i18n'
import { useDerivativesIdentity } from '../shared/derivativesIdentity'

import './cockpitCard.css'

/**
 * 合约驾驶舱卡骨架（2026-12-08；2026-12-22 只换内容区，骨架不动）。
 *
 * 卡头仍是真 DOM（徽记 → 卡名 → 灯 → ⓘ → 右槽控件 + 打开抽屉入口）；
 * 卡头以下的内容由挂载处交进来（2026-12-22 起是 `PositioningPanel variant="embedded"` 的正文）。
 * 旧的三表盘 SVG / OBS 行 / 费率小图不再挂在这张卡上，只留在抽屉的仪表盘段。
 */
export type CockpitCardProps = Readonly<{
  /** ⓘ 里的口径句（当前内容的口径：持仓名义额与资金费率那段）。 */
  info: string
  /** 卡头右槽的控件（当前是 7天/24小时 tab；与打开抽屉入口并排）。 */
  controls?: React.ReactNode
  /** 卡头以下整块内容区。 */
  children: React.ReactNode
  /** 打开抽屉（右槽那一颗是唯一入口）。 */
  onOpen?: () => void
  /** 卡头警戒灯的状态（闭集，颜色只是提示，读屏靠可访问名）。 */
  tone?: 'ok' | 'warn' | 'bad' | 'muted'
  /** 入口按钮的 ref：抽屉关闭后把焦点还给它。 */
  entryRef?: React.RefObject<HTMLButtonElement | null>
}>

export function CockpitCard(props: CockpitCardProps): React.JSX.Element {
  const { resolve: resolveText, text: copy } = useDerivativesText()
  const identity = useDerivativesIdentity()
  const text = copy.cockpit

  return (
    <div className="mi-cockpit-card" role="group" aria-label={text.title}>
      <div className="mi-cockpit-card__head" data-card-head>
        <IdentityBadge {...identity} glyphOnly />
        <h2 data-card-title-with-zodiac>
          <IdentityBadgeName {...identity} /><span className="mi-card-zodiac__card-name mi-cockpit-card__name">{text.cardName}</span>
        </h2>
        {props.tone === undefined ? null : (
          <span data-card-head-light>
            <CardStatusLight tone={props.tone} />
          </span>
        )}
        <Popover
          content={<span>{props.info}</span>}
          trigger={(triggerProps) => (
            <IconButton
              {...triggerProps}
              ariaLabelKey="cockpit.cardInfoAria"
              icon={Info}
              resolveText={resolveText}
              size="sm"
              variant="plain" />
          )} />
        <span className="mi-cockpit-card__right">
          {props.controls}
          {props.onOpen === undefined ? null : (
            <span className="mi-cockpit-card__open">
              <IconButton
                ariaLabelKey="cockpit.openAria"
                icon={Maximize2}
                onSelect={() => { props.onOpen?.() }}
                ref={props.entryRef}
                resolveText={resolveText}
                size="sm"
              />
            </span>
          )}
        </span>
      </div>
      <div className="mi-cockpit-card__content" data-cockpit-content>
        {props.children}
      </div>
    </div>
  )
}
