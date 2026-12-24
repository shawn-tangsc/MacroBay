import type { PostGenerationSeedCandidate } from '@platform/ai/agent/capabilities/postGeneration'

function roleLabelOf(seed: PostGenerationSeedCandidate): string {
  if (seed.role === 'primary') return seed.pool === 'view' ? '主素材（观点）' : '主素材'
  return seed.role === 'supplementary' ? '补充素材' : '观点'
}

/**
 * 候选池来源块（S4）：逐字摆出候选原文、标题/链接与 `userRequest` 原话；不改写、不摘要、不截断。
 * 没有候选来源（旧入口）返回空数组——开场词与无 seed 时逐字相同。
 */
export function seedCandidatesBlockOf(
  seeds: readonly PostGenerationSeedCandidate[] | undefined
): readonly string[] {
  if (seeds === undefined || seeds.length === 0) return []
  const lines = ['本单从候选池挑出（候选原文与用户口头要求都逐字照用，不改写、不忽略）：']
  for (const seed of seeds) {
    lines.push(`【${roleLabelOf(seed)}】候选 id：${seed.candidateId}${seed.title === undefined || seed.title.trim() === '' ? '' : `｜标题：${seed.title}`}`)
    if (seed.text.trim() !== '') lines.push(`原文：\n${seed.text}`)
    if (seed.url !== undefined && seed.url.trim() !== '') lines.push(`链接：${seed.url}`)
    if (seed.userRequest !== undefined && seed.userRequest.trim() !== '') {
      lines.push(`用户口头要求（原话，照读不改写、不忽略）：${seed.userRequest}`)
    }
  }
  return [lines.join('\n')]
}

/** 记录 payload 里的候选来源键：没有就不出现（旧记录形状不变）。 */
export function seedCandidatesPayloadOf(
  seeds: readonly PostGenerationSeedCandidate[] | undefined
): Readonly<Record<string, unknown>> {
  if (seeds === undefined || seeds.length === 0) return {}
  return { seedCandidates: Object.freeze(seeds.map((seed) => Object.freeze({ ...seed }))) }
}
