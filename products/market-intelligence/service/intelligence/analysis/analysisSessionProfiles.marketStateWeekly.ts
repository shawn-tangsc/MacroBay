/**
 * Owner: products/market-intelligence/service/intelligence/analysis。
 *
 * 子鼠**周档**（每周一次的环境判断）一份配置。技术方案 184 §1.4；用户 2026-12-13 放行。
 *
 * 与盘中那份（`analysisSessionProfiles.marketState.ts`）分开的理由：
 * - 题面不同：盘中问「这一拍谁在动」，周档问「这三天是什么环境、什么条件作废」；
 * - 读数不同：周档看 24 小时与 3 天两档，盘中看 15 分钟到 8 小时；
 * - 两者的 `id` 不同，**但 `narrative.labels` 都取 `market-state`**：读者看到的是同一只子鼠、
 *   同一套四段标题（现状 / 判断 / 预期 / 动作），不为周档新增标题文案，也不动渲染层。
 */
import { MARKET_STATE_WEEKLY_QUESTIONS } from './analysisSessionMarketStateWeeklyQuestions'
import { specsOf } from '@capabilities/shared-contracts'
import type { SessionProfile, SessionQuestionFamily } from './analysisSessionProfiles'

/**
 * 各问只带哪些读数。
 *
 * 窗口只到 **3 天**：分析事实层的窗口表是 15m / 2h / 8h / 24h / 3d（`crossAssetAnalysisWindows.ts`），
 * 没有 7d 收益这条事实（`7d` 只是取数范围）。题面因此说「过去三天」，这里也不写给不出的窗口。
 */
const MARKET_STATE_WEEKLY_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  // 结论：先给全部四条腿（BTC / ETH / 纳指代理、美元、黄金）与相对强弱，判「哪一层主导」要它们同框。
  conclusion: [
    'price-return-15m', 'price-return-2h', 'price-return-8h', 'price-return-24h', 'price-return-3d',
    'dollar-index-level', 'dollar-index-return-1h', 'dollar-index-return-24h',
    // 2026-12-14 真机：这一问只拿到「美元 1 小时 / 24 小时」「黄金只给价位」，于是写成了「判不出」。
    // 外部腿的多日读数本来就有（美元 7 天、黄金 24 小时与 7 天），只是没有名字、也没写进这一问。
    'dollar-index-return-7d', 'gold-price-usd-oz', 'gold-return-24h', 'gold-return-7d', 'relative-return-2h'
  ],
  // 论证：三条依据只写窗口与幅度，2 小时到 3 天足够，加相对强弱（BTC 对 ETH）。
  reasoning: [
    'price-return-2h', 'price-return-8h', 'price-return-24h', 'price-return-3d',
    'dollar-index-return-1h', 'dollar-index-return-24h', 'dollar-index-return-7d',
    'gold-price-usd-oz', 'gold-return-24h', 'gold-return-7d', 'relative-return-2h'
  ],
  // 作废条件：写「站住」要看长窗口，所以给 24 小时、3 天与美元两条窗口。
  expectation: [
    'price-return-24h', 'price-return-3d', 'dollar-index-return-1h', 'dollar-index-return-24h',
    'dollar-index-return-7d', 'gold-price-usd-oz', 'gold-return-24h', 'gold-return-7d', 'relative-return-2h'
  ],
  // 本周日程：事件名、时刻、重要性——只给这三样，够说「什么时候、多重要、可能动哪条腿」。
  event: ['event-name', 'scheduled-at', 'importance'],
  // 动作与芯片基于前文判断，不新取数。**故意不给族名**：给了族名而白名单是空的，
  // 运行时会判成「这一问一条都没读到」，于是每轮写缺口、永不调模型（2026-12-06 踩过）。
  action: [],
  chip: []
})

/** 缺的是哪一族读数（缺口语）：只给真的带读数的四问。 */
const MARKET_STATE_WEEKLY_FAMILIES: Readonly<Record<string, SessionQuestionFamily>> = Object.freeze({
  conclusion: {
    zh: '判断这三天属哪种环境要的各腿读数（15 分钟到 3 天、美元、黄金、相对强弱）',
    en: 'the leg readings that decide the environment (15m to 3 days, dollar, gold, relative strength)'
  },
  reasoning: {
    zh: '写三条依据要的各腿读数（2 小时到 3 天、美元、黄金、相对强弱）',
    en: 'the leg readings for the three pieces of evidence (2h to 3 days, dollar, gold, relative strength)'
  },
  expectation: {
    zh: '写作废条件要看的窗口读数（24 小时、3 天、美元、黄金、相对强弱）',
    en: 'the window readings that decide invalidation (24h, 3 days, dollar, gold, relative strength)'
  },
  event: {
    zh: '本周日程（事件名、时刻、重要性）',
    en: 'this week\'s calendar (name, time, importance)'
  }
})

export const marketStateWeeklyProfile: SessionProfile = Object.freeze({
  id: 'market-state-weekly',
  // 结论与三条依据是骨架：没有它们就没有可发布的内容。作废条件缺了只缺自己那一段。
  questions: specsOf(MARKET_STATE_WEEKLY_QUESTIONS, MARKET_STATE_WEEKLY_METRICS, ['conclusion', 'reasoning'], [], MARKET_STATE_WEEKLY_FAMILIES),
  narrative: {
    // 同一只子鼠、同一套标题：不新增读者可见的段名，渲染层一行不动。
    labels: 'market-state' as const,
    sections: [
      // 现状 = 这一周是什么环境（唯一允许成句的那一句）。
      { key: 'previous' as const, from: ['conclusion'] as const },
      // 判断 = 恰好三条依据。
      { key: 'judgement' as const, from: ['reasoning'] as const },
      // 预期 = 什么条件让它作废 + 这一周盯哪场日程（两件都是「接下来看什么」，合成一段）。
      { key: 'expectation' as const, from: ['expectation', 'event'] as const },
      // 动作 = 两句话（日内怎么做 + 仓位文字），都标「建议」。
      { key: 'plan' as const, from: ['action'] as const }
    ] as const
  },
  // 动作段对应 `action`（形状是散文，不是盘口那两行「建议 / 避免」——这一档写的是两句固定选择）。
  planQuestionId: 'action',
  chipQuestionId: 'chip',
  // 时间轴那一行取结论首句：读者扫过去看到的是「这一周是什么环境」。
  summaryFrom: 'conclusion'
})
