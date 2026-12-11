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
    `没写完 → 只回 ${DRAFT_POLL_WAIT_TOKEN}（不要解释、不要复述过程、不要回半个稿）。`,
    '再回一段 CHAT:（只列自上次轮询以来群里新增的发言，按顺序、每条一行「发言人 · 说了什么（≤50 字，摘要不是原文）」；没有新增就写 CHAT:（无））。',
    '再回一行 LAST: <群里最后一条是谁说的> · <他说了什么，20 字以内>；群里一个角色都没说过话就回 LAST: 无。'
  ].join('\n')
}

/**
 * 群里最后一条是谁说的（2026-12-12：轮询全是 WAIT 时，要能分清「群里没动静」和「写了没交出来」）。
 * 只认以 `LAST:` 开头的整行；`无`／空就是没有人说过话——**这两件事不许画成一样**。
 */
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
  if (close === -1) return undefined
  const inner = text.slice(open + CONCLUSION_OPEN.length, close).trim().replace(/\s+/gu, ' ')
  return inner === '' ? undefined : inner.slice(0, GROUP_CONCLUSION_MAX_CHARS)
}

/**
 * 轮询「发出去了吗」（2026-12-12：巳蛇写完自己发，没人取稿）。
 * 群里只有两种终态：**已发出**、**没发出去：原因**；都还没有就只回 WAIT。
 */
export function publishPollQuestion(groupName: string): string {
  return [
    `群里「${groupName}」这一单发出去了吗？`,
    '审过了 → 回一行 PASS:ok（只有群里巳蛇说过「过」才有这一行）；已发出 → 回一行 PUBLISHED:ok；没发出去 → 回一行 PUBLISHFAIL:<原因>；',
    '开工卡交齐了 → 回一行 CARD:ok（素材／问题／受众／标的／传导／读数／观点／论证①②③／钱怎么办／身份／心情／版面）。',
    '另把卡里这几样原样贴出来（各占一行；没写的写「未写」，不许替它编）：',
    '论证①：<一句论证>｜依据：<素材原文|读数|事实>：<出处或原文片段>（有几条贴几条，写成 论证②／论证③）',
    '读者心情：<读者读完该有的心情>',
    '笔者心情：<写的人此刻的心情>',
    '心情依据：<哪条后果把读者定位到这个心情>',
    '上面任一情况都另回一行 <结论>…</结论> 与 STATE:（四态、竖线分隔）。',
    '还没到那一步 → 只回 WAIT，并另回一行 LAST: <最后一条是谁说的> · <说了什么，20 字以内>；没人说过话就回 LAST: 无。',
    '再回一段 CHAT:（只列自上次轮询以来群里新增的发言，按顺序、每条一行「发言人 · 说了什么（≤50 字，摘要不是原文）」；没有新增就写 CHAT:（无））。',
    '不要回稿子全文、不要复述过程。'
  ].join('\n')
}

/** 催办那一句（2026-12-12 用户：不能干等、也不能等不到就判死）。 */
export const NUDGE_ATTEMPTS: readonly number[] = [3, 8]
export function nudgeQuestion(groupName: string): string {
  return [
    `群里「${groupName}」这一单卡住了。请你在群里 @ 那个该动的人` +
      '（按交接链判断：没人出候选就 @白鳞；有候选没选就 @巳蛇；选了没写就 @对应写手；写了没过就 @写手改；定稿了就让巳蛇自己发），',
    '并说明「该你动了」。做完回一行 NUDGE:ok。'
  ].join('\n')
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

/** 群里的审稿结论 `PASS:ok`（凭据后置的唯一开关：没它就不发凭据）。 */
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
