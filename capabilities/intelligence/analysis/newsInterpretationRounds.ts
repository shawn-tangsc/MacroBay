import { newsAudienceTextOf } from '@capabilities/briefing/browser'
import { NEWS_ANALYSIS_BODY_BUDGET, sampleNewsBody } from './newsBodySampling'
import { newsInterpretationSectionTitles, renderNewsInterpretationText } from './newsInterpretationTemplate'

/**
 * 申猴新闻解读改**三轮问答**（用户 2026-12-09）：不再让它一次性吐 `{what, reading, outlook, gaps}`，
 * 而是每轮只问一件事、回**纯文本**，由代码拼成五段。理由：十二生肖其它档早就这样了，一次要 JSON
 * 等于逼模型背格式，背错就整块作废——而按团队原则，内容不许判失败。
 *
 * 三轮固定：
 * 1. 发生了什么（给它事实段 + 引句，写一句 ≤120 字的事实）；
 * 2. 哪些读数印证 / 否证（**用编号 A/B/C**，代码把编号映射回 evidenceRefId）；
 * 3. 什么情况失效（可核对的价位或读数区间）。
 *
 * 这一层只做「题面怎么问、回答怎么读、五段怎么拼」，不调模型。阅读与判断的边界写死：
 * 编号对不上就**丢掉那一条**（不判整条失败），回答带围栏或多余话也照用。
 */
export type NewsReadingOption = Readonly<{
  /** 题面里给模型的编号：A、B、C… */
  letter: string
  evidenceRefId: string
  /** 读者能读的读数描述（指标名 + 值 + 时刻）。 */
  label: string
}>

export type NewsRoundQuestions = Readonly<{
  facts: string
  readings: string
  /** 第 3 问：影响哪个市场（只写影响，不写判定——判定只出现在内部记录里）。 */
  market: string
  invalidation: string
  /** 第 4 问：谁会最关心（**开放回答**，用户 2026-12-09 改掉闭集）。 */
  audience: string
  /** 第 6 问：要不要转深评（是/否 + 题面要求 ≤20 字的理由；代码只收原话，不按字数截断）。 */
  deepReview: string
  /** 第 7 问：经济影响（用户 2026-12-13）——涉及多少钱、影响谁的账本、持续多久。 */
  economicImpact: string
  /** BM25 历史背景区块（r57 P1-2）：只作背景、不是本次证据；无结果不传。 */
  historyBackground?: string
}>

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** 编号表：按切片里可引用的读数顺序生成 A/B/C…；经映射回 evidenceRefId。 */
export function newsReadingOptions(
  readings: readonly Readonly<{ evidenceRefId: string; label: string }>[]
): readonly NewsReadingOption[] {
  return readings.slice(0, LETTERS.length).map((reading, index) => ({
    letter: LETTERS[index]!,
    evidenceRefId: reading.evidenceRefId,
    label: reading.label
  }))
}

/**
 * 三轮题面。**不出现 JSON、不出现字段结构**——这一层就是要它说人话。
 *
 * 每问都短：一问只问一件事，问三句模型就开始选择性回答。
 */
