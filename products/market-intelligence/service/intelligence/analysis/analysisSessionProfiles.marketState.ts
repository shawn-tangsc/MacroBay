/**
 * Owner: products/market-intelligence/service/intelligence/analysis。
 *
 * 市场状态（子鼠）一份配置。2026-12-09 拆出（一档一个文件）。
 */
import { MARKET_STATE_QUESTIONS } from './analysisSessionMarketStateQuestions'
import { specsOf } from '@capabilities/shared-contracts'
import type { SessionProfile, SessionQuestionFamily } from './analysisSessionProfiles'
const MARKET_STATE_METRICS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  // 谁在一起动：15 分钟与 2 小时两条窗口（共振看的是同一段时间），加美元两条与黄金水平。
  move: ['price-return-15m', 'price-return-2h', 'dollar-index-return-15m', 'dollar-index-return-1h', 'gold-price-usd-oz'],
  // 结构：2 小时与 8 小时更稳（15 分钟容易只是噪声），加相对强弱与美元两条。
  nature: ['price-return-2h', 'price-return-8h', 'dollar-index-return-1h', 'dollar-index-return-4h', 'relative-return-2h'],
  // 来路：24 小时 + 美元水平与 24 小时 + 黄金价格 + 相对强弱（避险与折现率靠黄金那条腿分）。
  sync: ['price-return-24h', 'dollar-index-level', 'dollar-index-return-24h', 'gold-price-usd-oz', 'relative-return-2h'],
  // 观察点：只带「延续 / 瓦解」要看的窗口。
  watch: ['price-return-24h', 'price-return-3d', 'dollar-index-return-24h', 'relative-return-2h', 'gold-price-usd-oz'],
  plan: [],
  chip: [],
  // 结论这一问不再取数：它读的是前面几问已经给出的判断（问在最后、排在读者正文最前）。
  conclusion: [],
  // 收束写报道那一问也不取数：它读的是前面各步已经产出的结论（都留痕在记录里）。
  report: []
})

/** 子鼠每问要的是哪一族读数：切出 0 条时写成具名缺口，不画空段落。 */
const MARKET_STATE_FAMILIES: Readonly<Record<string, SessionQuestionFamily>> = Object.freeze({
  move: { zh: '各条腿这一段的方向与幅度读数（15 分钟 / 2 小时）', en: 'the direction and size readings for every leg (15m / 2h)' },
  nature: { zh: '判断共振结构要的读数（2 小时 / 8 小时收益、相对强弱、美元）', en: 'the readings that decide the shape (2h / 8h returns, relative strength, dollar)' },
  sync: { zh: '判断来路要的读数（24 小时收益、美元水平、黄金价格）', en: 'the readings that decide the source (24h returns, dollar level, gold price)' },
  watch: { zh: '判断延续或瓦解要看的窗口读数', en: 'the window readings that decide continuation' }
})


/** 盘口（酉鸡）：五问，前两问是骨架。 */
export const marketStateProfile: SessionProfile = Object.freeze({
  id: 'market-state',
  questions: specsOf(MARKET_STATE_QUESTIONS, MARKET_STATE_METRICS, ['move', 'nature', 'report'], [], MARKET_STATE_FAMILIES),
  narrative: {
    labels: 'market-state' as const,
    sections: [
      /**
       * 读者看到的**只有那一篇报道**（用户 2026-12-14：「最后，让子鼠以简短的高效的方式，
       * 总结一篇报道，发出来」）。七问是思考链，各自只产出本环节结论；拼给读者的是收束那一问。
       *
       * 其余三段留空：档位配了 `quiet`，渲染层对空段是「跳过」而不是「写缺口」，
       * 所以读者看到的是报道 + 动作两行，不会既看到报道、又看到被拆开的每一问。
       */
      { key: 'previous' as const, from: ['report'] as const },
      { key: 'judgement' as const, from: [] as const },
      { key: 'expectation' as const, from: [] as const },
      { key: 'plan' as const, from: [] as const }
    ] as const
  },
  planQuestionId: 'plan',
  chipQuestionId: 'chip',
  // 短版：渲染层对空段跳过而不是补缺口句；本档正文就是那一篇报道 + 动作两行。
  quiet: true,
  // 时间轴那一行取报道首句——就是那句操作建议。
  summaryFrom: 'report',
  // 触发读数只进第一问（`move`）：「刚刚发生了什么」那一段只能读账本，不许从读数倒推。
  // 读数键已登记进 `analysisTriggerBrief`（急动 returnPercent/thresholdPercent、区间突破
  // observedPercent/thresholdPercent）；账本没写阈值时那一段只写读数并注明「这次没有阈值读数」。
  triggerBrief: true,
  triggerBriefQuestionIds: ['move'] as const
})

/**
 * 资金面那档的三族读数（缺口语用）：**不填族名就等于空手问模型**，所以三问各给一句。
 *
 * `watch` / `plan` / `chip` 本来就不带读数，这里**故意不给族名**——给了族名而白名单是空的，
 * 运行时会把它判成「这一问一条都没读到」，于是每一轮都写缺口、永不调模型。
 */
