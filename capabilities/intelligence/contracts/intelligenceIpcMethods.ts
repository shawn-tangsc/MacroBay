/**
 * intelligence 能力自己注册的 IPC 通道名（§4.1.20.6 / §4.1.19：manifest `ipc[].channel` 的唯一来源）。
 *
 * 值沿用迁移期产品命名空间（`intelligence.*`），与产品 `contracts/` 的路由封版清单逐字一致；
 * 产品壳删除后，这份常量就是渠道名的真源。能力包不得写死产品 id，所以这里只有通道名，
 * 注册时 `productId` 由平台统一端口注入。
 */
export const INTELLIGENCE_IPC_CHANNELS = Object.freeze({
  getTimeline: 'intelligence.getTimeline',
  getMonitoringScope: 'intelligence.getMonitoringScope',
  ingestEvent: 'intelligence.ingestEvent',
  getWorkspaceState: 'intelligence.getWorkspaceState',
  getWorkspaceTimeline: 'intelligence.getWorkspaceTimeline',
  getSentimentAggregates: 'intelligence.getSentimentAggregates',
  getNewsSentiment: 'intelligence.getNewsSentiment',
  getNewsSentimentPatrol: 'intelligence.getNewsSentimentPatrol',
  getNewsSentimentItem: 'intelligence.getNewsSentimentItem',
  getNewsSentimentSettings: 'intelligence.getNewsSentimentSettings',
  rebuildNewsSentiment: 'intelligence.rebuildNewsSentiment',
  rescoreNewsSentiment: 'intelligence.rescoreNewsSentiment',
  saveNewsSentimentSettings: 'intelligence.saveNewsSentimentSettings',
  getNewsInterestProfile: 'intelligence.getNewsInterestProfile',
  saveNewsInterestProfile: 'intelligence.saveNewsInterestProfile',
  getDetail: 'intelligence.getDetail',
  getOperationsHealth: 'intelligence.getOperationsHealth',
  retryItemAssessment: 'intelligence.retryItemAssessment',
  querySentimentSnapshot: 'intelligence.querySentimentSnapshot',
  querySentimentSeries: 'intelligence.querySentimentSeries',
  queryRelatedEvents: 'intelligence.queryRelatedEvents',
  queryImpactTimeline: 'intelligence.queryImpactTimeline',
  getSourceHealth: 'intelligence.getSourceHealth',
  getEvidenceExcerpt: 'intelligence.getEvidenceExcerpt',
  getSquareHotTopicsBoard: 'intelligence.getSquareHotTopicsBoard',
  getBloggerFeed: 'intelligence.getBloggerFeed',
  getMonkeySquadStatus: 'intelligence.getMonkeySquadStatus',
  getXBloggerWhitelist: 'intelligence.getXBloggerWhitelist',
  resolveXBloggerAccount: 'intelligence.resolveXBloggerAccount',
  saveXBloggerWhitelist: 'intelligence.saveXBloggerWhitelist'
} as const)

export type IntelligenceIpcChannel = (typeof INTELLIGENCE_IPC_CHANNELS)[keyof typeof INTELLIGENCE_IPC_CHANNELS]
