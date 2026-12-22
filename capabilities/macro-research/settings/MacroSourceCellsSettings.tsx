import type { ReactElement } from 'react'

import { InlineNotice } from '@platform/ui/components/inline-notice'
import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'

import type { DashboardCellShape } from '@capabilities/data-sources'
import { cellGroupsOf, cellRow } from '@capabilities/data-sources/ui'

import { useMacroResearchText } from '../i18n'
import {
  MACRO_SOURCE_CELL_GROUPS,
  MACRO_SOURCE_CELL_SOURCE,
  macroSourceCellIdOf,
  macroSourceCellsOf
} from './macroSourceCellsModel'
import { MACRO_RESEARCH_SOURCE_ROWS } from './macroResearchSourceRows'
import { useMacroResearchSettingsData } from './useMacroResearchSettingsData'

/**
 * macro-research 的源项格配置（S7）：policy-path 的「利率」格 + quotes 的「美债 10 年期」格。
 *
 * 内容与旧屏「采集与数据 → 看板」里那两格逐项等价：同一组格键（`policy-path:probability` /
 * `quotes:ust10y`）、同一份源名、同一套行（`cellRow` + 频率行），开关与频率写入走同一组方法与 payload。
 * 旧屏这一轮不切换、不改；新形态经设置中心（settings-hub）发现 manifest 的 `settings` 声明后挂载。
 */
export type MacroSourceCellsSettingsProps = Readonly<{
  /** 设置中心壳的统一回调；本屏是即时保存（无草稿），不上报脏态。 */
  onState?: (state: Readonly<{ dirty: boolean }>) => void
  /** 源未开启时那一行「打开该源配置」的跳转；不提供就不画成可点（不造假控件）。 */
  onOpenSourceConfig?: (sourceId: string) => void
}>

export function MacroSourceCellsSettings(props: MacroSourceCellsSettingsProps): ReactElement {
  const { resolve: t } = useMacroResearchText()
  const timeZone = useShellTimeZone()
  const data = useMacroResearchSettingsData()

  const sourceNameOf = (sourceId: string): string | undefined => {
    const key = `macroResearch.settings.sourceNames.${sourceId}`
    const value = t(key)
    return value === key ? undefined : value
  }
  const enabledOf = (cellId: string): boolean => data.cellEnabled[cellId] ?? true

  if (data.phase === 'loading') {
    return <div className="intelligence-detail-scroll">
      <div className="business-settings__content">
        <LoadingState fill label={t('macroResearch.settings.loading')} />
      </div>
    </div>
  }
  if (data.phase === 'error') {
    return <StateView
      action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: data.reload }}
      reasonCode="unreadable"
      size="md"
      state="error" />
  }

  return <>
    {data.saveFailure
      ? <InlineNotice
        action={{ labelKey: 'settings.intelligenceSources.saveFailureRetry', onSelect: data.retrySave }}
        resolveText={t}
        tone="danger">{t('settings.intelligenceSources.saveFailed')}</InlineNotice>
      : null}
    <div className="intelligence-detail-scroll">
      <div className="business-settings__content" data-business-content="dashboard">
        <div className="business-module-grid">
          {MACRO_SOURCE_CELL_GROUPS.map((group) => {
            const cells: readonly DashboardCellShape[] = macroSourceCellsOf(group, t)
            const cellGroups = cellGroupsOf(cells)
            const span = Math.min(
              cellGroups.reduce((sum, cellGroup) => sum + Math.min(cellGroup.cells.length, 3), 0),
              3
            )
            return <section
              className="business-card"
              data-business-card={group.id}
              key={group.id}
              style={{ ['--module-span' as string]: span }}>
              <div className="business-card__title">{t(group.titleKey)}</div>
              <div className="business-cell-grid">
                {cellGroups.map((cellGroup) => <div
                  className="business-cell"
                  data-business-cell-card={cellGroup.key}
                  data-cell-thin={cellGroup.cells.every((cell) =>
                    enabledOf(macroSourceCellIdOf(group.id, cell)) === false
                  ) ? 'true' : 'false'}
                  key={cellGroup.key}
                  style={{ ['--cell-span' as string]: Math.min(cellGroup.cells.length, span) }}>
                  <div className="business-cell__title">{cellGroup.label}</div>
                  <div
                    className="business-cell__items"
                    style={{ ['--cell-items' as string]: Math.min(cellGroup.cells.length, span) }}>
                    {cellGroup.cells.map((cell) => {
                      const cellId = macroSourceCellIdOf(group.id, cell)
                      const sourceId = cell.sourceId
                      const sourceName = sourceNameOf(sourceId)
                      if (sourceName === undefined) return null
                      const sourceEnabled = data.sourceEnabledById.get(sourceId)
                      const preset = data.presets[sourceId]
                      const cadence = data.cadence.bySource[sourceId]
                      const siblings = cellGroup.cells
                        .filter((other) => other !== cell)
                        .map((other) => macroSourceCellIdOf(group.id, other))
                      return cellRow({
                        cellId,
                        enabled: enabledOf(cellId),
                        label: sourceName,
                        resolveText: t,
                        siblings,
                        sourceId,
                        ...(sourceEnabled === undefined ? {} : { sourceEnabled }),
                        onCellToggle: (id, enabled) =>
                          data.onCellToggle(id, MACRO_SOURCE_CELL_SOURCE[id] ?? sourceId, enabled),
                        ...(props.onOpenSourceConfig === undefined ? {} : { onOpenSourceConfig: props.onOpenSourceConfig }),
                        ...(preset === undefined
                          ? {}
                          : { preset, onPresetChange: (next: string) => data.onPresetChange(sourceId, next) }),
                        ...(data.builtinCadence.has(sourceId) ? { builtinCadence: true } : {}),
                        ...(cadence === undefined ? {} : { cadence }),
                        ...(data.cadence.available === false ? { cadenceUnavailable: true } : {}),
                        timeZone,
                        sourceRows: MACRO_RESEARCH_SOURCE_ROWS
                      })
                    })}
                  </div>
                </div>)}
              </div>
            </section>
          })}
        </div>
      </div>
    </div>
  </>
}
