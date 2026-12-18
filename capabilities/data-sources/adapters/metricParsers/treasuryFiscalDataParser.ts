import type { MacroTreasuryEndpointDefinition } from '../../schema/macroMetricAdapterConfig'
import type { MetricIntelligenceEventDraft } from '../../schema/intelligenceMetricEvent'
import type { IntelligenceSourceConfig } from '../../schema/intelligenceSource'

type TreasuryRow = Record<string, string | number | null | undefined>

type TreasuryPayload = {
  data?: TreasuryRow[]
  meta?: { count?: number }
}

/**
 * 财政部每日报表里 TGA 的两种行名（实测，2026-12-13）。
 *
 * - 2022-04-18 起：`Treasury General Account (TGA) Closing Balance`；
 * - 2021-10-01..2022-04-15：`Treasury General Account (TGA)`，收盘值就在它自己的 close 栏里。
 *
 * 两种都收：窗口跨过 2022 年时历史才完整。别的行（Opening / Deposits / Withdrawals）一律不认，
 * 宁可判「这条报表没有收盘行」，也不拿开盘数或当天存取额冒充收盘余额。
 */
const TGA_CLOSING_ACCOUNTS: ReadonlySet<string> = new Set([
  'Treasury General Account (TGA) Closing Balance',
  'Treasury General Account (TGA)'
])

/** DTS 的金额单位是**百万美元**；落库与对外单位是 USD，换算只在这里做一次。 */
const MILLIONS_TO_USD = 1_000_000

export type TreasuryTgaClose = Readonly<{ recordDate: string; value: number }>

/**
 * 一封报表里所有 TGA 收盘读数（按日期升序，一天一条，单位 USD）。
 *
 * 两个实测形状写进这一处，解析器与历史落库共用：
 *
 * - **收盘行把金额放在 `open_today_bal` 栏**：2022-04-18 起每一行的 `close_today_bal` 都是字符串
 *   `"null"`，收盘行的数值在 `open_today_bal`（例如 2026-12-10：823025 + 301840 − 319324 =
 *   805541，正是收盘行的该栏）。所以先读 `close_today_bal`，不是数字才读 `open_today_bal`，
 *   两个都不是数字就跳过——**不补 0、不插值、不沿用前一天**。
 * - 旧行名（2022-04 之前）的数值本来就在 `close_today_bal`。
 */
export function readTreasuryTgaCloses(payload: unknown): TreasuryTgaClose[] {
  const body = payload as TreasuryPayload
  const rows = (body?.data ?? []).filter((row) => row && typeof row === 'object')
  const byDate = new Map<string, number>()
  for (const row of rows) {
    const accountType = String(row.account_type ?? '').trim()
    if (!TGA_CLOSING_ACCOUNTS.has(accountType)) continue
    const recordDate = String(row.record_date ?? '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(recordDate)) continue
    const millions = readMillions(row)
    if (millions === undefined) continue
    byDate.set(recordDate, millions * MILLIONS_TO_USD)
  }
  return [...byDate.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([recordDate, value]) => ({ recordDate, value }))
}

function readMillions(row: TreasuryRow): number | undefined {
  return toNumber(row.close_today_bal) ?? toNumber(row.open_today_bal)
}

/** `"null"` / 空串是 API 的缺值写法；它们不是 0，`Number('')` 会变 0，所以先挡掉。 */
function toNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (text === '' || text.toLowerCase() === 'null') return undefined
  const numeric = Number(text)
  return Number.isFinite(numeric) ? numeric : undefined
}

export function parseTreasuryFiscalDataPayload(
  payload: unknown,
  config: IntelligenceSourceConfig,
  metricKey?: string
): MetricIntelligenceEventDraft[] {
  const body = payload as TreasuryPayload
  if (!(body?.data ?? []).filter((row) => row && typeof row === 'object').length) {
    throw new Error('treasury-fiscal-data: empty filtered result set')
  }

  const closes = readTreasuryTgaCloses(payload)
  const latest = closes.at(-1)
  const previous = closes.at(-2)
  if (!latest) {
    // 报表有数据、但没有这一条：这是「这条报表没有 TGA 收盘行」，不是「当天余额是 0」。
    throw new Error('treasury-fiscal-data: no TGA closing balance rows')
  }

  const endpoints = (config.adapterConfig as { treasuryEndpoints?: readonly MacroTreasuryEndpointDefinition[] }).treasuryEndpoints ?? []
  const endpointMeta = metricKey ? endpoints.find((row) => row.key === metricKey) : undefined
  const meta =
    endpointMeta ??
    ({
      key: metricKey ?? 'US_TGA_BALANCE',
      metricName: 'Treasury General Account Balance',
      metricKind: 'liquidity',
      comparisonBasis: 'period-change',
      frequency: 'daily',
      unit: 'usd'
    } as const)

  const delta = previous ? latest.value - previous.value : undefined
  return [
    {
      sourceId: config.sourceId,
      metricKey: meta.key,
      metricName: meta.metricName,
      metricKind: meta.metricKind,
      actual: latest.value,
      previous: previous?.value,
      unit: meta.unit,
      period: latest.recordDate,
      releaseTime: `${latest.recordDate}T00:00:00.000Z`,
      comparisonBasis: meta.comparisonBasis,
      surpriseDirection:
        delta === undefined ? 'unknown' : delta > 0 ? 'up' : delta < 0 ? 'down' : 'inline',
      surpriseMagnitude: delta !== undefined ? Math.abs(delta) : undefined,
      rawValueJson: JSON.stringify({
        metricKey: meta.key,
        recordDate: latest.recordDate,
        accountType: 'Treasury General Account (TGA) Closing Balance',
        // DTS 原始单位是百万美元；序列与事件单位是 USD，换算在解析里做一次。
        sourceUnit: 'millions-usd',
        unit: 'usd',
        proxy: true
      })
    }
  ]
}
