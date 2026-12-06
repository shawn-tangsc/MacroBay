import { MARKET_ANALYSIS_ERROR_CODES } from '../../../contracts/marketAnalysisContracts'
import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

/**
 * 一次拒绝之后怎么再问一遍：哪些拒绝值得重采样、每类缺陷给一句具体指令、被拒的回答截断后带回。
 *
 * 从 `analysisOrchestrator` 抽出来（那个文件越过 500 行软上限）：这里没有一次模型调用、没有
 * 运行状态机，只有「拒绝 → 修复消息」的纯映射，可以单独读、单独改文案。
 */

/**
 * The rejections worth another sample.
 *
 * Not retried: unsafe output (a policy problem, not a formatting one), timeouts, provider errors,
 * and cancellation — each already says something the reader can act on, and another call would
 * only spend the same budget twice.
 */
export const repairableRejection: ReadonlySet<string> = new Set([
  MARKET_ANALYSIS_ERROR_CODES.invalidJson,
  MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema,
  MARKET_ANALYSIS_ERROR_CODES.missingEvidence
])

/**
 * One concrete instruction per defect.
 *
 * The error code alone is too coarse to repair: `missing evidence` covers a missing
 * `directions` horizon, an ineligible reaction fact and three different reference mistakes, and
 * telling all of them "you cited an unknown reference" sends the model to rewrite citations that
 * were never the problem. Shape rejections name the section or the missing top-level key; the
 * matching sentence says what that section must contain.
 *
 * Deliberately short: the system prompt already carries the full schema, so this only points at
 * the one thing the first attempt could not see.
 */
