import type { ReactElement } from 'react'
import { useMemo } from 'react'

import { InlineNotice } from '@platform/ui/components/inline-notice'
import { LoadingState } from '@platform/ui/components/loading'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'

import { cellRow } from '@capabilities/data-sources/ui'

import {
  FUNDS_LEDGER_CAPITAL_MODULE,
  fundsLedgerCapitalCellEnabled,
  fundsLedgerCapitalCellGroups,
  fundsLedgerCapitalCellId,
  fundsLedgerSettingsSourceRows
} from './capitalSourceSettingsModel'
import { resolveFundsLedgerSettingsText } from './fundsLedgerSettingsText'
import { useCapitalSourceSettingsData } from './useCapitalSourceSettingsData'

/**
 * funds-ledger 的 capital 三格（稳定币、ETF、ETF 备用）源项配置（S3）。
 *
 * 内容与旧屏「采集与数据 → 看板 → 资金面」那张卡逐项等价：同一组格键、同一份源名、同一套行
 * （`cellRow` + 频率行），开关与频率写入走同一组方法与 payload。旧屏这一轮不切换、不改；
 * 新形态经设置中心（settings-hub）发现 manifest 的 `settings` 声明后挂载。
 *
 * 组件只遍历本包自己的格定义与文案表，不 import 产品、不碰 `node:*`、不引包根 `index.ts`。
 */
export type CapitalSourceSettingsProps = Readonly<{
  /** 设置中心壳的保存/脏状态上报位（本体是立即写，不产生脏状态）。 */
  onState?: (state: Readonly<{ dirty: boolean; saving?: boolean; failure?: string; save?: () => void }>) => void
  /** 源未开启时那一行「打开该源配置」的跳转；不提供就不画成可点（不造假控件）。 */
  onOpenSourceConfig?: (sourceId: string) => void
}>

export function CapitalSourceSettings(props: CapitalSourceSettingsProps): ReactElement {
  const language = useShellLanguage()
  const timeZone = useShellTimeZone()
  const resolveText = useMemo(
    () => (key: string): string => resolveFundsLedgerSettingsText(language, key),
    [language]
  )
  const data = useCapitalSourceSettingsData()
  const groups = useMemo(() => fundsLedgerCapitalCellGroups(), [])
  const span = Math.min(
    groups.reduce((sum, group) => sum + Math.min(group.cells.length, 3), 0),
    3
  )
  const sourceNameOf = (sourceId: string): string | undefined => {
    const key = `fundsLedger.settings.sourceNames.${sourceId}`
    const value = resolveText(key)
    return value === key ? undefined : value
  }

  if (data.phase === 'loading') {
    return <div className="intelligence-detail-scroll">
      <div className="business-settings__content">
        <LoadingState fill label={resolveText('fundsLedger.settings.loading')} />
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
        resolveText={resolveText}
        tone="danger">{resolveText('settings.intelligenceSources.saveFailed')}</InlineNotice>
      : null}
    <div className="intelligence-detail-scroll">
      <div className="business-settings__content" data-business-content={FUNDS_LEDGER_CAPITAL_MODULE.id}>
        <div className="business-module-grid">
          <section
            className="business-card"
            data-business-card={FUNDS_LEDGER_CAPITAL_MODULE.id}
            style={{ ['--module-span' as string]: span }}>
            <div className="business-card__title">{resolveText(FUNDS_LEDGER_CAPITAL_MODULE.titleKey)}</div>
            <div className="business-cell-grid">
              {groups.map((group) => <div
                className="business-cell"
                data-business-cell-card={group.key}
                data-cell-thin={group.cells.every((cell) => {
                  const cellId = fundsLedgerCapitalCellId(cell)
                  return fundsLedgerCapitalCellEnabled(data.cellEnabled[cellId], cell.fallback === true) === false
                }) ? 'true' : 'false'}
                key={group.key}
                style={{ ['--cell-span' as string]: Math.min(group.cells.length, span) }}>
                <div className="business-cell__title">{resolveText(group.labelKey)}</div>
                <div
                  className="business-cell__items"
                  style={{ ['--cell-items' as string]: Math.min(group.cells.length, span) }}>
                  {group.cells.map((cell) => {
                    const label = sourceNameOf(cell.sourceId)
                    /* 名字取不到就不渲染这一行：绝不把源 id 印给读者（与旧屏同一判据）。 */
                    if (label === undefined) return null
                    const cellId = fundsLedgerCapitalCellId(cell)
                    const sourceEnabled = data.isSourceEnabled(cell.sourceId)
                    const preset = data.presets[cell.sourceId]
                    const cadence = data.cadence.bySource[cell.sourceId]
                    return cellRow({
                      cellId,
                      enabled: fundsLedgerCapitalCellEnabled(data.cellEnabled[cellId], cell.fallback === true),
                      label,
                      resolveText,
                      siblings: group.cells
                        .filter((other) => other !== cell)
                        .map((other) => fundsLedgerCapitalCellId(other)),
                      sourceId: cell.sourceId,
                      ...(sourceEnabled === undefined ? {} : { sourceEnabled }),
                      onCellToggle: data.onCellToggle,
                      ...(props.onOpenSourceConfig === undefined ? {} : { onOpenSourceConfig: props.onOpenSourceConfig }),
                      ...(preset === undefined
                        ? {}
                        : { preset, onPresetChange: (next: string) => data.onPresetChange(cell.sourceId, next) }),
                      ...(data.builtinCadence.has(cell.sourceId) ? { builtinCadence: true } : {}),
                      ...(cell.onDemand === true ? { onDemand: true } : {}),
                      ...(cadence === undefined ? {} : { cadence }),
                      ...(data.cadence.available === false ? { cadenceUnavailable: true } : {}),
                      timeZone,
                      sourceRows: fundsLedgerSettingsSourceRows
                    })
                  })}
                </div>
              </div>)}
            </div>
          </section>
        </div>
      </div>
    </div>
  </>
}
