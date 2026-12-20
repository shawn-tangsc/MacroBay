import type { DatabaseSync } from 'node:sqlite'
import type {
  WorkLogRunContentInput,
  WorkLogRunContentProvider
} from '@platform/agent-hall/contracts/workLogRunContent'

import { newsWorkLogContentOf, type NewsWorkLogJudgement } from '../contracts/newsWorkLogContent'
import { newsMarketLinesOf } from './newsMarketLineSource'

/**
 * 写点里「新闻这一支」的内容源（Chief 2026-12-11 收口）。
 *
 * 为什么单独一个模块：`workLogWritePoints.ts` 已经贴着 500 行门禁，而这一段是**跨库**的两步——
 * 先用分析库把运行换回 itemId，再去评分库取判定。两步拆开写，主文件只留一行调用。
 *
 * 两条硬规矩（与 `newsWorkLogContentOf` 同口径）：
 * 1. **拿不到就返回 `undefined`**，不造「内容读不到」这种句子；行由殿的列表判据决定显不显示。
 * 2. 读失败只当拿不到，不抛——写点不该因为一次读不到就把整条运行判死。
 */

/**
 * 一次运行的 itemId 与判读那句「影响哪些市场」：都在这份摘要 payload 里
 * （`newsInterpretation.itemId` 与 `what.whyRelated`，2026-12-13 真库核过）。
 *
 * 只解析一次：同一份 JSON 里两个字段分别给「对象」和「结果」两段用，读两遍等于让两段
 * 可能来自不同版本的 payload。`whyRelated` 不是字符串就当缺。
 */
export function newsRunContentOf(
  database: DatabaseSync,
  runId: string
): Readonly<{ itemId?: string; marketText?: string }> {
  let raw: unknown
  try {
    const row = database
      .prepare('select payload_json from mi_analysis_summaries where analysis_run_id=? order by version desc limit 1')
      .get(runId) as { payload_json?: unknown } | undefined
    raw = row?.payload_json
  } catch {
    return {}
  }
  if (typeof raw !== 'string' || raw.trim() === '') return {}
  try {
    const payload = JSON.parse(raw) as { newsInterpretation?: { itemId?: unknown; what?: { whyRelated?: unknown } } }
    const itemId = payload.newsInterpretation?.itemId
    const whyRelated = payload.newsInterpretation?.what?.whyRelated
    return {
      ...(typeof itemId === 'string' && itemId.trim() !== '' ? { itemId: itemId.trim() } : {}),
      ...(typeof whyRelated === 'string' && whyRelated.trim() !== '' ? { marketText: whyRelated.trim() } : {})
    }
  } catch {
    return {}
  }
}

/**
 * 殿行两段的**唯一拼法**（DB 运行内容路与 `buildWorkRecord` 钩子路共用，§4.1.15 W2）：
 * 标题/受众取判定读口，「影响哪些市场」按 ① 判读原句 → ② 判定读口 markets 的顺序取。
 *
 * 返回的是**写点认的那两个字段名**（`titleParams.object` / `payload.summary`），不是契约里的
 * `{object, summary}`：`appendAction` 只认前两个键，形状不对它不会报错而是**静默丢掉**内容
 * （2026-12-12 实测：注入读口后 `succeeded` 行仍是 `{}`）。契约只负责「怎么拼」，改名这一跳留在这里。
 */
export type NewsWorkRecordFields = Readonly<{
  titleParams: Readonly<Record<string, string>>
  payload: Readonly<Record<string, unknown>>
}>

export type NewsJudgementLookup = (itemId: string) => NewsWorkLogJudgement | undefined

export function newsWorkRecordFieldsOf(input: Readonly<{
  itemId: string | undefined
  /** 判读原句（`newsInterpretation.what.whyRelated`）。 */
  interpretationMarket?: string | undefined
  judgement: NewsWorkLogJudgement | undefined
}>): NewsWorkRecordFields | undefined {
  // 没有判定就整段不写：对象（标题）只有判定读口给得出，只剩半句摘要的行是新的形状，不在这一笔里造。
  if (input.itemId === undefined || input.judgement === undefined) return undefined
  // 「影响哪些市场」① 判读原句 → ② 素材表（写点拿不到素材表句柄，见 newsMarketLineSource）→ ③ 判定读口的 markets。
  // 素材表那一份与判读原句同源（都由 `what.whyRelated` 写入），所以写点这一侧读 ① 就等于读到了 ② 的值。
  const markets = newsMarketLinesOf({
    interpretationMarket: input.interpretationMarket,
    judgementMarkets: input.judgement.markets
  })
  const content = newsWorkLogContentOf(
    input.itemId,
    markets === undefined ? input.judgement : { ...input.judgement, markets }
  )
  if (content === undefined) return undefined
  // 两段都可缺席（Chief 2026-12-12）：缺哪段就不带哪个键，写点据此只写有的那半，
  // 不补空串、不拿标题去填摘要。
  return {
    titleParams: content.object === undefined ? {} : { object: content.object },
    payload: content.summary === undefined ? {} : { summary: content.summary }
  }
}

/**
 * 新闻这一支：运行 → itemId → 判定 → 殿行两段。任一步缺就 `undefined`。
 */
export function newsWorkLogContentOfRun(
  database: DatabaseSync,
  runId: string,
  judgementOf: NewsJudgementLookup | undefined
): NewsWorkRecordFields | undefined {
  if (judgementOf === undefined) return undefined
  const run = newsRunContentOf(database, runId)
  if (run.itemId === undefined) return undefined
  let judgement: NewsWorkLogJudgement | undefined
  try {
    judgement = judgementOf(run.itemId)
  } catch {
    return undefined
  }
  return newsWorkRecordFieldsOf({
    itemId: run.itemId,
    ...(run.marketText === undefined ? {} : { interpretationMarket: run.marketText }),
    judgement
  })
}

/**
 * 平台 `registerWorkLogRunContentProviders` 规范入参的内容 provider（§4.1.15 W2）：
 * 写点只把它放进 provider 列表，能力不感知产品；判定读口从 `input.newsJudgementOf` 取
 * （写点装配时注入，同产品既有路径）。
 */
export const newsWorkLogRunContentProvider: WorkLogRunContentProvider = (
  input: WorkLogRunContentInput
): NewsWorkRecordFields | undefined =>
  newsWorkLogContentOfRun(input.database, input.runId, newsJudgementLookupOf(input.newsJudgementOf))

function newsJudgementLookupOf(value: WorkLogRunContentInput['newsJudgementOf']): NewsJudgementLookup | undefined {
  return typeof value === 'function' ? value as NewsJudgementLookup : undefined
}