const repairInstructions: Readonly<Record<string, string>> = Object.freeze({
  'invalid-json': '上一次回复不是合法 JSON（可能被截断）。请重新输出完整、闭合的 JSON；必要时压缩各数组的条数。',
  'shape:top-level': '上一次输出的顶层字段与契约不一致：顶层必须恰好是 conclusion、knownFacts、transmissionHypotheses、marketReaction、supportingEvidence、counterEvidence、scenarios、directions、nextCatalysts、dataCaveats、evidenceRefs，加上**可选**的 divergences；其余不增不减。',
  'shape:conclusion': 'conclusion 必须恰好包含 direction、summary、change、causalChain、conditions、macro、evidenceStrength、dataGaps；direction 只能取五个 key，macro 与 evidenceStrength 没有内容时写 null。',
  'shape:directions': 'directions 必须恰好 short、medium、long 各一条；每条含 horizon、direction、rationale、confidence、evidenceRefIds，confidence 只能是 low、medium 或 high。',
  'shape:scenarios': '每个 scenario 必须恰好包含 asset、horizon、baseCase、conditions、invalidation、status；asset 只能是 BTC 或 ETH，status 只能是 pending。',
  'shape:knownFacts': '每条 knownFacts 必须恰好包含 factId、statement、evidenceRefIds，其中 evidenceRefIds 恰好是该事实自己的那一个 evidenceRef。',
  'shape:transmissionHypotheses': '每条 transmissionHypotheses 必须恰好包含 statement 与 evidenceRefIds（非空）。',
  'shape:marketReaction': '每条 marketReaction 必须包含 statement、factIds、evidenceRefIds；没有可比行情时写 []。',
  'shape:supportingEvidence': '每条 supportingEvidence 必须恰好包含 statement 与 evidenceRefId。',
  'shape:counterEvidence': '每条 counterEvidence 必须恰好包含 statement 与 evidenceRefId。',
  'shape:nextCatalysts': '每条 nextCatalysts 必须包含 statement 与 evidenceRefIds（非空）；可选的 calendarEventKey 要么不写，要么是一个非空字符串。',
  'shape:dataCaveats': 'dataCaveats 必须是字符串数组；没有内容时写 []。',
  'shape:evidenceRefs': 'evidenceRefs 必须是非空的字符串数组，只能写本次实际引用的证据句柄。',
  'direction-horizons-incomplete': 'directions 必须恰好 short、medium、long 各一条，不得缺失、重复或多出。',
  'analysis-sentiment-without-news-fact': '上一次结论没有引用触发它的那条新闻。请在 supportingEvidence / transmissionHypotheses / directions 里引用那条新闻的事实（照输入里的 evidenceRef 原样，通常就是一条「新闻舆情」事实），说清它与这次判断的关系；只引行情读数不算。',
  'analysis-macro-release-missing-field': '上一次结论没有把这场发布讲全：论证区（supportingEvidence / transmissionHypotheses / directions / nextCatalysts）必须引用这场发布的证据引用；并且这场发布的三条读数——实际值、预期、前值——的事实句柄必须出现在 knownFacts 或 marketReaction.factIds 里（缺哪条补哪条，照输入的 factRef 原样写，不要改写或另编）。',
  'analysis-market-state-without-trigger-leg': '上一次结论没有引用触发那条腿的读数（这条腿是哪条由这次触发的规则决定：纳指 / BTC / ETH / 美元 / 黄金）。请在 supportingEvidence、marketReaction、directions 或 nextCatalysts 里引用这条腿自己的读数事实（照输入里的 evidenceRef 原样），并在正文里写出这条腿的变化；只在 knownFacts 里登记不算回答。',
  'analysis-direction-not-allowed': 'directions 里的 direction 只能是 bullish、bearish 或 range：三个周期是给读者的操作方向，「暂不判断」与「信号冲突」不能写进这里。证据不足的周期也必须在三者中选一个最接近的，并把不确定写进 rationale 与 confidence。',
  'direction-evidence-mismatch': 'directions 的 evidenceRefIds 只能引用输入证据里的原文句柄（例如 e7），不得改写或编造。',
  'unknown-reference': 'factId 与 evidenceRefIds 只能写输入里给出的 f# / e# 原文句柄，不得改写、拼接或编造。',
  'unknown-calendar-event': 'nextCatalysts 里的 calendarEventKey 必须逐字照抄输入 facts 里那条日历事实的 calendarEventKey（例如 US.CPI.RELEASE.2026-M08）。对不上会被整份拒绝；这条催化剂不指向日历上某一场时，直接把 calendarEventKey 这个键删掉，不要自己编一个。',
  'fact-evidence-mismatch': '每条 knownFact 只能引用它自己的那一个 evidenceRef；marketReaction 的 evidenceRefIds 必须恰好覆盖它 factIds 对应的证据集合，多一个也会被拒绝。',
  'ineligible-market-reaction': 'marketReaction 的 factIds 只能取自 `marketReactionEligible: true` 的事实（标记就写在每条事实里）；带 `marketReactionCoverageIncomplete: true` 的可以引用，但同一段要说明数据缺口；一条都没有时写 []，不要改用看起来像价格的其它事实。',
  'sentiment-not-weighed': '输入里有「新闻舆情」事实，但结论没有引用任何一条。请在 knownFacts 或 supportingEvidence 中至少引用一条舆情事实，并说明它与当前判断的关系。',
  'policy-probability-citation': '结论里的政策概率取整到整百分点写（输入 X% 时写「约 round(X)%」或直接写取整后的整数），并在同一段写出该概率的截至时刻（例如「市场定价 X%，截至 YYYY-MM-DD HH:mm UTC」，X 用输入里那条事实的值，不要照抄示例数字）；更精确的值留在记录里，不在正文重复。「概率/定价」附近的百分数只能取自输入里的概率事实，不得换档或编造；正文里的数值必须带符号（写「-2.92%」，不要写「下跌 2.92%」），数字只写完整小数或四舍五入到整数、不许截断；输入没有 24 小时变化时写「24 小时变化尚未可得」，不得自己算。',
  // The answer must return to the change that triggered the run, not to a better-writable topic.
  'divergence-contradiction': '上一次 `divergences` 里的立场与输入事实相反：输入里 `divergence-<pairId>` 事实存在，说明这一对的背离成立，`stance` 只能是 diverging；反过来，事实值是 none（查过、没背离）时不能写 diverging。与证据相反会被整份拒绝——**不写不算相反**，没意见就不要写这一项。',
  'shape:divergences': '`divergences` 是可选数组；写的话每项必须恰好包含 pairId 与 stance 两个键，pairId 取输入里 `divergence-<pairId>` 的原文，stance 只能是 diverging 或 not-diverging。',
  // 新闻线（申猴）：13 条校验的码一条一句。这一族此前**完全没有句子**，模型拿到的是
  // 「上一次输出未通过校验。」——既不说哪一段、也不说怎么改，修复轮等于让它猜我们的判据。
  'news-what-missing': '第一段（这条新闻发生了什么）缺内容：`what.actor`（谁）、`what.action`（做了什么）、`what.whyRelated`（为什么与加密市场有关、偏多还是偏空）三句都要写、都要是完整句子；缺任一句整份都会被拒收。',
  'news-stance-invalid': '`what.stance` 只能是 bullish、bearish 或 neutral 三个之一，照这三个词原样写，不要写中文、不要写「偏多」这类词。',
  'news-citation-missing': '`what.evidenceRef` 必须逐字等于这次任务里给的**那条新闻的**证据句柄（输入里 `news.evidenceRef` 的值），它证明你读的是这条新闻而不是市场综述；不要填市场读数那条的句柄。',
  'news-checks-too-few': '`reading.checks` 至少要两条：每条引用一条**行情读数**事实（不要引用那条新闻本身），并写出它支持还是否证这条新闻。',
  'news-check-not-in-snapshot': '`reading.checks[].evidenceRef` 只能写本次证据里出现过的句柄原文（例如 e2、e3）；这条句柄在输入里不存在，不许自己编号。',
  'news-check-not-market': '`reading.checks[]` 只能引用**行情读数**事实（价格、资金费率、持仓、ETF、费率这类）；引用新闻本身或日历事件都会被拒——新闻是题目，不是论据。',
  'news-check-duplicated': '同一个句柄在 `reading.checks[]` 里只能出现一次：两条读数不能是同一件事，换一条别的事实。',
  'news-contradiction-mismatch': '`reading.contradiction` 要按读数事实算：既有支持又有否证时写 true，只有一边时写 false；与 `checks[]` 的 effect 对不上会被拒。',
  'news-verdict-mismatch': '`reading.verdict` 要与 checks 的净效果一致：支持占多写 supports，否证占多写 contradicts，分不出或都没有写 unrelated；只有 contradict 与 supports 同时过半时才算 unresolved。',
  'news-watch-unresolvable': '`outlook.watchFor` 必须非空，且每一项的 `ref` 只能是本次证据里的句柄原文；指不到具体读数时，把这条判断的作废条件写进 `outlook.invalidation` 并在 `gaps` 里写明缺哪一项，不要用空数组占位。',
  'news-invalidation-unresolvable': '`outlook.invalidation` 必须指得到本次证据：`refKind: "fact"` 时 `factId` 写事实句柄原文，`refKind: "instant"` 时 `at` 写一个明确时刻；两者都对不上会被拒。',
  'news-check-time-missing': '每条被引用事实的 `statement` 里必须**逐字包含**该事实的 `observedAtText` 原串（连空格和 GMT+8 这类后缀一起照抄），不许改格式、不许换成 ISO 时刻、不许自己换算时区。',
  'news-number-not-in-snapshot': '正文里的百分数只能取自本次证据里的读数：每个数字都要在输入里找得到出处，不许自己算、不许把两个数相减得出一个新数；算不出来就写缺口。',
  'missing-trigger-focus': '上一次结论没有回答触发它的那条变化：请在 supportingEvidence / marketReaction / directions 里引用那条变化的证据，并在 conclusion.change 或 conclusion.causalChain 里写出该事实的名字（照输入里的写法，不要改写）。不要换一个更好写的话题。'
})

