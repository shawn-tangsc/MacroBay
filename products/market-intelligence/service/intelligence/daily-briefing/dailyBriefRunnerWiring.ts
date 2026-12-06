import { resolveDshBriefRuntime } from '@platform/desktop/main/dsh/dshProcessAccess'

import type { DailyBriefAgentRunner } from './dailyBriefAgentRunner'
import { createDshBriefRunner } from './dailyBriefDshRunner'

/**
 * 日报生成用的 runner：走 DSH 卯兔会话（用户 2026-12-06：换调用点，不加开关，回退靠 revert）。
 *
 * 端口与 bot id 由平台模块自己解析（按需拉起 DSH），**不 import composition**；
 * 拿不到运行时就是 `dsh-unavailable` 具名失败，不静默退回旧链路。
 */
export function createDailyBriefRunnerForRuntime(): DailyBriefAgentRunner {
  return createDshBriefRunner({
    resolveRuntime: () => resolveDshBriefRuntime({ botRoleKey: 'zodiac-rabbit' }),
    timeoutMs: 600_000
  })
}
