/**
 * 「生成帖子」这条新线（2026-12-13，用户拍板）：**不碰巳蛇现有发帖链路**，另起一条走群任务运行时。
 *
 * 11 步（用户 2026-12-13 定稿，正文与标题分两次审）：
 * 0 巳蛇初判 / 1 白鳞 3 候选 / 2 巳蛇选 1 / 3 白鳞开工卡 11 项 / 4 青鳞大纲六段 /
 * 5 巳蛇审卡与大纲 / 6 青鳞正文 / 7 巳蛇审正文 / 8 青鳞标题 / 9 巳蛇审标题 / 收口推手机。
 * 留痕（ledger，巳蛇名下）：actorKey zodiac-snake；steps 每步原文（运行时原样给）；
 * final 成：已完成 · N 秒；驳回：不写（原因）；不成：卡在谁 / 哪一步。
 */
import type { DatabaseSync } from 'node:sqlite'

import { groupTaskRooms } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRooms'
import {
  runGroupTask,
  type GroupTaskLedger,
  type GroupTaskRun,
  type GroupTaskWorkflow
} from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRuntime'
import type { PostGenerationRunner } from '@platform/desktop/main/bypassEmbed/bypassEmbedPostGenerationRunner'

import { allAgentRoles } from '../../../contracts/agentRoles'
import { workLogActorOf } from '../../../contracts/workLogActors'
import type { WorkLogStore } from '../store/workLogStore'
import { readLatestNewsMaterial, type PostGenerationMaterial } from './postGenerationMaterial'
import {
  initialVerdictOf,
  parseReviewOf,
  prepMissingOf,
  prepRecordOf,
  recheckVerdictOf,
  refusalReasonOf,
  type PrepItemName
} from '../../../contracts/postGenerationItems'
import { postOf } from '../../../contracts/postGenerationPost'
import { plainPhoneText, postGenerationNotificationOf } from './postGenerationNotifier'

const SNAKE_ACTOR_KEY = 'zodiac-snake'
/** 白鳞 → 青鳞 → 巳蛇（有序：第一棒是选题，最后一棒是审稿）。 */
const MEMBER_AGENT_IDS = ['publish-writer-bailin', 'publish-writer-qinglin', SNAKE_ACTOR_KEY] as const
/** 群名第三段（对象）上限：约 20 汉字以内，长了压对象。 */
const NAME_OBJECT_MAX = 24
/** 开场素材摘录上限：群消息不能把整篇正文都灌进去，超出标「[素材已截断]」。 */
const GOAL_MATERIAL_MAX = 600
/**
 * 「交稿」的判据（业务口径，2026-12-13 真机后定）：青鳞那一棒必须**真的是一篇稿**——
 * 正文至少 200 字；白鳞那一棒至少 20 字（「我先判」这类过程话不算选题判断）。
 * 这不是内容评判，只是「有没有东西」的下限；低于它就算没交稿，终态判失败、手机推卡点。
 */
const MIN_DRAFT_CHARS = 200
const MIN_TOPIC_CHARS = 20

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

const memberNameOf = (agentId: string): string | undefined =>
  allAgentRoles.find((role) => role.agentId === agentId)?.title

/** 群名里不许出现内部标识，也不许因为标题自带「·」把三段撑成四段。 */
const sanitizeObject = (title: string): string => {
  const cleaned = title.replace(/[·\n\r]/g, ' ').replace(/\s+/g, ' ').trim()
  const clipped = cleaned.length > NAME_OBJECT_MAX ? `${cleaned.slice(0, NAME_OBJECT_MAX)}…` : cleaned
  return clipped === '' ? '未指定对象' : clipped
}

const objectOfMaterial = (material: PostGenerationMaterial): string => `关于〈${material.title}〉的帖子`

/** 群名末尾的时刻：本地 HH:MM:SS（带秒：同一分钟内连点两次也不撞名）。 */
const clockLabelOf = (at: Date): string => at.toTimeString().slice(0, 8)

