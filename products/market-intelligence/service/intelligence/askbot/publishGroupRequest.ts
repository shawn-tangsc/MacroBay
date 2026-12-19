/**
 * 一帖一群的**请求与回执约定**（用户 2026-12-11：「这个群的方案，今天必须给我落地了」）。
 *
 * 现实边界（已查实）：`ask_bot` 发不进群会话——所以**群里那几轮不由产品工作流跑**，
 * 工作流只做两件事：**请主 Bot 建群**、**发完请它解散**；群内的写作在群对话里发生。
 *
 * 回执没有结构化位（`ask_bot` 只回文本），所以**约定一行固定格式**：
 *  - 建群成功：回复里有一行以 `GROUP:` 开头，后面是群名；
 *  - 解散成功：一行以 `DISSOLVE:` 开头。
 *
 * **只认整行开头**：不扫整段、不做模糊匹配——写在句子里的一律不算，避免把解释当结果。
 *
 * G0（2026-12-18）：群任务通用件（前缀/解析/群名/成员/建群步骤）已提到
 * `@platform/ai/agent/capabilities/group`；这里只留发帖线的默认值（前缀、旧命名、公告与开场文案）。
 */

import type { AskOtherResult } from '@platform/ai/agent/capabilities/askBot'
import {
  GROUP_HOST_BOT,
  GROUP_NAME_TITLE_MAX_CHARS,
  GROUP_NOTICE_HARD_LIMIT,
  GROUP_NOTICE_SOFT_LIMIT,
  NOTICE_REPLY_PREFIX,
  buildDissolveRequestGoal,
  buildGroupName as buildGroupNameFromPlatform,
  buildGroupNoticeRequestGoal as buildGroupNoticeRequestGoalFromPlatform,
  buildGroupRequestGoal as buildGroupRequestGoalFromPlatform,
  firstPrefixedLine,
  groupMemberNames as groupMemberNamesFromPlatform,
  parseDissolveReply,
  parseGroupNoticeStatus,
  parseGroupReply,
  parseNoticeReply as parseNoticeReplyFromPlatform,
  parseNoticeResult as parseNoticeResultFromPlatform,
  planGroupName as planGroupNameFromPlatform,
  runGroupNotice as runGroupNoticeFromPlatform,
  shortOrderId,
  type GroupRequestRunner
} from '@platform/ai/agent/capabilities/group'

import { agentRoles, writerRoles, type AgentRole } from '../../../contracts/agentRoleCatalog'
import {
  ASK_BOT_DEFAULT_QUESTION, ASK_BOT_MATERIAL_TRUNCATED, readKickoffOriginal
} from '@capabilities/we-media'

export {
  DISSOLVE_REPLY_PREFIX,
  GROUP_HOST_BOT,
  GROUP_NAME_TITLE_MAX_CHARS,
  GROUP_NOTICE_HARD_LIMIT,
  GROUP_NOTICE_SOFT_LIMIT,
  GROUP_REPLY_PREFIX,
  NOTICE_REPLY_PREFIX,
  buildDissolveRequestGoal,
  nameFingerprint,
  parseDissolveReply,
  parseGroupNoticeStatus,
  parseGroupReply,
  shortOrderId,
  type GroupRequestRunner
} from '@platform/ai/agent/capabilities/group'

/**
 * 群成员：发帖线的默认成员表由这里交给平台通用件：宿主＋巳蛇＋四个写手
 * （用户 2026-12-11：建群只拉了两个人，漏了小弟）。名字一律从角色表取，不写字面量；
 * 缺谁只记下来、**照常建群**（一个名字解析不出不该拖垮这一单）。
 */
/** 全表：十二生肖 ＋ 六个写手（与 `agentRoles` 的注释同一件事）。 */
export const allAgentRoles: readonly AgentRole[] = Object.freeze([...agentRoles, ...writerRoles])

const SNAKE_ZODIAC_KEY = 'publishReview'

