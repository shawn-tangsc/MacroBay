import type { AgentFact, AnalysisConclusion } from '../../../contracts/marketAnalysisContracts'
import { percentagesIn } from './analysisPrintedNumbers'
import { MARKET_ANALYSIS_POLICY_PATH_METRICS } from '../../../contracts/marketAnalysisContracts'

/**
 * How a conclusion cites policy probabilities.
 *
 * Kept out of the output validator because it is a self-contained reading of prose: which numbers
 * claim to be a probability, whether each equals a frozen value, and whether each carries that
 * fact's own as-of. The validator only asks this module for the first defect.
 */

/**
 * Which part of `policy-probability-citation` failed.
 *
 * The rule covers four different model mistakes — no probability at all, a probability cited
 * without its as-of, a number the snapshot does not carry, and a frozen value the model rounded on
 * its own. All four arrived as the same rule name, so a replay could say "it was rejected" but never
 * which one, and the question "is the prompt missing a sentence or is the rule too wide" could not
 * be answered.
 * These land in `failure_detail_code`; the primary code stays `policy-probability-citation`.
 */
export const analysisProbabilityDefects = Object.freeze({
  /**
   * The snapshot carries a policy probability and the conclusion never mentions one.
   *
   * The other three defects are "mentioned it and got it wrong"; this one is "avoided it". It is
   * the failure mode the rule would otherwise push the model into: once a cited value must match
   * the snapshot exactly, the cheapest way to pass is to say nothing about the probability at all,
   * and the reader would get a complete-looking analysis with the policy pricing silently missing.
   */
  absent: 'policy-probability-absent',
  /** 2026-12-09 退役：不再判「正文没写时刻」。常量保留给历史运行行读回。 */
  missingInstant: 'policy-probability-missing-instant',
  /**
   * `conclusion` 散文（摘要、变化、因果链、条件、宏观、证据强弱、缺口）里的某个百分数，
   * 在冻结快照里找不到出处。
   *
   * 名字按它**真正判的范围**取（Chief 2026-11-29 定）：这里扫的是整段结论散文里的每个百分数，
   * 不是「概率附近的数」——旧名 `policy-probability-not-in-snapshot` 让人以为只查概率那条线，
   * 下一个人会照着名字去查错方向。更早的旧名是 `policy-probability-not-frozen`（2026-11-11）。
   *
   * **历史运行行里仍是旧值，那是事实记录、不回写**；读取侧没有映射表，也不要为它新造一张。
   * 新写入一律用这个名字。
   */
  conclusionPercentage: 'conclusion-percentage-not-in-snapshot',
  /**
   * 任意散文段落里的一个百分数在冻结快照里找不到出处。
   *
   * 与 `conclusionPercentage` 分开：那条管 `conclusion` 散文，这条管其余段落（情景、传导、催化剂、
   * 方向理由）。合成一个码会让「模型把结论里的数写错」和「模型在情景里编了一个数」看起来是同一件事。
   */
  proseNumberNotInSnapshot: 'prose-number-not-in-snapshot'
})

export type AnalysisProbabilityDefect = (typeof analysisProbabilityDefects)[keyof typeof analysisProbabilityDefects]

/** The part of a frozen snapshot this reading needs; a full snapshot satisfies it. */
export type ProbabilityEvidence = Readonly<{
  facts: readonly Pick<AgentFact, 'metric' | 'value' | 'observedAt'>[]
  /** 变更摘要里印给模型看过的百分数：引用它们不算编数（见 `changeValuesForPrompt`）。 */
  changeValues?: readonly number[]
}>

/**
 * The first defect in how the conclusion cites policy probabilities, if any.
 *
 * A rejected conclusion used to say only "policy-probability-citation", which told the next
 * investigation nothing: a missing as-of, a fabricated value and a rounded value are three
 * different model mistakes with three different fixes (one is a prompt sentence, two are model
 * behaviour). The defect lands in `failure_detail_code`; the primary code is unchanged.
 */
