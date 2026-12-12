/**
 * 成稿工作流的**提示词与解析器**。
 *
 * 2026-12-11 结构改（用户「一步到位」）：真机证明**群里能自己写完**（白鳞候选 → 巳蛇选 → 写手写 →
 * 巳蛇审改 → 定稿，约 4 分钟），所以工作流不再在私聊里问五问，改成：
 * **初判 → 建群＋公告＋开场 → 等群里把定稿交回来（一次长调用）→ 投递 → 解散**。
 * 「白鳞候选／选观点／写手六段／审稿核数」这四问**不再由工作流问**，它们在群里自然发生。
 *
 * 群任务的通用设计规范（回执只认整行、等待与轮询参数、状态两轴、失败三态、降级必须可达）：
 * `docs-private/10-development/ai-group-task-design-standard.md`——规范只在那一份，这里只是实现示例。
 */
import type { PostStyle } from './postWorkflow'

/** 三套版面的写法差异只有这一句（青鳞不铺垫、墨鳞给字数、金鳞数字打头）。 */
export const STYLE_GUIDE: Readonly<Record<PostStyle, string>> = Object.freeze({
  qinglin: '这一篇用快讯写法：不铺垫、不展开机制，短句为主。',
  molin: '这一篇用深度写法：从具体日期或名单进，讲机制与时间点，全篇 350–450 字。',
  jinlin: '这一篇用盘口写法：数字打头、先判断后原因，机制落到日期。'
})

const STYLE_BY_WORD: Readonly<Record<string, PostStyle>> = Object.freeze({ 快讯: 'qinglin', 深度: 'molin', 盘口: 'jinlin' })

/**
 * 初判（唯一保留的短问）：这一单能不能写、能不能发。
 * 回执形状：`能：快讯／深度／盘口`（版面顺带定），或 `不能：哪条没过＋原因`。
 */
export const GATE_STYLE_QUESTION = '这一单能不能写？能就只回一行「能：快讯」或「能：深度」或「能：盘口」（选一个）；不能就回「不能：哪条没过＋一句原因」。只看两件事：① 有没有一个让人想点开的点；② 这个点对这篇的目标读者有没有钱上的价值（读完他知道该拿钱怎么办）——读者可能是美股、物流股、电商、矿工、持币人，不预设是币圈；跟币无关不代表没关系（亚马逊配送法案对美股／物流股持仓人就是经济价值）。注意：不直接提到这个标的 ≠ 没有传导——地缘／主权债／能源这类，只要链条说得清（事件 → 中间变量 → 该标的），就按推演型写；这类素材版面选「深度」，回「能：深度」。不要回「能：推演型」——版面只有快讯／深度／盘口三个词。不要写成稿。'

/** 解析初判回执：**以「能」开头**才算过；版面词取不到按快讯并记 `styleDefaulted`。 */
export function parseGateAndStyle(answer: string): Readonly<{
  allowed: boolean
  reason?: string
  style: PostStyle
  styleDefaulted: boolean
}> {
  const text = answer.trim()
  const firstLine = (text.split('\n')[0] ?? '').trim()
  const allowed = firstLine.startsWith('能')
  const word = /快讯|深度|盘口/u.exec(text)?.[0]
  const style = word === undefined ? undefined : STYLE_BY_WORD[word]
  return Object.freeze({
    allowed,
    ...(allowed ? {} : { reason: text }),
    style: style ?? 'qinglin',
    styleDefaulted: style === undefined
  })
}

/**
 * 取稿那一问（唯一的长调用，300 秒）。取稿人是**小道童一卦**：它在群里、能读群聊；
 * 向巳蛇要稿只会拿到它私聊里那份空档案（两份独立档案，2026-12-11 验过）。
 *
 * 定稿必须包在 `<稿>…</稿>` 里：这是**形状**判据——只有标记里的东西才叫稿；
 * 过程复述、解释、「已完成」都过不了（不是靠读句子猜）。
 */
export const FETCH_OPEN = '<稿>'
export const FETCH_CLOSE = '</稿>'

