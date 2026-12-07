import { Button } from 'antd'
import { localizeAnalysisMagnitudeUnits, type MarketAnalysisReadableLocale, type MarketAnalysisReadableNames } from '../../../contracts/marketAnalysisReadableText'
import type { MarketAnalysisTimelineDetail } from '../../shared/ipc/marketAnalysisTimelineClient'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import { useShellTimeFormat } from '@platform/ui/time/useShellTimeFormat'
import { StatusPill } from '@platform/ui/components/status-pill'
import { Popover } from '@platform/ui/components/popover'
import { IconButton } from '@platform/ui/components/icon-button'
import { Info } from 'lucide-react'
import { CollapsibleGroup } from '@platform/ui/components/collapsible-group'
import { analysisConclusionDataSourcesKey, analysisConclusionLanguageNoteKey, conclusionLanguageNote } from './analysisConclusionLanguageNote'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import { ANALYSIS_STATUS_KEY, ANALYSIS_STATUS_TONE } from './analysisStatusPresentation'
import { conclusionReadableNames } from './analysisConclusionVocabulary'
import { formatChangeEntries, type MarketAnalysisChangeEntry } from './marketAnalysisChangeFormat'
import { readConclusion } from './analysisConclusionBlocks'
import { analysisPosterBadgeForRun, type AnalysisPosterBadgeKey } from './analysisPosterBadges'
import { triggerOriginOf, type TriggerOriginCategory, type TriggerOriginDetail } from '../../../contracts/analysisTriggerOrigin'
import { triggerBasisOf, type TriggerBasisReading } from './analysisTriggerBasis'
import { type AnalysisDirectionsText } from './AnalysisDirectionsBlock'
import { sessionNarrativeTitlesOf, withoutRepeatedLeadingTitle } from './analysisConclusionNarrativeTitles'
import { AnalysisDirectionCards } from './AnalysisDirectionCards'
import { analysisConclusionDirectionPolicy, type AnalysisConclusionDirection } from './analysisConclusionDirectionPolicy'
import type { AnalysisFailurePanelText } from './AnalysisFailurePanel'

