import { useEffect, useState } from 'react'

import type { MacroSeriesReadingsResultDto } from '../../../../contracts/macro/macroSeriesReadingsContracts'
import type { IntelligenceMacroSeriesReadingsClient } from '../../../shared/ipc/intelligenceMacroSeriesReadingsClient'
import { capitalLeadGroupsOf, leadWindowDays, type CapitalLeadGroups, type LeadInput } from './capitalLeadReadings'

/** 这五题是卡上那一块要的；TGA 2026-12-13 起走 DTS 日频，序列键与行键同名 `tga`。 */
/** 序列键 vs 模型行键：日元那条读口叫 `usd-jpy-official`（盘中 15 分钟 bar 用 `usd-jpy`）。 */
export const leadSeries = [['credit-spread-hy', 'credit-spread-hy'], ['credit-spread-ig', 'credit-spread-ig'], ['reverse-repo', 'reverse-repo'], ['tga', 'tga'], ['usd-jpy-official', 'usd-jpy']] as const

/**
 * 「外部资金条件」的取数（用户 2026-12-13 方案 C）：五条日频序列各取 90 天。
 *
 * 一个请求失败不影响别的行：每条序列各有一份三态结果，模型按「未接入 / 没读到 / 没有读数」
 * 分开画。整块返回 `undefined` 只在「这一格没启用 / 没有客户端」时发生——那种情况整块不画。
 */
export function useCapitalLeadReadings(input: Readonly<{
  client?: IntelligenceMacroSeriesReadingsClient
  disabled?: boolean
  reloadKey?: number
}>): CapitalLeadGroups | undefined {
  const [groups, setGroups] = useState<CapitalLeadGroups | undefined>(undefined)
  const { client, disabled, reloadKey } = input

  useEffect(() => {
    if (disabled === true || client === undefined) {
      setGroups(undefined)
      return undefined
    }
    let cancelled = false
    void (async () => {
      const settled = await Promise.all(leadSeries.map(async ([series, rowKey]) => {
        try {
          return [rowKey, await client.recent({ series, limit: leadWindowDays })] as const
        } catch {
          return [rowKey, { state: 'unavailable', series, reasonCode: 'read-failed' } as MacroSeriesReadingsResultDto] as const
        }
      }))
      if (cancelled) return
      setGroups(capitalLeadGroupsOf(Object.fromEntries(settled) as LeadInput))
    })()
    return () => { cancelled = true }
  }, [client, disabled, reloadKey])

  return groups
}
