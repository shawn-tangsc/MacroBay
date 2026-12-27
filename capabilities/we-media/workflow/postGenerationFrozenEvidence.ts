import type { PostGenerationRequest } from '@platform/ai/agent/capabilities/postGeneration'

import type { PostAnalysisEvidence } from '../contracts/postAnalysisEvidence'
import type { PostSourcePack, PostSourcePackItem } from '../contracts/postSourcePack'
import { sourcePackHandoffTextOf } from '../contracts/postSourcePack'
import { sourcePackItemOfAnalysisEvidence } from '../evidence/postAnalysisEvidenceToSourcePack'

/** 请求上的素材单专属冻结证据键；不进 seedCandidates/payload 常驻，只随第 1 棒交接呈现。 */
export const FROZEN_EVIDENCE_REQUEST_KEY = 'frozenAnalysisEvidence' as const

export type PostGenerationRequestWithFrozenEvidence = PostGenerationRequest & Readonly<{
  frozenAnalysisEvidence?: readonly PostAnalysisEvidence[]
}>

export function frozenAnalysisEvidenceOfRequest(
  request: PostGenerationRequest | undefined
): readonly PostAnalysisEvidence[] {
  const raw = (request as unknown as Readonly<Record<string, unknown>> | undefined)?.[FROZEN_EVIDENCE_REQUEST_KEY]
  if (!Array.isArray(raw)) return []
  const evidence: PostAnalysisEvidence[] = []
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue
    const record = entry as Readonly<Record<string, unknown>>
    if (typeof record.sourceRef !== 'string' || typeof record.status !== 'string') continue
    evidence.push(entry as PostAnalysisEvidence)
  }
  return Object.freeze(evidence)
}

export function frozenEvidenceSourcePackOf(
  evidence: readonly PostAnalysisEvidence[]
): PostSourcePack {
  const items: PostSourcePackItem[] = evidence.map((entry) => sourcePackItemOfAnalysisEvidence(entry))
  return Object.freeze({ version: 1, items: Object.freeze(items) })
}

export function frozenEvidenceHandoffTextOf(
  evidence: readonly PostAnalysisEvidence[],
  options: Readonly<{ threeStep?: boolean }> = {}
): string {
  const pack = frozenEvidenceSourcePackOf(evidence)
  const actor = options.threeStep === true ? '初判棒（巳蛇）' : '苍鳞'
  const scope = options.threeStep === true ? '初判专属冻结证据' : '素材单专属冻结证据'
  return [
    `${scope}（内部分析；本单主内容不取数、不上网、不重搜）：`,
    sourcePackHandoffTextOf(pack),
    `请${actor}把以上证据原样写进本棒 \`fields.sourcePack\`：kind=\`analysis-evidence\`、ref=上面的 ref、content 原文全文不截断、data 读数/口径/缺口原样；失败项也保留 status/reason，不重试、不猜、不编。`
  ].join('\n')
}
