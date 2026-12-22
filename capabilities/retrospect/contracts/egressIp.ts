/**
 * 午马出口 IP 诊断读的闭集契约（技术设计 §3.6 / §9.2）。
 *
 * 只用于设置页显示「应用向交易所发请求时对外的 IP」：
 * - 失败原因码不上屏（两语键集与本闭集一一对应）；
 * - 结果不写日志、不落盘、不进连接状态 / 证据包 / 模型输入；
 * - 取不到是正常结果 `unavailable { reason, checkedAt }`，不是异常。
 */
export const EGRESS_IP_FAILURE_CODES = [
  'proxy-error',
  'network-error',
  'timeout',
  'rate-limited',
  'invalid-response'
] as const

export type EgressIpFailureCode = (typeof EGRESS_IP_FAILURE_CODES)[number]

export type EgressIpFamily = 'ipv4' | 'ipv6'

export type EgressIpResult =
  | Readonly<{ state: 'available'; ip: string; family: EgressIpFamily; checkedAt: string }>
  | Readonly<{ state: 'unavailable'; reason: EgressIpFailureCode; checkedAt: string }>
