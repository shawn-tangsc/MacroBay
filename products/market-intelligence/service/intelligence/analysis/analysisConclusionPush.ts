import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import type { AnalysisConclusionDirection } from '../../../contracts/marketAnalysisContracts'
import type { TriggerOriginCategory } from '../../../contracts/analysisTriggerOrigin'
import { analysisTriggerSourcePolicy } from './analysisTriggerSourcePolicy'
// 额度判据（含观察期旁路）在 `analysisConclusionPushQuota`：那份文件只做这一件事。
export { analysisConclusionPushesPhone } from './analysisConclusionPushQuota'
import { composeNarrativePushBody, composePlanLines, type NarrativePushInput } from './analysisConclusionPushNarrativeBody'
import { firstClause, firstSentenceEnd } from './analysisConclusionText'

/**
 * AI 分析结论推送（N12）的**判定层**：只回答"这一条要不要推、推给谁、句子写成什么"。
 *
 * 它不提交、不读库、不判平台开关：提交点只有一个（`analysisOrchestrator` 写入记录之后），
 * 触发面只有信号唤起的那一次，句子与去重键都在这里一次算清——散到调用点就会出现两种说法。
 *
 * 三条写死的口径（`02` 通知表 N12）：
 * - **同向不推手机**：信号方向与结论方向相同 → 只进中心；反向、或结论引用了信号没带的事实才算"新信息"。
 * - **正文只有两样**：结论句（＋半句理由）与**末尾的方向词**（用【】包起来，2026-12-01 起）。
 *   证据条数不再进正文——
 *   读者要的是「哪条线叫我、这次偏哪边」，不是这次引了几条证据（用户 2026-12-01）。
 * - **句子只有一句**：中文 ≤40 字 / 英文 ≤90 字符；超了**截到句末**，绝不截半句。
 *   方向词在截断之后追加，不算进这 40/90 的额度。
 */
