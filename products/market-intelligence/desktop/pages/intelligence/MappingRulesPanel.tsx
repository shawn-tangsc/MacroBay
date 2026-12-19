import type { ComponentProps, ReactElement } from 'react'

import { MappingRulesPanel as PackageMappingRulesPanel } from '@capabilities/macro-research/ui'
import { MetricNameText } from '../../shared/MetricNameText'
import { marketCalendarClient } from '../../shared/ipc/marketCalendarClient'

/**
 * 搬迁适配壳（桌面残留 UI 批）：本体在 `capabilities/macro-research/ui/mapping-rules/`；
 * IPC 客户端与名称列组件留产品，挂载位在这里注入；调用方签名不变。
 */
export function MappingRulesPanel(props: Omit<ComponentProps<typeof PackageMappingRulesPanel>, 'client' | 'nameText'>): ReactElement {
  return <PackageMappingRulesPanel {...props} client={marketCalendarClient} nameText={MetricNameText} />
}
