import { buildNewsIdentityLine, newsSourceLabelOf } from './analysisNewsIdentityLine'
import type { SourceCatalogReader } from '@capabilities/data-sources'

/**
 * 正文里那段新闻摘录的上限（架构师 2026-12-02 §1：设上限定进注释）。
 * 800 个字符：一条新闻的正文摘录够模型判断「这条讲什么」，又不至于把提示词撑爆。
 */
export const NEWS_EXCERPT_LIMIT = 800

/**
 * 舆情档的系统规则：那条新闻的身份（代码拼好的一句）＋ 五段顺序。
 *
 * 事实已经在快照里（`triggered-news:<itemId>`：标题在 `subjectLabel`、摘录在 `value`、
 * 发布时刻在事实自己的 `publishedAt`/`observedAt`），这里把它变成模型读得懂的两样：
 * **一句原样开头的身份行**与**五段的顺序要求**。其余八档没有这条事实，一行不加。
 */
export function newsIdentityRuleOf(
  facts: readonly Readonly<Record<string, unknown>>[],
  timeZone: string,
  language: 'zh-CN' | 'en-US',
  catalog: SourceCatalogReader
): Readonly<{ identityLine: string; rule: string; changeRule: string; evidenceRefId?: string }> | undefined {
  const fact = facts.find(candidate =>
    typeof candidate.factId === 'string' && (candidate.factId as string).startsWith('triggered-news:'))
  if (fact === undefined) return undefined
  const title = typeof fact.subjectLabel === 'string' ? fact.subjectLabel : ''
  const sourceId = typeof fact.sourceId === 'string' ? fact.sourceId : ''
  const publishedAt = typeof fact.publishedAt === 'string'
    ? fact.publishedAt
    : typeof fact.observedAt === 'string' ? fact.observedAt : ''
  if (title.trim().length === 0 || publishedAt.trim().length === 0) return undefined
  const identityLine = buildNewsIdentityLine({ publishedAt, sourceId, title, timeZone }, catalog)
  const raw = typeof fact.value === 'string' ? fact.value : ''
  const excerpt = raw.length > NEWS_EXCERPT_LIMIT ? `${raw.slice(0, NEWS_EXCERPT_LIMIT)}…（摘录）` : raw
  const sourceLabel = newsSourceLabelOf(sourceId, catalog)
  const rule = language === 'zh-CN'
    ? [
        '**这一次解读必须围绕下面这一条新闻**：先解释这条新闻是什么、对市场意味着什么，再对市场做预测。任何一段都不能离开这条新闻去讲泛泛的市场。',
        '第一段（新闻身份）**由代码在发布前自动前置，你不要写它**，从第二段开始写就行（下面那句只给你理解背景）：',
        identityLine,
        `来源：${sourceLabel}；发布时刻：${publishedAt}`,
        excerpt.trim().length === 0 ? '正文摘录：未取到正文' : `正文摘录（上限 ${NEWS_EXCERPT_LIMIT} 字，超出截断）：${excerpt}`,
        '正文按这五段写，顺序不许换：',
        '第一段：上面那句新闻身份（原样开头，不要再自己写一遍时间或来源）；',
        '第二段：这条新闻讲了什么——谁说了或做了什么，一两句，来源只提一次；',
        '第三段：分析下来是什么——方向、确定性、靠快照里的哪几个读数；',
        '第四段：对市场的影响与预测——传到哪个变量、多快看得见；',
        '第五段：什么情况下作废——指到具体读数或价位，并写进结构化 invalidation。',
        '论证区**必须引用这条新闻自己的证据引用**；没有它，读者无法确认你讲的就是这条新闻。',
        '全文长度：250 字以内（第一段身份行不计）。长度是这条要求的一部分——代码不截断、也不按字数拒收。',
        '**正文里出现的每个百分数都必须取自本次快照的读数**。快照里没有的读数一律不写——哪怕它在常识里是对的（10 年期利率、指数点位、别家新闻里的比例都算）。缺哪一项就写「这次没有这项读数」，不要用一个看起来合理的数字补上；编出来的数会被拒收，整条解读作废。'
      ].join('\n')
    : [
        'This reading must be about the news item below: explain what it says and what it means for the market before forecasting.',
        'The first paragraph (identity) is prepended by code before publishing; do not write it. Start at paragraph two (the line below is context):',
        identityLine,
        `Source: ${sourceLabel}; published: ${publishedAt}`,
        excerpt.trim().length === 0 ? 'Excerpt: not available' : `Excerpt (max ${NEWS_EXCERPT_LIMIT} characters): ${excerpt}`,
        'Write five paragraphs in this order: the identity line, what the news says, the analysis (direction, certainty, readings), the market impact and forecast, and the invalidation.',
        'Cite the news item’s own evidence reference.',
        'Keep the whole body under 250 characters (the identity line does not count). Code never truncates.',
        'Every percentage in the body must come from the readings in this snapshot. If a reading is absent, say it is absent instead of naming a plausible number; an invented number rejects the whole reading.'
      ].join('\n')
  return {
    identityLine, rule, changeRule: rule.split('\n')[0]!,
    ...(typeof fact.evidenceRefId === 'string' ? { evidenceRefId: fact.evidenceRefId } : {})
  }
}

