/**
 * 「这次失败要不要算进模型调用失败」的归因。
 *
 * 只认平台**已有的机器码**（`ProviderRuntimeFailurePolicy`）：
 * 鉴权/额度类有各自的事件与处理，重复报会让读者以为「模型坏了」。
 * 不按报错文本猜——文本是给排障看的，不是判据（用户 2026-12-08 定）。
 */
const AUTH_OR_QUOTA_CODES = new Set<string>([
  'provider-account-balance-insufficient',
  'provider-configuration-required'
])

export function isAuthOrQuotaFailure(error: unknown): boolean {
  const code = (error as { code?: unknown } | null | undefined)?.code
  return typeof code === 'string' && AUTH_OR_QUOTA_CODES.has(code)
}