export const analysisConclusionPushPolicy = Object.freeze({
  version: 'analysisConclusionPush.v1',
  /**
   * 去重键：**同一触发键 + 同一截止时刻**一条；**不用 runId**（同一份证据重跑会换）。
   *
   * 变量名必须与事件声明逐字一致（`product.manifest.ts` 的 `dedupeKeyTemplate`）：两处各叫一个名字时，
   * 占位符展不开，整条提交会被平台判成 `missing-dedupe-key` 拒收——2026-11-11 手动与自动两条路
   * 一起哑掉就是这个（当时这里写 `{bucket}`、声明写 `{triggerKey}`）。
   *
   * 键里有**截止时刻**：同一条触发键在不同快照上仍是不同的结论，按天并成一条会漏掉当天的第二件事。
   */
  dedupeKeyTemplate: 'analysis:{triggerKey}:{cutoff}',
  /**
   * 同一个桶（原因码 + 事件组）每天 30 条——**与 `moduleDailyLimit` 同值**（A6，2026-12-02 签）。
   *
   * 2026-12-02 用户「手机一条自动推送都没收到」的根因就是这里：市场状态那条规则在同一天里
   * 反复触发、**共用同一个事件组**，桶只有一个，`1` 意味着当天第一条之后全都被收窄到中心。
   * 每一次触发读的是**新快照**，按天并成一条等于把后面几条吞掉。
   * 真正重复的仍由去重键 `analysis:{triggerKey}:{cutoff}` 挡住——同一触发键 + 同一截止时刻才是同一件事。
   *
   * **棘轮**：撞到 30 说明模块闸在跑飞（真发疯），修闸、不许抬限。
   */
  /** 同一个桶（原因码 + 事件组）每天 30 条——**与 `moduleDailyLimit` 同值**（A6，2026-12-02 签）。
   *
   * 2026-12-02 用户「手机一条自动推送都没收到」的根因就是这里：市场状态那条规则在同一天里
   * 反复触发、**共用同一个事件组**，桶只有一个，`1` 意味着当天第一条之后全都被收窄到中心。
   * 每一次触发读的是**新快照**，按天并成一条等于把后面几条吞掉。
   * 真正重复的仍由去重键 `analysis:{triggerKey}:{cutoff}` 挡住——同一触发键 + 同一截止时刻才是同一件事。
   */
  perBucketDailyLimit: 30,
  /**
   * **观测**阈值：某条线一天推过这么多条就记一次「你该看一眼」（用户 2026-12-09 点头「只告警不拦截」）。
   *
   * 它与额度是两件事，**别把它当额度加回去**：撤掉的是频道的日额度，这条只负责在投递**之后**
   * 记一笔（`mi.push.volume-anomaly`），不判断、不挡、不收窄任何一条推送。一天每模块最多记一条。
   */
  volumeAnomalyThreshold: 40,
  /**
   * 等提交结果的上限（生产者侧）。
   *
   * 2026-12-01 的现场：通知运行时那条**唯一串行队列**卡在一次没返回的提交上，之后所有提交都排在
   * 它后面等不到执行——没有记录、没有报错、生产者一直 await。所以生产者这一侧必须有上限：
   * 到点就记一条 `MI_ANALYSIS_CONCLUSION_PUSH_FAILED`（reason=timeout）然后放行，
   * 不许把发布流程挂在通知上。超时**不代表没发**，只代表这次等不到回执。
   */
  notifyTimeoutMs: 15_000,
  /**
   * 成品句子里的标题与理由：这条通知的正文是运行时拼的（结论句），所以标题/理由也随成品一起给。
   * 与通知文案表里那两行**同字**——表里那两行只服务没有成品的老记录，两处一起改。
   */
  /**
   * 标题：**按这次运行的来源取**（用户 2026-12-01：手机上分不清这条是哪条线叫他看的）。
   * 十一档与 `productText.triggerOrigin.category` **同字**——服务层拿不到渲染层 i18n，照 `renderedCopy`
   * 的现成做法留一份同字副本，`analysisTriggerOriginCopy.test.ts` 逐条对齐，任一侧改了没跟上就红。
   * 认不出写「来源未知」，不猜。
   */
  renderedCopy: Object.freeze({
    'zh-CN': {
      titleByCategory: Object.freeze({
        marketStatus: '市场状态', keySentiment: '重点舆情', treasuryYield: '美债利率', fearGreed: '恐惧贪婪',
        // ETF 与资金面是两条线，标题也不许同名（2026-12-03）。
        marketFlows: '市场资金流', funds: '资金面', dailyBriefing: '日报', perpetualPosition: '永续持仓', ratePath: '利率路径', macroRelease: '宏观发布', macroReading: '宏观解读', macroDaily: '每日宏观',
        scheduledOpen: '定时盘口', readerRerun: '读者重跑', unknown: '来源未知'
      }) as Readonly<Record<TriggerOriginCategory, string>>,
      separator: ' · ',
      // 2026-12-13 用户：不要告诉读者他订阅了什么。平台要求成品句子三段齐（reason 空串会被
      // `copy-missing` 拒收），所以这里只写一句「这条提醒从哪来」；中英与桌面文案表逐字相同，
      // 由 `analysisConclusionReasonCopy.test.ts` 守着，任一处改了没跟上就红。
      reason: '这条提醒来自你正在等的这次分析。'
    },
    'en-US': {
      titleByCategory: Object.freeze({
        marketStatus: 'Market state', keySentiment: 'Key sentiment', treasuryYield: 'Treasury yields', fearGreed: 'Fear and greed',
        marketFlows: 'Market flows', funds: 'Fund flows', dailyBriefing: 'Daily brief', perpetualPosition: 'Perpetual positions', ratePath: 'Rate path', macroRelease: 'Macro release', macroReading: 'Macro reading', macroDaily: 'Daily macro', scheduledOpen: 'Session open', readerRerun: 'Reader re-run', unknown: 'Unknown source'
      }) as Readonly<Record<TriggerOriginCategory, string>>,
      separator: ' · ',
      reason: 'This notice comes from the analysis you were waiting for.'
    }
  }),
  /**
   * 正文末尾的方向词，**中文与英文各一份**。
   *
   * 「可见文案零字面量」与「两处同字」在这里撞上：服务层拿不到渲染层的 i18n 表，
   * 所以照 `renderedCopy` 的现成做法——服务层留一份同字副本，并说清是哪两处：
   * - 中文取自 `desktop/pages/intelligence/analysisConclusionDirectionPolicy.markers`
   *   （它本身与 `marketAnalysisValidationPolicy.directionTerms` 有逐步比对守卫）；
   * - 英文取自 `productText[language].pages.intelligence.portal.analysisWorkspace.conclusionDirection`。
   * `analysisConclusionPush.test.ts` 有一条守卫把这三处逐字对上，任一处改了而别处没改就红。
   *
   * `undecided` / `mixed` 落「暂不判断」「信号冲突」，**绝不写成「震荡」**：前者是「这次没给方向」，
   * 写成震荡就是替模型造了一个它没说过的判断。
   */
  conclusionDirectionTerms: Object.freeze({
    'zh-CN': Object.freeze({ bullish: '偏多', bearish: '偏空', range: '震荡', undecided: '暂不判断', mixed: '信号冲突' }),
    'en-US': Object.freeze({ bullish: 'Bullish', bearish: 'Bearish', range: 'Range-bound', undecided: 'No call yet', mixed: 'Conflicting signals' })
  }) as Readonly<Record<'zh-CN' | 'en-US', Readonly<Record<AnalysisConclusionDirection, string>>>>,
  /** 结论方向里这五个是"有方向"的取值，其余按"没表态"处理。 */
  directionKeys: ['bullish', 'bearish', 'range', 'undecided', 'mixed'] as readonly AnalysisConclusionDirection[],
  /**
   * 哪些**原因码**算「这次分析是达到门槛才跑的」——自动结论推送的入口只读这一处。
   *
   * 判据不读触发键：键记的是阶段（初次 = `macro.actual.first-confirmed`、复盘 =
   * `market-reaction.15m`），消息面达门槛的运行也长着宏观的样子，按前缀判会把它们全漏掉
   * （2026-11-09 用户报「分析结论不推手机」的根因）。原因码才说"为什么跑"。
   *
   * 不进这里的：`manual-request`（读者手动，走发送按钮）、以及各种 `skipped` 原因。
   *
   * **`restart-initial-compensated` / `restart-review-compensated` 已经不在这张表、也不在下面那张
   * 「不推」表里了**（2026-12-01 按死码规矩删净）：写这两个码的是 `45d390647` 删掉的条目触发补跑，
   * 生产代码零写入点。删之前证过历史行不会被翻成「可推」——`analysisConclusionPushEligible` 是
   * **正向白名单**，码在这里就推、不在这里一律不推；账本行没了（`triggerReasonOf` 读不到）时回落到
   * 触发键，而那批历史行的键是 `macro.actual.first-confirmed` / `market-reaction.15m`，都不匹配
   * `signal.<模块>.<规则>`。两条分支都 fail closed，用例在 `analysisConclusionPush.test.ts` 与
   * `analysisOrchestrator.test.ts` 各钉一遍。
   */
  thresholdReasonCodes: [
    // 2026-12-01 清掉三条死码 `severity-confirmed` / `medium-score-confirmed` /
    // `market-reaction-confirmed`：前两条（连同第三条）在生产代码里除这张表外零写入点，
    // 账本近 30 天 0 条（`severity-confirmed` 那 85 行全是 11-26 之前的 `macro.actual.first-confirmed`，
    // 写它的是 11-27 删掉的条目路径）。留着它们，这张表就永远是绿的、也永远推不出东西。
    'provider-surprise-confirmed',
    'signal-high-triggered',
    'signal-medium-triggered',
    /**
     * 市场状态的四条规则：与上面两个同样是「达门槛」，只是句子不同。漏掉任何一个，那条规则的
     * 分析照跑、账本正常、时间轴也对，**但永远不进结论推送，而且不报错**——这个判定按码判，
     * 不按触发键判（这个坑埋过两次，所以下面那张「不推」表与用例一起守着）。
     */
    'market-state-sharp-move',
    'market-state-range-break',
    'market-state-reading-flip',
    'market-state-no-match',
    /**
     * 周档（每周一次的环境判断；用户 2026-12-13 放行需求稿 183 与技术方案 184）。
     *
     * 它与上面四条同为「达门槛」，区别只在触发来源是 cron 作业而不是信号：判定按**原因码**走，
     * 所以漏登记的表现和那四条一模一样——分析照跑、账本正常、时间轴也对，**手机永远不响且不报错**
     * （184 把这一条列为本方案第一风险，这个坑埋过两次）。守卫在 `analysisConclusionPush.test.ts`
     * 的「周档真的进推送」那一条：删掉这一行，那条立刻红。
     */
    'market-state-weekly',
    /**
     * 定时盘口三条（2026-12-01 纳入）。**名字是查出来的，不是猜的**：
     * `analysisSignificancePolicy.ts` 的 `sessionSlot{Asia,Europe,Us}` 与账本里写的就是这三个串。
     * 它们以前不在任何一张表里，所以盘口分析照跑、时间轴有帖子、手机永远不响。
     */
    'session-slot-asia',
    'session-slot-europe',
    'session-slot-us'
  ] as readonly string[],
  /**
   * 明确**不进**结论推送的模块规则码，每条都要写理由。
   *
   * 存在的意义是让「决定不推」与「忘了决定」长得不一样：`queuedRuleReasonCodes` 里的码必须出现在
   * 这里或上面的 `thresholdReasonCodes` 里，否则用例红。
   *
   * **这张表只登记「还能发生」的码**：生产已经不再写的码留在这里，只会让「有决定」变成假象
   * （2026-12-01 那两条补跑码就是这么删掉的）。历史行不需要靠这张表变安静——判定读的是上面那张
   * 正向白名单，不读这张表。
   */
  excludedReasonCodes: [
    {
      code: 'manual-request',
      reason: '读者刚在界面上点的那一下：屏幕上已经有结果，再推一条手机是自说自话（手动发送另有入口）。'
    }
  ] as readonly Readonly<{ code: string; reason: string }>[]
})

