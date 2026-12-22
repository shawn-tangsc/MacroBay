import type { ReactNode } from 'react'

import { CardStatusLight, type CardStatusLightTone } from '@platform/ui/components/card-status-light'

/** 面板头：平台通用状态灯（标题前）+ 标题，右侧可带口径 meta 或动作（窗口分段/清算层开关）。 */
export function DogDetailPanelHead({ title, meta, action, tone }: Readonly<{
  title: string
  meta?: string
  action?: ReactNode
  /** 该块数据的真实状态（由 cockpitDrawerTones 统一算，见 DogDetailTone）。 */
  tone: CardStatusLightTone
}>): React.JSX.Element {
  return (
    <div className="panel-h">
      <h2>
        <CardStatusLight tone={tone} />
        {title}
      </h2>
      {meta === undefined ? null : <div className="meta">{meta}</div>}
      {action}
    </div>
  )
}
