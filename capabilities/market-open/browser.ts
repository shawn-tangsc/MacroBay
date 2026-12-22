/**
 * market-open 的浏览器/纯值入口：只导出不依赖 node 的纯函数与类型。
 *
 * 供其他能力在运行时入口之外引用纯规则，避免为了一个纯函数把整个能力运行时入口拖进模块图。
 */
export {
  slotDedupeDay,
  slotInstantAtOrBefore,
  slotInstantsWithin,
  type SessionSlotInstant
} from './jobs/sessionSlotCoverage'
