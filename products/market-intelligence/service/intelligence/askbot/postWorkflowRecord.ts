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
 * 4. **第二行是投递结果，写下那一刻就冻结**：禁止回读发布台（保留期清理后，「已发送」会变成「没发」）。
 */
export const POST_OBJECT_FALLBACK = '一条推送的帖子'

const POST_SUMMARY_OPINION_MISSING = '观点未交'

/** 对象：`关于〈标题〉的帖子`；缺标题 → 降级说法＋原因（不许空串、不许 `{}`）。 */
export function postObjectOf(materialTitle: string | undefined): Readonly<{ object: string; objectFallback?: string }> {
  const title = materialTitle?.trim() ?? ''
  if (title === '') return Object.freeze({ object: POST_OBJECT_FALLBACK, objectFallback: 'material-title-missing' })
  return Object.freeze({ object: `关于〈${title}〉的帖子` })
}

/** 成功一单的两行摘要：观点一句 ＋ 已发送（冻结，不回读投递记录）。 */
export function postSuccessSummary(judgment: string | undefined): Readonly<{ summary: string; summaryFallback?: string }> {
  const line = judgment?.trim() ?? ''
  if (line === '') return Object.freeze({ summary: `${POST_SUMMARY_OPINION_MISSING}\n已发送`, summaryFallback: 'judgment-missing' })
  return Object.freeze({ summary: `${line}\n已发送` })
}

/**
 * 失败一单的摘要：**必须点名卡在哪一步**（用同一份步骤中文名闭集），只写「失败」等于没写。
 * 驳回是有结论的拒绝（不是没写出来），单列一句，不说「卡在」。
 */
export function postFailureSummary(code: string, step: string): string {
  if (code === 'draft-rejected') return '未发送 · 判断不能出稿'
  return `未发送 · 卡在「${postStepLabel(step)}」`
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
