import type { ReactElement } from 'react'

import { Segmented } from '@platform/ui/components/segmented'

export type DragonWorkbenchTab = 'now' | 'records'

/** 现在 · 纸面建议 / 纸面记录与复盘：平台分段选择（switch）组件，不再手写 tabs 按钮。 */
export function DragonWorkbenchTabsSwitch({
  value,
  onChange
}: Readonly<{ value: DragonWorkbenchTab; onChange: (next: DragonWorkbenchTab) => void }>): ReactElement {
  return (
    <Segmented
      items={[
        { value: 'now', labelKey: '现在 · 纸面建议' },
        { value: 'records', labelKey: '纸面记录与复盘' }
      ]}
      value={value}
      onChange={(next) => onChange(next === 'records' ? 'records' : 'now')}
      ariaLabelKey="纸面建议与纸面记录切换"
      resolveText={(key) => key}
    />
  )
}
