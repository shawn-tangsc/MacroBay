import type { OxDivisionMember } from '@capabilities/event-watch/browser'
import type { OxDivisionMembersIpcResult } from '../../../contracts/oxDivisionIpc'
import { OX_DIVISION_IPC_METHODS, OX_DIVISION_PRODUCT_ID } from '../../../contracts/oxDivisionIpc'
import type { ProductsInvoke } from './productsInvoke'

/**
 * 「丑牛事业部」成员名单的渲染层读口（**只读**，用户 2026-12-10）。
 *
 * 读不到就抛：`unavailable` 不许被当成空数组——「读取失败」与「还没有小弟」在页面上必须是两句话
 * （用户口径：「没有」与「拿不到」必须分开）。空数组只代表主进程里确实一条都没有。
 *
 * 渲染层订阅靠一次拉取 + 页面重开：成员状态变了不需要秒级推送（殿的其余部分也是拉取制），
 * 所以这里不开新的事件通道。
 */
export function createOxDivisionClient(
  invoke: ProductsInvoke = (productId, method, payload) =>
    window.platform!.products.invoke(productId, method, payload)
): Readonly<{ members: () => Promise<readonly OxDivisionMember[]> }> {
  return Object.freeze({
    async members() {
      const raw = await invoke(OX_DIVISION_PRODUCT_ID, OX_DIVISION_IPC_METHODS.members, {})
      const result = raw as OxDivisionMembersIpcResult | null
      if (result === null || typeof result !== 'object' || result.state !== 'available') {
        throw new Error(`ox-division-unavailable:${String((result as { reasonCode?: string } | null)?.reasonCode ?? 'unknown')}`)
      }
      return result.members
    }
  })
}
