/**
 * `submit_delivery` 的**产品侧语义**（2026-12-14）：11 个标记、标记→步名、留痕字段表、短号派生。
 *
 * 为什么在这边：平台不许 import 产品代码（`productBoundary` 守卫），而「哪一步叫什么、字段怎么归一」
 * 全是产品判据；平台那把工具只留通道与错误码，语义由这里注册一次。
 */
import { setSubmitDeliveryPorts } from '@platform/desktop/main/mcp/tools/submitDeliveryTool'

import { normalizeDeliveryFields } from '../contracts/postGenerationDeliveryFields'
import { parsedDeliveryFieldsOf } from '../contracts/postGenerationDeliveryFields'
import { normalizeSourcePack, sourcePackHandoffTextOf } from '../contracts/postSourcePack'
import { shortOrderId } from '@platform/ai/agent/capabilities/group/shortOrderId'
import { POSTGEN_STEP_MARKERS, stepNameOfMarker } from '../workflow/postGenerationStepMarkers'

/** 产品启动时调一次（与 `setPostGenerationRunner` 同一处）。 */
export function wireSubmitDeliveryPorts(): void {
  setSubmitDeliveryPorts({
    markers: POSTGEN_STEP_MARKERS,
    stepNameOfMarker,
    normalizeFields: (step, input) => normalizeDeliveryFields(step, input),
    fieldsFromContent: (step, content) => parsedDeliveryFieldsOf(step, content),
    shortOrderId,
    handoffBlock: (step, fields) => {
      if (step !== '素材单') return undefined
      const pack = normalizeSourcePack(fields?.sourcePack)
      return pack === null ? undefined : sourcePackHandoffTextOf(pack, { nowMs: Date.now() })
    }
  })
}