/**
 * 这次运行要不要进结论推送的判定：**达到门槛**就进。
 *
 * 原因码优先（唯一口径在 `thresholdReasonCodes`）；没有判定行时（老运行、信号触发那条不走
 * 意义闸门）回落到信号键：`signal.<模块>.<规则>` 的键本身带着来源，是仅剩的可信事实。
 *
 * **两条分支都是 fail closed**，这是删掉历史码之后仍然安全的原因，别把它改成「不在排除表就推」：
 * 1. 有原因码 → 必须**在** `thresholdReasonCodes` 里才推。没登记的码（含账本里那批已经删掉写入点的
 *    `restart-*-compensated`）一律不推——`excludedReasonCodes` 只是给作者看的决定记录，判定不读它。
 * 2. 没有原因码 → 只认 `signal.<模块>.<规则>` 形状的键。补跑那批历史行的键是
 *    `macro.actual.first-confirmed` / `market-reaction.15m`，不是这个形状，所以同样不推。
 */
export function analysisConclusionPushEligible(input: Readonly<{ triggerKey: string; reasonCode?: string }>): boolean {
  if (input.reasonCode !== undefined && input.reasonCode.length > 0) {
    return analysisConclusionPushPolicy.thresholdReasonCodes.includes(input.reasonCode)
  }
  return analysisTriggerSourcePolicy.signalTriggerKeyPattern.test(input.triggerKey)
}

