/**
 * Owner: platform/desktop/main/composition。
 *
 * `generate_post` 的 MCP 工具外壳（2026-12-23 用户「来源大概率是通过 agent 投递过来的，所以要做成 tool 的」）：
 *
 * ```
 * 调它 = 把读者要写的素材投成一条**候选素材**（pool=material，pending_gate），
 *        等巳蛇初读（可写/不写、有效期）与挑选；只有被巳蛇挑中才会起单走 11 棒。
 * 不再直接调 postGenerationRunner、不建群、不写殿记录、不推结果、不返回 workKey/票据。
 * ```
 *
 * 四条边界：
 * ① 素材必须显式给（读者引用那条的标题 + 正文原样传进来；本轮被引用的那条最高优先级，模型传了别的也以引用为准）；
 *    缺材料仍回「需要你确认」，不猜、不自己挑一条新闻。
 * ② 回执只说「已提交，待巳蛇初读」+ 候选 id，**不说已入池/已开单**。
 * ③ 不判内容/时效——初读归巳蛇（代码只做候选形状校验，业务在 we-media）。
 * ④ 不去重：同一素材再调一次就是再投一条候选（不同提交的相同内容不自动合并，由巳蛇初读判重复并写理由）。
 */

import type { McpServerTool } from '../../../../mcp/server'
import { getPostLookup } from '@platform/ai/agent/capabilities/postGeneration'
import { currentChannelTurnMaterial, type ChannelTurnMaterial } from '../../../../channels/currentChannelTurn'
import { looksLikeCardName, materialItemIdOf, materialNewsTitleOf } from '../../../../channels/channelMaterialText'
import { submitCandidateViaPorts } from './postCandidateTools'

type LogFn = (event: string, fields?: Record<string, unknown>) => void

/** 缺素材时回给模型（它照这句回读者）的那一句：只说要缺的那一项，不替读者挑。 */
export const GENERATE_POST_NEEDS_MATERIAL = '需要你确认：写哪条新闻？把读者引用那条的标题和正文原样发我，我不自己挑一条。'
/** 候选入池端口未接线时的固定话（模型照此如实说，不编）。 */
export const GENERATE_POST_NOT_WIRED = '生成帖子未接线（候选入池端口还没接上），现在不能提交候选；请如实说未接线，不要编。'
/** 提交成功回执：只说待巳蛇初读 + 候选 id，不说已入池/已开单。 */
export const GENERATE_POST_SUBMITTED = (candidateId: string): string => `已提交，待巳蛇初读。候选 id：${candidateId}`

/**
 * 票据 → 单号（2026-12-13 用户：祖师爷要能查「这单怎么样了」）。
 *
 * **票据只是快路径**（进程内，重启即失）。没命中时一律回落到持久记录（2026-12-15 真机：
 * 重启后祖师爷「能找到的群聊是空的」，就是因为只查这张表）：见 `lookupPostWorkKey`。
 * 候选被巳蛇挑中起单后，进度/记录工具仍按这里的单号查。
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
  /** 用例注入：默认读「本轮被引用的那条」（与 ask_bot 同一份读口，不另写抓取）。 */
  readMaterial?: () => ChannelTurnMaterial | null
  /** 用例注入：候选入池提交；默认走平台候选工具端口（we-media 注册的 submit handler）。 */
  submitCandidate?: (input: Readonly<Record<string, unknown>>) => Promise<unknown> | unknown
}>

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

