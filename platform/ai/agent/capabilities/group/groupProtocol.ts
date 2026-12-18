/**
 * 群任务通用协议（G0，2026-12-18 从产品 askbot 提到平台能力门面）：
 * 只有回执前缀、解析器与协议句；公告正文与文案默认值归各产品线。
 */
import type { AskOtherResult } from '../askBot'

export const GROUP_REPLY_PREFIX = 'GROUP:'
export const DISSOLVE_REPLY_PREFIX = 'DISSOLVE:'
export const NOTICE_REPLY_PREFIX = 'NOTICE:'

/** 建群的宿主：应用内主 Bot（不是团队里那个生肖角色）。 */
export const GROUP_HOST_BOT = '小道童一卦'

/**
 * 群公告的硬上限 2000 字符；自己的软上限留余量 1800。**超软上限直接抛错**，
 * 不许截断、不许静默。
 */
export const GROUP_NOTICE_HARD_LIMIT = 2000
export const GROUP_NOTICE_SOFT_LIMIT = 1800

export function firstPrefixedLine(text: string, prefix: string): string | null {
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim()
    if (!line.startsWith(prefix)) continue
    const value = line.slice(prefix.length).trim()
    if (value !== '') return value
  }
  return null
}

/**
 * 从回复里取群名：**只认以 `GROUP:` 开头的那一行**（去掉前缀与空白）。
 * 没这行、或前缀后为空 → `null`。
 */
export function parseGroupReply(text: string): string | null {
  const line = firstPrefixedLine(text, GROUP_REPLY_PREFIX)
  if (line === null) return null
  // 建群与设公告合成一次调用，回执一行 `GROUP:<群名>｜NOTICE:ok|fail:<原因>`；群名取竖线前那段。
  const name = line.split(/[｜|]/u)[0]?.trim() ?? ''
  return name === '' ? null : name
}

/** 建群那一行里带的公告状态：`ok` / `fail`（带原因）/ `absent`（老回执没有这一段）。 */
export function parseGroupNoticeStatus(text: string): Readonly<{ status: 'ok' | 'fail' | 'absent'; reason?: string }> {
  const line = firstPrefixedLine(text, GROUP_REPLY_PREFIX)
  if (line === null) return Object.freeze({ status: 'absent' as const })
  const tail = line.split(/[｜|]/u).slice(1).join('｜').trim()
  if (tail === '') return Object.freeze({ status: 'absent' as const })
  const body = tail.startsWith(NOTICE_REPLY_PREFIX) ? tail.slice(NOTICE_REPLY_PREFIX.length).trim() : tail
  const lower = body.toLowerCase()
  if (lower.startsWith('ok')) return Object.freeze({ status: 'ok' as const })
  // 设了但读不回来：按已设上处理，只在调用方记 notice-unverified。
  if (lower.startsWith('setup-only')) return Object.freeze({ status: 'ok' as const, reason: 'setup-only' })
  const reason = /fail:?\s*(.*)$/u.exec(body)?.[1]?.trim() ?? ''
  return Object.freeze({ status: 'fail' as const, ...(reason === '' ? {} : { reason }) })
}

/** 解散回执：有 `DISSOLVE:` 行就算成；没有不算失败（解散失败只记日志）。 */
export function parseDissolveReply(text: string): boolean {
  return firstPrefixedLine(text, DISSOLVE_REPLY_PREFIX) !== null
}

/** 请主 Bot 建群的那一句（目标按角色全名解析：小道童一卦；成员全部点名；公告内容由调用方给）。 */
export function buildGroupRequestGoal(groupName: string, members: readonly string[], notice: string): string {
  return [
    `请建一个群聊：群名「${groupName}」，你当管理员，群成员：${members.join('、')}。`,
    '建好后立刻把下面这段设为群公告，原样照设、不要改写、不要补充：',
    notice,
    `两件都做完只回一行：${GROUP_REPLY_PREFIX}<群名>｜${NOTICE_REPLY_PREFIX}ok；`,
    `公告设不上就回：${GROUP_REPLY_PREFIX}<群名>｜${NOTICE_REPLY_PREFIX}fail:<原因>，但不许因此不建群。`
  ].join('\n')
}

/** 发完解散的那一句（失败只记日志，不影响帖子已发的事实）。 */
export function buildDissolveRequestGoal(groupName: string): string {
  return [
    `请解散群聊「${groupName}」，归档后不再用。`,
    `做完只回一行：${DISSOLVE_REPLY_PREFIX}${groupName}`
  ].join('\n')
}

