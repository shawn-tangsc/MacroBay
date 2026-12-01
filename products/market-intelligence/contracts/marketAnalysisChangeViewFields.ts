/**
 * 运行详情里「本次变更」这一段（`change`）的键表：服务端投影与渲染端校验各读同一份。
 *
 * 这一段原来两侧各写一份：服务端 `changeViewFor` 逐字段拼 7 个键，渲染端
 * `sanitizeChangeView` / `sanitizeChangeFact` 手抄「必填 5 + 可选 3」。服务端哪天给变更条目多
 * 加一个键，渲染端精确键集会判不合形状，`sanitizeDetail` 返回 undefined——整条详情读不出，
 * 与 `predictions`、`moduleId` 那几次同一个形状。
 *
 * 三组键，名字就是它们的归属：
 * - `writtenKeys`：服务端投影一定写出的键（由契约类型算出，类型加字段则 `tsc` 红）。
 * - `optionalOnTheWire`：服务端总是发（可为 null），但渲染端允许它们缺席——`added` 没有前值、
 *   `removed` 没有现值，旧主进程也可能不发；收紧成必填等于把「少一个键就整条读不出」装回去。
 * - `toleratedKeys`：渲染端认得、服务端今天不发的键。只读容忍，不是「也算写了」。
 */
import type { SnapshotFactChange } from './marketAnalysisEvidenceContracts'

/** 变更条目投给读者的形状（服务端投影、渲染端取值的同一份契约）。 */
export type MarketAnalysisChangeFactView = Readonly<{
  domain: string
  subject: string | null
  metric: string
  unit: string | null
  kind: SnapshotFactChange['kind']
  previousValue: string | number | null
  value: string | number | null
}>

/**
 * 投影里的变更条目 = 上面那 7 个键 + **有才投**的显示名。
 *
 * `subjectLabel` 来自 `SnapshotFactChange.subjectLabel`（`AgentFact.subjectLabel` 一路带下来的事实
 * 自己的名字）：日历观测的 subject 只是它的种类（`economic-indicator`），没有这个名字，读者看到的是
 * 「经济指标」这种谁也不是的名字——渲染端会因此把这类行整行隐去。有值才投，没有就不投，
 * 不造空串。
 */
export type MarketAnalysisChangeFactProjection = MarketAnalysisChangeFactView & Readonly<{ subjectLabel?: string }>

/** 「本次变更」整段的形状（不含渲染端额外容忍的旧字段）。 */
export type MarketAnalysisChangeViewShape = Readonly<{
  facts: readonly MarketAnalysisChangeFactProjection[]
  missingDomainsAdded: readonly string[]
  missingDomainsRemoved: readonly string[]
  caveatsAdded: number
  caveatsRemoved: number
  evidenceRefsAdded: number
  evidenceRefsRemoved: number
}>

const FACT_WRITTEN_COVERAGE: Readonly<Record<keyof MarketAnalysisChangeFactView, true>> = {
  domain: true,
  subject: true,
  metric: true,
  unit: true,
  kind: true,
  previousValue: true,
  value: true
}

const VIEW_WRITTEN_COVERAGE: Readonly<Record<keyof MarketAnalysisChangeViewShape, true>> = {
  facts: true,
  missingDomainsAdded: true,
  missingDomainsRemoved: true,
  caveatsAdded: true,
  caveatsRemoved: true,
  evidenceRefsAdded: true,
  evidenceRefsRemoved: true
}

export const marketAnalysisChangeViewFields = Object.freeze({
  factWrittenKeys: Object.freeze(Object.keys(FACT_WRITTEN_COVERAGE)),
  factOptionalOnTheWire: Object.freeze(['previousValue', 'value']),
  /**
   * `subjectLabel` 是变更事实上本来就有的显示名（`SnapshotFactChange.subjectLabel`，设计 141）。
   * 服务端投影有值才投（`MarketAnalysisChangeFactProjection`），渲染端也用它、用不到才退回可读名；
   * 所以这个键必须在这组里——旧载荷没有它、新载荷有它，两种都要能读，不许因为它在或不在判死。
   */
  factToleratedKeys: Object.freeze(['subjectLabel']),
  viewWrittenKeys: Object.freeze(Object.keys(VIEW_WRITTEN_COVERAGE)),
  /** 旧服务端把变更写成一句紧凑文本时留在这一段上的字段；现在不发，认得不算错。 */
  viewToleratedKeys: Object.freeze(['summary'])
})

/** 渲染端必填的键：服务端一定写、且不能靠缺席表达的（前值/现值另有 `optionalOnTheWire`）。 */
export const marketAnalysisChangeFactRequiredKeys: readonly string[] = Object.freeze(
  marketAnalysisChangeViewFields.factWrittenKeys.filter(
    (key) => !marketAnalysisChangeViewFields.factOptionalOnTheWire.includes(key)
  )
)
