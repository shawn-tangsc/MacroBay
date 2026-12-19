import type { ComponentProps, ReactElement } from 'react'

import { MappingRulesDialog as PackageMappingRulesDialog } from '@capabilities/macro-research/ui'
import { MetricNameText } from '../../shared/MetricNameText'

export { CODE_TABLE_COLUMN_WIDTHS } from '@capabilities/macro-research/ui'
export type { MappingRulesText } from '@capabilities/macro-research/ui'

/**
 * 搬迁适配壳（桌面残留 UI 批）：本体在 `capabilities/macro-research/ui/mapping-rules/`；
 * 名称列组件 `MetricNameText` 留产品，挂载位在这里注入；调用方签名不变。
 */
export function MappingRulesDialog(props: Omit<ComponentProps<typeof PackageMappingRulesDialog>, 'nameText'>): ReactElement {
  return <PackageMappingRulesDialog {...props} nameText={MetricNameText} />
}
