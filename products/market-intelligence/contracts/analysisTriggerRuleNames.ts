/**
 * 触发句里用到的**规则名表**与兜底句：**家在 contracts**（2026-12-10）。
 *
 * 为什么搬：推送正文在生成记录时要算那一句（`triggerLine`），而 service 不能 import 渲染层大文案表；
 * 三面（详情/时间轴/推送）必须查同一份名字。`productText` 那侧是**同一对象的 re-export**，
 * 键不变、`keyParity` 照旧。
 *
 * 只搬名字表，**不改老句子的形状**：非子鼠规则仍按「规则名 + 数据日 + 读数」那句读。
 */
export const triggerRuleNames = Object.freeze({
  'zh-CN': Object.freeze({
    rule: Object.freeze({
              'etf-flow-anomaly': 'ETF 净流异常', 'funding-sign-flip': '费率符号反转', 'macro-surprise': '日历发布偏离',
              'oi-liquidation-proxy': '持仓骤降（强平嫌疑）', 'oi-short-liquidation-proxy': '空头强平嫌疑',
              'stablecoin-daily-jump': '稳定币单日跳变', 'stablecoin-direction-flip': '稳定币流向翻转',
              'stablecoin-flow-7d': '稳定币 7 日净流', 'stablecoin-daily-arrival': '稳定币新数据日到货', 'strong-story': '强新闻', 'release-initial': '发布首份解读',
              'release-review': '发布复盘', 'move': '15 分钟急动', 'breakout': '区间突破', 'flip': '方向翻面'
}),
    ruleUnnamed: '规则未记录'
  }),
  'en-US': Object.freeze({
    rule: Object.freeze({
              'etf-flow-anomaly': 'ETF flow anomaly', 'funding-sign-flip': 'Funding rate sign flip', 'macro-surprise': 'Calendar release surprise',
              'oi-liquidation-proxy': 'Open interest slide (liquidation proxy)', 'oi-short-liquidation-proxy': 'Short liquidation proxy',
              'stablecoin-daily-jump': 'Stablecoin one-day jump', 'stablecoin-direction-flip': 'Stablecoin flow reversal',
              'stablecoin-flow-7d': 'Stablecoin 7-day net flow', 'stablecoin-daily-arrival': 'Stablecoin data-day arrival', 'strong-story': 'Strong news story', 'release-initial': 'Release first read',
              'release-review': 'Release review', 'move': '15-minute move', 'breakout': 'Range breakout', 'flip': 'Reading flip'
}),
    ruleUnnamed: 'Rule not recorded'
  })
} as const)

export type TriggerRuleNames = (typeof triggerRuleNames)['zh-CN']
