import { getBypassEmbedComposition } from '@platform/desktop/main/composition/bypassEmbed'
import { resolveDshBriefRuntime } from '@platform/ai/agent/frameworks/dsh/dshProcessAccess'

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
    resolveRuntime: resolveBriefRuntime,
    timeoutMs: 600_000
  })
}

/**
 * 优先用旁路装配已经备好的运行时（它拿着 `bypassEmbedProcess` 的地址与角色解析）；
 * 装配还没起（或那一版没给）时退回平台自己的访问口。两条都拿不到 → `dsh-unavailable`。
 */
async function resolveBriefRuntime(): Promise<Readonly<{ port: never; botId: string }> | undefined> {
  const composed = getBypassEmbedComposition()?.resolveDshBriefRuntime
  if (composed !== undefined) return (await composed().catch(() => undefined)) as never
  return (await resolveDshBriefRuntime({ botRoleKey: 'zodiac-rabbit' })) as never
}