export function buildGroupNoticeRequestGoal(groupName: string, notice: string, expectedEcho: string): string {
  // **超软上限直接抛错**：截断或静默会让群里跑在一份缺规则/空公告上。
  if (notice.length > GROUP_NOTICE_SOFT_LIMIT) {
    throw new Error(`group-notice-too-long: ${notice.length} chars > ${GROUP_NOTICE_SOFT_LIMIT}`)
  }
  return [
    `请把群「${groupName}」的群公告设为下面这段，原样照设、不要改写、不要补充（群公告上限 ${GROUP_NOTICE_SOFT_LIMIT} 字内）：`,
    notice,
    `设完用 list_bots 读回本群（返回里能看到群公告开头），确认第一句「${expectedEcho}」读得到；`,
    `读得到只回一行：${NOTICE_REPLY_PREFIX}ok ${expectedEcho}；`,
    `设定本身被拒（超长、没权限）只回一行：${NOTICE_REPLY_PREFIX}fail:<原因>；`,
    `只是这个工具读不回来（不是设定失败）回一行：${NOTICE_REPLY_PREFIX}setup-only——按已设上处理，不要报警、不要改规矩。`
  ].join('\n')
}

/** 公告回执三态：`ok`／`setup-only`（设了但读不回来）／`fail`。读不回来按已设上处理，只记 warn。 */
export function parseNoticeResult(text: string, expectedEcho: string): 'ok' | 'setup-only' | 'fail' {
  const reply = firstPrefixedLine(text, NOTICE_REPLY_PREFIX)
  if (reply === null) return 'fail'
  const body = reply.trim()
  const lower = body.toLowerCase()
  if (lower.startsWith('setup-only')) return 'setup-only'
  // 只认 `NOTICE:ok <第一句>`：回了 ok 但读不回那句，不算确认。
  if (lower.startsWith('ok') && body.includes(expectedEcho)) return 'ok'
  return 'fail'
}

/** 公告回执：`ok` 才算回读确认到；`setup-only` 只记 warn，不卡建群与发帖。 */
export function parseNoticeReply(text: string, expectedEcho: string): boolean {
  return parseNoticeResult(text, expectedEcho) === 'ok'
}

export type GroupRequestRunner = Readonly<{
  requestKey: string
  overBudget: () => boolean
  askOther: (goal: Readonly<{ botName: string; goal: string }>) => Promise<AskOtherResult>
  withDeadline: (work: Promise<AskOtherResult>) => Promise<AskOtherResult>
  logStep: (step: string, chars: number, outcome: string, ms: number) => void
  now: () => number
}>

/** 从回执里取「为什么没设上」：`NOTICE:fail:<原因>` 优先，否则记未确认。 */
function noticeFailureReason(text: string): string {
  const fail = /NOTICE:fail:?\s*(.*)$/mu.exec(text)
  const reason = fail?.[1]?.trim() ?? ''
  return reason === '' ? 'not-acknowledged' : reason
}

/**
 * 设群公告：成功必须回读确认过（`parseNoticeReply` 要求回执带公告第一句），
 * 失败要具名（`notice-failed`）并在群里说一句——**不许静默**。
 */
export async function runGroupNotice(
  input: GroupRequestRunner & Readonly<{ groupName: string; notice: string; expectedEcho: string }>
): Promise<Readonly<{ ok: boolean; reason?: string }>> {
  const goal = buildGroupNoticeRequestGoal(input.groupName, input.notice, input.expectedEcho)
  const begin = input.now()
  const fail = async (reason: string): Promise<Readonly<{ ok: false; reason: string }>> => {
    console.warn('askbot-group-notice-failed', { requestKey: input.requestKey, reason })
    console.warn(JSON.stringify({ marker: 'notice-failed', requestKey: input.requestKey, reason }))
    await input.askOther({
      botName: GROUP_HOST_BOT,
      goal: `请在群里发一句：【公告没设上】${reason}——先按公告里的规矩继续，不用等。`
    }).catch(() => undefined)
    return Object.freeze({ ok: false as const, reason })
  }
  try {
    const replied = input.overBudget()
      ? ({ ok: false as const, code: 'budget-exceeded' as const })
      : await input.withDeadline(input.askOther({ botName: GROUP_HOST_BOT, goal }))
    const result = replied.ok && replied.status === 'ok' ? parseNoticeResult(replied.text, input.expectedEcho) : 'fail'
    input.logStep('group-notice', goal.length, result === 'ok' ? 'ok' : 'failed', input.now() - begin)
    if (result === 'ok') return Object.freeze({ ok: true as const })
    if (result === 'setup-only') {
      // 设定发出去了、只是工具读不回来：按已设置处理，只留证据。
      console.warn('askbot-group-notice-unverified', { requestKey: input.requestKey, groupName: input.groupName })
      console.warn(JSON.stringify({ marker: 'notice-unverified', requestKey: input.requestKey }))
      return Object.freeze({ ok: true as const })
    }
    return await fail(replied.ok ? noticeFailureReason(replied.text) : replied.code)
  } catch (error) {
    input.logStep('group-notice', goal.length, 'failed', input.now() - begin)
    return await fail(error instanceof Error ? error.message : String(error))
  }
}
