/**
 * 午马能力的方法名唯一常量（技术设计 §9.2）。
 *
 * 渲染层经 `invokeRegisteredMethod` 调这些名字（能力包不写产品 id）；
 * 产品 `productServiceRoutes` 从能力入口取常量展开；manifest `ipc` 与之一一对应。
 * 声明不跑在实现前面：某个批次的方法随该批次实现同笔加入这里并注册。
 */
export const RETROSPECT_READ_METHODS = Object.freeze({
  getState: 'retrospect.getState',
  getExchangeCatalog: 'retrospect.getExchangeCatalog',
  getEgressIp: 'retrospect.getEgressIp',
  getPortfolioSnapshot: 'retrospect.getPortfolioSnapshot',
  listTrades: 'retrospect.listTrades',
  getTradeDetail: 'retrospect.getTradeDetail'
})

export const RETROSPECT_CONFIG_METHODS = Object.freeze({
  saveConnection: 'retrospect.saveConnection',
  setCredentials: 'retrospect.setCredentials',
  revealCredential: 'retrospect.revealCredential',
  testConnection: 'retrospect.testConnection',
  setConnectionEnabled: 'retrospect.setConnectionEnabled',
  setSyncPolicy: 'retrospect.setSyncPolicy',
  setTradeSyncEnabled: 'retrospect.setTradeSyncEnabled',
  refreshSnapshot: 'retrospect.refreshSnapshot',
  resyncTrades: 'retrospect.resyncTrades',
  clearCredentials: 'retrospect.clearCredentials'
})

/** B1 已实现并注册的全部 IPC 方法（读 + 配置命令）。 */
export const RETROSPECT_B1_METHODS = Object.freeze([
  RETROSPECT_READ_METHODS.getState,
  RETROSPECT_READ_METHODS.getExchangeCatalog,
  RETROSPECT_READ_METHODS.getEgressIp,
  RETROSPECT_READ_METHODS.getPortfolioSnapshot,
  RETROSPECT_READ_METHODS.listTrades,
  RETROSPECT_READ_METHODS.getTradeDetail,
  RETROSPECT_CONFIG_METHODS.saveConnection,
  RETROSPECT_CONFIG_METHODS.setCredentials,
  RETROSPECT_CONFIG_METHODS.revealCredential,
  RETROSPECT_CONFIG_METHODS.testConnection,
  RETROSPECT_CONFIG_METHODS.setConnectionEnabled,
  RETROSPECT_CONFIG_METHODS.setSyncPolicy,
  RETROSPECT_CONFIG_METHODS.setTradeSyncEnabled,
  RETROSPECT_CONFIG_METHODS.refreshSnapshot,
  RETROSPECT_CONFIG_METHODS.resyncTrades,
  RETROSPECT_CONFIG_METHODS.clearCredentials
] as const)

export type RetrospectReadMethod = (typeof RETROSPECT_READ_METHODS)[keyof typeof RETROSPECT_READ_METHODS]
export type RetrospectConfigMethod = (typeof RETROSPECT_CONFIG_METHODS)[keyof typeof RETROSPECT_CONFIG_METHODS]
export type RetrospectMethod = RetrospectReadMethod | RetrospectConfigMethod
