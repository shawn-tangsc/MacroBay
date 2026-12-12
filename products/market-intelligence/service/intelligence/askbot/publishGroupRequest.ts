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
 */

import type { AskOtherResult } from '@platform/desktop/main/bypassEmbed/askBotCrossAsk'

import { agentRoles, writerRoles, type AgentRole } from '../../../contracts/agentRoles'
import {
  ASK_BOT_DEFAULT_QUESTION, ASK_BOT_MATERIAL_TRUNCATED, readKickoffOriginal
} from './publishKickoffMaterial'

export const GROUP_REPLY_PREFIX = 'GROUP:'
export const DISSOLVE_REPLY_PREFIX = 'DISSOLVE:'

/** 建群的宿主：应用内主 Bot（不是团队里那个小道童）。 */
export const GROUP_HOST_BOT = '小道童一卦'

/**
 * 群成员：**宿主＋巳蛇＋四个写手**（用户 2026-12-11：建群只拉了两个人，漏了小弟）。
 * 名字一律从角色表取，不写字面量；缺谁只记下来、**照常建群**（一个名字解析不出不该拖垮这一单）。
 *
 * 注意四个写手在 `writerRoles`（不占十二生肖十二格），不在 `agentRoles` 里——两处都要查。
 * 写手 id 也不许在这里抄一份：名单从 `writerRoles` 推导（写手 id 只在角色表定义一次，守卫 95a5f32c0）。
 */
/** 全表：十二生肖 ＋ 四个写手（与 `agentRoles` 的注释同一件事）。 */
export const allAgentRoles: readonly AgentRole[] = Object.freeze([...agentRoles, ...writerRoles])

/** 巳蛇在牌位表里的键（不是写手 id，写手 id 一个都不在这里出现）。 */
const SNAKE_ZODIAC_KEY = 'publishReview'

export function groupMemberNames(input?: Readonly<{
  hostName?: string
  /** 用例注入一张缺角色的表；生产不传，走角色表本身。 */
  roles?: readonly AgentRole[]
  /**
   * 谁的群（默认巳蛇那套不变）：传 `zodiac-ox` 就是丑牛的取证群。
   * 成员一律**从角色表按 zodiacKey 认领名字**，这里不许出现任何动物名/字面量。
   */
  ownerZodiacKey?: string
  /** 按角色 id 认领主人（丑牛的 `agentId` 是 `zodiac-ox`，它的 `zodiacKey` 是功能键，两者不是一回事）。 */
  ownerAgentId?: string
  /** 主人名下的下属（小弟）角色 id；名字同样从角色表取，缺谁只记下、照常建群。 */
  helperAgentIds?: readonly string[]
}>): Readonly<{ names: readonly string[]; missing: readonly string[] }> {
  const names: string[] = [input?.hostName ?? GROUP_HOST_BOT]
  const missing: string[] = []
  const roles = input?.roles ?? allAgentRoles
  if (input?.ownerZodiacKey !== undefined || input?.ownerAgentId !== undefined) {
    const owner = input.ownerAgentId === undefined
      ? roles.find((entry) => entry.zodiacKey === input.ownerZodiacKey)
      : roles.find((entry) => entry.agentId === input.ownerAgentId)
    if (owner === undefined) missing.push(input.ownerAgentId ?? input.ownerZodiacKey ?? '')
    else names.push(owner.title)
    for (const helperId of input.helperAgentIds ?? []) {
      const helper = roles.find((entry) => entry.agentId === helperId)
      if (helper === undefined) { missing.push(helperId); continue }
      names.push(helper.title)
    }
    return Object.freeze({ names: Object.freeze(names), missing: Object.freeze(missing) })
  }
  const snake = roles.find((entry) => entry.zodiacKey === SNAKE_ZODIAC_KEY)
  if (snake === undefined) missing.push(SNAKE_ZODIAC_KEY)
  else names.push(snake.title)
  // 四个写手从表里逐个认领：谁缺了就记下来，其余照给。
  for (const writer of writerRoles) {
    const role = roles.find((entry) => entry.agentId === writer.agentId)
    if (role === undefined) {
      missing.push(writer.agentId)
      continue
    }
    names.push(role.title)
  }
  return Object.freeze({ names: Object.freeze(names), missing: Object.freeze(missing) })
}

export const GROUP_NAME_PREFIX = '发稿·'
export const GROUP_NAME_TITLE_MAX_CHARS = 12