export function draftFetchQuestion(groupName: string): string {
  return [
    `把「${groupName}」这个群里，这一单的最终定稿原样回给我。`,
    `格式：第一行写 ${FETCH_OPEN}，第二行起是标题＋整篇正文，最后一行写 ${FETCH_CLOSE}；稿子一个字都不要改。`,
    '另外回一行机器可读进度（只列这单涉及的人，值只有 pending／doing／done／failed；一行、竖线分隔、拿不准写 pending、不许编）：',
    'STATE: 白鳞=done|巳蛇=doing|墨鳞=doing|巳蛇审=pending',
    '只要定稿，不要解释、不要复述过程。群里还没有定稿就只回「没有稿」。'
  ].join('\n')
}

/** 拿回来的算不算稿：必须在 `<稿>` 标记里，且里面至少两行、不短于 60 字。 */
export function parseFetchedDraft(text: string): string | undefined {
  const open = text.indexOf(FETCH_OPEN)
  const close = text.indexOf(FETCH_CLOSE)
  if (open < 0 || close <= open) return undefined
  const inner = text.slice(open + FETCH_OPEN.length, close).trim()
  if (inner.length < 60) return undefined
  const lines = inner.split('\n').map((line) => line.trim()).filter((line) => line !== '')
  return lines.length >= 2 ? inner : undefined
}

/** 轮询时群里「还没写完」的唯一回法：只回这一个词，别解释（2026-12-12 真机：小道童不会等，只能轮询）。 */
export const DRAFT_POLL_WAIT_TOKEN = 'WAIT'

/**
 * 轮询取稿那一问（每 60 秒一次，最多 5 次）。
 *
 * 为什么不一次等完：真机上「开场并等稿」17.8 秒就返回 11 个字——小道童发完开场就答了，
 * 它不会挂着等群里写完。所以开场只发，稿靠这一问一轮一轮取。
 */
export function draftPollQuestion(groupName: string): string {
  return [
    `群里「${groupName}」这一单写完了吗？`,
    `写完 → 回定稿整篇：第一行 ${FETCH_OPEN}，第二行起是标题＋整篇正文，最后一行 ${FETCH_CLOSE}，一个字都不要改；`,
    '另回一行 <结论>…</结论>（驳回写「驳回：原话理由」，终止写「终止：原因」，写完写「完成」），再回一行 STATE:（四态、竖线分隔）。',
    '先读群：把群里最近 10 条发言按时间顺序列出来（每条一行 `SPEAKER · HH:MM · 原文前 50 字`），再判断有没有稿。',
    '有人交了东西（候选、正文、审的结果）就是进展，必须写进 CHAT:，不许回「暂无其他回应」。',
    `没写完 → 只回 ${DRAFT_POLL_WAIT_TOKEN}（不要解释、不要复述过程、不要回半个稿）。`,
    '再回一段 CHAT:（只列自上次轮询以来群里新增的发言，按顺序、每条一行「发言人 · 说了什么（≤50 字，摘要不是原文）」；没有新增就写 CHAT:（无））。',
    '再回一行 LAST: <群里最后一条是谁说的> · <他说了什么，20 字以内>；群里一个角色都没说过话就回 LAST: 无。'
  ].join('\n')
}

/**
 * 群里最后一条是谁说的（2026-12-12：轮询全是 WAIT 时，要能分清「群里没动静」和「写了没交出来」）。
 * 只认以 `LAST:` 开头的整行；`无`／空就是没有人说过话——**这两件事不许画成一样**。
 */
/**
 * 「已交」必须带产物引用：`已交：<谁> 的 <什么>，首句「…」`。
 * 没有「…」引用的那一行 = 只是说了一句顺利的话，记 `unverified-handover`（warn，不拦链子）。
 */
export function findUnverifiedHandovers(lines: readonly string[]): string[] {
  return lines.filter((line) => line.includes('已交') && !/「[^」]{2,}」/u.test(line))
}

export function parseLastSpeaker(text: string): string | undefined {
  const line = text.split('\n').map((raw) => raw.trim()).find((raw) => raw.startsWith('LAST:'))
  if (line === undefined) return undefined
  const value = line.slice('LAST:'.length).trim()
  if (value === '' || value === '无' || value === '-') return undefined
  return value.slice(0, 40)
}

export type GroupStateStatus = 'pending' | 'doing' | 'done' | 'failed'
export type GroupStateMember = Readonly<{ name: string; status: GroupStateStatus }>

const GROUP_STATE_STATUSES: readonly GroupStateStatus[] = ['pending', 'doing', 'done', 'failed']

