import type { IntelligenceSourceProfile } from '../schema/intelligenceSource'

/** 启动恢复只处理「存过 profile 的源」，同一个 sourceId 只恢复一次。 */
export const intelligenceSourceStartupRecoveryPolicy = {
  distinctSourceIds(profiles: readonly IntelligenceSourceProfile[]): string[] {
    return [...new Set(profiles.map((profile) => profile.sourceId))]
  }
} as const

/** 一个源恢复失败不能拖住邻居，也不能把失败细节抛到启动链上。 */
export const startupRecoveryFailureIsolationPolicy = {
  async recoverSource(operation: () => Promise<void>): Promise<void> {
    try {
      await operation()
    } catch {
      // One source cannot block its neighbors or expose its failure details.
    }
  }
} as const