/**
 * Owner: platform/desktop/main/composition。
 *
 * `generate_post` 的 MCP 工具外壳（§9.14）：频道（祖师爷）两类入口：
 * - A 带素材（material*）或观点（viewpoint*，至多一条）→ 直接起单（命中候选池走候选 CAS；未命中原始素材直起单）；
 * - B 没有任何素材/观点，只要一篇帖子 → 调与按钮同一 pick 请求（按已存 fresh 分选材起单）。
 * 不再把读者素材投成候选、不再返回 candidateId/单号；只返回固定码 { ok, code, detail? }。
 */

import type { McpServerTool } from '../../../../mcp/server'
import { getPostLookup } from '@platform/ai/agent/capabilities/postGeneration'
import { currentChannelTurnMaterial, type ChannelTurnMaterial } from '../../../../channels/currentChannelTurn'
import { looksLikeCardName, materialItemIdOf, materialNewsTitleOf } from '../../../../channels/channelMaterialText'
import { channelOrderViaPorts } from './postCandidateTools'

type LogFn = (event: string, fields?: Record<string, unknown>) => void

/** PRD v35 §2.12.3：祖师爷给读者的 9 条回执（中英逐字定稿；固定码只给工具/排查）。 */
export const GENERATE_POST_READER_TEXT = Object.freeze({
  started: { zh: '已开始生成。', en: 'Generation started.' },
  'needs-material': {
    zh: '这条素材还缺正文或链接：请把标题和正文（或链接）发给我，我再开始生成。',
    en: "This material needs a body or a link. Send me the title and body (or a link), and I'll start."
  },
  scoring: { zh: '候选还在评分，稍后再试。', en: 'Candidates are still being scored · try again later.' },
  empty: { zh: '现在没有可选的素材。', en: 'No candidate is selectable right now.' },
  unreadable: { zh: '读不到候选池，稍后再试。', en: "Couldn't read the candidate pools · try again later." },
  refused: { zh: '这条素材已经过了时效，不能拿来生成帖子。', en: "This material is past its usable window, so I can't write a post from it." },
  busy: { zh: '现在正忙，稍后再试。', en: 'Still busy · try again later.' },
  failed: { zh: '没开始生成，稍后再试。', en: "Couldn't start generation · try again later." },
  'not-wired': { zh: '生成功能还没接上，暂时不能开始生成。', en: "Generation isn't connected yet, so I can't start right now." }
} as const)

/** 缺素材（给了字段但既无正文也无链接）时的固定回执。 */
export const GENERATE_POST_NEEDS_MATERIAL = GENERATE_POST_READER_TEXT['needs-material'].zh
/** 频道起单端口未接线时的固定话（模型照此如实说，不编）。 */
export const GENERATE_POST_NOT_WIRED = GENERATE_POST_READER_TEXT['not-wired'].zh

/** 没给单号时查最近一单（查不到就落到持久记录；generate_post 已不再发候选 id/票据）。 */
export function latestPostWorkKey(): string | undefined {
  return getPostLookup()?.latest()
}

/** 按「票据 / 单号 / 群名（全等→前缀→包含）」找一个单号；宁可 undefined 也不猜。 */
export function lookupPostWorkKey(query: string): Readonly<{ workKey?: string; candidates?: readonly { workKey: string; groupName: string }[] }> {
  const text = query.trim()
  if (text === '') {
    const latest = latestPostWorkKey()
    return latest === undefined ? {} : { workKey: latest }
  }
  if (text.startsWith('postgen:')) return { workKey: text }
  const lookup = getPostLookup()
  if (lookup === undefined) return {}
  const hits = lookup.byGroup(text)
  if (hits.length === 1 && hits[0] !== undefined) return { workKey: hits[0].workKey }
  if (hits.length > 1) return { candidates: hits.map((hit) => ({ workKey: hit.workKey, groupName: hit.groupName })) }
  return {}
}

export type GeneratePostToolDeps = Readonly<{
  log?: LogFn
  /** 用例注入：默认读「本轮被引用的那条」（与 ask_bot 同一份读口，不另写抓取）。 */
  readMaterial?: () => ChannelTurnMaterial | null
  /** 用例注入：频道起单/按分选材端口；默认走平台候选工具的 channelOrder。 */
  channelOrder?: (input: Readonly<Record<string, unknown>>) => Promise<unknown> | unknown
}>

const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const rawText = (value: unknown): string => (typeof value === 'string' ? value : '')

