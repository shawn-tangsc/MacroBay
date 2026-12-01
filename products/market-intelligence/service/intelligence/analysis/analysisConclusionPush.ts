import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import type { AnalysisConclusionDirection } from '../../../contracts/marketAnalysisContracts'
import type { TriggerOriginCategory } from '../../../contracts/analysisTriggerOrigin'
import { analysisTriggerSourcePolicy } from './analysisTriggerSourcePolicy'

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
   * 同一个桶（原因码 + 事件）每天 1 条；模块每天 30 条；超出只进中心。
   *
   * 4 → 30 的依据（2026-12-01）：近 14 天已发布条数 17/9/8/10/15/4/6/10/9/7/3/1/1/16，
   * 中位 8.5、峰值 17——现值 4 必然压掉真分析。**棘轮**：撞到 30 说明某个模块的闸在跑飞，
   * 修闸，不许抬限。与 `product.manifest.ts` 那个 `dailyLimit` 同数，改一处另一处就漂。
   */
  perBucketDailyLimit: 1,
  /**
   * 等提交结果的上限（生产者侧）。
   *
   * 2026-12-01 的现场：通知运行时那条**唯一串行队列**卡在一次没返回的提交上，之后所有提交都排在
   * 它后面等不到执行——没有记录、没有报错、生产者一直 await。所以生产者这一侧必须有上限：
   * 到点就记一条 `MI_ANALYSIS_CONCLUSION_PUSH_FAILED`（reason=timeout）然后放行，
   * 不许把发布流程挂在通知上。超时**不代表没发**，只代表这次等不到回执。
   */
  notifyTimeoutMs: 15_000,
  moduleDailyLimit: 30,
  /**
   * 正文上限：中文按字、英文按字符。**300 / 700**（2026-12-01 产品经理签署 A3）。
   *
   * 语义不是「压到多短」，而是**「取到第一个句号为止、整句给全」**；这两个数只是异常输出的兜底。
   * 正常一条结论不该走到截断，更不该在尾巴挂「…」。
   *
   * 三个数是这样来的：40 / 90 是「别塞一整段」时定的，落到真句子上只剩半句空话（用户截图那条
   * 首句一百多字，在 40 字处只剩「我看到的主要变化是…」）；改成 120 / 240 之后，那条 166 字的市场
   * 状态结论仍被切在分句处、尾巴挂「…」，用户回「怎么还有...？？？」。整句给全才是他要的东西。
   *
   * 次序不变：句末 → 分句边界加省略号 → 硬切；切点不落在未闭合括号内；
   * **方向词在截断之后追加，不计入这个额度**。
   */
  maximumBodyLength: Object.freeze({ 'zh-CN': 300, 'en-US': 700 }) as Readonly<Record<'zh-CN' | 'en-US', number>>,
  /**
   * 首句的**远界**（2026-12-01 签署 A4 第 986 行）：中文 800 字、英文 1800 字符。
   *
   * 首句本身无上限（有句号就整句给全），但模型偶发失控时会把几千字推上手机——那比截断更糟。
   * 所以留一道远界：命中就等于**报模型失控**，走兜底截断并记一条独立诊断。
   *
   * **这两个数不是可调档**，是跑飞信号：正常路径不该出现，撞到就去查模型/提示词，
   * 既不许抬 800／1800，也不许用「截断」把事情糊过去（棘轮，990 行）。
   */
  runawayFirstSentenceLength: Object.freeze({ 'zh-CN': 800, 'en-US': 1800 }) as Readonly<Record<'zh-CN' | 'en-US', number>>,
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
        funds: '资金面', perpetualPosition: '永续持仓', ratePath: '利率路径', macroRelease: '宏观发布',
        scheduledOpen: '定时盘口', readerRerun: '读者重跑', unknown: '来源未知'
      }) as Readonly<Record<TriggerOriginCategory, string>>,
      reason: '你订阅了信号触发的分析结论提醒。'
    },
    'en-US': {
      titleByCategory: Object.freeze({
        marketStatus: 'Market state', keySentiment: 'Key sentiment', treasuryYield: 'Treasury yields', fearGreed: 'Fear and greed',
        funds: 'Fund flows', perpetualPosition: 'Perpetual positions', ratePath: 'Rate path', macroRelease: 'Macro release',
        scheduledOpen: 'Session open', readerRerun: 'Reader re-run', unknown: 'Unknown source'
      }) as Readonly<Record<TriggerOriginCategory, string>>,
      reason: 'You subscribed to signal-triggered analysis conclusions.'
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

/**
 * 截到句末：只在句末标点之后结束。
 *
 * **一个句末标点都落在上限内时不许退回整段**（2026-12-01 的现场：第一句本身就超过 40 字，
 * 旧写法于是把几百字整段推上手机）。按 `intelligence-notification-catalog.md` 的口径：首句优先——
 * 退到**最近的分句边界**（逗号/分号/顿号/冒号）并加省略号；连分句边界都没有时，硬截到上限内再加
 * 省略号。省略号算在上限里，正文不会因此超长。
 */
export function cutAtSentenceEnd(text: string, limit: number): Readonly<{ text: string; overLimit: boolean }> {
  const trimmed = text.trim()
  if (trimmed.length <= limit) return Object.freeze({ text: trimmed, overLimit: false })
  const ENDS = /[。！？!?]|\.(?=\s|$)/g
  let last = -1
  for (const match of trimmed.matchAll(ENDS)) {
    const end = (match.index ?? 0) + match[0].length
    if (end > limit) break
    last = end
  }
  if (last > 0) return Object.freeze({ text: trimmed.slice(0, last), overLimit: true })
  // 首句比上限还长（或整段没有句末标点）：退到最近的分句边界，保留省略号表示被截断。
  // 边界字符就是这几个：中文 `，；：、` 与英文 `, ; :`——它们都是「句子还没说完」的停顿，
  // 切在这里读者知道后面还有；切在括号里面（「（本机 08:00，…」）会读成没闭合的半截，所以跳过
  // **未闭合括号内**的边界。
  const CLAUSES = /[，,；;、:：]/g
  let lastClause = -1
  for (const match of trimmed.matchAll(CLAUSES)) {
    const end = (match.index ?? 0) + match[0].length
    if (end > limit - 1) break
    if (insideUnclosedBracket(trimmed, match.index ?? 0)) continue
    lastClause = end
  }
  const keep = lastClause > 0 ? lastClause : Math.max(1, limit - 1)
  return Object.freeze({ text: `${trimmed.slice(0, keep)}…`, overLimit: true })
}

/** 这个位置是否落在还没闭合的括号里（中文/英文括号与引号都算）。 */
function insideUnclosedBracket(text: string, index: number): boolean {
  const pairs: Readonly<Record<string, string>> = { '（': '）', '(': ')', '“': '”', '「': '」', '【': '】' }
  const stack: string[] = []
  for (const char of text.slice(0, index)) {
    if (Object.hasOwn(pairs, char)) stack.push(pairs[char]!)
    else if (char === '）' || char === ')' || char === '”' || char === '」' || char === '】') {
      if (stack.at(-1) === char) stack.pop()
    }
  }
  return stack.length > 0
}

/** 正文语言：含中日韩字符按中文算（40 字），否则按英文算（90 字符）。 */
export function bodyLanguageOf(text: string): AnalysisPushLanguage {
  return /[\u3400-\u9fff]/.test(text) ? 'zh-CN' : 'en-US'
}

/**
 * 正文：一句结论 + 半句理由 + 末尾的方向词。
 *
 * 理由只取结论之后的半句——不另写句子，也不把三段正文塞进来。证据条数**不进正文**
 * （2026-12-01 用户的取舍：手机上只有来源、结论与方向有用），方向词由调用方传进来，
 * 不在这里重判一次（`AnalysisConclusionNotice.conclusionDirection` 已经是那次运行的结果）。
 */
export function buildAnalysisConclusionBody(input: Readonly<{
  summary: string
  reason?: string
  direction: AnalysisConclusionDirection
}>): Readonly<{ text: string; language: AnalysisPushLanguage; overLimit: boolean }> {
  const summary = input.summary.trim()
  const reason = (input.reason ?? '').trim()
  const half = reason.length === 0 ? '' : `，${firstClause(reason)}`
  const language = bodyLanguageOf(summary)
  const limit = analysisConclusionPushPolicy.maximumBodyLength[language]
  const combined = `${summary}${half}`
  // **取到第一个句号为止、整句给全**（2026-12-01 签署 A3）：这才是「正文只放一整句」的判据，
  // 而不是「凑到 300 字」。上限只在**第一句本身**超出时才起作用：那说明模型写了异常长句，
  // 这时才退到分句边界加省略号。正常一条结论走不到那条路，尾巴也不该有「…」。
  // **有句号就整句给全，不因为超上限就截**（2026-12-01 签署 B）：上限只防「整段完全没有句末标点」
  // 这种跑飞情况——那时才退分句边界加省略号、再不行硬切。首句写长了是**写法问题**，去改提示词，
  // 不拿截断糊过去（用户 2026-12-01：重启后仍看到「…」，因为那条首句本身 322 字）。
  const firstEnd = firstSentenceEnd(combined)
  // 远界：首句长到这一步就不是「写法偏长」，是模型失控。命中才截，且由调用方记独立诊断。
  const runaway = firstEnd !== undefined && firstEnd > analysisConclusionPushPolicy.runawayFirstSentenceLength[language]
  const cut = firstEnd !== undefined && !runaway
    ? Object.freeze({ text: combined.slice(0, firstEnd), overLimit: false })
    : cutAtSentenceEnd(combined, limit)
  // 方向词用【】包起来（用户 2026-12-01：那个词混在句尾不显眼，「空、多、冲突用【】包括」）。
  // 括号是**外包装**，不是新词：词表与两侧逐字对齐守卫都不动。方向词仍在截断之后追加，不计入上限。
  //
  // **只对中文加**（产品经理 2026-12-01 签署 A3：「英文不套方括号，仍为「… · Bullish」」）：
  // 中方括号套在英文句尾读起来像排版错误。这是有意的语言分支，别为了「统一」两边一起加。
  return Object.freeze({
    text: `${cut.text} · ${wrappedDirectionTerm(input.direction, language)}`,
    language,
    overLimit: cut.overLimit
  })
}

/**
 * 这次的首句是否撞了**远界**（模型失控信号，签署 A4 第 986 行）。
 *
 * 与「首句 >60 字」是两件事、两个诊断码：>60 是写法偏长（去改提示词），>800/1800 是失控
 * （正文已经被兜底截断，要查模型）。合成一个码，看日志时就分不出该改提示词还是该查故障。
 */
export function isRunawayFirstSentence(text: string): boolean {
  const trimmed = text.trim()
  const language = bodyLanguageOf(trimmed)
  return firstSentenceLengthOf(trimmed) > analysisConclusionPushPolicy.runawayFirstSentenceLength[language]
}

/**
 * 首句长度（到第一个句末标点为止；没有句末标点时是整段长度）。给调用方记一条诊断用——
 * 超过 60 字的提示是「模型没遵守写法约束」，不是拒收理由：正文照全给，诊断只用来事后核。
 */
export function firstSentenceLengthOf(text: string): number {
  return firstSentenceEnd(text.trim()) ?? text.trim().length
}

/**
 * 正文末尾那一截：中文加【】（`… · 【信号冲突】`），英文不加（`… · Bullish`）。
 *
 * 产品经理 2026-12-01 签署 A3 明写了这条分支；「看起来不统一」不是理由改成两边一样。
 */
function wrappedDirectionTerm(direction: AnalysisConclusionDirection, language: AnalysisPushLanguage): string {
  const term = directionTerm(direction, language)
  return language === 'zh-CN' ? `【${term}】` : term
}

/** 方向词：按正文语言取那一份；越档的值不许落到「震荡」，一律按「暂不判断」处理。 */
export function directionTerm(direction: AnalysisConclusionDirection, language: AnalysisPushLanguage): string {
  const terms = analysisConclusionPushPolicy.conclusionDirectionTerms[language]
  return terms[direction] ?? terms.undecided
}

/** 一条渲染后的文案：标题按来源分类取，正文照旧。 */
function renderedCopyFor(
  language: AnalysisPushLanguage,
  category: TriggerOriginCategory,
  body: string
): Readonly<{ title: string; reason: string; body: string }> {
  const copy = analysisConclusionPushPolicy.renderedCopy[language]
  return { title: copy.titleByCategory[category], reason: copy.reason, body }
}

/** 第一个句末标点之后的位置（与 `cutAtSentenceEnd` 的句末定义同一套字符）；没有句末返回 undefined。 */
function firstSentenceEnd(text: string): number | undefined {
  const ENDS = /[。！？!?]|\.(?=\s|$)/g
  const match = ENDS.exec(text)
  return match === null ? undefined : (match.index ?? 0) + match[0].length
}

function containsCjk(text: string): boolean {
  return /[\u3400-\u9fff]/.test(text)
}

/** 理由只留前半句：第一个逗号/分号/句号之前的那一截；没有标点就整句（会被上面的长度再截）。 */
function firstClause(text: string): string {
  const match = /^[^，,；;。.!?！？]*/.exec(text)
  const clause = (match?.[0] ?? '').trim()
  return clause.length > 0 ? clause : text
}

/**
 * 这一条要不要推手机。**达门槛就推**（用户 2026-12-01：每一次发布都要自动推手机）。
 *
 * 2026-12-01 之前这里有第二档「同向只进中心」：信号方向与结论方向相同、且结论没引用信号没带的
 * 事实时，把这次提交收窄到 `center`。后果是市场状态与舆情这两条信号线在方向一致时手机永远不响
 * ——和「每次都推」直接冲突，产品经理 2026-12-01 签字去掉。
 *
 * **配额收窄保留**：同一个桶每天 1 条、模块每天 30 条，用尽时仍然只进中心。那条不是偏好，
 * 是防跑飞的闸：撞到上限说明某个模块的闸在跑飞，修闸、不许抬限。
 */
export function analysisConclusionPushesPhone(input: Readonly<{
  sentToday: Readonly<{ byBucket: number; module: number }>
}>): Readonly<{ phone: boolean; centerOnly: boolean; reason?: 'quota-trigger-key' | 'quota-module' }> {
  if (input.sentToday.byBucket >= analysisConclusionPushPolicy.perBucketDailyLimit) {
    return Object.freeze({ phone: false, centerOnly: true, reason: 'quota-trigger-key' })
  }
  if (input.sentToday.module >= analysisConclusionPushPolicy.moduleDailyLimit) {
    return Object.freeze({ phone: false, centerOnly: true, reason: 'quota-module' })
  }
  return Object.freeze({ phone: true, centerOnly: false })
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
  /** 去重键的第一分量：这一跑的触发键（手动发送是 `manual:<事件组>`）。 */
  triggerKey: string
  /** 去重键 `analysis:{triggerKey}:{cutoff}` 的第二个分量；手动发送是 `${截止时刻}:${点击时刻}`。 */
  cutoff: string
  occurredAt: string
  centerOnly: boolean
}>): Omit<NotificationSubmitRequest, 'eventTypeId'> {
  const body = buildAnalysisConclusionBody({ summary: input.summary, direction: input.direction })
  return {
    dedupeVars: { builder: 'template', vars: { triggerKey: input.triggerKey, cutoff: input.cutoff } },
    ...(input.centerOnly ? { narrowedDisruptionLevels: ['center'] as const } : {}),
    rendered: {
      'zh-CN': renderedCopyFor('zh-CN', input.originCategory ?? 'unknown', body.text),
      'en-US': renderedCopyFor('en-US', input.originCategory ?? 'unknown', body.text)
    },
    actions: [],
    occurredAt: input.occurredAt
  }
}
