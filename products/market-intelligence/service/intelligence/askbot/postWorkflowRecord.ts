import { writeAskBotWorkLog, type AskBotRecord } from './askBotWorkLogSink'
import type { WorkLogStore } from '../store/workLogStore'

/**
 * 殿上「写帖 · 关于〈…〉的帖子」与两行摘要的**唯一组装点**（2026-12-11 Chief 定，用户：殿上那格只有「打卡」没有内容）。
 *
 * 四条边界，都是被人踩过的：
 * 1. **对象取素材标题全文**：不预截断、不剥书名号——写入时截，点开看到的也是残句，读者会以为标题就长那样。
 *    取不到标题就写「写一条帖子」并留原因（用户 2026-12-11 改口径）；**留空不等于确实没有**，空 `{}` 一律不合格。
 * 2. **「写帖 · 」前缀与模板不进库**：库里只存主题，界面按 i18n 键拼一次，否则会变成「写帖 · 写帖 · …」。
 * 3. **摘要第一行是巳蛇自己给的判断**（Q7 回执那一行，程序原样存），**不许从正文里截首句**——
 *    取首句也是内容判断；拿不到就降级并记原因，不猜。
 * 4. **第二行是投递结果，写下那一刻就冻结**：禁止回读发布台（保留期清理后，「已交回」会变成「没交回」）。
 */
export const POST_OBJECT_FALLBACK = ''

/**
 * 素材标题里**不许出现角色名/模块名**（用户 2026-12-11 真机）：
 * `关于〈🐒 申猴 · 重点舆情〉的帖子` —— 括号里是模块名，读者看不出到底在写哪件事。
 * 这类值当「没有标题」处理，往下走正文首句或最朴素的降级说法。
 */
const ROLE_OR_MODULE_NAME = /(申猴|子鼠|丑牛|寅虎|卯兔|辰龙|巳蛇|午马|未羊|酉鸡|戌狗|亥猪|祖师爷|小道童|重点舆情|情报黑市|新闻编辑部|行情观察台|事件监听台|情绪交易所|日报社|宏观研究所|复盘台|资金账房|开盘钟楼|合约赌坊|交易厅)/u

/** 正文首句当标题：截到 40 字，句末带省略号（只在**没有标题**时用）。 */
function firstSentenceOf(body: string): string {
  const text = body.trim().replace(/\s+/gu, ' ')
  if (text === '') return ''
  const stop = text.search(/[。！？!?\n]/u)
  const sentence = stop === -1 ? text : text.slice(0, stop)
  const head = sentence.length > 40 ? `${sentence.slice(0, 40)}…` : sentence
  return head.trim()
}

const POST_SUMMARY_OPINION_MISSING = '观点未交'

/**
 * 对象三档（用户 2026-12-11）：① 有素材标题 → `关于〈标题〉的帖子`；
 * ② 没标题但有正文 → `关于〈正文首句…〉的帖子`；③ 都没有 → `写一条帖子`（**不拼「关于」**）。
 * 角色名/模块名一律当没有标题（见 `ROLE_OR_MODULE_NAME`），绝不拼成「关于〈申猴 · 重点舆情〉的帖子」。
 */
export function postObjectOf(input: string | undefined | Readonly<{ title?: string; body?: string }>): Readonly<{ object: string; objectFallback?: string }> {
  const title = typeof input === 'string' || input === undefined
    ? (input ?? '').trim()
    : (input.title ?? '').trim()
  const body = typeof input === 'object' && input !== null ? (input.body ?? '').trim() : ''
  if (title !== '' && !ROLE_OR_MODULE_NAME.test(title)) return Object.freeze({ object: `关于〈${title}〉的帖子` })
  const fromBody = firstSentenceOf(body)
  if (fromBody !== '') return Object.freeze({ object: `关于〈${fromBody}〉的帖子`, objectFallback: title === '' ? 'material-title-missing' : 'material-title-is-role-name' })
  // 没有任何对象时不塞「写一条帖子」这种假对象（用户 2026-12-12：它是指令文本，不是对象）：
  // 返回空串，显示层退化成中性词；「为什么没有」只在 payload 的原因码里，不给读者看。
  return Object.freeze({
    object: '',
    objectFallback: title === '' ? 'material-title-missing' : 'material-title-is-role-name'
  })
}

/**
 * 成功一单的两行摘要：观点一句 ＋ **已交回**（冻结，不回读投递记录）。
 *
 * 第二行用「已交回」不用「已发送」：「已发」只留给真上线那一步（记自媒体运营台账），
 * 交回只是一条成稿交回去了——两件事不能在殿上长成同一个词（自媒体运营 2026-12-11 定）。
 */