export function groupMemberNames(input?: Readonly<{
  hostName?: string
  /** 用例注入一张缺角色的表；生产不传，走角色表本身。 */
  roles?: readonly AgentRole[]
  ownerZodiacKey?: string
  ownerAgentId?: string
  helperAgentIds?: readonly string[]
}>): Readonly<{ names: readonly string[]; missing: readonly string[] }> {
  const ownerMode = input?.ownerZodiacKey !== undefined || input?.ownerAgentId !== undefined
  return groupMemberNamesFromPlatform({
    roles: input?.roles ?? allAgentRoles,
    ...(input?.hostName === undefined ? {} : { hostName: input.hostName }),
    ...(ownerMode
      ? {
          ...(input?.ownerZodiacKey === undefined ? {} : { ownerZodiacKey: input.ownerZodiacKey }),
          ...(input?.ownerAgentId === undefined ? {} : { ownerAgentId: input.ownerAgentId }),
          ...(input?.helperAgentIds === undefined ? {} : { helperAgentIds: input.helperAgentIds })
        }
      : {
          ownerZodiacKey: SNAKE_ZODIAC_KEY,
          helperAgentIds: writerRoles.map((role) => role.agentId)
        })
  })
}

export const GROUP_NAME_PREFIX = '发稿·'

/**
 * 群名只写「这单在写什么」，全中文，**不许出现 requestKey、uuid、英文长串**（用户 2026-12-11）。
 * 顺序：有中文标题 → `发稿·<标题中文前 12 字> <HH:MM>`；否则 `发稿·<HH:MM>`。
 *
 * **时分是必须的**（2026-12-12 用户发现「一帖一群」破了）：只按标题命名时，同题材的两单会得到
 * 同一个群名；带上时分，同一天两单就分得开；同一分钟、同一标题再撞时，追加 requestKey 的两位数字指纹。
 * 建群时算一次、存进 `group_name`，解散时用存下的那个名字（不重算，避免两次不一致）。
 * 通用拼接在平台门面；这里只决定发帖群的默认前缀与时分。
 */
export function buildGroupName(input: Readonly<{
  materialTitle?: string
  now: number
  /** 群名前缀（巳蛇「发稿·」是默认；丑牛取证群用「取证·」）。 */
  namePrefix?: string
  /** 撞名时算数字指纹用；不传就只按标题＋时分。 */
  requestKey?: string
  /** 这个候选名有没有被别的单占了（占了就加数字后缀）。 */
  isTaken?: (candidate: string) => boolean
  /** 带不带时分（默认：`发稿·` 任务群带，别的群名不带）。 */
  withClock?: boolean
}>): string {
  const prefix = input.namePrefix ?? GROUP_NAME_PREFIX
  return buildGroupNameFromPlatform({
    ...input,
    namePrefix: prefix,
    withClock: input.withClock ?? prefix === GROUP_NAME_PREFIX
  })
}

/** 改命名之前建的群（`一帖·…`）：历史现场，**不再往里发任何东西**（不改公告、不补开场、不解散）。 */
export const LEGACY_GROUP_NAME_PREFIX = '一帖·'

export function isLegacyGroupName(groupName: string): boolean {
  const name = groupName.trim()
  // 「写帖·」是 2026-12-12 之前的旧前缀（用户改叫「发稿」）；旧命名的群一律不碰。
  return name.startsWith(LEGACY_GROUP_NAME_PREFIX) || name.startsWith('写帖·')
}

/**
 * 这一单该用哪个群名、是复用还是新建（一帖一群的**唯一**判据，调用方不要自己再判一遍）。
 *
 * - **同一 requestKey 重放**：复用已落库的 `group_name`（名字不改）；
 * - **不同 requestKey**：一律新建——绝不复用别的单的群，名字撞了就按 `buildGroupName` 加后缀；
 * - **旧命名的群**（`一帖·…`）**不复用**：那是历史现场，不往里发公告／开场／解散；这一单另建新群。
 */