export type AnalysisPushLanguage = 'zh-CN' | 'en-US'

export type AnalysisConclusionPushInput = Readonly<{
  triggerKey: string
  cutoff: string
  /** 这一次的信号方向；没有信号（手动/定时）就没有这一项——调用方不应走到这里。 */
  signalDirection: 'bullish' | 'bearish'
  /**
   * 信号带的事实 id；`undefined` = 读不出来。读不出来就**不算**"新信息"——
   * 空数组会让每一条引用都像新事实，等于每次都能叫醒手机。
   */
  signalFactIds?: readonly string[]
  conclusion: Readonly<{ direction: AnalysisConclusionDirection; summary: string }>
  /** 结论引用的证据事实 id（至少一条；正文里的"证据 N 条"读它）。 */
  citedFactIds: readonly string[]
  /** 读者时区：日界按它算。 */
  timeZone: string
  /** 今天（读者时区）已经为这个触发键发过几条、模块一共发过几条。 */
  sentToday: Readonly<{ byBucket: number; module: number }>
  now: string
}>

export type AnalysisConclusionPushDecision = Readonly<{
  /** 平台要提交的那条请求的原料；`undefined` 表示这次不提交（连中心也不进）。 */
  request?: Omit<NotificationSubmitRequest, 'rendered' | 'dedupeVars'> & {
    /** `true` = 只进中心（同向、或配额用尽）。 */
    centerOnly: boolean
    /** 正文那句（两种语言各一份，平台按读者语言挑）。 */
    body: Readonly<Record<AnalysisPushLanguage, string>>
    /** 去重键的两个分量（桶 + 截止）：键字符串由平台按模板拼，调用点不自己拼。 */
    dedupeVars: Readonly<{ bucket: string; cutoff: string }>
  }
  /** 没提交时的原因，供日志与用例断言；`undefined` 表示提交了。 */
  skipped?: 'same-direction' | 'quota-day' | 'quota-module' | 'no-direction'
}>