/**
 * 群里每个角色的进度（用户 2026-12-11：谁在干什么、流转到哪一步，要同步到平台）。
 * **只认以 STATE: 开头的整行**；值不在四态里的**归一成 pending**（不判失败）；解析不出就算没给。
 * 边界：这只是给人看的进度，**不许拿它判这单能不能发**（发不发只看有没有稿）。
 */
/**
 * 大纲回执（2026-12-12 用户定：大纲由巳蛇自己写，工作流照它的原文取回，只取一次）。
 * 固定标记 `大纲：`，六行 `n 步骤：那句话`；缺哪一步就 null、键要在（不替它编）。
 */
export const OUTLINE_MARK = '大纲：'

export function outlineQuestion(): string {
  return [
    '把这一单 brief 里定的那份大纲**原样**回给我（不要重新想、不要总结）：',
    `${OUTLINE_MARK}`,
    '1 立卡：<一句>',
    '2 事实：<一句>',
    '3 断：<读者以为是 A，其实是 B 那一句>',
    '4 观点：<一句>',
    '5 预判：<一句>',
    '6 钩子：<一句>',
    '另外两行照这个形状给：三拍：落=1 断=3 收=6；五段：标题[0,22] 事实[23,140] 观点[141,214] 预判[215,265] 钩子[266,300]',
    '再把这一单的开工卡原样附在后面（一行一项，缺就写「缺」）：',
    '开工卡：',
    '素材：<标题>｜<来源>｜<原文>',
    '问题：<这一单要答的问题>',
    '受众：<圈子>｜<标的>',
    '传导：<has|deductive|none>｜<依据一句>',
    '读数：<指标> <值><单位> <时点> <来源>（有几条写几行）',
    '钱怎么办：<一句>',
    '版面：<quick|deep|orderbook>',
    '候选：<1 观点｜理由> / <2 …> / <3 …>（各一条）',
    '身份：<写给谁、钱上关心什么>',
    '缺哪步就写「缺」，不要编。'
  ].join('\n')
}

type OutlineStep = Readonly<{ n: number; step: string; text: string }>
export type OutlineTraces = Readonly<{
  chainSteps: readonly OutlineStep[] | null
  beats: Readonly<{ luo: number; duan: number; shou: number }> | null
  segments: Readonly<Record<string, readonly [number, number]>> | null
}>

const STEP_NAMES = ['立卡', '事实', '断', '观点', '预判', '钩子'] as const

/** 解析六步／三拍／五段；缺的整项给 null（键由调用方照写）。 */
export function parseOutline(text: string): OutlineTraces {
  const lines = text.split('\n').map((line) => line.trim())
  const steps: OutlineStep[] = []
  for (const name of STEP_NAMES) {
    const n = STEP_NAMES.indexOf(name) + 1
    const line = lines.find((candidate) => new RegExp(`^${n}\\s*${name}\\s*[：:]`, 'u').test(candidate))
    const textOf = line === undefined ? '' : (line.split(/[：:]/u).slice(1).join('：').trim())
    if (textOf !== '' && textOf !== '缺') steps.push(Object.freeze({ n, step: name, text: textOf }))
  }
  const beatsLine = lines.find((line) => line.startsWith('三拍'))
  let beats: OutlineTraces['beats'] = null
  if (beatsLine !== undefined) {
    const num = (key: string): number => {
      const found = new RegExp(`${key}\\s*=\\s*(\\d+)`, 'u').exec(beatsLine)
      return found === null ? NaN : Number(found[1])
    }
    const luo = num('落'), duan = num('断'), shou = num('收')
    beats = [luo, duan, shou].every((value) => Number.isFinite(value)) ? Object.freeze({ luo, duan, shou }) : null
  }
  const segLine = lines.find((line) => line.startsWith('五段'))
  let segments: OutlineTraces['segments'] = null
  if (segLine !== undefined) {
    const found: Record<string, readonly [number, number]> = {}
    for (const match of segLine.matchAll(/([^\s\[\]：]+)\[(\d+),(\d+)\]/gu)) {
      found[match[1]!] = Object.freeze([Number(match[2]), Number(match[3])] as [number, number])
    }
    segments = Object.keys(found).length === 0 ? null : Object.freeze(found)
  }
  return Object.freeze({
    chainSteps: steps.length === STEP_NAMES.length ? Object.freeze(steps) : null,
    beats, segments
  })
}

