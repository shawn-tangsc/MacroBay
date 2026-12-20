/**
 * 冻结前的联网取证（用户 2026-12-06 23:3x，A 方案）：**只补非数值细节**。
 *
 * 为什么只补非数值：发布前校验要求正文里每个百分比都能在**本次冻结快照**里找到出处；
 * 联网抓到的数字没有 `evidenceRef`，写进正文会被整条拒收。所以这里产出的那一条 fact
 * 只放事件身份（官方页 URL、标题/措辞、发布方、是否已公布），**不放任何读数**。
 *
 * 三条边界：
 * 1. 硬上限 8 秒：快照准备是分析的前置步骤，等久了整条分析就废了；超时按「少一条」处理。
 * 2. 抓不到**不许失败**：少这一条 fact、把具名原因写进 caveats，分析照常出。
 * 3. 查询词只由事件自身身份拼（发布方 + 指标名 + 期次），不依赖任何「官方页读口」。
 */
export const ANALYSIS_WEB_EVIDENCE_TIMEOUT_MS = 8_000

/** 抓到的一页：只取身份与措辞，不取读数。 */
export type WebEvidencePage = Readonly<{ url: string; title: string; publishedAt?: string }>

export type WebEvidenceLookup = (query: string, signal: AbortSignal) => Promise<readonly WebEvidencePage[]>

export type WebEvidenceOutcome =
  | Readonly<{ ok: true; fact: Record<string, unknown>; evidenceRef: Record<string, unknown> }>
  | Readonly<{ ok: false; reason: 'web-unreachable' | 'web-timeout' | 'web-no-results' }>

type FactLike = Readonly<{ metric: string; value: unknown; subject?: string; sourceLabel?: string }>

/** 查询词：发布方（subject）＋ 指标名 ＋ 「官方 预期」。没有指标名就不查（那说明这场没有身份可搜）。 */
export function webEvidenceQueryOf(facts: readonly FactLike[]): string | undefined {
  const eventName = facts.find(fact => fact.metric === 'event-name')?.value
  if (typeof eventName !== 'string' || eventName.trim() === '') return undefined
  const subject = facts.find(fact => fact.metric === 'event-name')?.subject?.trim() ?? ''
  return `${subject} ${eventName} 官方 预期`.trim().replace(/\s+/gu, ' ')
}

/** 把一页身份折成一条 fact + 一条 evidenceRef（非数值；URL 与抓取时刻都在正文里）。 */
export function webEvidenceFactOf(input: Readonly<{
  page: WebEvidencePage
  asOf: string
  fetchedAt: string
}>): WebEvidenceOutcome {
  const text = `官方页：${input.page.title.trim()}（${input.page.url}，抓取于 ${input.fetchedAt}）`
  const evidenceRefId = `web:${input.page.url}`
  return {
    ok: true,
    fact: {
      factId: `fact-web-${hashOf(input.page.url)}`,
      domain: 'macro',
      metric: 'official-page-detail',
      // 来源就是这一次抓取：快照里能看见「这条从网页来」，读者可核。
      sourceId: 'web',
      sourceLabel: '官方发布页',
      value: text,
      unit: null,
      observedAt: input.fetchedAt,
      asOf: input.asOf,
      freshness: 'fresh',
      confidence: 1,
      comparability: 'comparable',
      evidenceRefId
    },
    evidenceRef: {
      evidenceRefId,
      sourceId: 'web',
      sourceLabel: '官方发布页',
      itemId: null,
      occurredAt: input.fetchedAt,
      publishedAt: input.page.publishedAt ?? input.fetchedAt,
      detectedAt: input.fetchedAt,
      computedAt: null,
      visibleAt: input.fetchedAt,
      excerptHash: hashOf(text)
    }
  }
}

/**
 * 带硬上限地抓一页身份。**任何失败都只返回原因**，不抛：调用方据此「少一条 fact + 写缺口」。
 */
export async function collectWebEvidence(input: Readonly<{
  query: string | undefined
  lookup: WebEvidenceLookup | undefined
  asOf: string
  now: () => string
  timeoutMs?: number
}>): Promise<WebEvidenceOutcome | undefined> {
  if (input.query === undefined || input.lookup === undefined) return undefined
  const timeoutMs = input.timeoutMs ?? ANALYSIS_WEB_EVIDENCE_TIMEOUT_MS
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const pages = await Promise.race([
      input.lookup(input.query, controller.signal),
      new Promise<never>((_resolve, reject) => {
        controller.signal.addEventListener('abort', () => reject(new Error('web-timeout')), { once: true })
      })
    ])
    const page = pages[0]
    if (page === undefined) return { ok: false, reason: 'web-no-results' }
    return webEvidenceFactOf({ page, asOf: input.asOf, fetchedAt: input.now() })
  } catch (error) {
    // 超时是被我们自己的 8 秒上限掐掉的；其余（网络、凭据、被墙）都按「够不着」记。
    return { ok: false, reason: controller.signal.aborted || (error instanceof Error && error.message === 'web-timeout') ? 'web-timeout' : 'web-unreachable' }
  } finally {
    clearTimeout(timer)
  }
}

/** 把取证结果并进上下文：成功加一条 fact + 一条引用；失败把具名原因写进 caveats，其余原样。 */
export function withWebEvidence<T extends { facts: readonly unknown[]; evidenceRefs: readonly unknown[]; caveats: readonly string[] }>(
  context: T,
  outcome: WebEvidenceOutcome | undefined
): T {
  if (outcome === undefined) return context
  if (!outcome.ok) {
    return { ...context, caveats: [...new Set([...context.caveats, outcome.reason])] }
  }
  return {
    ...context,
    facts: [...context.facts, outcome.fact],
    evidenceRefs: [...context.evidenceRefs, outcome.evidenceRef]
  }
}

/** 内容哈希：只用来给引用一个稳定 id，不落原文（原文在 fact 的 value 里，读者能核）。 */
function hashOf(text: string): string {
  let hash = 0
  for (let index = 0; index < text.length; index += 1) {
    hash = (hash * 31 + text.charCodeAt(index)) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}
