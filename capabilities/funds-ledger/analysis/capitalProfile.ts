/**
 * 资金面（未羊）一份配置。
 */
import { capitalQuestions } from './capitalQuestions'
import { specsOf } from '@capabilities/shared-contracts'
import type { SessionProfile, SessionQuestionFamily } from '@capabilities/shared-contracts'
const CAPITAL_QUESTION_FAMILIES: Readonly<Record<string, SessionQuestionFamily>> = Object.freeze({
  flow: { zh: '稳定币与 ETF 净流的读数', en: 'the stablecoin and ETF flow readings' },
  persistence: { zh: '7 日 / 30 日与 3 日 / 5 日 / 20 日这些更长窗口的读数', en: 'the longer-window readings (7d, 30d, 3d, 5d, 20d)' },
  divergence: { zh: '价格与背离判定的读数', en: 'the price and divergence readings' }
})

/**
 * 未羊五问的 metric 白名单（2026-12-06 规格，只写快照里真有的名字）。
 *
 * 两处刻意的取舍：
 * - **稳定币没有百分比事实**（`projectCapital` 只投美元），所以白名单里没有任何 percent，
 *   第一问的问题文本也不许模型自己换算；
 * - **ETF 的 3/5/20 日累计只在窗口完整时才成为事实**，缺了就是缺口，不是 0。
 */
const CAPITAL_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  flow: ['current-usd', 'change-1d-usd', 'etf-net-flow-usd'],
  persistence: ['change-7d-usd', 'change-30d-usd', 'etf-net-flow-3d-usd', 'etf-net-flow-5d-usd', 'etf-net-flow-20d-usd'],
  divergence: ['price-return-24h', 'price-return-3d', 'relative-return-2h', 'divergence-flows-price', 'divergence-liquidity-leverage'],
  watch: [],
  plan: [],
  // 「一句话故事」只用前文已有的读数说钱的松紧，不新取；它不是骨架，缺了不影响发布。
  story: [],
  chip: []
})

/**
 * 资金面（未羊）：五问 + 芯片，钱在进还是出与「持续还是一次性」是骨架。
 *
 * 时间轴那一行取第一问的首句（`summaryFrom`）：资金面要说的第一件事是钱往哪走，
 * 不是「该怎么做」——动作句上时间轴，读者扫过去看到的是一句建议。
 */
export const capitalProfile: SessionProfile = Object.freeze({
  id: 'capital',
  questions: specsOf(capitalQuestions, CAPITAL_METRICS, ['flow', 'persistence'], [], CAPITAL_QUESTION_FAMILIES),
  narrative: {
    labels: 'capital' as const,
    sections: [
      { key: 'previous' as const, from: ['flow'] as const },
      { key: 'judgement' as const, from: ['persistence'] as const },
      { key: 'expectation' as const, from: ['divergence', 'watch'] as const },
      { key: 'plan' as const, from: ['plan'] as const }
    ] as const
  },
  planQuestionId: 'plan',
  chipQuestionId: 'chip',
  summaryFrom: 'flow'
})

/**
 * 寅虎（恐惧贪婪，**四层看情绪**，用户 2026-12-07 定）：六问，只有第 1 问是骨架。
 *
 * 四层按顺序进问题：①水平与变化（在哪一档只是起点）②时间结构（档内连续几天、是不是一年极值）
 * ③多路证据一致不一致（指数、防跌保费、资金费率、ETF 净流、稳定币、舆情）④价格是否印证
 * （同向只算确认，反向才有信息量）。
 *
 * 三条口径写在这里，免得下一个人改回去：
 * 1. **复合指数不许复述成单一判断**：「6 分所以怕」「极度恐惧给震荡」都算错；判不出写「暂不判断」。
 * 2. **两腿不许相加**：指数回答「市场怕不怕」，偏斜回答「保费贵不贵」；也不许用「互相印证」当结论，
 *    要点名哪几路同向、哪几路分歧。
 * 3. **骨架只有第 1 问**：偏斜缺、多路缺都照常出结论，只缺自己那一段；时间结构那几个新事实
 *    还没进快照时走具名缺口，不判死。
 * 4. **第一句只写现状**（用户 2026-12-07 定稿）：先说现在是什么状态、比上一份变了什么，再把这个
 *    位置意味着什么接在同一句里。**不写「这一次是怎么被叫醒的」那一层**——提示词里连负面引用都不许
 *    出现，引号里的句子会被照抄（真机 `mi-ar-48f9eb6d` 就是这么来的），判定行已经写了。
 *    三要素恒定：当前情绪（第 1 问）→ 原因与结论（第 2 问六路 + 第 3 问价格）→ 未来预期（第 4 问）。
 * 5. **动作固定收尾**：第 5 问是全文最后一段的操作建议（建议／避免各一行，不写数字与价位）；
 *    芯片只给方向（置信度已从读者可见处去掉）。
 */

/** 资金面档四段的读者标题（与产品对话原型同字；四段顺序对照 `capitalProfile.narrative`）。 */
export const capitalNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '钱在往哪走', judgement: '是持续还是一次性', expectation: '背离与接下来', plan: '怎么做' }),
  'en-US': Object.freeze({ previous: 'Where the money is going', judgement: 'Persistent or one-off', expectation: 'Divergence and what to watch', plan: 'What to do' })
})

/** 资金面平静日短版的标题（结论 / 论据 / 判断 / 操作建议）。 */
export const capitalQuietNarrativeSectionLabels = Object.freeze({
  'zh-CN': Object.freeze({ previous: '结论', judgement: '论据', expectation: '判断', plan: '操作建议' }),
  'en-US': Object.freeze({ previous: 'The call', judgement: 'Evidence', expectation: 'What is likely', plan: 'What to do' })
})
