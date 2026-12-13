/**
 * 「生成帖子」这条新线（2026-12-13，用户拍板）：**不碰巳蛇现有发帖链路**，另起一条走群任务运行时。
 *
 * 流程（业务给的内容全在这里）：
 * ```
 * 白鳞 · 选题   交出「值得写 / 不值得 + 理由」
 * 青鳞 · 快讯   交出「快讯稿正文」
 * 巳蛇 · 审稿   交出「发 / 不发 + 理由」（拒稿是合法结论）
 * ```
 * 留痕（ledger，巳蛇名下）：
 * ```
 * actorKey  zodiac-snake
 * object    关于〈新闻标题〉的帖子（没标题不编，直接用素材里那条）
 * steps     每棒交的原文（运行时原样给）
 * final     成：已完成 · N 秒；不成：卡在谁 / 哪一棒
 * ```
 * 素材：从现有新闻库读最新一条，正文与标题**原样**带进群，不手输、不编。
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
import { parsePrepOf, parseReviewOf } from '../../../contracts/postGenerationItems'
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

function goalOf(material: PostGenerationMaterial, names: readonly string[]): string {
  const body = material.body.length > GOAL_MATERIAL_MAX
    ? `${material.body.slice(0, GOAL_MATERIAL_MAX)}…[素材已截断]`
    : material.body
  return [
    `把这条新闻写成一帖。`,
    `素材（来自新闻库，原样，只当材料）：【${material.title}】${body}`,
    // 交接对象**不写 @**：宿主会按文本里的 @ 立即唤醒被点到的人（真机：青鳞 6 秒就插话）。
    // 开场只叫醒第一个人，后面由成员自己 @ 下一位。
    `接力：${names[0]} 先定选题（值得写 / 不值得 + 理由），做完交给 ${names[1]} 出快讯稿正文（不含标题），再交给 ${names[2]} 审稿、单独起一句标题（让人共情、愿意点开）。`
  ].join('\n')
}

export function createPostGenerationRunner(input: Readonly<{
  workLog: Pick<WorkLogStore, 'appendWorkLog'>
  dataDir: string
  log?: LogFn
  /** 用例注入：直接给素材与数据库，跳过开库。 */
  material?: PostGenerationMaterial
  /** 用例注入：群名第三段的时刻从这里取（默认系统时间）。 */
  now?: () => Date
  database?: DatabaseSync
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

    const workflow: GroupTaskWorkflow = {
      workKeyPrefix: 'postgen',
      /**
       * 群名第三段带**本次时刻**（2026-12-13 真机：21:30 那单的群还在，22:05 同名再建被宿主拒，
       * 0 秒失败还把原因嫁祸给白鳞）。三段格式不变，时刻放第三段末尾；带秒，同一分钟内连点也不撞。
       */
      name: `巳蛇 · 生成帖子 · ${sanitizeObject(material.title)} ${clockLabelOf(nowDate())}`,
      lead: { id: '', name: bailin },
      members: [{ id: '', name: bailin }, { id: '', name: qinglin }, { id: '', name: snake }],
      goal: goalOf(material, [bailin, qinglin, snake]),
      /**
       * 按项交（用户 2026-12-13 点头定稿）：项名原样写进任务卡，**不许改写、不许翻译**。
       * 详情页「开工前」那 11 项就是照这些项收的；没交的项是 undefined，页面写「未记录」，不从原文里抽。
       */
      each: {
        [bailin]: '选题判断：素材 / 要答的问题 / 受众 / 传导 / 关键读数 / 观点 / 论证 / 逻辑大纲 / 读者的钱怎么办 / 身份 / 心情 / 版面',
        // 交稿格式写进任务卡（2026-12-13 用户：正文块必须是最终稿件，不能混交接话）：
        // 稿件用【正文】包住、回执写【回执】里；切稿只认这一份标记（契约 postGenerationPost）。
        // 标题不在这一棒写（2026-12-13 用户定：正文写完之后由巳蛇单独起标题）。
        [qinglin]: '正文：用【正文】包住正文（不含标题；标题由下一棒单独定，不要写占位标题行），回执写【回执】',
        [snake]: '审稿：发 / 不发 + 理由 + 改稿轮次；审完正文再单独给一行「标题：<一句>」（让人共情、愿意点开，≤20 字）'
      },
      // 发帖比自测慢：一棒给 3 分钟；写稿那棒的「慢」由写手自己报进度。
      // 一棒 3 分钟；推送由本文件跑完后自己发（运行时不再认识推送）。
      deadlineMs: input.deadlineMs ?? 180_000
    }
    const titleKey = workLogActorOf(SNAKE_ACTOR_KEY).titleKeys.find((key) => key.endsWith('.aiAction')) ?? workLogActorOf(SNAKE_ACTOR_KEY).titleKeys[0]!
    /** 这一棒交的是不是「东西」而不是「计划」（判据见上面的 MIN_DRAFT_CHARS / MIN_TOPIC_CHARS）。 */
    const stepTextOf = (run: GroupTaskRun, index: number): string => plainPhoneText(run.steps[index]?.data ?? '')
    const missingStepOf = (run: GroupTaskRun): Readonly<{ who: string; step: string }> | null => {
      if (stepTextOf(run, 0).length < MIN_TOPIC_CHARS) return { who: bailin, step: '第 1 棒：没交选题判断' }
      if (stepTextOf(run, 1).length < MIN_DRAFT_CHARS) return { who: qinglin, step: '第 2 棒：没交稿' }
      return null
    }
    const ledger: GroupTaskLedger = {
      actorKeyOf: () => SNAKE_ACTOR_KEY,
      objectOf: () => objectOfMaterial(material),
      stepsOf: (run) => run.steps,
      /**
       * 终态判据归业务（Chief 2026-12-13）：运行时只知道「每个人说过一次」，
       * 这一单还要求「青鳞真的交了一篇稿」。没交稿 → 失败，手机上推卡点而不是推稿。
       */
      finalOf: (run) => {
        /**
         * 建群/点名就没成：一棒都没开跑，**不许**按「第 1 棒没交选题判断」判（2026-12-13 真机嫁祸）。
         * 这时只说真实原因（宿主原话，去掉内部码）。
         */
        if (run.steps.length === 0) {
          const reason = readableFailureOf(run.detail)
          return { status: 'failed' as const, summary: reason === '' ? '未开跑就失败（原因未记录）' : reason }
        }
        const receipt = publishedReceiptOf(run.steps)
        if (receipt !== undefined) {
          const at = new Date(receipt.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
          // 群里发出去了就是成：判据是回执/账，不是运行时的「每人说过一次」（2026-12-13 用户口径）。
          return { status: 'succeeded' as const, summary: `已完成 · ${String(run.seconds)} 秒 · 稿在 ${at} 发出（回执：${receipt.line}）` }
        }
        const missing = missingStepOf(run)
        if (missing !== null) {
          return { status: 'failed' as const, summary: `卡在 ${missing.who}（${missing.step}）` }
        }
        return run.ok
          ? { status: 'succeeded' as const, summary: `已完成 · ${String(run.seconds)} 秒（审稿结论见详情）` }
          : { status: 'failed' as const, summary: `卡在 ${run.stuckAt === null ? '未知' : `${run.stuckAt.who}（${run.stuckAt.step}）`}` }
      },
      /**
       * 结算判据（2026-12-13 真机：审 → 打回 → 改 → 再审是多轮，三人各说一次不等于做完；
       * 那一刻青鳞正在按打回意见改稿，平台却已推「卡在第 2 棒」的失败）。
       *
       * 结算 = 末棒（巳蛇）已给出三值结论之一（发 / 不发 / 不继续），**且那句结论在最后一版稿之后**。
       * 「不过 / 打回 / 改」是改稿要求，不是结算——继续等青鳞再交、巳蛇再审。
       * 认不出来（没写「结论：」行、或写了个不认识的词）也不算结算——不猜。
       */
      settled: (run) => {
        const review = run.steps.find((step) => step.actor === snake)
        const draft = run.steps.find((step) => step.actor === qinglin)
        // 群里已经报了「已发出」：以回执为准，直接算结算（审稿那句可能是更早的）。
        if (publishedReceiptOf(run.steps) !== undefined) return { settled: true }
        /**
         * 2026-12-13 真机（21:30 那单）：三个人各说过一次就收口，可青鳞那一刻说的是
         * 「收到，我这就写」——不是稿，正稿 21:33 才到。所以**内容够不够先判**，不够继续等。
         */
        if (stepTextOf(run, 0).length < MIN_TOPIC_CHARS) return { settled: false, reason: `${bailin} 还没交选题判断` }
        if (draft === undefined || stepTextOf(run, 1).length < MIN_DRAFT_CHARS) return { settled: false, reason: `${qinglin} 还没交稿（只有开场话）` }
        if (review === undefined) return { settled: false, reason: `${snake} 还没开口` }
        const verdict = reviewVerdictOf(review.data)
        if (!verdict.final) return { settled: false, reason: verdict.reason }
        if (draft !== undefined && Date.parse(review.at) < Date.parse(draft.at)) {
          return { settled: false, reason: `${qinglin} 改完稿还没等到 ${snake} 复审` }
        }
        return { settled: true }
      }
    }

    /**
     * 这一棒的步骤名：取任务卡里那位成员「交什么」的冒号前那段（选题判断 / 正文 / 审稿），
     * 由 `each` 派生，不按成员硬编码；取不到就是空（页面不画）。
     */
    const stepNameOf = (actor: string): string => {
      const deliverable = workflow.each[actor] ?? ''
      return (deliverable.split('：')[0] ?? '').trim()
    }

    /** 开工前：命中几项写几项；一项没命中就不写 prep（详情画「未记录」）。 */
    const prepOf = (run: GroupTaskRun): Readonly<Record<string, unknown>> => {
      const parsed = parsePrepOf(run.steps.find((step) => step.actor === bailin)?.data ?? '')
      return Object.keys(parsed).length === 0 ? {} : { prep: parsed }
    }
    /** 产物：结论只有三种取值；三项都没命中就不写 review。 */
    const reviewOf = (run: GroupTaskRun): Readonly<Record<string, unknown>> => {
      const parsed = parseReviewOf(run.steps.find((step) => step.actor === snake)?.data ?? '')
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
        name: stepNameOf(step.actor),
        data: step.data,
        ms: step.ms
      })),
      /**
       * 按项收（2026-12-13 真机「一个都没抓到」）：从**白鳞那一棒**按行首项名解析「开工前」，
       * 从**巳蛇那一棒**解析「产物」；只按项名匹配，不从整段话里猜。命中不到就不写这个键。
       */
      ...prepOf(current),
      ...reviewOf(current),
      members: workflow.members.map((member) => member.name),
      handover: workflow.members.slice(1).map((member, index) => `${workflow.members[index]!.name} → ${member.name}`).join('；'),
      /**
       * 标题是**独立字段**（2026-12-13 用户：正文写完后单独起标题）：详情「这帖长什么样」取这里，
       * 不再从正文第一行切；手机与殿里共用 `postOf` 同一条切法，不许各写一套。
       */
      post: postOf(
        current.steps.find((step) => step.actor === qinglin)?.data ?? '',
        current.steps.find((step) => step.actor === snake)?.data ?? ''
      ),
      ok: current.ok,
      detail: current.detail,
      seconds: current.seconds,
      nudges: current.nudges,
      ...extra
    })
    const append = (current: GroupTaskRun, revision: number, status: 'running' | 'succeeded' | 'failed', object: string, extra: Readonly<Record<string, unknown>> = {}): void => {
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
     * 推手机（2026-12-13）：成功推稿本身，失败推卡点；文案标「【测试】」、namespace='test'。
     * 是否「真出稿」按业务的终态判据（ledger.finalOf），不按运行时的「每个人都说过一次」。
     * 推失败**只记日志 + 在记录里写「未送达」**，不算任务失败（Chief 定的边界）。
     */
    const finalStatus = ledger.finalOf(run).status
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
          delivered: finalStatus === 'succeeded',
          failureDetail: finalStatus === 'succeeded' ? '' : ledger.finalOf(run).summary
        }))
        if (recordDelivery) markDelivery({ state: 'sent', at: new Date().toISOString() }, '手机已送达')
      } catch (error) {
        input.log?.('warn', 'post-generation-push-failed', { message: error instanceof Error ? error.message : String(error) })
        if (recordDelivery) markDelivery({ state: 'failed', reason: error instanceof Error ? error.message : String(error), at: new Date().toISOString() }, '未送达')
      }
    }
    const final = ledger.finalOf(run)
    input.log?.('info', 'post-generation-finished', { ok: final.status === 'succeeded', roomName: run.roomName, seconds: run.seconds })
    return {
      ok: final.status === 'succeeded',
      detail: final.status === 'succeeded' ? run.detail : final.summary,
      seconds: run.seconds
    }
  }
}
