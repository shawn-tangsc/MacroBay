import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

import type { DailyBriefingDocument, BriefingPriorConclusion } from '../../../contracts/dailyBriefing'
import {
  formatBriefingChangeDisplay,
  formatBriefingValueDisplay,
  formatPercentDisplay
} from './dailyBriefingFactDisplay'
import { selectMacroAnalysisCandidates } from './dailyBriefingDocumentMacro'
import { briefYieldTerms } from './dailyBriefingConclusionWording'
import { tradingDayDateHints } from './dailyBriefingTradingDayFacts'

/**
 * The editorial prompt is bounded to the frozen document: the model may add prose and a visibility
 * ranking, never a new fact. Every fact it can name has an id in `facts`, and every number it may
 * repeat is already in that JSON.
 */
export function buildDailyBriefingPrompt(input: Readonly<{
  document: DailyBriefingDocument
  locale: 'zh-CN' | 'en-US'
  selection?: unknown
  priorConclusions?: readonly BriefingPriorConclusion[]
}>): StructuredModelMessage[] {
  const { document, locale } = input
  const rowFacts = dataFacts(document, locale)
  // 示例跟着本期语言走（2026-11-09）：提示词里的示例是**要被照写的句子**，中英并排就等于
  // 允许模型把另一种语言抄进正文。中文期只给中文写法，英文期只给英文写法。
  const example = locale === 'zh-CN'
    ? {
        mechanism: '因为/导致/通过',
        stance: '偏多/偏空/震荡',
        relative: '强于/弱于/跑赢/跑输',
        regime: '方向由偏多转为偏空',
        noChange: '无重要变化',
        conditional: '若',
        higher: '高于预期',
        lower: '低于预期',
        watchImplication: '对利率、美元与 BTC/ETH 意味着什么',
        flow: '-6.43 亿美元',
        priorSession: '上一交易日（{date}）',
        reversal: '盘中一度转多，但 ETF 流出 -6.43 亿美元，判断回到偏空'
      }
    : {
        mechanism: 'because/leads to/through',
        stance: 'bullish/bearish/range',
        relative: 'outperform/underperform',
        regime: 'turned bearish',
        noChange: 'no material change',
        conditional: 'if',
        higher: 'higher than expected',
        lower: 'lower than expected',
        watchImplication: 'what follows for rates, dollar and BTC/ETH',
        flow: '-$643.2M',
        priorSession: 'previous session ({date})',
        reversal: 'it briefly turned bid, but the ETF outflow of -$643.2M took the bounce back to bearish'
      }
  /**
   * 示例里的 `{date}` 用**本期自己的那个交易日**：示例是会被照抄的句子。写死 11-27 时，12-03 那期
   * 模型照着示例写「上一交易日（11-27）」，而校验要的是 12-01 → 四轮重写都没收敛，整版失败两次
   * （用户 2026-12-03 真机）。没有需要交代日期的事实就退回一个中性占位，任谁也不照抄一个错日期。
   */
  const sessionToken = rowFacts.find((fact) => fact.sessionDate !== null)?.sessionDate
  const withSession = (template: string): string => template.replace('{date}', sessionToken ?? 'MM-DD')
  const examples = {
    ...example,
    priorSession: withSession(example.priorSession),
    /* 第二句里的同一个示例词也要一致：两处给不同日期，模型就会挑一个抄。 */
  }
  const exampleText = examples

  /**
   * 可引用集合（Chief 2026-11-06 批）：模型能看见候选（选择阶段的列表），但**只有落进这一版的
   * 事实才允许被 `items` / `evidenceRefs` 引用**。以前两者混在一起，模型照着候选 id 写，校验回了
   * 12 条 unknown-fact，白烧一轮修复。
   */
  const citableItems = document.news.items.map((item) => `news:${item.itemId}`)
  const citableMacro = selectMacroAnalysisCandidates(document.news.macro).map((item) => `macro:${item.eventKey}`)
  const citableData = rowFacts.map((item) => item.factId)
  // 上一阶段的选择结果按原样带给写作段（读者要能解释"为什么没选"），但它的 hidden 只是理由，
  // 不是这一版的事实：显式标 `citable: false`，别让 id 看起来像可写的。
  const selection = input.selection as Readonly<{ hidden?: readonly Readonly<Record<string, unknown>>[] }> | undefined
  const facts = {
    locale,
    citable: {
      rule: 'items[].factId and evidenceRefs may only name ids listed here; a hidden candidate id is never citable.',
      items: [...citableItems, ...citableMacro],
      evidenceRefs: [...citableItems, ...citableMacro, ...citableData]
    },
    ...(selection !== undefined
      ? { selection: {
        ...selection,
        ...(selection.hidden === undefined ? {} : { hidden: selection.hidden.map((entry) => ({ ...entry, citable: false })) })
      } }
      : {}),
    previousLedePattern: document.lede.previousPattern ?? null,
    edition: { date: document.edition.date, windowStart: document.edition.windowStart, windowEnd: document.edition.windowEnd },
    conclusion: document.conclusion ? {
      direction: document.conclusion.direction,
      summary: document.conclusion.summary,
      conditions: document.conclusion.conditions,
      invalidations: document.conclusion.invalidations.map((item) => item.text),
      counterEvidence: document.conclusion.counterEvidence.map((item) => item.statement)
    } : null,
    // Oldest first, bounded by the packet collector: the editor must be able to see a flip in the
    // sequence. Each entry is a claim with its own observation instant, never a verified fact.
    priorConclusions: (input.priorConclusions ?? []).map((conclusion) => ({
      id: conclusion.id,
      source: conclusion.source,
      observedAt: conclusion.observedAt,
      asOf: conclusion.asOf,
      direction: conclusion.direction,
      confidence: conclusion.confidence,
      summary: conclusion.summary,
      ...(conclusion.rationale ? { rationale: conclusion.rationale } : {}),
      evidenceRefs: conclusion.evidenceRefs
    })),
    news: document.news.items.map((item) => ({
      factId: `news:${item.itemId}`,
      title: item.translatedTitle ?? item.title,
      source: item.sourceName,
      polarity: item.polarity,
      strength: item.strength,
      confidence: item.confidence
    })),
    // 无值事件不进写作素材（`A0.12` ⑤）：版面照样显示它们，但没有可写的事实——模型看到只会
    // 把"我们没拿到"写成一句判断。
    macro: selectMacroAnalysisCandidates(document.news.macro).map((item) => ({
      factId: `macro:${item.eventKey}`,
      title: item.title,
      actual: item.actual ?? null,
      consensus: item.consensus ?? null,
      previous: item.previous ?? null,
      surprise: item.surprise.direction
    })),
    data: rowFacts,
    ...(document.data.leverage ? { leverage: document.data.leverage } : {}),
    ...(document.data.policyPath ? {
      policyPath: {
        ...document.data.policyPath,
        probabilityDisplay: formatPercentDisplay(document.data.policyPath.probability)
      }
    } : {}),
    mustFloor: rowFacts.filter((item) => item.must).map((item) => item.factId),
    hiddenDataFacts: rowFacts.filter((item) => item.visibility === 'hidden').map((item) => item.factId),
    next: [document.next.focus, ...document.next.items].filter(Boolean).map((item) => ({
      eventKey: item!.eventKey,
      title: item!.title,
      at: item!.at,
      country: item!.countryName ?? item!.countryCode ?? null,
      consensus: item!.consensus ?? null,
      previous: item!.previous ?? null,
      ...(item!.relevance ? { relevance: item!.relevance } : {}),
      focus: item!.eventKey === document.next.focus?.eventKey
    })),
    nextFocus: document.next.focus ? {
      eventKey: document.next.focus.eventKey,
      ...(document.next.focus.relevance ? { relevance: document.next.focus.relevance } : {})
    } : null
  }
  return [
    {
      role: 'system',
      content: [
        'You are the editor of a frozen daily market brief. Write in the requested locale.',
        // 语言要求写给模型，不是写成句式规则（用户 2026-11-08：要求写清楚，其余让它发挥）。
        'Every piece of text the reader can see uses this edition\'s language — not just the summary. That includes the change, the conclusion fields, conditions, counter-evidence, watch items, data gaps and every other prose field.',
        'Anything quoted verbatim keeps its original language: news headlines, proper names, institution names, URLs and numbers. Quoting is allowed; do not translate them.',
        'Do not mix the other language into reader-visible prose: a zh-CN edition must not contain an English sentence or an English phrase, and an en-US edition must not contain Chinese. The prose examples below are written in this edition’s language; write that meaning, not the example’s words.',
        'If you are unsure whether a word should be translated, keep it as written in the input.',
        'Return one JSON object and nothing else. Do not use markdown fences, URLs, code, or a preamble.',
        'Do not add facts or numbers, and never write a price target, a trade instruction, or an invented probability. Directional forecasts and conditional statements are required.',
        'Every number you write must be copied character-for-character from a FACTS `display` field (or `changeDisplay`/`probabilityDisplay`). Never format, scale, round or convert a raw value yourself.',
        'The FACTS `value`/`change.value` numbers are stored raw values for reasoning only; they are not prose spellings and must never appear in the output. A 9-digit raw amount, a percentage with more than two decimals, or a Chinese 亿 next to an English billion is rejected.',
        'Two assets that display the same are not equal: BTC and ETH can both print +0.50% while their `value` numbers differ. Never claim they are the same, matched, in line, or that one leads, from the two-decimal display; compare the raw `value` numbers and say which is stronger.',
        'The reader is a professional: short, concrete, no filler, no "the market is complex".',
        'Every string must be plain prose; no HTML and no bullet lists inside a string.'
      ].join('\n')
    },
    {
      role: 'user',
      content: [
        `LOCALE: ${locale}`,
        'FACTS:',
        JSON.stringify(facts, null, 2),
        '',
        'Write this exact JSON shape:',
        JSON.stringify({
          lede: '2-3 sentences led by the day’s dominant event or tension. Do not recite the data table or the headlines. No numbers outside FACTS.',
          ledePattern: 'event-shock|surprise-gap|tension|structure|setup|outlier|falsification',
          items: [
            { factId: 'news:<id>', why: 'one sentence, at most 200 characters' },
            { factId: 'macro:<key>', why: 'one sentence, at most 200 characters' }
          ],
          webEvidence: [
            { eventKey: '<macro eventKey>', field: 'consensus|actual|previous|reaction', value: '<value>', sourceName: '<source>', sourceUrl: '<url from search results>', publishedAt: '<ISO timestamp>' }
          ],
          hidden: [
            { factId: 'news:<id>|macro:<key>', reason: 'one sentence, at most 200 characters' }
          ],
          importance: [
            { factId: 'data:<id>', tier: 'must|support|reference', reasonText: 'why this data fact earns a line, at most 200 characters' }
          ],
          hiddenData: [
            { factId: 'data:<id>', reason: 'why a material data fact is not shown, at most 200 characters' }
          ],
          dataNote: 'one sentence about what the numbers say, at most 240 characters',
          invalidationNote: 'one sentence about what would change the read, at most 240 characters',
          conclusionTranslation: 'only when conclusionSynthesis is omitted: translate the fallback conclusion summary, or omit',
          conclusionSynthesis: {
            direction: 'bullish|bearish|range|undecided|mixed',
            confidence: 'high|medium|low',
            summary: `Analyst prose in 2-4 sentences: the mechanism chain — what changed → through which channel → pressure or support for BTC/ETH (use ${example.mechanism}) — plus the call it lands on. The base case, the catalysts and the overturn threshold are rendered as their own lines under the summary, so do NOT restate them here. The direction is already rendered as a tag before this summary, so do NOT start with or repeat the direction label (no 偏空/偏多/震荡/结论偏空/方向偏空). A recital of data without a causal link is not a conclusion. There is no length limit: write the chain out rather than truncating it.`,
            outlook: `Next one to three sessions: state the base case explicitly as ${example.stance}, then BTC versus ETH relative strength (${example.relative}). Use only FACTS display numbers.`,
            conditions: ['premise this forecast needs: the observable market state that must hold, with its FACTS display value; 1-3 items. Derived from this forecast, never copied from the earlier analysis conclusion.'],
            counterEvidence: [`falsifier for this forecast: ${example.conditional} + observable threshold + what it would mean for BTC/ETH; 1-3 items, each with a FACTS display number. Replaces the earlier analysis counter-evidence.`],
            watch: ['catalyst or indicator to watch next (ETF flow, funding, stablecoins, NFP/CPI, the next release), with its FACTS display number; 1-4 items'],
            regimeChange: `a marker, not a paragraph: at most 48 characters (one short phrase) saying whether the call changed and what flipped it, for example "${example.regime}". If nothing important changed, write "${example.noChange}" — it is shown as a chip, never as a sentence. Never narrate the editing process, a window, or an earlier AI view.`,
            confirmed: ['market outcome that supports the earlier read: the fact and its number, one sentence. Empty when not worth mentioning'],
            refuted: ['market outcome that contradicts the earlier read: the fact and its number, one sentence. Empty when not worth mentioning'],
            coreTension: 'the live contradiction in market terms: which buyers/sellers, prices or flows disagree right now. No bare labels.',
            whatWouldChange: 'the single clearest observable threshold that would overturn the base case, with the number from FACTS',
            evidenceRefs: ['news:<id>|macro:<key>|data:<id>', 'at most 8, most important first: the few facts the call actually rests on, not every fact you were given']
          },
          nextFocus: {
            eventKey: 'FACTS.nextFocus.eventKey',
            why: 'the BTC/ETH transmission of this event and why it, not the nearest event, is the focus, at most 200 characters',
            watch: [
              { condition: `${example.higher}`, implication: `${example.watchImplication}` },
              { condition: `${example.lower}`, implication: `${example.watchImplication}` }
            ]
          }
        }, null, 2),
        '',
        'RULES:',
        '- Act as a crypto trading analyst writing for BTC/ETH: for every candidate news:/macro: fact, decide whether a trader needs it today. Return one item (with why) for each fact you decide to show; omit the rest. There is no fixed count and no quota. Omit generic, duplicate, low-signal or already-known items.',
        '- items: only news:/macro: factIds, no duplicates, order by importance. An empty array is valid only when nothing is worth showing.',
        '- importance: the data: factIds you decide to show, unique, must/support/reference. Every listed data row becomes visible. A mustFloor row is always shown; keep it out of hiddenData.',
        '- hiddenData: every reading with data appears on the page, whatever its materiality; a threshold decides emphasis, never presence. Use hiddenData only to explain your ranking, and never expect it to remove a row.',
        '- data:leverage and data:policy-path are shown whether or not they moved: a flat open interest or an unchanged rate path is a quiet row, still a row. Rank them lower when nothing moved; do not treat "no change" as a reason the reader should not see them.',
        '- Rank a data fact by whether it changed or explains today’s read; that ranking decides its tier, not whether it appears. Every reading is audited with a reason, and nothing is silently dropped.',
        '- conclusionTranslation: only when conclusionSynthesis is omitted and the fallback conclusion summary is in a different language from LOCALE. When you write conclusionSynthesis, omit it: the synthesized summary is already in LOCALE.',
        '- conclusionSynthesis: required when FACTS.priorConclusions is not empty; omit it when the list is empty (the fact-layer conclusion stays as a marked fallback). Weigh the prior conclusions against today’s facts and write your own forward verdict for a reader who never saw an earlier draft. Never copy any prior conclusion’s wording, sentence or structure; a verbatim or near-verbatim copy is rejected. Never describe the editing process, a window, frozen data, earlier AI views, models, documents called conclusions, or a timeline.',
        '- priorConclusions are claims, not facts: do not repeat their numbers as if verified and do not cite them as evidence. Cite only frozen news:/macro:/data: factIds in conclusionSynthesis.evidenceRefs, at least one. Never mention their observedAt/asOf clock times.',
        `- summary is an analyst view, not a recap: it must state the mechanism chain (what changed → through which channel → pressure or support for BTC/ETH) and the call it lands on, in at least two sentences, written with ${example.mechanism}. A summary with no mechanism connective or fewer than two sentences is rejected.`,
        `- outlook is the base case itself: ${example.stance} plus BTC versus ETH relative strength. conditions are the premises the base case needs; counterEvidence are the falsifiers, each a conditional (${example.conditional}) with a FACTS display number. Never reuse the earlier analysis conclusion’s conditions, invalidations or counter-evidence: they describe a different call and horizon. watch lists 1-4 catalysts or indicators with their display numbers (ETF flow, funding, stablecoins, NFP/CPI, the next release).`,
        '- Each point appears exactly once on the page: summary carries the mechanism, outlook the next-1-3-day base case, watch the catalysts, whatWouldChange the single overturn threshold. Repeating one of those sentences inside summary (or a falsifier inside whatWouldChange) is rejected as duplicate content.',
        '- Price targets, buy/sell advice and invented probabilities are rejected: no 目标价/目标位/上看/下看/止损/止盈, no price target/target price/stop loss/take profit, no 建议买入/卖出/加仓/减仓, no "70% 概率". Directional predictions and conditionals ("若 ... 则 ..." / "if ... then ...") are required instead.',
        `- Numbers: quote the FACTS \`display\` field exactly. Percentages keep two decimals; Chinese USD uses 亿/万美元; English USD uses $B/$M; never write a raw 9-digit amount, a percentage with more than two decimals, or mix billion/million with 亿. Example: ETF net flow ${example.flow}; BTC 24h -0.83%.`,
        `- Trading-day readings: a data fact whose \`sessionDate\` is not null is that session's reading, never this issue's day. Wherever you quote its number, name the same date in the same field. Use ${exampleText.priorSession} only when \`previousSession\` is true; when it is false name the date alone (11-25 收盘 / the 11-25 close) and never 上一交易日 or yesterday. On a weekend or a market holiday it is never 今日/当日/today. A fact whose \`sessionDate\` is null is this issue's own reading; do not add a date to it.`,
        `- The curve is read off two tenors only: ${briefYieldTerms.join(' / ')}. Never name 3M, 5Y or 30Y: the path shift and the 10Y−2Y spread need exactly these two, and a tenor in the middle makes "which segment moved this time" unanswerable.`,
        `- Never state a streak you counted yourself, anywhere in the prose: "连续第八个交易日", "连跌三天", "eighth straight session", "consecutive 3 days". No FACTS field carries that count, and a spelled-out count sits outside the numeric whitelist, so it reads as verified when nothing verifies it. Name the session and the amounts instead — for example ${exampleText.priorSession}, ${example.flow}. A streak may come back only when the data layer carries it as a field.`,
        `- If today’s facts changed the read, write the market action that changed it: "${example.reversal}". Name the move and the flow or number that reversed it. Never write "the view flipped during the window", "most calls", or a clock time.`,
        '- confirmed/refuted describe market outcomes, not an analyst scorecard: each entry names the earlier read and the fact plus number that confirmed or contradicted it. They are rendered as one short "basis held / basis was overturned" line, so keep each entry to a clause, not a paragraph, and leave them empty when the earlier read is not worth mentioning; never pad them with a chronology of views. coreTension is the live contradiction a trader must price now, not a summary of the lede. whatWouldChange is the single clearest observable threshold with a display number, and it must not repeat a counterEvidence entry.',
        '- BANNED in conclusionSynthesis (the validator rejects them): 窗口/窗口内, 多数判断, 冻结数据, 前提被削弱, AI, 模型, 结论, 时间线; English window, most calls, frozen data, premise weakened, AI, model, conclusion, timeline. Also banned: clock times such as 23:09 unless they are a scheduled market event named in the same sentence (for example "20:30 CPI"), and bare 分化/承压/风险偏好/流动性 or divergence/under pressure/risk appetite/liquidity with no concrete object or number in the same sentence. Do not stack jargon.',
        '- dataNote and invalidationNote are optional but must not repeat the lede.',
        '- webEvidence is optional; only add entries actually seen in this turn’s WebSearch/WebFetch results. The URL and publishedAt must match a tool result; never invent a source. Local official actual overrides a web value.',
        '- items are shown facts with why; hidden contains every other candidate with a reason. items + hidden must cover every news and macro candidate exactly once.',
        '- CITE ONLY ids listed in FACTS.citable: items[].factId and evidenceRefs must come from it. A candidate you hid is not a fact in this edition - its id is not citable, in items or in evidenceRefs; hidden exists to explain why you left it out, nothing else.',
        '- If a validation reply names an id you cited that is not citable, drop that entry. Do not rewrite it to a different id to keep the sentence: the sentence is about a fact this edition does not carry.',
        '- Every shown macro needs a why. A macro without a why is not shown; do not list one in items and leave its explanation to be inferred.',
        '- A macro fact without consensus is not automatically shown and not automatically hidden: select it when its actual vs previous move matters, and hide it with a relevance, repetition or low-impact reason when it does not. Missing consensus is a data gap, never the reason an event is unimportant. When shown, its why must compare actual with previous by value.',
        '- The lede is event-first: lead with the dominant event/tension and its transmission, not with a direction or a data recital. Never enumerate the news headlines or the data rows. Avoid generic openers such as “market sentiment is cautious” or “mixed signals”.',
        '- nextFocus: the focus was chosen in the selection stage. Keep its eventKey and explain its transmission to BTC/ETH, not merely that it is scheduled or important; then give 2-3 if/then implications. Use only numbers in FACTS.'
      ].join('\n')
    }
  ]
}

