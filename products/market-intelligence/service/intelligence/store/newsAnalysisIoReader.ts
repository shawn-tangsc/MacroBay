import type { DatabaseSync } from 'node:sqlite'
import { gunzipSync } from 'node:zlib'

/**
 * 这次判读的**六问原文**读口（用户 2026-12-13：「那么多问的结果留痕了吗？」——留了，
 * 在 `mi_analysis_io`：每次模型调用一行，题面与答复各一段 gzip）。
 *
 * 只做三件事：按 `call_index` 取行、gunzip 出文本、把第几问翻成读者能读的名字。
 * 硬规矩：**解压失败 / 该问没有答复 → 这一条缺席**，不写「未回答」这类占位；整表读不出来
 * 就返回 `undefined`（调用方整块不画），不抛。
 */

export type AnalysisQuestionAnswer = Readonly<{
  /** 第几问（1 起）。 */
  index: number
  /** 问的是什么（人话，按第几问固定映射）。 */
  name: string
  /** 模型原文答复。 */
  answer: string
  /** 题面要点（压缩前文本的前 120 字，供「展开看题目」用）。 */
  promptExcerpt?: string
}>

/** 第几问 → 人话名。顺序即题面顺序（事实 / 影响哪个市场 / 读数核对 / 失效条件 / 受众 / 是否转深评）。 */
const questionNames: readonly string[] = Object.freeze([
  '这条新闻是什么',
  '影响哪个市场',
  '读数核对',
  '什么情况下这个看法会变',
  '谁最该关注',
  '值不值得转深评'
])

/** 题面要点：消息数组里**最后一条 user 的内容**的前 120 字；解析不出就不给（不回显原始 JSON）。 */
function promptExcerptOf(raw: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return undefined
    const users = parsed.filter((message): message is { role?: unknown; content?: unknown } => typeof message === 'object' && message !== null && (message as { role?: unknown }).role === 'user')
    const last = users.at(-1)
    const content = typeof last?.content === 'string' ? last.content.trim() : ''
    return content.length === 0 ? undefined : content.slice(0, 120)
  } catch {
    return undefined
  }
}

function textOfGzip(blob: unknown): string | undefined {
  if (!(blob instanceof Uint8Array)) return undefined
  try {
    const text = gunzipSync(blob).toString('utf8').trim()
    return text.length === 0 ? undefined : text
  } catch {
    return undefined
  }
}

export function newsAnalysisIoQuestionsOf(database: DatabaseSync, runId: string): readonly AnalysisQuestionAnswer[] | undefined {
  let rows: { call_index?: unknown; prompt_gzip?: unknown; output_gzip?: unknown }[]
  try {
    rows = database
      .prepare('select call_index, prompt_gzip, output_gzip from mi_analysis_io where analysis_run_id=? order by call_index asc')
      .all(runId) as { call_index?: unknown; prompt_gzip?: unknown; output_gzip?: unknown }[]
  } catch {
    return undefined
  }
  if (rows.length === 0) return undefined
  const answers: AnalysisQuestionAnswer[] = []
  for (const row of rows) {
    const index = Number(row.call_index)
    if (!Number.isInteger(index) || index < 1) continue
    // 没有答复的那一问不画：它是「这次没答」，不是「答了空」。
    const answer = textOfGzip(row.output_gzip)
    if (answer === undefined) continue
    const prompt = textOfGzip(row.prompt_gzip)
    answers.push({
      index,
      name: questionNames[index - 1] ?? `第 ${index} 问`,
      answer,
      ...(prompt === undefined ? {} : ((): { promptExcerpt?: string } => {
        const excerpt = promptExcerptOf(prompt)
        return excerpt === undefined ? {} : { promptExcerpt: excerpt }
      })())
    })
  }
  return answers.length === 0 ? undefined : answers
}