/**
 * 「围绕这条新闻」的两条硬判据（只查事实与结构，不读句子）：
 * ① 结论正文必须**以身份行逐字开头**；
 * ② 证据引用里必须**有这条新闻自己的 evidenceRef**。
 * 都不成立时给出具名原因，让读者与排查都知道是哪一条没做到。
 */
export function checkNewsIdentity(input: Readonly<{
  summary: string
  identityLine: string
  citedEvidenceRefIds: readonly string[]
  newsEvidenceRefId?: string
}>): 'analysis-news-identity-missing' | 'analysis-news-evidence-missing' | undefined {
  if (!input.summary.startsWith(input.identityLine)) return 'analysis-news-identity-missing'
  if (input.newsEvidenceRefId !== undefined && !input.citedEvidenceRefIds.includes(input.newsEvidenceRefId)) {
    return 'analysis-news-evidence-missing'
  }
  return undefined
}

/**
 * 校验通过之后的两条硬判据收口：只读结构与引用，不读句子。
 * 返回 `undefined` = 这次解读确实围绕那条新闻；否则给出具名码与排查用的 detail。
 */
export function newsIdentityRejectionOf(
  rule: Readonly<{ identityLine: string; evidenceRefId?: string }> | undefined,
  value: unknown
): Readonly<{ code: 'analysis-news-identity-missing' | 'analysis-news-evidence-missing'; detail: string }> | undefined {
  if (rule === undefined) return undefined
  const output = value as { conclusion?: { summary?: unknown }; evidenceRefs?: readonly unknown[] }
  const summary = typeof output.conclusion?.summary === 'string' ? output.conclusion.summary : ''
  const cited = (output.evidenceRefs ?? []).filter((id): id is string => typeof id === 'string')
  const problem = checkNewsIdentity({
    summary, identityLine: rule.identityLine, citedEvidenceRefIds: cited,
    ...(rule.evidenceRefId === undefined ? {} : { newsEvidenceRefId: rule.evidenceRefId })
  })
  if (problem === undefined) return undefined
  // 拒的时候把两份值都带出来（只进日志，不进读者文案）：期望的身份行与实际开头 80 字。
  // 没有这一行，下次只能靠猜「是时刻格式、来源名还是标题对不上」——2026-12-07 就是这么猜的。
  console.warn(JSON.stringify({
    marker: 'MI_NEWS_IDENTITY_REJECTED',
    code: problem,
    expected: rule.identityLine,
    actual: summary.slice(0, 80)
  }))
  return problem === 'analysis-news-identity-missing'
    ? { code: problem, detail: 'news-identity-prefix-missing' }
    : { code: problem, detail: 'news-evidence-not-cited' }
}

/**
 * 身份行**由代码拼在正文最前面**（2026-12-03 用户/Chief 定）。
 *
 * 原来要求模型「原样以身份行开头」，实测五条全被
 * `analysis-news-identity-missing / news-identity-prefix-missing` 拒——模型总会把时刻或来源
 * 改写成自己顺手的样子。要求模型逐字照抄一句它没被训练过的话，本来就不该指望；
 * 身份行是**事实**，事实由代码给。
 *
 * 所以：模型只写后面四段；发布前由这里把身份行前置。模型碰巧写对了（已经以它开头）就不重复加。
 */
export function withNewsIdentityLine(summary: string, identityLine: string): string {
  const identity = identityLine.trim()
  if (identity.length === 0) return summary
  const body = summary.trim()
  if (body.startsWith(identity)) return body
  return body.length === 0 ? identity : `${identity}\n\n${body}`
}

