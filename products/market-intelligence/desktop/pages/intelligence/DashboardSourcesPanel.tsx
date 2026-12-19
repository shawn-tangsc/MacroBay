import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import {
  SourcesSettingsPanel,
  sourcesPanelState,
  type SourceFilter
} from '@capabilities/data-sources/ui'

import { productText } from '../../shared/i18n/productText'
import { useSourcesUiRuntime } from '../../settings/intelligence-sources/sourcesUiRuntime'

export { sourcesPanelState }

/**
 * 配置抽屉「数据源」那两栏的**产品挂载位**（站点级）。
 *
 * 界面与读写组合已归 `capabilities/data-sources/ui/`；产品只保留挂载位置、产品文案与站点配置的
 * 端口实现（`useSourcesUiRuntime`）。源项级设置已归各能力包 `settings/`（S9）。
 */
export function DashboardSourcesPanel(props: {
  onDraftChange?: (dirty: boolean) => void
  initialSourceId?: string
  initialFilter?: SourceFilter
} = {}): React.ReactElement {
  const language = useShellLanguage()
  const text = productText[language].settings.intelligenceSources
  const runtime = useSourcesUiRuntime()
  return <SourcesSettingsPanel
    {...(props.initialFilter === undefined ? {} : { initialFilter: props.initialFilter })}
    {...(props.initialSourceId === undefined ? {} : { initialSourceId: props.initialSourceId })}
    {...(props.onDraftChange === undefined ? {} : { onDraftChange: props.onDraftChange })}
    pane="sources"
    runtime={runtime}
    text={text} />
}