export function policyProbabilityDefect(conclusion: AnalysisConclusion, snapshot: ProbabilityEvidence): AnalysisProbabilityDefect | undefined {
  const probabilities = snapshot.facts.filter(fact =>
    fact.metric === MARKET_ANALYSIS_POLICY_PATH_METRICS.impliedProbability &&
    typeof fact.value === 'number' && Number.isFinite(fact.value) && typeof fact.observedAt === 'string')
  // Only when there is a probability to cite: a snapshot without one must not be penalised.
  if (probabilities.length === 0) return undefined
  const prose = conclusionProse(conclusion)
  // **正文里每个百分数逐个查快照出处**：不在快照里的数就是编造——拒的理由是"那个数不存在"，
  // 与句子用了什么词无关。旧做法（`概率/定价` 前后 N 个字）是对措辞的猜测，换个说法就绕过。
  const mentioned = percentagesIn(prose)
  // 变更摘要印过的数只进「有没有出处」这一份集合，且仍按**等值/整数取整**判——概率那条整数约数
  // 语义不沿用它（架构师 2026-11-11）。
  const allowed = [...snapshotNumbers(snapshot), ...(snapshot.changeValues ?? [])]
  for (const value of mentioned) {
    // 概率可以写**它的整数约数**（76.65 → 76 / 77），所以这一轮也要用它那份判定；其余数只认等值。
    if (!tracedToSnapshot(value, allowed) && !tracedToProbability(value, probabilities.map(fact => Number(fact.value)))) {
      return analysisProbabilityDefects.conclusionPercentage
    }
  }
  const probabilityValues = probabilities.map(fact => Number(fact.value))
  // 整段没有一处提到快照里的概率 → 与原来的「回避」同一个缺陷（事实判据，不靠关键词）。
  if (!mentioned.some(value => tracedToProbability(value, probabilityValues))) return analysisProbabilityDefects.absent
  // **2026-12-09 删掉「必须写出那个时刻」那条闸**（用户同日立的团队原则：不许用固定规则卡 AI 的正文；
  // 「正文必须以某种形式写出这个时刻」正是被点名删除的一类）。正文写不写时刻不再影响判定。
  return undefined
}


/**
 * 结论**以外**那些会印数字的段落（情景、传导假设、催化剂、方向理由、新闻解读的无传导句），
 * 一处收口。与 `conclusionPercentage` 的分工：那一条管 `conclusion` 散文本身，这一条管其余段落；
 * 两条的判据一样（百分比必须在快照里有出处），但**落码不同**，否则「模型把结论里的数写错」和
 * 「模型在情景里编了一个数」看起来是同一件事。
 */
export type ProseBearingOutput = Readonly<{
  conclusion: AnalysisConclusion
  scenarios: readonly Readonly<{ baseCase: string; conditions: readonly string[]; invalidation?: string | Readonly<{ statement: string }> }>[]
  transmissionHypotheses: readonly Readonly<{ statement: string }>[]
  nextCatalysts: readonly Readonly<{ statement: string }>[]
  directions: readonly Readonly<{ rationale: string }>[]
}>

/** 通用的一条：所有散文段落里的每个百分数都要有快照出处（含变更摘要印过的数）。 */
export function untracedProsePercentageDefect(output: ProseBearingOutput, snapshot: ProbabilityEvidence): AnalysisProbabilityDefect | undefined {
  const allowed = [...snapshotNumbers(snapshot), ...(snapshot.changeValues ?? [])]
  const prose = [
    output.conclusion.summary, output.conclusion.change, output.conclusion.causalChain,
    ...output.conclusion.conditions,
    ...(output.conclusion.macro === null ? [] : [output.conclusion.macro]),
    ...(output.conclusion.evidenceStrength === null ? [] : [output.conclusion.evidenceStrength]),
    ...output.conclusion.dataGaps,
    ...output.scenarios.flatMap(scenario => [
      scenario.baseCase, ...scenario.conditions,
      typeof scenario.invalidation === 'string' ? scenario.invalidation : scenario.invalidation?.statement ?? ''
    ]),
    ...output.transmissionHypotheses.map(hypothesis => hypothesis.statement),
    ...output.nextCatalysts.map(catalyst => catalyst.statement),
    ...output.directions.map(direction => direction.rationale),
    // 新闻解读里的一句话同样是正文：它写的每个百分数也要有出处（R37 C 第 6 条）。
    ...(output.conclusion.newsImpact?.verdict === 'no-transmission' ? [output.conclusion.newsImpact.reason] : [])
  ].join('\n')
  for (const written of percentagesWithDecimals(prose)) {
    if (!tracedAtWrittenPrecision(written.value, written.decimals, allowed)) {
      return analysisProbabilityDefects.proseNumberNotInSnapshot
    }
  }
  return undefined
}

/** 快照里出现过的所有数字：数字型值直接取，字符串型值把里面的数（如 `4.00%–4.25%`）也取出来。 */
function snapshotNumbers(snapshot: ProbabilityEvidence): readonly number[] {
  const numbers: number[] = []
  for (const fact of snapshot.facts) {
    if (typeof fact.value === 'number' && Number.isFinite(fact.value)) numbers.push(fact.value)
    else if (typeof fact.value === 'string') numbers.push(...percentagesIn(fact.value))
  }
  return numbers
}

/**
 * 某个数在快照里有没有出处：等值，或等于它的整百分点（正文写约数是允许的）。
 *
 * 小数写成相邻整数（76.65 → 76/77）是**写法**不是编数，所以与概率那条同一口径；75 仍不算。
 */
function tracedToSnapshot(value: number, allowed: readonly number[]): boolean {
  return tracedToOneOf(value, allowed)
}