export function planGroupName(input: Readonly<{
  requestKey: string
  materialTitle?: string
  now: number
  namePrefix?: string
  /** 本单已落库的群名（同一 requestKey 重放时才有）。 */
  storedName?: string
  /** 库里所有已占用的群名（别的单的名字）。 */
  takenNames?: readonly string[]
}>): Readonly<{ name: string; reuse: boolean; legacySkipped: boolean }> {
  const prefix = input.namePrefix ?? GROUP_NAME_PREFIX
  return planGroupNameFromPlatform({
    ...input,
    namePrefix: prefix,
    withClock: prefix === GROUP_NAME_PREFIX,
    isLegacyName: isLegacyGroupName
  })
}

/**
 * 群任务的通用设计规范（一任务一群、凭据后置、产出者自交付、编排只记账、回执只认整行、
 * 状态两轴、降级必须可达）：`docs-private/10-development/ai-group-task-design-standard.md`。
 * **规范只在那一份**——这里只是本线的实现示例，别在代码里再抄一份。
 */

/** 任务群公告：这一单的规矩写一次、全群生效（用户 2026-12-11「每个特殊任务的群都要有」）。 */
/**
 * 发布前必过的七问（用户 2026-12-12；Chief 定：公告与技能最前面各放同一份，别处只引用）。
 * 文案与 `publish-write/SKILL.md` 里那一份逐字相同——用例比对的是同一个字符串。
 */
export const PUBLISH_GATES = [
  '发之前逐条过，一条不过就不许调发布工具：',
  '1. 这张卡立了吗：一句观点＋2–3 条带依据的论证？',
  '2. 开头是不是「短词＋事件（标的/动作/数字）」，且不是「据 XX 报道」通稿腔、正文里没有任何出处（媒体名／日期／链接）？',
  '3. 中间有没有「断」：用同一件事的反差打断读者的顺判断？删掉它这篇是不是就成了一条直线？',
  '4. 观点是不是只出现一次，且从原因推出来、落到钱？',
  '5. 读完能不能说出「那我该拿我的钱怎么办」？说「你自己说了算」算不合格。',
  '6. 正文里有没有出处、内部角色名、栏目名、转引链？有就删。',
  '7. 这篇是「帖子」还是「研判」？拿掉素材（申猴研判）还能独立读吗？能认出素材结构＝没消化＝不许发。',
  '七条全过才允许调 publish_channel_post。'
].join('\n')

/** 编辑给写手的 brief 边界（2026-12-12 真机：brief 自己写进了内部名和「你说了算」）。 */
export const BRIEF_BOUNDARY = '编辑只给「写什么」，不给「怎么写」：brief 只许包含观点一句／论证①②③（各带依据）／大纲（六步各一句：立卡·事实·断·观点·预判·钩子，第 3 步「断」必须写成「读者以为是 A，其实是 B」的具体一句）／身份（谁在说、钱上关心什么）／版面；不许规定出处怎么写、开头怎么写、结尾怎么写、句式、字数、标题怎么写；brief 里不许出现内部角色名与栏目名、结尾句、「你自己说了算」这类话；brief 越界，等于编辑替写手犯规。大纲定的是骨架（按什么逻辑走），不是「怎么写」——句式、字数、开头结尾、标题仍然一律不许规定。'

/** 回读确认只比对公告第一句的前 12 个字（设上了就一定读得到）。 */
export const GROUP_NOTICE_FIRST_LINE = '本群只做这一单'

export const GROUP_NOTICE = [
  '本群只做这一单，材料见开场（单号／标题／原文／问题）。',
  '分工：白鳞出三个候选 → 巳蛇选一个并定身份、点版面 → 对应写手写正文 → 巳蛇审 → 巳蛇自己发。',
  '写法按各自挂的技能，不要照抄素材里的「影响哪个市场／我的判断」结构。',
  '干完自己那步就停，等下一棒叫你；缺数据或缺判断就在群里说「请把 <完整名> 拉进来」。',
  '每干完自己那步，本人用 post_to_group 把产物原文发进本群，并说一句「已交：<你交了什么>」；管理员只派活、不代你贴。'
].join('\n')