export function postSuccessSummary(judgment: string | undefined): Readonly<{ summary: string; summaryFallback?: string }> {
  const line = judgment?.trim() ?? ''
  if (line === '') return Object.freeze({ summary: `${POST_SUMMARY_OPINION_MISSING}\n已交回`, summaryFallback: 'judgment-missing' })
  return Object.freeze({ summary: `${line}\n已交回` })
}

/**
 * 通知状态**四值**（用户 2026-12-11 定）。`unconfirmed` 不许写成已送达；`no-channel` 不算失败。
 */
export type PostDeliveryState = 'sent' | 'failed' | 'unconfirmed' | 'no-channel'

/**
 * 摘要第二行：**两条独立的轴**（用户改口，撤回「少一样就算失败」）。
 *
 * 轴一＝帖子本身：成稿成功／成稿未成（原因）——**手机没送达不改这个事实**；
 * 轴二＝通知：手机四值（sent／failed／unconfirmed／no-channel）＋殿（已记／未记）。
 * 五种第二行：已送达·殿已记／未送达·殿已记／结果不明·殿已记／无可用频道·殿已记／殿未记；
 * 只有 `成稿未成（原因）` 才算失败。
 */
export function postNoticeLine(input: Readonly<{
  postOk: boolean
  postReason?: string
  delivery: PostDeliveryState
  deliveryReason?: string
  boardNotified: boolean
  boardReason?: string
  channel?: string
  at?: string
}>): string {
  if (!input.postOk) return `成稿未成（${input.postReason ?? '没出稿'}）`
  const reason = input.deliveryReason ?? '投递失败'
  const phone = input.delivery === 'sent'
    ? `手机已送达${input.channel === undefined || input.channel === '' ? '' : ` · ${input.channel}`}${input.at === undefined || input.at === '' ? '' : ` · ${input.at}`}`
    : input.delivery === 'no-channel'
      ? '无可用频道'
      : input.delivery === 'unconfirmed'
        ? '手机结果不明（可能已送达，别当已送达）'
        : `手机未送达（${reason}）`
  const board = input.boardNotified ? '殿已记' : `殿未记（${input.boardReason ?? '写记录失败'}）`
  return `成稿成功 · ${phone} · ${board}`
}

/**
 * **半成**那一行（用户 2026-12-11 定：稿子成了就是成，手机没送到不改这个事实）。
 *
 * 用于「投递没成、但稿已经写出来」：帖子那一栏仍是「成稿成功」，手机那一栏照实写
 * （未送达的码归到 `failed`／`no-channel`，无回执归 `unconfirmed`），殿那一栏是「已记」。
 */
export function postHalfDoneSummary(input: Readonly<{
  delivery: Exclude<PostDeliveryState, 'sent'>
  deliveryReason?: string
  at: string
  receivedAt?: string
}>): Readonly<{ summary: string; summaryFallback?: string }> {
  const base = postSuccessSummary(undefined)
  const firstLine = base.summary.split('\n')[0] ?? ''
  const line = postNoticeLine({
    postOk: true, delivery: input.delivery, boardNotified: true, at: input.at,
    ...(input.deliveryReason === undefined ? {} : { deliveryReason: input.deliveryReason })
  })
  const summary = `${firstLine}\n${line}`
  return Object.freeze({
    summary: input.receivedAt === undefined ? summary : withReceivedPrefix(summary, input.receivedAt),
    ...(base.summaryFallback === undefined ? {} : { summaryFallback: base.summaryFallback })
  })
}

/** 成功一单的第二行：两轴（成稿成功 · 手机已送达 · 殿已记），时刻取投递那一刻。 */
export function postSuccessNoticeSummary(input: Readonly<{ at: string; receivedAt?: string }>): Readonly<{
  summary: string
  summaryFallback?: string
  boardNotified: 0 | 1
  deliveryStatus: 'sent'
  deliveryAt: string
}> {
  const base = postSuccessSummary(undefined)
  const firstLine = base.summary.split('\n')[0] ?? ''
  const line = postNoticeLine({ postOk: true, delivery: 'sent', boardNotified: true, at: input.at })
  const summary = `${firstLine}\n${line}`
  return Object.freeze({
    summary: input.receivedAt === undefined ? summary : withReceivedPrefix(summary, input.receivedAt),
    ...(base.summaryFallback === undefined ? {} : { summaryFallback: base.summaryFallback }),
    boardNotified: 1 as const,
    deliveryStatus: 'sent' as const,
    deliveryAt: input.at
  })
}

