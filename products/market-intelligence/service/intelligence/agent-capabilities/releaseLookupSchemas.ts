/**
 * `search_release_value` 的入参与产出（模型读的那份声明）。
 *
 * 形状与检索侧的契约**同源**：测度的三个值、不可得的理由闭集都从 `releaseValueEvidence` 取，
 * 这里不另抄一份字面量——两处各写一份，改一处不会报错，模型看到的就是过期的枚举。
 *
 * 「没有可用手段」（宿主没给检索口子）**不在**不可得理由里：它不是一次检索的产物，
 * 所以 `state` 另立一档，理由闭集只装「真搜过」的结果。两者混成一个值与「网上没有」同义。
 */
import {
  releaseValueMeasures,
  releaseValueUnavailableReasons
} from '../release-lookup/releaseValueEvidence'

export const searchReleaseValueInputSchema = {
  type: 'object',
  required: ['country', 'metricKey', 'period', 'releaseDate', 'measure'],
  additionalProperties: false,
  properties: {
    /** 国家码（如 US）：与日历那条发布的国家一致。 */
    country: { type: 'string', 'x-maxStringLength': 8 },
    /** 指标码（如 US.CORE_PCE.SA.YOY）：与日历那条发布一致。 */
    metricKey: { type: 'string', 'x-maxStringLength': 96 },
    /** 读者看的指标名：只用来拼检索词，可与指标的显示名一致。 */
    metricName: { type: 'string', 'x-maxStringLength': 120 },
    /** 期次 `YYYY-MM`：要查的那一期，不是上一期。 */
    period: { type: 'string', 'x-maxStringLength': 7 },
    /** 发布日 `YYYY-MM-DD`（发布市场本地日）：期次核对与检索词都用它。 */
    releaseDate: { type: 'string', 'x-maxStringLength': 10 },
    /** 缺的是哪个测度：只找这一个，不顺手找别的。 */
    measure: { type: 'string', enum: [...releaseValueMeasures] }
  }
} as const

export const searchReleaseValueOutputSchema = {
  type: 'object',
  required: ['state'],
  additionalProperties: false,
  properties: {
    state: { type: 'string', enum: ['found', 'unavailable', 'no-means'] },
    /** 只在 state=unavailable 时给；值来自检索侧的闭集。 */
    reason: { type: 'string', enum: [...releaseValueUnavailableReasons] },
    /** 只在 state=found 时给：一条能被人复核的证据。 */
    evidence: {
      type: 'object',
      required: ['value', 'url', 'domain', 'fetchedAt', 'snippet', 'period', 'metricKey'],
      additionalProperties: false,
      properties: {
        value: { type: 'string' },
        unit: { type: 'string' },
        url: { type: 'string' },
        domain: { type: 'string' },
        fetchedAt: { type: 'string' },
        snippet: { type: 'string' },
        period: { type: 'string' },
        metricKey: { type: 'string' }
      }
    }
  }
} as const