export function parseGroupState(text: string): Readonly<{ members: readonly GroupStateMember[]; parsed: boolean }> {
  const line = text.split('\n').map((raw) => raw.trim()).find((raw) => raw.startsWith('STATE:'))
  if (line === undefined) return Object.freeze({ members: Object.freeze([]), parsed: false })
  const members: GroupStateMember[] = []
  for (const part of line.slice('STATE:'.length).split('|')) {
    const [rawName, rawStatus] = part.split('=')
    const name = (rawName ?? '').trim()
    if (name === '') continue
    const status = (rawStatus ?? '').trim() as GroupStateStatus
    members.push(Object.freeze({ name, status: GROUP_STATE_STATUSES.includes(status) ? status : 'pending' }))
  }
  return Object.freeze({ members: Object.freeze(members), parsed: members.length > 0 })
}

export const CONCLUSION_OPEN = '<结论>'
export const CONCLUSION_CLOSE = '</结论>'
/** 群里结论进通知的上限：手机那条要短，200 字以外不搬。 */
export const GROUP_CONCLUSION_MAX_CHARS = 200

/**
 * 群里的最终结论（用户 2026-12-12：手机上只收到「没取到」，看不到「谁驳回、为什么」）。
 *
 * 只认 `<结论>…</结论>` 整块——驳回是「驳回：<巳蛇原话理由>」、终止是「终止：<原因>」、写完是「完成」。
 * **只用来告诉用户发生了什么，不参与发不发的判断**：有没有稿仍只看 `<稿>`；这里拿不到就是 undefined。
 */
export function parseGroupConclusion(text: string): string | undefined {
  const open = text.indexOf(CONCLUSION_OPEN)
  if (open === -1) return undefined
  const close = text.indexOf(CONCLUSION_CLOSE, open + CONCLUSION_OPEN.length)
  // **必须成对**：开了没关就是没交结论（调用方记 conclusion-unpaired），不许把后面半截当结论。
  if (close === -1) return undefined
  const inner = text.slice(open + CONCLUSION_OPEN.length, close).trim().replace(/\s+/gu, ' ')
  return inner === '' ? undefined : inner.slice(0, GROUP_CONCLUSION_MAX_CHARS)
}

/**
 * 管理员是泵（2026-12-12 真机：只在开场派了一次，巳蛇答完「能：快讯」就停住）：
 * **每一轮巡检都用 `delegate_work` 把下一棒派出去**——不是 @、不是等。
 * 一轮只派一个人；同一对象 3 分钟内不重复派；已经动了的绝不重复派。
 */
/**
 * 轮询「发出去了吗」（2026-12-12：巳蛇写完自己发，没人取稿）。
 * 群里只有两种终态：**已发出**、**没发出去：原因**；都还没有就只回 WAIT。
 */
