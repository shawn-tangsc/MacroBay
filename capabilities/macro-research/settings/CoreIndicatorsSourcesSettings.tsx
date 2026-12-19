import type { ReactElement } from 'react'
import { useMemo } from 'react'

import { InlineNotice } from '@platform/ui/components/inline-notice'
import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'

import { cellRow } from '@capabilities/data-sources/ui'
import { gateSourceIdByProviderId, MACRO_INDICATOR_GROUPS } from '@capabilities/event-watch/browser'

import { coreIndicatorSourcePreferenceKey } from '../application/coreIndicatorSourcePreferenceKey'
import { metricCatalog } from '../contracts/metricCatalog'
import { useMacroResearchText } from '../i18n'
import { MACRO_RESEARCH_SOURCE_ROWS } from './macroResearchSourceRows'
import { useMacroResearchSettingsData } from './useMacroResearchSettingsData'

/**
 * macro-research 的核心指标屏（S7）：指标 × 源开关、频率读数、去数据源入口。
 *
 * 内容与旧屏「采集与数据 → 核心指标」逐项等价：同一份只读合成索引 `metricCatalog()`、
 * 同一组 `MACRO_INDICATOR_GROUPS`、同一套行（`cellRow` + 频率读数）与同一条偏好键
 * （`<metricKey>|<providerId>`）。读写自持：方法与旧屏同一套（`macroResearchSettingsClient`
 * → 平台 `invokeRegisteredMethod` → 生成路由表），不 import 产品、不写产品 id。
 */
export type CoreIndicatorsSourcesSettingsProps = Readonly<{
  /** 设置中心壳的统一回调；本屏是即时保存（无草稿），不上报脏态。 */
  onState?: (state: Readonly<{ dirty: boolean }>) => void
  /** 源未开启时那一行「打开该源配置」的跳转（宿主接到源配置页）；不提供就不画成可点。 */
  onOpenSourceConfig?: (sourceId: string) => void
}>

export function CoreIndicatorsSourcesSettings(props: CoreIndicatorsSourcesSettingsProps): ReactElement {
  const { resolve: t } = useMacroResearchText()
  const timeZone = useShellTimeZone()
  const data = useMacroResearchSettingsData()
  const catalog = useMemo(() => metricCatalog(), [])

  const gateSourceOf = (providerId: string): string =>
    (gateSourceIdByProviderId as Readonly<Record<string, string>>)[providerId] ?? providerId
  const sourceNameOf = (providerId: string): string | undefined => data.providerNamesBySource[gateSourceOf(providerId)]
  const sourceEnabled = (providerId: string): boolean | undefined => data.sourceEnabledById.get(gateSourceOf(providerId))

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
    <div className="intelligence-detail-scroll" data-core-indicator-sources="true">
      <div className="business-settings__content">
        <h3 className="intelligence-section-title">{t('settings.intelligenceSources.coreIndicators.title')}</h3>
        <div className="business-module-grid" data-core-indicator-groups="true">
          {MACRO_INDICATOR_GROUPS.map((group) => {
            const span = Math.min(
              group.rows.reduce((sum, row) =>
                sum + Math.min(catalog.get(row.metricKey)?.sources.length ?? 0, 3), 0),
              3
            )
            return <section
              className="business-card"
              data-core-indicator-group={group.id}
              key={group.id}
              style={{ ['--module-span' as string]: span }}>
              <div className="business-card__title">
                {t(`settings.intelligenceSources.coreIndicators.groups.${group.titleKey}`)}
              </div>
              <div className="business-cell-grid">
                {group.rows.map((row) => {
                  const metricKey = row.metricKey
                  const name = t(`settings.intelligenceSources.coreIndicators.metricNames.${row.metricNameKey}`)
                  if (name === '') return null
                  const rows = (catalog.get(metricKey)?.sources ?? []).flatMap((source) => {
                    const sourceName = sourceNameOf(source.providerId)
                    return sourceName === undefined ? [] : [{ source, name: sourceName }]
                  })
                  if (rows.length === 0) return null
                  const keyOf = (providerId: string): string => coreIndicatorSourcePreferenceKey(metricKey, providerId)
                  const enabledCount = rows.filter((item) => data.coreDisabled[keyOf(item.source.providerId)] !== true).length
                  const columns = Math.min(rows.length, 3)
                  return <div
                    className="business-cell"
                    data-core-indicator={metricKey}
                    key={metricKey}
                    style={{ ['--cell-span' as string]: columns }}>
                    <div className="business-cell__title">{name}</div>
                    <div className="business-cell__items" style={{ ['--cell-items' as string]: columns }}>
                      {rows.map(({ source, name: rowName }) => {
                        const preferenceKey = keyOf(source.providerId)
                        const sourceId = gateSourceOf(source.providerId)
                        const builtin = data.builtinCadence.has(sourceId)
                        return cellRow({
                          cellId: preferenceKey,
                          enabled: data.coreDisabled[preferenceKey] !== true,
                          label: rowName,
                          siblings: [],
                          sourceId: source.providerId,
                          ...(sourceEnabled(source.providerId) === undefined
                            ? {}
                            : { sourceEnabled: sourceEnabled(source.providerId) }),
                          onCellToggle: (id, enabled) => data.toggleCoreSource(id, enabled),
                          ...(props.onOpenSourceConfig === undefined
                            ? {}
                            : { onOpenSourceConfig: (providerId) => props.onOpenSourceConfig?.(gateSourceOf(providerId)) }),
                          ...(builtin ? { builtinCadence: true } : {}),
                          ...(data.presets[sourceId] === undefined ? {} : { preset: data.presets[sourceId] }),
                          ...(data.cadence.bySource[sourceId] === undefined ? {} : { cadence: data.cadence.bySource[sourceId] }),
                          ...(data.cadence.available === false ? { cadenceUnavailable: true } : {}),
                          resolveText: t,
                          timeZone,
                          sourceRows: MACRO_RESEARCH_SOURCE_ROWS
                        })
                      })}
                      {rows.length > 0 && enabledCount === 0
                        ? <p className="core-indicator-sources__closed">
                          {t('settings.intelligenceSources.coreIndicators.valueSourceAllClosed')}
                        </p>
                        : null}
                    </div>
                  </div>
                })}
              </div>
            </section>
          })}
        </div>
      </div>
    </div>
  </>
}
