/**
 * Owner: platform/desktop/main/composition。
 *
 * `generate_post` 的 MCP 工具外壳（2026-12-13 用户拍板：「祖师爷发现读者有出稿意图，就直接调巳蛇这套流程」，
 * 且「严格沿用这一套」）。
 *
 * ## 只做转发，不另起一条路
 *
 * ```
 * 调它 = 调殿里那颗「生成帖子」按钮的同一条路：
 *   postGenerationRunner()（bypassEmbedPostGenerationRunner.ts，殿按钮同一注册位）
 *   → 同一张任务卡、同一条 `postgen:` 记录、同一套推送。
 * 工具里**不许**自己建群、自己拼任务卡、自己写记录——那是这条线业务侧的事。
 * ```
 *
 * ## 四条边界
 *
 * ```
 * ① 素材必须显式给：读者引用那条的标题 + 正文原样传进来。
 *    缺一样就拒，回「需要你确认：写哪条新闻」——不猜、不默认、不自己挑一条新闻
 *    （殿按钮那条路仍默认取最新一条，这里不给那个后门）。
 * ② 受理即返回：整轮跑两三分钟，工具不 await 它出稿（与 ask_bot「受理即返回」同款）。
 *    成功路径由这条线自己推帖子，工具一个字都不再投（不重复推）。
 * ③ 失败回频道：读者是在频道里说的，失败必须在同一个地方给他一句
 *    「失败了，卡在 X（第 N 棒）」——卡点用 runner 的原话，不改写。
 * ④ **不去重**（用户 2026-12-14「重复推送就重复推送呗」）：再发一次就是再发一次；
 *    同一单内部只投一次由投递层保（那不是跨请求去重）。
 * ```
 *
 * 提问（意图模糊要推手机问用户）走的是频道反问这条：提问事件还没签，本文件**不提交任何通知**；
 * 签好后在同一个缺素材分支里接一行推送即可。
 */

import type { McpServerTool } from '../../../mcp/server'
import { FRESH_HOURS_POLICY_OR_EARNINGS, freshnessOf } from '@platform/ai/agent/frameworks/dsh/postFreshness'
import { getPostLookup } from '@platform/ai/agent/frameworks/dsh/bypassEmbedPostGenerationRunner'

/** 时效驳回那句（用户 2026-12-14）：读者看到的是「不能：事件已过时效（日期 距今 N 天）」。 */
export const GENERATE_POST_STALE = (date: string, days: number): string => `不能：事件已过时效（${date} 距今 ${String(days)} 天）`
/** 事件时间认不出时写进记录与开场的那句（不阻断，但标注「时效未判」）。 */
export const GENERATE_POST_EVENT_TIME_UNKNOWN = '时效未判：事件时间没取到'

import { currentChannelTurnMaterial, isChannelTurnInFlight, type ChannelTurnMaterial } from '../../../ai/agent-platform/channels/currentChannelTurn'
import { looksLikeCardName, materialItemIdOf, materialNewsTitleOf } from '../../../ai/agent-platform/channels/channelMaterialText'
import {
  postGenerationRunner,
  type PostGenerationRequest,
  type PostGenerationRunner
} from '@platform/ai/agent/frameworks/dsh/bypassEmbedPostGenerationRunner'
import { askBotOriginFor, deliverAskBotResult, rememberAskBotOrigin } from './askBotAsyncDelivery'

type LogFn = (event: string, fields?: Record<string, unknown>) => void