/**
 * 把身份行前置到**新闻输出的第一段**（`paragraphs.summary`）。
 *
 * 抽出来的理由与 `withNewsIdentityLine` 相同：编排器里那一行要能被单独测到，
 * 而不是只能靠跑整个（要模型调用的）编排流程才看得见。
 */
export function withIdentityInParagraphs<T extends { summary?: string }>(
  paragraphs: T | undefined, identityLine: string | undefined
): T | undefined {
  if (paragraphs === undefined || identityLine === undefined) return paragraphs
  return { ...paragraphs, summary: withNewsIdentityLine(paragraphs.summary ?? '', identityLine) }
}

/**
 * 发现「身份行没在前、新闻证据没被引用」之后怎么办：**不判失败**（用户 2026-12-09）。
 *
 * 原来这两条都 `fail(run, 'failed', …)`：正文没逐字以身份行开头、或没引用那条新闻自己的
 * evidenceRef，整条解读就作废。新原则里这正是被点名、被禁止的写法——
 * - 身份行**是代码拼的事实**：缺就拼上去（`withNewsIdentityLine`，与发布路径同一实现），不判失败；
 * - 证据引用没出现：只留一条内部记录（`spliced: false`），正文照发，读者看到的内容一个字不改。
 *
 * 返回 `spliced` 只是给调用方写日志用；两条分支都**允许发布**。
 */
export function applyNewsIdentityFallback(
  problem: Readonly<{ code: 'analysis-news-identity-missing' | 'analysis-news-evidence-missing' }>,
  identityLine: string | undefined,
  value: { paragraphs?: { summary?: string }; conclusion?: { summary?: string; [key: string]: unknown } }
): Readonly<{ spliced: boolean }> {
  if (problem.code !== 'analysis-news-identity-missing' || identityLine === undefined) return { spliced: false }
  if (value.paragraphs !== undefined) {
    value.paragraphs = withIdentityInParagraphs(value.paragraphs, identityLine)
    return { spliced: true }
  }
  if (value.conclusion !== undefined) {
    value.conclusion = { ...value.conclusion, summary: withNewsIdentityLine(value.conclusion.summary ?? '', identityLine) }
    return { spliced: true }
  }
  return { spliced: false }
}

/**
 * 编排器那一处的收口：**判据从不说「失败」**——拼身份行、记一行审计，正文一个字不改。
 *
 * 2026-12-15 之前编排器在这里 `return fail(run, 'failed', …)`：兜底写好了却没人调用，
 * 「没引用那条新闻」照样让整条解读作废。收成一处，调用点不必知道两条判据各怎么办。
 */
export function settleNewsIdentity(
  problem: Readonly<{ code: 'analysis-news-identity-missing' | 'analysis-news-evidence-missing' }>,
  identityLine: string | undefined,
  value: unknown,
  analysisRunId: string
): void {
  const fallback = applyNewsIdentityFallback(problem, identityLine, value as { paragraphs?: { summary?: string }; conclusion?: { summary?: string; [key: string]: unknown } })
  // 只记审计行：`spliced` 说身份行是不是这次补上的；证据没引到就是 `spliced: false`，正文照发。
  console.log(JSON.stringify({ marker: 'MI_NEWS_IDENTITY_FALLBACK', analysisRunId, code: problem.code, spliced: fallback.spliced }))
}

/**
 * 判「正文有没有以身份行开头」时该用哪一行：**校验侧拼进去的那一行**优先。
 *
 * 2026-12-03 生产实证：`newsValidation` 用 `context.proseLanguage` 拼身份行，编排器早先另用
 * `proseLanguage ?? 'zh-CN'` 又算了一遍——两个语言档是两句不同的话，于是「已经拼上」的正文被判
 * 缺前缀，五条全挂。这一处只回答「用哪一行」，判据本身仍是 `checkNewsIdentity`。
 */
export function identityRuleForCheck<T extends { identityLine: string; evidenceRefId?: string }>(
  rule: T | undefined, validatedIdentityLine: string | undefined
): (Omit<T, 'identityLine'> & { identityLine: string }) | undefined {
  if (validatedIdentityLine === undefined) return rule === undefined ? undefined : rule
  if (rule === undefined) return { identityLine: validatedIdentityLine } as Omit<T, 'identityLine'> & { identityLine: string }
  return { ...rule, identityLine: validatedIdentityLine }
}