export function publishPollQuestion(groupName: string, idleRounds = 0): string {
  return [
    `群里「${groupName}」这一单发出去了吗？你是管理员，巡检一次：`,
    `这是第 ${idleRounds + 1} 轮巡检。`,
    '1. 按时间顺序列出群里最近 10 条发言（每条一行 `SPEAKER · HH:MM · 原文前 50 字`）——不许不看就说「暂无其他回应」；',
    '2. 判断链子走到哪一步、下一棒归谁（初判=巳蛇 · 新闻编辑部 → 候选=白鳞 · 选题 → 选观点=巳蛇 → 写正文=青鳞／墨鳞／金鳞 → 审=巳蛇 → 发=巳蛇）；',
    '3. **如果下一棒的人还没动**：先在群里发一行【开工】<完整名> 开始 <这一步>（单号 #XXXX，步骤用中文：初判／出候选／选观点／写正文／审稿／发布），'
      + '再用 delegate_work 把这一棒派给他（填他的完整名，把要交的东西一起给他）——一棒一条【开工】，同一棒不重发；'
      + '同时在群里另发一句「已交：<上一棒交了什么>，请 <下一棒完整名> <要什么>」；',
    '4. **如果他已经动了／正在做** → 什么都不要做，只回报；',
    '5. 一轮只派一个人；同一个人 3 分钟内不重复派；开场后的第一派（巳蛇初判）已经做过，不要重派。',
    '为什么由你派：bot 之间的 @ 只显示、叫不醒人；能叫醒人的是 delegate_work。',
    '说「已交」必须带被交东西的原文引用：`已交：<谁> 的 <什么东西>，首句「<原文前 20 字>」，请 <谁> <做什么>`；没有「…」引用就不许说已交。',
    '被你转述的东西在群里找不到原文 → 直接说「没看到<谁>的<什么>」，不许替它总结、不许报已交。',
    '先读群：把群里最近 10 条发言按时间顺序列出来（每条一行 `SPEAKER · HH:MM · 原文前 50 字`），再据此判断——不许不看就说「暂无其他回应」。',
    '有人说了「交候选」「交正文」「已收到」「已发」这类，就是**进展**，必须照实写进 CHAT:，不许回「暂无其他回应」。',
    '**每一项回执必须单独占一行**，行首就是该项前缀；不许把两项写在同一行、不许用逗号或空格连接；只回你要报的那几行，不要解释。',
    '正确：每行一项。错误（真机原文，会被拆行但仍是坏格式）：`PASS:ok PUBLISHFAIL:… <结论>…</结论> STATE: … CHAT: …`',
    '审过了 → 回一行 PASS:ok（只有群里巳蛇说过「过」才有这一行）；已发出 → 回一行 PUBLISHED:ok；没发出去 → 回一行 PUBLISHFAIL:<原因>；',
    '开工卡交齐了 → 回一行 CARD:ok（素材／问题／受众／标的／传导／读数／观点／论证①②③／钱怎么办／身份／心情／版面）。',
    '另把卡里这几样原样贴出来（各占一行；没写的写「未写」，不许替它编）：',
    '论证①：<一句论证>｜依据：<素材原文|读数|事实>：<出处或原文片段>（有几条贴几条，写成 论证②／论证③）',
    '读者心情：<读者读完该有的心情>',
    '笔者心情：<写的人此刻的心情>',
    '心情依据：<哪条后果把读者定位到这个心情>',
    '**审不过不许发**：判「不过」（含要改、拿不准、缺东西）就不许调发布工具；只有说过「过」才许发。',
    '调用发布工具时 requestKey 必须用开场第一行的「单号：」那个值；不许拿素材时刻、派发 id 去猜。',
    '上面任一情况都另回一行 <结论>…</结论> 与 STATE:（四态、竖线分隔）。',
    '还没到那一步 → 只回 WAIT，并另回一行 LAST: <最后一条是谁说的> · <说了什么，20 字以内>；没人说过话就回 LAST: 无。',
    '再回一段 CHAT:（只列自上次轮询以来群里新增的发言，按顺序、每条一行「发言人 · 说了什么（≤50 字，摘要不是原文）」；没有新增就写 CHAT:（无））。',
    '不要回稿子全文、不要复述过程。'
  ].join('\n')
}

/**
 * 催办的门槛（2026-12-12 真机：3:06 巳蛇正在写 brief，催办插进来，逼它又解释一遍，白烧一轮）。
 *
 * 三条都要满足才允许催：
 * 1. **连续两轮没有任何 `CHAT:` 新增**（有新增＝有人在动，绝不催）；
 * 2. 距上次催办 **≥ 3 分钟**（两次催办不许贴在一起）；
 * 3. 同一个对象**最多催一次**（对象由群宿主在回执里给，代码不猜人）。
 */
export const NUDGE_QUIET_ROUNDS = 2
export const NUDGE_MIN_GAP_MS = 180_000
export const NUDGE_MAX_TOTAL = 2

/** 催办那条消息的固定开头：下次轮询看到它就说明「已经催过了」，不许再催。 */
export const NUDGE_MARKER = '【催办】'

/** 催办的回文：`NUDGE:ok <被催的人完整名>` ＝催了；`NUDGE:skip` ＝不该催（有人正干着／已经催过）。 */
export function parseNudgeReply(text: string): Readonly<{ nudged: boolean; target?: string }> {
  const line = text.split('\n').map((raw) => raw.trim()).find((raw) => raw.startsWith('NUDGE:'))
  if (line === undefined) return Object.freeze({ nudged: false })
  const value = line.slice('NUDGE:'.length).trim()
  if (value === '' || value.toLowerCase().startsWith('skip')) return Object.freeze({ nudged: false })
  const target = value.replace(/^ok\s*/iu, '').trim()
  return Object.freeze(target === '' ? { nudged: false } : { nudged: true, target })
}

