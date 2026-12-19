/**
 * 搬迁转发壳：期权偏斜装配已迁入 `capabilities/sentiment/jobs/optionSkewWiring.ts`。
 *
 * 产品身份（`productId`）与作业 id 由产品壳注入，不进能力包；`bootstrap` 的调用签名不变。
 */
import {
  wireOptionSkew as wireOptionSkewInPackage,
  type OptionSkewWiring,
  type OptionSkewWiringDeps
} from '@capabilities/sentiment'

import { OPTION_SKEW_COLLECT_JOB_ID } from './optionSkewJobId'
import { optionSkewPolicy } from './optionSkewPolicy'

export type { OptionSkewWiring, OptionSkewWiringDeps }

export function wireOptionSkew(deps: Omit<OptionSkewWiringDeps, 'productId' | 'jobId'>): OptionSkewWiring {
  return wireOptionSkewInPackage({
    ...deps,
    productId: optionSkewPolicy.productId,
    jobId: OPTION_SKEW_COLLECT_JOB_ID
  })
}