export function newsRoundQuestions(input: Readonly<{
  factSummary?: Readonly<{ facts: string; quotes: readonly string[] }>
  options: readonly NewsReadingOption[]
  title: string
  eventTimeText?: string
  /** 这条新闻的 itemId：正文缺失时靠它去调 `fetch_news_article`；也写进题面，模型手上有它才调得动。 */
  itemId?: string
  /** 正文是否缺失（只有标题）：题面据此换一套说法，不许拿标题硬编。 */
  bodyMissing?: boolean
  /** 这条新闻自己的链接：正文缺失时先抓它；浏览器/抓取都不许凭空换一个 URL。 */
  newsUrl?: string
  /** 新闻正文：本地只做翻译后，申猴自己读原文写事实；缺省时退回标题与摘要。 */
  articleText?: string
  /** 历史背景区块（r57 P1-2）：「只作背景，不是本次证据」，无命中不传。 */
  historyBackground?: string
}>): NewsRoundQuestions {
  const factsContext = input.factSummary === undefined
    ? (input.articleText === undefined || input.articleText.trim().length === 0
        ? `这条新闻的标题是：${input.title}`
        : `这条新闻的标题是：${input.title}\n正文：\n${sampleNewsBody(input.articleText, NEWS_ANALYSIS_BODY_BUDGET)}`)
    : [
        `已知关于这条新闻的事实：${input.factSummary.facts}`,
        ...(input.factSummary.quotes.length === 0 ? [] : [`原文引句：${input.factSummary.quotes.join(' / ')}`])
      ].join('\n')
  return {
    facts: [
      factsContext,
      ...(input.eventTimeText === undefined ? [] : [`事件发生时间：${input.eventTimeText}`]),
      // 标题已经说了的事不要复述：这一段只补正文里标题没有的信息，没有就不写。
      '用一句话说清发生了什么：谁、做了什么、哪家说的。120 字以内，只陈述事实，不评价、不预测。',
      `标题是「${input.title}」——标题已经说过的内容不要复述，只补它没说的信息；正文里没有新信息就只回「没有补充」。`,
      // 只有标题时：先去读原文，读不到才只依据标题，并说清这一点——不许拿标题硬编。
      ...(input.historyBackground === undefined || input.historyBackground.trim().length === 0
        ? []
        : ['', input.historyBackground]),
      ...(input.bodyMissing === true
        ? [
            `**这次只有标题、没有正文**（itemId：${input.itemId ?? '未知'}）。按三级兜底办，不许拿标题硬编：`,
            ...(input.newsUrl === undefined ? [] : [`① 先抓这条新闻自己的链接：${input.newsUrl}（用 web_fetch）。`]),
            '② 抓不到就用 web_search **按这条标题搜同一件事**（机构名 + 标题里的关键数字），**一次运行最多搜 1 次**。',
            '③ 都拿不到就只依据标题写，并在这一句里**明确说清「仅据标题」以及查过但没拿到**。',
            '外部抓到或搜到的内容只用于这一句事实描述，并保留「据报道 / 据某站」这类出处，不要当成我们给你的读数。'
          ]
        : [])
    ].join('\n'),
    // 读数清单**只在第一条消息里出现一次**（用户 2026-12-11）：这里只说「用上面列的」，
    // 不再重复贴一遍清单，免得多轮问答把同一份读数发四次。
    readings: '用上面列的读数回答：哪几条印证这条新闻、哪几条否证？逐条用「编号 + 印证/否证 + 一句为什么」回答；都不沾就说都不沾。',
    // 只问影响：判定词（偏多/偏空/中性）不许写进这一段，它们是第 4 问的事。
    market: [
      '这条内容影响哪个资产或市场、通过什么传导、大概多快看得见？一句话。',
      '只回答影响本身：**不要**评价我们给的读数是否相关，也**不要**说「读数」「不是一回事」「回答不了」这类话。',
      '不要写方向或「偏多/偏空/中性」这类判断。'
    ].join('\n'),
    invalidation: [
      // 影响那一问已经单独问过（第 3 问），这里不再重复问「意味着什么」。
      '**不要把短周期价格动量当依据**（8 小时/3 日收益那类）：那是行情面板的活，不是这条新闻的含义。',
      '另外给一句失效条件：什么事件或数据出现，这个判断就不成立（例如「ETF 净流转正」「监管排期确定」）。',
      '**失效条件要指向事件或数据，不要写「某某收益由正转负」这类纯价格阈值**。',
      // 2026-12-13：判断段只印作废条件（推送里不许出现方向词），且不截断，所以要求一句话写完。
      '**只写这一句作废条件**（读者看到的小标题是「什么情况下这个看法会变」）：不要写方向（偏多/偏空/中性）、不要写强度，也不要分点；一句完整的话，不超过 60 字。'
    ].join('\n'),
    // 经济影响（用户 2026-12-13）：三小项一句话。不写方向、不写读数、不编数字。
    economicImpact: [
      '这条新闻的经济影响是什么？用**一句完整的话**回答，按下面三小项组织，不超过 60 字：',
      '① 涉及多少钱：金额或规模（原文有数就写那个数，没有就说没有，**不许编一个数**）；',
      '② 影响谁的账本：哪一方亏、哪一方省，**点名那群人**，不要写「投资者」「市场」这种笼统说法；',
      '③ 影响持续多久：给明确单位（小时 / 天 / 周）。',
      '不要写方向（偏多/偏空/中性）、不要写「注意风险」「值得关注」这类空话、不要写读数（读数核对是另一问的事）。',
      '原文里没有金额时，只写后两项，不补一个看起来合理的数。'
    ].join('\n'),
    // 转深评（Chief 2026-12-12）：四条判据写在题面里，代码只收「是/否 + 一句理由」，
    // 判据本身不落成代码闸门（那是行为约束，不是结构）。
    deepReview: [
      '这条新闻值不值得转成深评（展开写一篇）？**只回「是」或「否」**；回「是」再补一句不超过 20 字的理由。',
      '回「是」必须**同时说得出下面两句**——任一句说不出来，就回「否」：',
      '① **点名一个具体矛盾**：哪个数字或说法对不上，把两边的原话或数值写出来（例：报道说净流入 5.71 亿，我们快照是 4.9 亿）；',
      '② **点名这群人会怎么办**：换平台 / 减仓 / 查自家头寸 / 改合规流程——具体到一个动作。',
      '只写得成「可能影响」「值得关注」「需要继续观察」的，不算说出这两句，一律回「否」。',
      '说不出第 ① 句就回「否」，不要写理由。'
    ].join('\n'),
    // 三小项（用户 2026-12-14）：谁最关心 / 谁受损 / 谁受益，**一问三小项、用 | 切**。
    // 为什么不新开一问：三样是同一个判断的三面，多一次调用还会三处互相矛盾；
    // 缺哪项只丢那项——写「无」即缺席，不编。
    audience: [
      '这条内容跟谁有关？按**三小项**各写一句，三句之间用一个竖线 `|` 分开，不要换行、不要编号：',
      '① 谁最关心：**直接说这群人叫什么**——6 到 10 个字的名词短语（最多 12 字），例如「ETH 合约短线客」「拉美宏观基金」；',
      '不要写「关注……的」「……的人」这种句式；出现「关注」「关心」就当这一项没答。',
      '② 谁受损：**点名那群人**，再用一句说清损在哪（哪笔账、多少、什么时候体现）；',
      '③ 谁受益：**点名那群人**，再用一句话说清受益在哪；同一群人既损又受益就两边都写，并说清哪一头更大。',
      '某一项真的没有就说「无」，**不许编一群人凑数**；不许写「投资者」「市场」这种泛指，不许写方向（偏多/偏空/中性）。',
      '格式示例：ETH 合约短线客 | ETH 永续多头，资金费率转负后账面承压 | 做市商，价差扩大，接货成本更低'
    ].join('\n'),
    ...(input.historyBackground === undefined || input.historyBackground.trim().length === 0
      ? {}
      : { historyBackground: input.historyBackground })
  }
}

