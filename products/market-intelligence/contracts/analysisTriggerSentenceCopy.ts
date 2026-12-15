/**
 * 触发句专用的那一组文案（模板 + 腿名 + 槽位名）：**家在 contracts**（2026-12-10）。
 *
 * 为什么不住在 `productText`：这句话要在**生成记录时**由 service 算一次（三面只印存下的那句），
 * 而 service 不能 import 渲染层的大文案表；`contracts/` 是产品内共享层，两边都能合法 import。
 * `productText` 那边是**同一个对象的 re-export**（键还在、`keyParity` 照旧全绿、查得到），
 * 不是复制一份值——复制就是第二份真相源，`analysisConclusionPushTriggerCopy` 那份搬运表就是这么长出来的。
 */
export const triggerSentenceCopy = Object.freeze({
  'zh-CN': Object.freeze({
              whyNow: '所以现在给你这份分析。',
              rangeBreakHigh: '刚刚 {leg} 冲过了最近三天的最高点：从 {from} 涨到 {to}，涨了 {pct}%。',
              rangeBreakLow: '刚刚 {leg} 跌破了最近三天的最低点：从 {from} 跌到 {to}，跌了 {pct}%。',
              sharpMove: '刚刚 {leg} 15 分钟动了 {pct}%，比平常快得多。',
              flipFromTo: '刚刚几条线的走势从「{from}」变成了「{to}」。',
              flipNow: '现在几条线的走势是「{to}」。',
              flipUnknown: '刚刚几条线换了个样，但哪种组合都对不上。',
              flipGap: '这次没拿到前后是哪两种组合。',
              flip: '几条线的走势从一种组合换成了另一种。',
              noMatch: '几条线的走势凑不成任何已知组合。',
              schedule: '到点了，{slot}开盘。',
              legBtc: 'BTC', legEth: 'ETH', legNasdaq: '纳指', legDxy: '美元', legGold: '黄金',
              slotAsia: '亚洲盘', slotEurope: '欧洲盘', slotUs: '美洲盘'
  }),
  'en-US': Object.freeze({
              whyNow: 'So here is that analysis.',
              rangeBreakHigh: 'just pushed above its highest point of the last three days: from {from} to {to}, up {pct}%.',
              rangeBreakLow: 'just broke below its lowest point of the last three days: from {from} to {to}, down {pct}%.',
              sharpMove: 'moved {pct}% in 15 minutes, much faster than usual.',
              flipFromTo: 'The lines just shifted from “{from}” to “{to}”.',
              flipNow: 'The lines now read as “{to}”.',
              flipUnknown: 'The lines changed shape, but they match no known combination.',
              flipGap: 'The before-and-after combinations were not recorded this time.',
              flip: 'The lines shifted from one combination to another.',
              noMatch: 'The lines do not add up to any known combination.',
              schedule: 'Time to run: the {slot} session is open.',
              legBtc: 'BTC', legEth: 'ETH', legNasdaq: 'the Nasdaq 100', legDxy: 'the dollar', legGold: 'gold',
              slotAsia: 'Asian', slotEurope: 'European', slotUs: 'US'
  })
} as const)

export type TriggerSentenceCopy = (typeof triggerSentenceCopy)['zh-CN']
