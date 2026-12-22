import { invokeRegisteredMethod } from '@platform/desktop/ipc/invokeRegisteredMethod'

import type { OxDivisionMember } from '@capabilities/event-watch/browser'
import { OX_DIVISION_IPC_METHODS, type OxDivisionMembersIpcResult } from '../../contracts/oxDivisionIpc'

/**
 * 「丑牛事业部」成员名单的渲染层读口（**只读**，用户 2026-12-10）。
 *
 * 读不到就抛：`unavailable` 不许被当成空数组——「读取失败」与「还没有小弟」在页面上必须是两句话
 * （用户口径：「没有」与「拿不到」必须分开）。空数组只代表主进程里确实一条都没有。
 *
 * 走平台 `invokeRegisteredMethod`（按方法名查生成路由，能力包不写产品 id）；方法名契约在
 * `contracts/oxDivisionIpc.ts`。渲染层订阅靠一次拉取 + 页面重开：成员状态变了不需要秒级推送
 * （殿的其余部分也是拉取制），所以这里不开新的事件通道。
 */
export function createOxDivisionClient(): Readonly<{ members: () => Promise<readonly OxDivisionMember[]> }> {
  return Object.freeze({
    async members(): Promise<readonly OxDivisionMember[]> {
      const raw = await invokeRegisteredMethod(OX_DIVISION_IPC_METHODS.members, {})
      const result = raw as OxDivisionMembersIpcResult | null
      if (result === null || typeof result !== 'object' || result.state !== 'available') {
        throw new Error(`ox-division-unavailable:${String((result as { reasonCode?: string } | null)?.reasonCode ?? 'unknown')}`)
      }
      return result.members
    }
  })
}

export type OxDivisionClient = ReturnType<typeof createOxDivisionClient>
