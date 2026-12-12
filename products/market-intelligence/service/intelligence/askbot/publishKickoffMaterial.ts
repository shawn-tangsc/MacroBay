import {
  ASK_BOT_DEFAULT_QUESTION,
  ASK_BOT_MATERIAL_BLOCK_HEADER,
  ASK_BOT_MATERIAL_TRUNCATED,
  ASK_BOT_QUESTION_BLOCK_HEADER,
  ASK_BOT_READER_BLOCK_HEADER
} from '@platform/desktop/main/bypassEmbed/bypassEmbedAskBotMaterial'

import { newsInterpretationTemplateText } from '../../../contracts/newsInterpretationTemplateText'

/**
 * 开场四行里的「标题／原文」从哪儿来（2026-12-12 真机：开场是一坨）。
 *
 * 真机那单的素材是**申猴的整篇研判**（来源／标题／正文：＋「发生了什么」「影响哪个市场」
 * 「我的判断 偏空」「原文链接」），原样贴进开场等于把结论提前塞给写手——写手只会顺着抄。
 *
 * 所以这里只做一件事：**从派活 goal 里取出「原文正文」，去掉研判的那几段栏目**。
 * 这是**输入整形**（决定模型看到什么），不是判断模型写了什么——取不出更好的就把原文整段留着
 * （fail-open：宁可多给，不许因为切不出来把素材变成空）。
 *
 * 栏目名不在这里抄第二份：用 `newsInterpretationTemplateText` 那一份唯一来源。
 */
const SECTION_TITLES = newsInterpretationTemplateText.sectionTitles['zh-CN']
/** 研判的几段栏目：一律不进开场（它们是申猴的判断，不是原文）。 */
const ANALYSIS_MARKS: readonly string[] = [
  SECTION_TITLES.when, SECTION_TITLES.what, SECTION_TITLES.market, SECTION_TITLES.judgement, SECTION_TITLES.source
]
/** 原文链接那一行后面跟的地址：栏目名漏了也不能把 URL 当原文。 */
const URL_MARKS: readonly string[] = ['https://', 'http://']
/** 平台模板里的「刚刚收到消息」是模板行，不是原文。 */
const RECEIVED_LINE = newsInterpretationTemplateText.receivedLine['zh-CN']
/** 标题最长留多少字（标题永远在素材截断之外，自己有一道上限，免得一行吃掉整屏）。 */
export const KICKOFF_TITLE_MAX_CHARS = 80
/** 去掉原文之后，这一段短于这个字数就当「没切出来」，退回整段素材。 */
const MIN_ORIGINAL_CHARS = 40

export type KickoffOriginal = Readonly<{
  title: string
  original: string
  truncated: boolean
}>

/** 最早的命中位置（没有就是 -1）；多个标记取最左那个，保证只砍一次。 */
function earliestOf(text: string, marks: readonly string[]): number {
  let earliest = -1
  for (const mark of marks) {
    const at = text.indexOf(mark)
    if (at >= 0 && (earliest < 0 || at < earliest)) earliest = at
  }
  return earliest
}

/** 把多行原文压成一段：开场里「原文：」之后是一整段，不许自己带换行把四行格式撑破。 */
function oneParagraph(text: string): string {
  return text.replace(/\s+/gu, ' ').trim()
}

/** 素材块里那一行「标题：…」（平台拼的，跟 `materialTitle` 同源）。 */
function titleLineOf(body: string): string | undefined {
  const line = body.split('\n').map((raw) => raw.trim()).find((raw) => raw.startsWith('标题：'))
  const value = line === undefined ? '' : line.slice('标题：'.length).trim()
  return value === '' ? undefined : value
}

/**
 * 从派活 goal 里取开场的「标题／原文」。
 *
 * 顺序：素材块头 → 去问题块 → 去「来源／标题」那几行、只留「正文：」之后 → 去模板行 →
 * 切掉研判栏目与链接 → 原文太短就退回整段（fail-open）→ 压成一段 → 超长截断并标记。
 */
export function readKickoffOriginal(input: Readonly<{
  /** 派活 goal 原文（`context.goal`）。 */
  goal: string
  /** 平台单独传下来的标题；没有就从素材块里那一行取。 */
  materialTitle?: string
  maxChars: number
}>): KickoffOriginal {
  let body = input.goal
  const blockAt = body.indexOf(ASK_BOT_MATERIAL_BLOCK_HEADER)
  if (blockAt >= 0) body = body.slice(blockAt + ASK_BOT_MATERIAL_BLOCK_HEADER.length)
  // 问题块（读者／要答的问题）是给我们自己看的，不进开场。
  const questionAt = earliestOf(body, [ASK_BOT_READER_BLOCK_HEADER, ASK_BOT_QUESTION_BLOCK_HEADER])
  if (questionAt >= 0) body = body.slice(0, questionAt)

  const title = (input.materialTitle?.trim() ?? '') || titleLineOf(body) || ''
  // 「正文：」之后才是素材正文；之前那几行（来源／标题）是标签。
  const bodyLabelAt = body.indexOf('正文：')
  const article = (bodyLabelAt >= 0 ? body.slice(bodyLabelAt + '正文：'.length) : body)
    .replace(/^\s+/, '')
    .replace(new RegExp(`^${RECEIVED_LINE}[:：]?\\s*`, 'u'), '')

  const cutAt = earliestOf(article, [...ANALYSIS_MARKS, ...URL_MARKS])
  const sliced = cutAt >= 0 ? article.slice(0, cutAt) : article
  // 切完只剩一句话时宁可把整段留着：开场没有原文，写手就无从下手（fail-open）。
  const picked = sliced.trim().length >= MIN_ORIGINAL_CHARS ? sliced : article
  const original = oneParagraph(picked)

  const cap = Math.max(0, input.maxChars)
  const truncated = original.length > cap
  return Object.freeze({
    title: title === '' ? '（素材里没有标题）' : title.slice(0, KICKOFF_TITLE_MAX_CHARS),
    original: truncated ? `${original.slice(0, cap)}` : original,
    truncated
  })
}

/** 开场固定那三行（单号／标题／问题）占的字数预算用不到 400；这里留一个公开上限给用例断。 */
// 400 → 720（2026-12-13）：派活指令里加了「先交开工卡」那一行格式（11 项字段名＋顺序），
// 这一行是有意加长的——不加，群里就没人要开工卡，11 项永远是空的。
export const KICKOFF_FIXED_LINES_MAX_CHARS = 720

export { ASK_BOT_DEFAULT_QUESTION, ASK_BOT_MATERIAL_TRUNCATED }