/** 请主 Bot 建群的那一句（目标按**角色全名**解析：小道童一卦；成员全部点名）。 */
export function buildGroupRequestGoal(groupName: string, members: readonly string[], notice: string = GROUP_NOTICE): string {
  // 2026-12-12 用户定：建群的人顺手设公告，是一件事；工作流不再单独设公告、不再回读。
  // 设不上也不许不建群（群里没公告比没群好），状态写在同一行里。
  return buildGroupRequestGoalFromPlatform(groupName, members, notice)
}

export function buildGroupNoticeRequestGoal(groupName: string, notice: string = GROUP_NOTICE): string {
  return buildGroupNoticeRequestGoalFromPlatform(groupName, notice, GROUP_NOTICE_FIRST_LINE)
}

/** 公告回执三态：`ok`／`setup-only`（设了但读不回来）／`fail`。读不回来按已设上处理，只记 warn。 */
export function parseNoticeResult(text: string, expectedEcho: string = GROUP_NOTICE_FIRST_LINE): 'ok' | 'setup-only' | 'fail' {
  return parseNoticeResultFromPlatform(text, expectedEcho)
}

/** 公告回执：`ok` 才算回读确认到；`setup-only` 只记 warn，不卡建群与发帖。 */
export function parseNoticeReply(text: string, expectedEcho: string = GROUP_NOTICE_FIRST_LINE): boolean {
  return parseNoticeReplyFromPlatform(text, expectedEcho)
}

/** 开场贴进群里的素材上限：超长截断并标明，不静默截。 */
export const GROUP_KICKOFF_MATERIAL_MAX_CHARS = 600

export const KICKOFF_REPLY_PREFIX = 'KICKOFF:'

/**
 * 建群后在群里发的那条开场（用户 2026-12-11：群建出来是空壳，一个字都没有）。
 *
 * **开场只有四行：单号／标题／原文／问题**（2026-12-12 真机：开场把素材、申猴的研判、公告规矩
 * 糊成一段，写手一进场就看见「我的判断 偏空」，只能顺着抄）。
 * 所以：素材只取**原文正文**（研判那几段与链接不进来）、公告内容不拼进来、分工不写在这里，
 * 超长只截「原文」并让 `[素材已截断]` 独立成行——单号／标题／问题永远在截断之外。
 */
export function buildGroupKickoffRequestGoal(input: Readonly<{
  groupName: string
  /** 这一单的单号：**开场第一行**，永远在截断之外（真机：号被素材截断吃掉，巳蛇只能瞎猜）。 */
  requestKey?: string
  material: string
  /** 这一单的标题（只进开场，不当判据）。 */
  materialTitle?: string
}>): string {
  const parsed = readKickoffOriginal({
    goal: input.material,
    ...(input.materialTitle === undefined ? {} : { materialTitle: input.materialTitle }),
    maxChars: GROUP_KICKOFF_MATERIAL_MAX_CHARS
  })
  const orderId = input.requestKey === undefined || input.requestKey === '' ? '（缺）' : shortOrderId(input.requestKey)
  // 公告放常驻规矩（纪律／初判／交接／开工卡／审稿），开场只放这一单的四行材料。
  return [
    `请在群「${input.groupName}」里发一条开场。开场正文只发下面这四行，一字不改；不许加任何说明、不许贴公告：`,
    `单号：${orderId}`,
    `标题：${parsed.title}`,
    `原文：${parsed.original}${parsed.truncated ? `\n${ASK_BOT_MATERIAL_TRUNCATED}` : ''}`,
    `问题：${ASK_BOT_DEFAULT_QUESTION}`,
    // 2026-12-12 真机：发完开场就结束了，谁也没被叫起来——第一棒必须由管理员当场派出去。
    '发完开场之后，你（管理员）立刻用 delegate_work 把第一棒派出去：',
    '· 目标用完整名「巳蛇 · 新闻编辑部」；要它做的事：「这一单先做初判：值不值得写、写哪种版面（快讯／深度／盘口）」。',
    '· 派之前先在群里发一行【开工】巳蛇 · 新闻编辑部 开始 初判；派完再另发一句：已交：开场，请初判。',
    '· 不许把这一棒交给白鳞，也不许自己替巳蛇初判。',
    // 2026-12-12 真机：小道童不会「等」——发完开场就回一句「好的」。所以开场只负责发＋派第一棒，取稿交给巡检。
    '最后只回一行 KICKOFF:ok——不要在群里等稿、不要等我再问，也不要回报稿子。'
  ].join('\n')
}