/**
 * 把「哪一场」印进这个数的展示串：`5.06%（12-01）` / `-$643.2M (11-27)`。
 *
 * 只作用于**不是本期那天**的交易日读数（`token` 有值时才加）；本期当天的数不加，避免每格都拖一个日期。
 * 数字本身一个字不动——白名单与出处校验仍认得 `5.06`（日期那几个数字 token 来自文档里的时间戳，
 * 本来就在白名单里）。
 */
function withSessionDate(text: string | null, token: string | undefined, locale: 'zh-CN' | 'en-US'): string | null {
  if (text === null || token === undefined) return text
  return locale === 'zh-CN' ? `${text}（${token}）` : `${text} (${token})`
}

function dataFacts(document: DailyBriefingDocument, locale: 'zh-CN' | 'en-US'): ReadonlyArray<{
  factId: string
  labelKey: string
  state: string
  value: Readonly<{ number: number; format: string }> | null
  change: Readonly<{ value: number; unit: string; window: string }> | null
  /** The only prose spelling of `value` the model may quote. */
  display: string | null
  /** The only prose spelling of `change` the model may quote. */
  changeDisplay: string | null
  window: string
  /** `MM-DD` of the trading session this reading belongs to, when it is not this issue's day. */
  sessionDate: string | null
  /** True when `sessionDate` is the most recent completed session, so 「上一交易日」 is the right words. */
  previousSession: boolean | null
  must: boolean
  materiality: Readonly<{ material: boolean; reasonCode: string }> | null
  visibility: 'shown' | 'hidden'
}> {
  const dateHints = tradingDayDateHints(document)
  const rows = [
    ...document.data.market,
    ...document.data.funds,
    ...(document.data.sentiment.fearGreed ? [document.data.sentiment.fearGreed] : [])
  ]
  return [
    ...rows.map((row) => ({
      factId: `data:${row.id}`,
      labelKey: row.labelKey,
      state: row.state,
      value: row.value ? { number: row.value.number, format: row.value.format } : null,
      change: row.change ? { value: row.change.value, unit: row.change.unit, window: row.change.window } : null,
      // **日期长在数字上**（用户 2026-12-03 真机）：只教模型「引用时补日期」，它只会补一次——
      // 导语写了 12-01，summary/coreTension/counterEvidence 里再引用同一个数就不写，四轮重写都没过。
      // 把那一场直接印进展示串里，模型在任何段落引用这个数，日期都跟着走。
      display: withSessionDate(formatBriefingValueDisplay(row.value, locale), dateHints[`data:${row.id}`]?.token, locale),
      changeDisplay: withSessionDate(formatBriefingChangeDisplay(row.change, locale), dateHints[`data:${row.id}`]?.token, locale),
      window: row.window,
      sessionDate: dateHints[`data:${row.id}`]?.token ?? null,
      previousSession: dateHints[`data:${row.id}`]?.lastSession ?? null,
      must: row.importance.tier === 'must',
      materiality: row.materiality ?? null,
      visibility: row.visibility ?? 'shown' as const
    })),
    ...(document.data.leverage ? [{
      factId: 'data:leverage',
      labelKey: 'dailyBriefing.row.leverage',
      state: document.data.leverage.state,
      value: null,
      change: null,
      display: null,
      changeDisplay: null,
      window: '24h',
      sessionDate: null,
      previousSession: null,
      must: false,
      materiality: document.data.leverage.materiality ?? null,
      visibility: document.data.leverage.visibility ?? 'shown' as const
    }] : []),
    ...(document.data.policyPath ? [{
      factId: 'data:policy-path',
      labelKey: 'dailyBriefing.row.policyPath',
      state: document.data.policyPath.state,
      value: { number: document.data.policyPath.probability, format: 'percent' },
      change: null,
      display: formatPercentDisplay(document.data.policyPath.probability),
      changeDisplay: null,
      window: 'latest',
      sessionDate: null,
      previousSession: null,
      must: false,
      materiality: document.data.policyPath.materiality ?? null,
      visibility: document.data.policyPath.visibility ?? 'shown' as const
    }] : [])
  ]
}