/** 标题里只留中文（去书名号、标点、英文括号内容）——群名里不许有编号或英文长串。 */
function chineseTitleOf(title: string): string {
  return (title.match(/[\u4e00-\u9fa5]+/gu) ?? []).join('')
}

/** 兜底用「标的＋时分」；拿不到标的就只写时分（群名里不出现 id）。 */
function clockOf(now: number): string {
  const date = new Date(now)
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

/**
 * 群名只写「这单在写什么」，全中文，**不许出现 requestKey、uuid、英文长串**（用户 2026-12-11）。
 * 顺序：有中文标题 → `发稿·<标题中文前 12 字> <HH:MM>`；否则 `发稿·<HH:MM>`。
 *
 * **时分是必须的**（2026-12-12 用户发现「一帖一群」破了）：只按标题命名时，同题材的两单会得到
 * 同一个群名（两条都叫「发稿·申猴重点舆情」），看起来像「还在旧群里干活」。带上时分，同一天两单
 * 就分得开；**同一分钟、同一标题**再撞时，追加 requestKey 的两位数字指纹（不是末两位——末两位常常
 * 是同一天同一批都是一样的日期，区分不开）。
 *
 * 建群时算一次、存进 `group_name`，解散时用存下的那个名字（不重算，避免两次不一致）。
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
  const zh = chineseTitleOf(input.materialTitle?.trim() ?? '').slice(0, GROUP_NAME_TITLE_MAX_CHARS)
  const clock = clockOf(input.now)
  // 时分只加在任务群（发稿·）上：取证群的名字是日历线的口径，不归这条线顺手改。
  const withClock = input.withClock ?? prefix === GROUP_NAME_PREFIX
  const base = zh === ''
    ? `${prefix}${clock}`
    : withClock ? `${prefix}${zh} ${clock}` : `${prefix}${zh}`
  if (input.isTaken === undefined || !input.isTaken(base)) return base
  for (const digits of [2, 3, 4] as const) {
    const candidate = `${base}-${nameFingerprint(input.requestKey ?? '', digits)}`
    if (!input.isTaken(candidate)) return candidate
  }
  return `${base}-${nameFingerprint(input.requestKey ?? '', 6)}`
}

/**
 * 4 位短号搬到 `contracts/shortOrderId`（2026-12-12）：殿抽屉的标题也要读它。
 * 这里只做转发，调用点一行不用改——同一单在三处显示同一个号。
 */
import { shortOrderId } from '../../../contracts/shortOrderId'

// 开场递出去的短号必须当场登记（2026-12-13 真机：只有测试在登记，发布工具侧永远查不到）。
import { shortOrderFor } from './shortOrderAlias'

export { shortOrderId }

/** requestKey 的十进制数字指纹（FNV-1a，取末 N 位、补零）：两位就够区分同分钟的两单。 */
export function nameFingerprint(requestKey: string, digits: number): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < requestKey.length; index += 1) {
    hash ^= requestKey.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return String(hash % 10 ** digits).padStart(digits, '0')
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
  const stored = (input.storedName ?? '').trim()
  const legacySkipped = stored !== '' && isLegacyGroupName(stored)
  if (stored !== '' && !legacySkipped) return { name: stored, reuse: true, legacySkipped: false }
  const taken = new Set(input.takenNames ?? [])
  // 旧群名也算「已占用」：这一单要的是新名字，不能和老现场同名，否则人分不清哪个还活着。
  if (legacySkipped) taken.add(stored)
  return {
    name: buildGroupName({
      ...(input.materialTitle === undefined ? {} : { materialTitle: input.materialTitle }),
      now: input.now,
      requestKey: input.requestKey,
      isTaken: (candidate) => taken.has(candidate),
      ...(input.namePrefix === undefined ? {} : { namePrefix: input.namePrefix })
    }),
    reuse: false,
    legacySkipped
  }
}

