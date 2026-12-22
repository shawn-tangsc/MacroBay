import type { ReactNode } from 'react'

import { useDerivativesText } from '../../../i18n'

/** 面板头：发光球 + 标题，右侧可带口径 meta 或动作（窗口分段/清算层开关）。 */
export function DogDetailPanelHead({ title, meta, action }: Readonly<{
  title: string
  meta?: string
  action?: ReactNode
}>): React.JSX.Element {
  const { resolve } = useDerivativesText()
  return (
    <div className="panel-h">
      <h2>
        <span className="lights" data-light="green" title={resolve('positioning.states.neutral')} aria-hidden="true">
          <i className="glow green"><b /></i>
        </span>
        {title}
      </h2>
      {meta === undefined ? null : <div className="meta">{meta}</div>}
      {action}
    </div>
  )
}
