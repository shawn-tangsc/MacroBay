import type { AskOtherResult } from '@platform/desktop/main/bypassEmbed/askBotCrossAsk'

import { agentRoles, deputyRoles } from '../../../contracts/agentRoles'
import {
  GROUP_HOST_BOT, GROUP_NAME_TITLE_MAX_CHARS, buildGroupName, buildGroupRequestGoal, groupMemberNames
} from '../askbot/publishGroupRequest'
import { GROUP_CREATE_TIMEOUT_MS, createGroupWithProbes } from '../askbot/groupCreate'

/**
 * **一件事一个群**在日历取证线上的落点（用户 2026-12-11）：只给读者**手动派**的那一条建群。
 *
 * 三条边界：
 * 1. **旁路**：建群失败/回执解析不出，只是「群未建·原因」，**绝不把一次已经落库的取证判成失败**；
 * 2. **只借协议**：`GROUP:` 回执与「请建群」的目标句一律走 `publishGroupRequest` 那一处实现，
 *    本模块不另写一套前缀/解析；
 * 3. **不碰队列、不碰落库**：它只负责「请主 Bot 建群 → 解析群名 → 返回三态」，写 `group_name` 由调用方做。
 */
export const CALENDAR_EVIDENCE_GROUP_PREFIX = '取证·'

/**
 * 取证群的开群范围（用户 2026-12-12 定，Chief 转达）：
 *
 * - 读者手动派的那几条（详情行尾查询、顶部「补今天缺的」）**一任务一群**，不受这里影响；
 * - 后台自动每 10 分钟一拍**默认不建群**：群里没有活人在交接，一小时六拍会把侧栏撑满。
 *
 * 要开就改这一处（false → true），不许散在各个分支里；改开之后还需要给那一拍注入建群口，
 * 否则 `requestGroup` 不存在，只会落一行 `groups-not-available` 日志。
 */
/**
 * 自动拍子要不要建群。**默认关**（用户 2026-12-12 定：不建群了——每次任务开始前开一个新 part，
 * 任务结束把结论与证据落库、part 收成档案；群只增加配额与侧栏噪音，换不来任何交接价值）。
 *
 * 建群代码保留（以后可能给「需要人接手」的任务开回来），但默认不调用；这是唯一开关，
 * 别处不许各写一份。
 */
export const calendarEvidenceGroupPolicy = Object.freeze({ groupsForScheduledBackfill: false })

/** 请主 Bot 建群用的入口（与巳蛇同一个形状）。 */
export type EvidenceGroupAskBot = (input: Readonly<{ goal: string }>) => Promise<AskOtherResult>

export type EvidenceGroupRequest =
  | Readonly<{ state: 'created'; groupName: string }>
  | Readonly<{ state: 'unavailable'; reason: string }>
  | Readonly<{ state: 'not-requested' }>

/**
 * 群成员：宿主 ＋ 丑牛 ＋ 它名下的取证小弟（名字从角色表取，**这里不出现任何名字字面量**）。
 * 丑牛的 zodiacKey 是 `zodiac-ox`；小弟名单从 `deputyRoles` 里「跟随丑牛」的那些派生。
 */
export function evidenceGroupMembers(): Readonly<{ names: readonly string[]; missing: readonly string[] }> {
  return groupMemberNames({
    ownerAgentId: 'zodiac-ox',
    helperAgentIds: deputyRoles.filter((role) => role.ownerAgentId === 'zodiac-ox').map((role) => role.agentId)
  })
}

/**
 * 群名里的指标名（用户 2026-12-12 定，Chief 转达）：
 *
 * - **保留大写拉丁缩略词**（CPI / PPI / GDP / PCE / PMI / ADP / FOMC 这类 2–5 个大写字母）——
 *   删掉它们会让同刻两条指标「中文恰好相同」时同名，人进群分不清是哪一条；
 * - 去掉的仍是**长英文串、uuid、带连字符的 id、整串指标码**（`US.CPI.NSA.YOY` 不许整串进群名）。
 *
 * 与巳蛇「发稿·」那套的分工：`publishGroupRequest.chineseTitleOf` 一个字的改动都没有，
 * 取证群自己的命名规则只在这里，两套不互相影响。
 */
export function evidenceGroupTitleOf(eventName: string | undefined): string {
  const text = sanitizeEvidenceTitle(eventName ?? '')
  return text === '' ? '' : truncateKeepingAbbreviation(text, GROUP_NAME_TITLE_MAX_CHARS)
}

