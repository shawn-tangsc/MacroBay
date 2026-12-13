import type { AppLanguage } from '@platform/settings/schema/appSettings'

import { FACTS_SYSTEM } from './newsSentimentFactsExtraction'
import { DIRECTION_SYSTEM } from './newsSentimentDirectionPrompt'
import { STRENGTH_SYSTEM } from './newsSentimentStrengthPrompt'
import { IMPACT_GRADE_SYSTEM } from './newsSentimentImpactGradeQuestion'

/**
 * 逐字段短问的**问法与解析**（从 `newsSentimentFieldScoring.ts` 拆出来：那个文件贴着 500 行门禁，
 * 而这里只管「怎么问、怎么读回来」，不管一轮评分的编排）。
 *
 * 每问的题面、正文分寸、token 预算、单问截断、以及每问答案的解析都在这一层。
 * 每问只调用一次（用户 2026-12-09「回问即引导」），所以这里没有任何「第二次更严格」的题面。
 */

export type FieldQuestion = 'facts' | 'direction' | 'mainstream' | 'strength' | 'impactgrade' | 'reason' | 'title' | 'audience' | 'deepread' | 'strengthreason'

/** 语言只认通用设置里那个界面语言（`getAppLanguage()`），这里只是它的类型别名，不另立来源。 */
export type FieldScoringLanguage = AppLanguage

export type FieldQuestionMessage = Readonly<{ role: 'system' | 'user'; content: string }>

/** 理由最长字数：模型偶尔会写一段，超过就截断（不因此判无效）。 */
export const FIELD_REASON_MAX_CHARS = 120

/** 单次/单条预算（token 估算，字符数 /2）。 */
export const FIELD_TOKEN_BUDGET = Object.freeze({
  perCall: 8000,
  perItem: 30000,
  /**
   * 正文按问截断：事实问 4000 字（摘要不需要全文尾部），方向 6000 字，强度/理由只看开头，
   * 标题不带正文。
   */
  factsBodyChars: 4000,
  /** 受众问只看标题与开头几句。 */
  audienceBodyChars: 600,
  /** 深读闸要看得出「后果不明朗、牵涉多方」，带前 1500 字。 */
  deepReadBodyChars: 1500,
  /** 强度依据问只需看标题与开头几句（与强度同一批输入）。 */
  strengthReasonBodyChars: 1500,
  directionBodyChars: 6000,
  /** 「是否影响主流资产」只判有无，看开头就够。 */
  mainstreamBodyChars: 1500,
  strengthBodyChars: 1500,
  /** GDELT 三字段问：只看标题与开头，一行三段短答（与标签问同量级）。 */
  impactGradeBodyChars: 1500,
  reasonBodyChars: 1500,
  maxTokens: Object.freeze({ facts: 200, direction: 64, mainstream: 8, strength: 32, impactgrade: 40, reason: 80, title: 100, audience: 24, deepread: 80, strengthreason: 60 } as const)
})

/**
 * token 估算：**中英文分系数**（用户 2026-12-09）。
 *
 * 英文约 2 字符/token；中文按 1 字/token（同样字数约英文的 2 倍）。真实值以服务端 usage 为准，这里只做预算。
 */
const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF\u3040-\u30FF]/

export function estimatedTokens(text: string): number {
  let cjk = 0
  let other = 0
  for (const char of text) {
    if (CJK_RE.test(char)) cjk += 1
    else other += 1
  }
  return Math.ceil(cjk * 1 + other * 0.5)
}

/** 真实回复尾部常带模板符（`<|im_end|>` 等）：解析前剥掉，不许指望模型自己不出。 */
export function stripTemplateTokens(text: string): string {
  return text.replace(/<\|[^>]*\|>/g, '').trim()
}

const TITLE_SYSTEM = [
  'Translate the title into Chinese. Answer with the translation ONLY, no quotes, no explanation.',
  'If the title is already Chinese, repeat it as is.'
].join(' ')

/**
 * 第 3 问的语言指令：中英各**一份常量**（Chief 2026-12-08：不许在四问里各写一遍）。
 * 中文界面必须中文理由、英文界面必须英文理由——语言跟通用设置的界面语言走。
 */
export const FIELD_REASON_INSTRUCTION: Readonly<Record<FieldScoringLanguage, string>> = Object.freeze({
  'zh-CN': '用一句中文写结论：以方向词开头（偏多/偏空/中性/混合），后面接最关键的那个事实。不超过 40 字，不写买卖建议，不重复标题。',
  'en-US': 'Write one conclusion: start with the direction word (bullish/bearish/neutral/mixed), then the single most important fact. At most 25 words, no trading advice, do not repeat the title.'
})

