/**
 * 成品文案的**组装端守卫**（Chief 2026-12-07 定：组装端 fail-fast，投递端零审查）。
 *
 * 为什么搬到这里：投递层曾经替内容源做内容审查——判成「可疑」就把整条替换成「有一条新通知」。
 * 结果是正文里带 `www.singstat.gov.sg` 的日历播报被判死，读者收到一句没有内容的话，而上游的
 * 组装缺陷被这层兜底掩盖了整整一天。现在分工是：
 * - **组装端**（各产品的请求构建器）在产出成品后立即调这里；有问题就**构建失败**，不带病出门；
 * - **投递端**（`notificationRuntimeDelivery`）只负责把这份字交到读者手里，命中问题只记诊断。
 *
 * 三类机器残留是**缺陷**，不是「我不认识的写法」：
 * 1. `empty`：整段一个字都没有（三段全空）；
 * 2. `placeholder`：留着没填的 `{taskName}`；
 * 3. `key-only`：整串就是一个 i18n 键（`notification.event.x` 这种全小写点号串）。
 *
 * 另有一个**可疑但可发**的标记 `action-directive`：句子里出现「点开看全文」这类指向本条通知的
 * 动作承诺，手机上兑现不了。它进返回值是为了让构建器自己决定（日报导读的做法是整段拿掉），
 * 但仍然算缺陷——构建器不该把做不到的动作写进手机推送。
 */
export const COPY_DEFECT_CODES = ['empty', 'placeholder', 'key-only', 'action-directive'] as const

export type CopyDefectCode = (typeof COPY_DEFECT_CODES)[number]

export type CopyField = 'title' | 'body' | 'reason'

export type CopyDefect = Readonly<{ field: CopyField; code: CopyDefectCode; excerpt: string }>

/** 一句成品（三段）。产品构建器直接把手里的 rendered 一份传进来。 */
export type RenderedCopyEntry = Readonly<{ title: string; body: string; reason: string }>

const PLACEHOLDER = /\{\s*\w+\s*\}/u
/** 整串就是一个键：全小写、点号/短横分段、没有空格标点中文。 */
const KEY_ONLY = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+){2,}$/u
/** 指向本条通知的动作承诺（与平台唯一一份判定同源，不另立词表）。 */
const ACTION_PATTERNS: readonly RegExp[] = [
  /点开/u, /点一下/u, /点这里/u, /点击/u, /点它/u,
  /查看详情/u, /打开详情/u, /看全文/u, /查看全文/u, /打开全文/u,
  /\bopen\s+(it|this|that)\b/iu, /\btap\s+(it|this|that|here)\b/iu,
  /\bclick\s+(it|this|that|here|to)\b/iu, /\bview\s+details\b/iu
]

/** 一段文本的可疑点；没命中返回 `null`。 */
export function copyDefectOfText(text: string): CopyDefectCode | null {
  const trimmed = text.trim()
  if (trimmed.length === 0) return 'empty'
  if (PLACEHOLDER.test(trimmed)) return 'placeholder'
  if (KEY_ONLY.test(trimmed)) return 'key-only'
  return ACTION_PATTERNS.some((pattern) => pattern.test(trimmed)) ? 'action-directive' : null
}

/**
 * 一份成品的全部缺陷（空数组＝可发）。`empty` 只在**三段全空**时算——单个字段空是允许的，
 * 正文承载内容，标题可以在别处补齐。
 */
export function copyDefectsOf(entry: RenderedCopyEntry): readonly CopyDefect[] {
  if ([entry.title, entry.body, entry.reason].every((text) => text.trim().length === 0)) {
    return [{ field: 'body', code: 'empty', excerpt: '' }]
  }
  const defects: CopyDefect[] = []
  for (const field of ['title', 'body', 'reason'] as const) {
    const code = copyDefectOfText(entry[field])
    if (code === 'empty') continue
    if (code !== null) defects.push({ field, code, excerpt: entry[field].slice(0, 40) })
  }
  return defects
}

/** 构建器的断言入口：有缺陷就抛，消息里带字段与码（不含整句正文）。 */
export function assertDeliverableCopy(entry: RenderedCopyEntry): void {
  const defects = copyDefectsOf(entry)
  if (defects.length === 0) return
  const detail = defects.map((defect) => `${defect.field}:${defect.code}`).join(',')
  throw new Error(`notification-copy-undeliverable:${detail}`)
}
