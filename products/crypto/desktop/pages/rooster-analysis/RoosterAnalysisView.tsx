import type { ReactElement } from 'react'

import type { RoosterRevisionView } from '../../shared/rooster/roosterAnalysis'
import { RoosterCallsSection, type RoosterHeroBanner } from './RoosterCallsSection'
import { RoosterChartsSection } from './RoosterChartsSection'
import { RoosterCrossAssetSection } from './RoosterCrossAssetSection'
import { RoosterMainlineSection } from './RoosterMainlineSection'
import { RoosterRail } from './RoosterRail'
import { RoosterTapeSection } from './RoosterTapeSection'

type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

/** 标题栏以下按用户设计稿：左列 rail + 主列 行情带 → 今日定调 → 价格与关键位 → 跨资产走势 → 今天的主线。 */
export function RoosterAnalysisView({ revision, resolveText, banners = [] }: Readonly<{
  revision: RoosterRevisionView
  resolveText: ResolveText
  banners?: readonly RoosterHeroBanner[]
}>): ReactElement {
  return (
    <div className="rooster-analysis">
      <div className="page">
        <div className="layout">
          <RoosterRail revision={revision} resolveText={resolveText} />
          <div className="stack top-stack">
            <RoosterTapeSection tape={revision.tape} resolveText={resolveText} />
            <RoosterCallsSection revision={revision} resolveText={resolveText} banners={banners} />
          </div>
          <div className="stack chart-stack">
            <RoosterChartsSection charts={revision.charts} resolveText={resolveText} />
          </div>
          <div className="stack domain-stack">
            <RoosterCrossAssetSection charts={revision.charts} readings={revision.readings} resolveText={resolveText} />
          </div>
          <div className="stack mainline-stack">
            <RoosterMainlineSection mainline={revision.mainline} resolveText={resolveText} />
          </div>
        </div>
      </div>
    </div>
  )
}
