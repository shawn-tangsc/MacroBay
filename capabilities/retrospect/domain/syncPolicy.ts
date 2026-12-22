/**
 * 有效同步策略唯一解析（技术设计 §3.2）：调度与 UI 都读它的结果，不在两处各判一次。
 */
import type { SyncPolicy } from '../contracts/states'

export function resolveEffectivePolicy(
  globalDefault: SyncPolicy,
  connectionOverride: SyncPolicy | null
): SyncPolicy {
  return connectionOverride ?? globalDefault
}