/** 正文里写出来的百分数，连同**它写了几位小数**（`3.1%` 一位、`3%` 零位）。 */
function percentagesWithDecimals(text: string): readonly { value: number; decimals: number }[] {
  return [...text.matchAll(/(?<![\d%％–—])([-−])?(\d+(?:\.(\d+))?)\s*(?:%|％)/gu)]
    .map((match) => ({
      value: Number(`${match[1] === undefined ? '' : '-'}${match[2]}`),
      decimals: (match[3] ?? '').length
    }))
    .filter((entry) => Number.isFinite(entry.value))
}

/**
 * 快照里有没有这个数——**按正文写的小数位比对**（2026-12-09 用户口径：真数被判成编造）。
 *
 * 模型写 `3.1%`、快照是 `3.14159%`，原来的精确相等判「查无出处」；那是把真数判成编造。
 * 现在按正文那一位舍入后比较：`3.1` 对 `3.14159` 绿；写 `9.99` 对不上任何快照数仍红。
 * 与「指标偏离」那条同一把尺子（那边按**允许值**的小数位，这里按**正文**的小数位——
 * 读者读到几位就按几位核，正文更细时仍要求真的更细）。
 */
function tracedAtWrittenPrecision(value: number, decimals: number, allowed: readonly number[]): boolean {
  const written = Number(value.toFixed(decimals))
  const magnitude = Math.abs(written)
  return allowed.some(candidate => {
    if (Number(candidate.toFixed(decimals)) === written) return true
    // 两条**写法允许**与显示精度无关，按原口径保留（不然精度一改就把它们吃掉）：
    // 1. 符号由方向词承担（2026-12-05 恐惧贪婪真机）：同一个数换个符号不算编数；
    // 2. 概率的整数约数（Chief 2026-11-11）：76.65 写 76（舍）或 77（入）都合规，只认这一对。
    const rounded = Number(Math.abs(candidate).toFixed(decimals))
    if (rounded === magnitude) return true
    if (!Number.isInteger(written)) return false
    const absolute = Math.abs(candidate)
    return magnitude === Math.floor(absolute) || magnitude === Math.ceil(absolute)
  })
}

/**
 * 概率的整数约数：**同一个数相邻的那两个整数**，不是「差得不多」。
 *
 * 76.65 写 76（舍）或 77（入）都是合规写法（用户 2026-11-08：正文每个数都要有出处，约数是写法
 * 不是编数）；75 离它一格半，仍是编造。边界写死在「floor / ceil 之一且候选是整数」，不做容差——
 * 一旦改成容差，编出来的数就会顺着容差溜进来。
 */
function tracedToProbability(value: number, probabilities: readonly number[]): boolean {
  // 与普通百分数**同一套**判据：一个写法的判定别写两份，否则迟早一份放宽、一份没放。
  return tracedToOneOf(value, probabilities)
}

/**
 * 正文写出来的这个数，能不能算「有出处」。
 *
 * 三档写法都合规，**没有第四档**（用户 2026-11-29：「活人不会把数字写那么细」）：
 * 1. 等值（保留一位以内的小数）；
 * 2. 取整到整百分点（76.65 写 76 / 77）；
 * 3. **四舍五入到一位小数**（0.17 写 0.2、0.04 写 0）。
 *
 * 但只要差过一位小数就不认：0.17 写 0.1 或 0.5 仍是编造。底线没动——**没出处的数一律拒**。
 *
 * **符号按「写法」判，不按「出处」判**（2026-12-05 真机：恐惧贪婪那次被拒，写的是
 * 「持仓已砍掉 15.33%」，快照里是 -15.33）。共用写规则自己要求「用『下跌』『砍掉』这类词时写数值的
 * 绝对值，不得同时说方向又带负号」——所以符号由方向词承担，**同一个数换个符号不算编数**。
 * 这里比的是**绝对值**；「这个数在不在快照里」这条判据一点没松（15.34 仍然会拒）。
 * 代价说清：方向词与读数符号是否一致，机器不判（那要靠词表判句式，仓规禁止）。
 */
function tracedToOneOf(value: number, allowed: readonly number[]): boolean {
  const magnitude = Math.abs(value)
  return allowed.some(raw => {
    const candidate = Math.abs(raw)
    return Math.abs(candidate - magnitude) < 0.05 ||
      Math.abs(Math.round(candidate) - magnitude) < 0.05 ||
      (Number.isInteger(magnitude) && !Number.isInteger(raw) &&
        (magnitude === Math.floor(candidate) || magnitude === Math.ceil(candidate))) ||
      Math.abs(Math.round(candidate * 10) / 10 - magnitude) < 0.001
  })
}



/** 结论里读者能看到的那几段文字，按判定需要拼成一份（只用于正则读，不改变任何内容）。 */
function conclusionProse(conclusion: AnalysisConclusion): string {
  return [
    conclusion.summary, conclusion.change, conclusion.causalChain,
    ...(conclusion.macro ? [conclusion.macro] : []),
    ...conclusion.conditions, ...(conclusion.evidenceStrength ? [conclusion.evidenceStrength] : []),
    ...conclusion.dataGaps
  ].join('\n')
}
