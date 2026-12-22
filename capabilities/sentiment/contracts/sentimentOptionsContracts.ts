import type { FearGreedCardSection } from './fearGreedQueryContracts'

/**
 * 情绪期权卡（恐惧与贪婪 + 期权偏斜 + VIX/DVOL/价格叠线）的响应形状。
 *
 * 从产品 `contracts/intelligenceQueryContracts.ts` 与 `contracts/intelligenceSentimentOptionsContracts.ts`
 * 合并迁入；偏好方向、四态与「未接 ≠ 没有」的区分都在类型里，不在渲染层另造词汇。
 */
export type SentimentOptionsWindowDays = 30 | 90

export type SentimentOptionsCardQueryInput = {
  asOf: string
  timeZone: string
  windowDays: SentimentOptionsWindowDays
}

/**
 * The premium's direction over the latest five non-empty days. One vocabulary only: 走阔 / 收窄 /
 * 基本没动 are rendered from these keys, never re-derived in the renderer.
 */
export type OptionSkewDirection =
  | { kind: 'steeper' | 'flatter' | 'flat' }
  | { kind: 'unknown'; reason: 'insufficient' | 'stale' | 'discontinuous' }

export type OptionSkewSeriesPoint = {
  day: string
  observedAt: string
  riskReversal: number
}

export type OptionSkewCardSection =
  | {
      state: 'available'
      latest: {
        riskReversal: number
        observedAt: string
        tenorDays: 30
        putIv25: number
        callIv25: number
        expiries: readonly [string, string]
      }
      direction: OptionSkewDirection
      observedAt: string
      latestDay: string
      daysAgo: number
      stale: boolean
      seriesStart: string
      /** Newest first, one point per UTC day. */
      points: readonly OptionSkewSeriesPoint[]
    }
  | { state: 'empty' }
  /** The registered source is not connected yet (readiness planned/pending). Not a failure. */
  | { state: 'not-connected' }
  | { state: 'unavailable'; failureCode: 'option-skew-query-unavailable' }
  | {
      state: 'unavailable'
      failureCode: 'option-skew-collect-unavailable'
      cause: 'connection-unavailable' | 'upstream-http-error'
    }

export type SentimentOptionsCardResult = {
  asOf: string
  windowDays: SentimentOptionsWindowDays
  timeZone: string
  fearGreed: FearGreedCardSection
  optionSkew: OptionSkewCardSection
  /**
   * VIX 的日频读数（用户 2026-12-13：叠在恐惧贪婪走势上的第二条线）。
   *
   * **与恐惧贪婪不是一把尺子**：它只回答「同一时段里恐慌速度往哪走」，不参与档位与分数；
   * 缺读数与读不到分开（`empty` / `unavailable`），缺的时候整块不画，不画成 0。
   */
  vix: VixCardSection
  /**
   * DVOL 那一条（用户 2026-12-13：偏斜读数行下面另起一行）。BTC/ETH 各读各的，
   * 未接 / 暂时读不到 / 没有读数三种「没数」分开；缺了写占位，不塌、不写 0。
   */
  dvol: DvolCardSection
  /**
   * 卡底那句「价格 30 天 −31.0%」的同窗口读数（用户 2026-12-13）：**只看卡，不进分析快照**。
   * `crossAssetObservationContracts` 里「30d 不准入」说的是分析准入，不改。
   */
  price: BtcWindowReturn
}

/**
 * DVOL 那一条（用户 2026-12-13 拍定：BTC、ETH 各读各的，四态分开）。
 *
 * **与 VIX 不是一把尺子**：VIX 是美股、DVOL 是加密，页面上不许暗示可比高低；
 * 这里只给读数与它的采集时刻，不给方向、不给涨跌。
 */
export type DvolReadingView =
  | {
      state: 'available'
      index: 'BTC' | 'ETH'
      value: number
      /** 采集时刻（ISO，UTC）；「截至」用它，不拿今天顶。 */
      observedAt: string
      /** 采集时刻的 UTC 日（= 卡上印的那一天）。 */
      day: string
      unit: 'index'
      /**
       * 距 asOf 超过 36 小时算旧（用户 2026-12-13 定的阈值：DVOL 每天一条、每小时一轮，
       * 36 小时 = 错过一整个 UTC 日的重采）。**判旧只标那一天，不告警、不当缺**：
       * `stale` 存在是为了让「旧」与「缺」在数据层就分开，渲染照旧印「截至 X」。
       */
      stale: boolean
    }
  /** 这个指数还没落过任何一行。 */
  | { state: 'empty' }
  /** 读不到（读库失败 / 那一行不是可用读数）：与「没有」分开。 */
  | { state: 'unavailable'; failureCode: 'dvol-query-unavailable' | 'dvol-reading-invalid' }

/** DVOL 段：没接上是一种状态，不是两条空的读数。 */
export type DvolCardSection =
  | { state: 'not-connected' }
  | { state: 'connected'; btc: DvolReadingView; eth: DvolReadingView }

/** BTC 在窗口首尾两天的收盘与涨跌幅。 */
export type BtcWindowReturn =
  | {
      state: 'available'
      from: { value: number; observedAt: string; day: string }
      to: { value: number; observedAt: string; day: string }
      /** 相对首日收盘的涨跌幅（%），一位小数。 */
      pct: number
      /** 这段收益覆盖的自然日数（含首末两天）：卡底那句的「近 {days} 天」由它填。 */
      spanDays: number
    }
  | { state: 'empty' }
  | { state: 'unavailable'; failureCode: 'btc-price-query-unavailable' }

/** 一条 VIX 日读数。`day` 是源自己的 UTC 日标签，不是读者本地日。 */
export type VixSeriesPoint = {
  day: string
  value: number
}

export type VixCardSection =
  | {
      state: 'available'
      unit: 'index'
      /** 最新一个有值的 UTC 日（图上「截至」就是它）。 */
      latestDay: string
      /** 新的在前，一天一个点；周末与假日没有行，不补值。 */
      readings: readonly VixSeriesPoint[]
    }
  | { state: 'empty' }
  | { state: 'unavailable'; failureCode: 'vix-query-unavailable' }