/** 请主 Bot 建群的那一句（目标按**角色全名**解析：小道童一卦；成员全部点名）。 */
export function buildGroupRequestGoal(groupName: string, members: readonly string[], notice: string = GROUP_NOTICE): string {
  // 2026-12-12 用户定：建群的人顺手设公告，是一件事；工作流不再单独设公告、不再回读。
  // 设不上也不许不建群（群里没公告比没群好），状态写在同一行里。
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

/**
 * DSH 群公告的硬上限（`ROOM_NOTICE_MAX`，ds-bot 常量）＝2000 字符；
 * 我们自己的软上限留 200 字余量＝1800。**超软上限直接抛错**，不许截断、不许静默
 * （2026-12-12 真机：2594 字的公告被拒，管理员却回了 ok，整条链在一份空公告上跑）。
 */
export const GROUP_NOTICE_HARD_LIMIT = 2000
export const GROUP_NOTICE_SOFT_LIMIT = 1800
/** 回读确认只比对公告第一句的前 12 个字（设上了就一定读得到）。 */
export const GROUP_NOTICE_FIRST_LINE = '本群只做这一单'

export const GROUP_NOTICE = [
  '本群只做这一单，材料见开场（单号／标题／原文／问题）。',
  '分工：白鳞出三个候选 → 巳蛇选一个并定身份、点版面 → 对应写手写正文 → 巳蛇审 → 巳蛇自己发。',
  '写法按各自挂的技能，不要照抄素材里的「影响哪个市场／我的判断」结构。',
  '干完自己那步就停，等下一棒叫你；缺数据或缺判断就在群里说「请把 <完整名> 拉进来」。',
  '每干完自己那步，本人用 post_to_group 把产物原文发进本群，并说一句「已交：<你交了什么>，请 <下一棒完整名> <做什么>」；管理员只发【开工】和派活，不代你贴、不代你说已交。'
].join('\n')

/**
 * 开工卡那一行的**唯一格式**（2026-12-13 真机：群里出现「开工卡：」的次数是 0）。
 *
 * 技能里写了形状，但**开场那句没有要求它交**、公告又有 300 字上限且明文禁含开工卡——两头都没人要，
 * 于是这一单的 11 项与大纲一直是空的。开场是群消息、不是公告，所以要求放在这份派活指令里。
 */
export const CARD_FORMAT_LINE = '开工卡：素材：<标题>｜<来源>｜<原文>｜问题：<要答的问题>｜受众：<圈子>｜<标的>｜传导：<has|deductive|none>｜<依据>｜读数：<指标> <值><单位> <时点> <来源>｜观点：<一句>｜论证：① <一句>｜<依据> ② <一句>｜<依据> ③ <一句>｜<依据>｜钱怎么办：<一句>｜身份：<一句>｜心情：读者：<…>／笔者：<…>／依据：<…>｜版面：<quick|deep|orderbook>'

export const NOTICE_REPLY_PREFIX = 'NOTICE:'

export function buildGroupNoticeRequestGoal(groupName: string, notice: string = GROUP_NOTICE): string {
  // **超软上限直接抛错**：截断或静默会让群里跑在一份缺规则/空公告上（真机 2026-12-12）。
  if (notice.length > GROUP_NOTICE_SOFT_LIMIT) {
    throw new Error(`group-notice-too-long: ${notice.length} chars > ${GROUP_NOTICE_SOFT_LIMIT}`)
  }
  return [
    `请把群「${groupName}」的群公告设为下面这段，原样照设、不要改写、不要补充（群公告上限 ${GROUP_NOTICE_SOFT_LIMIT} 字内）：`,
    notice,
    `设完用 list_bots 读回本群（返回里能看到群公告开头），确认第一句「${GROUP_NOTICE_FIRST_LINE}」读得到；`,
    `读得到只回一行：${NOTICE_REPLY_PREFIX}ok ${GROUP_NOTICE_FIRST_LINE}；`,
    `设定本身被拒（超长、没权限）只回一行：${NOTICE_REPLY_PREFIX}fail:<原因>；`,
    `只是这个工具读不回来（不是设定失败）回一行：${NOTICE_REPLY_PREFIX}setup-only——按已设上处理，不要报警、不要改规矩。`
  ].join('\n')
}

/** 公告回执三态：`ok`／`setup-only`（设了但读不回来）／`fail`。读不回来按已设上处理，只记 warn。 */
export function parseNoticeResult(text: string, expectedEcho: string = GROUP_NOTICE_FIRST_LINE): 'ok' | 'setup-only' | 'fail' {
  const reply = firstPrefixedLine(text, NOTICE_REPLY_PREFIX)
  if (reply === null) return 'fail'
  const body = reply.trim()
  const lower = body.toLowerCase()
  if (lower.startsWith('setup-only')) return 'setup-only'
  // 只认 `NOTICE:ok <公告第一句>`：回了 ok 但读不回那句，不算确认（真机曾整链跑在空公告上）。
  if (lower.startsWith('ok') && body.includes(expectedEcho)) return 'ok'
  return 'fail'
}

/** 公告回执：`ok` 才算回读确认到；`setup-only` 只记 warn，不卡建群与发帖。 */
export function parseNoticeReply(text: string, expectedEcho: string = GROUP_NOTICE_FIRST_LINE): boolean {
  return parseNoticeResult(text, expectedEcho) === 'ok'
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
  const orderId = input.requestKey === undefined || input.requestKey === '' ? '（缺）' : shortOrderFor(input.requestKey)
  // 公告放常驻规矩（纪律／初判／交接／开工卡／审稿），开场只放这一单的四行材料。
  return [
    `请在群「${input.groupName}」里发一条开场。开场正文只发下面这四行，一字不改；不许加任何说明、不许贴公告：`,
    `单号：${orderId}`,
    `标题：${parsed.title}`,
    `原文：${parsed.original}${parsed.truncated ? `\n${ASK_BOT_MATERIAL_TRUNCATED}` : ''}`,
    `问题：${ASK_BOT_DEFAULT_QUESTION}`,
    // 2026-12-12 真机：发完开场就结束了，谁也没被叫起来——第一棒必须由管理员当场派出去。
    '发完开场之后，你（管理员）立刻用 delegate_work 把第一棒派出去：',
    '· 目标用完整名「巳蛇 · 新闻编辑部」；要它做的事：「这一单先做初判：值不值得写、写哪种版面（快讯／深度／盘口）」；并且**第一件事是交开工卡**——用 post_to_group 在群里单独发一行，开头必须是「开工卡：」（不是「已交」、不是正文），格式原样照抄、一项都不许省，拿不到的逐项写「缺」：',
    `  ${CARD_FORMAT_LINE}`,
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

/**
 * 两个「群建好之后」的请求共用这套依赖：公告、开场都是**非致命**的——
 * 失败只记一行 warn 与一条 step 日志，不许影响建群、写稿与投递。
 */
/** 本单结束时发进群里的那一句（群会一直等一个永远不会来的东西，真机里就是这样）。 */
export function endNoticeGoal(groupName: string, reason: string): string {
  return `请把下面这句原样发到群里，只发这一句：【本单结束】工作流已判结束（原因：${reason}）。不要再等凭据，也不要再写。`
}

export type GroupRequestRunner = Readonly<{
  requestKey: string
  overBudget: () => boolean
  askOther: (goal: Readonly<{ botName: string; goal: string }>) => Promise<AskOtherResult>
  withDeadline: (work: Promise<AskOtherResult>) => Promise<AskOtherResult>
  logStep: (step: string, chars: number, outcome: string, ms: number) => void
  now: () => number
}>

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

/** 从回执里取「为什么没设上」：`NOTICE:fail:<原因>` 优先，否则记未确认。 */
function noticeFailureReason(text: string): string {
  const fail = /NOTICE:fail:?\s*(.*)$/mu.exec(text)
  const reason = fail?.[1]?.trim() ?? ''
  return reason === '' ? 'not-acknowledged' : reason
}

/**
 * 设群公告：成功必须回读确认过（`parseNoticeReply` 要求回执带公告第一句），
 * 失败要具名（`notice-failed`）并在群里说一句——**不许静默**（2026-12-12 真机：空公告跑了一整晚）。
 */
export async function runGroupNotice(
  input: GroupRequestRunner & Readonly<{ groupName: string }>
): Promise<Readonly<{ ok: boolean; reason?: string }>> {
  const goal = buildGroupNoticeRequestGoal(input.groupName)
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
    const result = replied.ok && replied.status === 'ok' ? parseNoticeResult(replied.text) : 'fail'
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
      ? ({ ok: false as const, code: 'budget-exceeded' } as const)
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

/**
 * 从回复里取群名：**只认以 `GROUP:` 开头的那一行**（去掉前缀与空白）。
 * 没这行、或前缀后为空 → `null`（调用方落回一帖一会话，标 `groupFallback`）。
 */
export function parseGroupReply(text: string): string | null {
  const line = firstPrefixedLine(text, GROUP_REPLY_PREFIX)
  if (line === null) return null
  // 2026-12-12：建群与设公告合成一次调用，回执一行 `GROUP:<群名>｜NOTICE:ok|fail:<原因>`；群名取竖线前那段。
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

function firstPrefixedLine(text: string, prefix: string): string | null {
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim()
    if (!line.startsWith(prefix)) continue
    const value = line.slice(prefix.length).trim()
    if (value !== '') return value
  }
  return null
}
