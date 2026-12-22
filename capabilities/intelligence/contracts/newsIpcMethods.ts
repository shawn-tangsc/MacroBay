/**
 * intelligence 新闻域 IPC 方法名的能力侧契约（§4.1.10）。
 *
 * 能力包客户端只写方法 id、不写产品 id：实际路由由平台 `invokeRegisteredMethod`
 * 查生成的 `productServiceRoutes` 表完成。
 */
export const NEWS_INTERPRETATION_IPC_METHODS = Object.freeze({
  readNewsInterpretation: 'marketAnalysis.readNewsInterpretation',
  requestNewsInterpretation: 'marketAnalysis.requestNewsInterpretation',
  getSummary: 'marketAnalysis.getSummary'
} as const)

export const NEWS_SENTIMENT_IPC_METHODS = Object.freeze({
  getNewsSentiment: 'intelligence.getNewsSentiment',
  getNewsSentimentItem: 'intelligence.getNewsSentimentItem',
  getNewsSentimentPatrol: 'intelligence.getNewsSentimentPatrol',
  getNewsSentimentSettings: 'intelligence.getNewsSentimentSettings',
  saveNewsSentimentSettings: 'intelligence.saveNewsSentimentSettings',
  rescoreNewsSentiment: 'intelligence.rescoreNewsSentiment',
  rebuildNewsSentiment: 'intelligence.rebuildNewsSentiment'
} as const)