export type AnalysisDetailText = Readonly<{
  /** 失败详情那一屏的文案（具名原因 / 原始输出）；`AnalysisFailurePanel` 按它渲染。 */
  failure: AnalysisFailurePanelText
  /** Panel heading used by the node detail drawer. */
  detail: string
  /** Shared loading copy for the detail surfaces. */
  loading: string
  conclusion: string
  /** Label for the frozen "what changed" block. */
  changeSummary: string
  /** Heading for the per-domain change list. */
  changeFacts: string
  /** Shown when the run moved the missing-domain, caveat or evidence sets instead of a value. */
  changeStructural: string
  changeDomainAdded: string
  changeDomainRemoved: string
  changeCaveatAdded: string
  changeCaveatRemoved: string
  changeEvidenceAdded: string
  changeEvidenceRemoved: string
  changeObservationsAdded: string
  changeObservationsRemoved: string
  /** Shown when this snapshot carries no movement against its predecessor. */
  noChange: string
  /** Section titles for the labelled parts of the conclusion body. */
  conclusionBlocks: Readonly<Record<string, string>>
  /** 盘口四段（用户 2026-12-06 21:3x）：标题、两段动作前缀与缺口语都在这一处。 */
  sessionNarrative: Readonly<{ past: string; cause: string; expectation: string; plan: string; suggested: string; avoid: string; missing: string }>
  /** 辰龙那档（发布解读）四段的标题。 */
  calendarEventNarrative: Readonly<{ event: string; variables: string; transmission: string; scenarios: string }>
  /** 子鼠那档（市场状态）四段的标题。 */
  marketStateNarrative: Readonly<{ move: string; nature: string; sync: string; plan: string }>
  /** 寅虎那档（恐惧贪婪）四段的标题。 */
  fearGreedNarrative: Readonly<{ fear: string; why: string; divergence: string; plan: string }>
  /** 戌狗那档（永续持仓与费率）四段的标题。 */
  positioningNarrative: Readonly<{ position: string; nature: string; watch: string; plan: string }>
  /** 未羊那档（资金面）四段的标题：钱在往哪走 / 是持续还是一次性 / 背离与接下来 / 怎么做。 */
  capitalNarrative: Readonly<{ flow: string; persistence: string; divergence: string; plan: string }>
  /** 资金面平静日短版：结论 / 论证 / 预期判断 三个标题。 */
  capitalQuietNarrative: Readonly<{ conclusion: string; reasoning: string; expectation: string }>
  /** 合并六类主张的那一块：证据与推导。 */
  evidenceAndReasoning: string
  /** 情景与后续关注：情景、预测与催化剂合在一块。 */
  scenariosAndWatch: string
  /** 情景这一小节：模型被要求写「什么情况下我错了」，这是它落屏的那一处。 */
  scenarios: string
  /** 情景周期的名字（`0-15m` / `15m-2h` / `2h-24h` / `1d-3d`）；键是内部 id，只做查表。 */
  scenarioHorizons: Readonly<Record<string, string>>
  unknownScenarioHorizon: string
  /** 折叠块头行右侧的条数，`{count}` 由调用方填。 */
  sectionCount: string
  /** 页脚那一行的「数据截止」。 */
  dataCutoffLabel: string
  /** 页脚第二行：这屏给的是判断，不是操作建议（用户 2026-11-27）。 */
  notInvestmentAdvice: string
  /**
   * 「因为什么触发」那一行的文案。分类与「具体那一条」的判定在 `analysisTriggerOrigin`
   * 一个纯函数里，这里只做查表（用户 2026-11-27：映射只写一处，界面里不写 if）。
   */
  triggerOrigin: Readonly<{
    label: string
    separator: string
    unknown: string
    /** 规则名与读数名的查表（key 是内部 id，不上屏）。 */
    ruleUnnamed: string
    /** 「数据来源」那颗 ⓘ 的可访问名。 */
    dataSourcesAria: string
    /** 一条来源都没记录时浮层里的那句话。 */
    dataSourcesEmpty: string
    /** 没登记过的源，跟在它原名后面的就地说明。 */
    unregisteredSource: string
    basisMissing: string
    thresholdOver: string
    rule: Readonly<Record<string, string>>
    value: Readonly<Record<string, string>>
    /** 「数据来源：」——与触发来源分两行：一个答「为什么跑」，一个答「用什么算的」。 */
    dataSourcesLabel: string
    category: Readonly<Record<TriggerOriginCategory, string>>
    /** 干支名：按徽记键取（十二枚一一对应，时间轴/卡片/详情同一张表）。 */
    zodiac: Readonly<Record<AnalysisPosterBadgeKey, string>>
    detail: Readonly<Record<TriggerOriginDetail, string>>
    /** 复盘那一屏：不写触发来源（与首份同一次触发，两屏会一模一样），写「跟哪一份比」。 */
    review: Readonly<{ label: string; firstPrefix: string }>
  }>
  /** Localized labels for the controlled direction vocabulary. */
  conclusionDirection: Readonly<{ label: string } & Record<AnalysisConclusionDirection, string>>
  /** The operation-direction block: one row per horizon, absent on summaries published before it. */
  directions: AnalysisDirectionsText
  confirmedFacts: string
  transmission: string
  marketReaction: string
  noMarketReaction: string
  supportingEvidence: string
  counterEvidence: string
  catalysts: string
  auditInfo: string
  prediction: string
  noPrediction: string
  conditions: string
  invalidation: string
  verificationDue: string
  dataCutoff: string
  eventGroup: string
  analysisRun: string
  summaryVersion: string
  evidenceCount: string
  asOf: string
  /**
   * Reader-facing names for the analysis identifiers, owned by the product i18n registry.
   * The model prompt keeps its own Chinese vocabulary, so both the published conclusion and
   * the frozen change record are named from this one map on screen.
   */
  readableNames: MarketAnalysisReadableNames
  /** Locale for number formatting; the conclusion prose is Chinese, so this defaults to it. */
  readableLocale?: MarketAnalysisReadableLocale
  /** 正文语言与当前界面不同时的一句事实；`{language}` 由界面填入语言名。 */
  conclusionLanguageNote: string
  /** 那条提示旁的「重新生成」。 */
  regenerateConclusion: string
}>

/**
 * Read-only detail body shared by the latest-conclusion card and the node
 * detail drawer. The AI conclusion is rendered first and in full: it is the
 * published conclusion, not a preview, so nothing here may shorten it.
 * Audit identifiers stay inside a collapsed details element.
 */
/**
 * 「重新生成」点下去之后的一句结果：成功、被拒的具名原因、或仍在跑。
 *
 * `tone: 'error'` 只给读者**要去做点什么**的那几档（没有模型、证据建不出来）；「已经有最新分析」
 * 与「服务正在启动」是事实，不是错误，别用报警的样子喊。
 */
export type AnalysisRegenerateNotice = Readonly<{ tone: 'info' | 'error'; message: string }>

