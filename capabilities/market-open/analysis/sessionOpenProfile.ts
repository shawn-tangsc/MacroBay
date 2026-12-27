/**
 * 盘口（酉鸡）一份配置（② 层从产品的 `analysisSessionProfiles.sessionOpen.ts` 搬入）。
 *
 * 一档一份配置：每问读数白名单、族名、四段顺序；问题题面在 `./sessionOpenQuestions.ts`。
 */
import { specsOf, type SessionProfile, type SessionQuestionFamily } from '@capabilities/shared-contracts'

import { sessionOpenQuestions } from './sessionOpenQuestions'

const SESSION_OPEN_FAMILIES: Readonly<Record<string, SessionQuestionFamily>> = Object.freeze({
  previous: { zh: '8 小时价格窗口的读数', en: 'the 8-hour price-window readings' },
  judgement: {
    zh: '持仓、费率、ETF、情绪与价格窗口的读数',
    en: 'the open-interest, funding, ETF, sentiment and price-window readings'
  },
  expectation: { zh: '24 小时内的日历事件', en: 'calendar events within 24 hours' }
})

/** 每问的 metric 白名单（盘口五问，原样搬过来）。 */
const SESSION_OPEN_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  previous: ['price-return-8h'],
  judgement: [
    /**
     * 价格窗口（用户 2026-12-09 09:5x 真机：Q2 写了「BTC 8 小时涨 +2.28%」，快照里确实有
     * `price-return-8h = 2.2830498339715954`，却因为这一问的切片里没有价格而被判「查无出处」）。
     * 「这波由什么带动」本来就要说价格，不给它看只能从上一问借。
     */
    'price-return-8h', 'price-return-24h', 'relative-return-2h',
    'open-interest-change-24h-pct', 'open-interest-notional-usd', 'funding-rate-percent',
    'etf-net-flow-usd', 'etf-net-flow-5d-usd', 'etf-net-flow-20d-usd', 'fear-greed-index',
    'option-skew-risk-reversal-points', 'option-skew-change-5d-points'
  ],
  expectation: ['scheduled-at', 'scheduled-date', 'event-name', 'importance'],
  plan: [],
  chip: [],
  postCard: []
})

/** 盘口五问 + 可选观点卡问（postCard 排在最后，非 fatal、不带读数，不进四段正文）。 */
export const sessionOpenProfile: SessionProfile = Object.freeze({
  id: 'session-open',
  questions: specsOf(sessionOpenQuestions, SESSION_OPEN_METRICS, ['previous', 'judgement'], ['expectation'], SESSION_OPEN_FAMILIES),
  narrative: {
    labels: 'session-open' as const,
    // 顺序按 skill（用户 2026-12-06 定的那一版）：过去 8 小时 → 原因 → 后面 8 小时 → 动作。
    // 2026-12-09：实现曾把「预期」排在「原因」前面，与 skill 不一致，已改回。
    sections: [
      { key: 'previous' as const, from: ['previous'] as const },
      { key: 'judgement' as const, from: ['judgement'] as const },
      { key: 'expectation' as const, from: ['expectation'] as const },
      { key: 'plan' as const, from: ['plan'] as const }
    ] as const
  },
  planQuestionId: 'plan',
  chipQuestionId: 'chip'
})
