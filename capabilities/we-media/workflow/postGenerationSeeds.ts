import type { PostGenerationSeedCandidate } from '@platform/ai/agent/capabilities/postGeneration'

import { isInternalAnalysisSeed, seedSourceFieldsOf } from '../contracts/postGenerationSeedSource'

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
  const allChannel = seeds.every((seed) => seed.origin === 'channel')
  const anyChannel = seeds.some((seed) => seed.origin === 'channel')
  const lines = [allChannel
    ? '本单素材（频道读者提供，原样照用）：'
    : anyChannel
      ? '本单素材（候选池候选 + 频道读者提供）：'
      : '本单从候选池挑出（候选原文与用户口头要求都逐字照用，不改写、不忽略）：']
  for (const seed of seeds) {
    if (isInternalAnalysisSeed(seed)) {
      const source = seedSourceFieldsOf(seed)
      const label = source.sourceLabel ?? source.providerLabel ?? '内部分析'
      const titleBit = seed.title === undefined || seed.title.trim() === '' ? '' : `｜标题：${seed.title}`
      lines.push(`【${roleLabelOf(seed)}】来源：${label}${titleBit}`)
      lines.push('内部证据已冻结在素材单：本单不另查内部条目号/快照、不重取、不上网；引用用分析师署名+来源分析条目')
      if (seed.text.trim() !== '') lines.push(`原文：\n${seed.text}`)
      if (seed.userRequest !== undefined && seed.userRequest.trim() !== '') {
        lines.push(`用户口头要求（原话，照读不改写、不忽略）：${seed.userRequest}`)
      }
      continue
    }
    const titleBit = seed.title === undefined || seed.title.trim() === '' ? '' : `｜标题：${seed.title}`
    lines.push(seed.origin === 'channel'
      ? `【${roleLabelOf(seed)}】${titleBit === '' ? '' : titleBit.replace(/^｜/u, '')}`
      : `【${roleLabelOf(seed)}】候选 id：${seed.candidateId}${titleBit}`)
    if (seed.text.trim() !== '') lines.push(`原文：\n${seed.text}`)
    if (seed.url !== undefined && seed.url.trim() !== '') lines.push(`链接：${seed.url}`)
    if (seed.hotTopicSnapshot !== undefined) {
      const snap = seed.hotTopicSnapshot
      const bits: string[] = []
      if (snap.rank !== undefined) bits.push(`排名 ${snap.rank}`)
      if (snap.discussingCount !== undefined) bits.push(`浏览 ${snap.discussingCount}`)
      if (snap.rankDelta !== undefined) bits.push(`排名变化 ${snap.rankDelta > 0 ? '+' : ''}${snap.rankDelta}`)
      if (snap.discussingDelta !== undefined) bits.push(`浏览变化 ${snap.discussingDelta > 0 ? '+' : ''}${snap.discussingDelta}`)
      if (snap.rising !== undefined) bits.push(`上升中：${snap.rising ? '是' : '否'}`)
      lines.push(
        `起单时热点快照（slug：${snap.slug}；抓取时刻：${snap.capturedAt ?? '未记录'}；${bits.join('；')}）`
        + '——以此为准，候选原文里的旧热度数字只当入池时历史，不写成现在'
      )
    }
    if (seed.userRequest !== undefined && seed.userRequest.trim() !== '') {
      lines.push(`用户口头要求（原话，照读不改写、不忽略）：${seed.userRequest}`)
    }
  }
  return [lines.join('\n')]
}

/** §9.14 初读结论块：只在 primary seed 带 gateConclusion 时出现（原样、不再重判）。 */
export function gateConclusionBlockOf(
  seeds: readonly PostGenerationSeedCandidate[] | undefined
): readonly string[] {
  const primary = seeds?.find((seed) => seed.role === 'primary')
  const gate = primary?.gateConclusion
  if (gate === undefined) return []
  const validity = gate.validityKind === 'duration'
    ? `${gate.validityHours ?? '未记录'} 小时`
    : gate.validityKind === 'until_next_release'
      ? `至 ${gate.validUntil === undefined ? '未记录' : new Date(gate.validUntil).toISOString()}`
      : '不设'
  const dims = gate.scoreDims
  const score = gate.scoreTotal === undefined
    ? undefined
    : `总分 ${gate.scoreTotal}${dims === undefined ? '' : `（钱/下一步 ${dims.money}/3 · 话题人物 ${dims.figure}/3 · 冲突·戏 ${dims.drama}/3 · 时效·当场 ${dims.timing}/3 · 细节可核 ${dims.evidence}/3 · 受众 ${dims.audience}/5）`}`
  return [([
    '巳蛇初读结论（已落库，原样，不再重判）：',
    `- 能不能写：可写`,
    `- 有效期：${validity}`,
    ...(score === undefined ? [] : [`- 评分：${score}`]),
    ...(gate.reason === undefined || gate.reason.trim() === '' ? [] : [`- 理由：${gate.reason}`])
  ]).join('\n')]
}

/** 记录 payload 里的候选来源键：没有就不出现（旧记录形状不变）。 */
export function seedCandidatesPayloadOf(
  seeds: readonly PostGenerationSeedCandidate[] | undefined
): Readonly<Record<string, unknown>> {
  if (seeds === undefined || seeds.length === 0) return {}
  return { seedCandidates: Object.freeze(seeds.map((seed) => Object.freeze({ ...seed }))) }
}
