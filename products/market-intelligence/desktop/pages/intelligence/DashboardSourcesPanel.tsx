import { useMemo } from 'react'

import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import {
  SourcesSettingsPanel,
  sourcesPanelState,
  type BusinessFocus,
  type SourceFilter
} from '@capabilities/data-sources/ui'

import { productText } from '../../shared/i18n/productText'
import { cellEnabledClient } from '../../shared/ipc/cellEnabledClient'
import { useSourcesUiRuntime } from '../../settings/intelligence-sources/sourcesUiRuntime'

export { sourcesPanelState }

/**
 * 配置抽屉「来源与采集」那两栏的**产品挂载位**。
 *
 * 界面与读写组合已归 `capabilities/data-sources/ui/`；产品只保留：
 * 挂载位置、产品文案、市场参数与端口实现（`useSourcesUiRuntime`）、格级开关客户端。
 */
export function DashboardSourcesPanel(props: {
  onDraftChange?: (dirty: boolean) => void
  pane?: 'sources' | 'business'
  initialSourceId?: string
  onOpenSourceConfig?: (sourceId: string) => void
  onOpenProcessingSettings?: () => void
  initialBusinessPosition?: BusinessFocus
  initialFilter?: SourceFilter
} = {}): React.ReactElement {
  const language = useShellLanguage()
  const text = productText[language].settings.intelligenceSources
  const runtime = useSourcesUiRuntime()
  const cellEnabledIo = useMemo(() => ({
    read: () => cellEnabledClient.read(),
    write: (cellId: string, enabled: boolean) => cellEnabledClient.write(cellId, enabled),
    writeSelection: (cellId: string, sourceId: string | null) => cellEnabledClient.writeSelection(cellId, sourceId)
  }), [])
  return <SourcesSettingsPanel
    {...props}
    cellEnabledIo={cellEnabledIo}
    runtime={runtime}
    text={text} />
}