function repairInstruction(defect: Readonly<{ errorCode: string; rule?: string; repairHint?: string; detail?: string }>): string {
  const rule = defect.rule ?? ''
  // **点名到具体那一条**：没有这一句，模型三轮回合都只看到同一句通用提示，没有可改的信息
  // （用户 2026-12-06：明明能多轮交互，却救不回来）。
  // `detail` 与 `repairHint` 都是「哪一处」：市场线给 repairHint，新闻线（`newsValidation` 的
  // `failMissing(rule, detail)`）给 detail。只读一个的话，新闻线的修复轮永远说不出具体是哪条
  // 句柄、哪个原串——那正是「有轮次、没信息」的形状。
  const where = defect.repairHint ?? defect.detail
  const specific = where === undefined ? '' : `具体是这一处：${where}。`
  if (rule.startsWith('shape:top-level')) return `${repairInstructions['shape:top-level']!}${specific}`
  if (defect.errorCode === MARKET_ANALYSIS_ERROR_CODES.invalidJson) return `${repairInstructions['invalid-json']!}${specific}`
  return `${repairInstructions[rule] ?? '上一次输出未通过校验。'}${specific}`
}

/**
 * The rejected answer, bounded, so the model can see what it has to correct.
 *
 * An `assistant` turn also keeps the conversation alternating for providers that reject two
 * consecutive `user` messages. It is truncated: a rejected 30KB answer would spend the context the
 * repair needs, and the defect sentence already names the failing part.
 */