/**
 * 催办那一句（不能干等、也不能等不到就判死；但**不许在人家正干活时插进来**）。
 *
 * 交给群宿主三件事：最后一条发言说了什么、已经催过谁、只许发一句「点名＋要什么」。
 * **不许说「该你动了」**——那句话会逼对方重新解释一遍（真机白烧一轮）。
 */
export function nudgeQuestion(input: Readonly<{
  groupName: string
  /** 群里最后一条发言（原话摘要），给宿主判断该催谁。 */
  lastLine?: string
  /** 已经催过的对象：同一个对象最多催一次。 */
  alreadyNudged?: readonly string[]
}>): string {
  const nudged = input.alreadyNudged ?? []
  return [
    `群里「${input.groupName}」这一单卡住了：连续两轮没有任何新增发言。`,
    input.lastLine === undefined || input.lastLine === '' ? '群里还没人说过话。' : `最后一条是：${input.lastLine}`,
    nudged.length === 0 ? '' : `已经催过：${nudged.join('、')}——同一个对象不许再催。`,
    '请你按交接链判断**现在该谁交东西**，然后在群里 @ 他（必须用完整名），只发一句，格式：',
    `${NUDGE_MARKER}@<完整名> 请交<下一件要的东西>（<一句依据，例如 brief 已在上面>）`,
    '不许说「该你动了」；不要解释、不要复述过程、不要重复已交的东西。@ 只点一个人。',
    '如果有人正干着（最后一条是「正在写」「马上交」），或该催的人你已经催过，就不要催，只回一行 NUDGE:skip。',
    '催了就回一行：NUDGE:ok <你 @ 的那个人的完整名>。'
  ].filter((line) => line !== '').join('\n')
}

/**
 * 群里出现过「过」没有（审稿闸的证据，2026-12-12 真机：巳蛇没审就直发）。
 * 只认整行「过」或「审：过」——「不过」「过一会儿」都不算，避免把否定当通过。
 */
export function reviewPassedIn(text: string): boolean {
  return /(^|\n)\s*(审[:：])?\s*过\s*$/mu.test(text)
}

/**
 * 群里这一轮新增的发言（2026-12-12 用户要「一问一答的留痕」）。
 * 只认 CHAT: 之后到下一个空行／下一段标记之间的「发言人 · 摘要」行；`（无）` 就是没有新增。
 * **只用于留痕与展示，不参与任何判断。**
 */
export function parseChat(text: string): readonly string[] {
  const lines = text.split('\n')
  const start = lines.findIndex((raw) => raw.trim().startsWith('CHAT'))
  if (start === -1) return []
  const collected: string[] = []
  // 挤成一行时，`CHAT:` 后面同一行的内容也是一条（真机一整行把 CHAT 的发言写在了冒号后面）。
  const inline = (lines[start] ?? '').trim().slice('CHAT:'.length).trim()
  if (inline !== '' && inline !== '（无）' && inline !== '(无)' && inline.includes(' · ')) {
    const [who, ...rest] = inline.split(' · ')
    collected.push(`${who!.trim()} · ${rest.join(' · ').trim().slice(0, 50)}`)
  }
  for (const raw of lines.slice(start + 1)) {
    const line = raw.trim()
    if (line === '' ) break
    if (/^[A-Z][A-Z0-9_]*:/u.test(line) || line.startsWith('<')) break
    if (line === '（无）' || line === '(无)') continue
    if (!line.includes(' · ')) continue
    collected.push(line.split(' · ')[0]!.trim() + ' · ' + line.split(' · ').slice(1).join(' · ').trim().slice(0, 50))
  }
  return collected
}

/** 群里的审稿结论 `PASS:ok`（留痕用：说过「过」才发的记 reviewed；没说就发记 published-without-review）。 */
/**
 * 回执前缀（按从左到右拆行用）。2026-12-12 真机：宿主把七八条回执挤成一行，
 * 只有行首 `PASS:ok` 被认出，`PUBLISHFAIL:`／`<结论>`／`STATE:`／`CHAT:` 全丢。
 */
const RECEIPT_PREFIXES = ['PUBLISHFAIL:', 'PUBLISHED:ok', 'PASS:ok', 'CARD:ok', 'STATE:', 'CHAT:', 'LAST:', 'NUDGE:', 'NOTICE:', 'KICKOFF:', 'GROUP:'] as const