/** 缺素材时回给模型（它照这句回读者）的那一句：只说要缺的那一项，不替读者挑。 */
export const GENERATE_POST_NEEDS_MATERIAL = '需要你确认：写哪条新闻？把读者引用那条的标题和正文原样发我，我不自己挑一条。'
/** 受理那一句：立刻回，不等出稿（出稿由这条线自己推）。 */
export const GENERATE_POST_ACCEPTED = '已受理：这一帖按巳蛇那条标准流程在跑，跑完由这条线自己推给读者；现在不用等它出稿。'
/** 重复触发：同一素材同一意图 10 分钟内只一单。 */
export const GENERATE_POST_NOT_WIRED = '生成帖子未接线（宿主房间客户端未注册）。'
/** 只剩卡名、没有真标题时记在记录与开场词里的那句话（用户 2026-12-14：如实标，不假装）。 */
export const GENERATE_POST_CARD_NAME_NOTE = '素材来自推送卡（标题为卡名）'
/** 没有素材 id 时的如实说明（2026-12-14 真机：缺 id 不再拦，但要写清是「按标题找」）。 */
export const GENERATE_POST_NO_ITEM_ID_NOTE = '没有素材 id（按标题＋发布时间找，找不到不编）'

/**
 * 票据 → 单号（2026-12-13 用户：祖师爷要能查「这单怎么样了」）。
 *
 * **票据只是快路径**（进程内，重启即失）。没命中时一律回落到持久记录（2026-12-15 真机：
 * 重启后祖师爷「能找到的群聊是空的」，就是因为只查这张表）：见 `lookupPostWorkKey`。
 */
const tickets = new Map<string, string>()

export function rememberPostTicket(ticket: string, workKey: string): void {
  tickets.set(ticket.trim(), workKey)
}

export function postWorkKeyOfTicket(ticket: string): string | undefined {
  const key = ticket.trim()
  return key === '' ? undefined : tickets.get(key)
}

/**
 * 没给票据时查最近一单：先看内存票据，**查不到就落到持久记录**（重启后照样能查）。
 * 这一线同一时刻只会有一单（受理即去重）。
 */
export function latestPostWorkKey(): string | undefined {
  const last = [...tickets.values()].at(-1)
  if (last !== undefined) return last
  return getPostLookup()?.latest()
}

/** 按「票据 / 单号 / 群名（全等→前缀→包含）」找一个单号；宁可 undefined 也不猜。 */
export function lookupPostWorkKey(query: string): Readonly<{ workKey?: string; candidates?: readonly { workKey: string; groupName: string }[] }> {
  const text = query.trim()
  if (text === '') {
    const latest = latestPostWorkKey()
    return latest === undefined ? {} : { workKey: latest }
  }
  const byTicket = postWorkKeyOfTicket(text)
  if (byTicket !== undefined) return { workKey: byTicket }
  // 单号本身就是 workKey（postgen:…）
  if (text.startsWith('postgen:')) return { workKey: text }
  const lookup = getPostLookup()
  if (lookup === undefined) return {}
  const hits = lookup.byGroup(text)
  if (hits.length === 1 && hits[0] !== undefined) return { workKey: hits[0].workKey }
  if (hits.length > 1) return { candidates: hits.map((hit) => ({ workKey: hit.workKey, groupName: hit.groupName })) }
  return {}
}

/** 用例用：清空。 */
export function forgetPostTicketsForTest(): void {
  tickets.clear()
}

export type GeneratePostToolDeps = Readonly<{
  log?: LogFn
  /** 用例注入：默认读生产注册位（殿按钮同一个）。 */
  runner?: () => PostGenerationRunner | undefined
  /** 用例注入：默认读「本轮被引用的那条」（与 ask_bot 同一份读口，不另写抓取）。 */
  readMaterial?: () => ChannelTurnMaterial | null
  /** 用例注入：默认走频道迟到回复那条唯一出口。 */
  deliverFailure?: (input: Readonly<{ requestKey: string; text: string }>) => Promise<string>
  /** 用例注入：默认在工具被调用那一刻记 origin（频道回合还开着）。 */
  rememberOrigin?: (requestKey: string) => void
  /** 用例注入：失败回报前先等这一轮答完，免得「已经安排」被失败句抢先。 */
  waitForTurnEnd?: (dispatchId: string) => Promise<void>
  now?: () => number
}>

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