function reasonSystem(language: FieldScoringLanguage): string {
  return ['You score one crypto-market article.', FIELD_REASON_INSTRUCTION[language], 'Answer with that one sentence only, no markdown, no quotes.'].join(' ')
}

/** 受众问最长字数：超了截断（形状处理），不判失败；空则不落标签。 */
export const FIELD_AUDIENCE_MAX_CHARS = 12

/**
 * 受众问（用户 2026-12-09 最终口径）：**开放自由回答**，不穷举、不建词表、不做归一。
 * 模型自己说「谁最关心这条」，代码只去空白/引号、超 12 字截断；空就不落标签。
 */
export const AUDIENCE_SYSTEM = [
  '直接回答「这群人叫什么」：6–10 个字的名词短语（人群名称），最多不超过 12 个字。',
  '必须是**现实存在的机构、职业或群体名称**（例如「拉美宏观基金」「ETH 合约短线客」「美股做市商」）。',
  '不许自造「X 者」「X 联盟」「X 升温者」这类词；也不许写大到没意义的（如「所有投资者」）；不要写「关注……的」这种句式。',
  '如果确实说不出具体群体，就回一个「无」——空着比造词好。',
  '只回这一个名称，不要解释、不要引号、不要以「的」结尾。'
].join(' ')

/**
 * 「是否直接影响主流资产」问（Chief 2026-12-09：实测 4 档占 22%，先把这一问提到强度之前）。
 *
 * 它的答案只进**强度题面**，让模型自己按标尺判档——**代码不降档**：看到「否」就把 4 改成 3
 * 属于用规则改 AI 输出，团队红线。
 */
export const MAINSTREAM_SYSTEM = [
  'You check one crypto-market article. Answer with ONLY 是 or 否.',
  'Question: does this article directly affect the price or the fund flow of BTC/ETH, or the risk of a major exchange or custodian?',
  'Answer 是 only when the article itself moves those. Answer 否 for an opinion piece or a prediction, a single transfer, a small or non-mainstream project, or general background.'
].join(' ')

/**
 * 解析「是/否」：只做形状（去模板符、去引号与标点、大小写不敏感），中英两种写法都收——
 * 题面要 是/否，模型偶尔回 yes/no，那也是答了，不按「不合规」处理。
 */
