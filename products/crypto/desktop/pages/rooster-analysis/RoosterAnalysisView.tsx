import type { ReactElement } from 'react'

import type { RoosterRevisionView } from '../../shared/rooster/roosterAnalysis'
import { RoosterCallsSection } from './RoosterCallsSection'
import { RoosterChartsSection } from './RoosterChartsSection'
import { RoosterCrossAssetSection } from './RoosterCrossAssetSection'
import { RoosterIntradaySection } from './RoosterIntradaySection'
import { RoosterMainlineSection } from './RoosterMainlineSection'
import { RoosterRail } from './RoosterRail'
import { RoosterTapeSection } from './RoosterTapeSection'

type ResolveText = (key: string, params?: Readonly<Record<string, string | number>>) => string

export function RoosterAnalysisView({ revision, resolveText }: Readonly<{
  revision: RoosterRevisionView
  resolveText: ResolveText
}>): ReactElement {
  return (
    <div className="rooster-layout">
      <RoosterRail revision={revision} resolveText={resolveText} />
      <div className="rooster-content">
        <RoosterTapeSection tape={revision.tape} resolveText={resolveText} />
        <RoosterCallsSection revision={revision} resolveText={resolveText} />
        <RoosterIntradaySection intraday={revision.intraday} resolveText={resolveText} />
        <RoosterChartsSection charts={revision.charts} resolveText={resolveText} />
        <RoosterCrossAssetSection charts={revision.charts} readings={revision.readings} resolveText={resolveText} />
        <RoosterMainlineSection mainline={revision.mainline} resolveText={resolveText} />
      </div>
    </div>
  )
}