/** Stage 1: the editor chooses which candidates matter and which fields it needs. */
export function buildDailyBriefingSelectionPrompt(input: Readonly<{
  document: DailyBriefingDocument
  locale: 'zh-CN' | 'en-US'
}>): StructuredModelMessage[] {
  const { document, locale } = input
  const candidates = {
    news: document.news.items.map((item) => ({ factId: `news:${item.itemId}`, title: item.translatedTitle ?? item.title, source: item.sourceName })),
    macro: selectMacroAnalysisCandidates(document.news.macro).map((item) => ({ factId: `macro:${item.eventKey}`, title: item.title, actual: item.actual ?? null, consensus: item.consensus ?? null, previous: item.previous ?? null })),
    data: dataFacts(document, locale).map((item) => ({
      factId: item.factId,
      labelKey: item.labelKey,
      state: item.state,
      value: item.value,
      change: item.change,
      display: item.display,
      changeDisplay: item.changeDisplay,
      window: item.window,
      must: item.must,
      materiality: item.materiality,
      visibility: item.visibility
    })),
    ...(document.data.leverage ? { leverage: document.data.leverage } : {}),
    ...(document.data.policyPath ? {
      policyPath: {
        ...document.data.policyPath,
        probabilityDisplay: formatPercentDisplay(document.data.policyPath.probability)
      }
    } : {}),
    next: (document.next.candidates ?? [document.next.focus, ...document.next.items]).filter((item): item is NonNullable<typeof item> => Boolean(item)).map((item) => ({ eventKey: item.eventKey, title: item.title, at: item.at, category: item.category, consensus: item.consensus ?? null, previous: item.previous ?? null, ...(item.relevance ? { relevance: item.relevance } : {}) }))
  }
  return [
    { role: 'system', content: 'You are the editor of a frozen daily market brief. Select, do not write prose yet. Return one JSON object and nothing else.' },
    { role: 'user', content: [
      `LOCALE: ${locale}`,
      'Write every reader-visible reason (focusWhy, hidden reasons, hiddenData reasons) in this edition’s language, and do not mix the other language into it.',
      'CANDIDATES:',
      JSON.stringify(candidates, null, 2),
      'Return this exact shape: {"stage":"select","focus":"<next eventKey>","focusWhy":"why it transmits to BTC/ETH","next":["<eventKey>"],"macro":["macro:<key>"],"news":["news:<id>"],"data":["data:<id>"],"requests":[{"factId":"<factId>","fields":["consensus","previous"]}],"hidden":[{"factId":"<factId>","reason":"why not shown"}],"hiddenData":[{"factId":"data:<id>","reason":"why not shown"}]}',
      'Select only from the lists. Keep next/macro/news/data IDs exact. Choose one next focus plus at most 3 other next events, at most 4 macro and 6 news that actually change the day; do not select everything. macro: the 24h section is capped at four releases, so choose the ones a BTC/ETH trader needs, not every high-impact print: prefer the day’s key release, the events most relevant to crypto transmission, and the largest actual-vs-previous changes. data: every reading with data appears on the page whatever its materiality — a threshold decides emphasis, never presence; rank a quiet row lower instead of hiding it, and leverage/policy-path are shown even when nothing moved. requests may ask for missing fields; do not invent values. List every unselected news/macro/next candidate in hidden with a reason; hiddenData explains your ranking only and never removes a row.',
      'NO CONSENSUS IS NOT ITSELF A HIDING REASON: a released event without consensus is not automatically selected and not automatically hidden. Select it when its actual vs previous move matters and explain that comparison in the writing pass; otherwise hide it with a relevance, repetition or low-impact reason. Never use "no consensus" as the reason an event does not matter.',
      'NEXT FOCUS: choose the candidate whose transmission to BTC/ETH is strongest today, not simply the nearest event. The relevance field gives the channel and its default weight (rate-policy, inflation, labor, liquidity, ETF flows, regulation, stablecoins, exchange risk rank above Asia/commodity spillovers). A lower-ranked event such as China PMI or OPEC is allowed only when focusWhy states the concrete Asia or commodity transmission to BTC/ETH. focusWhy is required with focus and must name the channel or asset; a missing/unknown eventKey or a why with no BTC/ETH transmission is ignored and the deterministic relevance ranking becomes the focus.',
      'NEXT LIST: after the focus, choose at most 3 other events, ordered by relevance then time. Do not fill the list chronologically; the list is relevance-first. The focus plus those 3 is the 4-event cap.'
    ].join('\n') }
  ]
}