/** 去掉围栏与多余空行：模型很爱包 ```，按团队原则这不算错，也不该改写内容。 */
function plainText(answer: string): string {
  return answer
    .replace(/^\s*```[a-zA-Z]*\s*/u, '')
    .replace(/\s*```\s*$/u, '')
    .trim()
}

export type NewsReadingJudgement = Readonly<{
  letter: string
  evidenceRefId: string
  effect: 'supports' | 'contradicts'
  reason: string
}>

export type NewsReadingParseResult = Readonly<{
  judgements: readonly NewsReadingJudgement[]
  /** 回答里出现了、但编号对不上的那些行：**只记录**，不判失败、不显示。 */
  ignoredLetters: readonly string[]
}>

/**
 * 读第 2 问的答案。判据只认「字母 + 印证/否证」，其余照收：
 * - 编号不在本次给出的表里 → 丢掉那一条并记下（不失败）；
 * - 一行里没写印证/否证 → 按「印证」处理并保留理由（模型说了哪条，就算它相信哪条）。
 */
/**
 * 去掉编号残留（`A.`、`到 L`、`A、`）：题面用 A/B/C 只是让它指代读数，
 * 字母本身不该出现在读者面前（2026-12-09 真机：「到 L 全是…」）。
 */
export function stripReadingLetters(text: string): string {
  return text
    .replace(/(?:^|\s)[A-L](?=[.、:：)）\s])/gu, ' ')
    .replace(/到\s*[A-L](?=[\s，。、；]|$)/gu, '')
    // 「到 L 全是…」剥掉字母后还剩一个悬空的「到」，一并去掉。
    .replace(/^到\s+/u, '')
    // 字母被剥掉后开头的标点也去掉（`A. ETF…` → `. ETF…` → `ETF…`）。
    .replace(/^\s*[.、:：)）]\s*/u, '')
    .replace(/\s{2,}/gu, ' ')
    .trim()
}

