/**
 * 搬迁转发壳：期权偏斜口径基座已迁入 `capabilities/sentiment/option-skew/optionSkewPolicy.ts`。
 *
 * 产品身份（`productId`）与作业 id 不带进能力包，由产品壳在本文件补上；消费者这一轮一行不改。
 */
import { optionSkewPolicy as sentimentOptionSkewPolicy } from '@capabilities/sentiment'

import { OPTION_SKEW_COLLECT_JOB_ID } from './optionSkewJobId'

export const optionSkewPolicy = Object.freeze({
  ...sentimentOptionSkewPolicy,
  productId: 'market-intelligence',
  jobId: OPTION_SKEW_COLLECT_JOB_ID
} as const)

export {
  EMPTY_OPTION_SKEW_STORE,
  roundOneDecimal,
  tenorInYears,
  totalVariance,
  utcDayOf
} from '@capabilities/sentiment'
export type {
  DeribitOptionInstrument,
  DeribitOptionQuote,
  OptionSkewFailureCode,
  OptionSkewPoint,
  OptionSkewStoreState
} from '@capabilities/sentiment'