export function AnalysisConclusionDetail({ detail, text, onRegenerate, regenerating = false, regenerateNotice }: Readonly<{
  detail: MarketAnalysisTimelineDetail & { summary: NonNullable<MarketAnalysisTimelineDetail['summary']> }
  text: AnalysisDetailText
  /** 「重新生成」：同一事件组再跑一次（由宿主接到既有入口上）。 */
  onRegenerate?: () => void
  /** 这一次重跑还在路上：按钮自己转圈并停用，读者看得见点什么了。 */
  regenerating?: boolean
  /** 上一次点击的结果（成功／具名拒绝／仍在跑）；`undefined` 表示还没点过。 */
  regenerateNotice?: AnalysisRegenerateNotice
}>): React.ReactElement {
  const formatTime = useShellTimeFormat()
  const resolveProductText = useProductTextKey()
  const uiLanguage = useShellLanguage()
  const summary = detail.summary
  const locale = text.readableLocale ?? 'zh-CN'
  /**
   * 正文的生成语言与当前界面语言不一致时，标一句**事实**。
   *
   * 旧记录没有这个字段：不标注、不猜、不写「语言未知」——那就是噪声。语言一致时也不标注。
   */
  // 分类只看运行行自己的 `moduleId`：历史行没有它，就是「来源未知」，不按键反推。
  const triggerOrigin = triggerOriginOf({ triggerKey: detail.run.triggerKey, moduleId: detail.run.moduleId ?? null })
  /** 这一行要写的干支名按**徽记键**取：与时间轴、卡片同一处判据（`analysisPosterBadgeKeyFor`）。 */
  const runBadge = analysisPosterBadgeForRun({ moduleId: detail.run.moduleId ?? null, triggerKey: detail.run.triggerKey })
  /**
   * 盘口四段（用户 2026-12-06 21:3x）：记录里有 `sessionNarrative` 就按四段显示，
   * 没有的旧记录**照旧显示六块**——历史不回改、不报错。
   */
  const sessionNarrative = detail.summary.sessionNarrative
  /** 正文为空就写缺口句：**留标题、正文不空**（缺段不许出现空标题）。 */
  const bodyOf = (value: string | undefined): string =>
    value === undefined || value.trim() === '' ? text.sessionNarrative.missing : value.trim()
  /**
   * 发布解读那档的四个标题；盘口那档用 sessionNarrative 那套。
   * 平静日短版（用户 2026-12-08）只印两段，且用短版自己的标题。
   */
  const sessionQuiet = sessionNarrative?.quiet === true
  const sessionTitles = sessionNarrativeTitlesOf(sessionNarrative?.kind, text, sessionQuiet)
  const sessionSection = (id: string, title: string, value: string | undefined): React.ReactElement =>
    <DetailGroup id={id} title={title} text={text} resolveText={resolveProductText}>
      {/* 小标题已经说过的话，正文不许再说一遍（2026-12-07 真机：「谁在一起动 谁在一起动…」）。 */}
      <p className="mi-analysis-timeline__caveat">{bodyOf(value === undefined ? undefined : withoutRepeatedLeadingTitle(value, title))}</p>
    </DetailGroup>
  /**
   * 那一行小字：复盘写「本次为复盘 · 首份 …」，首份写触发来源。
   *
   * 复盘与首份是同一次触发（`triggerKey` 一样），照旧印触发来源就会两屏一模一样，读者看不出
   * 自己在看第二份。首份时刻由服务端算好带来；没带就只写「本次为复盘」，不编时间。
   */
  /**
   * 判据一句话：只念记录里真实存在的数字（`triggerBasisOf` 负责挑，这里只排版）。
   *
   * 记录里没有证据时整段写「这次没记录触发依据」——老记录、定时盘口、读者重跑都落在这一支；
   * 阈值只在记录里带了才追加，绝不在展示时读今天的常量。
   */
  /** 纯数值：模板自己带语境（「超过 … 阈值」），占位里再带一次标签就念两遍。 */
  const numberText = (reading: TriggerBasisReading): string =>
    `${reading.value.toLocaleString(locale, { maximumFractionDigits: 4 })}${reading.percent ? '%' : ''}`
  const readingText = (reading: TriggerBasisReading): string => `${reading.label} ${numberText(reading)}`
  const basis = detail.run.triggerEvidence === undefined ? undefined : triggerBasisOf({
    evidence: detail.run.triggerEvidence,
    ruleName: (ruleId) => text.triggerOrigin.rule[ruleId],
    valueName: (key) => text.triggerOrigin.value[key],
    ruleUnnamed: text.triggerOrigin.ruleUnnamed
  })
  const basisText = basis === undefined
    ? text.triggerOrigin.basisMissing
    : [
      basis.rule,
      ...basis.readings.map(readingText),
      // 占位只传纯数字：模板是「超过 {threshold} 阈值」，标签由模板给。
      ...(basis.threshold === undefined ? [] : [text.triggerOrigin.thresholdOver.replace('{threshold}', numberText(basis.threshold))])
    ].join('，')
  // 数据来源从正文上方搬进「触发来源」那一行行尾的 ⓘ（2026-12-02 Chief 定）：不再铺成一行，
  // 但它仍是冻结快照里的事实——模型不写、界面不编。`undefined`（历史记录没有这份投影）就整颗不出现，
  // 不画一个空浮层。
  const dataSources = detail.run.dataSources
  const phaseLine = detail.run.analysisPhase === 'review'
    ? `${text.triggerOrigin.review.label}${detail.run.initialRunCompletedAt === undefined ? '' : `${text.triggerOrigin.separator}${text.triggerOrigin.review.firstPrefix} ${formatTime(detail.run.initialRunCompletedAt, 'minute')}`}`
    : triggerOrigin === undefined
      ? undefined
      : triggerOrigin.category === 'unknown'
        // 分类认不出时也不能把依据吞掉：读者至少要看得出是哪个规则、什么读数。
        ? `${text.triggerOrigin.unknown}${text.triggerOrigin.separator}${basisText}`
        // 干支名与时间轴、卡片同一枚徽记键（用户 2026-12-02：徽记要有名字，三处同形）。
        : `${text.triggerOrigin.label}${runBadge === undefined ? '' : `${text.triggerOrigin.zodiac[runBadge.key]}${text.triggerOrigin.separator}`}${text.triggerOrigin.category[triggerOrigin.category]}${triggerOrigin.detail === undefined ? '' : `${text.triggerOrigin.separator}${text.triggerOrigin.detail[triggerOrigin.detail]}`}${text.triggerOrigin.separator}${basisText}`
  const languageNote = conclusionLanguageNote(text, summary.proseLanguage, uiLanguage,
    language => displayLanguageName(language, uiLanguage))
  // Two contract generations: a structured conclusion (current) or the legacy labelled paragraph,
  // read through the same projection the at-a-glance card uses.
  const { direction, blocks } = readConclusion(summary, conclusionReadableNames, locale)
  const localizedBlocks = blocks.map(block => ({ ...block, text: localizeAnalysisMagnitudeUnits(block.text, locale) }))
  // 只有「结论本身」不折叠：其余按块拆进折叠组（用户 2026-11-27）。legacy 与结构化两代都走这里，
  // 所以旧记录照样落进对应的组，而不是只剩一条正文。
  const textBlocks = localizedBlocks.filter(block => block.kind === 'text')
  const premiseBlocks = localizedBlocks.filter(block => block.kind === 'condition')
  const causalChainBlocks = localizedBlocks.filter(block => block.kind === 'causal-chain')
  const macroBlocks = localizedBlocks.filter(block => block.kind === 'macro')
  const evidenceBlocks = localizedBlocks.filter(block => block.kind === 'evidence')
  const gapBlocks = localizedBlocks.filter(block => block.kind === 'data-gap')
  const changeBlocks = localizedBlocks.filter(block => block.kind === 'change')
  const evidenceItems = detail.summary.knownFacts.length + detail.summary.transmissionHypotheses.length +
    detail.summary.marketReaction.length + detail.summary.supportingEvidence.length +
    detail.summary.counterEvidence.length + macroBlocks.length + evidenceBlocks.length
  return <div className="mi-analysis-timeline__detail-content">
    <section className="mi-analysis-timeline__conclusion" data-direction={direction ?? 'none'}
      style={direction ? { '--mi-conclusion-direction': `var(${analysisConclusionDirectionPolicy.colorTokens[direction]})` } as React.CSSProperties : undefined}>
      <header className="mi-analysis-conclusion__head">
        {/* ⓘ 是标题行的一部分（用户 2026-11-20 点名：别掉到标题下面一行）：作为 header 的
            第一个子元素排在标题前面，整行 nowrap，标题过长时自己省略。 */}
        {languageNote === undefined ? null : <Popover
          content={<p>{languageNote}</p>}
          trigger={(triggerProps) => <IconButton
            {...triggerProps}
            ariaLabelKey={analysisConclusionLanguageNoteKey}
            icon={Info}
            resolveText={resolveProductText}
            size="sm"
            variant="plain" />}
        />}
        <p className="mi-analysis-timeline__section-label" title={text.conclusion}>{text.conclusion}</p>
        {/* 「重新生成」是这一屏自己的动作，落在标题行末尾（用户 2026-11-27：放到右上角）。标题行
            现在还没有两端对齐的样式，挪进来先靠标题那格 `flex: 1 1 auto` 把它推到行尾；CSS 回来后
            再用 `margin-left: auto` 对齐。结构归属按用户的话为准：它属于标题行，不属于正文。 */}
        {onRegenerate === undefined ? null : <Button className="text-action" disabled={regenerating} loading={regenerating}
          onClick={onRegenerate} size="small" type="text">{text.regenerateConclusion}</Button>}
      </header>
      {/* 点了之后的结果就贴在这下面：控制在标题行，回答也在标题行下面，读者不用去别处找。
          句子来自时间轴那一组（同一原因同一句话），这一屏只新增「正在重跑」「已出新的一条」两句。 */}
      {regenerateNotice === undefined ? null : <p className="mi-analysis-conclusion__trigger" data-role="regenerate-notice"
        role={regenerateNotice.tone === 'error' ? 'alert' : 'status'}>{regenerateNotice.message}</p>}
      {/* 因为什么触发（用户 2026-11-27）：标题行下面、结论句上面，一行小字。它是一句事实、
          不是控件——不折叠、不可点，也不带箭头。老记录没带触发键时整行不出现。 */}
      {phaseLine === undefined ? null : <p className="mi-analysis-conclusion__trigger" data-role="trigger-origin">
        {phaseLine}
        {dataSources === undefined ? null : <Popover
          content={<div className="mi-analysis-conclusion__data-sources" data-role="data-sources">
            {dataSources.length === 0
              ? <p>{text.triggerOrigin.dataSourcesEmpty}</p>
              : <ul>{dataSources.map((source) => <li key={source.sourceId}>
                {/* 没登记过的源照原样显示 id，并在后面就地说清——不静默丢，也不假造名字。 */}
                {source.registered ? source.label : `${source.label}${text.triggerOrigin.unregisteredSource}`}
              </li>)}</ul>}
          </div>}
          trigger={(triggerProps) => <IconButton
            {...triggerProps}
            ariaLabelKey={analysisConclusionDataSourcesKey}
            icon={Info}
            resolveText={resolveProductText}
            size="sm"
            variant="plain" />}
        />}
      </p>}
      <div className="mi-analysis-conclusion__body">
        {textBlocks.map((block, index) => <p className="mi-analysis-conclusion__text" key={`text-${index}`}>
          {/* 方向徽标跟着结论那句话走，小号、不抢视觉（用户 2026-11-27）；它不再是标题行里的一颗大药丸。 */}
          {index === 0 && direction
            ? <><span className="mi-analysis-conclusion__direction-inline" role="note" aria-label={`${text.conclusionDirection.label}：${text.conclusionDirection[direction]}`}>{text.conclusionDirection[direction]}</span>{' '}</>
            : null}
          {block.text}
        </p>)}
      </div>
      {/* 三档方向：三张卡并排，下面跟着当前那张的理由（用户 2026-11-27）。 */}
      {(detail.summary.directions ?? []).length > 0 ? <AnalysisDirectionCards directions={detail.summary.directions!} text={text.directions} /> : null}
    </section>
    {/* 盘口档：四段人话，顺序与上屏顺序一致（过去 8 小时 → 后面 8 小时预期 → 原因 → 操作建议）。
        缺段时**留标题、正文写缺口句**，不留空标题；「建议」「避免」各占一行。 */}
    {sessionNarrative === undefined ? <>
    {/* 用户 2026-11-27：除结论本身，详情里其余全部默认收起；块标题只写名称与条数，空块不出现。 */}
    <DetailGroup id="premises" title={text.conclusionBlocks.condition ?? ''} count={premiseBlocks.length} text={text} resolveText={resolveProductText}>
      <ul className="mi-analysis-timeline__claims">
        {premiseBlocks.map((premise, index) => <li key={`premise-${index}`}>{premise.text}</li>)}
      </ul>
    </DetailGroup>
    <DetailGroup id="causal-chain" title={text.conclusionBlocks['causal-chain'] ?? ''} text={text} resolveText={resolveProductText}>
      {causalChainBlocks.map((block, index) => <p className="mi-analysis-timeline__caveat" key={`causal-${index}`}>{block.text}</p>)}
    </DetailGroup>
    <DetailGroup id="evidence" title={text.evidenceAndReasoning} count={evidenceItems} text={text} resolveText={resolveProductText}>
      <ClaimSection title={text.confirmedFacts} claims={detail.summary.knownFacts} locale={locale} />
      <ClaimSection title={text.transmission} claims={detail.summary.transmissionHypotheses} locale={locale} />
      <ClaimSection title={text.marketReaction} claims={detail.summary.marketReaction} empty={text.noMarketReaction} locale={locale} />
      <ClaimSection title={text.supportingEvidence} claims={detail.summary.supportingEvidence} locale={locale} />
      <ClaimSection title={text.counterEvidence} claims={detail.summary.counterEvidence} locale={locale} />
      {macroBlocks.length > 0 ? <section className="mi-analysis-timeline__claims"><h3>{text.conclusionBlocks.macro}</h3>{macroBlocks.map((block, index) => <p className="mi-analysis-timeline__caveat" key={`macro-${index}`}>{block.text}</p>)}</section> : null}
      {evidenceBlocks.length > 0 ? <section className="mi-analysis-timeline__claims"><h3>{text.conclusionBlocks.evidence}</h3>{evidenceBlocks.map((block, index) => <p className="mi-analysis-timeline__caveat" key={`evidence-${index}`}>{block.text}</p>)}</section> : null}
    </DetailGroup>
    <DetailGroup id="data-gaps" title={text.conclusionBlocks['data-gap'] ?? ''} count={gapBlocks.length + detail.summary.dataCaveats.length} text={text} resolveText={resolveProductText}>
      {gapBlocks.length > 0 ? <ul className="mi-analysis-timeline__claims">{gapBlocks.map((gap, index) => <li key={`gap-${index}`}>{gap.text}</li>)}</ul> : null}
      {detail.summary.dataCaveats.length > 0 ? <section className="mi-analysis-timeline__claims"><h3>{text.dataCutoff}</h3>{detail.summary.dataCaveats.map(caveat => <p className="mi-analysis-timeline__caveat" key={caveat}>{localizeAnalysisMagnitudeUnits(caveat, locale)}</p>)}</section> : null}
    </DetailGroup>
    <DetailGroup id="change" title={text.conclusionBlocks.change ?? ''} text={text} resolveText={resolveProductText}>
      {changeBlocks.map((block, index) => <p className="mi-analysis-timeline__caveat" key={`change-${index}`}>{block.text}</p>)}
      <ChangeSection change={detail.run.change} text={text} />
    </DetailGroup>
    <DetailGroup id="scenarios" title={text.scenariosAndWatch} count={(detail.summary.scenarios?.length ?? 0) + detail.predictions.length + detail.summary.nextCatalysts.length} text={text} resolveText={resolveProductText}>
      {(detail.summary.scenarios ?? []).length > 0 ? <section className="mi-analysis-timeline__claims"><h3>{text.scenarios}</h3>{(detail.summary.scenarios ?? []).map((scenario, index) => <div className="mi-analysis-timeline__prediction" key={`scenario-${index}`}><div><strong>{scenario.asset} · {text.scenarioHorizons[scenario.horizon] ?? text.unknownScenarioHorizon}</strong></div><p>{localizeAnalysisMagnitudeUnits(scenario.baseCase, locale)}</p><p>{text.conditions}：{scenario.conditions.map(condition => localizeAnalysisMagnitudeUnits(condition, locale)).join('；')}</p><p>{text.invalidation}：{localizeAnalysisMagnitudeUnits(scenario.invalidation, locale)}</p></div>)}</section> : null}
      {detail.predictions.length > 0 ? <section className="mi-analysis-timeline__claims"><h3>{text.prediction}</h3>{detail.predictions.map((prediction) => <div className="mi-analysis-timeline__prediction" key={prediction.id}><div><strong>{prediction.asset} · {localizeAnalysisMagnitudeUnits(prediction.baseCase, locale)}</strong><StatusPill labelKey={ANALYSIS_STATUS_KEY[prediction.status]} resolveText={resolveProductText} tone={ANALYSIS_STATUS_TONE[prediction.status]} /></div><p>{text.conditions}：{prediction.conditions.map(condition => localizeAnalysisMagnitudeUnits(condition, locale)).join('；')}</p><p>{text.invalidation}：{localizeAnalysisMagnitudeUnits(prediction.invalidation, locale)}</p><small>{text.verificationDue}：{formatTime(prediction.verificationDueAt, 'second')}</small></div>)}</section> : null}
      <ClaimSection title={text.catalysts} claims={detail.summary.nextCatalysts} locale={locale} />
    </DetailGroup>
    </> : <>
      {/* 顺序：盘口那档是 过去 → 预期 → 原因（读者读的顺序）；发布解读那档是
          这场发布 → 关键变量 → 传导与定价（理解一场发布的顺序）。 */}
      {sessionSection('session-past', sessionTitles.previous, sessionNarrative.previous)}
      {sessionQuiet
        // 短版三段：结论 → 论证 → 预期判断（观察点并入第三段）；不印动作两行。
        ? <>
          {sessionSection('session-cause', sessionTitles.judgement, sessionNarrative.judgement)}
          {sessionSection('session-expectation', sessionTitles.expectation, sessionNarrative.expectation)}
        </>
        : sessionNarrative.kind === 'calendar-event' || sessionNarrative.kind === 'market-state'
          || sessionNarrative.kind === 'fear-greed' || sessionNarrative.kind === 'positioning'
          ? <>
            {sessionSection('session-cause', sessionTitles.judgement, sessionNarrative.judgement)}
            {sessionSection('session-expectation', sessionTitles.expectation, sessionNarrative.expectation)}
          </>
          : <>
            {sessionSection('session-expectation', sessionTitles.expectation, sessionNarrative.expectation)}
            {sessionSection('session-cause', sessionTitles.judgement, sessionNarrative.judgement)}
          </>}
      {sessionQuiet ? null : (
        <DetailGroup id="session-plan" title={sessionTitles.plan} text={text} resolveText={resolveProductText}>
          <p className="mi-analysis-timeline__caveat" data-session-line="suggested">{text.sessionNarrative.suggested}{bodyOf(detail.summary.sessionPlan?.suggested)}</p>
          <p className="mi-analysis-timeline__caveat" data-session-line="avoid">{text.sessionNarrative.avoid}{bodyOf(detail.summary.sessionPlan?.avoid)}</p>
        </DetailGroup>
      )}
    </>}
    <footer className="mi-analysis-timeline__data-cutoff">
      <div>{text.dataCutoffLabel}：<time>{formatTime(detail.run.dataCutoff, 'second')}</time></div>
      {/* 判断 ≠ 操作建议：这行常驻页脚，不进折叠块（用户 2026-11-27：和数据截止并列小字）。 */}
      <div>{text.notInvestmentAdvice}</div>
    </footer>
    <details className="mi-analysis-timeline__audit"><summary>{text.auditInfo}</summary><dl><div><dt>{text.eventGroup}</dt><dd>{detail.run.eventGroupId}</dd></div><div><dt>{text.analysisRun}</dt><dd>{detail.run.id}</dd></div><div><dt>{text.summaryVersion}</dt><dd>{detail.summary.version}</dd></div><div><dt>{text.evidenceCount}</dt><dd>{detail.run.evidenceCount}</dd></div><div><dt>{text.asOf}</dt><dd>{formatTime(detail.run.asOf, 'second')}</dd></div><div><dt>{text.dataCutoff}</dt><dd>{formatTime(detail.run.dataCutoff, 'second')}</dd></div></dl></details>
  </div>
}