/** 盘口推送正文的预算（用户 2026-12-06）：整条合计 ≤300 字。**不截断**，超了只记诊断。 */
export const sessionOpenPushBodyBudget = 300

/** 推送里的百分比个数（盘口档只允许少量作点缀；≥3 视为读数清单）。 */
export function percentCountOf(text: string): number {
  return (text.match(/\d+(?:\.\d+)?%/gu) ?? []).length
}

/** 两段动作的前缀（服务层同字副本，与文案表同字；守卫逐条对齐）。 */
function sessionPlanCopy(language: AnalysisPushLanguage, key: 'suggested' | 'avoid'): string {
  const copy = { 'zh-CN': { suggested: '建议：', avoid: '避免：' }, 'en-US': { suggested: 'Do: ', avoid: 'Avoid: ' } } as const
  return copy[language][key]
}

/** 正文语言：含中日韩字符按中文算，否则按英文算。只用来选方向词与排版。 */
export function bodyLanguageOf(text: string): AnalysisPushLanguage {
  return /[\u3400-\u9fff]/.test(text) ? 'zh-CN' : 'en-US'
}

/**
 * 正文：一句结论 + 半句理由 + 末尾的方向词（四段记录则交给 `composeNarrativePushBody`）。
 *
 * 理由只取结论之后的半句——不另写句子，也不把三段正文塞进来。证据条数**不进正文**
 * （2026-12-01 用户的取舍：手机上只有来源、结论与方向有用），方向词由调用方传进来，
 * 不在这里重判一次（`AnalysisConclusionNotice.conclusionDirection` 已经是那次运行的结果）。
 */
export function buildAnalysisConclusionBody(input: Readonly<{
  summary: string
  reason?: string
  direction: AnalysisConclusionDirection
  /** 盘口的两段动作（为空的那一行连标签一起省略）。 */
  sessionPlan?: Readonly<{ avoid: string; suggested: string }>
}> & NarrativePushInput): Readonly<{ text: string; language: AnalysisPushLanguage }> {
  const summary = input.summary.trim()
  const reason = (input.reason ?? '').trim()
  const half = reason.length === 0 ? '' : `，${firstClause(reason)}`
  const language = bodyLanguageOf(summary)
  // 2026-12-02 用户：「AI 返回多少，就推多少，不做代码层面的压缩」。
  // 正文＝校验通过的那段结论**逐字全文**（连理由那半句）：这里一个字符都不切、不加省略号。
  // 长度只由提示词约束（写不下是提示词的事，不是推送代码的事）；下面只做**排版**——
  // 按句末标点断成一行一句，末行放方向词。
  const body = `${summary}${half}`
  // 一句一行：按句末标点切开（标点留在句尾）；英文方向词不成行、也不加方括号。
  const lines = splitConclusionLines(body)
  const term = directionTerm(input.direction, language)
  // 一句一行对**中英都成立**（产品经理 2026-12-02 A5：排版与语言无关）；
  // 只有方括号按语言分支——中文 `【偏空】`，英文不加括号但**仍独立成行**。
  // 盘口：两段动作跟着结论走，各占一行（读数留在详情，推送只给「做什么/别做什么」）。
  // 两段动作：空的不印标签（用户 2026-12-08 真机：短版 `sessionPlan` 为空，推送印出两行空壳）。
  const planLines = composePlanLines(input.sessionPlan, language)
  const narrativeBody = composeNarrativePushBody({ language, term, narrativeSections: input.narrativeSections, trigger: input.trigger }) // 四段与时间轴同源
  if (narrativeBody !== undefined) return Object.freeze({ text: narrativeBody, language })
  // 方向不再进推送正文（用户 2026-12-13：polarity 只作内部标签，不进首行、殿行、推送、内容页）。
  // 只删这一行，不拿别的元素顶替；`term` 仍给四段那一版用，别的版式一个字不动。
  const text = [...lines, ...planLines].join('\n')
  // 盘口档预算诊断：不截断（超长改提示词），只落一条留痕供事后核。
  if (input.sessionPlan !== undefined) {
    const length = [...text].length
    const percents = percentCountOf(text)
    if (length > sessionOpenPushBodyBudget || percents >= 3) {
      console.log(JSON.stringify({
        marker: 'MI_ANALYSIS_PUSH_BODY_LONG', length, budget: sessionOpenPushBodyBudget, percents
      }))
    }
  }
  return Object.freeze({ text, language })
}