/** uuid / 指标码 / 连字符 id / 英文长串 / 小写英文词 / 编号 / 标点一律去掉，只留中文与 2–5 位大写缩略词。 */
function sanitizeEvidenceTitle(raw: string): string {
  return raw
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/giu, ' ')
    // 整串指标码（US.CPI.NSA.YOY）：点分大写码不留，`CPI` 这种单段缩略词不在此列。
    .replace(/\b[A-Z]{2}(?:\.[A-Z0-9_]+){2,}\b/gu, ' ')
    .replace(/\b[0-9A-Za-z]+(?:-[0-9A-Za-z]+){1,}\b/gu, ' ')
    .replace(/\b[A-Za-z]{6,}\b/gu, ' ')
    .replace(/\b[a-z]{2,}\b/gu, ' ')
    .replace(/\b\d+\b/gu, ' ')
    .replace(/[（）()【】「」《》\[\]{}<>·,，。、;；:：!！?？/\\|_=+*&^%$#@~`"']/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

/**
 * 截断到上限，**但先把缩略词保住**：切口落进缩略词就整词留；前面的中文按开头留（指标名从国家/品种开始）。
 * 截完去掉首尾空格与「·」，不留在半个词上、不以分隔点结尾。
 */
function truncateKeepingAbbreviation(text: string, max: number): string {
  if (text.length <= max) return trimSeparators(text)
  const match = /\b[A-Z]{2,5}\b/u.exec(text)
  if (match === null) return trimSeparators(text.slice(0, max))
  const abbr = match[0]
  const room = max - abbr.length - 1
  if (room <= 0) return abbr
  const before = text.slice(0, match.index).trim()
  // 缩略词在最前面就只写缩略词（不补空格）；否则「中文开头段 + 空格 + 缩略词」。
  return trimSeparators(before === '' ? abbr : `${before.slice(0, room).trim()} ${abbr}`)
}

function trimSeparators(text: string): string {
  return text.replace(/^[·\s]+|[·\s]+$/gu, '')
}

/**
 * 取证群公告（Chief 2026-12-12 拍 A，≤300 字）：只放四样——这单是谁、谁交给谁、干完就停、
 * 值写进哪里。**技能里已有的内容一个字都不写**（重复就是每轮白烧 token），不写名单、不写「你自己说了算」。
 *
 * 为什么随建群请求一起给：取证群里没人干活，为一句公告单开一轮问答等于给没有读者的确认加一层契约。
 */
export const EVIDENCE_GROUP_NOTICE_MAX_CHARS = 300

export function evidenceGroupNoticeOf(input: Readonly<{
  eventName?: string
  periodKey?: string
  /** 谁交给谁：主人与小弟分开给（成员表第一格是宿主，不能拿来当主人）。 */
  owner: string
  helpers: readonly string[]
}>): string {
  const subject = evidenceGroupTitleOf(input.eventName)
  const who = subject === '' ? '这一条取证' : subject
  const period = (input.periodKey ?? '').trim()
  const owner = input.owner
  const helpers = input.helpers.join('、')
  const notice = [
    `这单：${who}${period === '' ? '' : ` · ${period} 期`}。`,
    `交给谁：${owner} → ${helpers === '' ? '取证小弟' : helpers}。`,
    '干完就停：不追问、不改标的。',
    `结果写进十二生肖殿的${owner}名下，群里不用回话。`
  ].join('\n')
  // 上限按**字符**量（中英都算一个），超了就截断到最后一个完整句子，绝不让它撑破群公告。
  return notice.length <= EVIDENCE_GROUP_NOTICE_MAX_CHARS
    ? notice
    : `${notice.slice(0, EVIDENCE_GROUP_NOTICE_MAX_CHARS - 1).replace(/[，、。；\s]+$/u, '')}…`
}

/** 群名：`取证·<指标名>`；拿不到任何可用的名字就用时分兜底（不许出现 uuid 或英文长串）。 */
export function evidenceGroupNameOf(eventName: string | undefined, nowMs: number): string {
  const title = evidenceGroupTitleOf(eventName)
  return title === ''
    ? buildGroupName({ now: nowMs, namePrefix: CALENDAR_EVIDENCE_GROUP_PREFIX })
    : `${CALENDAR_EVIDENCE_GROUP_PREFIX}${title}`
}

/**
 * 请主 Bot 建群。**没接入口就是 `not-requested`**（装配处没接线不算失败，也不建群）。
 * 只认整行 `GROUP:<群名>`：解析不出、抛错、超时一律 `unavailable`，理由带出来给记录用。
 */
export async function requestEvidenceGroup(input: Readonly<{
  askBot?: EvidenceGroupAskBot
  eventName?: string
  /** 这一条的期次（`2026-11` 这种）：公告里要写清「这单是谁」，群名里不带期次。 */
  periodKey?: string
  nowMs: number
  timeoutMs?: number
  /** 用例注入一张缺角色的表。 */
  roles?: Parameters<typeof groupMemberNames>[0] extends infer T ? T extends { roles?: infer R } ? R : never : never
}>): Promise<EvidenceGroupRequest> {
  if (input.askBot === undefined) return Object.freeze({ state: 'not-requested' })
  const members = groupMemberNames({
    ownerAgentId: 'zodiac-ox',
    helperAgentIds: deputyRoles.filter((role) => role.ownerAgentId === 'zodiac-ox').map((role) => role.agentId),
    ...(input.roles === undefined ? {} : { roles: input.roles })
  })
  const groupName = evidenceGroupNameOf(input.eventName, input.nowMs)
  // 公告里的「交给谁」用角色全名（主人 + 其下小弟），不拿成员表第一格当主人（那是宿主）。
  const titles = evidenceGroupMemberTitles()
  /**
   * **建群一律走 `askbot/groupCreate.ts` 那一处 canonical 行为**（Chief 2026-12-12 接口口径）：
   * 90 秒单问闸（建群＋拉人本来就慢，45 秒闸会把「其实建成了」判成失败，真机撞过一次）、
   * 超时补问最多两次、补问回 `GROUP:` 认成功并记迟到回执、回 `NONE` 才失败。
   * 这里只把结果翻成日历线的三态，**不另写一套建群行为**。
   */
  const timeoutMs = input.timeoutMs ?? GROUP_CREATE_TIMEOUT_MS
  const askBot = input.askBot
  let outcome: Awaited<ReturnType<typeof createGroupWithProbes>>
  try {
    outcome = await createGroupWithProbes({
    hostName: GROUP_HOST_BOT,
    /**
     * **公告随同一次建群请求交代**（Chief 2026-12-12 拍 A）：取证群是给人事后进去看的档案，
     * 不是给人干活的场子——所以公告塞进同一个 goal，**不单开一轮问答、不新增 `NOTICE:ok` 回执**。
     */
    goal: `${buildGroupRequestGoal(groupName, members.names)}\n\n群公告（请原样设为群公告）：\n${
      evidenceGroupNoticeOf({ ...(input.eventName === undefined ? {} : { eventName: input.eventName }),
        ...(input.periodKey === undefined ? {} : { periodKey: input.periodKey }),
        owner: titles[0] ?? members.names[1] ?? '',
        helpers: titles.slice(1) })}`,
    // 平台入口要 `{botName, goal}`，回 `AskOtherResult`（`ok:true` 还要带 `status`）。
    // 只有 `text`、没有 `ok` 的回执按成功处理（老入口就是这种形状，不许被当成失败）。
    askOther: async (goal) => {
      const reply = await askBot({ goal: goal.goal }) as
        Readonly<{ ok?: boolean; text?: string; code?: string; status?: 'ok' | 'empty' | 'timeout' | 'failed' }>
      return reply.ok === false
        ? { ok: false as const, code: reply.code ?? 'ask-bot-failed' }
        : { ok: true as const, text: reply.text ?? '', status: reply.status ?? 'ok' }
    },
    deadline: async (work) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const raced = await Promise.race([
        work.then((value) => ({ ok: true as const, value })),
        new Promise<{ ok: false }>((resolve) => {
          timer = setTimeout(() => resolve({ ok: false }), timeoutMs)
          timer.unref?.()
        })
      ])
      if (timer !== undefined) clearTimeout(timer)
      return raced
    },
    // 日历线这一路没有预算闸（一次点击最多三问），恒 false；不新造一个装样子的预算。
    overBudget: () => false,
    // 迟到回执由调用方按 `lateReceipt` 记；步骤日志不进 console。
    log: () => undefined,
    requestKey: `calendar-evidence:${groupName}`
    })
  } catch (error) {
    // 入口自己抛错：原因带出来，取证照常跑（建群失败不是取证失败）。
    return Object.freeze({
      state: 'unavailable', reason: error instanceof Error ? error.message.slice(0, 80) : 'threw'
    })
  }
  if (outcome.name !== undefined) {
    return Object.freeze({
      state: 'created', groupName: outcome.name,
      ...(outcome.late ? { lateReceipt: true as const } : {})
    })
  }
  // `NONE`（主 Bot 明确说没建成）与「三问都没回执」都算失败，但原因分开记。
  return Object.freeze({
    state: 'unavailable',
    reason: outcome.code === undefined || outcome.code === 'NONE' ? 'group-create-refused' : outcome.code
  })
}

/** 丑牛与它的小弟名（读口用；名字只从角色表取）。 */
export function evidenceGroupMemberTitles(): readonly string[] {
  // 丑牛认的是 **agentId**（它的 zodiacKey 是功能键，两者不是一回事）：按 zodiacKey 找会落空，
  // 公告里「交给谁」就会写成小弟自己交给自己。
  const ox = agentRoles.find((role) => role.agentId === 'zodiac-ox')
  const helpers = deputyRoles.filter((role) => role.ownerAgentId === 'zodiac-ox').map((role) => role.title)
  return Object.freeze([...(ox === undefined ? [] : [ox.title]), ...helpers])
}
