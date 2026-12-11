import type { AskBotRecord } from './askBotWorkLogSink'
import { postStepLabel } from './postWorkflowTimeouts'

/**
 * 殿上「写帖 · 关于〈…〉的帖子」与两行摘要的**唯一组装点**（2026-12-11 Chief 定，用户：殿上那格只有「打卡」没有内容）。
 *
 * 四条边界，都是被人踩过的：
 * 1. **对象取素材标题全文**：不预截断、不剥书名号——写入时截，点开看到的也是残句，读者会以为标题就长那样。
 *    取不到标题就写「一条推送的帖子」并留原因；**留空不等于确实没有**，空 `{}` 一律不合格。
 * 2. **「写帖 · 」前缀与模板不进库**：库里只存主题，界面按 i18n 键拼一次，否则会变成「写帖 · 写帖 · …」。
 * 3. **摘要第一行是巳蛇自己给的判断**（Q7 回执那一行，程序原样存），**不许从正文里截首句**——
 *    取首句也是内容判断；拿不到就降级并记原因，不猜。
 * 4. **第二行是投递结果，写下那一刻就冻结**：禁止回读发布台（保留期清理后，「已交回」会变成「没交回」）。
 */
export const POST_OBJECT_FALLBACK = '一条推送的帖子'

const POST_SUMMARY_OPINION_MISSING = '观点未交'

/** 对象：`关于〈标题〉的帖子`；缺标题 → 降级说法＋原因（不许空串、不许 `{}`）。 */
export function postObjectOf(materialTitle: string | undefined): Readonly<{ object: string; objectFallback?: string }> {
  const title = materialTitle?.trim() ?? ''
  if (title === '') return Object.freeze({ object: POST_OBJECT_FALLBACK, objectFallback: 'material-title-missing' })
  return Object.freeze({ object: `关于〈${title}〉的帖子` })
}

/**
 * 成功一单的两行摘要：观点一句 ＋ **已交回**（冻结，不回读投递记录）。
 *
 * 第二行用「已交回」不用「已发送」：「已发」只留给真上线那一步（记自媒体运营台账），
 * 交回只是一条成稿交回去了——两件事不能在殿上长成同一个词（自媒体运营 2026-12-11 定）。
 */
export function postSuccessSummary(judgment: string | undefined): Readonly<{ summary: string; summaryFallback?: string }> {
  const line = judgment?.trim() ?? ''
  if (line === '') return Object.freeze({ summary: `${POST_SUMMARY_OPINION_MISSING}\n已交回`, summaryFallback: 'judgment-missing' })
  return Object.freeze({ summary: `${line}\n已交回` })
}

/**
 * 没交回的两句（三句固定口径里的后两句，自媒体运营 2026-12-11 定）：
 * - 判了不出（Q0 答不能）→「未交回 · 不能：哪条没过」——**这是合格交付，不是出错**；
 * - 超时／失败 →「失败 · 卡在〈步骤中文名〉」——必须点名卡在哪一步，只写「失败」等于没写。
 */
export function postFailureSummary(code: string, step: string, detail?: string): string {
  if (code === 'draft-rejected') {
    const reason = detail?.trim() ?? ''
    const sentence = reason === '' ? '不能：哪条没过' : reason.startsWith('不能') ? reason : `不能：${reason}`
    return `未交回 · ${sentence}`
  }
  return `失败 · 卡在「${postStepLabel(step)}」`
}

/** 一行 `mi_work_log` 的载荷：对象、两行摘要、过程与成稿原样（不解析子字段）。 */
export function postRecordOf(input: Readonly<{
  status: 'succeeded' | 'refused' | 'failed'
  deliverable: string
  processText: string | null
  summary: string
  summaryFallback?: string
  object: string
  objectFallback?: string
  botName: string
  requestKey: string
  at: number
}>): AskBotRecord {
  return Object.freeze({
    kind: 'post',
    status: input.status,
    processText: input.processText,
    deliverable: input.deliverable,
    botName: input.botName,
    requestKey: input.requestKey,
    at: input.at,
    object: input.object,
    ...(input.objectFallback === undefined ? {} : { objectFallback: input.objectFallback }),
    summary: input.summary,
    ...(input.summaryFallback === undefined ? {} : { summaryFallback: input.summaryFallback })
  })
}