/**
 * 按句末标点把整段切成一行一句（标点留在句尾）。
 *
 * 只认句末：`。`、`！`、`？`、英文 `!`/`?`，以及英文 `.`（后接空白或结尾——数字里的小数点不算）。
 * 分号、逗号**不切**：那是句子内部，切开会读成半句。
 */
export function splitConclusionLines(text: string): readonly string[] {
  const trimmed = text.trim()
  if (trimmed.length === 0) return []
  const parts: string[] = []
  let cursor = 0
  for (const match of trimmed.matchAll(/[。！？!?]|\.(?=\s|$)/g)) {
    const end = (match.index ?? 0) + match[0].length
    parts.push(trimmed.slice(cursor, end))
    cursor = end
  }
  if (cursor < trimmed.length) parts.push(trimmed.slice(cursor))
  return parts.map(part => part.trim()).filter(part => part.length > 0)
}

/**
 * 首句长度（到第一个句末标点为止；没有句末标点时是整段长度）。给调用方记一条诊断用——
 * 超过 60 字的提示是「模型没遵守写法约束」，不是拒收理由：正文照全给，诊断只用来事后核。
 */
export function firstSentenceLengthOf(text: string): number {
  return firstSentenceEnd(text.trim()) ?? text.trim().length
}

/** 方向词：按正文语言取那一份；越档的值不许落到「震荡」，一律按「暂不判断」处理。 */
export function directionTerm(direction: AnalysisConclusionDirection, language: AnalysisPushLanguage): string {
  const terms = analysisConclusionPushPolicy.conclusionDirectionTerms[language]
  return terms[direction] ?? terms.undecided
}

/**
 * 推送标题开头的「徽记＋干支名」：**服务侧一份同字副本**（A7 附录 A 1019–1041）。
 *
 * 服务层拿不到渲染层文件，所以照 `renderedCopy` 的现成做法留副本；`analysisPosterBadges.ts`
 * 与 `productText.triggerOrigin.zodiac` 是另外两份，三条守卫在 `analysisConclusionPush.test.ts`：
 * 键集相等、emoji 逐枚相等、中文干支逐字相等、英文动物名逐字相等。任一处改而别处没跟上就红。
 *
 * 形状：`🐵 申猴 · 重点舆情`；英文只写动物名、不带干支：`🐵 Monkey · Key sentiment`。
 */
export const analysisConclusionPushBadges = Object.freeze({
  'market-state': { emoji: '🐭', zodiac: Object.freeze({ 'zh-CN': '子鼠', 'en-US': 'Rat' }) },
  'news-sentiment': { emoji: '🐵', zodiac: Object.freeze({ 'zh-CN': '申猴', 'en-US': 'Monkey' }) },
  // 日历发布解读自 2026-12-10 起归丑牛（用户 2026-12 定）：推送头像跟着作者走，
  // 署名与「回复这条推送落到谁」必须是同一只。
  'macro-calendar': { emoji: '🐂', zodiac: Object.freeze({ 'zh-CN': '丑牛', 'en-US': 'Ox' }) },
  // 并入资金面（未羊，用户 2026-12-05）：手机标题与时间轴同一枚头像。
  'etf-flows': { emoji: '🐐', zodiac: Object.freeze({ 'zh-CN': '未羊', 'en-US': 'Goat' }) },
  'open-interest': { emoji: '🐶', zodiac: Object.freeze({ 'zh-CN': '戌狗', 'en-US': 'Dog' }) },
  capital: { emoji: '🐐', zodiac: Object.freeze({ 'zh-CN': '未羊', 'en-US': 'Goat' }) },
  // 并入永续持仓（戌狗，用户 2026-12-05）。
  'funding-rate': { emoji: '🐶', zodiac: Object.freeze({ 'zh-CN': '戌狗', 'en-US': 'Dog' }) },
  'fear-greed': { emoji: '🐯', zodiac: Object.freeze({ 'zh-CN': '寅虎', 'en-US': 'Tiger' }) },
  // 美债利率并入宏观发布（辰龙，用户 2026-12-03）；猪空出来给日报。
  'ust-rates': { emoji: '🐉', zodiac: Object.freeze({ 'zh-CN': '辰龙', 'en-US': 'Dragon' }) },
  /** 日报不是分析运行，但它也要在时间轴上有一枚徽记；头像是卯兔（用户 2026-12-05：卯时出报）。 */
  dailyBriefing: { emoji: '🐰', zodiac: Object.freeze({ 'zh-CN': '卯兔', 'en-US': 'Rabbit' }) },
  // 定时盘口改配酉鸡（用户 2026-12-05：鸡报晓＝报时）；午马空出。
  scheduledOpen: { emoji: '🐔', zodiac: Object.freeze({ 'zh-CN': '酉鸡', 'en-US': 'Rooster' }) },
  // 读者重跑不占生肖（用户 2026-12-05）：头像跟被重跑的那条走，这里显式登记为空。
  readerRerun: { emoji: '', zodiac: Object.freeze({ 'zh-CN': '', 'en-US': '' }) },
  // 未知来源**不配生肖**（用户 2026-12-03 22:49：「不存在给未知来源专门分配一个生肖的」）；
  // 丑牛已归日历播报，而播报不进 AI 分析界面、不产生运行 —— 本表不占键，免得留一个挂不上的死键。
  unknown: { emoji: '', zodiac: Object.freeze({ 'zh-CN': '', 'en-US': '' }) }
} as const)

