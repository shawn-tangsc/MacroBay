/**
 * 来源连接测试结果（纯形状）：event-watch 的日历 provider 探测与 data-sources 的站点连接测试共用。
 * 三态失败原因都来自传输层或凭据配置，不把「凭据不对」当网络问题。
 */
export type DashboardSourceConnectionFailureCode =
  | 'credential-not-configured'
  | 'transport-unavailable'
  | 'request-timeout'
  | 'response-unavailable'

export type DashboardSourceConnectionResult =
  | Readonly<{ state: 'succeeded' }>
  | Readonly<{ state: 'failed'; failureCode: DashboardSourceConnectionFailureCode }>