function rejectedAnswer(output: unknown): StructuredModelMessage | undefined {
  try {
    const text = JSON.stringify(output)
    if (!text || text === '{}') return undefined
    const limit = 4_000
    return { role: 'assistant', content: text.length > limit ? `${text.slice(0, limit)}…` : text }
  } catch {
    return undefined
  }
}

/**
 * 顶层分区与 `conclusion` 是**平级**的——这条必须每一次都说，包括修复轮。
 *
 * 事故（2026-11-28 19:03 那次运行）：模型把十个分区塞进了 `conclusion` 内部，顶层只剩
 * `conclusion` 与 `divergences`，整份被拒；修复轮一次说对了（第二次平级）、第三次又塞回去，
 * 于是一次运行三次调用全部作废。示例是平级的、形状句也点了顶层键，但**没有一句明说「不许放进
 * conclusion」**——模型自己补了一个看起来更整齐的结构。
 */
export const TOP_LEVEL_SIBLING_RULE = '顶层分区 knownFacts、transmissionHypotheses、marketReaction、supportingEvidence、counterEvidence、scenarios、directions、nextCatalysts、dataCaveats、evidenceRefs（以及可选的 divergences）与 conclusion **平级**：一个都不许放进 conclusion 对象内部，conclusion 只能有它自己那 8 个键。'

export function repairMessage(defect: Readonly<{ errorCode: string; rule?: string; repairHint?: string; detail?: string }>, previous?: unknown): StructuredModelMessage[] {
  const answer = previous === undefined ? undefined : rejectedAnswer(previous)
  return [
    ...(answer ? [answer] : []),
    // 每次修复都先重申顶层形状（不只在「上一次是形状错」时才说）：这条被漏掉一次，整份输出就作废一次。
    { role: 'user', content: `${TOP_LEVEL_SIBLING_RULE}${repairInstruction(defect)}请重新输出同一个 JSON 对象：只输出 JSON，不加 Markdown；不增加、不删除字段；必要时压缩每个数组的条数，确保 JSON 完整闭合。事实与证据只能引用输入里给出的 factRef / evidenceRef 原文。` }
  ]
}