export function createGeneratePostTool(deps: GeneratePostToolDeps = {}): McpServerTool {
  const log = deps.log
  const readMaterial = deps.readMaterial ?? (() => currentChannelTurnMaterial())
  const order = deps.channelOrder ?? ((input: Readonly<Record<string, unknown>>) => channelOrderViaPorts(input))

  return {
    name: 'generate_post',
    description:
      '按读者要求起一单帖子（频道入口，§9.14）。'
      + 'A 带素材：传 materialTitle/materialBody/materialUrl（原样；本轮被引用的素材优先）；读者带来观点/争议素材时另传 viewpointTitle/viewpointBody/viewpointUrl（至多一条）；给字段但缺正文与链接会回 needs-material（先问读者，不自己挑）。'
      + 'B 只要一篇帖子：素材与观点字段都不传，按已存评分从候选池选材起单（不往候选池投任何东西）。'
      + '固定回执码：started/needs-material/scoring/empty/unreadable/refused/busy/failed/not-wired；成功只表示已开始生成，不返回候选 id、单号，不承诺时间。'
      + '不再把读者素材投成候选、不说「已提交，待巳蛇初读」。',
    inputSchema: {
      type: 'object',
      properties: {
        materialTitle: { type: 'string', description: '读者引用素材的标题，原样（A 类）' },
        materialBody: { type: 'string', description: '读者引用素材的正文原文，原样（不要概括、不要改写）' },
        materialUrl: { type: 'string', description: '素材链接（仅 http/https）；只给链接时传' },
        viewpointTitle: { type: 'string', description: '读者带来的观点/争议素材标题（可选，至多一条；只当观点不当事实/读数）' },
        viewpointBody: { type: 'string', description: '读者带来的观点正文原样（可选）' },
        viewpointUrl: { type: 'string', description: '观点原帖链接（可选，仅 http/https）' },
        readerMessage: { type: 'string', description: '读者这一轮的原话/附加要求，原样逐字；没说不传（不筛素材、不改写）' },
        sourceLabel: { type: 'string', description: '来源显示名（可选；不传记推送来源角色名或新闻标题）' },
        submittedBy: { type: 'string', description: '提交方角色名或 agentId（必填；如实声明你自己，平台不猜）' },
        submittedByLabel: { type: 'string', description: '提交方显示名（可选）' },
        trialControlWorkKey: { type: 'string', description: '内部 A/B 试跑专用：对照记录单号（可选、临时）；正常起单不要传' }
      },
      required: ['submittedBy']
    },
    async call(raw: unknown) {
      const input = (raw ?? {}) as Record<string, unknown>
      // MCP 拿不到调用者身份：要求调用方如实声明；缺失不猜。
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
      const readerMessage = rawText(input.readerMessage)
      const quoted = readMaterial()
      const argTitle = textOf(input.materialTitle)
      const argBodyRaw = rawText(input.materialBody)
      const argBodyTrim = argBodyRaw.trim()
      const inputUrl = textOf(input.materialUrl)
      const quotedExists = quoted !== null
      const quotedBody = quoted === null ? '' : (quoted.text ?? '')
      const quotedBodyTrim = quotedBody.trim()
      const looksLikeUrl = /^https?:\/\/\S+$/u.test(argBodyTrim)
      const argUrl = inputUrl !== '' ? inputUrl : (quotedExists ? '' : (looksLikeUrl ? argBodyTrim : ''))

      let materialTitle = argTitle
      let materialBody = argBodyRaw
      if (quotedExists) {
        const quotedTitle = textOf((quoted as Readonly<{ title?: string }>).title)
        materialTitle = quotedTitle !== '' ? quotedTitle : argTitle
        materialBody = quotedBody
        if (quotedBodyTrim !== '' && (argBodyTrim !== '' || argTitle !== '') && (argBodyTrim !== quotedBodyTrim || argTitle !== materialTitle)) {
          log?.('generate-post-material-overridden', { reason: 'quoted-wins' })
        }
      }
      const explicitMaterial = argTitle !== '' || argBodyTrim !== '' || inputUrl !== ''
      const hasQuotedMaterial = quotedExists && (quotedBodyTrim !== '' || inputUrl !== '')
      const materialPresent = hasQuotedMaterial || explicitMaterial
      const sourceLabel = textOf(input.sourceLabel)
        || (quotedExists ? textOf((quoted as Readonly<{ sourceAgentName?: string }>).sourceAgentName) : '')
        || (materialTitle !== '' ? materialTitle : '')
      const structuredItemId = quotedExists ? textOf((quoted as Readonly<{ itemId?: string }>).itemId) : ''
      const itemId = structuredItemId !== ''
        ? structuredItemId
        : (materialItemIdOf(materialBody) ?? materialItemIdOf(materialTitle))
      const titleFromBody = materialNewsTitleOf(materialBody)
      const newsTitle = titleFromBody === undefined || looksLikeCardName(titleFromBody) ? undefined : titleFromBody
      const resolvedTitle = newsTitle ?? materialTitle
      const bodyTrimmed = materialBody.trim()
      const urlOnly = argUrl !== '' && (bodyTrimmed === '' || bodyTrimmed === argUrl)
      const materialSourceKind = itemId !== undefined || quoted?.lookup === 'push-record'
        ? 'news'
        : urlOnly ? 'external' : 'quoted'
      const sentAtMs = quotedExists && quoted.sentAt !== undefined && quoted.sentAt.trim() !== ''
        ? Date.parse(quoted.sentAt)
        : Number.NaN

      const payload: Record<string, unknown> = {
        submittedBy,
        ...(submittedByLabel === '' ? {} : { submittedByLabel }),
        ...(readerMessage === '' ? {} : { readerMessage }),
        ...(materialPresent
          ? {
              materialTitle: resolvedTitle,
              materialBody: urlOnly ? '' : materialBody,
              ...(argUrl === '' ? {} : { materialUrl: argUrl }),
              ...(itemId === undefined ? {} : { materialItemId: itemId }),
              ...(sourceLabel === '' ? {} : { materialSourceLabel: sourceLabel }),
              materialSourceKind,
              ...(Number.isFinite(sentAtMs) ? { materialPublishedAt: sentAtMs } : {})
            }
          : {}),
        ...(rawText(input.viewpointTitle).trim() !== '' ? { viewpointTitle: rawText(input.viewpointTitle) } : {}),
        ...(rawText(input.viewpointBody).trim() !== '' ? { viewpointBody: rawText(input.viewpointBody) } : {}),
        ...(textOf(input.viewpointUrl) !== '' ? { viewpointUrl: textOf(input.viewpointUrl) } : {}),
        ...(textOf(input.trialControlWorkKey) === '' ? {} : { trialControlWorkKey: textOf(input.trialControlWorkKey) })
      }
      log?.('generate-post-tool-order', {
        mode: materialPresent || rawText(input.viewpointTitle) !== '' || rawText(input.viewpointBody) !== '' || textOf(input.viewpointUrl) !== '' ? 'A' : 'B',
        hasMaterial: materialPresent, hasViewpoint: rawText(input.viewpointTitle) !== '' || rawText(input.viewpointBody) !== '' || textOf(input.viewpointUrl) !== '',
        hasReaderMessage: readerMessage !== ''
      })

      let rawResult: unknown
      try {
        rawResult = await order(payload)
      } catch (error) {
        log?.('generate-post-tool-order-failed', { message: error instanceof Error ? error.message : String(error) })
        rawResult = { ok: false, code: 'failed', detail: error instanceof Error ? error.message : String(error) }
      }
      const record = rawResult !== null && typeof rawResult === 'object' && !Array.isArray(rawResult)
        ? rawResult as Record<string, unknown>
        : {}
      const rawCode = textOf(record.code)
      const detail = textOf(record.detail)
      if (rawCode === 'not-wired') {
        log?.('generate-post-tool-not-wired', {})
        return {
          content: [{ type: 'text' as const, text: GENERATE_POST_NOT_WIRED }],
          structuredContent: { ok: false, code: 'not-wired' },
          isError: true
        }
      }
      if (rawCode === 'needs-material') {
        log?.('generate-post-tool-needs-material', {})
        return {
          content: [{ type: 'text' as const, text: GENERATE_POST_NEEDS_MATERIAL }],
          structuredContent: { ok: false, code: 'needs-material' }
        }
      }
      const known = rawCode === 'started' || rawCode === 'scoring' || rawCode === 'empty'
        || rawCode === 'unreadable' || rawCode === 'refused' || rawCode === 'busy' || rawCode === 'failed'
      const code = known ? rawCode : 'failed'
      const text = GENERATE_POST_READER_TEXT[code as keyof typeof GENERATE_POST_READER_TEXT].zh
      if (code === 'failed') log?.('generate-post-tool-failed', { detail })
      return {
        content: [{ type: 'text' as const, text }],
        structuredContent: {
          ok: code === 'started',
          code,
          ...(detail === '' ? {} : { detail })
        },
        ...(code === 'failed' ? { isError: true } : {})
      }
    }
  }
}