export function parseMainstreamAnswer(text: string): boolean | undefined {
  const clean = stripTemplateTokens(text).replace(/[\s"'“”‘’。，,.!！?？]/g, '').toLowerCase()
  if (clean.length === 0) return undefined
  if (clean.startsWith('是') || clean === 'yes' || clean === 'y' || clean === 'true') return true
  if (clean.startsWith('否') || clean === 'no' || clean === 'n' || clean === 'false') return false
  return undefined
}

/** 带进强度题面的上一问答案：没答出来就写 unanswered，不猜一个值顶上。 */
function mainstreamAnswerText(answer: boolean | undefined): string {
  return answer === undefined ? 'unanswered' : answer ? '是' : '否'
}

/**
 * 深读闸（用户 2026-12-10：让本地模型做大部分判断、决定哪条升级给更深一层分析）。
 *
 * 判据写在题面里（那是模型的活）；代码只认「是/否」与一句可选理由，不做词表。
 */
export const DEEP_READ_SYSTEM = [
  '请判断：这条内容值得交给更深一层的分析去深读吗？只回答「是」或「否」。',
  // 2026-12-11 实测两次放水：三条判据时 57% 判「是」，改成四条后仍 86%（样本 7 条）。
  // 看真库那些「是」的理由，全是「是否会导致…」「需进一步分析」——含糊本身被当成了理由。
  // 所以改成**默认否**，并且要求它答得出量级与具体决定；含糊的说法明确不算理由。
  '默认答案是「否」。只有下面三句你都能明确答出来，才回「是」：',
  '一、影响谁：具体到 BTC/ETH 的价格或资金流、某家主流交易所或托管的风险、或某条监管规则本身（正文只是提到这些名词不算）。',
  '二、影响多大：答得出量级（例如「上亿美元的资金流」「占某交易所成交的一成」）；答不出量级就回「否」。',
  '三、会改变什么决定：答得出一个具体决定（加仓减仓、换平台、暂停某个策略）；答不出就回「否」。',
  '「是否需要进一步观察」「是否会导致」「可能会」「需结合实际事件分析」这类含糊说法**不算理由**，写成这样一律回「否」。',
  '不值得深读（回「否」）：科普与入门、例行公告与产品更新、纯观点预测与名人表态、单一数字复述、小项目人事与清算、已经给出结论的通稿、把一条价格变动换个说法的行情播报。',
  '回「是」时，用一句不超过 30 字说明为什么值得深读，并且必须带上第二句里的量级。'
].join(' ')

/**
 * 解析深读答案：只看形状。首字是「是/yes」→ yes，「否/no」→ no，其余一律 unanswered（不判失败）。
 * 理由就是第一个分隔符之后那句（可空），去引号与首尾空白，≤30 字截断。
 */
export function parseDeepReadAnswer(text: string): { verdict: 'yes' | 'no' | 'unanswered'; reason?: string } {
  const cleaned = stripTemplateTokens(text).trim()
  if (cleaned.length === 0) return { verdict: 'unanswered' }
  const head = cleaned.slice(0, 4).toLowerCase()
  const yes = /^(是|yes|y)?/u.test(head) || head.startsWith('是')
  const no = /^(否|no|n)?/u.test(head) || head.startsWith('否')
  const verdict: 'yes' | 'no' | 'unanswered' = yes ? 'yes' : no ? 'no' : 'unanswered'
  if (verdict === 'unanswered') return { verdict }
  // 理由：去掉开头那个「是/否」与它后面的分隔符，空就不落。
  const rest = cleaned
    .replace(/^(是|yes|y|否|no|n)/iu, '')
    .replace(/^[\s:：,，、.。；;、|｜\-—]+/u, '')
    .replace(/^["“”'‘’]+|["“”'‘’]+$/gu, '')
    .trim()
  return rest.length === 0 ? { verdict } : { verdict, reason: rest.slice(0, FIELD_DEEP_READ_REASON_MAX_CHARS) }
}

/** 深读理由最长字数（超了截断，不因此判无效）。 */
export const FIELD_DEEP_READ_REASON_MAX_CHARS = 30

/**
 * 强度依据问（用户 2026-12-11：「现在 AI 分析的强度，有原因吗？」）。
 *
 * **只对要推送的条目问**（深读=yes 且 影响主流资产）：不推送的条目问了也没人看，白花一次调用。
 * 只要一句话（≤20 字）；拿不到就缺席，推送里只写「强度 3/5」，不编一句。
 */
export const STRENGTH_REASON_SYSTEM = [
  '用一句不超过 20 个字的中文，说明为什么是这个强度，而不是更高或更低一档。',
  '要点出影响的那个东西（如：BTC 现货 ETF 资金面、主流交易所风险），不要写「影响很大」这种空话。',
  '只回这一句，不要解释、不要引号。'
].join(' ')

/** 强度依据解析：只做形状——去引号/空白、超 20 字截断、空即缺席。 */
export function parseStrengthReasonAnswer(text: string): string | undefined {
  const cleaned = stripTemplateTokens(text)
    .replace(/^["“”'‘’]+|["“”'‘’]+$/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleaned.length === 0) return undefined
  if (cleaned.length <= FIELD_STRENGTH_REASON_MAX_CHARS) return cleaned
  // 超了先切在标点处（别切出半个词），切不出就按字数截断。
  const head = cleaned.slice(0, FIELD_STRENGTH_REASON_MAX_CHARS)
  const punctuation = head.search(/[，,、；;。.]/)
  return punctuation >= 6 ? head.slice(0, punctuation) : head
}

/** 强度依据最长字数（超了截断，不因此判无效）。 */
export const FIELD_STRENGTH_REASON_MAX_CHARS = 20

type QuestionInput = Readonly<{
  title: string
  body: string
  sourceName: string
  language: FieldScoringLanguage
  directionLine?: string
  mainstream?: boolean
  strength?: number
}>

function messagesOf(field: FieldQuestion, input: QuestionInput, bodyChars: number): FieldQuestionMessage[] {
  if (field === 'facts') {
    return [
      { role: 'system', content: FACTS_SYSTEM },
      { role: 'user', content: `source: ${input.sourceName}\ntitle: ${input.title}\n\narticle:\n${input.body.slice(0, bodyChars)}` }
    ]
  }
  if (field === 'direction') {
    return [
      { role: 'system', content: DIRECTION_SYSTEM },
      { role: 'user', content: `source: ${input.sourceName}\ntitle: ${input.title}\n\narticle:\n${input.body.slice(0, bodyChars)}` }
    ]
  }
  if (field === 'mainstream') {
    return [
      { role: 'system', content: MAINSTREAM_SYSTEM },
      { role: 'user', content: `source: ${input.sourceName}\ntitle: ${input.title}\n\narticle:\n${input.body.slice(0, bodyChars)}` }
    ]
  }
  if (field === 'strength') {
    return [
      { role: 'system', content: STRENGTH_SYSTEM },
      {
        role: 'user',
        content: `title: ${input.title}\ndirection: ${input.directionLine ?? ''}\nmainstream: ${mainstreamAnswerText(input.mainstream)}\n\narticle:\n${input.body.slice(0, bodyChars)}`
      }
    ]
  }
  if (field === 'impactgrade') {
    return [
      { role: 'system', content: IMPACT_GRADE_SYSTEM },
      { role: 'user', content: `source: ${input.sourceName}\ntitle: ${input.title}\n\narticle:\n${input.body.slice(0, bodyChars)}` }
    ]
  }
  if (field === 'reason') {
    return [
      { role: 'system', content: reasonSystem(input.language) },
      {
        role: 'user',
        content: `title: ${input.title}\ndirection: ${input.directionLine ?? ''}\nstrength: ${input.strength ?? ''}\n\narticle:\n${input.body.slice(0, bodyChars)}`
      }
    ]
  }
  if (field === 'strengthreason') {
    return [
      { role: 'system', content: STRENGTH_REASON_SYSTEM },
      {
        role: 'user',
        content: `title: ${input.title}\ndirection: ${input.directionLine ?? ''}\nmainstream: ${mainstreamAnswerText(input.mainstream)}\nstrength: ${input.strength ?? ''}\n\narticle:\n${input.body.slice(0, bodyChars)}`
      }
    ]
  }
  if (field === 'deepread') {
    return [
      { role: 'system', content: DEEP_READ_SYSTEM },
      {
        role: 'user',
        content: `title: ${input.title}\ndirection: ${input.directionLine ?? ''}\nmainstream: ${mainstreamAnswerText(input.mainstream)}\nstrength: ${input.strength ?? ''}\n\narticle:\n${input.body.slice(0, bodyChars)}`
      }
    ]
  }
  if (field === 'audience') {
    return [
      { role: 'system', content: AUDIENCE_SYSTEM },
      {
        role: 'user',
        content: `title: ${input.title}\ndirection: ${input.directionLine ?? ''}\n\narticle:\n${input.body.slice(0, bodyChars)}`
      }
    ]
  }
  return [
    { role: 'system', content: TITLE_SYSTEM },
    { role: 'user', content: input.title }
  ]
}


function tokensOf(messages: readonly FieldQuestionMessage[]): number {
  return messages.reduce((sum, message) => sum + estimatedTokens(message.content), 0)
}

/** 单问超预算：缩正文（标题问缩标题）直到 ≤ perCall；不减少问数。导出给用例钉步长。 */
export function fitMessages(
  field: FieldQuestion,
  input: QuestionInput,
  bodyChars: number
): { messages: FieldQuestionMessage[]; estimated: number; truncatedChars: number } {
  let chars = bodyChars
  let title = input.title
  // 单问超 8k：**按 500 字步长递减正文**（用户 2026-12-09），不一次减到位，避免砍过头。
  for (let guard = 0; guard < 200; guard += 1) {
    const messages = messagesOf(field, { ...input, title }, chars)
    const estimated = tokensOf(messages)
    if (estimated <= FIELD_TOKEN_BUDGET.perCall) {
      return { messages, estimated, truncatedChars: Math.max(0, bodyChars - chars) }
    }
    if (chars > 0) chars = Math.max(0, chars - 500)
    else title = title.slice(0, Math.max(50, Math.floor(title.length * 0.7)))
  }
  const messages = messagesOf(field, { ...input, title }, 0)
  return { messages, estimated: tokensOf(messages), truncatedChars: bodyChars }
}

/** 强度解析：只接受一个 1–5 的整数；「strong」或空都是无效。 */
export function parseStrengthAnswer(text: string): number | undefined {
  const clean = stripTemplateTokens(text)
  if (!/^[1-5]$/.test(clean)) return undefined
  return Number(clean)
}

/** 译文解析：去引号/空白；空即无效（重试）。 */
export function parseTitleAnswer(text: string): string | undefined {
  const cleaned = stripTemplateTokens(text).replace(/^["“”'‘’]+|["“”'‘’]+$/g, '').trim()
  return cleaned.length === 0 ? undefined : cleaned
}

/**
 * 受众解析：只做形状——去引号/空白、折叠换行、超 12 字截断；空即「没有标签」（不判失败）。
 * **不做**同义词归一或词表匹配：模型说什么就是什么。
 */
export type AudienceParseState = 'as-is' | 'cut' | 'kept-whole'

/**
 * 受众标签的形状处理：不许把词切一半（Chief 2026-12-09 实测「关注meme模式功能的用」）。
 *
 * 优先保住「读得通」：
 * 1. ≤ 12 个字（硬上限）：原样，只在以「的」结尾时剥掉那个「的」；
 * 2. 超了就在标点处切（切在标点之前、丢掉标点）——那是一句话的天然边界；
 * 3. 没有标点就退一步在「的」处切（切在「的」之前）——切出来的仍是读者能解析的短语；
 * 4. 两处都切不出 ≥4 个字的部分：整句保留，不硬切，由调用方记 warn。
 */
/** 标签不许以「的」结尾：剥掉尾部那个「的」（`关注X流动性的` → `关注X流动性`）。 */
function trimTrailingDe(label: string): string {
  return label.endsWith('的') ? label.replace(/的+$/, '') : label
}

export function parseAudienceAnswerDetailed(text: string): { label?: string; state: AudienceParseState } {
  const cleaned = stripTemplateTokens(text)
    .replace(/^["“”'‘’]+|["“”'‘’]+$/g, '')
    .replace(/\s+/g, '')
    .trim()
  if (cleaned.length === 0) return { state: 'as-is' }
  // 题面允许它回「无」（说不出具体群体）：那就是「没有标签」，不落一个「无」字上屏。
  if (/^(无|没有|none|n\/a)$/iu.test(cleaned)) return { state: 'as-is' }
  // 12 个字以内整句保留——**10 是题面里的目标，不是代码的截断线**：切得太早会把
  // 「做ETH合约的短线交易者」这种完整短语切成「做ETH合约」（2026-12-09 实测）。
  if (cleaned.length <= FIELD_AUDIENCE_MAX_CHARS) {
    return { label: trimTrailingDe(cleaned), state: cleaned.endsWith('的') ? 'cut' : 'as-is' }
  }
  const head = cleaned.slice(0, FIELD_AUDIENCE_MAX_CHARS)
  const punctuation = head.search(/[，,、；;。.：:！!？?|｜]/)
  if (punctuation >= 4) return { label: trimTrailingDe(cleaned.slice(0, punctuation)), state: 'cut' }
  const de = head.lastIndexOf('的')
  if (de >= 4) return { label: trimTrailingDe(cleaned.slice(0, de)), state: 'cut' }
  return { label: trimTrailingDe(cleaned), state: 'kept-whole' }
}

/**
 * 受众答案是不是「没答成」：空、或者以「的」结尾（`关注巴西对冲基金流动性的`）。
 *
 * 只看形状：不列词表、不猜词意。「关注/关心就当没答」写在题面里（哪是模型的活），
 * 这里只管两件事：空了、或者断在「的」上。
 */
export function audienceNeedsFollowUp(rawText: string): boolean {
  const cleaned = stripTemplateTokens(rawText)
    .replace(/^[“”"‘’']+|[“”"‘’']+$/g, '')
    .replace(/\s+/g, '')
    .trim()
  return cleaned.length === 0 || cleaned.endsWith('的')
}

/**
 * 追问一次（Chief 2026-12-09：「回问即引导」的边界内最多一次）。
 * 把它刚才那句原样摆回去，要它直接说这群人叫什么。追问后的答案无条件采用。
 */
export function audienceFollowUpMessages(
  messages: readonly FieldQuestionMessage[],
  rawAnswer: string
): FieldQuestionMessage[] {
  return [
    ...messages,
    { role: 'user', content: `你回答的是：${rawAnswer}` },
    { role: 'user', content: '这个答案不是一群具体的人，请直接说这群人叫什么，例如「拉美宏观基金」。' }
  ]
}

export function parseAudienceAnswer(text: string): string | undefined {
  return parseAudienceAnswerDetailed(text).label
}

/** 理由解析：去引号/空白；空即无效（重试）；超过 120 字截断，不因此判无效。 */
export function parseReasonAnswer(text: string): string | undefined {
  const cleaned = stripTemplateTokens(text).replace(/^["“”'‘’]+|["“”'‘’]+$/g, '').trim()
  if (cleaned.length === 0) return undefined
  return cleaned.slice(0, FIELD_REASON_MAX_CHARS)
}