export type AnalysisConclusionPushBadgeKey = keyof typeof analysisConclusionPushBadges

/** 非模块三档：与渲染层 `analysisPosterNonModuleKeys` 同一份闭集。 */
const PUSH_NON_MODULE_KEYS: ReadonlySet<string> = new Set(['scheduledOpen', 'readerRerun', 'unknown'])

/**
 * 这次运行该用哪一枚徽记：**先模块 id，再非模块分类，都不认就是来源未知**——
 * 与渲染层 `analysisPosterBadgeKeyFor` 同一条判据（那边改这里没改，守卫会红）。
 */
export function analysisConclusionPushBadgeKeyOf(
  input: Readonly<{ moduleId?: string | null; category: TriggerOriginCategory }>
): AnalysisConclusionPushBadgeKey {
  const moduleId = input.moduleId ?? undefined
  if (moduleId !== undefined && Object.hasOwn(analysisConclusionPushBadges, moduleId)) {
    return moduleId as AnalysisConclusionPushBadgeKey
  }
  if (PUSH_NON_MODULE_KEYS.has(input.category)) return input.category as AnalysisConclusionPushBadgeKey
  return 'unknown'
}

/** 一条渲染后的文案：标题按来源分类取，正文照旧。 */
function renderedCopyFor(
  language: AnalysisPushLanguage,
  category: TriggerOriginCategory,
  badgeKey: AnalysisConclusionPushBadgeKey,
  body: string,
  reasonSuffix?: string
): Readonly<{ title: string; reason: string; body: string; reasonKind?: 'internal' }> {
  const copy = analysisConclusionPushPolicy.renderedCopy[language]
  const badge = analysisConclusionPushBadges[badgeKey]
  // `🐵 申猴 · 重点舆情`；英文 `🐵 Monkey · Key sentiment`（不带干支，只用动物名）。
  // 未知来源**不配生肖**（用户 2026-12-03）：没有 emoji/干支时只写来源名，不留「 · 来源未知」前面那截空白。
  const mark = [badge.emoji, badge.zodiac[language]].filter(part => part.length > 0).join(' ')
  const title = mark.length === 0 ? copy.titleByCategory[category] : `${mark}${copy.separator}${copy.titleByCategory[category]}`
  const suffix = reasonSuffix?.trim() ?? ''
  // 用户 2026-12-14：手机末尾那句「你在等的分析」是噪音；平台要求三段齐，所以不置空——
  // 有后缀（素材 id）时理由就是它，没有时固定句照交、标 `internal` 不上屏。
  return suffix === ''
    ? { title, reason: copy.reason, reasonKind: 'internal' as const, body }
    : { title, reason: suffix, body }
}
/**
 * 一条结论 → 一次提交通知。**自动推送与手动发送共用这一个构造器**。
 *
 * 两条路径的差别只有两个入参：去重键的第二个分量（手动那条带点击时刻，所以每次点击都是新键）
 * 与要不要收窄到中心（自动推送同向时收窄，读者点名的那次不收窄）。分成两份的话，
 * 标题与正文规则会慢慢长歪——而读者看到的是同一条通知。
 *
 * **事件 id 不在这里**：它由提交点写（`eventTypeId: MARKET_INTELLIGENCE_NOTIFICATION_EVENT_IDS.analysisConclusion`），
 * 因为生产者门禁要能在提交点附近静态看见它；写成构造器里的一行，门禁就只能报「无法判定」。
 */