/**
 * 一块默认收起的详情分组。
 *
 * 空块不显示（`count <= 0`）：数据缺口 0 条时整块不出现，而不是留一个「数据缺口 · 0 条」的头行。
 * 展开区不设自滚上限（`maxBodyHeight={null}`）：抽屉本身就是滚动容器，再套一条内层滚动条，
 * 读者要在同一个小面板里追两条滚动位置。
 */
function DetailGroup({ id, title, count, text, resolveText, children }: Readonly<{
  id: string
  title: string
  /** 条目型块给条数；叙述型块（因果链、本次变化）不给，标题上就不出现「· N 条」。 */
  count?: number
  text: AnalysisDetailText
  resolveText: (key: string) => string
  children: React.ReactNode
}>): React.ReactElement | null {
  if ((count !== undefined && count <= 0) || title.length === 0) return null
  const metaText = count === undefined ? undefined : text.sectionCount.replace('{count}', String(count))
  return <section className="mi-analysis-detail-group" data-analysis-group={id}>
    {metaText === undefined
      ? <CollapsibleGroup titleText={title} resolveText={resolveText} maxBodyHeight={null}>{children}</CollapsibleGroup>
      : <CollapsibleGroup titleText={title} metaText={metaText} resolveText={resolveText} maxBodyHeight={null}>{children}</CollapsibleGroup>}
  </section>
}

