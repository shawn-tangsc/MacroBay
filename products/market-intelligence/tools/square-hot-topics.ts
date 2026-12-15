/**
 * 币安广场「热门话题」榜单，给应用内 agent 的只读工具。
 *
 * 只读**已落库的那一版**（30 分钟一次采集），不在工具里触发抓取：只读的语义是不改状态，
 * 开浏览器是外部动作；而且 agent 每问一次就抓一次，30 分钟节流就白设了。
 */
export const squareHotTopicsAgentTool = Object.freeze({
  id: 'get_square_hot_topics',
  readOnly: true,
  requiresTemporalBoundary: false,
  handlerId: 'market-intelligence.get-square-hot-topics'
})