/**
 * 失败句给读者看，不给工程师看（用户 2026-12-12：殿上那行「失败 · 卡在「等群里交定稿」」不是人话）。
 *
 * 三段式：**出了什么事（一句话，不用步骤名）＋ 群里结论（有就带上）＋ 要不要你动手**。
 * 步骤名只活在日志里——读者不知道「等定稿」是谁在等、为什么要等。
 */
const STEP_HUMAN: Readonly<Record<string, string>> = Object.freeze({
  'draft-fetch': '写稿那步没交稿',
  'group-kickoff': '写稿那步没交稿',
  'group-create': '群没建起来，这单没能开工',
  'group-notice': '任务群没设起来，这单没能开工',
  watchdog: '整单跑太久，停下来了',
  deliver: '稿写好了，没发到手机',
  '初判+版面': '判断那一步没走完',
  Q0: '判断那一步没走完'
})

export function postStepHumanOf(step: string): string {
  return STEP_HUMAN[step] ?? '这单没做成'
}

/** 「没发出去」那一句（不含群里结论）：出了什么事 ＋ 要不要你动手。 */
export function postFailureSentence(input: Readonly<{ step: string; groupName?: string }>): string {
  const where = input.groupName === undefined
    ? '不用你做什么。'
    : `稿子在「${input.groupName}」群里，可以进去取。`
  return `没发出去：${postStepHumanOf(input.step)}。${where}`
}

/**
 * 没交回的两句（三句固定口径里的后两句，自媒体运营 2026-12-11 定）：
 * - 判了不出（Q0 答不能）→「未交回 · 不能：哪条没过」——**这是合格交付，不是出错**；
 * - 超时／失败 → 三段式人话（上面那句），有群里结论就插在中间。
 */
export function postFailureSummary(
  code: string,
  step: string,
  detail?: string,
  options?: Readonly<{ groupName?: string; conclusion?: string; receivedAt?: string; lastChat?: string }>
): string {
  if (code === 'draft-rejected') {
    const reason = detail?.trim() ?? ''
    const sentence = reason === '' ? '不能：哪条没过' : reason.startsWith('不能') ? reason : `不能：${reason}`
    return `${options?.receivedAt === undefined ? '' : `已收到 ${options.receivedAt} → `}未交回 · ${sentence}`
  }
  const prefix = options?.receivedAt === undefined ? '' : `已收到 ${options.receivedAt} → `
  const head = `${prefix}没发出去：${postStepHumanOf(step)}。`
  const where = options?.groupName === undefined
    ? '不用你做什么。'
    : `稿子在「${options.groupName}」群里，可以进去取。`
  const lastChat = options?.lastChat?.trim() === undefined || options.lastChat.trim() === '' ? '' : `最后一轮：${options.lastChat.trim()}。`
  const conclusion = options?.conclusion?.trim() ?? ''
  if (conclusion === '' && lastChat === '') return `${head}${where}`
  const verdict = conclusion === '' ? '' : `群里结论：${conclusion}${/[。！？]$/u.test(conclusion) ? '' : '。'}`
  return `${head}${verdict}${lastChat}${where}`
}

/**
 * 开跑那一行的摘要（殿上要能看见「正在写稿 · 群名」）——一条线只在干完才出现，
 * 等于告诉用户这半小时它什么都没干（用户 2026-12-12）。
 */
export function postRunningSummary(groupName: string): string {
  return `正在写稿 · ${groupName}`
}

/** 收到那一刻的那一行（rev1）：一派活殿上立刻有反应，别让人先等初判十几秒。 */
export function postReceivedSummary(): string {
  return '已收到 · 判断中'
}

/**
 * 终态摘要带「已收到 HH:MM → 」前缀（用户 2026-12-12）：rev1 到 rev2 只隔几秒，
 * 折叠只显示最新版，所以把**最开始那个时刻**带进后面每一版——只留一个时刻，不堆三个。
 * 成功摘要是两行（观点＋投递），前缀加在**最后一行**；失败摘要一行，加在整句前面。
 */
export function withReceivedPrefix(summary: string, receivedAt: string): string {
  const lines = summary.split('\n')
  const last = lines.length - 1
  if (last < 0) return summary
  lines[last] = `已收到 ${receivedAt} → ${lines[last]}`
  return lines.join('\n')
}