/** 开场回执：有 `KICKOFF:` 行就算发出去了；没有不算（调用方只记 warn，不卡发帖）。 */
export function parseKickoffReply(text: string): boolean {
  return firstPrefixedLine(text, KICKOFF_REPLY_PREFIX) !== null
}

/** 本单结束时发进群里的那一句（群会一直等一个永远不会来的东西，真机里就是这样）。 */
export function endNoticeGoal(groupName: string, reason: string): string {
  return `请把下面这句原样发到群里，只发这一句：【本单结束】工作流已判结束（原因：${reason}）。不要再等凭据，也不要再写。`
}

/** 发一条请求并判回执；失败记 warn，不抛。 */
async function runGroupRequest(
  input: GroupRequestRunner,
  request: Readonly<{ step: string; goal: string; ok: (text: string) => boolean; failEvent: string }>
): Promise<void> {
  const begin = input.now()
  try {
    const replied = input.overBudget()
      ? ({ ok: false, code: 'budget-exceeded' } as const)
      : await input.withDeadline(input.askOther({ botName: GROUP_HOST_BOT, goal: request.goal }))
    const ok = replied.ok && replied.status === 'ok' && request.ok(replied.text)
    input.logStep(request.step, request.goal.length, ok ? 'ok' : 'failed', input.now() - begin)
    if (!ok) {
      console.warn(request.failEvent, {
        requestKey: input.requestKey,
        ...(replied.ok ? {} : { code: replied.code })
      })
    }
  } catch (error) {
    input.logStep(request.step, request.goal.length, 'failed', input.now() - begin)
    console.warn(request.failEvent, {
      requestKey: input.requestKey,
      message: error instanceof Error ? error.message : String(error)
    })
  }
}

/**
 * 设群公告：成功必须回读确认过（`parseNoticeReply` 要求回执带公告第一句），
 * 失败要具名（`notice-failed`）并在群里说一句——**不许静默**（2026-12-12 真机：空公告跑了一整晚）。
 */
export async function runGroupNotice(
  input: GroupRequestRunner & Readonly<{ groupName: string }>
): Promise<Readonly<{ ok: boolean; reason?: string }>> {
  return runGroupNoticeFromPlatform({
    ...input,
    notice: GROUP_NOTICE,
    expectedEcho: GROUP_NOTICE_FIRST_LINE
  })
}

/** 群内开场（失败只记 `askbot-group-kickoff-failed`）。 */
export async function runGroupKickoff(input: GroupRequestRunner & Readonly<{ groupName: string; material: string; orderPass?: string }>): Promise<Readonly<{
  ok: boolean
  text: string
  chars: number
  code?: string
}>> {
  const goal = buildGroupKickoffRequestGoal({
    groupName: input.groupName, requestKey: input.requestKey, material: input.material
  })
  const begin = input.now()
  try {
    const replied = input.overBudget()
      ? ({ ok: false as const, code: 'budget-exceeded' as const })
      : await input.withDeadline(input.askOther({ botName: GROUP_HOST_BOT, goal }))
    const ok = replied.ok && replied.status === 'ok'
    input.logStep('group-kickoff', goal.length, ok ? 'ok' : 'failed', input.now() - begin)
    if (!ok) {
      console.warn('askbot-group-kickoff-failed', {
        requestKey: input.requestKey,
        ...(replied.ok ? {} : { code: replied.code })
      })
    }
    return Object.freeze({ ok, text: ok ? replied.text : '', chars: goal.length, ...(replied.ok ? {} : { code: replied.code }) })
  } catch (error) {
    input.logStep('group-kickoff', goal.length, 'failed', input.now() - begin)
    console.warn('askbot-group-kickoff-failed', {
      requestKey: input.requestKey,
      message: error instanceof Error ? error.message : String(error)
    })
    return Object.freeze({ ok: false, text: '', chars: goal.length, code: 'failed' })
  }
}