export function parseReadingAnswers(
  answer: string,
  options: readonly NewsReadingOption[]
): NewsReadingParseResult {
  const byLetter = new Map(options.map(option => [option.letter, option]))
  const judgements: NewsReadingJudgement[] = []
  const ignored: string[] = []
  for (const rawLine of plainText(answer).split('\n')) {
    const line = rawLine.trim()
    if (line.length === 0) continue
    const match = /^[^A-Za-z]*([A-Za-z])[\s.、:：)）-]*(.*)$/u.exec(line)
    if (match === null) continue
    const letter = match[1]!.toUpperCase()
    const option = byLetter.get(letter)
    const rest = (match[2] ?? '').trim()
    if (option === undefined) {
      ignored.push(letter)
      continue
    }
    const contradicts = /否证|不印证|反对|contradict/iu.test(rest)
    judgements.push({
      letter,
      evidenceRefId: option.evidenceRefId,
      effect: contradicts ? 'contradicts' : 'supports',
      reason: rest.length === 0 ? option.label : rest
    })
  }
  return { judgements, ignoredLetters: [...new Set(ignored)] }
}

/**
 * 读数那一问的**原话**：编号对不上（`都不沾`、或干脆没用 A/B/C）时用它填第二段。
 *
 * 2026-12-11 真机：读数被主题筛掉（英文条目）或模型不按编号答时，`parseReadingAnswers` 返回空，
 * 第二段就拼成 `''`——落库前的关口把整条解读判死（当天 25 条）。答案里有字就有内容可发，
 * 编号只是我们给的指代方式；剥掉编号、保留原话，属拼接，不是判定。
 */
export function newsReadingsProseOf(answer: string): string {
  return plainText(answer)
    .split('\n')
    .map(line => line.trim().replace(/^(?:\d+|[A-Za-z])[\s.、:：)）-]+/u, '').trim())
    .filter(line => line.length > 0)
    .join('；')
}

/** 追问题面：只问一次，问完无条件采用（「回问即引导」的边界）。 */
export const newsAudienceFollowUpQuestion = [
  '这个答案不是一群具体的人（它以「的」结尾，或不是人群名称）。',
  '请直接说这群人叫什么，6 到 10 个字的名词短语，例如「拉美宏观基金」「ETH 合约短线客」。'
].join('\n')

