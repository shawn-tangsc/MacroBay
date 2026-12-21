import type { IntelligenceAgentCapability } from '@platform/ai/product-tools/capabilityTypes'
import { agentRosterInputSchema, agentRosterOutputSchema } from '@platform/ai/product-tools/capabilitySchemas'

const READ_OUTPUT_BYTES = 64 * 1024

/**
 * 名册这一把（2026-12-11）。
 *
 * 为什么单独一支：`capabilityCatalog.ts` 已经在 500 行体积门禁上（留 1 行余量），
 * 把这条塞进去就把文件顶破。这不是第二份目录——同一个类型、同一个数组，
 * `intelligenceAgentCapabilities` 用 `...rosterCapabilities` 展开，
 * 所以「一个能力一个 handler」的编译期对账（`Record<CapabilityId, HandlerFactory>`）照样成立。
 *
 * 它存在的理由：用户真机问「戌狗几岁」，祖师爷答「查不到」——不是边界拦它，
 * 是它手里既没有名册数据、也没有查名册的工具。身份字段已在 `agentRoles` 落成结构化字段，
 * 这个工具只是把它们（以及每个角色能取什么数）以只读方式露出来。
 */
export const rosterCapabilities = [
  {
    id: 'get_agent_roster',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '角色名册', 'en-US': 'Agent roster' },
    description:
      '读取团队名册：每个角色是谁（干支、管哪个模块）、神兽年龄 / 化形年龄 / 身高、是否启用，'
      + '以及它自己能取哪些只读数据（工具名 + 人话标签，标签来自能力目录，不另抄一份）。'
      + '也能回答「谁最懂某一块数据」：看哪个角色的清单里有对应工具即可。'
      + '限制：只读，不建 bot、不改角色、不派活、不触发采集；未启用（如午马、亥猪）照样列出并标 enabled=false，'
      + '写手与小弟没有年龄/身高字段时这些字段直接缺席，不会用 unknown 或 0 顶替；'
      + '目录里查不到的工具不会被编一个标签，而是进 caveats（tool-not-in-catalog:<角色>:<工具>）。',
    inputSchema: agentRosterInputSchema,
    outputSchema: agentRosterOutputSchema,
    handlerId: 'market-intelligence.get-agent-roster',
    timeoutMs: 5_000,
    maxOutputBytes: READ_OUTPUT_BYTES
  }
] as const satisfies readonly IntelligenceAgentCapability[]
