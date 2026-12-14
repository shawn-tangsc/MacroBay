/**
 * 「生成帖子」结果的**手机推送**（2026-12-13，用户要求推手机并标明这是测试）。
 *
 * 规矩：
 * 1. 走通知系统（`submitNotification`），与真实推送**同一套**入口、批准表、投递与回执；
 * 2. 与真实推送只有两点不同：`namespace: 'test'`（独立去重命名空间）与标题里的【测试】——
 *    后者由签署人落在 i18n 文案表里（`【测试】帖子生成结果 · {title}`），**代码里没有中文字面量**；
 * 3. 正文是**纯文本**：`**` `##` `---` 这类标记一律去掉；稿子正文照推（稿本身就是内容）；
 * 4. 文案里不出现内部标识（itemId / requestKey / 短号）；`{title}` 只给新闻标题；
 * 5. 一次生成只推一条，重跑算新的一次：去重键按批准表模板 `post-generation:{runAt}` 逐字给变量。
 *
 * 事件 `market-intelligence.post-generation.result` 已由情报模块产品经理签署（`a0e13c57a`，中心 + 手机）。
 */
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'

import type { GroupTaskRun } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRuntime'

import { allAgentRoles } from '../../../contracts/agentRoles'
import { MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS } from '../../../contracts/notificationEventKeys'
import { plainPostText, postBodyOfStep, splitPostOf } from '../../../contracts/postGenerationPost'
import { postSnapshotOfRunStepsOf } from './postGenerationPostOf'
import type { PostGenerationMaterial } from './postGenerationMaterial'

// 切分与清洗只有一份（contracts），这里沿用旧名字给调用方与用例，行为不变。
export { postBodyOfStep, splitPostOf }
/** 原样（零处理）：记录、详情、判据都用这一份。 */
export const plainPhoneText = plainPostText

/**
 * 渠道出口唯一的一次转换（手机只收纯文本）：在这里剥 Markdown 标记。
 * 调用方必须在记录里写明「按手机渠道转纯文本发出」，且原样正文另存（steps 原文即原样）。
 */