/** 一行 `mi_work_log` 的载荷：对象、两行摘要、过程与成稿原样（不解析子字段）。 */
export function postRecordOf(input: Readonly<{
  status: 'running' | 'succeeded' | 'refused' | 'failed'
  revision?: number
  deliverable: string
  processText: string | null
  summary: string
  summaryFallback?: string
  boardNotified?: 0 | 1
  boardReason?: string
  deliveryStatus?: string
  deliveryChannel?: string
  deliveryAt?: string
  /** 阶段附注：按「这行是干什么的」定（accepted → working → final），不按 revision 号。 */
  step?: 'accepted' | 'working' | 'final'
  /** 本单建过的群名：失败行也要能查到（不建 post 行、不新开表）。 */
  groupName?: string
  object: string
  objectFallback?: string
  botName: string
  requestKey: string
  at: number
}>): AskBotRecord {
  return Object.freeze({
    kind: 'post',
    status: input.status,
    processText: input.processText,
    deliverable: input.deliverable,
    botName: input.botName,
    requestKey: input.requestKey,
    at: input.at,
    ...(input.revision === undefined ? {} : { revision: input.revision }),
    object: input.object,
    ...(input.objectFallback === undefined ? {} : { objectFallback: input.objectFallback }),
    summary: input.summary,
    ...(input.summaryFallback === undefined ? {} : { summaryFallback: input.summaryFallback }),
    ...(input.boardNotified === undefined ? {} : { boardNotified: input.boardNotified }),
    ...(input.boardReason === undefined ? {} : { boardReason: input.boardReason }),
    ...(input.deliveryStatus === undefined ? {} : { deliveryStatus: input.deliveryStatus }),
    ...(input.deliveryChannel === undefined ? {} : { deliveryChannel: input.deliveryChannel }),
    ...(input.deliveryAt === undefined ? {} : { deliveryAt: input.deliveryAt }),
    ...(input.step === undefined ? {} : { step: input.step }),
    ...(input.groupName === undefined ? {} : { groupName: input.groupName })
  })
}

/** 一行记录的入参（工作流组装、模块负责写与降级：写失败只记日志，不影响已投出去的稿）。 */
export type AskBotRecordInput = Readonly<{
  status: 'running' | 'succeeded' | 'refused' | 'failed'
  revision: number
  deliverable: string
  processText: string | null
  summary: string
  summaryFallback?: string
  boardNotified?: 0 | 1
  deliveryStatus?: string
  deliveryAt?: string
  step?: 'accepted' | 'working' | 'final'
  groupName?: string
}>

export function appendAskBotRecord(input: Readonly<{
  workLog: Pick<WorkLogStore, 'appendWorkLog'>
  entry: AskBotRecordInput
  botName: string
  requestKey: string
  at: number
  object: string
  objectFallback?: string
}>): void {
  try {
    writeAskBotWorkLog(input.workLog, postRecordOf({
      ...input.entry,
      botName: input.botName,
      requestKey: input.requestKey,
      at: input.at,
      object: input.object,
      ...(input.objectFallback === undefined ? {} : { objectFallback: input.objectFallback })
    }))
  } catch (error) {
    console.warn('askbot-record-failed', {
      requestKey: input.requestKey,
      message: error instanceof Error ? error.message : String(error)
    })
  }
}

/**
 * 超时那一句人话（2026-12-13 真机：读者只看到沉默，或者一句「已受理」以为送达了）。
 *
 * 三样必须写清：**问了谁、等了多久、没回**。不许出现「已受理／递进去了」这类让人以为送到了的词。
 */
/**
 * 账本说「之前已经发出过」、这一单其实没有重跑时给读者的那一句（2026-12-13 真机）。
 *
 * 06:48:51 读者又拿同一素材来要，账本里 14:03（重启前）那条 `sent` 被当成「这一单成功」：
 * 写完记录直接 return，不报失败也不投一句话；派活那一刻祖师爷已经回过「已受理」，
 * 于是读者只看到沉默。**「之前发过」≠「这次办成了」**——必须让读者能判读，并给出下一步。
 */
export function postAlreadySentSentence(): string {
  return '这单之前已经发出过一次，这次没有再发。要重发，还是换一条素材？'
}

export function postTimeoutSentence(input: Readonly<{ step: string; target: string; waitedMs: number; busy?: boolean }>): string {
  const seconds = Math.max(1, Math.round(input.waitedMs / 1000))
  const stepName = input.step === '初判+版面' ? '初判' : input.step
  // 两件事不许合成一句：**它在跑上一轮** ≠ **问到了它没答**。
  if (input.busy === true) {
    return `${input.target} 正在跑上一轮，等了 ${seconds} 秒还没轮到这次${stepName}，这一单先停在这里（等它空出来再问，或让我重试）`
  }
  return `${input.target} ${seconds} 秒内没回${stepName}，这一单先停在这里（可以让我重试）`
}