function ClaimSection({ title, claims, empty, locale }: Readonly<{ title: string; claims: readonly Readonly<{ statement: string }>[]; empty?: string; locale: MarketAnalysisReadableLocale }>): React.ReactElement | null {
  if (!claims.length && !empty) return null
  return <section className="mi-analysis-timeline__claims"><h3>{title}</h3>{claims.length ? <ul>{claims.map((claim, index) => <li key={`${claim.statement}-${index}`}>{localizeAnalysisMagnitudeUnits(claim.statement, locale)}</li>)}</ul> : <p className="mi-analysis-timeline__state">{empty}</p>}</section>
}

/**
 * Renders the frozen change record as readable rows.
 *
 * The stored record is a machine encoding, so it is never printed directly: each
 * row names the subject, the metric and both values with their units.
 */
function ChangeSection({ change, text }: Readonly<{ change: MarketAnalysisTimelineDetail['run']['change']; text: AnalysisDetailText }>): React.ReactElement {
  const entries = change ? formatChangeEntries(change, text.readableNames, text.readableLocale ?? 'zh-CN') : []
  // Only real value changes deserve a row. Observations entering and leaving the provider's
  // window are set churn, and listing them buried the two or three numbers that moved.
  const moved = entries.filter(entry => entry.kind === 'changed')
  const arrived = entries.filter(entry => entry.kind === 'added').length
  const left = entries.filter(entry => entry.kind === 'removed').length
  const structural = [...(change ? describeStructural(change, text) : []),
    ...(arrived > 0 ? [`${text.changeObservationsAdded} ${arrived}`] : []),
    ...(left > 0 ? [`${text.changeObservationsRemoved} ${left}`] : [])]
  const hasChange = moved.length > 0 || structural.length > 0
  // 标题归折叠组「本次变化」，这里只放内容：再加一个 h3 就是同一个标题出现两次。
  return <section className="mi-analysis-timeline__change" data-analysis-change={hasChange ? 'changed' : 'none'} data-change-facts={moved.length}>
    {!change || !hasChange ? <p>{text.noChange}</p> : null}
    {moved.length > 0 ? <>
      <p className="mi-analysis-timeline__section-label">{text.changeFacts}</p>
      <ul className="mi-analysis-change__list">
        {groupByDomain(moved).map(group => <li key={group.domainLabel} className="mi-analysis-change__group">
          <span className="mi-analysis-change__domain">{group.domainLabel}</span>
          <ul>
            {group.entries.map(entry => <li key={entry.key} className="mi-analysis-change__row" data-change-kind={entry.kind}>
              <span className="mi-analysis-change__label">{entry.label}</span>
              {/* `removed` carries only the value that left, `added` only the value that
                  arrived; only `changed` shows both sides of one fact. */}
              <span className="mi-analysis-change__previous">{entry.kind === 'added' ? '' : `−${entry.previous ?? ''}`}</span>
              <span className="mi-analysis-change__current">{entry.kind === 'removed' ? '' : entry.current ?? text.noChange}</span>
            </li>)}
          </ul>
        </li>)}
      </ul>
    </> : null}
    {structural.length > 0 ? <p className="mi-analysis-timeline__state">{text.changeStructural}：{structural.join('；')}</p> : null}
  </section>
}