/** 这一答看起来不是人群名（空、以「的」结尾、或含「关注/关心」）：值得追问一次。 */
export function audienceNeedsFollowUp(answer: string): boolean {
  const text = answer.replace(/[\s"'“”‘’「」『』]/gu, '').trim()
  if (text.length === 0) return true
  return text.endsWith('的') || /关注|关心/u.test(text)
}

/** 第 4 问：开放回答，只做形状处理（去引号、去掉尾部的「的」、截 12 字、空则不落），认不出不判失败。 */
export function parseAudienceAnswer(answer: string): string | undefined {
  const text = newsAudienceTextOf(answer)
  return text === undefined ? undefined : newsAudienceTextOf(text.replace(/[的\s]+$/u, ''))
}

/**
 * 第 6 问：要不要转深评（Chief 2026-12-12）。
 *
 * 只认「是 / 否」两个字开头的回答：答是 → 带模型原话理由（剥引号与前后缀，**不按字数截断**：
 * 20 字是题面给模型的行为约束，不是代码闸门——用户 2026-12-02「AI 返回多少就推多少」）；
 * 答否 → **不带理由**；既不是是也不是否（说不清、答别的、回空）→ 返回 `undefined`，
 * 由调用方让它**缺席**——不编理由，也不把没答当成「否」。
 */
export function parseDeepReviewAnswer(answer: string): Readonly<{ transfer: true; reason?: string } | { transfer: false }> | undefined {
  const text = plainText(answer).replace(/\s+/gu, ' ').trim()
  if (text.length === 0) return undefined
  const yes = /^(?:转深评\s*[:：]?\s*)?(?:是|yes)(?![a-z])/iu.exec(text)
  if (yes !== null) {
    const rest = text.slice(yes[0].length)
      .replace(/^[\s,，。:：;；、]+/u, '')
      .replace(/^理由\s*[:：]\s*/u, '')
      .replace(/[\s"'“”‘’「」『』]/gu, '')
      .replace(/[。.]$/u, '')
    return rest.length === 0 ? { transfer: true } : { transfer: true, reason: rest }
  }
  const no = /^(?:转深评\s*[:：]?\s*)?(?:否|no)(?![a-z])/iu.exec(text)
  if (no !== null) return { transfer: false }
  return undefined
}

/** 第 3 问：一句失效条件；空回答就留空（由模板决定不显示），不判失败。 */
export function parseInvalidationAnswer(answer: string): string {
  return plainText(answer).split('\n')[0]?.trim() ?? ''
}

/**
 * 三轮答案 → 五段正文。
 *
 * 段 2「发生了什么」用第 1 问的原话；段 3 用第 2 问里**编号对得上**的那几条（按原顺序）；
 * 段 4 = 方向（沿用既有判定）+ 失效条件（第 3 问）。
 */
export function assembleNewsInterpretation(input: Readonly<{
  /** 评分给的方向（偏多/偏空/中性/混合/看不出方向）：第 4 段要带它，读者才看得到「初步判断」。 */
  directionText?: string
  /** 评分给的强度（1–5），可缺。 */
  strength?: number
  title?: string
  whenText?: string
  sourceLabel?: string
  facts: string
  /** 第 3 问的答案：只写影响（哪个市场、传导、多快），不带判定。 */
  marketText?: string
  judgements: readonly NewsReadingJudgement[]
  invalidation: string
  sourceUrl?: string
  language: 'zh-CN' | 'en-US'
}>): string {
  const titles = newsInterpretationSectionTitles[input.language]
  const readings = input.judgements
    .map(judgement => {
      // 模型常自己写「否证，…」：前缀已经在，别再叠一次「否证：否证，…」。
      const reason = stripReadingLetters(judgement.reason.replace(/^(?:印证|否证|支持|反对|不印证)\s*[，,：:、]?\s*/u, '')).trim()
      return `${judgement.effect === 'contradicts' ? '否证' : '印证'}：${reason.length === 0 ? judgement.reason : reason}`
    })
    .join('；')
  // 第 4 段 = 方向 + 强度 + 最关键读数 + 失效条件（读者要看到「初步判断」，不能只有读数）。
  const headline = [input.directionText ?? '', input.strength === undefined ? '' : `强度 ${input.strength}/5`]
    .filter(part => part.length > 0).join('，')
  // 「偏空。偏空；」：失效条件又用同一个方向词起头，拼起来就重复了。削掉一次（拼接处理）。
  const directionWord = input.directionText ?? ''
  const invalidation = directionWord.length > 0 && input.invalidation.startsWith(directionWord)
    ? input.invalidation.slice(directionWord.length).replace(/^[，,。；;：:]\s*/u, '')
    : input.invalidation
  const judgement = [headline, readings].filter(part => part.length > 0).join('。') + (invalidation.length > 0 ? `。${invalidation}` : '')
  return renderNewsInterpretationText({
    ...(input.title === undefined ? {} : { title: input.title }),
    ...(input.whenText === undefined ? {} : { eventTimeText: input.whenText }),
    ...(input.sourceLabel === undefined ? {} : { sourceLabel: input.sourceLabel }),
    what: input.facts,
    market: input.marketText?.trim() ?? '',
    judgement,
    ...(input.sourceUrl === undefined ? {} : { sourceUrl: input.sourceUrl })
  }, input.language)
}

/**
 * 四问合成**一条消息**（用户 2026-12-10：一次分析只调一次模型）。
 *
 * 为什么合并：每问一条消息 = 每问都重发一份系统提示与读数清单，而且还是同一会话的 4 轮历史；
 * 一天几十次分析叠起来，token 按平方涨（238M/24h 的真实来源）。合并成一条后，一次分析只留一条
 * 历史、一份系统提示、一份读数清单。
 */
export function newsCombinedQuestion(questions: NewsRoundQuestions): string {
  return [
    '一次回答下面五件事。按编号分段，每段只写答案本身，不要复述问题、不要加小标题：',
    `1) ${questions.facts}`,
    `2) ${questions.market}`,
    `3) ${questions.readings}`,
    `4) ${questions.invalidation}`,
    `5) ${questions.audience}`,
    ...(questions.historyBackground === undefined || questions.historyBackground.trim().length === 0
      ? []
      : ['', questions.historyBackground])
  ].join('\n\n')
}

/** 按「1) 2) 3)…」切段；缺段就是空串（该项缺席、不判失败）。认不出编号就当整段是第 1 段。 */
export function splitAnswerSections(answer: string, expected: number): readonly string[] {
  const text = answer.replace(/```[a-zA-Z]*/gu, '').trim()
  const parts = text.split(/^\s*(?:[1-9１-９]|[一二三四五六七八九])\s*[)）.．、:：]\s*/gmu).slice(1)
  if (parts.length === 0) return [text, ...Array.from({ length: expected - 1 }, () => '')]
  return Array.from({ length: expected }, (_, index) => (parts[index] ?? '').trim())
}

/** 只取第一句：模型常把一段话写成两三句，影响那一问我们只要一句。 */
export function firstSentenceOf(answer: string): string {
  const text = answer.replace(/```[a-zA-Z]*/gu, ' ').replace(/\s+/gu, ' ').trim()
  const match = /^[^。！？!?]*[。！？!?]?/u.exec(text)
  return (match?.[0] ?? text).trim()
}
