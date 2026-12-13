import { useEffect, useState } from 'react'

import type { MacroSeriesReadingsResultDto } from '../../../../contracts/macro/macroSeriesReadingsContracts'
import type { IntelligenceMacroSeriesReadingsClient } from '../../../shared/ipc/intelligenceMacroSeriesReadingsClient'
import { capitalLeadGroupsOf, leadWindowDays, type CapitalLeadGroups, type LeadInput } from './capitalLeadReadings'

/** 这四题是卡上那一块要的；TGA 还没接入，连请求都不发（未接入 ≠ 没读到）。 */
const leadSeries = ['credit-spread-hy', 'credit-spread-ig', 'reverse-repo', 'usd-jpy'] as const

/**
 * 「外部资金条件」的取数（用户 2026-12-13 方案 C）：四条日频序列各取 90 天。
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
      const settled = await Promise.all(leadSeries.map(async (series) => {
        try {
          return [series, await client.recent({ series, limit: leadWindowDays })] as const
        } catch {
          return [series, { state: 'unavailable', series, reasonCode: 'read-failed' } as MacroSeriesReadingsResultDto] as const
        }
      }))
      if (cancelled) return
      setGroups(capitalLeadGroupsOf(Object.fromEntries(settled) as LeadInput))
    })()
    return () => { cancelled = true }
  }, [client, disabled, reloadKey])

  return groups
}
