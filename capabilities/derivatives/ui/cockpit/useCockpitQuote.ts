import { useCrossAssetObservation, type CrossAssetObservationClient } from '@capabilities/market-watch/ui'

/**
 * 没有客户端时的占位：`enabled: false` 之下 hook 一次都不会调用它。
 * 形状由 market-watch 的公共类型决定；真正的客户端（产品 shared/ipc）由挂载处构造并注入。
 */
const unavailableCall = async (): Promise<never> => { throw new Error('cockpit-quote-client-unavailable') }
const NO_CLIENT: CrossAssetObservationClient = {
  acquire: unavailableCall,
  renew: unavailableCall,
  release: unavailableCall,
  refresh: unavailableCall,
  query: unavailableCall,
  getSourceConfiguration: unavailableCall,
  testInterface: unavailableCall,
  cancelInterfaceTest: unavailableCall
}

/**
 * 驾驶舱的**实时现价**：与子鼠卡（市场状态）同一份行情。
 *
 * 用户 2026-12-09：卡面现价跑在 49,214，而子鼠卡是实时的 50,649.9——卡面用的是清算快照的
 * `lastPrice`（每 4 小时一轮采集，最多差 5 小时）。现价只许有一条来源，所以这里直接复用
 * 子鼠那张卡自己的读法：`useCrossAssetObservation(...).snapshot.quotes[asset].price`，
 * 不新开请求、不新写轮询（同一个 hook，1 秒一拍，租约与它共用同一个后台流）。
 *
 * 没读到就返回 `undefined`：OBS 少一段、中表与本尺写未接——不拿旧价冒充实时价。
 * `stale` 与 `live` 一样用（与子鼠卡一致：那是「上一次成功读数」，不是别的数）。
 */
export function useCockpitQuote(input: Readonly<{
  /** 行情客户端；页面还没放行时不给，这里一次请求都不发。 */
  client?: CrossAssetObservationClient
  enabled?: boolean
  asset: 'btc' | 'eth'
}>): Readonly<{ price: number; tradedAtMs: number }> | undefined {
  // hook 必须无条件调用：客户端没就绪时用占位客户端 + `enabled: false`（effect 里直接 return，不碰它）。
  const view = useCrossAssetObservation({
    client: input.client ?? NO_CLIENT,
    enabled: input.enabled !== false && input.client !== undefined
  })
  // 读 `latest` 而不是 `snapshot`：后者跟着面板的曲线窗口走（切到 1H 会先空一拍），
  // 而现价要的是报价本身，不是窗口。2026-12-14 两路合并成一条读之后这一点必须显式写出来。
  const quote = (view.latest ?? view.snapshot)?.quotes?.[input.asset]
  if (quote === undefined || quote.state === 'missing') return undefined
  const price = Number(quote.price)
  return Number.isFinite(price) && price > 0
    ? Object.freeze({ price, tradedAtMs: quote.tradedAtMs })
    : undefined
}
