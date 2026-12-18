/**
 * Narwhal 节假日与交易所休市：**一个源、两类数据、一张按天的表**（R47 技术方案 §3/§4）。
 *
 * 实测（2026-11-25，`NARWHAL` 密钥）：`/v1/calendars/holidays/USA/2026` 返回 11 条联邦假日
 * （耶稣受难日不在里面），`/v1/calendars/exchanges/XNYS/closures?year=2026` 返回 12 条
 * （10 条 `full` + 2 条 `early_close`，且**源自己给了 `closes_at:"13:00"`**）。
 *
 * 这里只放「口径」——哪个国家、哪个交易所、四个 `note_kind` 怎么从源值映射、源没给时刻时
 * 兜底用几点的**唯一一份**。调用点不许自己写 `'13:00'`、也不许自己拼 URL。
 */
export const narwhalHolidaysPolicy = Object.freeze({
  /** 与三张注册表同族前缀（技术方案 §3.1）：短名 `narwhal-holidays` 会让一致性审计开例外。 */
  sourceId: 'macro-calendar-narwhal-holidays',
  providerId: 'narwhal',
  baseUrl: 'https://api.narwhalapi.com',
  holidaysPath: '/v1/calendars/holidays',
  exchangesPath: '/v1/calendars/exchanges',
  /**
   * 第一批只做美国（PRD §2①）：`USA` 是**联邦雇员假日**（不含州假日），`XNYS` 是纽约证券交易所。
   * 别的辖区不进表——`EMU` 不是 ISO 国家，Narwhal 给不了，日历里永远不会出现「欧元区假期」。
   */
  country: 'USA',
  exchange: 'XNYS',
  /** 鉴权头：与 Narwhal 日历源同一条密钥、同一种带法（`authorization: Bearer <key>`）。 */
  authScheme: 'Bearer',
  /** 只取这个 scope：`USA` 的响应里 `coverage[0].scope` 就是它（实测）。 */
  countryScope: 'federal_government',
  /** `scope` 的闭集（openapi 枚举，实测 8 值）。闭集外的值丢弃并计数，不猜。 */
  holidayScopes: ['national_public', 'regional_public', 'bank', 'federal_government',
    'central_government', 'collective_leave', 'public_sector', 'private_sector'] as readonly string[],
  /** 源给的 `day_type` 闭集。闭集外丢弃并计数——新值绝不能悄悄当成 `full`。 */
  dayTypes: ['full', 'early_close', 'late_open'] as readonly string[],
  /** 判定只认 `confirmed`；`provisional` 存下来但不参与任何判定（技术方案 §2.4）。 */
  statuses: ['confirmed', 'provisional'] as readonly string[],
  /**
   * 源没给时刻时的兜底（**唯一一份**）：XNYS 常规 16:00、半日市 13:00 收盘。
   * 实测 2026 两条半日市都带 `closes_at`，所以这条只剩兜底位，且只在 `confirmed` 行上用。
   */
  sessionTimesLocal: Object.freeze({ regularOpen: '09:30', regularClose: '16:00', earlyClose: '13:00' })
})

/** 联邦假日请求地址：`{country}` 必须三位 ISO 码（两位会 400）。 */
export function narwhalHolidaysUrl(country: string = narwhalHolidaysPolicy.country, year: number): string {
  const policy = narwhalHolidaysPolicy
  return `${policy.baseUrl}${policy.holidaysPath}/${encodeURIComponent(country)}/${year}`
}

/** 交易所休市请求地址：`/exchanges/{mic}/closures?year={year}`。 */
export function narwhalExchangeClosuresUrl(mic: string = narwhalHolidaysPolicy.exchange, year: number): string {
  const policy = narwhalHolidaysPolicy
  return `${policy.baseUrl}${policy.exchangesPath}/${encodeURIComponent(mic)}/closures?year=${year}`
}
