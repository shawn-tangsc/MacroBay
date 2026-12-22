/**
 * 壳殿对外的唯一入口组件（B2b）：由壳在 `ProductContributionHost` 里注入 `HallOutletProvider`，
 * 产品页面只放 `<HallOutlet resolveText>`，不 import 壳、不 import 产品。
 */
import type { ReactElement } from 'react'

import type { AgentHallResolveText } from '@platform/agent-hall/desktop/HallOutlet'

import { AgentHallContainer } from './AgentHallContainer'

export function AgentHallForOutlet(props: Readonly<{ resolveText: AgentHallResolveText }>): ReactElement {
  return <AgentHallContainer resolveText={props.resolveText} />
}