/**
 * 失败原话（2026-12-13 真机）：宿主回的是 `create-room-refused: bot/refused · Another group chat…`，
 * 推给读者时去掉内部码，只留人看得懂那句——**不许把建群失败改写成「卡在第 1 棒」**。
 */
const readableFailureOf = (detail: string): string => detail
  .replace(/create-room-refused:\s*/gu, '')
  .replace(/\bbot\/refused\b/gu, '')
  .replace(/\s{2,}/gu, ' ')
  .replace(/^\s*·\s*/u, '')
  .trim()

/**
 * 审稿「结论：…」那一行怎么算结算（2026-12-13 真机）。
 *
 * 三值（发 / 不发 / 不继续）＝结算；「不过 / 打回 / 改」是改稿要求，**不算**结算；
 * 没写「结论：」行或写了个不认识的词，也不算——不猜。
 */
const REVIEW_VERDICT_LINE = /^(?:整单结论|结论)\s*[：:]\s*(.*)$/u
const FINAL_VERDICTS: readonly string[] = ['发', '通过', '过', '可以发', '不发', '不继续', '拒', '拒稿']
/** 终态里「判发」的那几个（其余终态值都算「判不发」）。 */
const PUBLISH_VERDICT_PATTERN = /^(?:发|通过|过|可以发)$/u
const REVISION_PATTERN = /^(不过|打回|改|重写|退回|修改)/u

export function reviewVerdictOf(text: string): Readonly<{ final: boolean; reason: string }> {
  const line = text.split('\n').map((raw) => raw.trim()).find((raw) => REVIEW_VERDICT_LINE.test(raw))
  if (line === undefined) return { final: false, reason: '审稿还没写「结论：」' }
  const value = (REVIEW_VERDICT_LINE.exec(line)?.[1] ?? '').trim()
  if (FINAL_VERDICTS.includes(value)) return { final: true, reason: value }
  if (REVISION_PATTERN.test(value)) return { final: false, reason: `审稿打回（${value}），等改稿后再审` }
  return { final: false, reason: `审稿结论还没落定（${value === '' ? '空' : value}）` }
}

/** 群里真的发出去了吗（2026-12-13 真机：记录说失败、稿其实 21:34 发出——判据要认回执）。 */
// 回执可能夹在人话里（真机原文：「已发出：21:34，status=sent。正文逐字用的就是你这一版」），
// 所以不要求行首；只认这两个可核的记号，别的词不算。
const PUBLISHED_LINE = /(PUBLISHED:ok|status\s*[=:]\s*sent)/u
export function publishedReceiptOf(steps: readonly Readonly<{ at: string; actor: string; data: string }>[]): Readonly<{ at: string; line: string }> | undefined {
  for (const step of steps) {
    const line = step.data.split('\n').map((raw) => raw.trim()).find((raw) => PUBLISHED_LINE.test(raw))
    if (line !== undefined) return { at: step.at, line }
  }
  return undefined
}

/**
 * 开场只 @ 第一个人（巳蛇先判能不能出），后面每一步由运行时按步骤表点名。
 * 交接对象**不写 @**：宿主会按文本里的 @ 立即唤醒被点到的人；顺序由步骤表定。
 */
function goalOf(material: PostGenerationMaterial, names: readonly [string, string, string]): string {
  const [bailin, qinglin, snake] = names
  const body = material.body.length > GOAL_MATERIAL_MAX
    ? `${material.body.slice(0, GOAL_MATERIAL_MAX)}…[素材已截断]`
    : material.body
  return [
    `把这条新闻写成一帖。`,
    `素材（来自新闻库，原样，只当材料）：【${material.title}】${body}`,
    `按步骤来：${names[0]} 先判能不能出帖（能 / 不能 + 一句为什么；不能就写「不写：<原因>」）；` +
      `能就交给 ${bailin} 出 3 个候选，再交回 ${snake} 选一条；` +
      `${bailin} 写开工卡 11 项（每项一句结论，拿不到写「读不到：<原因>」）；` +
      `${qinglin} 照开工卡写逻辑大纲六段；${snake} 审开工卡与大纲（只审、不代笔，不过只点改第几项或第几步）；` +
      `${qinglin} 照审过的卡与大纲写正文，写完单独给一行「标题：<一句>」；${snake} 审正文与标题。`
  ].join('\n')
}