export function channelPlainTextOf(text: string): string {
  return text
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/__(.+?)__/g, '$1')
    .replace(/^\s{0,3}(?:[-*_]\s*){3,}$/gm, '')
    .replace(/`+/g, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export const POST_GENERATION_EVENT_TYPE_ID = MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS.postGenerationResult

/**
 * 推送的**发送者头**（用户 2026-12-14：巳蛇推的帖子要像酉鸡那样带头像与名称）：
 * `🐍 巳蛇 · 新闻编辑部`。emoji 与完整显示名都取角色表那一份（`zodiac-snake`），不手写死。
 * 与酉鸡那条同形：`analysisConclusionPush.ts:417` 的 `mark = emoji + ' ' + 干支名`，这里 title 已含「· 栏目」。
 */
export function postGenerationSenderHeadOf(): string {
  const role = allAgentRoles.find((candidate) => candidate.agentId === 'zodiac-snake')
  const emoji = role?.emoji ?? ''
  const title = role?.title ?? ''
  if (title === '') return ''
  return emoji === '' ? title : `${emoji} ${title}`
}

/** 推送标题：**帖子标题**（巳蛇那棒单独起的）；取不到回落旧切法，再取不到回落新闻原标题（不编标题）。 */
export function postGenerationTitleOf(run: GroupTaskRun, material: PostGenerationMaterial): string {
  // 成品只读**同一份快照**（契约 §4.3）：structured 优先，老记录 legacy 兜底；这里不再另解析 steps。
  const { title } = postSnapshotOfRunStepsOf(run.steps)
  return title !== '' ? title : material.title
}

/** 正文参数（i18n 模板的 `{body}` 那一段）：成功给稿子本身，失败给「卡在谁（第几棒）」这句话。 */
export function postGenerationBodyOf(run: GroupTaskRun, input: Readonly<{
  /** 业务终态判据：真出稿才推稿子；否则推卡点。 */
  delivered: boolean
  failureDetail?: string
}> = { delivered: run.ok }): string {
  // ①：只推帖子本身——不再追加「审稿：…」（用户 2026-12-13 定；看细节去应用里看）。
  if (input.delivered) {
    // 推送只给**帖子本身**（用户 2026-12-14：要复制正文发出去，中间夹一句「结论：可发」很碍事）。
    // 推送出口按渠道转纯文本一次（唯一例外）；记录里仍是原样。
    // 成品只读**同一份快照**（契约 §4.3）：structured 优先，老记录 legacy 兜底。
    return postSnapshotOfRunStepsOf(run.steps).body
  }
  /**
   * 失败只给**一句**卡点（2026-12-13 真机：同一句写了两遍——`卡在 白鳞 · 选题 (第 1 棒) · 卡在 白鳞 · 选题（第 1 棒：没交选题判断）`）。
   * 有业务给的 failureDetail 就只用它（它带「为什么」，如「没交选题判断」）；
   * 没有才用 stuckAt 拼一句。运行时的过程长句（「一直没开口（180 秒 × 3 次…）」）不进手机。
   */
  const business = channelPlainTextOf(input.failureDetail ?? '')
  if (business !== '') return business
  return run.stuckAt === null ? '' : `卡在 ${run.stuckAt.who}（${run.stuckAt.step}）`
}

/** 英文发送者头：`🐍 Snake · Newsroom`（不带干支，与酉鸡英文同形）。 */
const RENDERED_REASON_ZH = '生成帖子的一次结果。'
const RENDERED_REASON_EN = 'One result from post generation.'

/** 正文（成品句子）：成功 = 群名一行 + 帖子标题一行 + 空行 + 帖子正文；失败 = 一句卡点。 */
function renderedBodyOfAt(language: 'zh-CN' | 'en-US', run: GroupTaskRun, material: PostGenerationMaterial, delivered: boolean, failureDetail: string | undefined): string {
  void language
  if (!delivered) {
    const business = channelPlainTextOf(failureDetail ?? '')
    if (business !== '') return business
    return run.stuckAt === null ? '' : `卡在 ${run.stuckAt.who}（${run.stuckAt.step}）`
  }
  const title = postGenerationTitleOf(run, material)
  const body = postGenerationBodyOf(run, { delivered: true })
  /**
   * 2026-12-15 用户（05:03 截图原话「这两行位置换一下，标题和正文要连在一起」）：
   * 群名那一行挪到**最前**，帖子标题紧贴正文。
   * 形状：群名一行（裸群名，不加「群名：」前缀）→ 帖子标题一行 → 空行 → 正文。
   * 群名只有这一处用处：这一版十二生肖殿里祖师爷能按群名把信息转回群里。
   */
  const room = run.roomName.trim()
  const head = room === '' ? [] : [room]
  if (title.trim() !== '') head.push(title.trim())
  const headText = head.join('\n')
  return [headText, body.trim()].filter((part) => part !== '').join('\n\n')
}

export function postGenerationNotificationOf(input: Readonly<{
  run: GroupTaskRun
  material: PostGenerationMaterial
  /** 本次推送时刻（去重键用）：一次生成一条，重跑算新的一次。 */
  at: string
  /** 业务终态判据（默认按运行时的「每个人都说过一次」）。 */
  delivered?: boolean
  failureDetail?: string
}>): NotificationSubmitRequest {
  const { run, material, at } = input
  const delivered = input.delivered ?? run.ok
  const bodyOf = (language: 'zh-CN' | 'en-US'): string =>
    renderedBodyOfAt(language, run, material, delivered, input.failureDetail)
  return pushRequestOf({ at, bodyOf, itemId: material.itemId })
}

/**
 * **成品**的三段推送：发送者头 → 帖子标题（单独一行）→ 帖子正文（2026-12-14 真机）。
 *
 * 兜底收口（`postGenerationFallbackFinish`）也要用这一处：它以前自己拼 `titleParams`，
 * 推出去成了「帖子生成结果 · 关于〈…〉的帖子」＋候选列表，既没有发送者头、也不是成品。
 * 失败／驳回没有稿，`title` 传空、`body` 传那一句原话即可（同一形状）。
 */
export function postGenerationNotificationOfPost(input: Readonly<{
  at: string
  title: string
  body: string
  itemId?: string
}>): NotificationSubmitRequest {
  const text = [input.title.trim(), input.body.trim()].filter((part) => part !== '').join('\n\n')
  return pushRequestOf({ at: input.at, bodyOf: () => text, itemId: input.itemId })
}

/**
 * **改版推送**（2026-12-15：续单改稿审过之后要回到读者频道）。形状照成功推送，只在最前面多一句
 * 「改版 · 第 N 版」，其余一字不差（群名／标题／空行正文），不另造一套人话头。
 */
export function postGenerationNotificationOfRevision(input: Readonly<{
  at: string
  version: number
  title: string
  body: string
  roomName?: string
  itemId?: string
}>): NotificationSubmitRequest {
  const marker = `改版 · 第 ${String(input.version)} 版`
  const room = (input.roomName ?? '').trim()
  // 与成功推送同一顺序（2026-12-15 用户：标题和正文要连在一起）：改版标记 → 群名 → 标题 → 空行 → 正文。
  const head = room === '' ? [marker] : [marker, room]
  if (input.title.trim() !== '') head.push(input.title.trim())
  const text = [head.join('\n'), input.body.trim()].filter((part) => part !== '').join('\n\n')
  return pushRequestOf({ at: input.at, bodyOf: () => text, itemId: input.itemId })
}

/**
 * 推送请求的**唯一形状**（发送者头占标题位；正文由调用方给成品句子）。
 * 两条路径（业务正常收口、兜底收口）只差「正文怎么来」，其余一字不差——所以拼电缆只写这一份。
 */
function pushRequestOf(input: Readonly<{
  at: string
  bodyOf: (language: 'zh-CN' | 'en-US') => string
  itemId?: string
}>): NotificationSubmitRequest {
  const { at } = input
  const head = postGenerationSenderHeadOf()
  const role = allAgentRoles.find((candidate) => candidate.agentId === 'zodiac-snake')
  const headEn = role === undefined || (role.en ?? '') === '' ? head : `${role.emoji ?? ''} ${role.en ?? ''}`.trim() + ' · Newsroom'
  return {
    // 直接写常量表成员：生产者门禁只认「字面量 / 常量表成员」，隔一层 `const` 就判成不可判；
    // id 的唯一来源仍是 `notificationEventKeys`（`POST_GENERATION_EVENT_TYPE_ID` 只是给用例复用）。
    eventTypeId: MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS.postGenerationResult,
    producerId: 'market-intelligence',
    // 这条线现在是**标准流程**（用户 2026-12-13「还【测试】这个是标准流程了」）：
    // 不再用 test 命名空间，去重键与真实通知同一域；标题里的【测试】与正文首句由签署人从 i18n 文案表撤掉。
    // 批准表模板 `post-generation:{runAt}`：变量名逐字对齐，缺一个平台会按 missing-dedupe-key 拒收。
    dedupeVars: { builder: 'template', vars: { runAt: at } },
    // 与酉鸡那条推同一个做法（`analysisConclusionPush.ts:482`）：交**成品句子** `rendered`，
    // 标题就是发送者头本身（`🐍 巳蛇 · 新闻编辑部`），不再走「帖子生成结果 · {title}」那层模板。
    // 正文＝帖子标题 + 帖子正文（标题单独一行在上），发送者位不塞标题、名字不重复。
    rendered: {
      'zh-CN': { title: head, body: input.bodyOf('zh-CN'), reason: RENDERED_REASON_ZH, reasonKind: 'internal' as const },
      'en-US': { title: headEn, body: input.bodyOf('en-US'), reason: RENDERED_REASON_EN, reasonKind: 'internal' as const }
    },
    // 哪条素材（2026-12-14 结构化）：读者在手机回复这条推送再要一篇时，按它取原文与判读，
    // 不再从正文里认「素材 id：」那行。没有 id 就不传（不编一个）。
    ...(input.itemId === undefined || input.itemId.trim() === '' ? {} : { sourceItemId: input.itemId.trim() }),
    actions: [],
    occurredAt: at
  }
}