/** 一行里挤了多个前缀 → 在每个前缀前断开；返回 `merged` 供调用方记 `receipt-merged-lines`。 */
export function normalizeReceiptLines(text: string): Readonly<{ text: string; merged: boolean }> {
  let merged = false
  const lines = text.split('\n').map((raw) => {
    let line = raw
    for (const prefix of RECEIPT_PREFIXES) {
      // 前缀出现在行中（不在行首）就断开：一整行里的每一项都必须能各自被认出来。
      let at = line.indexOf(prefix)
      while (at > 0) {
        line = `${line.slice(0, at).trimEnd()}\n${line.slice(at)}`
        merged = true
        at = line.indexOf(prefix, at + prefix.length + 1)
      }
    }
    return line
  })
  return Object.freeze({ text: lines.join('\n'), merged })
}

export function parsePassOk(text: string): boolean {
  return /(^|\n)\s*PASS:ok\s*$/mu.test(text)
}

/** 开工卡交齐 `CARD:ok`（卡不齐不许开写）。 */
export function parseCardOk(text: string): boolean {
  return /(^|\n)\s*CARD:ok\s*$/mu.test(text)
}

export function parsePublished(text: string): boolean {
  return /(^|\n)\s*PUBLISHED:ok/u.test(text)
}

export function parsePublishFailure(text: string): string | undefined {
  const line = text.split('\n').map((raw) => raw.trim()).find((raw) => raw.startsWith('PUBLISHFAIL:'))
  if (line === undefined) return undefined
  const reason = line.slice('PUBLISHFAIL:'.length).trim()
  return reason === '' ? '没发出去' : reason
}

export const RECEIPT_LABELS = ['爆点', '判断', '依据', '反证', '失效条件', '身份'] as const
export type ReceiptLabel = (typeof RECEIPT_LABELS)[number]
export type ReceiptFields = Readonly<Partial<Record<ReceiptLabel, string>>>

export const FULL_MATERIAL_LABEL = '——以上是这一单的全部材料。'

/** 一问一前缀：`<材料>\n\n<标签>\n\n<当前这一问>`。 */
export function withContext(material: string, question: string): string {
  return `${material}\n\n${FULL_MATERIAL_LABEL}\n\n${question}`
}

/** 开工卡（2026-12-12）：一行一项；缺项 null，不替它编。候选/brief/论证/心情等复杂项暂不给值。 */
export type CardTraces = Readonly<{
  material: Readonly<{ title: string; source: string; text: string }> | null
  question: string | null
  audience: Readonly<{ circle: string; ticker: string }> | null
  conduction: Readonly<{ kind: string; basis: string }> | null
  readings: readonly Readonly<{ metric: string; value: string; unit: string; at: string; source: string }>[] | null
  moneyAnswer: string | null
  layout: string | null
  candidates: null
}>

const notFilled = (value: string): boolean => value === '' || value === '缺' || value === '未写'

export function parseCardItems(text: string): CardTraces {
  const lines = text.split('\n').map((line) => line.trim())
  const pick = (label: string): string | null => {
    const line = lines.find((item) => item.startsWith(`${label}：`))
    if (line === undefined) return null
    const value = line.slice(label.length + 1).trim()
    return notFilled(value) ? null : value
  }
  const pairs = (line: string | null): readonly string[] =>
    line === null ? [] : line.split(/[｜|]/u).map((part) => part.trim())
  const materialParts = pairs(pick('素材'))
  const audienceParts = pairs(pick('受众'))
  const conductionParts = pairs(pick('传导'))
  const readings = lines.filter((item) => item.startsWith('读数：')).map((item) => {
    const [metric = '', value = '', unit = '', at = '', source = ''] = item.slice(3).trim().split(/\s+/u)
    return Object.freeze({ metric, value, unit, at, source })
  })
  return Object.freeze({
    material: materialParts.length === 0 ? null : Object.freeze({ title: materialParts[0] ?? '', source: materialParts[1] ?? '', text: materialParts.slice(2).join('｜') }),
    question: pick('问题'),
    audience: audienceParts.length === 0 ? null : Object.freeze({ circle: audienceParts[0] ?? '', ticker: audienceParts[1] ?? '' }),
    conduction: conductionParts.length === 0 ? null : Object.freeze({ kind: conductionParts[0] ?? '', basis: conductionParts.slice(1).join('｜') }),
    readings: readings.length === 0 ? null : Object.freeze(readings),
    moneyAnswer: pick('钱怎么办'),
    layout: pick('版面'),
    candidates: null
  })
}