export function createGeneratePostTool(deps: GeneratePostToolDeps = {}): McpServerTool {
  const log = deps.log
  const readMaterial = deps.readMaterial ?? (() => currentChannelTurnMaterial())
  const submit = deps.submitCandidate ?? ((input: Readonly<Record<string, unknown>>) => submitCandidateViaPorts(input))

  return {
    name: 'generate_post',
    description:
      '把读者要写的一篇帖子**投成候选素材**给巳蛇（入池主入口之一）：只写一条待巳蛇初读的候选，不直接建群、不直接开单、不跑 11 棒。'
      + '素材（读者引用那条的标题与正文）必须显式传，不许自己挑一条新闻；缺就拒，回一句「需要你确认」。'
      + '成功只表示「已提交，待巳蛇初读」并返回候选 id，不表示已入池或已开单；巳蛇初读可写后由它挑选起单，才会按标准流程生成并推送。'
      + '同一素材再调一次就是再投一条候选，不自动合并。',
    inputSchema: {
      type: 'object',
      properties: {
        materialTitle: { type: 'string', description: '读者引用那条新闻的标题，原样' },
        materialBody: { type: 'string', description: '读者引用那条新闻的正文原文，原样（不要概括、不要改写）' },
        materialUrl: { type: 'string', description: '只给链接时传（如 X 上的帖子地址，仅 http/https）' },
        readerMessage: { type: 'string', description: '读者这一轮的原话/附加要求，原样逐字（作为候选的用户口头要求保存）；读者没说不传' },
        sourceLabel: { type: 'string', description: '来源显示名（可选；不传记推送来源角色名或新闻标题）' },
        submittedBy: { type: 'string', description: '提交方角色名或 agentId（必填；如实声明你自己，平台不猜）' },
        submittedByLabel: { type: 'string', description: '提交方显示名（可选）' }
      },
      required: ['materialTitle', 'materialBody', 'submittedBy']
    },
    async call(raw: unknown) {
      const input = (raw ?? {}) as Record<string, unknown>
      const rawTitle = typeof input.materialTitle === 'string' ? input.materialTitle : ''
      const rawBody = typeof input.materialBody === 'string' ? input.materialBody : ''
      const argTitle = rawTitle.trim()
      const argBody = rawBody.trim()
      const inputUrl = textOf(input.materialUrl)
      // 只给链接也认（用户 2026-12-14：也可能直接针对 X 上某个帖子）；正文本身是 URL 时当链接。
      const looksLikeUrl = /^https?:\/\/\S+$/u.test(argBody)
      const argUrl = inputUrl !== '' ? inputUrl : (looksLikeUrl ? argBody : '')
      log?.('generate-post-tool-enter', { argKeys: Object.keys(input).sort(), hasArgs: argTitle !== '' && argBody !== '' })

      /**
       * 素材优先级（用户 2026-12-13）：本轮被引用的那条最高，标题与正文原样；
       * 没有引用时才看模型是否原样带了标题＋正文；两样都没有就拒。
       */
      const quoted = readMaterial()
      const quotedBody = quoted === null ? '' : quoted.text.trim()
      const material = quotedBody !== ''
        ? { title: textOf(quoted?.title) !== '' ? textOf(quoted?.title) : argTitle, body: quoted?.text ?? '' }
        : { title: argTitle, body: rawBody }
      if (quotedBody !== '' && (argTitle !== '' || argBody !== '') && (argBody !== quotedBody || argTitle !== material.title)) {
        log?.('generate-post-material-overridden', { reason: 'quoted-wins' })
      }
      if (material.body.trim() === '' && argUrl === '') {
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

      const titleFromBody = materialNewsTitleOf(material.body)
      const newsTitle = titleFromBody === undefined || looksLikeCardName(titleFromBody) ? undefined : titleFromBody
      const title = newsTitle ?? material.title
      const bodyTrimmed = material.body.trim()
      const urlOnly = argUrl !== '' && (bodyTrimmed === '' || bodyTrimmed === argUrl)
      const contentKind = urlOnly ? 'link' : 'text'
      const candidateText = urlOnly
        ? textOf(title)
        : (bodyTrimmed !== '' ? material.body : textOf(title))
      // 素材来源如实记：有素材 id 或查到推送记录 → news；只给链接 → external；其余 unknown（不猜）。
      const sourceKind = itemId !== undefined || quoted?.lookup === 'push-record'
        ? 'news'
        : urlOnly
          ? 'external'
          : 'unknown'
      const readerMessage = typeof input.readerMessage === 'string' && input.readerMessage !== '' ? input.readerMessage : undefined
      // 2026-12-23 产品/架构：不把内部工具名 `generate_post` 当提交方上屏；MCP 拿不到调用者身份，要求调用方如实声明白己。
      const submittedBy = textOf(input.submittedBy)
      if (submittedBy === '') {
        log?.('generate-post-tool-missing-submitter', {})
        return {
          content: [{ type: 'text' as const, text: '缺少提交方：请传 submittedBy（你自己的角色名或 agentId，如实声明，不能留空）。' }],
          structuredContent: { ok: false, reason: 'submitted-by-missing' },
          isError: true
        }
      }
      const submittedByLabel = textOf(input.submittedByLabel)
      // 来源显示名：显式传入优先 → 推送来源角色名 → 新闻标题；都没有就不传（不编）。
      const explicitSourceLabel = textOf(input.sourceLabel)
      const quotedSourceName = quoted === null ? '' : textOf((quoted as Readonly<{ sourceAgentName?: string }>).sourceAgentName)
      const sourceLabel = explicitSourceLabel !== '' ? explicitSourceLabel : quotedSourceName !== '' ? quotedSourceName : textOf(title)
      const payload: Record<string, unknown> = {
        pool: 'material',
        contentKind,
        text: candidateText,
        ...(textOf(title) === '' ? {} : { title: textOf(title) }),
        ...(argUrl === '' ? {} : { url: argUrl }),
        // PRD v16：来源名与引用都取不到时不写来源引用/类型（来源未记录，不判成「来源读不到」）。
        ...(sourceLabel === '' ? {} : { sourceLabel, sourceKind, ...(itemId === undefined ? {} : { sourceRef: itemId }) }),
        ...(quoted?.sentAt === undefined || quoted.sentAt.trim() === '' ? {} : { sourcePublishedAt: quoted.sentAt }),
        ...(readerMessage === undefined ? {} : { userRequest: readerMessage }),
        submittedBy,
        ...(submittedByLabel === '' ? {} : { submittedByLabel })
      }
      log?.('generate-post-tool-submit-candidate', {
        pool: 'material', contentKind, hasItemId: itemId !== undefined, hasUrl: argUrl !== '', hasReaderMessage: readerMessage !== undefined
      })

      let result: unknown
      try {
        result = await submit(payload)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        log?.('generate-post-tool-submit-failed', { message })
        result = { ok: false, reason: 'submit-failed', detail: message }
      }
      const record = result !== null && typeof result === 'object' && !Array.isArray(result)
        ? result as Record<string, unknown>
        : undefined
      if (record?.ok === true && textOf(record.candidateId) !== '') {
        const candidateId = String(record.candidateId)
        log?.('generate-post-tool-submitted', { candidateId })
        return {
          content: [{ type: 'text' as const, text: GENERATE_POST_SUBMITTED(candidateId) }],
          structuredContent: record
        }
      }
      const reason = textOf(record?.reason) ?? 'failed'
      if (reason === 'not-wired' || reason === 'candidates-not-wired') {
        log?.('generate-post-tool-not-wired', {})
        return {
          content: [{ type: 'text' as const, text: GENERATE_POST_NOT_WIRED }],
          structuredContent: { ok: false, reason: 'not-wired' },
          isError: true
        }
      }
      const detail = textOf(record?.detail) ?? `提交候选失败（${reason}）。`
      log?.('generate-post-tool-rejected', { reason, detail })
      return {
        content: [{ type: 'text' as const, text: detail }],
        structuredContent: record ?? { ok: false, reason },
        isError: true
      }
    }
  }
}
