/**
 * 「测试群能力」的接线胶水（2026-12-12）：把房间客户端 + 成员来源拼成自测。
 *
 * 单独成文件是因为组合根（`composition/bypassEmbed.ts`）贴着体积门禁，
 * 这里只做拼接、不含逻辑：成员从宿主 state 读，读不到就返回空（自测会如实报「成员不足」）。
 */
import { createHostRoomClient } from './bypassEmbedHostRooms'
import { runGroupSelfTest, type GroupSelfTestResult } from './bypassEmbedGroupSelfTest'
import { selfTestMemberSelector } from './bypassEmbedSelfTestMemberPolicy'
import { selfTestMembersOf } from './bypassEmbedSelfTestMembers'

export function createGroupSelfTestRunner(deps: Readonly<{
  /** 与日报/频道共用同一个按需拉起；这里只把它翻成客户端要的形状。 */
  ensureRunning: () => Promise<{ state: string; url?: string }>
  fetchImpl: typeof fetch
}>): () => Promise<GroupSelfTestResult> {
  const client = createHostRoomClient({
    ensureChild: async () => {
      const outcome = await deps.ensureRunning()
      if (outcome.state === 'ready' && outcome.url !== undefined) return { ok: true, url: outcome.url }
      return { ok: false, detail: outcome.state === 'not-ready' ? 'dsh-not-ready' : 'dsh-unavailable' }
    },
    fetchImpl: deps.fetchImpl
  })
  return async () => await runGroupSelfTest({
    client,
    members: async () => {
      const state = await client.readState()
      if (!state.ok) return { error: '成员读不到（宿主 state 不可读）' }
      /**
       * 能不能当成员由产品侧判（enabled + 最近没有 running 行）；
       * 没注册选择位就报「挑不到」——不退回「任意两只」，那正是午马/亥猪那次的错。
       */
      const selector = selfTestMemberSelector()
      if (selector === undefined) return { error: '没有空闲的已启用角色（成员选择位未注册）' }
      const picked = selfTestMembersOf(state.value, { select: selector })
      return picked.ok ? picked.members : { error: picked.detail }
    }
  })
}
