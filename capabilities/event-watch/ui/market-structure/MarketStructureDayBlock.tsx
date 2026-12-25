import type { ReactElement } from 'react'

import type { MarketStructureImpactCopy } from './marketStructureImpact'

/** 结构日事件详情里的固定解读块；文案由调用方按事件码算好，这里只展示。 */
export function MarketStructureDayBlock({ copy }: Readonly<{ copy: MarketStructureImpactCopy }>): ReactElement {
  return <div className="mk-structure" data-structure-impact={copy.ruleId}>
    <p className="mk-structure__title">{copy.title}</p>
    <p className="mk-structure__line">{copy.line}</p>
  </div>
}