function groupByDomain(entries: readonly MarketAnalysisChangeEntry[]): readonly { domainLabel: string; entries: readonly MarketAnalysisChangeEntry[] }[] {
  const groups: { domainLabel: string; entries: MarketAnalysisChangeEntry[] }[] = []
  for (const entry of entries) {
    const existing = groups.find(group => group.domainLabel === entry.domainLabel)
    if (existing) existing.entries.push(entry)
    else groups.push({ domainLabel: entry.domainLabel, entries: [entry] })
  }
  return groups
}

/** Domain, caveat and evidence movement, which has no value pair to show. */
function describeStructural(change: NonNullable<MarketAnalysisTimelineDetail['run']['change']>, text: AnalysisDetailText): readonly string[] {
  const parts: string[] = []
  if (change.missingDomainsAdded.length > 0) parts.push(`${text.changeDomainAdded} ${change.missingDomainsAdded.join('、')}`)
  if (change.missingDomainsRemoved.length > 0) parts.push(`${text.changeDomainRemoved} ${change.missingDomainsRemoved.join('、')}`)
  if (change.caveatsAdded > 0) parts.push(`${text.changeCaveatAdded} ${change.caveatsAdded}`)
  if (change.caveatsRemoved > 0) parts.push(`${text.changeCaveatRemoved} ${change.caveatsRemoved}`)
  if (change.evidenceRefsAdded > 0) parts.push(`${text.changeEvidenceAdded} ${change.evidenceRefsAdded}`)
  if (change.evidenceRefsRemoved > 0) parts.push(`${text.changeEvidenceRemoved} ${change.evidenceRefsRemoved}`)
  return parts
}

/**
 * 生成语言的名字，按读者当前界面语言书写（「英语」/「English」）。
 *
 * 语言名是数据，不是文案：句子在文案表里，这里只填那一个词。取不到时退回语言码本身。
 */
function displayLanguageName(language: string, uiLanguage: string): string {
  try {
    return new Intl.DisplayNames([uiLanguage], { type: 'language' }).of(language.split('-')[0]!) ?? language
  } catch {
    return language
  }
}
