import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'

import { analysisPromptSchemaExample } from '@platform/ai/analysis-run/prompt/outputLanguage'
import { marketAnalysisDirectionCopy } from '@platform/ai/analysis-run/prompt/directionCopy'
import { analysisOutputValidationPolicy, type AnalysisDomain } from '@capabilities/shared-contracts'
import type { AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { logThinNewsPromptSlice, newsPromptMessageSize, selectNewsPromptFacts } from '@capabilities/intelligence'
import { newsObservedAtText } from '@capabilities/intelligence'
import { logNewsFactSummaryFallback, newsFactSummaryContext, usableNewsFactSummary } from '@capabilities/intelligence'
import { buildAnalysisReferenceMap } from '@platform/ai/analysis-run/prompt/referenceHandles'
import { newsQualityCriteria } from '@capabilities/intelligence'
import { newsInterpretationShapeRule } from '@capabilities/intelligence'
import { TOP_LEVEL_SIBLING_RULE } from '@platform/ai/analysis-run/prompt/analysisModelRepair'
import { newsPromptSchemaExample } from '@capabilities/intelligence'

/** 产出字段结构示例的公共策略：语言无关契约来自 shared-contracts，中文方向话术来自平台。 */
const dshTaskPromptSchemaPolicy = Object.freeze({
  ...analysisOutputValidationPolicy,
  ...marketAnalysisDirectionCopy
})

/**
 * 发给**生肖 bot**的任务消息（用户 2026-12-06：「酉鸡应该有自己的人设，而且它只做自己人设内的任务」）。
 *
 * 与产品侧提示词的分工：
 * - **人设与写法不在这里**：那是 bot 自己的 `SKILL.md`（酉鸡＝定时盘口）；
 * - 这里只给三样：**这次是什么任务**、**本次运行的冻结证据**、**输出契约**。
 *
 * 输出契约必须还是同一套 JSON 字段——下游的解析、六块校验、修复环都按它来；
 * 换谁写都不许换掉这一层（换了就不再有可校验的结论）。
 *
 * 角色名/写法不在消息里重复：bot 端已经有 skill，重复一遍就成了第二份口径（与日报 skill 同一条规矩）。
 */
export type DshAnalysisTask = Readonly<{
  /** 哪一档：`scheduledOpen` / `newsSentiment` …（与 `agentRoles` 的 zodiacKey 同一套）。 */
  role: string
  /** 盘口是哪个开盘（asia/europe/us）；别的档没有。 */
  slot?: string
  asOf: string
  dataCutoff?: string
  language: 'zh-CN' | 'en-US'
  /**
   * 读者设置时区：**观测时刻的展示串**按它格式化（与校验同一个函数 `newsObservedAtText`）。
   * 不给就按 UTC——宁可统一到一个明确的值，也不按运行机器的时区猜。
   */
  timeZone?: string
  /** 读者能看到这次为什么跑（定时到点 / 读者点了「立即分析」）。 */
  trigger: string
}>

export function buildDshAnalysisTaskMessages(input: Readonly<{
  task: DshAnalysisTask
  /** 本次运行冻结的证据：事实与证据引用（句柄空间由读方统一映射，见 handleRule）。 */
  facts: readonly unknown[]
  evidenceRefs: readonly unknown[]
  /** 编排器给的额外规则（如舆情那条身份行）；只作任务要求，不覆盖人设。 */
  taskRules?: readonly string[]
  /**
   * 评分链路（本机小模型）抽出的事实段：给了就用它替代全文（用户 2026-12-09 的分工）。
   * 形状由评分侧提供；这里只做「引句能不能在正文里原样找到」这一件可校验的事。
   */
  factSummary?: Readonly<{ facts: string; quotes: readonly string[] }>
  /** 新闻正文（抽取侧的输入，也是引句子串校验的基准）。缺省时按不可用处理、回退。 */
  newsBodyText?: string
  /** **上一次盘口运行**的关键读数（用户 2026-12-06：「上一盘怎么走」要有读数）。没有就不传。 */
  previousSession?: Readonly<{ triggerKey: string; asOf: string; readings: readonly Readonly<{ metric: string; value: string | number | null; unit: string | null; observedAt: string | null }>[] }>
}>): readonly StructuredModelMessage[] {
  const { task } = input
  // 舆情档（申猴）走新闻线单发契约：**不许**把市场那份大 JSON 递过去。
  // 用户 2026-12-07：新闻线按 what / reading / outlook / gaps 四块校验 13 条，
  // 递市场契约（conclusion / knownFacts / …）等于让它写一份必然被整片拒收的答案。
  if (task.role === 'news-sentiment') return newsTaskMessages(input)
  const lines = [
    `## 这次的任务`,
    `- 角色：${task.role}${task.slot === undefined ? '' : `（${task.slot} 开盘）`}`,
    `- 触发：${task.trigger}`,
    `- 数据截止（asOf）：${task.asOf}${task.dataCutoff === undefined ? '' : `　数据窗截止：${task.dataCutoff}`}`,
    `- 正文语言：${task.language}`,
    '',
    '## 你要交什么',
    '按你自己那份 skill 的写法，把下面这份**冻结证据**写成一份结论，并且只输出一个 JSON 对象（不要 Markdown、不要额外顶层或嵌套字段）。',
    '字段结构如下（字符串说明是类型说明，不能原样复制）：',
    JSON.stringify(analysisPromptSchemaExample(dshTaskPromptSchemaPolicy, {
      assetPlaceholder: 'BTC 或 ETH',
      eventKeyDescription: '<可选：输入里那条日历事实的 calendarEventKey 原文；不指向具体某一场就删掉这个键>'
    })),
    TOP_LEVEL_SIBLING_RULE,
    // 句柄规则属于契约：证据用句柄回引，别抄长 id。
    '**引用方式**：事实用 `factRef`（`f1…fN`）、证据用 `evidenceRefIds`（`e1…eM`），都从下面的证据里抄；'
      + '不要写长 id，也不要写这次证据里没有的编号。',
    // 2026-12-06 真机：模型跨事实借证据（f42 引了 f43 的那条），三轮回合都没纠回来。
    '**不要给时段安名字**：证据里没有「亚洲盘/欧洲盘/美洲盘」这类场次字段，正文里只写**时间窗口**（15 分钟 / 2 小时 / 24 小时 / 3 天），'
      + '不要说「欧洲时段」「亚洲时段」——那是没有出处的归因。要说「现在」，就写「现在」或读数自带的时间。',
    '**推送正文预算**：盘口这一条的推送合计不超过 **300 字**（局面一句 + 建议 + 避免 + 方向）；读数最多两处作理由，不许堆成清单。正文本身不受这 300 字限制（完整正文进详情）。',
    '**定时盘口这一档必须写 `sessionPlan`**：`{"avoid":"尽量避免做什么","suggested":"建议做什么"}` 两段都要有、都要具体；缺任一段整份输出会被拒收。',
    '**定时盘口这一档另有两个必须交代的部分**：① 开场先写「这一盘是谁在场」（流动性/波动，只引这次快照的读数）'
      + '与「这一盘的操作含义」；② 结尾要有两段动作——「尽量避免做什么」与「建议做什么」。历史参照只在快照真有该时段数据时写，没有就写缺口。',
    '**每种事实只引它自己那条证据**：`knownFacts` 里每个 `factRef` 的 `evidenceRefIds` 必须是**这条 fact 自己在输入里带的**那条证据，'
      + '不许借别的事实那条；`marketReaction` 的 `evidenceRefIds` 必须恰好等于它 `factIds` 各自证据的并集，多一条也算错。',
    ...(input.taskRules === undefined ? [] : ['', ...input.taskRules]),
    ...(input.previousSession === undefined
      ? ['', '## 上一个盘口', '这次没有上一盘的口径读数：第一段只能写「这次没有上一盘的读数」，不许编。']
      : [
        '',
        `## 上一个盘口（${input.previousSession.triggerKey}，asOf ${input.previousSession.asOf}）`,
        '用这一组读数与下面本次快照的读数并排，算「上一盘期间怎么走」（方向与幅度）；算不出来的项写缺口。',
        JSON.stringify(input.previousSession.readings, null, 0)
      ]),
    '',
    '## 本次运行的冻结证据',
    JSON.stringify({ asOf: task.asOf, facts: input.facts, evidenceRefs: input.evidenceRefs }, null, 0)
  ]
  // **没有系统消息**：人设归 bot 自己。把「你是谁」写进这里，等于覆盖它的 skill。
  return [{ role: 'user', content: lines.join('\n') }]
}

/**
 * 舆情档（申猴）的任务消息：新闻线单发契约 + 五段顺序 + 身份行规则。
 *
 * 与市场档共用同一条「任务 + 冻结证据 + 输出契约」的结构，只是**契约与写法要求换成新闻那套**。
 * 写成独立函数而不是在一串 `if` 里穿插，是为了让「两份契约不共存于一条消息」这件事一眼可见
 * （用例按字段逐个断言：市场字段一个都不许出现）。
 */
function newsTaskMessages(input: Readonly<{
  task: DshAnalysisTask
  facts: readonly unknown[]
  evidenceRefs: readonly unknown[]
  taskRules?: readonly string[]
  previousSession?: unknown
  factSummary?: Readonly<{ facts: string; quotes: readonly string[] }>
  newsBodyText?: string
}>): readonly StructuredModelMessage[] {
  const { task } = input
  // **新闻线切片**（用户 2026-12-07 / Chief 派工）：真机实测这条消息 148–166KB，其中 158–163KB
  // 是「本次冻结证据」——163 条事实 + 118 条证据引用全塞进一条。会话又是 append-only、0 次压缩，
  // 于是每跑一条，下一次请求把上一条的 148KB 一起带上（92k → 152k → 209k token）。
  // 只发这条新闻用得上的：触发条目、它自己的证据、有限的盘面读数与日历事实。
  const allFacts = input.facts as readonly AgentFact<AnalysisDomain>[]
  const triggerFact = allFacts.find(fact =>
    typeof (fact as { factId?: unknown }).factId === 'string' && (fact.factId as string).startsWith('triggered-news:'))
  const slice = selectNewsPromptFacts({
    facts: allFacts,
    asOf: task.asOf,
    ...(triggerFact === undefined
      ? {}
      : { trigger: { factId: triggerFact.factId, ...(triggerFact.evidenceRefId === undefined ? {} : { evidenceRefId: triggerFact.evidenceRefId }) } }),
    citableEvidenceRefIds: (input.evidenceRefs as readonly Readonly<{ evidenceRefId?: unknown }>[])
      .flatMap(ref => typeof ref.evidenceRefId === 'string' ? [ref.evidenceRefId] : [])
  })
  // 校验要求 `statement` 里逐字包含该事实的观测时刻；模型只能照抄我们给的串。
  // 这里补上格式化后的 `observedAtText`——与 `newsValidation` 读同一个函数（`newsTimeText`），
  // 不另写一套格式。少了它，模型拿到的是机器时刻，写出来的句子永远对不上校验。
  const timeZone = task.timeZone ?? 'UTC'
  const slicedFacts = slice.facts.map(fact => {
    const text = newsObservedAtText(fact, { timeZone, language: task.language })
    return text.length === 0 ? fact : { ...fact, observedAtText: text }
  })
  const keptEvidence = new Set(slice.facts.flatMap(fact => fact.evidenceRefId === undefined ? [] : [fact.evidenceRefId]))
  const evidenceRefs = (input.evidenceRefs as readonly Readonly<{ evidenceRefId?: unknown }>[])
    .filter(ref => keptEvidence.has(String(ref.evidenceRefId)))
  // **证据一律用短句柄给模型**（2026-12-07 定位）：这条消息原来把 `factId` / `evidenceRefId` 原样发出去，
  // 模型就照着抄长 id（`query:policy-path-market:…:96`）；而校验按句柄还原（`f##` / `e##`），
  // 长 id 在 `factsById` / `evidenceIds` 里查不到 → `news-invalidation-unresolvable`、
  // `news-watch-unresolvable`，以及 `analysis-missing-evidence` 后面跟着一串 query id。
  // 产品侧提示词早就用句柄；这里补齐，两边同一个映射（`buildAnalysisReferenceMap`）。
  // 句柄编号按**整份事实**建（与校验同一套）：编号按位置算，消息按切片、校验按全量就会错位
  // （2026-12-07 回放实测：calendar 的 f19 被还原成 cross-asset 的 15m 收益）。只发切片里那几条，
  // 但编号沿用整份清单；筛选口径与 `analysisFrozenEvidence` 一致（证据 id 在清单里的事实）。
  const knownEvidence = new Set((input.evidenceRefs as readonly Readonly<{ evidenceRefId?: unknown }>[])
    .flatMap(ref => typeof ref.evidenceRefId === 'string' ? [ref.evidenceRefId] : []))
  const handledEvidence = allFacts.filter(fact =>
    fact.evidenceRefId !== undefined && fact.evidenceRefId !== null && knownEvidence.has(fact.evidenceRefId))
  const references = buildAnalysisReferenceMap({
    facts: handledEvidence,
    evidenceRefs: (input.evidenceRefs as readonly Readonly<{ evidenceRefId?: unknown }>[])
      .flatMap(ref => typeof ref.evidenceRefId === 'string' ? [{ evidenceRefId: ref.evidenceRefId }] : [])
  })
  const handleOfFact = (factId: string): string => references.factHandleById.get(factId) ?? factId
  const handleOfEvidence = (evidenceRefId: string | null | undefined): string | undefined =>
    evidenceRefId === null || evidenceRefId === undefined ? undefined : references.evidenceHandleById.get(evidenceRefId) ?? evidenceRefId
  // 事实段（小模型抽取）：可用就替代全文；不可用就回退，并留一行日志说明「本次回退原文」。
  const usableSummary = usableNewsFactSummary(input.factSummary, input.newsBodyText ?? '')
  if (usableSummary === undefined) {
    logNewsFactSummaryFallback(input.task.role === 'news-sentiment' ? triggerFact?.factId : undefined, input.factSummary === undefined ? 'absent' : 'unusable')
  }
  const factLines = slicedFacts.map(fact => ({
    // 有事实段时，触发条目的正文不再重复发（它已经在 `news.context` 里只留前 600 字）：
    // 两份都发等于把省下来的长度又加回去。
    ...(usableSummary !== undefined && (fact.factId.startsWith('triggered-news:') || fact.metric === 'event-excerpt')
      ? { value: undefined }
      : { value: fact.value }),
    factRef: handleOfFact(fact.factId),
    ...(fact.evidenceRefId === null || fact.evidenceRefId === undefined ? {} : { evidenceRef: handleOfEvidence(fact.evidenceRefId) }),
    metric: fact.metric,
    ...(fact.subject === undefined ? {} : { subject: fact.subject }),
    ...(fact.subjectLabel === undefined ? {} : { subjectLabel: fact.subjectLabel }),
    unit: fact.unit,
    ...(fact.observedAt === undefined ? {} : { observedAtText: newsObservedAtText(fact, { timeZone, language: task.language }) })
  }))
  const newsEvidenceRef = handleOfEvidence(triggerFact?.evidenceRefId)
  const marketFactRefs = slice.marketFacts.map(fact => handleOfFact(fact.factId))
  const calendarFactRefs = slice.calendarFacts.map(fact => handleOfFact(fact.factId))
  const lines = [
    '## 这次的任务',
    `- 角色：${task.role}`,
    `- 触发：${task.trigger}`,
    `- 数据截止（asOf）：${task.asOf}${task.dataCutoff === undefined ? '' : '　数据窗截止：' + task.dataCutoff}`,
    `- 正文语言：${task.language}`,
    '',
    '## 你要交什么',
    '按你自己那份 skill 的写法，为**一条新闻**写解读，并且只输出一个 JSON 对象（不要 Markdown、不要额外顶层或嵌套字段）。',
    '字段结构如下（字符串说明是类型说明，不能原样复制）：',
    JSON.stringify(newsPromptSchemaExample()),
    // 顶层规则按新闻契约写：市场那条（`TOP_LEVEL_SIBLING_RULE`）列的是 conclusion / knownFacts …，
    // 放在这里等于又递了一份市场契约。
    '**顶层恰好是这四项**：`what`、`reading`、`outlook`、`gaps`。除此以外不增不减——多一个键、少一个键都会被整份拒收。',
    '',
    '五段顺序固定，由字段承载，模型没有调换段落的自由：',
    '1. **什么时间收到哪条新闻**：身份行（时间 + 来源 + 标题）由代码拼好、原样放在输出第一段开头，模型一个字都不改，也不重复来源。',
    '2. **大概发生了什么**：`what.actor` 写谁、`what.action` 写做了什么、`what.whyRelated` 写为什么与加密市场有关并说出偏向（偏多 / 偏空 / 中性）。',
    '3. **分析下来是什么**：`reading.checks` 是支撑或否证这条新闻的读数，每条 `statement` 必须逐字包含该事实的 `observedAtText` 原串；`verdict` 与 `contradiction` 按读数事实给。',
    '4. **会有什么影响**：`outlook.direction` + `outlook.mechanism` 写方向、传到哪个变量、多快。',
    '5. **什么情况下作废**：`outlook.invalidation` 与 `outlook.watchFor` 必须指得到本次证据里的事实；指不到就写进 `gaps`，不许编。',
    '',
    '**引用方式**：`what.evidenceRef` 填 `news.evidenceRef` 那个句柄；`checks[].evidenceRef` 填事实的 `evidenceRef` 句柄；`outlook.watchFor[].ref` 与 `outlook.invalidation.factRef` 填事实的 `factRef` 句柄（例如 f1、e1）。**只填句柄，不写长 id**——长 id 服务端还原不了，整份会被判「引用对不上」。',
    '**不许写的东西**：不写「没有读数」「信息增量来自…」这类过程话；不写时段名（亚洲盘 / 欧洲盘）；数字只能引用证据里已有的，不许自己算。',
    // 事件发生时间 ≠ 新闻发布时间（用户 2026-12-07）：正文没写就别给这个键，绝不用发布时间顶替。
    '**事件发生时间**：段 1 第二行说的是**新闻里那件事什么时候发生**，不是新闻发布时间（发布时间在原文链接里就有）。正文写明时点就照原文给 `what.eventTime.text`，能确定换算再给 `eventTime.instant`；正文没写就**不给这个键**，不许拿发布时间顶替。',
    '',
    // 合格判据与产品侧提示词**同一份文本**（热点线之后也读它）：各写一份必然漂。
    ...newsQualityCriteria(task.language),
    '',
    newsInterpretationShapeRule(task.language),
    ...(input.taskRules === undefined ? [] : ['', ...input.taskRules]),
    '',
    '## 本次运行的冻结证据',
    JSON.stringify({
      asOf: task.asOf,
      news: {
        evidenceRef: newsEvidenceRef ?? null,
        // 有事实段：正文只给事实段 + 引句 + 前 600 字，读者看的是「抽出来的事实」；
        // 没有：退回原文摘录，绝不让申猴拿半截摘要做判断。
        ...(usableSummary === undefined ? {} : { factSummary: usableSummary, context: newsFactSummaryContext(input.newsBodyText) })
      },
      facts: factLines,
      marketFactRefs,
      calendarFactRefs
    }, null, 0)
  ]
  // 没有系统消息：人设归 bot 自己的 SKILL.md。
  const content = lines.join('\n')
  // 两个数（整包多少条、发了多少条、多少字节）落日志：下次不用再靠人抓包判断有没有回流。
  logThinNewsPromptSlice({ channel: 'dsh', asOf: task.asOf, marketFacts: slice.marketFacts.length, totalFacts: slice.totalFacts })
  const size = newsPromptMessageSize(content)
  console.log(JSON.stringify({
    marker: 'MI_NEWS_PROMPT_SLICE', channel: 'dsh', asOf: task.asOf,
    factsTotal: slice.totalFacts, factsSent: slice.facts.length, evidenceRefsSent: evidenceRefs.length,
    bytes: size.bytes, estimatedTokens: size.estimatedTokens
  }))
  return [{ role: 'user', content }]
}