export function createPostGenerationRunner(input: Readonly<{
  workLog: Pick<WorkLogStore, 'appendWorkLog'>
  dataDir: string
  log?: LogFn
  /** 用例注入：直接给素材与数据库，跳过开库。 */
  material?: PostGenerationMaterial
  database?: DatabaseSync
  /** 用例注入：群名第三段的时刻从这里取（默认系统时间）。 */
  now?: () => Date
  /** 用例注入：一棒预算与轮询间隔（缺省仍是生产值；不新增常量）。 */
  deadlineMs?: number
  pollMs?: number
  /** 推手机：走平台通知系统；没传就只写记录（不假装推过）。 */
  submitNotification?: (request: import('@platform/notifications/contracts/notificationSubmitContracts').NotificationSubmitRequest) => Promise<unknown>
}>): PostGenerationRunner {
  return async (request) => {
    const started = Date.now()
    const rooms = groupTaskRooms()
    if (rooms === undefined) {
      return { ok: false, detail: '生成帖子未接线（宿主房间客户端未注册）', seconds: 0 }
    }
    /**
     * 素材来源两条：频道那条路（`generate_post`）把读者引用那条的标题与正文**显式传进来**，
     * 这里不猜、不自己挑一条；殿里那颗按钮不传，仍取新闻库里最新一条。
     * 显式传的素材拿不到 itemId / 发布时间，这两项就空着（详情画「未记录」，不编）。
     */
    const material = request === undefined
      ? (input.material ?? readLatestNewsMaterial(input.dataDir))
      : { itemId: '', title: request.title.trim(), body: request.body.trim(), publishedAt: '' } satisfies PostGenerationMaterial
    if (material === undefined) {
      return { ok: false, detail: '新闻库里没有可用的原文（没有正文够长的新闻，不编素材）', seconds: 0 }
    }
    const names = MEMBER_AGENT_IDS.map(memberNameOf)
    if (names.some((name) => name === undefined)) {
      input.log?.('warn', 'post-generation-member-unmapped', { agentIds: [...MEMBER_AGENT_IDS] })
      return { ok: false, detail: '发帖成员有角色不在名册里，未建群', seconds: Math.round((Date.now() - started) / 1000) }
    }
    const [bailin, qinglin, snake] = names as [string, string, string]
    const nowDate = input.now ?? (() => new Date())

    /** 步骤表（2026-12-13 用户定）：同一人可以出现多步——巳蛇在初判 / 开工卡 / 审稿出现三次。 */
    const stepActor = (name: string) => ({ id: '', name })
    const workflow: GroupTaskWorkflow = {
      workKeyPrefix: 'postgen',
      /**
       * 群名第三段带**本次时刻**（2026-12-13 真机：21:30 那单的群还在，22:05 同名再建被宿主拒，
       * 0 秒失败还把原因嫁祸给白鳞）。三段格式不变，时刻放第三段末尾；带秒，同一分钟内连点也不撞。
       */
      name: `巳蛇 · 生成帖子 · ${sanitizeObject(material.title)} ${clockLabelOf(nowDate())}`,
      members: [stepActor(bailin), stepActor(qinglin), stepActor(snake)],
      steps: [
        { actor: stepActor(snake), deliverable: '初判：能不能出帖——能 / 不能 + 一句为什么；不能就写「不写：<原因>」', minChars: 6 },
        { actor: stepActor(bailin), deliverable: '三候选：3 个观点，每条写「观点一句 + 为什么成立」', minChars: 30 },
        { actor: stepActor(snake), deliverable: '选观点：选第 N 条 + 一句为什么（只选，不写开工卡）', minChars: 4 },
        // 开工卡 11 项由白鳞写（逻辑大纲归青鳞，巳蛇只审、不代笔）；项名与详情那 12 行逐字一致。
        {
          actor: stepActor(bailin),
          deliverable: '开工卡 11 项：素材 / 问题 / 受众与标的 / 传导 / 关键读数 / 论证 / 简报 / 钱怎么办 / 身份 / 心情 / 版面；每项一句结论，拿不到写「读不到：<原因>」，不许写待定',
          minChars: 60
        },
        { actor: stepActor(qinglin), deliverable: '逻辑大纲：六段各一句（① 判断 ② 数据 ③ 换算 ④ 行动 ⑤ 成本与门槛 ⑥ 情绪落点）', minChars: 30 },
        { actor: stepActor(snake), deliverable: '审卡与大纲：逐项判有没有结论、逐段判合不合格；过 / 不过：改第几项或第几步 + 为什么（只审，不代笔）', minChars: 6 },
        { actor: stepActor(qinglin), deliverable: '正文：照审过的开工卡与大纲写正文（用【正文】包住，不含标题、不留占位标题行）', minChars: MIN_DRAFT_CHARS },
        { actor: stepActor(snake), deliverable: '审正文：发 / 不发 + 理由 + 改稿轮次；不过只点「改第几处」（只审，不代笔）', minChars: 4 },
        // 标题单独一步、看着已通过的正文起（用户 2026-12-13 定稿：正文与标题分两次审）。
        { actor: stepActor(qinglin), deliverable: '标题：看着已通过的正文单独起一行「标题：<一句>」（含情绪＋事件、给结论、≤20 字、不许问句与口号）', minChars: 4 },
        { actor: stepActor(snake), deliverable: '审标题：过 / 不过：改标题（只退标题，最多一轮）', minChars: 4 }
      ],
      goal: goalOf(material, [bailin, qinglin, snake]),
      // 一步 3 分钟；推送由本文件跑完后自己发（运行时不再认识推送）。
      deadlineMs: input.deadlineMs ?? 180_000
    }
    const titleKey = workLogActorOf(SNAKE_ACTOR_KEY).titleKeys.find((key) => key.endsWith('.aiAction')) ?? workLogActorOf(SNAKE_ACTOR_KEY).titleKeys[0]!
    /**
     * 按**步骤序号**取原文（2026-12-13 用户定稿 11 步；同一个人出现多步）：
     * 0 初判 / 1 三候选 / 2 选观点 / 3 开工卡 11 项 / 4 逻辑大纲 / 5 审卡与大纲 /
     * 6 正文 / 7 审正文 / 8 标题 / 9 审标题。（第 ⑪ 步「推手机」由本文件收口，不是群内一步。）
     */
    const stepAt = (run: GroupTaskRun, index: number): GroupTaskRun['steps'][number] | undefined =>
      run.steps.find((step) => step.index === index)
    const textAt = (run: GroupTaskRun, index: number): string => plainPhoneText(stepAt(run, index)?.data ?? '')
    /**
     * 开工卡 12 项：11 项从白鳞那一棒按行首项名收，逻辑大纲取青鳞大纲那一段原文。
     * 键全在、没交的 null（详情画「未记录」，不拿正文反推）。
     */
    const prepOf = (run: GroupTaskRun): Readonly<Record<PrepItemName, string | null>> => {
      const fromCard = prepRecordOf(textAt(run, 3))
      const outline = textAt(run, 4).trim()
      return { ...fromCard, 逻辑大纲: outline === '' ? null : outline }
    }
    /** 关键项（除心情）缺了哪些：缺就不许进写手那一步。 */
    const missingPrepOf = (run: GroupTaskRun): readonly string[] => prepMissingOf(prepOf(run))
    const ledger: GroupTaskLedger = {
      actorKeyOf: () => SNAKE_ACTOR_KEY,
      /** 第 ① 步判「不能出」＝驳回：立刻收口，不走第 ② 步（用户 2026-12-13）。 */
      settledEarly: (run) => initialVerdictOf(textAt(run, 0)) === 'refused',
      objectOf: () => objectOfMaterial(material),
      stepsOf: (run) => run.steps,
      /**
       * 终态判据归业务：开工卡齐、大纲审过、正文审过、标题审过，缺一件都不算成。
       * 判据按步骤序号算，不按「第几个成员」。
       */
      finalOf: (run) => {
        /**
         * 建群/点名就没成：一棒都没开跑，**不许**按「第 1 步没交」判（2026-12-13 真机嫁祸）。
         * 这时只说真实原因（宿主原话，去掉内部码）。
         */
        if (run.steps.length === 0) {
          const reason = readableFailureOf(run.detail)
          return { status: 'failed' as const, summary: reason === '' ? '未开跑就失败（原因未记录）' : reason }
        }
        const receipt = publishedReceiptOf(run.steps)
        if (receipt !== undefined) {
          const at = new Date(receipt.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
          // 群里发出去了就是成：判据是回执/账，不是运行时的「步骤交齐」（2026-12-13 用户口径）。
          return { status: 'succeeded' as const, summary: `已完成 · ${String(run.seconds)} 秒 · 稿在 ${at} 发出（回执：${receipt.line}）` }
        }
        // ① 判「不能出」是合法结论：不写、不推稿，记录照实写原因（不算失败）。
        const initial = textAt(run, 0)
        if (initialVerdictOf(initial) === 'refused') {
          // ① 判「不能出」＝驳回（refused）：合格的「不写」决定，不是失败。
          return { status: 'refused' as const, summary: `第 ① 步驳回：不写（${refusalReasonOf(initial)}）` }
        }
        // 关键项缺结论：没进写手那一步（业务判据，不拿正文反推）。
        const missing = missingPrepOf(run)
        if (missing.length > 0) {
          return { status: 'failed' as const, summary: `卡在 ${bailin}（开工卡缺 ${missing.join('、')}，没进写手那一步）` }
        }
        if (textAt(run, 4).length < MIN_TOPIC_CHARS) {
          return { status: 'failed' as const, summary: `卡在 ${qinglin}（第 5 步：没交逻辑大纲）` }
        }
        if (recheckVerdictOf(textAt(run, 5)) === 'reject') {
          return { status: 'failed' as const, summary: `卡在 ${snake}（第 6 步：审卡与大纲没通过）` }
        }
        if (textAt(run, 6).length < MIN_DRAFT_CHARS) {
          return { status: 'failed' as const, summary: `卡在 ${qinglin}（第 7 步：没交正文）` }
        }
        const draftVerdict = reviewVerdictOf(textAt(run, 7))
        if (!draftVerdict.final) {
          return { status: 'failed' as const, summary: `卡在 ${snake}（第 8 步：审正文没通过）` }
        }
        if (!PUBLISH_VERDICT_PATTERN.test(draftVerdict.reason)) {
          return { status: 'succeeded' as const, summary: `审稿判不发（${draftVerdict.reason}），没有推稿` }
        }
        if (textAt(run, 8).length < 4) {
          return { status: 'failed' as const, summary: `卡在 ${qinglin}（第 9 步：没交标题）` }
        }
        const titleVerdict = reviewVerdictOf(textAt(run, 9))
        if (!titleVerdict.final) {
          return { status: 'failed' as const, summary: `卡在 ${snake}（第 10 步：审标题没通过）` }
        }
        return run.ok
          ? { status: 'succeeded' as const, summary: `已完成 · ${String(run.seconds)} 秒（正文与标题都已过审）` }
          : { status: 'failed' as const, summary: `卡在 ${run.stuckAt === null ? '未知' : `${run.stuckAt.who}（${run.stuckAt.step}）`}` }
      },
      /**
       * 结算判据（2026-12-13 用户定稿 11 步）：正文审过才允许写标题，标题审过才允许收口推手机。
       * 退回用运行时的 redo:N（清空第 N 步及之后重跑），最多一轮；再不过就等超时失败。
       */
      settled: (run) => {
        if (publishedReceiptOf(run.steps) !== undefined) return { settled: true }
        const initial = textAt(run, 0)
        if (initial.length === 0) return { settled: false, reason: `${snake} 还没判能不能出帖` }
        const initialVerdict = initialVerdictOf(initial)
        if (initialVerdict === 'unknown') return { settled: false, reason: `${snake} 还没写清「能 / 不能」` }
        if (initialVerdict === 'refused') return { settled: true }
        if (textAt(run, 1).length < MIN_TOPIC_CHARS) return { settled: false, reason: `${bailin} 还没交三个候选` }
        if (textAt(run, 2).length < 4) return { settled: false, reason: `${snake} 还没选观点` }
        if (textAt(run, 3).length < MIN_TOPIC_CHARS) return { settled: false, reason: `${bailin} 还没交开工卡` }
        const missing = missingPrepOf(run)
        if (missing.length > 0) {
          // 关键项缺结论：记一条 prep-incomplete，退回开工卡那一步（最多一轮），不进写手。
          input.log?.('warn', 'prep-incomplete', { missing, redos: run.redos })
          return run.redos === 0
            ? { settled: false, reason: `开工卡缺项：${missing.join('、')}`, redo: 3 }
            : { settled: false, reason: `开工卡改了一轮仍缺：${missing.join('、')}（没让写手动笔）` }
        }
        if (textAt(run, 4).length < MIN_TOPIC_CHARS) return { settled: false, reason: `${qinglin} 还没交逻辑大纲` }
        if (textAt(run, 5).length === 0) return { settled: false, reason: `${snake} 还没审开工卡与大纲` }
        const recheck = recheckVerdictOf(textAt(run, 5))
        if (recheck === 'unknown') return { settled: false, reason: `${snake} 审卡结论没写清「过 / 不过」` }
        if (recheck === 'reject') {
          const line = (textAt(run, 5).split('\n')[0] ?? '').trim()
          // 改「第几项」回开工卡那一步；改「第几步 / 第几段」回大纲那一步。
          const backToCard = /改第?\s*\d+\s*(?:项|格)/u.test(line)
          return run.redos === 0
            ? { settled: false, reason: `审卡与大纲不过：${line}`, redo: backToCard ? 3 : 4 }
            : { settled: false, reason: `审卡与大纲改了一轮仍不过：${line}` }
        }
        if (textAt(run, 6).length < MIN_DRAFT_CHARS) return { settled: false, reason: `${qinglin} 还没交正文` }
        const draftReview = stepAt(run, 7)
        if (draftReview === undefined) return { settled: false, reason: `${snake} 还没审正文` }
        const draftVerdict = reviewVerdictOf(draftReview.data)
        if (!draftVerdict.final) {
          // 正文不过：退回第 7 步（写手重交正文），最多一轮；不过就不往下走到标题。
          return run.redos === 0
            ? { settled: false, reason: draftVerdict.reason, redo: 6 }
            : { settled: false, reason: `正文改了一轮仍不过：${draftVerdict.reason}` }
        }
        if (!PUBLISH_VERDICT_PATTERN.test(draftVerdict.reason)) return { settled: true }
        const draft = stepAt(run, 6)
        if (draft !== undefined && Date.parse(draftReview.at) < Date.parse(draft.at)) {
          return { settled: false, reason: `${qinglin} 改完正文还没等到 ${snake} 复审` }
        }
        // 正文过了才轮到标题：先要标题，再审标题。
        if (textAt(run, 8).length < 4) return { settled: false, reason: `${qinglin} 还没交标题` }
        const titleReview = stepAt(run, 9)
        if (titleReview === undefined) return { settled: false, reason: `${snake} 还没审标题` }
        const titleVerdict = reviewVerdictOf(titleReview.data)
        if (!titleVerdict.final) {
          return run.redos === 0
            ? { settled: false, reason: titleVerdict.reason, redo: 8 }
            : { settled: false, reason: `标题改了一轮仍不过：${titleVerdict.reason}` }
        }
        const titleStep = stepAt(run, 8)
        if (titleStep !== undefined && Date.parse(titleReview.at) < Date.parse(titleStep.at)) {
          return { settled: false, reason: `${qinglin} 改完标题还没等到 ${snake} 复审` }
        }
        return { settled: true }
      }
    }

    /** 产物：结论取**审标题**那一棒（最终结论）；三项都没命中就不写 review。 */
    const reviewOf = (run: GroupTaskRun): Readonly<Record<string, unknown>> => {
      const parsed = parseReviewOf(stepAt(run, 9)?.data ?? '')
      return Object.keys(parsed).length === 0 ? {} : { review: parsed }
    }
    let lastRevision = 0
    const payloadOf = (current: GroupTaskRun, extra: Readonly<Record<string, unknown>> = {}): Readonly<Record<string, unknown>> => ({
      kind: 'post-generation',
      news: {
        itemId: material.itemId,
        title: material.title,
        publishedAt: material.publishedAt,
        ...(material.url === undefined ? {} : { url: material.url })
      },
      steps: current.steps.map((step) => ({
        at: step.at,
        actor: step.actor,
        name: step.name,
        data: step.data,
        ms: step.ms,
        index: step.index
      })),
      /**
       * 开工卡 12 项：键全在、没交的 null（用户 2026-12-13：详情直接读它们，不从正文反推）。
       * 从第 3 步（巳蛇交开工卡那一棒）按行首项名解析，项名固定、顺序固定。
       */
      prep: prepOf(current),
      ...reviewOf(current),
      members: workflow.members.map((member) => member.name),
      // 交接按**步骤顺序**写（同一个人出现多步），不按成员表顺序。
      handover: workflow.steps?.map((step) => step.actor.name).join(' → ') ?? '',
      /**
       * 标题是**独立字段**（2026-12-13 用户：正文写完后单独起标题）：详情「这帖长什么样」取这里，
       * 不再从正文第一行切；手机与殿里共用 `postOf` 同一条切法，不许各写一套。
       */
      post: postOf(`${stepAt(current, 8)?.data ?? ''}\n${stepAt(current, 6)?.data ?? ''}`, stepAt(current, 9)?.data ?? ''),
      ok: current.ok,
      detail: current.detail,
      seconds: current.seconds,
      nudges: current.nudges,
      ...extra
    })
    const append = (current: GroupTaskRun, revision: number, status: 'running' | 'succeeded' | 'failed' | 'refused', object: string, extra: Readonly<Record<string, unknown>> = {}): void => {
      const at = new Date().toISOString()
      try {
        input.workLog.appendWorkLog({
          workKey: current.workKey,
          revision,
          actorKey: SNAKE_ACTOR_KEY,
          eventKind: 'ai-action',
          status,
          occurredAt: at,
          recordedAt: at,
          titleKey,
          titleParams: { object },
          detailRef: {
            groupName: current.roomName,
            ...(current.roomId === '' ? {} : { roomId: current.roomId }),
            newsItemId: material.itemId
          },
          payload: payloadOf(current, extra)
        })
        lastRevision = revision
      } catch (error) {
        input.log?.('warn', 'post-generation-record-failed', { message: error instanceof Error ? error.message : String(error) })
      }
    }

    const run: GroupTaskRun = await runGroupTask({
      workflow,
      ledger,
      deps: {
        rooms,
        // 单号在写第一条记录之前交给调用方（频道那条路拿它建票据 → 进度可查）。
        ...(request?.onStart === undefined ? {} : { onWorkKey: request.onStart }),
        record: (current, revision) => {
          append(current, revision.revision, revision.status, revision.object)
        },
        // 逐行落日志：查「三只为什么都只说一句」只认这些行。
        log: (event, fields) => input.log?.('info', event, fields),
        ...(input.pollMs === undefined ? {} : { pollMs: input.pollMs })
      }
    })
    /**
     * 推手机（2026-12-13）：有稿可推就推稿本身，其余推卡点/结论；文案标「【测试】」、namespace='test'。
     * 「有稿可推」＝群里已有发布回执，或巳蛇审稿判「发」（新链路不发频道，推手机就是发布）。
     * 不写「每个人说过一次」这种判据（Chief 2026-12-13）。
     */
    /**
     * 第 ① 步驳回：群里立刻说一句「不写：<原因>」（用户 2026-12-13：读者要有回音，原因用巳蛇原话不改写）。
     * 不推稿（下面的 delivered 为 false），也不进第 ② 步。
     */
    const final = ledger.finalOf(run)
    if (final.status === 'refused' && run.roomId !== '') {
      await rooms.postMessage({ sessionId: run.roomId, text: `不写：${refusalReasonOf(textAt(run, 0))}` })
    }
    const finalStatus = final.status
    // 有稿可推＝正文与标题**都**过审（用户 2026-12-13：两次审分开，标题过审才允许推手机）。
    const draftVerdict = reviewVerdictOf(textAt(run, 7))
    const titleVerdict = reviewVerdictOf(textAt(run, 9))
    const delivered = publishedReceiptOf(run.steps) !== undefined
      || (draftVerdict.final && PUBLISH_VERDICT_PATTERN.test(draftVerdict.reason)
        && titleVerdict.final && PUBLISH_VERDICT_PATTERN.test(titleVerdict.reason))
    /**
     * 送达状态**成功也要写**（2026-12-13 真机：手机收到了，详情却写「暂无记录」——违反了
     * 「没有」和「拿不到」必须分开的规矩）。收口那一版跑完推送后补一版，带 delivery{state,reason,at}。
     */
    const markDelivery = (delivery: Readonly<Record<string, unknown>>, channel: string): void => {
      append(run, lastRevision + 1, finalStatus, ledger.objectOf(run), { channel, delivery })
    }
    /**
     * 一棒都没开跑（建群/点名就失败）时**不再补写送达那条版本**（2026-12-13 真机：同一单写了两条 failed）；
     * 推送照发——「失败必推」，且正文用真实原因（见 finalOf 的 steps 为空分支）。
     */
    const recordDelivery = run.steps.length > 0
    if (input.submitNotification === undefined || run.workKey === '') {
      if (recordDelivery) markDelivery({ state: 'none', reason: 'no-channel' }, '未发送')
    } else {
      try {
        await input.submitNotification(postGenerationNotificationOf({
          run,
          material,
          at: new Date().toISOString(),
          delivered,
          failureDetail: delivered ? '' : final.summary
        }))
        if (recordDelivery) markDelivery({ state: 'sent', at: new Date().toISOString() }, '手机已送达')
      } catch (error) {
        input.log?.('warn', 'post-generation-push-failed', { message: error instanceof Error ? error.message : String(error) })
        if (recordDelivery) markDelivery({ state: 'failed', reason: error instanceof Error ? error.message : String(error), at: new Date().toISOString() }, '未送达')
      }
    }
    // 驳回也是合格决定：不算失败（ok=true），detail 给业务那句；真失败才 ok=false。
    input.log?.('info', 'post-generation-finished', { ok: final.status !== 'failed', status: final.status, roomName: run.roomName, seconds: run.seconds })
    return {
      ok: final.status !== 'failed',
      detail: final.status === 'succeeded' ? run.detail : final.summary,
      seconds: run.seconds
    }
  }
}