export function buildAnalysisConclusionRequest(input: Readonly<{
  summary: string
  /** 这次结论自己的方向（`conclusion.direction`）：正文末尾那个词由它决定。 */
  direction: AnalysisConclusionDirection
  /**
   * 这次运行的来源分类（`triggerOriginOf` 的结果）。标题按它取；缺省与认不出都落 `unknown`
   * ——「来源未知」是一个诚实的答案，「猜一个」不是。
   */
  originCategory?: TriggerOriginCategory
  /** 盘口的两段动作：推送正文里各占一行（空的不印标签）。 */
  sessionPlan?: Readonly<{ avoid: string; suggested: string }>
  /** 正文四段（与时间轴同源）；给了就用它，不再拼「结论 + 建议/避免」。 */
  narrativeSections?: readonly string[]
  /** 读数触发时最前面那句「刚刚触发」的依据。 */
  trigger?: Readonly<{
    ruleId: string
    dataDay?: string
    readings: readonly Readonly<{ key: string; value: number }>[]
    revision?: Readonly<{ key: string; previous: number; current: number }>
    retry?: boolean
  }>
  /** 这次运行的模块 id（`AnalysisRun.moduleId`）：标题的徽记与干支名按它取。 */
  originModuleId?: string | null
  /** 去重键的第一分量：这一跑的触发键（手动发送是 `manual:<事件组>`）。 */
  triggerKey: string
  /** 去重键 `analysis:{triggerKey}:{cutoff}` 的第二个分量；手动发送是 `${截止时刻}:${点击时刻}`。 */
  cutoff: string
  occurredAt: string
  centerOnly: boolean
  /**
   * 正文**按语言给好**（舆情解读的五段模板渲的那一份）。给了就原样用，不再走 `summary`。
   *
   * 五段模板是唯一实现：这里再拼一次，就是「提示词写一套、推送印一套」那种第二份文案。
   */
  bodyByLanguage?: Readonly<Record<'zh-CN' | 'en-US', string>>
  /**
   * 理由句后面再跟一行（按语言给）：舆情判读用它带素材 id（用户 2026-12-13）。
   * 平台把理由印在正文之后，所以这一行落在推送的最末。
   */
  reasonSuffixByLanguage?: Readonly<Record<'zh-CN' | 'en-US', string>>
}>): Omit<NotificationSubmitRequest, 'eventTypeId'> {
  const body = buildAnalysisConclusionBody({
    summary: input.summary, direction: input.direction,
    ...(input.sessionPlan === undefined ? {} : { sessionPlan: input.sessionPlan }),
    ...(input.narrativeSections === undefined ? {} : { narrativeSections: input.narrativeSections }),
    ...(input.trigger === undefined ? {} : { trigger: input.trigger })
  })
  const bodyIn = (language: 'zh-CN' | 'en-US'): string => input.bodyByLanguage?.[language] ?? body.text
  const badgeKey = analysisConclusionPushBadgeKeyOf({
    moduleId: input.originModuleId ?? undefined,
    category: input.originCategory ?? 'unknown'
  })
  return {
    dedupeVars: { builder: 'template', vars: { triggerKey: input.triggerKey, cutoff: input.cutoff } },
    ...(input.centerOnly ? { narrowedDisruptionLevels: ['center'] as const } : {}),
    rendered: {
      'zh-CN': renderedCopyFor('zh-CN', input.originCategory ?? 'unknown', badgeKey, bodyIn('zh-CN'), input.reasonSuffixByLanguage?.['zh-CN']),
      'en-US': renderedCopyFor('en-US', input.originCategory ?? 'unknown', badgeKey, bodyIn('en-US'), input.reasonSuffixByLanguage?.['en-US'])
    },
    actions: [],
    occurredAt: input.occurredAt
  }
}
