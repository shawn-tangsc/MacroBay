import { getBypassEmbedComposition } from '@platform/desktop/main/composition/bypassEmbed'
import type { DshInvocationPort } from '@platform/ai/agent/frameworks/dsh/dshInvocationPort'
import { resolveDshBriefRuntime } from '@platform/ai/agent/frameworks/dsh/dshProcessAccess'

/**
 * 按角色键取 DSH 运行时（用户 2026-12-06：分析按模块拆到生肖 bot）。
 *
 * 与日报同一条取法：**先问旁路装配**（它拿着 `bypassEmbedProcess` 的地址、按需拉起、角色解析），
 * 拿不到再退回平台自己的访问口。两条都没有 → undefined，调用方落具名失败，**不退回本地 agent**。
 */
export async function resolveDshRuntimeForRole(roleKey: string): Promise<Readonly<{ port: DshInvocationPort; botId: string }> | undefined> {
  const composed = getBypassEmbedComposition()?.resolveDshRuntime
  if (composed !== undefined) return (await composed(roleKey).catch(() => undefined)) as never
  return (await resolveDshBriefRuntime({ botRoleKey: roleKey }).catch(() => undefined)) as never
}
