import { isCanonicalTime, isExactRecord } from './marketAnalysisSanitizerPrimitives'

/**
 * 分析设置的形状校验。
 *
 * 只服务设置一个读口：`{ enabled: boolean, updatedAt: canonical time }`，形状不符返回 `undefined`。
 */
export function sanitizeSettings(value: unknown): Readonly<{ enabled: boolean; updatedAt: string }> | undefined {
  if (!isExactRecord(value, ['enabled', 'updatedAt'])) return undefined
  if (typeof value.enabled !== 'boolean' || !isCanonicalTime(value.updatedAt)) return undefined
  return { enabled: value.enabled, updatedAt: value.updatedAt }
}
