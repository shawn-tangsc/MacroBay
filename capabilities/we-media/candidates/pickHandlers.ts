import { currentCandidateToolPort } from './candidateToolPorts'
import { startCandidateOrder } from './candidateOrderStart'

function recordOf(raw: unknown): Record<string, unknown> {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function failure(reason: string, detail: string): Readonly<{ ok: false; reason: string; detail: string }> {
  return Object.freeze({ ok: false, reason, detail })
}

/** `list_post_candidates({ pickPass })`：凭一次性 pass 列出两池可挑候选。 */
export async function handleListPostCandidates(raw: unknown): Promise<unknown> {
  const input = recordOf(raw)
  const pickPass = textOf(input.pickPass)
  if (pickPass === undefined) return failure('invalid-shape', 'pickPass')
  const port = currentCandidateToolPort()
  if (port === undefined) return Object.freeze({ ok: false, reason: 'candidates-not-wired' })
  return port.pickableCandidates(pickPass)
}

/**
 * `pick_post_candidates({ pickPass, primaryMaterialId?, primaryViewId?, supplementaryMaterialIds?, readerMessage? })`：
 * 两个 primary 至少给一个（都缺 invalid-shape/primary-required）；两者都给＝material 主、view 补充；
 * 只给 primaryViewId＝观点作主内容（pool=view、role=primary），可带素材池补充。
 * 形状 → 校验 + 消耗 pass + pooled→picked（同一事务）→ 调现有 runner 走全 11 棒（不 await 整轮）；
 * onStart 拿到单号后开 candidate 来源在编行并关联 picked_post_id；
 * runner 未接线/同步抛错/未触发 onStart → 补偿回 pooled 且 pass 复位，返回 start-failed。
 * 候选原文与各自 userRequest 原话进 seedCandidates（开场词与记录）。
 */
export async function handlePickPostCandidates(raw: unknown): Promise<unknown> {
  const input = recordOf(raw)
  const pickPass = textOf(input.pickPass)
  const primaryMaterialId = textOf(input.primaryMaterialId)
  const primaryViewId = textOf(input.primaryViewId)
  if (pickPass === undefined) return failure('invalid-shape', 'pickPass')
  if (primaryMaterialId === undefined && primaryViewId === undefined) return failure('invalid-shape', 'primary-required')
  let supplementaryMaterialIds: string[] = []
  if (input.supplementaryMaterialIds !== undefined) {
    if (!Array.isArray(input.supplementaryMaterialIds)) return failure('invalid-shape', 'supplementaryMaterialIds')
    const seen = new Set<string>()
    for (const entry of input.supplementaryMaterialIds) {
      const id = textOf(entry)
      if (
        id === undefined || seen.has(id) || id === primaryMaterialId || id === primaryViewId
      ) return failure('invalid-shape', 'supplementaryMaterialIds')
      seen.add(id)
      supplementaryMaterialIds.push(id)
    }
  }
  const readerMessage = typeof input.readerMessage === 'string' && input.readerMessage !== '' ? input.readerMessage : undefined
  const port = currentCandidateToolPort()
  if (port === undefined) return Object.freeze({ ok: false, reason: 'candidates-not-wired' })

  const moved = port.pickCandidates({
    pickPass,
    ...(primaryMaterialId === undefined ? {} : { primaryMaterialId }),
    ...(supplementaryMaterialIds.length === 0 ? {} : { supplementaryMaterialIds }),
    ...(primaryViewId === undefined ? {} : { primaryViewId })
  })
  if (!moved.ok) return moved
  const candidateIds = moved.candidates.map((candidate) => candidate.id)
  const started = await startCandidateOrder({
    port,
    candidates: moved.candidates,
    rollback: () => { port.rollbackPick({ pass: pickPass, candidateIds }) },
    ...(readerMessage === undefined ? {} : { readerMessage })
  })
  if (!started.ok) return failure(started.reason, started.detail)
  return Object.freeze({ ok: true, workKey: started.workKey, pickedCandidateIds: started.pickedCandidateIds })
}