/**
 * The sentence the model reads after its reply was rejected.
 *
 * The reason has to travel in this text: the model cannot read our logs, so a detail recorded only
 * there leaves the next attempt guessing — the loop that produced three identical failures in one
 * evening (MI-2-R16).
 */
/** The edition language, named the way a person says it — the tag alone reads like our internal id. */
const LANGUAGE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  'zh-CN': 'Simplified Chinese', 'en-US': 'English'
})

export function repairPromptFor(
  failureCode: string,
  failureDetail: string | undefined,
  failures?: readonly Readonly<{ code: string; detail?: string }>[],
  locale?: string
): string {
  // Every independent defect in one message. Given one, a repair round fixes that one and the next
  // round finds the next — which is how three writes each cleared a different field and the edition
  // still failed on a field the model was never told about.
  if (failures && failures.length > 1) {
    const lines = failures.map((failure) => `- ${failure.code}${failure.detail ? `: ${failure.detail}` : ''}`).join('\n')
    return `Your previous JSON failed validation in ${failures.length} places:\n${lines}\nFix every item above and rewrite the full JSON, using only facts from the prompt.`
  }
  if (failureCode === 'invalid-output-language') {
    // 写成**要求**，不是句式规则（用户 2026-11-08）：每一段读者能看到的文字都用本期语言；
    // 逐字引用的新闻标题、专有名词、机构名、URL 与数字保留原文，不要翻译；拿不准就保留原文。
    //
    // **本期语言要说出来，不能只说「本期语言」**（`MI-2-R85` 口径：修复提示带命中路径与本期语言）：
    // 刚刚用错语言的模型，正是最可能把「本期语言」理解成「我刚写的那种」的那一个。
    const named = locale === undefined ? undefined : LANGUAGE_NAMES[locale] ?? locale
    const language = named === undefined ? 'this edition\'s language' : `${named} (LOCALE: ${locale})`
    return `Your previous JSON contains text that is not written in ${language}${failureDetail ? ` (first at ${failureDetail})` : ''}. Rewrite the full JSON so that every piece of text the reader can see is written in ${language}. Verbatim quotations — news headlines, proper names, institution names, URLs and numbers — stay exactly as they are and are not translation targets. When you are unsure whether a word should be translated, keep it as it is.`
  }
  return `Your previous JSON failed validation: ${failureCode}${failureDetail ? ` (${failureDetail})` : ''}. Rewrite the full JSON using only facts from the prompt.`
}