export function createGeneratePostTool(deps: GeneratePostToolDeps = {}): McpServerTool {
  const log = deps.log
  const readRunner = deps.runner ?? (() => postGenerationRunner())
  const readMaterial = deps.readMaterial ?? (() => currentChannelTurnMaterial())
  const remember = deps.rememberOrigin ?? ((requestKey: string) => { rememberAskBotOrigin(requestKey) })
  const deliverFailure = deps.deliverFailure ?? (async (input) => await deliverAskBotResult({
    requestKey: input.requestKey,
    text: input.text,
    // 失败句是**事件**不是稿件：同一单连错两次也要两条都到（与 ask_bot 同一口径）。
    part: 'failure',
    ...(log === undefined ? {} : { log })
  }))
  const now = deps.now ?? (() => Date.now())
  const waitForTurnEnd = deps.waitForTurnEnd ?? (async (dispatchId: string) => {
    // 「已经安排」是模型在这一轮里写的；失败句若在同一轮没答完就投出去，读者会先看到失败（2026-12-13 真机）。
    const until = Date.now() + 20_000
    while (isChannelTurnInFlight(dispatchId) && Date.now() < until) {
      await new Promise((resolve) => { setTimeout(resolve, 250) })
    }
  })

  return {
    name: 'generate_post',
    description:
      '把读者要的一篇帖子交给巳蛇那条标准流程生成：建群、选题、写、审、生成，写同一条殿记录，跑完自己推给读者。'
      + '素材（读者引用那条的标题与正文）必须显式传，不许自己挑一条新闻；缺就拒，回一句「需要你确认」。'
      + '受理即返回，不用等出稿；失败会由平台把卡点原话回给读者。同一素材同一意图只跑一单。',
    inputSchema: {
      type: 'object',
      properties: {
        materialTitle: { type: 'string', description: '读者引用那条新闻的标题，原样' },
        materialBody: { type: 'string', description: '读者引用那条新闻的正文原文，原样（不要概括、不要改写）' },
        readerMessage: { type: 'string', description: '读者这一轮的原话/附加要求，原样逐字（不摘要、不改写、不截断）；读者没说不传' }
      },
      required: ['materialTitle', 'materialBody']
    },
    async call(raw: unknown) {
      const input = (raw ?? {}) as { materialTitle?: unknown; materialBody?: unknown; materialUrl?: unknown; readerMessage?: unknown }
      const argTitle = textOf(input.materialTitle)
      const argBody = textOf(input.materialBody)
      // 只给链接也认（用户 2026-12-14：也可能直接针对 X 上某个帖子）；正文本身是 URL 时当链接。
      const looksLikeUrl = /^https?:\/\/\S+$/u.test(argBody)
      const argUrl = textOf(input.materialUrl) !== '' ? textOf(input.materialUrl) : (looksLikeUrl ? argBody : '')
      log?.('generate-post-tool-enter', { argKeys: Object.keys(input).sort(), hasArgs: argTitle !== '' && argBody !== '' })

      /**
       * 素材优先级（用户 2026-12-13：「用户引用了材料调用生成帖子的链路，应该是最新的哦」）：
       * ① 本轮**被引用的那条**最高——读者引用哪条就是哪条，标题与正文原样，
       *    不许换成新闻库最新那条、不许自己挑；模型传了别的也不认（只记一行覆盖日志）。
       * ② 没有引用时，才看模型是否原样带了读者贴的标题＋正文。
       * ③ 两样都没有 → 拒，回「需要你确认」，不猜。
       */
      const quoted = readMaterial()
      const quotedBody = quoted === null ? '' : quoted.text.trim()
      const material = quotedBody !== ''
        ? { title: textOf(quoted?.title) !== '' ? textOf(quoted?.title) : argTitle, body: quotedBody }
        : { title: argTitle, body: argBody }
      if (quotedBody !== '' && (argTitle !== '' || argBody !== '') && (argBody !== quotedBody || argTitle !== material.title)) {
        log?.('generate-post-material-overridden', { reason: 'quoted-wins' })
      }

      // ① 唯一的硬门槛是**正文为空**（2026-12-14 真机救场：缺 id 就拦，读者连递四次都进不去）。
      // 缺 id 不拦：下游按标题＋发布时间走既有匹配，匹配不到也照常建群，只在记录与开场里如实写清。
      if (material.body === '' && argUrl === '') {
        log?.('generate-post-tool-missing-material', { quoted: quoted !== null, hasUrl: argUrl !== '' })
        return {
          content: [{ type: 'text' as const, text: GENERATE_POST_NEEDS_MATERIAL }],
          structuredContent: { needsMaterial: true }
        }
      }

      // 结构化 id 优先（推送记录里带出来的），其次才认文本形状；都没有就空着——不猜。
      const structuredItemId = (quoted as Readonly<{ itemId?: string }> | null)?.itemId ?? ''
      const itemId = structuredItemId !== ''
        ? structuredItemId
        : (materialItemIdOf(material.body) ?? materialItemIdOf(material.title))
      if (itemId === undefined) log?.('generate-post-tool-missing-item-id', {})
      const runner = readRunner()
      if (runner === undefined) {
        log?.('generate-post-tool-not-wired', {})
        return {
          content: [{ type: 'text' as const, text: GENERATE_POST_NOT_WIRED }],
          structuredContent: { accepted: false, reason: 'not-wired' },
          isError: true
        }
      }

      /**
       * 素材里带着的标识与真标题（2026-12-14 真机：id 一直写在推送正文最末一行，
       * 旧实现只把「标题＋正文」两样往下传，id 在频道这一跳就丢了）。
       * 只认文本里的确定性形状（`素材 id：item-…`、`item-<source>:<数字id>`、
       * `刚刚收到消息：<新闻标题>`），取不到就空着——**不猜、不回落最近一条**。
       */
      const titleFromBody = materialNewsTitleOf(material.body)
      const newsTitle = titleFromBody === undefined || looksLikeCardName(titleFromBody) ? undefined : titleFromBody
      // 卡名（`🐵 申猴 · 重点舆情`）不当标题；只剩卡名时如实标一句，不假装。
      const cardNameOnly = newsTitle === undefined && looksLikeCardName(material.title)
      // 事件时间先算一次：时效闸与「时效未判」标注都用它（不拿推送时刻冒充事件时间）。
      const staleNote = freshnessOf({ text: `${material.body}\n${material.title}`, now: now() }).state === 'unknown' ? GENERATE_POST_EVENT_TIME_UNKNOWN : undefined
      const note = [cardNameOnly ? GENERATE_POST_CARD_NAME_NOTE : undefined, itemId === undefined ? GENERATE_POST_NO_ITEM_ID_NOTE : undefined, staleNote]
        .filter((part): part is string => part !== undefined)
        .join('；') || undefined
      log?.('generate-post-tool-material-parsed', {
        hasItemId: itemId !== undefined,
        titleFrom: newsTitle !== undefined ? 'body' : 'given',
        cardNameOnly
      })

      /**
       * 时效（用户 2026-12-14：2026 年 1 月的旧闻直接驳回）：受理前先判——
       * 事件距今 > 72 小时（政策／监管、财报 7 天）就**不建任务卡、不写记录、不推**，直接回读者一句。
       * 事件时间认不出就不阻断，但要如实标注「时效未判」（不拿推送时刻冒充事件时间）。
       */
      const freshness = freshnessOf({ text: `${material.body}\n${material.title}`, now: now() })
      if (freshness.state === 'stale') {
        log?.('generate-post-tool-stale', { eventTime: freshness.eventTime, days: freshness.days })
        return {
          content: [{ type: 'text' as const, text: GENERATE_POST_STALE(freshness.eventTime, freshness.days) }],
          structuredContent: { accepted: false, reason: 'stale', eventTime: freshness.eventTime, days: freshness.days }
        }
      }
      if (freshness.state === 'unknown') log?.('generate-post-tool-event-time-unknown', {})
      // ④ 用户 2026-12-14「重复推送就重复推送呗」：**跨请求去重已拆**——
      // 同一素材／同一意图再发一次就是再发一次（各落一条记录、各推一条）；同一单内部只投一次由投递层保。
      /** 本次请求的键（只用于这一轮的 origin 记账与失败回报，不是跨请求去重键）。 */
      const requestKey = `postgen:${String(now())}:${Math.random().toString(36).slice(2, 10)}`
      // ② 受理即返回：origin 在这一刻记（频道回合还开着，事后反查必然拿不准）。
      remember(requestKey)
      const ticket = `p-${String(now())}-${Math.random().toString(36).slice(2, 6)}`
      // 读者原话：**不 trim、不摘要**，原样带给业务线（零处理原则）。
      const readerMessage = typeof input.readerMessage === 'string' && input.readerMessage !== '' ? input.readerMessage : undefined
      // 素材来源三态：有 id 走新闻库、贴了文本走引用、只给链接走外链。
      // 只给链接（或正文就是一串链接）＝外链素材：正文位留空，别把 URL 当正文交给写手。
      const urlOnly = argUrl !== '' && (material.body === '' || material.body === argUrl)
      const source: 'news' | 'quoted' | 'external' = itemId !== undefined ? 'news' : urlOnly ? 'external' : 'quoted'
      const request: PostGenerationRequest = {
        title: newsTitle ?? material.title,
        body: urlOnly ? '' : material.body,
        ...(readerMessage === undefined ? {} : { readerMessage }),
        // 素材 id 与来源说明一起往下传：判读那一步按 id 查；拿不到 id 才按标题＋时间匹配。
        ...(itemId === undefined ? {} : { itemId }),
        ...(note === undefined ? {} : { materialNote: note }),
        ...(argUrl === '' ? {} : { url: argUrl }),
        source,
        // 单号在建第一条记录之前交出来——读者问「好了吗」时进度口按它查。
        onStart: (workKey) => { rememberPostTicket(ticket, workKey) }
      }
      void (async () => {
        try {
          const result = await runner(request)
          // ③ 失败回频道：卡点原话带出，不改写；成功什么都不投（帖子由这条线自己推）。
          // 投之前先等这一轮答完——否则失败句会抢在「已经安排」前面（2026-12-13 真机）。
          if (!result.ok) {
            // 2026-12-14 真机：失败原因必须落日志（此前只有 ok:false，查不到是哪一处挡的）。
            log?.('generate-post-tool-failed', { detail: result.detail, seconds: result.seconds })
            const origin = askBotOriginFor(requestKey)
            if (origin !== null) await waitForTurnEnd(origin.dispatchId)
            await deliverFailure({ requestKey: requestKey, text: `失败了，${result.detail}` })
          }
        } catch (error) {
          log?.('generate-post-tool-run-failed', { message: error instanceof Error ? error.message : String(error) })
          await deliverFailure({ requestKey, text: '失败了，生成帖子没跑起来（卡点未拿到）' })
        } finally {
          }
      })()

      log?.('generate-post-tool-accepted', { room: 'pending' })
      return {
        content: [{ type: 'text' as const, text: GENERATE_POST_ACCEPTED }],
        // 票据只给模型（内部编号不上屏）；读者问「好了吗」时用它查进度，也可以不传、按最近一单查。
        structuredContent: { accepted: true, ticket }
      }
    }
  }
}

/** 只读：这一单的 origin 在不在（失败回频道的投递前提）。 */
export function generatePostOriginPresent(requestKey: string): boolean {
  return askBotOriginFor(requestKey) !== null
}
