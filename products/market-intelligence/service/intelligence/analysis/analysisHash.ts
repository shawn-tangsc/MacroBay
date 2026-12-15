import { createHash } from 'node:crypto'

import { MARKET_ANALYSIS_ERROR_CODES, isMarketAnalysisFiniteNumber, type AnalysisPhase } from '../../../contracts/marketAnalysisContracts'

export type AnalysisIdempotencyInput = Readonly<{
  eventGroupId: string
  snapshotHash: string
  analysisPhase: AnalysisPhase
  triggerKey: string
}>

export function canonicalizeMarketAnalysisJson(value: unknown): string {
  return JSON.stringify(canonicalize(value))
}

export function hashMarketAnalysisJson(value: unknown): string {
  return createHash('sha256').update(canonicalizeMarketAnalysisJson(value)).digest('hex')
}

export function buildAnalysisIdempotencyKey(input: AnalysisIdempotencyInput): string {
  return hashMarketAnalysisJson(input)
}

export type AnalysisSnapshotHashInput = Readonly<{
  profileId: string
  asOf: string
  dataCutoff: string
  facts: readonly unknown[]
  missingDomains: readonly string[]
  caveats: readonly string[]
  evidenceRefs: readonly unknown[]
}>

/**
 * Projects a snapshot onto exactly the fields `snapshotHash` covers.
 *
 * Both the hash builder and the persistence validator must use this projection.
 * The derived `change` record is audit metadata and is deliberately excluded, so a
 * snapshot stays hash-stable whether or not the record is present.
 */
export function snapshotHashInput(snapshot: Readonly<{
  profileId: string
  asOf: string
  dataCutoff: string
  facts: readonly unknown[]
  missingDomains: readonly string[]
  caveats: readonly string[]
  evidenceRefs: readonly unknown[]
}>): AnalysisSnapshotHashInput {
  return {
    profileId: snapshot.profileId,
    asOf: snapshot.asOf,
    dataCutoff: snapshot.dataCutoff,
    facts: snapshot.facts,
    missingDomains: snapshot.missingDomains,
    caveats: snapshot.caveats,
    evidenceRefs: snapshot.evidenceRefs
  }
}

export function buildAnalysisSnapshotHash(input: AnalysisSnapshotHashInput): string {
  return hashMarketAnalysisJson({
    profileId: input.profileId,
    asOf: input.asOf,
    dataCutoff: input.dataCutoff,
    facts: [...input.facts].sort(compareByIdentityKeys(['domain', 'factId'])),
    missingDomains: [...input.missingDomains].sort(),
    caveats: [...input.caveats].sort(),
    evidenceRefs: [...input.evidenceRefs].sort(compareByIdentity('evidenceRefId'))
  })
}

/**
 * 证据指纹：只由事实与证据引用决定，**不含** `asOf` / `dataCutoff` / `caveats`。
 *
 * 它回答的是「模型读到的还是那一批东西吗」，`snapshotHash` 回答的是「是不是同一份冻结记录」。
 * 两个时刻不同的两次快照，证据相同就该有同一个指纹——复用判定与界面「查看/再次解读」都靠它。
 */
export function buildEvidenceFingerprint(input: Readonly<{
  facts: readonly unknown[]
  evidenceRefs: readonly unknown[]
}>): string {
  return hashMarketAnalysisJson({
    facts: [...input.facts].sort(compareByIdentityKeys(['domain', 'factId'])),
    evidenceRefs: [...input.evidenceRefs].sort(compareByIdentity('evidenceRefId'))
  })
}

/**
 * 规范成「JSON 能原样表达」的形状，两个方向都按同一条规矩：
 *
 * - **`-0` 归一成 `0`**：`JSON.stringify(-0) === '0'`，两者在库里是同一个值，但 `Object.is` 分得开。
 *   读数经四舍五入/取负很容易得到 `-0`（`Number((-0.004).toFixed(2))`、`Math.round(-0.4)`），
 *   把它当成「输出结构不合规」会让整条分析在**冻结**这一步死掉：2026-12-07 10:0x 真机，
 *   下拉里四档点下去全部失败，作业 `lastError` 就是 `analysis-invalid-output-schema`，
 *   快照一个字节都没写、库里也没有运行行。这不是数据坏了，是格式化的边界值。
 * - 其余非规范值（`NaN`/`±Infinity`/`undefined`/类实例）仍然拒绝：那些是生产者真出了错，
 *   静默折成 `null` 会把一份假的读数值冻结进快照，比一次失败更坏。
 * - 拒绝时**带路径与值**：只说一个码，事后要翻多少次日志才找得到是哪条读数
 *   （2026-12-07 那次就是这样，只能看到 `reason: analysis-invalid-output-schema`）。
 */
function canonicalize(value: unknown, path = '$'): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (value === 0) return 0
    if (!isMarketAnalysisFiniteNumber(value)) {
      throw new Error(`${MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema}:${path}=${describeNonCanonical(value)}`)
    }
    return value
  }
  if (Array.isArray(value)) return value.map((item, index) => canonicalize(item, `${path}[${index}]`))
  if (!isPlainRecord(value)) {
    throw new Error(`${MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema}:${path}=${describeNonCanonical(value)}`)
  }

  return Object.keys(value).sort().reduce<Record<string, unknown>>((result, key) => {
    /**
     * 显式写成 `undefined` 的字段与「没这个字段」在 JSON 里是同一件事（`JSON.stringify` 会丢掉它），
     * 落库后再读出来也正是后者；哈希只认落库后能读到的形状，否则同一个快照两次哈希不一样。
     *
     * **表达「没有」的两条约定（2026-12-07 Chief 裁定）**，两者不许互换：
     * - **缺失**＝省略这个键（生产者不许写 `undefined`，那只是本地与库里两样）；
     * - **`null`** 只保留它既有的语义：「那一刻确实没有这一行/这个读数」。
     * 前者是「不知道/没这个字段」，后者是「确认此刻为空」——把它们混成一个值，读者就分不清
     * 「拿不到」与「确实没有」。
     */
    if (value[key] === undefined) return result
    result[key] = canonicalize(value[key], path === '$' ? key : `${path}.${key}`)
    return result
  }, {})
}

/** 一个非规范值的可读描述：类型 + 一段安全预览（不含内部对象引用）。 */
function describeNonCanonical(value: unknown): string {
  if (typeof value === 'number') return Number.isNaN(value) ? 'NaN' : String(value)
  if (value === undefined) return 'undefined'
  const name = Object.getPrototypeOf(value)?.constructor?.name
  return `non-plain-object(${typeof name === 'string' ? name : typeof value})`
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
}

function compareByIdentity(key: string): (left: unknown, right: unknown) => number {
  return compareByIdentityKeys([key])
}

function compareByIdentityKeys(keys: readonly string[]): (left: unknown, right: unknown) => number {
  return (left, right) => {
    for (const key of keys) {
      const result = String((left as Record<string, unknown>)[key]).localeCompare(String((right as Record<string, unknown>)[key]))
      if (result !== 0) return result
    }
    return 0
  }
}
