import type { DatabaseSync } from 'node:sqlite'

import { newsWorkLogContentOf, type NewsWorkLogContent, type NewsWorkLogJudgement } from '../../../contracts/newsWorkLogContent'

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

/** 一次运行的 itemId：摘要 payload 里 `newsInterpretation.itemId` 就是它（2026-12-11 真库核过）。 */
export function newsItemIdOfRun(database: DatabaseSync, runId: string): string | undefined {
  let raw: unknown
  try {
    const row = database
      .prepare('select payload_json from mi_analysis_summaries where analysis_run_id=? order by version desc limit 1')
      .get(runId) as { payload_json?: unknown } | undefined
    raw = row?.payload_json
  } catch {
    return undefined
  }
  if (typeof raw !== 'string' || raw.trim() === '') return undefined
  try {
    const payload = JSON.parse(raw) as { newsInterpretation?: { itemId?: unknown } }
    const itemId = payload.newsInterpretation?.itemId
    return typeof itemId === 'string' && itemId.trim() !== '' ? itemId.trim() : undefined
  } catch {
    return undefined
  }
}

/**
 * 新闻这一支：运行 → itemId → 判定 → 殿行两段。任一步缺就 `undefined`。
 *
 * 返回的是**写点认的那两个字段名**（`titleParams.object` / `payload.summary`），不是契约里的
 * `{object, summary}`：`appendAction` 只认前两个键，形状不对它不会报错而是**静默丢掉**内容
 * （2026-12-12 实测：注入读口后 `succeeded` 行仍是 `{}`）。契约只负责「怎么拼」，改名这一跳留在这里。
 */
export function newsWorkLogContentOfRun(
  database: DatabaseSync,
  runId: string,
  judgementOf: ((itemId: string) => NewsWorkLogJudgement | undefined) | undefined
): Readonly<{ titleParams: Readonly<Record<string, string>>; payload: Readonly<Record<string, unknown>> }> | undefined {
  if (judgementOf === undefined) return undefined
  const itemId = newsItemIdOfRun(database, runId)
  if (itemId === undefined) return undefined
  let judgement: NewsWorkLogJudgement | undefined
  try {
    judgement = judgementOf(itemId)
  } catch {
    return undefined
  }
  const content: NewsWorkLogContent | undefined = newsWorkLogContentOf(itemId, judgement)
  if (content === undefined) return undefined
  // 两段现在都可缺席（Chief 2026-12-12）：缺哪段就不带哪个键，写点据此只写有的那半，
  // 不补空串、不拿标题去填摘要。
  return {
    titleParams: content.object === undefined ? {} : { object: content.object },
    payload: content.summary === undefined ? {} : { summary: content.summary }
  }
}
