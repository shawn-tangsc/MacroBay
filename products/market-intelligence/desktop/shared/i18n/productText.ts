import { triggerRuleNames } from '../../../contracts/analysisTriggerRuleNames'
import { crossAssetReadingStoryCopy } from '../../../contracts/crossAssetReadingStoryCopy'
import { triggerSentenceCopy } from '../../../contracts/analysisTriggerSentenceCopy'
/**
 * 已注册发布的事件名词表——全产品**唯一一份**（设计 145 §8 D）。
 *
 * **分析侧是 owner**：`analysisWorkspace.readableNames.eventName` 就是这一份，模型提示词的中文词表
 * 与它逐年比对（`analysisModelVocabulary.test.ts`），图表竖线也用它取名。日历侧的 `calendar.events`
 * 是同一份值的引用（只多一个「未注册官方行」的兜底词），因此同一个发布在竖线、日历卡片与抽屉里
 * 读同一个名字——两处各写一份措辞，正是读者指出的瑕疵（竖线「核心 CPI」/ 抽屉
 * 「Core CPI（核心消费者价格指数）」）。
 *
 * 只有 9 个已注册指标在这里；provider 的长尾事件不起中文名，用它自己的 `displayName`。
 * 改动这里之前先想清楚：模型侧词表与服务侧 `analysisModelVocabulary` 必须同时改，否则红了是对的。
 */
import { miText } from './text/mi'
import { registeredEventNames } from '../../../contracts/indicatorNames'
import { dailyBriefingText } from './text/pages/dailyBriefing'
import { newsInterpretationTemplateText } from '../../../contracts/newsInterpretationTemplateText'
import { analysisNewsInterpretationResultText } from './text/pages/analysisNewsInterpretationResult'
import { releaseTimeWords } from './text/releaseTimeWords'
import { macroCalendarText } from './text/settings/macroCalendar'
import { intelligenceSourcesText } from './text/settings/intelligenceSources'
import { workLogText } from './text/pages/workLog'


/**
 * Market Intelligence 产品文案（i18n）。
 */
/**
 * Where the sentences shared by every module-signal card live.
 *
 * The failure codes are named in the contract; this is the path they are appended to, so two cards
 * cannot end up with two spellings of "we could not read".
 */
export const moduleSignalReadCopyBase = 'pages.intelligence.portal.dashboard.signalRead'

/**
 * 信号闸门的原因句——**只写一份**。
 *
 * 分析时间轴的牌子、资讯行尾的「未触发」都读它：两张卡各自抄一份，读者就会看到同一个码
 * 两种说法（2026-12-08：资讯行尾把 `signal-freeze-job-failed-permanent` 印成「原因没记录」，
 * 因为新闻块只抄了 sentiment-* 那六句）。
 */
const signalTriggerReasonText = {
  'zh-CN': { 'calendar-unavailable': '日历读不到，先分析一次（本次不含日历事实）', 'significance-confirmed': '数据变化显著，已开始分析', 'significance-below-threshold': '数据无显著变化，本次未分析', 'provider-surprise-confirmed': 'provider 日历的发布显著偏离市场预期（非官方值），已开始分析', 'session-slot-asia': '亚洲盘开盘（08:00）', 'session-slot-europe': '欧洲盘开盘（16:00）', 'session-slot-us': '美洲盘开盘（00:00）', 'invalid-significance-input': '判定输入异常，本次未分析', 'manual-request': '你在界面上手动触发', 'signal-high-triggered': '规则触发，已开始分析', 'signal-medium-triggered': '规则触发，已开始分析', 'market-state-sharp-move': '市场急动，已开始分析', 'market-state-range-break': '价格突破近三日区间，已开始分析', 'market-state-reading-flip': '几条线的走势换成了另一种组合，已开始分析', 'market-state-no-match': '几条线的走势凑不成任何已知组合，已开始分析', 'market-state-weekly': '每周一次的环境判断', 'macro-daily-fallback': '每天一次的环境判断', 'signal-freeze-unavailable': '分析没排上队，这次没有执行', 'signal-batch-oversized': '这次要分析的新闻太多，挤在了一批里没能提交，下一轮会重新分批', 'signal-freeze-job-failed': '分析排上了队，但开始那一刻失败了，这次没有跑成', 'signal-freeze-job-failed-transient': '分析排上了队，但开始那一刻被中断（作业被停或超时），下一轮会再试', 'signal-freeze-job-failed-permanent': '分析排上了队，但开始那一刻失败了（这条新闻的证据建不出来），再试也不会好', 'signal-repeated-failure-backoff': '这条规则连续几次都没跑成，先停下等人工处理；手动跑一次成功即可恢复自动分析', 'signal-window-not-consecutive': '最近三个交易日不连续，这条没分析', 'signal-baseline-insufficient': '常态基线不足 20 个交易日，这条没分析', 'signal-below-baseline': '已判，三日累计未达常态的 2.5 倍', 'sentiment-story-strong': '这条新闻被判为高强度，已开始分析', 'sentiment-rules-engine': '这条是规则兜底的判断，不触发自动分析', 'sentiment-below-magnitude': '量级不到进列表的门槛，不触发自动分析', 'sentiment-magnitude-absent': '这条新闻还没有量级判定，不触发自动分析', 'deep-read-declined': '这条内容不值得深读，没有自动分析', 'sentiment-no-story-key': '这条新闻挑不出实体，无法归并，不单独分析', 'sentiment-stale': '发布超过 3 小时，不再补跑', 'sentiment-before-enabled': '早于自动分析启用的时刻，不补跑', 'sentiment-invalid-time': '发布时间读不出来，本次未分析', 'sentiment-no-judgment': '这条新闻的判定暂时读不到，本次未分析', 'escalated-body-missing': '正文没抓到，已交给深读去取' },
  'en-US': { 'calendar-unavailable': 'The calendar could not be read; running this analysis without calendar facts', 'significance-confirmed': 'Data changed significantly; analysis started', 'significance-below-threshold': 'No significant change; not analysed', 'provider-surprise-confirmed': 'A provider calendar release landed far from the market expectation (not an official value); analysis started', 'session-slot-asia': 'Asian open (08:00)', 'session-slot-europe': 'European open (16:00)', 'session-slot-us': 'US open (00:00)', 'invalid-significance-input': 'Decision input was invalid; not analysed', 'manual-request': 'You triggered it from the panel', 'signal-high-triggered': 'A rule fired; analysis started', 'signal-medium-triggered': 'A rule fired; analysis started', 'market-state-sharp-move': 'A sharp market move; analysis started', 'market-state-range-break': 'Price broke out of its three-day range; analysis started', 'market-state-reading-flip': 'The lines now add up to a different combination; analysis started', 'market-state-no-match': 'The lines do not add up to any recognized combination; analysis started', 'market-state-weekly': 'Weekly environment check', 'macro-daily-fallback': 'Daily environment check', 'signal-freeze-unavailable': 'The analysis could not be queued; it did not run', 'signal-batch-oversized': 'Too many stories landed in one batch for the submission to carry; they are split again next round', 'signal-freeze-job-failed': 'The analysis was queued but failed the moment it started, so it did not run', 'signal-freeze-job-failed-transient': 'The analysis was queued but was interrupted the moment it started (job stopped or timed out); it is retried next round', 'signal-freeze-job-failed-permanent': 'The analysis was queued but failed the moment it started (no usable evidence for this story); retrying will not help', 'signal-repeated-failure-backoff': 'This rule failed several times in a row, so it is paused; one successful manual run restores automatic analysis', 'signal-window-not-consecutive': 'The last three trading days are not consecutive, so this was not analysed.', 'signal-baseline-insufficient': 'Fewer than 20 trading days of baseline, so this was not analysed.', 'signal-below-baseline': 'Judged: the three-day total is under 2.5× normal.', 'sentiment-story-strong': 'the story is high strength, so analysis started', 'sentiment-rules-engine': 'Judged by the fallback rules; no automatic analysis', 'sentiment-below-magnitude': 'Magnitude below the list threshold; no automatic analysis', 'sentiment-magnitude-absent': 'This story has no magnitude grade yet; no automatic analysis', 'deep-read-declined': 'Not worth a deeper read; no automatic analysis', 'sentiment-no-story-key': 'No entities were found, so it cannot be merged with a story; not analysed on its own', 'sentiment-stale': 'Published more than 3 hours ago; no longer caught up', 'sentiment-before-enabled': 'Published before automatic analysis was switched on; not caught up', 'sentiment-invalid-time': 'The publication time could not be read; not analysed', 'sentiment-no-judgment': 'The judgment for this story could not be read; not analysed', 'escalated-body-missing': 'The full text was missing; handed to the deep read to fetch it' }
} as const

export const productText = {
  'zh-CN': {
    // 卡片空态的产品句（唯一出处）：键名与平台 `ui.state.*` 同形，由 `StateView` 的产品句入口按
    // 调用方给的键解析；`{time}` 由调用方用平台时间格式化器算好后作为参数传入。旧的
    // `newsSentiment.emptyStates` 已在迁移时删除，同一句话不再有两个出处。
mi: miText['zh-CN'],
    pages: {
      intelligence: {
        title: '情报',
        subtitle: '情报控制台：采集状态、三层信号覆盖与下一步操作',
        loading: '加载中…',
        loadFailed: '加载失败，请重试。',
        evaluateAlerts: '评估近期事件告警',
        evaluatingAlerts: '评估中…',
        empty: '暂无相关事件。事件采集接入后会在此显示。',
        portal: {
          sampleMode: {
            watermark: '示例数据',
            banner: {
              title: '示例模式',
              replay: '真实历史数据 · 离线回放',
              scenario: '场景时间 {time}（不是当前时间）',
              noUpdate: '不会自动更新',
              exit: '退出示例',
              connect: '接入真实数据'
            }
          },
          dailyBriefingGeneratedBanner: {
            title: '今日简报已生成',
            generatedAt: '生成时间 {time}',
            pendingTitle: '今日简报未生成',
            pendingHint: '打开日报会补生成',
            dismiss: '知道了'
          },
          moduleLabel: 'MARKET INTELLIGENCE / AGENTS',
          /**
           * 「拿不到」与「确实没有」是两件事，两种界面的共同用词只有这一组。
           * 没有配置是读者要做的事（去设置配置），读不到是系统这边的事（再试一次）；
           * 共用一句，读者就分不清该动手还是该等。
           */
          data: {
            temporarilyUnavailable: '暂时读不到',
            drawerUnavailable: '这项数据暂时读不到，不是你没有',
            retry: '再试一次',
            sourcesNotConfigured: '还没有配置来源',
            sourcesNotEnabled: '来源没有启用',
            /** 说到**哪一格**时用它：源名进括号，句子本身不手拼（`{source}` 由调用方填）。 */
            sourcesNotEnabledWithSource: '来源没有启用（{source}）',
            configureSources: '去设置配置',
            enableSources: '去启用'
          },
          agents: {
            crypto: { name: '数字货币市场解读员', lens: 'CRYPTO MARKET LENS', sourceSummary: '7 个静态情报源' },
            stocks: { name: '股票市场解读员', lens: 'EQUITIES MARKET LENS', sourceSummary: '数据源待接入' },
            futures: { name: '期货市场解读员', lens: 'FUTURES MARKET LENS', sourceSummary: '数据源待接入' }
          },
          states: { available: '配置激活', comingSoon: '准备中' },
          sourceSummary: { count: '{count} 个静态情报源', pending: '数据源待接入' },
          actions: { activate: '配置并激活', openDashboard: '打开看板', unavailable: '—' },
          activation: {
            states: { unactivated: '未激活', 'waiting-data': '数据准备中', active: '已激活', sample: '示例中' },
            progress: '已启用 {enabled}/{total}',
            actions: { configure: '配置激活', progress: '查看激活进度', open: '打开看板', openSample: '打开示例看板', sampleSwitch: '示例模式' },
            previewHint: '用真实历史数据离线回放；进入后可随时退出，不写入你的数据。',
            drawer: {
              title: '激活数字货币解读 Agent',
              subtitle: '启用下列全部来源；配齐后示例模式仍可随时开关。',
              capabilitiesTitle: '必需能力',
              capabilities: { market: '市场行情', sentiment: '市场情绪', funding: '资金费率' },
              capabilityStates: { missing: '未启用', enabled: '等待数据', ready: '已就绪' },
              groupsTitle: '来源',
              tiers: { required: '必需', recommended: '推荐', optional: '可选' },
              pending: '待接入',
              enableRecommended: '启用全部来源',
              enabling: '正在启用…',
              failed: '启用失败，请重试。',
              close: '关闭'
            }
          },
          analysisWorkspace: {
            openAgent: '完整 Agent 面板', stop: '停止', approvalRequired: '等待工具审批，请打开完整 Agent 面板处理；也可停止本次运行。',
            title: '数字货币解读 Agent', chat: '分析对话', openChat: '打开分析对话', openAnalysisDrawer: '打开十二生肖殿', analysisDrawerTitle: '十二生肖殿', dashboard: '市场看板', view: '切换工作区', selectedAnalysis: '已绑定选中分析', selectedEvent: '选中事件', selectedNews: '选中舆情', contextAnalysis: '引用分析',
            newConversation: '市场解读对话', newChatAction: '新对话', sessionHistory: '历史会话', deleteSession: '删除会话', deleteSessionConfirm: '删除这个会话？', cancel: '取消', noSessions: '还没有历史会话', untitledSession: '未命名会话', loading: '正在加载 Agent…', noSelection: '当前市场 · 可选择下方分析节点追问', clearSelection: '返回当前市场',
            empty: '向市场解读员提问，或选择下方时间轴中的分析。', input: '输入问题', placeholder: '想了解哪些市场变化？', followUpPlaceholder: '针对选中的分析继续提问…',
            send: '发送', sending: '分析中', resize: '调整日历与舆情高度', failed: '发送未完成，请检查会话记录和模型配置后再试。', modelRequired: '请在通用 Agent 设置中为数字货币市场解读员选择可用模型。',
            roles: { user: '你', assistant: '市场解读员', system: '系统' }, messageStates: { pending: '处理中', error: '运行失败', paused: '已暂停' },
            closeDetail: '关闭详情', detailUnavailable: '该节点的分析详情暂不可用。', readTrace: '最近一次读取', conclusionBlocks: { change: '本次变化', 'causal-chain': '因果链', condition: '判断前提', macro: '宏观侧', evidence: '证据强弱', 'data-gap': '数据缺口' },
            /** 盘口详情四段（用户 2026-12-06 21:3x）：标题与顺序写在一处，别处不另拼。 */
            /** 四段**没有标题**（用户 2026-12-07 定稿）：只剩动作两行的前缀与缺口语。 */
            sessionNarrative: { suggested: '建议：', avoid: '避免：', missing: '这次没拿到（这一问没有完成）。' },
            evidenceAndReasoning: '证据与推导', scenariosAndWatch: '情景与后续关注', scenarios: '情景', scenarioHorizons: { '0-15m': '15 分钟内', '15m-2h': '15 分钟–2 小时', '2h-24h': '2–24 小时', '1d-3d': '1–3 天' }, unknownScenarioHorizon: '其他周期', sectionCount: '{count} 条', dataCutoffLabel: '数据截止', notInvestmentAdvice: '不构成操作建议', triggerOrigin: {
              label: '触发来源：', separator: ' · ', unknown: '来源未知',
              category: { marketStatus: '行情观察台', keySentiment: '重点舆情', treasuryYield: '美债利率', fearGreed: '恐惧贪婪', marketFlows: '市场资金流', funds: '资金面', dailyBriefing: '日报', calendarBroadcast: '日历播报', perpetualPosition: '永续持仓', ratePath: '利率路径', macroRelease: '宏观发布', macroReading: '宏观解读', macroDaily: '每日宏观', scheduledOpen: '开盘钟楼', readerRerun: '读者重跑', unknown: '来源未知' },
              /**
               * 十二生肖的**干支名**（用户 2026-12-02：徽记已经有头像，还要名字）。
               * 键与徽记表同一套闭集（九模块 + 盘口/重跑/未知），守卫逐条比对；
               * 生肖与来源一一对应是 2026-11-30 定的契约，加模块才动。
               */
              zodiac: { 'market-state': '子鼠', 'news-sentiment': '申猴', 'macro-calendar': '丑牛', 'etf-flows': '未羊', 'open-interest': '戌狗', capital: '未羊', 'funding-rate': '戌狗', 'fear-greed': '寅虎', 'ust-rates': '辰龙', dailyBriefing: '卯兔', calendarBroadcast: '丑牛', scheduledOpen: '酉鸡', readerRerun: '', unknown: '' },
              detail: { 'slot-asia': '亚洲盘开盘', 'slot-europe': '欧洲盘开盘', 'slot-us': '美洲盘开盘', 'manual-refresh': '手动重跑', 'manual-initial': '手动生成', 'manual-news': '按条解读' }
              , review: { label: '本次为复盘', firstPrefix: '首份' },
              /** 规则名与读数名：key 是内部 id，只做查表，绝不上屏。 */
              ruleUnnamed: triggerRuleNames['zh-CN'].ruleUnnamed, dataSourcesLabel: '数据来源：', dataSourcesAria: '数据来源', dataSourcesEmpty: '这次没记录数据来源。', unregisteredSource: '（未登记的来源）',
              /**
               * 触发句说「发生了什么事」，不说规则名（用户 2026-12-09：「这个触发。人看不懂啊」）。
               * 内部分类（突破区间 / 急动 / 判读变化）读者不需要，数字也只留必要的两三个。
               */
              triggerWhat: triggerSentenceCopy['zh-CN'],
              basisMissing: '这次没记录触发依据',
              triggerSentence: '刚刚触发：{rule}在 {day} 那天命中{readings}。',
              triggerSentenceNoReadings: '刚刚触发：{rule}在 {day} 那天命中。',
              triggerRevision: '刚刚触发：{rule}在 {day} 那天有数据修订，{label}从 {from} 修到 {to}。',
              triggerRetry: '刚刚触发：{rule}在 {day} 那天的分析上次没跑成，这次补跑。',
              thresholdOver: '超过 {threshold} 阈值',
              rule: triggerRuleNames['zh-CN'].rule,
              value: {
                netFlowUsd: '净流出',
                observedPct: '15 分钟变化', thresholdPct: '阈值', observedRelativeFraction: '相对偏离', thresholdRelativeFraction: '阈值',
                ratePct: '本次费率', previousRatePct: '上次费率', strongDropPct: '持仓跌幅', priceChangePct: '价格变化',
                // 强平代理的观测值：判定那一刻写进账本的三个数（`openInterestSignals.ts`）。
                // 「持仓跌幅」这个名字属于强平阈值那条常量，观测值不能沿用——阈值与观测混名，读者会把线读成读数。
                dropPct: '15 分钟持仓变化', volumeMultiple: '量能倍数', notionalUsd: '持仓名义额',
                strength: '情绪强度', dueOffsetMinutes: '发布后分钟',
                // 区间突破（2026-12-09 真机）：账本里的键是 close/rangeHigh/rangeLow，
                // 读者面必须是「收 / 区间上沿 / 区间下沿」——原来没有这三条，句子直接印了键名。
                close: '收', rangeHigh: '区间上沿', rangeLow: '区间下沿',
                returnPercent: '15 分钟收益', thresholdPercent: '阈值', observedPercent: '越界幅度'
              }
            }, changeFacts: '发生变化的字段', changeStructural: '结构性变化', changeDomainAdded: '新增缺失域', changeDomainRemoved: '恢复缺失域', changeCaveatAdded: '新增数据限制', changeCaveatRemoved: '解除数据限制', changeEvidenceAdded: '新增证据', changeEvidenceRemoved: '移除证据', changeObservationsAdded: '新增观测', changeObservationsRemoved: '退出窗口',
            changeSummary: '本次数据变化', noChange: '本次无新变化（与上一次读取一致）。', latestConclusion: '最新 AI 结论', latestConclusionHint: '点击下方时间轴节点可在左侧查看该节点的完整结论，不影响当前绑定。', latestConclusionEmpty: '暂无已发布的 AI 结论。可在下方时间轴生成首次分析。', latestConclusionAttemptFailed: '最近一次解析失败', latestConclusionLoading: '正在读取最新 AI 结论…', latestConclusionUnavailable: '最新结论详情暂不可用，请稍后重试。', openDetail: '查看完整结论',
            conclusionDirection: { label: '方向', bullish: '偏多', bearish: '偏空', range: '震荡', undecided: '暂不判断', mixed: '信号冲突' },
            directions: { title: '操作方向建议', horizons: { short: '短期（0-24 小时）', medium: '中期（1-7 天）', long: '长期（1-4 周）' }, unknownHorizon: '其他周期', confidence: { label: '置信度', low: '低', medium: '中', high: '高' } },
            /**
             * 分析内部标识的人话名称。模型提示词有自己的中文词表（主进程不能引用渲染层代码），
             * 两份词表由 analysisModelVocabulary.test.ts 逐年比对，禁止各说各话。
             */
            readableNames: {
              domain: { macro: '宏观', capital: '资金面', sentiment: '情绪', funding: '资金费率', 'cross-asset': '跨资产' },
              metric: {
                'current-usd': '当前值', 'change-1d-usd': '1 日变化', 'change-7d-usd': '7 日变化', 'change-30d-usd': '30 日变化',
                'etf-net-flow-usd': 'ETF 净流入', 'etf-net-flow-3d-usd': 'ETF 3 日累计净流入', 'etf-net-flow-5d-usd': 'ETF 5 日累计净流入', 'etf-net-flow-20d-usd': 'ETF 20 日累计净流入', 'funding-rate-percent': '资金费率', 'fear-greed-index': '恐惧与贪婪指数',
                'fear-greed-band': '情绪档位', 'fear-greed-previous-band': '上一次发布的情绪档位', 'fear-greed-change-points': '与上一次发布相比的点数变化',
                'fear-greed-band-streak-days': '档内连续读数天数', 'fear-greed-percentile': '一年分位', 'fear-greed-percentile-basis-days': '一年分位基数天数',
                'open-interest-notional-usd': 'Binance 永续持仓名义额', 'open-interest-change-24h-pct': '持仓 24 小时变化', 'positioning-state': '持仓与费率组合态',
                'divergence-escalation': '需解读的背离组合', 'divergence-liquidity-leverage': '背离·弹药收缩而空头加仓', 'divergence-flows-price': '背离·现货流出而价格未跌', 'divergence-narrative-price': '背离·看空消息未计价',
                'price-return-15m': '15 分钟价格收益', 'price-return-2h': '2 小时价格收益',
                'price-return-8h': '8 小时价格收益',
                'price-return-24h': '24 小时价格收益', 'price-return-3d': '3 天价格收益',
                'relative-return-2h': '2 小时相对收益（BTC 相对 ETH）', 'cpi-12-month-percent': 'CPI 年率', score: '评分',
                // The 市场状态 block's dollar/gold row and FRED's daily rate block, which the analysis
                // now reads as facts: every one of them needs a reader-facing name.
                'dollar-index-level': '美元指数', 'dollar-index-return-15m': '美元指数 15 分钟变化',
                'dollar-index-return-1h': '美元指数 1 小时变化', 'dollar-index-return-4h': '美元指数 4 小时变化',
                'dollar-index-return-24h': '美元指数 24 小时变化', 'gold-price-usd-oz': '黄金价格',
                'dollar-index-return-7d': '美元指数 7 天变化',
                'gold-return-24h': '黄金 24 小时变化', 'gold-return-7d': '黄金 7 天变化',
                'us-10y-yield': '美债 10 年期收益率', 'us-10y-yield-change-1d': '美债 10 年期 1 日变化',
                'us-10y-real-yield': '美债 10 年期实际利率', 'us-10y-real-yield-change-1d': '美债 10 年期实际利率 1 日变化',
                'us-2y-yield': '美债 2 年期收益率', 'us-2y-yield-change-1d': '美债 2 年期 1 日变化',
                'us-10y-breakeven-inflation': '美债 10 年期盈亏平衡通胀', 'us-10y-2y-term-spread': '10Y−2Y 期限利差',
                'policy-next-meeting-date': '下次会议日期', 'policy-implied-probability': '下次会议市场定价概率',
                'policy-implied-probability-change-24h': '概率 24 小时变化', 'policy-target-range': '政策目标区间',
                'policy-sep-median-current-year': 'SEP 本年中位', 'policy-sep-median-path': 'SEP 中位路径',
                'policy-last-decision-vote': '上次决议票型',
                // 期权偏斜（2026-11-28 进快照）：与指数口径不同，两个读数各一条事实。
                'option-skew-risk-reversal-points': 'BTC 期权偏斜（25Δ／30 天，波动点）', 'option-skew-change-5d-points': 'BTC 期权偏斜 5 日变化（波动点）',
                'option-skew-coverage-days': 'BTC 期权偏斜覆盖天数',
                'event-name': '事件', 'lifecycle-state': '生命周期', 'scheduled-date': '计划日期', 'scheduled-at': '计划时间', importance: '重要性',
                'official-release-date': '官方发布日期', actual: '实际值', previous: '前值', consensus: '市场预期', surprise: '预期差（实际−预期）',
                // 读者自己录入的数（词表与 analysisModelVocabulary 逐字一致，改一处就要改两处）：
                'reader-entered-actual': '公布值（读者自己录入）',
                'reader-entered-consensus': '市场预期（读者自己录入）',
                'reader-entered-surprise': '预期差（读者自己录入的数值算出）', 'event-excerpt': '事件摘要', 'news-sentiment': '新闻舆情'
              },
              subject: {
                stablecoins: '稳定币', BTC: 'BTC', ETH: 'ETH', market: '市场', all: '全部', 'btc-vs-eth': 'BTC 相对 ETH',
                'consumer-price-index': '消费者物价指数', 'employment-situation': '就业形势', fomc: '美联储议息',
                pce: 'PCE 物价', 'core-pce': '核心 PCE', gdp: 'GDP',
                'economic-indicator': '经济指标', 'financial-event': '金融事件', 'central-bank-activity': '央行活动',
                'usd-index': '美元指数', gold: '黄金', 'us-treasury': '美债利率',
                'no-change': '维持不变', 'hike-25': '加息 25bp', 'hike-50-plus': '加息 50bp 以上',
                'cut-25': '降息 25bp', 'cut-50-plus': '降息 50bp 以上'
              },
              // 唯一 owner 见文件头 `registeredEventNames`。
              eventName: registeredEventNames['zh-CN'],
              lifecycleState: { scheduled: '待公布', released: '已公布', cancelled: '已取消' },
              fearGreedBand: {
                'extreme-fear': '极端恐惧', fear: '恐惧', neutral: '中性', greed: '贪婪', 'extreme-greed': '极端贪婪'
              },
              positioningState: {
                'deleveraging': '去杠杆 · 多头减仓', 'short-crowded': '空头拥挤', 'long-crowded': '多头拥挤',
                'refilling': '杠杆回补 · 未拥挤', neutral: '中性', mixed: '方向分歧'
              },
              comparability: { comparable: '可比', 'not-comparable': '不可比' },
              caveat: {
                'futures-crowding-not-configured': '合约拥挤度这一路没配置', 'futures-crowding-unavailable': '合约拥挤度这次没读到', 'futures-crowding-empty': '合约拥挤度今天没有档位','futures-crowding-position-unknown': '合约拥挤度这一档判断不了现价在哪一侧',
                'max-items-truncated': '证据条数已截断', 'source-health-unavailable': '来源健康度不可用', 'query-unavailable': '查询不可用',
                'query-empty': '查询结果为空', 'evidence-unavailable': '证据不可用', 'not-comparable': '与其他数据不可比',
                'news-sentiment-unavailable': '新闻舆情不可用', 'news-sentiment-none-in-window': '这段时间没有新的强舆情（库读得到）', 'cross-asset-read-failed': '跨资产这几条腿这次没读到', 'cross-asset-legs-missing': '这几条腿这次没读到',
                'option-skew-unavailable': '期权偏斜读数不可用',
                'option-skew-coverage-short': '期权偏斜历史不足 30 天',
                'fear-greed-series-unavailable': '恐惧贪婪日序列读不到，档位与变化无从判断',
                'fear-greed-band-streak-window-capped': '档内天数已到窗口边界，只能确定至少这么多天',
                'macro-calendar-unavailable': '经济日历不可用', 'macro-calendar-empty': '经济日历为空',
                'macro-calendar-consensus-unavailable': '缺少市场预期值', 'macro-calendar-query-not-wired': '经济日历未接线',
                'reader-entered-value': '读者自己录入的数值',
                'tier1-absent-in-month': '本月没有一级指标发布',
                'observed-unverified': '来源身份未验证', 'provider-title-is-display-name': '事件名取自提供方标题',
                'provider-surprise-not-comparable': '预期差不可计算', 'provider-observation-identity-missing': '日历观测缺少稳定身份',
                'provider-observation-page-unavailable': '日历观测不可用', 'provider-observation-pages-truncated': '日历观测分页已截断',
                'provider-observations-truncated': '日历观测条数已截断', 'etf-unavailable': 'ETF 数据不可用',
                'sentiment-not-computed-as-of': '情绪指标尚未计算', 'domain-not-requested': '未请求该域', 'query-not-run': '尚未执行查询',
                'official-time-not-published': '官方未公布时间', 'official-timezone-not-published': '官方未公布时区',
                'official-period-not-published-in-ics': '官方未公布统计期', 'official-value-revised': '官方值已修订',
                'manual-ics-import': '手工导入日历', 'bls-python-schedule': 'BLS 自动排期', 'bea-official-rss-release-page': 'BEA 官方发布页',
                'us-cash-session': '仅美股现金时段', 'tokenized-index-proxy': '代币化指数代理',
                'official-daily-close': '官方日频收盘，可能滞后数个交易日', 'synthetic-dollar-index': '合成美元指数（非官方 ICE 指数）',
                'provider-time-series': '提供方时间序列（按提供方周期成 bar）', 'query-stale': '读数已过期，不作为当前值',
                'macro-rates-mixed-observation-dates': '两条日频序列观察日不一致，不计算差值',
                'policy-path-unavailable': '政策路径数据不可用', 'policy-path-facts-truncated': '政策路径事实已截断',
                'policy-path-24h-change-unavailable': '概率 24 小时变化尚未可得', 'policy-path-sep-unavailable': 'SEP 中位数不可用',
                'policy-path-target-range-unavailable': '政策目标区间不可用', 'policy-path-source-url-invalid': '政策路径来源链接无效',
                'odds-are-market-pricing': '预测市场盘口，不是官方预期', 'projections-from-latest-sep-meeting': 'SEP 属最近一次发布会议'
              },
              term: { consensus: '市场预期值', actual: '实际值', previous: '前值', stablecoins: '稳定币' }
            }
          },
          calendarCard: {
            title: '接下来要看的', todaySection: '最近已公布', emptyLatest: '最新一天没有已公布的一级/二级指标',
            /* 与 `market.unknownCountry` 是同一个事实的两处文案；两处必须逐字相同（守卫在 `MarketCalendarCard.test.tsx`）。 */
            unknownCountry: '未知国家',
            empty: '未来 7 天无高重要性事件', unavailable: '日历数据暂不可用', refresh: '刷新',
            loading: '正在读取日历…', staleNotice: '最新一次读取没有完成，下面是上一次的读数。',
            releasedEmpty: '最近 {days} 天内没有已公布的事件',
            awaitingData: '已到发布时刻，等待实际值',
            // 「±30 分」反应那一行的标签（原型 ④）。三条线的名字用跨资产那份词表。
            reactionHint: '这次发布前后各 30 分钟的相对变化（不是因果判断）',
            dxy: '美元',
            // 卡片左栏只有 84px：这里用比日历页更短的分类标签，长标签会溢出到卡片外被裁掉。
            categories: { 'economic-indicator': '经济指标', 'financial-event': '金融事件', 'central-bank-activity': '央行活动' },
            openCalendar: '打开经济日历', switchToAgent: '切换到市场解读 Agent', switchToCalendar: '切换到日历卡片',
            openEventInCalendar: '在日历中打开该事件：{name}',
            collapseAgent: '收起 Agent', expandAgent: '打开市场解读 Agent', closeAgent: '关闭', agentTitle: '市场解读 Agent', clearConversation: '清空', copyEvent: '复制 {name}', eventContext: { heading: '选中事件', state: '状态', released: '已公布', upcoming: '待公布', cancelled: '已取消', missing: '未公布', related: '同期事件', factsHeading: '系统当前事实', factsUnavailable: '系统当前没有这条事件的数据，请勿据此推断', factsPartial: '以下事实不完整，缺失处请直说缺失', factsEvidence: '证据引用',
              /* 「读不到」与「读到了但没有这条」必须分开（2026-11-14）。这句只在前者出现。 */
              factsUnreadable: '这段时间的日历没读到，本次不含日历事实' }, importanceHigh: '高重要性', timePending: '时间待定',
            /* 名单之外还有事件、只是来源没给重要性：不列入，但不能让读者以为名单就是全部。 */
            filterNote: '只显示一二级指标与高重要性事件',
            surprise: { beat: '超预期', miss: '低于预期', inline: '符合预期', unavailable: '无一致预期', notComparable: '预期差不可比' }
          },
          analysisTimeline: {
            retryAnalysis: '重试分析', attemptFailed: '上次分析未发布',
            postGeneration: '生成帖子', postGenerationRunning: '生成中',
            failureReasons: { 'analysis-trigger-ledger-unreadable': '这次没读到触发记录（我们这边读取失败），分析没有继续。请重试。', 'analysis-invalid-output-schema': '这一版没通过校验，具体是哪一处已记在详情里；可以点「重新分析」再跑一次。', 'analysis-invalid-json': '模型返回的不是合法 JSON（可能被截断），本次未发布，请重试。', 'analysis-missing-evidence': '这一版的输出和本次冻结的证据对不上（引用了证据里没有的编号，或正文写法不合规），所以没有发布。可以点「重新分析」再跑一次。', failureAuthor: '{who} 这一版：', failureAuthorUnknown: '这次没记录是谁写的：', 'analysis-provider-not-ready': '还没有可用的模型，这次分析没有开始。请确认所选模型可用。', 'analysis-provider-error': '模型服务返回错误，这次分析没有完成，请稍后重试。', 'analysis-timeout': '模型调用超时，请重试。', 'analysis-empty-answer': '模型这次没有给出回答，请重试。', 'analysis-event-stale': '这条新闻讲的事已经过去很久（超过时效），没有判读、也没有推送。', 'analysis-cancelled': '分析被中断（应用关闭或任务取消），请重试。' },
            /**
             * 「立即分析」的链路下拉（用户 2026-12-07 09:5x）：点立即分析先选跑哪一档。
             * 五项＝能**空跑**的五条链路；辰龙（要绑一场具体发布）与申猴（按新闻条目触发）不在里面，
             * 守卫钉住。徽记由组件从时间轴同一张表取，这里只写名字。
             */
            /** 失败页上「请求被拒」那一栏（用户 2026-12-07）：角标与运行失败不同，每行说清哪一档、为什么。 */
            requestRefusals: {
              title: '没跑起来（请求被拒）', badge: '没跑起来',
              rows: {
                'analysis-event-group-not-found': '这一档今天还没有自己的组，请求没有开始',
                'analysis-not-eligible': '现在没有可分析的条目，请求没有开始',
                'analysis-not-enabled': '分析总开关是关的，请求没有开始',
                'analysis-provider-not-ready': '还没有可用的模型，请求没有开始',
                'analysis-already-available': '同一档正在跑（或已有结论），这次没有再排',
                'analysis-run-rejected': '这次跑过了但没成，原因在下面那条运行失败里',
                'analysis-invalid-request': '这次请求的形状不对（我们这边的问题），没有开始'
              },
              fallback: '这次请求没通过（原因：{code}）；可以稍后重试，或先看「最近一次判定」。'
            },
            runTarget: {
              aria: '选择这次分析跑哪一项',
              options: {
                'market-state': '子鼠 · 行情观察台（盘中）',
                'market-state-weekly': '子鼠 · 行情观察台（每周）',
                'fear-greed': '寅虎 · 恐惧贪婪',
                capital: '未羊 · 资金面',
                'open-interest': '戌狗 · 永续持仓',
                scheduledOpen: '酉鸡 · 开盘钟楼'
              },
              /* 丑牛四个任务的测试按钮（用户 2026-12-15）：与上面六档同一个下拉，但不是分析运行。 */
              ox: {
                broadcast: '丑牛 · 播报',
                preReleaseBackfill: '丑牛 · 事前补值',
                postReleaseValues: '丑牛 · 事后获取发布值或结论',
                interpretation: '丑牛 · 解读'
              },
              oxReceipt: {
                running: '正在跑一拍…',
                completed: '这一拍派出 {count} 条',
                skipped: '已有一条在跑，这次没有重复派发',
                failed: '没跑成（{code}），原因已记日志'
              }
            },
            /**
             * 失败详情（用户 2026-11-30）：具名原因、打开会话、模型原始输出。
             * 原因按 `failure_detail_code` 分档说；「没记录」与「没原因」是两句话。
             */
            failure: {
              title: '这次为什么失败',
              sections: { conclusion: '结论', knownFacts: '事实引用', transmissionHypotheses: '传导假设', marketReaction: '行情反应', supportingEvidence: '支持证据', counterEvidence: '反向证据', scenarios: '情景', directions: '操作方向', nextCatalysts: '后续催化剂', dataCaveats: '数据限制', evidenceRefs: '证据清单', divergences: '背离立场' },
              shapeSection: '模型把「{section}」这一块的字段写错了。这一块要求这些键：{keys}。',
              shapeSectionNoKeys: '模型把「{section}」这一块写错了。',
              shapeTopLevel: '模型输出的顶层字段不对：{details}。',
              missing: '缺 {keys}',
              extra: '多了 {keys}',
              code: '这次没跑成（原因：{code}）；可以点「重新分析」再跑一次。',
              notRecorded: '这次没有记录失败原因（旧版本运行）',
              dialogue: {
                template: '{question}：{reason}。',
                /** 有具体值时用这一句：读者要知道是「哪个数」编的，不是只有一句「对不上」。 */
                numberNotTraced: '{question}：写到的数字 {value}，在本次运行记下的读数里找不到出处。',
                unknownQuestion: '这次盘口分析的某一问',
                unknownReason: '没有拿到可用的回答',
                questions: {
                  previous: '第一问（过去 8 小时怎么走）', judgement: '第二问（是什么在主导）',
                  expectation: '第三问（后面 8 小时预期）', plan: '第四问（怎么做）', chip: '第五问（方向）'
                },
                reasons: {
                  timeout: '没等到回答（超时）', 'empty-answer': '模型没有给出回答',
                  'number-not-traced': '写到的数字在本次运行记下的读数里找不到出处',
                  'model-not-ready': '模型还没就绪',
                  'text-invoker-missing': '调用通路没接上（我们这边的问题）', threw: '调用中断了', 'invalid-json': '的回答读不出来（既不是 JSON 也不像人话）'
                }
              },
              details: { 'analysis-macro-release-missing-field': '这条分析没把这场发布讲全：要么正文没有引用这场发布，要么实际值/预期/前值三条读数没都进到结论里，已拒绝发布。', 'analysis-sentiment-without-news-fact': '这条解读只引了行情读数，没有引用触发它的那条新闻，已拒绝发布。至少要有一条说明那条新闻与这次判断的关系。', 'trigger-ledger-unreadable': '这次运行对应的触发记录读不到，属于我们这边的读取失败，不是模型写错。请重试。', 'analysis-market-state-without-trigger-leg': '这条分析没引用触发它的那条腿的读数（纳指 / BTC / ETH / 美元 / 黄金之一），已拒绝发布。三条周期建议里至少有一条要说明这条腿当时怎么走。', 'analysis-direction-not-allowed': '三周期操作方向里出现了「暂不判断」或「信号冲突」，已拒绝发布。三个周期都必须给出可执行方向（偏多 / 偏空 / 震荡）。', 'analysis-markup-in-body': '这一版的正文里带上了网页标记（折叠标签）。模型把界面该做的事写进了正文，所以没有发布。正文只需小标题与内容；可以点「重新分析」再跑一次。', 'analysis-raw-instant-in-body': '这一版的正文里写了机器时刻（例如 2026-12-06T00:00:00.000Z）。这种写法读不懂，读者看到的时刻应由界面统一格式化，所以没有发布。可以点「重新分析」再跑一次。', 'analysis-internal-code-in-body': '这一版的正文里出现了内部原因码（例如 option-skew-query-unavailable）。读者看到的是人话，缺数据要写「这次没拿到」并说清哪一块，所以没有发布。可以点「重新分析」再跑一次。', 'http-429': '模型服务限流（429），这次没跑完。', 'http-4xx': '模型服务拒绝了这次请求（4xx）。', 'http-5xx': '模型服务返回了服务端错误（5xx）。', 'connect-failed': '连不上模型服务（连接被拒绝或中断）。', 'gateway-timeout': '模型调用超时，预算用完还没返回。', 'upstream-aborted': '这次调用被上游按预算切断了（约 55 秒以上）。', 'network-not-ready': '启动时网络还没就绪，这次请求没发出去。', 'model-not-selected': '这次没解析出要用的模型，请求没发出去。', 'provider-other': '模型服务返回错误，原因无法再细分。', 'runtime-stopped': '应用在这次分析中途退出，运行被中断。', 'run-stalled': '这次运行卡住超时，被判定为失败。', 'restart-expired': '重启后这次分析已过期，没有再补跑。', 'news-trigger-retired': '触发它的那条新闻已被取代，这次分析作废。' },
              sessionEntry: { open: '打开这次会话', aria: '打开这次分析的会话', notOpened: '这次没有打开这条会话', loading: '正在确认会话…' },
              rawOutput: { title: '模型原始输出', loading: '正在读取…', empty: '这次没有留下模型输出', absent: '这次调用没有留下输出', corrupt: '这段输出读不出来（归档损坏）', withheld: '这段输出被扣下了（可能含凭据）', truncated: '只显示前 {count} 个字符', redacted: '原文里有凭据，已替换成 [REDACTED]', call: '第 {n} 次调用', unreadable: '这次运行的输出读不到', retry: '重试' }
            },
            /**
             * 牌子上的「分析到哪一步」。状态只有六句，`skipped` / `failed` / `stopped` 各自再带原因：
             * 前两个的原因来自两张不同的码表（账本的 signal-* / 运行的 analysis-*），第三个是中性
             * 停下的三句。码本身不上屏，查不到才落「原因没记录」。
             */
            narrativeChipDirectionOnly: '{direction}', triggerStatus: { label: '最近一次判定', since: '起', signalBasisRule: '{rule}（{day}）', signalBasisRuleNoDay: '{rule}', signalBasisSeparator: ' · ', slotOpen: '开盘 ', slotDelayed: '延迟补跑', slotOnTime: '准时开跑', slotLateBy: '这次晚 {minutes} 分 {seconds} 秒开跑', slotLateByMinutes: '这次晚 {minutes} 分开跑', reasons: signalTriggerReasonText['zh-CN'] },
            loadMore: '加载更多', selectEntry: '选择一个时间轴节点查看详情。',
            /** 日报那一行的可访问名（用户 2026-12-04）：整行可点，读屏要说得清打开的是**哪一期**。 */
            openBriefingEdition: '打开 {time} 这一期日报',
            /** 日报行失败那一句：原因取日报自己的码表，查不到就照实说「没有记录」，裸码不上屏。 */
            briefingFailed: '这一期日报没有生成出来（{reason}）。点开可以看这一期的生成记录。',
            briefingFailedUnknownReason: '原因没有记录',
            /** 日历播报那一行的可访问名：点它去日历看那一场。 */
            openCalendarBroadcast: '打开 {time} 的日历播报',
            /**
             * 殿里的「播报尝试」复盘区（界面设计 2026-12-09 签）：失败码必须显性可见；
             * 档位写产品词、不露枚举值；同一批的「第 k 次」只能从这一列读。
             */
            broadcastAttempts: {
              title: '播报尝试 · {count} 次',
              /** 失败行行尾的动作（用户 2026-12-10）：重排这一批。 */
              retry: '再试一次',
              retrying: '重试中',
              retried: '已重试',
              allDeliveredMeta: '{count} 次全部交付',
              batchHeader: '{time} · {mode} · 试了 {attempts} 次，{delivered} 次交付',
              batchHeaderAllDelivered: '{time} · {mode} · {attempts} 次全部交付',
              triggerMode: { manual: '手动', auto: '自动' },
              attemptNo: '第 {n} 次',
              delivered: '已交付',
              failed: '失败',
              objectMany: '{name} 等 {count} 条',
              objectCountOnly: '{count} 条',
              tiers: { '24h': '收盘播报', '2h': '两小时播报', '1h': '每小时播报', '10min': '十分钟播报', manual: '手动', daytype: '日型播报', other: '未知档位' }
            },
            /**
             * DSH 报错翻成读者句子（用户 2026-12-05「dsh 的报错是要发通知的」）。
             * 任务级失败复用它所属任务既有的那条通知，只有系统级（额度/DSH 没在跑）另发一条。
             */
            dshFailure: {
              quota: '模型额度用尽了，今天这几条分析都没跑成；充值后会自动恢复。',
              unavailable: '本地 AI 运行环境没在跑，这次没生成；重启应用后会恢复。',
              unauthorized: '本地 AI 的连接凭据不被接受，这次没生成；需要在设置里重新确认。',
              'bot-not-found': '没找到这个角色的会话，这次没生成；重新打开「AI（直连）」会重建。',
              'route-not-found': '本地 AI 的接口地址对不上，这次没生成；这是版本不匹配，重启或更新后会恢复。',
              'headers-too-large': '本地 AI 服务的握手被拒（请求头过大），这条消息没有发出去；重试一次。',
              // 冷启动那一档（用户 2026-12-08 05:2x）：读者要做的是「过几秒重试」，不是检查模型。
              'not-ready': '本地 AI 刚启动还没准备好，这条消息没有发出去；过几秒重试就会恢复。',
              'send-timeout': '消息没能送进本地 AI（等了很久没有回应），这次没生成；重试一次。',
              'read-timeout': '本地 AI 收下了消息，但读不到它的回答，这次没生成；重试一次。',
              'run-timeout': '这次等太久没等到回答，已经停下。',
              // 「从未开始」与「跑了但卡住」分开：前者立刻重试有意义（用户 2026-12-05 的报错分层）。
              'run-not-started': '本地 AI 一直没有开始处理这条，这次没生成；再试一次通常就会开始。',
              'run-failed': 'AI 这次报错了，这条没生成。',
              'run-stopped': '这次生成被中途停掉了。',
              'empty-output': 'AI 这次的回答是空的，这条没生成。',
              'output-truncated': 'AI 这次只回了一半，没有拿它当结果。'
            },
            // 时间轴跨事件组：同一屏出现多个事件时，每行标出它属于哪条事件、在说什么，
            // 否则相隔几十秒的两条结论（一条消息面、一条宏观）看起来像重复发布。
            groupTypes: { macro: '宏观', 'market-reaction': '行情反应', capital: '资金面', sentiment: '消息面', funding: '资金费率', 'cross-asset': '跨资产' },
            /** 新闻分组里那行标题是**背景**，不是触发（用户 2026-11-21）；类型标签与它分两行。 */
            groupBackground: '背景新闻：{title}',
            settings: '设置', settingsTitle: 'AI 分析设置', analysisEnabled: '开启 AI 分析',
            analysisEnabledHint: '关闭后不再自动分析，也不会调用模型。', analysisModel: '分析模型', modelFollowDefault: '跟随默认助手模型', followsDefaultPrefix: '跟随默认：',
            enableAnalysis: '开启 AI 分析', analysisOffHint: 'AI 分析已关闭。历史分析仍保留，开启后才会生成新的分析。',
            refusalModelUnconfigured: '没有可用的默认助手模型，请先在设置里选择分析模型。', refusalModelUnavailable: '所选模型当前不可用，请换一个模型。',
            refusalFailed: '保存失败，请重试。', saving: '保存中…', save: '保存', cancel: '取消',
            entry: '消息分析 / 时间轴', description: '查看已发布的分析摘要、预测与证据覆盖',
            workspaceLabel: '— MARKET ANALYSIS', title: 'AI 情报分析', back: '返回 Agent', loading: '正在加载消息分析…', unavailable: '分析详情暂不可用。', empty: '暂无已发布的消息分析。', noFailedRuns: '近期没有失败的解析。', requestInitialAnalysis: '生成首次分析', refreshAnalysis: '立即分析', initialAnalysisQueued: '首次分析已入队，完成后会自动更新。', initialAnalysisUnavailable: '当前没有符合条件的已发布情报可分析。', initialAnalysisFailed: '首次分析任务启动失败，请刷新后重试。', analysisRefreshAlreadyAvailable: '已有最新分析，无需重新分析。', analysisWeeklyAlreadyRan: '本周已经跑过，这次没有再跑。', analysisPublished: '已发布：这次分析已经出现在列表最上面。', analysisStillRunning: '分析仍在运行：已停止等待，完成后会自动出现在列表里。', analysisRefreshFailed: '这次没跑成。可以点「重新分析」再点一次；具体原因已记进诊断日志。', analysisRefreshStale: '这次刷新没读出来，下面是上一次的读数。', analysisPreparing: '正在准备数据，这次不用再点：冻结还在跑，完成或失败都会自己出现在列表里。', analysisInternalFailure: '这次分析没能开始：内部校验没通过，重试通常没用；原始原因已记进日志。', analysisServiceNotReady: '分析服务正在启动，请稍后重试。', analysisProviderNotReady: '还没有可用的模型，请到设置里选择模型后再试。', analysisInsufficientEvidence: '这条内容的原始记录已不在保留期，无法基于它分析；请用最新一条重新分析。', timeline: '分析时间轴', tabSuccess: '成功', tabFailed: '失败', tabsAria: '分析记录', detail: '分析详情', dismissError: '关闭提示',
            eventGroup: '事件组', analysisRun: '分析运行', summaryVersion: '摘要版本', evidenceCount: '证据数量', asOf: '分析时点', dataCutoff: '数据限制', conclusion: 'AI 结论', confirmedFacts: '已确认事实', transmission: '传导判断', marketReaction: '市场反应', noMarketReaction: '当前没有可比行情证据，暂不判断市场方向。', supportingEvidence: '支撑证据', counterEvidence: '反向证据', catalysts: '后续关注', auditInfo: '查看审计信息', prediction: '预测', noPrediction: '该摘要暂无预测。', conditions: '条件', invalidation: '失效条件', verificationDue: '验证截止', agentUnavailable: '追问 Agent 将在下一阶段启用。', conclusionLanguageNote: '这条结论生成时是{language}，切换界面语言不会重新生成。', conclusionLanguageLabel: '语言说明', regenerateConclusion: '重新生成', regenerateConclusionRunning: '正在重新生成…', regenerateConclusionPublished: '已生成新的一条结论；旧的那条保留，仍可回看。',
            status: { published: '已发布', stale: '已过期', superseded: '已替代', running: '正在解析', failed: '解析失败', pending: '待验证', confirmed: '已确认', 'partially-confirmed': '部分确认', invalidated: '已失效', expired: '已到期', 'insufficient-data': '数据不足' }
          },
          newsSentiment: {
            hotTopics: {
              tabSentiment: '舆情',
              tabPatrol: '热点巡榜',
              tabDaily: '每日综述',
              tabsLabel: '热点视图',
              loading: '正在读取…',
              noChange: '这一轮榜单没有变化，没有叫申猴',
              changeTitle: '这一轮变化',
              newTopics: '新进榜',
              dropped: '掉榜',
              surges: '讨论数跃升',
              /* 一行里的可见标点都在模板里：JSX 只传数字，拼句子归文案表。 */
              roundSummary: '{newTopics} {newCount} · {dropped} {droppedCount} · {surges} {surgeCount}',
              changeLine: '{newTopics}：{newCount} · {dropped}：{droppedCount} · {surges}：{surgeCount}',
              interpretationTitle: '申猴判读',
              noInterpretation: '这一轮没有判读',
              postWorthyTitle: '这一轮标出的值得发帖',
              postWorthyEmpty: '这一轮没有值得发帖的话题',
              postWorthyReason: '理由：{reason}',
              failurePrefix: '这一轮叫了申猴，但没读出判读结果：',
              degradedPrefix: '这一轮没判出来：',
              failureTimeout: '模型服务超时',
              failureBudget: '额度用尽',
              failureUnavailable: '模型服务不可用',
              failureModelOff: '本地模型未启用',
              failureEmpty: '返回为空',
              failureOther: '其他原因',
              dailyTodayTitle: '今天',
              dailySlotMissing: '这个时段还没有综述',
              dailyHistoryTitle: '更早的综述',
              agentCalled: '这一轮叫了申猴',
              agentNotCalled: '这一轮没叫申猴'
            },
            title: '重点舆情',
            // 原来这里叫「全部」，但查询一次最多返回 100 条：窗口名必须说出上限，否则读者以为
            // 看到的是全部历史。`MI-5-D6`。
            windowAll: '最近 100 条',
            loading: '正在读取舆情…',
            unavailable: '舆情暂时不可用。',
            staleRead: '这次刷新没读出来，下面是上一次的读数。',
            // 打分模型暂停（页面 2026-12-11 签字）：自己关的与坏了必须两句话，且都不带按钮、不带时刻。
            scoringPaused: {
              unavailable: '打分模型暂时不可用，判定暂停',
              off: '打分模型已关闭，判定暂停'
            },
            retry: '重试',
            refresh: '刷新',
            labels: { bullish: '偏多', bearish: '偏空', neutral: '中性', mixed: '分歧' },
            // 规则判断的四个词只在这里一份：列表角标、详情判据、可访问名都用它，不另造第二个同义词。
            // 「不会推送手机」只指手机这一条：手机推送（旧的舆情提醒）已随评分侧链退役；桌面 `news.item-arrived` 不认 engine，
            // 规则判定仍可能弹桌面，所以整句里不许省掉「手机」。
            engine: {
              model: '模型',
              basis: '判据'
            },
            neutralFilter: { label: '中性', all: '带中性', exclude: '不带中性' },
            // 仅用于「整行即动作」那两处的可访问名（`aria-label`），不显示在界面上。
            openItem: '打开这条舆情：{title}',
            // 整行是一个按钮，`aria-label` 会覆盖行内文字：这句「为什么没自动分析」要进可访问名，
            // 否则对读屏读者它等于不存在（界面设计 2026-11-27 签字要求）。
            openItemWithAnalysis: '打开这条舆情：{title}（{analysis}）',
            // 与「数据已过期 · 最后更新 {time}」同一个字段（latestKnownItemAt）、同一个格式化器，
            // 两处永远指向同一时刻。
            updatedAt: '更新于 {time}',
            // 舆情卡上「这条为什么没自动分析」那一行（用户 2026-11-27 定：被拒的新闻时间轴上没有
            // 那一行，解释只能落在卡片上）。原因码是模块闸自己的 `sentiment-*`，码不上屏。
            autoAnalysis: {
              label: '未触发',
              separator: '：',
              reasonUnknown: '原因没记录',
              noRecord: '没有触发记录',
              queued: '已排上队',
              running: '正在分析',
              reasons: {
                ...signalTriggerReasonText['zh-CN'],
                'sentiment-rules-engine': '规则判断，不触发自动分析',
                'sentiment-below-magnitude': '量级不到进列表的门槛',
                'sentiment-magnitude-absent': '还没有量级判定',
                'deep-read-declined': '不值得深读',
                'sentiment-no-story-key': '挑不出实体，无法归并',
                'sentiment-stale': '发布已超过 3 小时',
                'sentiment-before-enabled': '早于自动分析启用的时刻',
                'sentiment-invalid-time': '时间读不出来，不判断',
                'sentiment-no-judgment': '这条新闻的判定暂时读不到'
              }
            },
            settings: '舆情设置',
            drawer: {
              title: '舆情',
              filters: { direction: '方向', source: '来源', scope: '对象', all: '不限' },
              scope: { market: '全市场', BTC: 'BTC', ETH: 'ETH' },
              columns: { time: '时间', title: '标题', polarity: '方向', source: '来源', symbols: '标的' },
              detail: { evidence: '证据引文', audience: '谁最关心', reason: '结论', body: '原文', expandBody: '展开全文', collapseBody: '收起', backoffNotice: '连续几次没跑成，自动分析已暂停；手动分析成功一次即可恢复。', analyseNow: '立即分析', strength: '强度', confidence: '置信', noBody: '仅依据标题与摘要判断', prompt: '提示词', openOriginal: '原文链接' },
              emptyFiltered: '当前筛选没有结果。',
              moreActions: '更多操作',
              clearFilters: '清除筛选',
              loadMore: '加载更多',
              settings: '设置',
              // 右键菜单的「AI 解读」四态（动作名，不是节标题）。
              menuInterpretation: 'AI 解读',
              menuInterpretationView: '查看 AI 解读',
              menuInterpretationAgain: '再次解读'
            },
            availability: {
              missing: '还没有配置来源',
              disabled: '来源没有启用',
              unreadable: '暂时读不到',
              actionConfigure: '去配置',
              actionEnable: '去启用',
              actionRetry: '再试一次',
              reasonAria: '为什么这样显示',
              reasonMissing: '四个新闻源都不在已配置的来源里。',
              reasonDisabled: '四个新闻源都没有启用；启用之后这里才有内容。',
              reasonFailed: '四个新闻源都启用着，但这次采集失败。',
              reasonNeverRan: '四个新闻源都启用着，但还没有跑过一次。'
            },
            settingsModal: {
              title: '舆情设置',
              modelScoring: '使用模型判断新闻方向',
              model: '判断模型',
              followFast: '跟随快速模型：{name}',
              fastUnset: '模型服务里还没有设置快速模型',
              rescore: '重新评分已有条目', rescoring: '正在加入队列…', rescored: '已加入队列，完成后刷新查看。', rescoreFailed: '重新评分失败，请重试。',
              rebuild: '重新抓取所有正文', rebuilding: '正在清空并重建…', rebuilt: '已清空正文与判断并重新抓取，稍后刷新。', rebuildFailed: '重建失败，请重试。',
              rebuiltWithCopy: '旧库已原样留存一份副本，新库已建好。刷新本页即可使用新库。',
              save: '保存',
              cancel: '取消',
              saved: '已保存',
              failed: '保存失败'
            }
          },
          analysisDrawer: { title: '分析时间轴', open: '分析时间轴', failureList: '失败明细', close: '关闭' },
          dashboard: {
            workLog: workLogText['zh-CN'],
            cockpit: {
              title: '戌狗 · 合约驾驶舱',
              cardName: '合约驾驶舱',
              cardInfoAria: '这张卡怎么看',
              cardInfo: '三只表与价位尺读的是库里的整点快照；清算相关为估算，非交易所强平数据。口径与来源在详情里。',
              assetGroup: '驾驶舱看哪个资产',
              assetBtc: 'BTC',
              assetEth: 'ETH',
              obsPrefix: 'OBS',
              notConnected: '未接',
              cellMissing: '没配置',
              cellDisabled: '未启用',
              cellUnreadable: '没读到',
              sourceDisabled: '{source} 没启用',
              fundingSourceName: '币安永续',
              fundingLoading: '正在读',
              fundingEmpty: '这段时间没有',
              /** 清算在回落现取（库空）时中表那格的那一句：与「未接」分开。 */
              liquidationLoading: '正在取清算',
              dialFlow: '钱在怎么动',
              flowSubNotConnected: '流入',
              flowIn: '流入',
              flowOut: '流出',
              flowFlat: '走平',
              dialRisk: '哪里会炸',
              dialRemaining: '钱还剩多少',
              /* 现价取自库里快照时的时刻前缀（2026-12-14 三级回退）。 */
              snapshotAsOf: '数据 {time}',
              /* 卡面兜底（没拿到任何宿主数据）时的显式标记（2026-12-14）。 */
              sampleValuesNote: '样例值',
              range7d: '近 7 日 {range}',
              deltaWindow: '24h',
              funding: '资金费率',
              ratios: '多空比',
              ratioTopAccounts: '大户账户',
              ratioAllAccounts: '全账户',
              ratioTopPositions: '大户持仓',
              railNotConnected: '清算价位 未接',
              openAria: '打开合约驾驶舱详情'
            },
            cockpitDrawer: {
              title: '戌狗 · 合约驾驶舱',
              headerMeta: '读数 {time} · {count} 段',
              headerMetaNoTime: '{count} 段',
              sectionInfoAria: '这一段怎么看',
              assetBtc: 'BTC',
              assetEth: 'ETH',
              assetLabel: '标的 {asset}',
              asOfLabel: '读数 {time}',
              entry: '打开合约驾驶舱详情',
              navLabel: '抽屉内跳转',
              nav: {
                dials: '三只表', map: '清算地图', heatmap: '热力图', liquidation: '强平',
                liquidations: '爆仓柱', orders: '实时爆仓', series: '持仓与费率',
                ratios: '多空比', footprint: '密集带', whales: '巨鲸'
              },
              anchorDials: '三只表',
              /* 三只表放大后每只表自己的名字：与卡面同一句话（`cockpit.dialFlow` 等），不另起措辞。 */
              dialFlow: '钱在怎么动',
              dialRisk: '哪里会炸',
              dialRemaining: '钱还剩多少',
              /* 中表量程（2026-12-10）：按当天两侧距离自适应，写在表下。 */
              dialRange: '量程 ±{value}%',
              snapshotAsOf: '数据 {time}',
              /* 段级/抽屉级状态灯的句子（用户 2026-12-10）：一段一条、按原因分，不许再说「这张卡」。 */
              sectionLightOk: '这一段的数据已连通',
              sectionLightWarn: '这一段有一部分数据没到',
              sectionLightBad: '这一段的数据没读到（{code}）',
              sectionLightDisabled: '这一段的数据源没启用',
              sectionLightEmpty: '这一段时间窗里没有数据',
              sectionLightAbsent: '这一段的数据都未接',
              sectionLightLoading: '这一段正在读',
              drawerLightOk: '九段数据都连通',
              drawerLightBad: '关键数据没读到',
              drawerLightGaps: '{count} 段有缺口：{names}',
              drawerLightAllMuted: '九段数据都未接',
              sectionNameSeparator: '、',
              anchorSeries: '持仓与费率',
              anchorFunding: '资金费率',
              notConnected: '未接',
              anchorRatios: '多空比',
              anchorFootprint: '成交密集带',
              anchorLiquidation: '强平判定',
              sectionDials: '钱在怎么动 · 哪里会炸 · 钱还剩多少',
              sectionSeries: '持仓名义额与资金费率',
              sectionSeriesHow: '橙线是持仓名义额、紫线是费率：两条一起走说明加仓在花钱，一条走价格却不跟就是拥挤',
              sectionRatiosHow: '三条线一起看：都在 1 之上是多头占优，分岔说明大户和全市场看法不一样',
              sectionFootprintHow: '看最粗那一条落在哪个价位：那是这七天成交堆得最多的地方',
              sectionLiquidationHow: '近 24 小时价格穿过清算密集区就是命中；没命中就写没有命中',
              liquidationHit: '近 24 小时命中 {count} 次清算密集区',
              liquidationNone: '近 24 小时没有命中',
              /* 抽屉第 ⑤ 段的结论行：段标题已经写着「强平判定」，这一行不再重复它（2026-12-09 真机）。 */
              verdictZero: '近 24 小时：0 次',
              bannerPositioningFailed: '持仓读数读不到',
              bannerStaleExtras: '爆仓 / 巨鲸数据偏旧',
              bannerMore: '另有 {count} 项提示',
              bannerAssetNotice: '当前为 ETH 视图',
              bannerRetry: '重试',
              verdictHit: '近 24 小时：{count} 次 · 最大单笔 {max}',
              liquidationVerdictNoHit: '近 24 小时：没有命中',
              liquidationVerdictUnreadable: '近 24 小时：这次没读到判定，说不出有没有命中',
              liquidationVerdictInsufficient: '近 24 小时：成交量那一项不齐，这次不下结论',
              /* 第 ⑥–⑧ 段（2026-12-09）：爆仓历史柱、实时爆仓列表、巨鲸持仓。 */
              anchorLiquidationBars: '爆仓历史柱',
              anchorOrders: '实时爆仓列表',
              anchorWhale: '巨鲸持仓',
              sectionLiquidationBarsHow: '柱子越高说明这一小时被强平的钱越多：红在下、绿在上，同一条美元轴上比',
              sectionOrdersHow: '一行一笔，看最近这一批里金额最大的那些，感受当下的节奏',
              sectionWhaleHow: '按价格档看两头大户的仓位堆在哪；下面是同一批里最大的几笔',
              liquidationBarsPeak: '最高 {value}／桶 · 共 {count} 桶 · {from} → {to}',
              /* 悬停浮层的三段标签（2026-12-09）：时刻 + 空单 + 多单 + 合计。 */
              barsTipShort: '空单爆仓',
              barsTipLong: '多单爆仓',
              barsTipTotal: '合计',
              ordersScope: '最近 100 条 · 单所样本',
              whaleScope: '仅 Hyperliquid 链上样本，非全市场',
              extrasEmpty: '这段时间没有记录',
              sideLong: '多',
              sideShort: '空',
              baseUnit: '枚',
              anchorHeatmap: '清算热力图',
              sectionHeatmapHow: '横着是时间、竖着是价位：颜色越深那一格堆的待清算金额越大，现价上下都看得见',
              heatmapEstimate: '估算 · 非交易所强平数据',
              /* 热力图图例与悬停（2026-12-10 用户「看不懂」）：方向、空格含义、现价、空格读数。 */
              heatmapPriceNow: '现价',
              heatmapLegendPrefix: '待清算',
              heatmapLegendBrighter: '颜色越亮＝该价位的待清算越多',
              heatmapLegendEmpty: '空格＝该价位该小时没有待清算',
              heatmapCellEmpty: '无数据',
              anchorMap: '清算地图',
              sectionMapHow: '一个价位一根柱：柱越高那个价位等着的清算越多；虚线是现价，两条累计线看两边堆得多重',
              mapZoneBelow: '下方最大清算区',
              mapZoneAbove: '上方最大清算区',
              mapLegendLong: '多单累计',
              mapLegendShort: '空单累计',
              mapLeverageNote: '不分杠杆档（源里没有杠杆维度）',
              mapNoStackNote: '每个价位只有一个总额，无法按档叠加',
              unitWan: '万',
              unitYi: '亿',
              mapBarLow: '柱子：小档',
              mapBarMid: '柱子：中档',
              mapBarHigh: '柱子：大档',
              sourceTitle: '口径与来源',
              /* 来源句：只说这次的读数从哪来；估算只提两块（密集带里的清算层、清算地图）——
                 爆仓额还没有数据源，不许先写成「已估算」。观测时刻不重复（抽屉头已有）。 */
              sourceVenues: '数据：币安 USDT-M 行情 ／ 0xRouter（估算类已在各图内标注）',
              sourceBands: '成交密集带与清算层是模型估算，不是交易所强平数据'
            },
            signalAnalysis: {
              label: '分析到哪一步',
              states: {
                published: '分析已出，可以在时间轴里看到',
                skipped: '这次没有分析',
                failed: '分析了但没成'
                // 没有 `stopped` 这一行：这一支**直接返回原因句**，外层状态句永远不上屏。
              },
              /** 读者自己在设置里关了自动分析：这句优先于任何运行状态，且不给按钮（卡片没有设置路由）。 */
              offByReader: '你关闭了自动分析，这条信号不会自动分析',
              stoppedReasons: {
                'run-cancelled': '这次运行被取消了',
                'run-superseded': '这次已被更新的一次取代，不用等',
                'run-unrecognized': '这次运行的状态读不出来',
                'run-expired': '这次分析跑过，但已经超过保存期，看不到结果'
              },
              /** 牌子常量（不写账本的那些）自己的表：它们不在时间轴闭集里，账本原因表里也没有它们。 */
              boardReasons: {
                'signal-low-marker-only': '这类情况只在看板标注，不单独分析', 'signal-window-not-consecutive': '最近三个交易日不连续，这条没分析', 'signal-baseline-insufficient': '常态基线不足 20 个交易日，这条没分析', 'signal-below-baseline': '已判，三日累计未达常态的 2.5 倍',
                'signal-readiness-unavailable': '这次没读到数据，还判不了'
              },
              reasonUnknown: '原因没记录',
              separator: '：'
            },
            workspaceLabel: '— CRYPTO INTELLIGENCE',
            title: '数字货币市场检查表',
            description: '按资金、宏观、加密风险偏好、杠杆顺序阅读；没有覆盖时保留 partial，不以中性填补。',
            /** 标题旁那颗 ⓘ 的读屏名：句子本身是 `description`，这里只给它一个短名字。 */
            descriptionLabel: '这张看板怎么读',
            configureSources: '配置情报源',
            /** 临时入口：打开静态配置抽屉（0.4.3 预览版）。 */
            configDrawer: {
              title: '设置',
              /** 抽屉某屏渲染崩了：这一块没能显示（不是「读取失败」，读者没做任何动作）。 */
              screenCrashed: '这一块没能显示出来，可以重试。',
              sourceUnavailable: '取不到（原因见详情）',
              unreadable: '读不到',
              /** 抽屉行末那颗 ⓘ 的读屏名：说明正文是数据里带来的原因，名字带上它才听得到。 */
              reasonAria: '原因：{reason}',
              /** 预览控件上那颗 ⓘ 的读屏名（这一行有说明）。 */
              infoAria: '这一项的说明',
              discard: {
                title: '有改动没保存，要丢掉吗？',
                body: '关掉之后没保存的改动都不保留。',
                confirm: '丢掉改动',
                cancel: '继续编辑'
              },
              values: {
                save: '保存',
                saving: '保存中…',
                autoUnknown: '未知',
                autoUnknownReason: '排期是否注册读不到',
                modelFollowsDefault: '跟随平台默认模型',
                modelServiceConfigured: '已配置',
                modelServiceUnconfigured: '未配置',
                autoOn: '开',
                autoOff: '关',
                sentimentRuleOnly: '规则判断',
                sentimentFollowsFastModel: '跟随快速模型',
                sentimentUnknownReason: '评分模型设置读不到'
              },
              openModelService: '去模型服务',
              /* 「采集与数据 › 舆情」卡内那行收尾：标题用 menus.processing，辅助词是两块设置的**字段名**。 */
              scopeGlobal: '全局',
              processingEntryAria: '打开内容处理设置（翻译偏好、情绪评分）',
              menus: {
                sources: '数据源', sourcesData: '采集与数据', processing: '内容处理', analysis: 'AI 分析',
                briefing: '日报', notifications: '通知', runLog: '运行日志'
              },
              groups: {
                thisSource: '这一条源',
                status: '状态',
                policy: '采集策略',
                translation: '翻译偏好',
                sentimentScoring: '判定模型'
              },
              rows: {
                enabled: '启用',
                capabilities: '能力与凭据',
                policyNote: '采集由谁负责',
                sentimentModel: '用哪个模型',
                sentimentModelSwitch: '用模型做判定',
                analysisSwitch: '是否分析',
                analysisModel: '分析用哪个模型',
                publishAt: '生成时刻',
                window: '统计窗口',
                editions: '一次生成几期',
                briefingModel: '日报用哪个模型',
                briefingLanguages: '生成语言',
                autoGeneration: '自动生成',
                channels: '通道事件通知',
                pushStrength: '最低强度',
                calendar: '日历事件通知',
                leadTime: '提前多久',
                importance: '哪些重要性',
                landedFilter: '通知条件',
                countries: '哪些国家的数据',
                reach: '通知方式',
                masterSwitch: '通知总开关',
                timeZone: '时区',
                language: '语言',
                theme: '显示风格',
                proxy: '代理模式',
                sourcesEnabled: '启用',
                preset: '采集预设',
                healthBadge: '健康',
                apiKey: 'API Key',
                capabilityBoard: '看板能力',
                capabilityCalendar: '日历能力',
                testConnection: '测试连接',
                runNow: '立即运行',
                sourceFields: '来源特定字段',
                focusMarkets: '关注市场',
                retention: '保留与回放',
                syncRuns: '运行记录',
                calendarFeeds: '宏观日历源',
                autoTranslate: '自动翻译',
                targetLocale: '目标语言',
                translationModel: '翻译模型',
                retentionMode: '原始归档与保留',
                generationLanguage: '生成语言',
                aiEditing: '使用 AI 编辑',
                aiBackfill: '允许补查缺失结论',
                modelServiceJump: '模型服务',
                notificationJump: '通知',
                notifyEvents: '情报事件订阅',
                notifyEventSignal: '信号触发',
                notifyEventBriefing: '日报就绪',
                notifyEventSentiment: '舆情',
                notifyEventCalendar: '日历',
                notifyTiers: '四档提醒',
                quietHours: '免打扰时段',
              }
            },
            /** One sentence per failure code, shared by every card that reads module signals. */
            signalRead: {
              'query-failed': '这条信号有没有被分析过，这次没查到。上面的数字不受影响。',
              'invalid-as-of': '这个时间点查不到这条信号有没有被分析过。上面的数字不受影响。',
              // 给读者看的是「读不到」，不是我们内部的判定原因：格式、契约这些词他既不懂也做不了。
              'contract-invalid': '这条信号有没有被分析过，这次没查到（不是没有分析过）。上面的数字不受影响。',
              ariaLabel: '这条信号有没有被分析过，这次没查到；上面的数字不受影响',
            },
            /**
             * 国债收益率 · 日频（左表右图）。行名用 `3M/2Y/…` 与契约同一套写法；
             * 「10Y 实际利率 / 10Y 通胀补偿」是分解行，不进曲线。
             */
            ustCurve: {
              title: '国债收益率 · 日频',
              info: 'FRED 日收盘，最后一个点就是观测日，不画到今天。起点归一按基点算：4.5% → 5.0% 是 +50bp，不是 +11%。10Y 实际利率 + 10Y 通胀补偿 = 10Y，这两行只做分解、不进曲线，三行日期不同时不能直接相加；价差要两条腿同一天都有收盘，缺一天就留空。',
              tableAria: '国债收益率读数',
              colName: '指标',
              colLatest: '最新',
              colChange: '变化（bp）',
              windows: { d1: '1 日', w1: '1 周', m1: '1 月', y1: '1 年' },
              periods: { '1w': '1 周', '1m': '1 月', '3m': '3 月', '1y': '1 年' },
              rows: {
                '3m': '3M', '2y': '2Y', '5y': '5Y', '10y': '10Y', '30y': '30Y',
                '10y2y': '10Y−2Y', '10y3m': '10Y−3M', real: '10Y 实际利率', breakeven: '10Y 通胀补偿'
              },
              /* 行名点一下在系统浏览器打开行情页。`{tenor}` 是可见行名，`{venue}` 是链接表里那条的站点名
                 （站点名不在这张文案里拼）。 */
              rowLinkAria: '{tenor} · 在 {venue} 查看行情',
              /* 站点两种语言都写原名：中文界面里 CNBC / FRED 就是这两个名字，翻成中文反而认不出。 */
              venue: { cnbc: 'CNBC', fred: 'FRED' },
              notConnected: '未接入',
              unreadableOne: '暂时读不到',
              dash: '—',
              dashShort: '这条序列还没有这么久的历史',
              dashLegMissing: '缺 {leg}',
              dashLegsDiffer: '两条腿的观测日不同',
              axisLabel: '纵轴',
              curveLabel: '曲线',
              mode: { level: '收益率', normalized: '起点归一' },
              modeAria: '纵轴读数',
              periodAria: '曲线窗口',
              refresh: '刷新',
              loading: '正在读取国债日频收益率…',
              ariaLevel: '国债收益率日频折线图：横轴交易日，纵轴收益率百分比',
              ariaNormalized: '国债收益率起点归一日频折线图：横轴交易日，纵轴相对窗口起点的基点变化',
              signs: { plus: '+', minus: '−', zero: '0' },
              templates: {
                percent: '{value}%',
                basisPoints: '{value}bp'
              }
            },
            crossAsset: {
              title: '纳斯达克 100 / QQQ 代理 × BTC × ETH 联动', subtitle: 'Binance QQQUSDT 代币化永续代理（24/7，默认，带「代理」标签）；该腿不可用时回落到真实纳斯达克 100 指数（USTEC · 美股现金时段）',
              chart: '同起点收益率',
              // 窗口切换的选项与整组的可访问名：与界面上原来的 1H/24H/7D 逐字一致，只是改成键。
              rangeLabel: '收益率窗口',
              ranges: { '1h': '1H', '24h': '24H', '7d': '7D' },
              // 图表工具条那颗「?」的三行说明：与原来逐字一致，只是改成模板 + 参数，不再在调用点拼句子。
              hintAnalysis: '闭合数据截至 {time}',
              hintCoverage: '历史覆盖 {coverage}',
              hintCorrelations: '{correlations} · 样本 {indexBtc} · {indexEth}',
              hintListSep: ' · ',
              eventLine: '事件',
              // 官方与 provider 同分钟、未能确认是同一条发布时的线上说明（设计 145 §8 B 的留痕）。
              eventLineIdentityUnconfirmed: '同一分钟里官方日历也有一条发布，没能确认是同一条，两边的名字都保留',
              eventsCollapsed: '已折叠 {count} 条事件',
              /* 同一条线上多个名字的分隔符：写死顿号会让英文界面出现「A、B」（2026-12-04 报备的现状缺陷）。 */
              eventLineSeparator: '、',
              /**
               * 发布族名（用户 2026-12-04：同一分钟、同一次发布的多个测度只显示一个名字，像一级指标合并成
               * 「非农」「CPI」）。族名只活在名字带的 label 里，发布身份不动。键 = `…eventFamily.<发布组id>`，
               * 只登记今天真会出现 ≥2 条同分钟的族（单测度族不改名，免得读者以为换了指标）。
               */
              eventFamily: {
                'us-employment-situation': '就业形势',
                'us-cpi': 'CPI',
                'us-pce': 'PCE',
                'us-gdp': 'GDP',
                'us-durable-goods': '耐用品订单',
                'us-fomc-decision': '美联储议息'
              },
              /* 相对强弱换人（A 档：只标图 + 通知）：图例末尾那一项、图下那句、ⓘ 里的列表用的是同一份记录。 */
              crossingLegend: '相对强弱换人',
              crossingLatest: '最近一次：{crossing}',
              crossingName: '{current} 超过 {previous} · {clock}',
              // 期权到期的竖线名（用户 2026-11-27：到期也算重要事件，图上要看得到）。与 R46 那张到期卡的
              // 月档标题同一个名字，用例对账——两处措辞分叉就是同一件事两个名字。
              optionsExpiryLine: 'BTC/ETH 期权月度到期',
              readingMarket: 'BTC↔ETH 高相关 = 同涨同跌；真正有信息量的是它们与 QQQ/美元的相关性——那才说明驱动来自哪里。',
              readingEvent: '同一时刻横向对比 —— 美元涨、黄金跌、BTC 跟跌 = 贴现率驱动；黄金涨、BTC 跌 = BTC 在当风险资产交易。',
              // The row is named after the instrument that actually answers it, so a price and its name
              // can never disagree. `assets.index` is the row's *default* instrument — the perpetual it
              // shows unless the licensed fallback answers — which is also the name an unanswered row
              // carries, because that is what it would display.
              assets: { index: 'QQQ', btc: 'BTC', eth: 'ETH' },
              indexNames: { real: '纳斯达克 100', proxy: 'QQQ' },
              noData: '无数据', windowNoData: '—', forming: '实时未闭合',
              enableData: '启用数据', refresh: '更新历史', loading: '正在加载行情…', unavailable: '行情暂不可用',
              /* 实时报价那条腿自己的状态词（用户 2026-11-11）：「无数据」会被读成「这个资产没有数据」，
                 而它实际说的只是实时 trade 流这一条腿。原因一律进 ⓘ，正文不铺解释句。 */
              quoteLeg: { missing: '实时报价未连接', stale: '实时报价已过期' },
              /* 窗口不可用时的那句（与「本次还没落库」分开：后者已由服务端回退到上一根桶，不会到这里）。 */
              windowNoPair: '库里没有这一窗口的收盘对',
              quoteLegReasons: { missing: '这笔资产在实时 trade 流里一条成交都没收到（流可能没连上）。', stale: '最后一笔成交已超过 15 秒，实时报价按过期处理。' },
              /* 本段没有可比数据的那条线：图例照样列出，名字后面说一句**这一段的数据怎么了**，原因进图标题的 ⓘ。
                 说的是数据，不是渲染——读者关心的是这条线的数据，不是「画没画」。 */
              lineNoComparableData: '本段无数据',
              lineNoComparableDataReason: '这一段没有凑齐连续的收盘数据，所以没有可比曲线。',
              /* 读数比阈值旧时挂在行名旁边的那句（与 LiveBadge 同槽）；{time} 走统一格式化，调用点不手拼日期。 */
              staleAsOf: '偏旧 · 截至 {time}',
              // 卡头警告灯那句说明：三件事各说各的（Chief 2026-12-12）。实时报价不进灯，也不进这句——
              // 它只影响「最新」那一格，卡上另有它自己那行（未连接 / 已过期）。
              statusHint: {
                allUnreachable: '这张卡依赖的来源这次都没通',
                allNotConnected: '这几行的来源都还没接入',
                partialUnreadable: '部分来源这次没读到，能读到的照常显示',
                partialNotConnected: '有来源还没接入，那几行暂时没有读数',
                partialStale: '部分读数偏旧 · 截至 {time}'
              },
              /* 供应商永久不提供这个品种：整行遮住只留这一句（用户 2026-11-16：说清楚，来源未提供）。 */
              sourceRefused: '来源未提供',
              /* 原因收进 ⓘ：先给最近收盘最新的一条，其余合并成一句；整块仍受 4 行上限约束。 */
              planNotServedReason: '{name}：供应商当前套餐不提供这个品种，最近一次收盘 {time}。',
              planNotServedReasonMore: '{name}：供应商当前套餐不提供这个品种，最近一次收盘 {time}；另有 {count} 个品种同样不提供。',
              staleRead: '这次刷新没读出来，下面是上一次的读数。',
              // 界面设计 2026-11-09 的条件①：这句要说清「重启之后才生效」与「怎么重启」，不能只写「版本不一致」。
              contractMismatch: '界面与主进程的版本不一致，当前数据无法读取。重启之后才会生效：点下面的「重启应用」，或完全退出观潮再打开——只刷新页面不够。',
              quote: '纳斯达克 100 最新收盘', observed: '成交时间', analysis: '闭合数据截至',
              observations: '跨市场观察', correlations: '24h · 5m 收益率相关性', indexBtc: '纳斯达克 100 ↔ BTC', indexEth: '纳斯达克 100 ↔ ETH',
              proxyTag: '代理', proxyCaveat: '代币化合成品：Binance QQQUSDT 永续（24/7），不是标准纳斯达克 100 指数。本行默认显示它；真实指数只在它拿不到数据时接手。',
              indexCaveat: '真实纳斯达克 100 指数（RealMarketAPI · USTEC），只在美股现金时段产生新的 5 分钟 K 线。',
              marketClosed: '休市', marketClosedHint: '美股现金时段（纽约 09:30–16:00）之外没有新的 5 分钟 K 线，这里显示最后一根已收盘 K 线。',
              proxyMarketState: '代币化代理 24/7 交易',
              statusTitle: '市场状态', statusColumns: { asset: '资产', latest: '最新', '15m': '15m', '1h': '1h', '24h': '24h', '7d': '7d' },
              assetLabels: { dxy: '美元 DXY', gold: '黄金 XAU' },
              statusReads: { dxy: '美元↑ 对加密逆风', gold: '与 BTC 同跌 = 贴现率驱动', index: '风险偏好', btc: '双重属性：风险 + 流动性', eth: '跟随 BTC，弹性更大' },
              syntheticTag: '合成', syntheticCaveat: '该美元指数由 ICE 篮子货币按公布权重合成，不是官方 ICE DXY 指数。',
              notConnected: '未接入', notConnectedHint: '尚未接入数据源，接入后自动显示',
              // 跨市场判读（设计 142）。文案一律读者语言：剧本名是口语短名，解释是"钱在做什么"，
              // 数字只在"不像"里出现一次，且带上是哪条腿没走成——只给名字的结论读者已经有了。
              reading: {
                title: '怎么读',
                scenarios: {
                  'risk-off': '钱在躲', 'discount-rate': '钱变贵', 'risk-on': '钱在冒险（还留着保险）',
                  'risk-on-recovery': '不怕了', 'crypto-specific': '只有加密在动'
                },
                // 五句只在这一处定义（契约 `crossAssetReadingStoryCopy`）：通知第二行读同一份，不复制。
                stories: crossAssetReadingStoryCopy['zh-CN'],
                // 判读句与"不像"：剧本名与腿名都是短名，句子里不再出现第二套标的叫法。
                verdict: '像：{scenario} · {story}',
                refuted: '不像 {scenario}（{leg}{direction}）',
                // 缺腿时「按仅有的数据能排除什么」：每一条都是被读到的某条腿否掉的，与缺的那条无关。
                ruledOut: '能排除 {scenario}（{leg}没走成）',
                /* 没有剧本匹配时**整块不画**（用户 2026-11-26），所以这里既没有「看不出是哪一种」那句，
                   也没有兜底描述与「最接近的是 X 但 Y 没走成」——它们在界面上已经没有位置，留着就是死键。 */
                // 腿的方向说法自带数值，这样"没变化"不必硬塞一个数进去。
                directions: { up: '涨了 {value}', down: '跌了 {value}', flat: '没变化' },
                legs: { dxy: '美元', gold: '黄金', index: '纳指', btc: 'BTC' },
                correlation: 'ρ {value} · {window}·{interval} · {samples}/{expected}',
                correlationUnavailable: 'ρ 不可用（样本不足），本条没有相关性背书',
                relative: 'BTC−纳指 {btcMinusIndex} · ETH−BTC {ethMinusBtc}',
                undetermined: {
                  'window-not-judged': '这个窗口不做解读：相关性固定按 24 小时算，切回 24H',
                  // 缺腿时不再整条停住：说清缺哪条、判不出是哪一种，能排除的另起一行列出来（用户 2026-11-24）。
                  // 「档」在本产品里专指重要性（高/中/低/未分级），剧本是「哪一种」，别混用。
                  'legs-missing': '{leg}这个窗口没有数据，判不出是哪一种',
                  stale: '{leg}的数据已停止更新，判不出是哪一种'
                },
                notices: {
                  'index-proxy': '纳指取的是代币化代理', 'dxy-synthetic': '美元为合成指数', 'gold-synthetic': '黄金为合成报价'
                }
              },
              /* 行名旁那颗 ⓘ 的可访问名：这一行的说明句只在它的浮层里。 */
              rowHint: '{name}：这一行的说明',
              /* 行名是页面链接时（美元 → DXY 页、黄金 → XAUUSD 页）的读屏名：可见文字只有行名，
                 读屏要听得出**去哪**。`{site}` 来自行来源表，不在这张文案里拼站点名；站点未必是
                 官方发布方，所以这里只说「查看」，不写「官方」。 */
              rowSourceLinkAria: '在 {site} 查看{name}',
              btcIndex: 'BTC − 纳斯达克 100 · 1h', ethBtc: 'ETH − BTC · 1h', pp: 'pp', unit: 'USDT', samples: '样本', coverage: '历史覆盖',
              states: { disabled: '未启用', connecting: '连接中', live: '实时', stale: '延迟', limited: '资源受限', unavailable: '不可用', missing: '无数据' },
              liveStateLabels: { disabled: '未启用', connecting: '连接中', live: '实时', stale: '延迟', unavailable: '实时不可用' },
              liveHint: '实时价来自未闭合的价格流，四个窗口仍按已闭合K线计算；观测时间 {time}',
              facts: { up: '纳斯达克 100 与 BTC 近 1h 同向上涨', down: '纳斯达克 100 与 BTC 近 1h 同向下跌', diverging: '纳斯达克 100 与 BTC 近 1h 走势分化', mixed: '纳斯达克 100 与 BTC 近 1h 方向不一致或变化较小', unavailable: '数据不足或延迟，暂不判断' },
              relativeFacts: { stronger: 'ETH 近 1h 较 BTC 强', weaker: 'ETH 近 1h 较 BTC 弱', flat: 'ETH 近 1h 与 BTC 持平', unavailable: '数据不足或延迟，暂不判断' }
            },
            sourceConfiguration: {
              title: '配置看板来源', close: '关闭', sourceList: '看板来源', configure: '在数据源中配置', runNow: '立即运行', provider: '提供方', readiness: '就绪状态', back: '返回来源', pending: '待接入', pendingHint: '该数据源尚未接入，暂不可配置。', openFullSettings: '完整设置',
              marketConnection: { funding: '资金费率', market: '跨市场行情', pending: '测试中', passed: '通过', partial: '部分通过', failed: '失败', busy: '正在执行其他请求', limited: '请求受限', unavailable: '不可用', rest: '历史', ws: '实时', assets: { index: 'QQQ', btc: 'BTC', eth: 'ETH' }, visibility: '行情在看板可见时实时更新；采集预设仅控制资金费率。' },
              loading: '正在加载来源设置…', unavailable: '来源设置暂时不可用。', enabled: '启用', disabled: '未启用', collectionPreset: '采集预设', testConnection: '测试连接', saveFailed: '保存失败，请重试。', apiKey: { label: 'API Key', reveal: '显示密钥', hide: '隐藏密钥', save: '保存 API Key', emptyHint: '输入 API Key 后即可保存。', savedHint: '凭据已保存；输入新的 API Key 可替换。' }, requestBudget: '请求额度：{maxRequests} 次 / {windowSeconds} 秒',
              connection: { succeeded: '连接已验证。', failed: '无法验证连接，请重试。' },
              blsSchedule: {
                action: '同步官方 BLS 日程', pending: '正在同步官方 BLS 日程…', confirmation: '是否同步当前年份的官方 BLS 日程？',
                feedback: {
                  schedule: { updated: '日程已更新', unchanged: '日程已是最新', unavailable: '日程暂不可用' },
                  cpi: { updated: 'CPI 值已更新', current: 'CPI 值已是最新', 'not-required': 'CPI 暂无需补抓', unavailable: 'CPI 值暂不可用' },
                  employment: { updated: '就业值已更新', current: '就业值已是最新', 'not-required': '就业暂无需补抓', unavailable: '就业值暂不可用' }
                }
              },
              schedule: { macro: '每 {hours} 小时在上次完成后运行；启动时补跑一次；可立即运行。', manual: '仅手动；启用不会自动采集。', interval: '每 {minutes} 分钟在上次完成后运行；启用时首次运行。' },
              presets: { manual: '手动', balanced: '均衡', frequent: '高频' },
              marketCalendar: {
                title: '市场日历', description: '由产品定时任务采集；在与官方日程建立关联前，事件标记为未验证。', refresh: '立即刷新', refreshing: '正在刷新市场日历…', succeeded: '市场日历已刷新。', failed: '市场日历刷新失败。',
                feeds: { 'macro-calendar-narwhal-economic-data': '经济数据', 'macro-calendar-narwhal-financial-events': '金融事件', 'macro-calendar-narwhal-central-bank-activities': '央行活动' },
                owner: '市场 · 未验证'
              },
              groups: { 'macro-calendar': '宏观日历', 'macro-regulation': '宏观与监管', 'crypto-market': '加密市场', 'aggregate-data-provider': '聚合数据供应商' },
              sources: {
                'macro-calendar-fed': { name: 'Federal Reserve Board (Fed)', description: '官方 Federal Reserve Board (Fed) 日程', status: '日程设置' },
                'macro-calendar-bea': { name: '美国经济分析局（BEA）', description: '官方美国经济分析局（BEA）日程', status: '日程设置' },
                'macro-calendar-bls': { name: '美国劳工统计局（BLS）', description: '官方 BLS 发布日程', status: '官方日程' },
                'zero-x-router-market-calendar': { name: '0xRouter 市场日历', description: '经济数据、金融事件与央行活动；由产品定时任务采集，事件标记为未验证。', status: '市场日历' },
                'macro-calendar-coinmarketcal': { name: 'CoinMarketCal', description: '事件日历；尚未接入。', status: '待接入' },
                'fred-rates-liquidity': { name: 'FRED 利率与流动性', description: '官方日频收盘：美债 2Y/10Y、10Y 实际利率与 10Y 盈亏平衡通胀；需要 FRED API Key。', status: '来源设置' },
                'fear-greed': { name: 'Alternative.me 恐惧与贪婪', description: '市场风险偏好', status: '来源设置' },
                'btc-funding-rate': { name: 'Binance Futures Positioning', description: 'BTC / ETH 永续资金费率', status: '来源设置' },
                'stablecoin-capital-conditions': { name: 'DeFiLlama 稳定币资金面', description: '已验证的美元稳定币资金面', status: '来源设置' },
                'zero-x-router-aggregate-provider': { name: '0xRouter', description: '聚合数据供应商配置', status: '来源设置' },
                'policy-path-market': { name: 'FOMC 决议市场', description: 'Polymarket 对下一次 FOMC 会议各结果档的定价；只存衍生读数与链接。', status: '来源设置' },
                'twelve-data-market': { name: 'Twelve Data', description: '美元（ICE 篮子合成）、黄金与稳定币溢价；免费额度 8 次/分钟、800 次/天。', status: '来源设置' },
                'realmarketapi-market': { name: 'RealMarketAPI', description: '真实 ICE 美元指数（DXY）；每 5 分钟采集一次，未配置或数据失效时回退到 ICE 篮子合成值。', status: '来源设置' }
              }
            },
            macroReleaseDynamics: {
              calendarAction: '打开日历',
              sourceName: '经济日历',
              sourceStates: { loading: '加载中', available: '日程读到', empty: '本月无日程', unavailable: '日程读不到' },
              manageSettings: '管理宏观日历设置'
            },
            fearGreed: {
              title: '恐惧与贪婪',
              loading: '正在加载恐惧与贪婪指数…',
              empty: '暂无已采集的恐惧与贪婪指数。',
              score: '指数得分',
              observedAt: '观测时间',
              sourceName: '恐惧与贪婪指数',
              sourceStates: { loading: '加载中', available: '指数读到', stale: '指数偏旧 · 截至 {time}', empty: '暂无观测值', unavailable: '指数读不到' },
              manageSettings: '管理恐惧与贪婪设置',
              buckets: { 'extreme-fear': '极度恐惧', fear: '恐惧', neutral: '中性', greed: '贪婪', 'extreme-greed': '极度贪婪' }
            },
            /**
             * 恐惧与防跌溢价卡。键名由界面定稿冻结；`titleInfo` / `titleInfoLabel` 是界面键表里的
             * `title.info` / `title.infoLabel`——`title` 已被卡名占用，TS 里不能再当对象父键，
             * 见 docs-private/.../178-*.md §6.2 的说明。
             */
            defensivePremium: {
              title: '恐惧与防跌溢价',
              titleInfo: '把「恐惧与贪婪」和「BTC 期权的防跌溢价」放在一起读：一边是市场怕不怕，一边是买下跌保护贵不贵。它回答情绪落在哪一档、保费在往哪边动，以及两者合起来是什么局面——只表达组合，不给方向，也不给买卖点。两半口径不同：恐惧贪婪是全球加密情绪指数，防跌溢价来自 BTC、Deribit 单所的期权；两者不能相加，也不能互相印证；两半各自怎么读，看那一格自己的 ⓘ。两半的日期都是数据源日（UTC）。数据来源：恐惧贪婪来自 Alternative.me，偏斜来自 Deribit。',
              titleInfoLabel: '关于这张卡',
              window: '近 30 天',
              observedAt: '观测时间',
              fearGreed: {
                name: '恐惧与贪婪',
                axis: '指数 0–100',
                asOf: '截至',
                infoLabel: '关于恐惧贪婪',
                info: {
                  volatility: '恐惧贪婪指数本身包含波动率因子：它和隐含波动率同涨时，不能当成两个独立证据。',
                  percentile: '过去一年排在第 {percentile}%',
                  percentileInsufficient: '历史不足，暂不给分位'
                }
              },
              skew: {
                name: 'BTC 期权偏斜（Deribit）',
                asOf: '截至',
                unit: '百分点',
                axis: 'BTC 期权偏斜（百分点）',
                notConnected: '期权偏斜还没接入。',
                empty: '暂无已采集的期权偏斜读数。',
                accumulating: '还在攒：已有 {collected} 个读数，还差 {remaining} 个。',
                infoLabel: '关于期权偏斜',
                openSourceAria: '打开 {name} 在 Deribit 的期权页面',
                info: {
                  definition: '30 天 25Δ 风险反转：25Δ 看跌 IV − 25Δ 看涨 IV',
                  relative: '隐含波动率的绝对值没有意义，要和它自己的历史比；线往上只说明比过去贵。',
                  since: '偏斜是接入后才开始攒的，更早那段留白'
                },
                unavailable: {
                  connection: '期权偏斜：Deribit 连不上。',
                  source: '期权偏斜：来源暂时不可用。',
                  read: '期权偏斜：读数没读出来。'
                },
                direction: {
                  window: '近 5 天',
                  steeper: '走阔',
                  flatter: '收窄',
                  flat: '基本没动'
                }
              },
              history: { remaining: '从 {date} 开始记录 · 还差 {n} 个读数' },
              chart: {
                fearGreedAria: '恐惧贪婪指数走势图：横轴是日期，纵轴是 0 到 100 的指数值',
                skewAria: '25Δ 风险反转走势图：横轴是日期，纵轴是百分点',
                fearGreedSummary: '恐惧贪婪走势：{from} 至 {to}，共 {count} 个源日；首值 {first}，末值 {last}，指数 0–100。',
                skewSummary: '25Δ 风险反转走势：{from} 至 {to}，共 {count} 个源日；首值 {first}，末值 {last}，单位百分点。'
              },
              volatility: {
                legendFearGreed: '恐惧贪婪指数',
                legendVix: 'VIX · 美股恐慌指数（{from} → {to}，{change}）· 截至 {asOf}',
                note: 'VIX 属美股，只看走势方向，不比高低。',
                chartAria: '恐惧贪婪与 VIX 归一化走势：同一窗口起点 100、单轴倍数；{from} 至 {to}。',
                baselineLine: '起点 100',
                cardLine: '价格近 {days} 天 {priceReturn}，VIX 同期 {vixChange}。'
              },
              /* DVOL（用户 2026-12-13）：偏斜读数行下面另起一行，BTC/ETH 各带自己的时点。
                 「未接 / 暂时读不到 / 没有读数」是三句话，不许合成一句；不写 0。 */
              dvol: {
                label: 'DVOL',
                eth: 'ETH',
                asOf: '截至 {date}',
                withDay: '{label} {value}（{date}）',
                unavailable: '暂时读不到'
              },
              stale: { pill: '偏旧', stopsAt: '数据停在 {date}' },
              action: { refresh: '刷新', enable: '去启用', viewSource: '查看来源' },
              verdict: {
                insufficient: '偏斜还不够 5 天，暂不判方向。',
                stale: '偏斜数据停在 {date}，暂不判方向。',
                discontinuous: '偏斜读数不连续，暂不判方向。'
              },
              degraded: {
                fearGreed: '恐惧贪婪这半读不到，这句结论给不出组合。',
                skew: '偏斜这半读不到，这句结论给不出组合。'
              }
            },
            positioning: {
              title: '永续持仓与资金费率',
              ratioTitle: '多空比',
              ratioAssetGroup: '多空比看哪个资产',
              ratioHowTo: '三条线一起看：都在 1 之上是多头占优，分岔说明大户和全市场看法不一样',
              ratioWindow: '近 7 天 · 1 小时一点',
              ratioBalance: '1.0',
              ratioOutlierRange: '{series} {ratio} 超出显示范围',
              ratioChartAria: '多空比三条线：大户持仓比、大户账户比、全市场账户比',
              ratioSeries: { topPositions: '大户持仓比', topAccounts: '大户账户比', allAccounts: '全市场账户比' },
              ratioEmpty: '近 7 天没有多空比读数。',
              ratioUnavailable: '多空比这次没读到。',
              ratioRetry: '重试',
              ratioLoading: '正在读取多空比…',
              footprintTitle: '成交密集带',
              footprintAssetGroup: '成交密集带看哪个资产',
              liquidationToggle: '清算层',
              liquidationEstimated: '估算',
              liquidationNote: '模型估算的密集清算价位，不是交易所的强平数据；只当参考，别当事实',
              liquidationNoteLabel: '清算层的口径说明',
              liquidationUnavailable: '清算层这次没读到。',
              liquidationEmpty: '近 7 天没有清算估算档位。',
              footprintWindow: '近 7 天 · 1 小时一根',
              footprintHowTo: '看最粗那一条落在哪个价位：那是这七天成交堆得最多的地方',
              footprintBuy: '主动买',
              footprintSell: '主动卖',
              footprintWidest: '最粗',
              footprintChartAria: '成交密集带：按价格档的主动买与主动卖量，买在右、卖在左',
              footprintEmpty: '近 7 天没有成交密集带读数。',
              footprintUnavailable: '成交密集带这次没读到。',
              footprintRetry: '重试',
              footprintLoading: '正在读取成交密集带…',
              retryCooling: '刚试过，冷却中；三条端点共用 10 次/分钟',
              rateLimited: '被限流了，稍后自动重试；这一分钟把额度让给每小时采集',
              pairTitle: '永续持仓与资金费率 · Binance USDT 永续',
              loading: '正在加载永续持仓与资金费率…',
              empty: '暂无已采集的永续持仓观测值。',
              unavailable: '永续持仓数据暂时不可用。',
              contractMismatch: '这块数据的格式来自另一个版本，这次读不出来。完全退出观潮后重新打开才会恢复——刷新页面不够。',
              observedAt: '观测时间',
              /** 「最新读数」：7 天窗口把读数折进小时点时，真实最新读数比曲线末点更晚（见 `newestReadingAt`）。 */
              newestReading: '最新读数',
              stale: '数据已滞后',
              staleSuffix: ' · {stale}',
              missingValue: '—',
              notional: '持仓名义额',
              /* 外链读屏名里的那条事实：不带「· 8h」——链接指向费率页面本身，不是这次读数的窗口。 */
              fundingFact: '资金费率',
              /* 数值外链的读屏名：可见的那个数必须原样出现在这里（label-in-name），站点名取 `venue`。 */
              entryAria: '{asset} · {fact} {value} · 在 {venue} 查看',
              rateLabel: '资金费率 · 8h',
              oiShort: '持仓',
              rateShort: '费率',
              settledAt: '费率结算于',
              legendLine: '线 = 持仓名义额',
              legendBar: '柱 = 8h 资金费率',
              sourceMissing: '还没有配置来源',
              sourceDisabled: '来源没有启用（{source}）',
              sourceUnreadable: '暂时读不到',
              /** 一格已启用、还在读：行内小状态，和「暂时读不到」分开。 */
              sourceLoading: '正在读取…',
              actionConfigure: '去配置',
              actionEnable: '去启用',
              actionRetry: '再试一次',
              /** 标题行那一颗：这张卡要用的源里有没配好的，就出现（用户 2026-11-11）。 */
              enableData: '启用数据',
              sourceReasonClock: '本机时钟不合法，读数时刻不成立。',
              sourceReasonQuery: '这次请求没有返回结果。',
              sourceReasonLabel: '读出失败的原因',
              // 一条腿读不到时的整句：另半张图照常画，这句只说少了哪条腿、为什么。
              fundingMissingLeg: '{asset} 资金费率历史未知（{reason}）',
              fundingMissingReasons: { 'series-missing': '这次没有读到', 'value-invalid': '读到的值不合契约' },
              change1h: '1h',
              change24h: '24h',
              window7d: '7 天',
              window24h: '24 小时',
              /** The group's accessible name; the visible labels stay on the two options. */
              windowGroup: '时间窗口',
              stateWhy: '依据：持仓 24h {change}，费率 {now}（3 个 8h 周期前 {ago}）',
              states: {
                'deleveraging': '去杠杆 · 多头减仓',
                'short-crowded': '空头拥挤',
                'long-crowded': '多头拥挤',
                'refilling': '杠杆回补 · 未拥挤',
                'neutral': '中性',
                'mixed': '方向分歧'
              },
              liquidationChip: '疑似强平 {asset} {pct} · 量 {multiple}×',
              liquidationChipLong: '疑似多头爆仓 {asset} {pct} · 量 {multiple}×',
              liquidationChipShort: '疑似空头爆仓 {asset} {pct} · 量 {multiple}×',
              // 强平判定的三种说法：脚注区一行，互斥。三句都不用警告色——它们说结论，不是报错。
              liquidationNoteNoHit: '强平判定（近 24 小时）没有命中',
              liquidationNoteUnreadable: '强平判定暂时读不到',
              liquidationNoteInsufficient: '强平判定数据不齐，这次不下结论',
              liquidationHiddenHits: '图上还有 {count} 次疑似爆仓没有标出',
              markLong: '疑似多头爆仓 {pct}',
              markShort: '疑似空头爆仓 {pct}',
              markLongMany: '疑似多头爆仓 ×{count}',
              markShortMany: '疑似空头爆仓 ×{count}',
              signalHover: '{rule}｜窗口 {window}｜{kind}',
              signalKindInferred: '推断值',
              window15m: '15 分钟',
              signalDetailsTitle: '信号读数',
              signalDetailsRule: '规则',
              /** The rule's own words; the internal id never reaches the reader. */
              signalDetailsRuleName: '持仓骤降',
              signalDetailsWindow: '窗口',
              signalDetailsDrop: '持仓降幅',
              signalDetailsVolume: '成交量为均值',
              signalDetailsObservedAt: '观测时间',
              signalDetailsNote: '这是推断值，不是交易所强平数据。',
              /** Four one-look bullets: the popover is a glance, not a document. */
              helpBullets: [
                '线是持仓名义额（1 小时），柱是资金费率（8 小时）；两者都只代表 Binance 一家。',
                '费率转负有两种可能：多头走完，或空头在堆。看持仓是否同向变化才分得清。',
                '标记＝15 分钟内持仓骤降，三条同时成立；它是推断值，不是交易所强平数据。',
                '两条线各自缩放，高低不能直接比；能比的是线末读数与左侧卡片上的数字。'
              ],
              /** The longer notes: opened below the card, never inside the bubble. */
              helpDetailsLabel: '口径说明',
              helpDetails: [
                '只标 15 分钟内的骤降，不标慢慢跌：连续阴跌时没有任何一个 15 分钟桶够得上阈值，所以图上最大的那段常常一个标记都没有。看总量看两条线的高低，看速度才看标记。',
                '标记上的「量 3.4×」是该 15 分钟成交量相对过去 24 小时同长度桶均量的倍数：1× 为平常，门槛 2×。季度展期、大额移仓也会满足那三条。',
                '窗口：7 天把 15 分钟数据折叠成每小时 1 点；24 小时用 15 分钟原生点。',
                '六档判定：持仓 24h ≤ −5% 且费率回落 = 去杠杆；≥ +5% 且费率 < 0 = 空头拥挤；≥ +5% 且费率 > +0.03% = 多头拥挤；≥ +5% 且费率在 0 ~ +0.03% = 杠杆回补；|Δ| < 5% = 中性；其余不给标签。把鼠标放在标签上可以看到该资产的两个依据数字。'
              ],

              noRate: '该时段无费率',
              sourceName: 'Binance Futures Positioning',
              sourceStates: { loading: '加载中', available: '持仓读到了', stale: '持仓偏旧 · 截至 {time}', partial: '持仓读到，费率历史只有一支', empty: '暂无观测值', unavailable: '持仓读不到' },
              manageSettings: '管理 Binance Futures Positioning 设置',
              assets: { btc: 'BTC', eth: 'ETH' },
              /* 两种语言都写站点原名：读屏名里念的也是它，不译。 */
              venue: { binance: 'Binance' },
              paymentDirections: { 'long-pays-short': '多头付费', 'short-pays-long': '空头付费', neutral: '中性' },
              // The brief's small line has ~280px; the full English wording does not fit. Same meaning,
              // same keys; the Chinese values are the full ones because there is nothing shorter to say.
              paymentDirectionsCompact: { 'long-pays-short': '多头付费', 'short-pays-long': '空头付费', neutral: '中性' },
              // The arrow a signed change prints. A glyph in the copy table, not in the component: the two
              // languages may disagree later, and a literal in a card is a word nobody can edit.
              changeArrows: { up: '↑', down: '↓' }
            },
            divergence: {
              title: '跨面板背离',
              chip: '背离：资金-杠杆',
              chipTip: '资金-杠杆背离｜窗口 7 日 / 24 小时｜事实',
              chipDetailsOpen: '看数据',
              chipDetailsTitle: '背离读数',
              chipFreshLabel: '新鲜期',
              chipFresh: '在新鲜期内',
              chipAsOf: '截至 {at}',
              chipWhyLabel: '为什么算背离',
              chipWhy: '稳定币 7 天在减少、持仓 24 小时在增加，费率同时为负：三条同时成立才判为背离。',
              helpLabel: '这张卡怎么来的',
              withheldGroup: '（{count} 对）',
              /** Joiners and placeholders live here: a fullwidth colon on an English screen is a typo. */
              withheldListSep: '、',
              labelSep: '：',
              missingValue: '—',

              unavailableTrace: '背离读数暂不可用',
              loading: '正在比对三对数据…',
              empty: '今日三对均未出现背离：资金、杠杆与价格指向同一方向。',
              unavailable: '暂时比不了：需要的几组数字没同时拿到，先不给结论。',
              withheldTitle: '未比对的配对',
              withheldReasons: {
                // No space after the leg name: Chinese does not separate a noun from its particle,
                // and the placeholder substituted a label that already ended in one.
                'window-mismatch': '{leg}的时间对不上（数据截至 {at}）',
                'leg-missing': '没有取到{leg}',
                'leg-stale': '{leg}太旧了',
                'leg-unavailable': '{leg}读取失败，不是没数据'
              },
              sentimentNoScoredItems: '{leg}：今天没有明确表态的标题',
              legAsOf: '{leg}截至 {at}',
              legs: {
                stablecoin: '稳定币 7 天', etf: 'ETF 3 日净流', 'open-interest': '持仓 24 小时',
                funding: '费率', price: '价格 24 小时', sentiment: '舆情看空占比'
              },
              /** 卡面那一行摘要：五态逐字（界面设计 v2，2026-11-08）。都不带句末句号。 */
              summary: {
                divergence: '今天有一组数据方向相反',
                quiet: '今天资金、杠杆与价格方向一致，没有背离',
                divergenceWithheldOne: '今天有一组方向相反；另有 1 组暂时判不了：{reason}',
                divergenceWithheldMany: '今天有一组方向相反；另有 {count} 组暂时判不了',
                quietWithheldOne: '今天资金、杠杆与价格一致；另有 1 组暂时判不了：{reason}',
                quietWithheldMany: '今天资金、杠杆与价格一致；另有 {count} 组暂时判不了',
                allWithheld: '今天三组都暂时判不了'
              },
              /* 「当前值 / 规则」那一行的三种写法。绝对值那条不写 `|OI|`——数学记号读者未必认，
                 所以 atMost 且阈值为正时读作「不超过」。三种模板只在这一处拼，界面复核后改这里。 */
              /* 收进 ⓘ 的四句（界面 2026-11-08 定稿逐字）。旧的两组说明（helpBullets / helpDetails）
                 已被这四句取代，实现侧只渲染这里。 */
              notes: [
                '固定阈值判出，没有模型：同一组数字每次结论相同；只有两组数据方向相反才出现。',
                '方向互冲、或某条腿贴着阈值，会被标出来交给右侧 AI 解释。',
                '「舆情」是模型给标题打的标签（24 小时内明确表态的标题里看空的占比），不是交易所数据。',
                '对时间：按天数据超 36 小时、或某腿滞后超自己节奏，就不下结论，并写明是哪条腿。'
              ],
              /* 「截至」那一行只用短名：窗口（7 天 / 24 小时）腿行里已有；每条腿各带自己的日期。 */
              /* 展开区标题。为什么用「本次读数」而不是「三组读数」/「本次判读」：展开区里既有判出来的读数，
                 也有「没判成、所以没有读数」的组——「三组」会错（有时不是三组），「判读」像内部说法。 */
              detailTitle: '本次读数',
              legNames: {
                stablecoin: '稳定币', etf: 'ETF', 'open-interest': '持仓',
                funding: '费率', price: '价格', sentiment: '舆情'
              },
              boundAtLeast: '规则 ≥ {threshold}',
              boundAtMostNegative: '规则 ≤ {threshold}',
              boundAtMostAbsolute: '规则 变动不超过 {threshold}',
              directions: { bearish: '偏空', bullish: '偏强' },
              /** 观察态的中性标签：消息偏空、价格没动。它不是方向色标签，所以单独一个键。 */
              observedLabel: '消息偏空 · 价格没动',
              invalidationLabel: '失效条件',
              pairNames: { 'liquidity-leverage': '弹药 × 空头', 'flows-price': '现货 × 价格', 'narrative-price': '舆情 × 价格' },
              pairs: {
                'liquidity-leverage': {
                  mechanism: '可动用稳定币在减少，永续空头却仍在加仓；价格一旦反弹，空头回补会放大涨幅。',
                  invalidation: '稳定币 7 天转正，或持仓 24 小时内回落 3% 以上。'
                },
                'flows-price': {
                  mechanism: '现货 ETF 在净流出、杠杆在退，价格却没跌，说明有现货在承接。',
                  invalidation: 'ETF 转为净流入，或价格补跌 1% 以上。'
                },
                'narrative-price': {
                  // 机制句已删（界面设计 2026-11-08 §九）：观察态用中性标签 + 一句事实，不再写
                  // 「要么…要么…」这种把两种可能并排放的句子。失效条件保留。
                  invalidation: '价格或持仓出现 1% 以上的方向性移动。'
                }
              }
            },
            policyPath: {
              title: '利率路径',
              /* 卡尾那颗「详情 ↗」的可访问名：它属于导航，名字要说清打开的是哪张卡的详情。 */
              openDetailAria: '打开利率路径的详情',
              /* 两条硬依赖各自点名（2026-11-12）：缺哪一格说哪一格，缺源说源，不合并。 */
              probabilityCellOff: '利率未启用',
              fedCellOff: '美联储日程未启用',
              bothCellsOff: '政策路径未启用：需要「利率」与「美联储日程」两格都打开',
              dependencySourceOff: '{source} 没有启用',
              range: '政策区间',
              meeting: '下次会议',
              daysAway: '{days} 天',
              projection: 'SEP',
              probability: '{month} 月加息概率',
              outcomeLead: '{month} 月{outcome}',
              longerRun: '长期',
              outcomes: { 'no-change': '维持利率', 'hike-25': '加息 25bp', 'hike-50-plus': '加息 50bp 以上', 'cut-25': '降息 25bp', 'cut-50-plus': '降息 50bp 以上' },
              basisNote: '盘口取 Polymarket 当前主档（上面写着的那一档）的买卖中间价；五档按合计归一化（合计通常略高于 1，多出的是场所抽水）。24h 是同一档前后的百分点差。这是交易者当下愿意成交的价格，不是模型预测，也不代表实际结果。',
              /* 标题旁 ⓘ 的读屏名：这句说明搬进浮层后，按钮自己得说清展开的是什么口径。 */
              basisInfoLabel: '盘口与口径说明',
              /* 共识来源必须能一眼看出是盘口反推，不是商业源问卷（用户 2026-11-14 定的顺序：有盘用盘口）。
                 这两句只加在卡片；日历行的「预期」那格要不要用，等产品经理定。 */
              marketExpectation: '市场预期 · Polymarket',
              marketExpectationVolume: '成交量 {volume}',
              probabilityLabel: '加息概率',
              lastVote: '上次',
              sepMedian: 'SEP 中位',
              sepPath: 'SEP 中位数路径', decision: '上次决议', basis: '盘口与口径', close: '关闭',
              odds: '加息 25bp', change24h: '24h', range30d: '近 30 日', quote: '买卖',
              openSource: '原文', median: '中位', sepRange: '区间', previous: '上一季', vote: '票型', dissents: '反对票', venue: '场所', asOf: '截至', empty: '官方日历已同步会议日期；决议与盘口还没有采到。',
              unchanged: '维持',
              voteHint: '{for} 票赞成、{against} 票反对',
              preferred: { raise: '主张加息', lower: '主张降息', maintain: '主张维持' },
              change24hPending: '盘口序列还不满 24 小时，攒够后自动显示',
              sepSteps: 'SEP 中位 {direction} 区间中点约 {steps} 次 25bp',
              sepStepsLevel: 'SEP 中位与当前区间中点一致',
              sepStepsInfoLabel: 'SEP 中位路径说明',
              distributionTitle: '当前分布',
              rangeLower: '下限', rangeUpper: '上限',
              shortOutcomes: { 'no-change': '维持', 'hike-25': '加息 25', 'hike-50-plus': '加息 50+', 'cut-25': '降息 25', 'cut-50-plus': '降息 50+' },
              compareNow: '现在', compareDay: '上一日', compareWeek: '上一周',
              compareHint: '「—」表示该时点还没有观测（序列不满一天或一周），不是 0。',
              compareHintInfoLabel: '当前分布说明',
              topRest: '其余 {value}',
              directions: { hike: '加息≥25bp', hold: '维持', cut: '降息≥25bp' },
              phasePreMeeting: '距决议 {days} 天',
              phaseSettlement: '已决议',
              markerRepricing: '重定价 {value}pp',
              markerIntraday: '盘中 {value}pp',
              upgradeGapAbove: '委员会中位比区间中点高 {steps} 次 25bp',
              upgradeGapBelow: '委员会中位比区间中点低 {steps} 次 25bp',
              upgradeGapLevel: '委员会中位与区间中点一致',
              upgradeCompare: '上季同项 {previousSteps} 次 · 中位 {median}% vs 区间中点 {midpoint}%',
              upgradeCompareNoPrevious: '中位 {median}% vs 区间中点 {midpoint}%',
              upgradeQuote: '买卖 {bid} / {ask} · 近 30 日 {min}–{max}%',
              upgradeQuoteOnly: '买卖 {bid} / {ask}',
              settlementActual: '{date} 实际',
              settlementPriced: '决议前 1 小时定价 {value}%',
              settlementOutcomeLine: '实际落在 {actual} 档 · 之前主档「{priced}」',
              settlementPricedConclusion: '已定价',
              settlementHawkish: '相对定价偏鹰 +{value}pp',
              settlementDovish: '相对定价偏鸽 -{value}pp',
              settlementConclusionMissing: '结算结论不可得（决议前 1 小时无观测）',
              judgedLabel: '已判定 · 上次相对定价',
              judgedPriced: '已定价',
              judgedHawkish: '偏鹰 +{value}pp',
              judgedDovish: '偏鸽 -{value}pp',
              settlementTitle: '上次决议结算',
              settlementActualLabel: '实际',
              settlementPricingBefore: '决议前 1 小时：',
              settlementPricingAfter: '决议后 {hours} 小时（不是决议前的定价）：',
              settlementOther: '其他',
              settlementPricedDetail: '（实际档当时只被定价 {value}）',
              settlementStatementLink: '声明原文',
              settlementConclusionLabel: '结论',
              newTargetRange: '新目标区间',
              voteTally: '票型',
              decisionHike: '加息',
              decisionCut: '降息',
              settledMinutes: '结算后 {minutes} 分钟',
              settledHours: '结算后 {hours} 小时',
              detail: '详情',
              live: '实时',
              delayed: '延迟',
              stale: '陈旧',
              unavailable: '数据不可用',
              loading: '正在加载利率路径…'
            },
            capitalConditions: {
              title: '资金面', waiting: '正在读取…', empty: '暂时没有可用的资金面数据。',
              /* 形状/版本不符**不给重试**：点了必然再失败，比没有按钮更坏。这句只说读者能做的动作。 */
              contractMismatch: '这块数据的格式来自另一个版本，这次读不出来。完全退出观潮后重新打开才会恢复——刷新页面不够。',
              stablecoin: '稳定币', asset: '资产', totalSupply: '总供给',
              totalSupplySourceNote: '总量取自 DefiLlama 公开 API（全部美元稳定币逐个相加）。官网首页那个总数是另一套汇总，两者会差几个十亿美元——不是数据错，是口径不同。',
              change1d: '1D', change7d: '7D', change30d: '30D', stablecoinInsufficient: '数据不足',
              latest: '最新', windowDays: '{days} 日', cumulativeShortfall: '不足 {days} 天',
              cumulativeShortfallDetail: '这个窗口累计最新的 {days} 个连续交易日，现在读到 {covered} 天，缺的那几天没有数据，所以不给数。',
              streakColumn: '连续',
              rowAsOf: '截至 {day}',
              rowSourceLinkAria: '打开 {name} 的数据来源',
              // 盘中那一行（界面设计 2026-11-28 签字）：金额在前、日期在括号里、基数写成「昨日结算」。
              liveTotal: '盘中 {value}（{day}）',
              liveTotalChange: '盘中 {value}（{day}）· 较昨日结算 {change}',
              todayRowName: '{day} 盘中',
              liveMark: '盘中 · 未定稿',
              liveSeries: '盘中 · 未定稿',
              liveShort: '盘中',
              streakDays: '{count} 个交易日', streakDaySingle: '1 个交易日',
              shortFlowDirections: { inflow: '净流入', outflow: '净流出', zero: '持平' },
              lead: {
                title: '外部资金条件',
                window: '日频 · 近 90 天 · 各条以行内截止日为准',
                windowHelp: '日频收盘价，通常滞后一个交易日；周末与假期没有读数，不补。',
                scopeNote: '信用利差与美元融资是钱松不松的先行证据，读数归属资金账房，不用来判断价格状态。',
                infoAria: '外部资金条件的口径',
                creditGroup: '钱贵不贵 · 信用利差',
                usdGroup: '钱松不松 · 美元供给',
                storyLabel: '分析',
                /* 读屏摘要（Chief 2026-12-13）：窗口 + 每条线的首末值，和本卡其它图一个口径。 */
                chartAria: '外部资金条件走势：{from} 至 {to}；{series}。',
                asOf: '截至 {date}',
                row: { hy: '信用利差 HY', ig: '信用利差 IG', reverseRepo: '隔夜逆回购', tga: '财政部账户', usdJpy: '美元兑日元' },
                trendAria: '{name} 近 90 天走势',
                state: { 'not-integrated': '未接入', unavailable: '没读到', 'no-readings': '没有读数' },
                change: {
                  widen: '较上次走阔 {amount}', narrow: '较上次收窄 {amount}', flat: '较上次持平',
                  rise: '较上次上升 {amount}', fall: '较上次下降 {amount}',
                  increase: '较上次增加 {amount}', decrease: '较上次减少 {amount}'
                }
              },
              observedAt: '观测时间', etfFlow: '市场资金流', chartWindow: '最近 7 天 · 单位：百万美元',
              chartWindowHelp: '今天还没有读数时，图上不显示今天，窗口往前退一天，仍然是 7 天。',
              fundsColumn: '稳定币净流入', btc: 'BTC ETF', eth: 'ETH ETF', etfScope: '美国现货 ETF',
              infoAria: '本卡口径说明',
              chartScopeNoteEtf: 'BTC / ETH 是美国现货 ETF 的净流，不是同一批钱。',
              columnScopeNote: '列口径：稳定币列＝全部美元稳定币；BTC / ETH 列＝美国现货 ETF。',
              etfUnknown: '未知',
              etfMissingSourceUnreadable: '这次没读到，这一支暂时没有数据',
              etfMissingAssetMissing: '这一支完全没有数据',
              etfMissingValueMissing: '最新一天没有净流入数据',
              etfComparisonUnaligned: '两支窗口不等长，对比列不可比',
              etfComparisonLagging: '落后 {days} 个交易日',
              expandDaily: '查看逐日数据',
              dailyDialogTitle: '市场资金流 · 逐日数据',
              dailyCaption: '逐日数值', dailyUnits: '百万美元',
              dailyFundsShort: '稳定币', dateColumn: '日期',
              flowNotEnoughDays: '最近 7 天里只有 {days} 天有数据。',
              flowNoDays: '这 7 天没有可用的资金流数据。',
              a11yAmountYi: '{value} 亿美元', a11yAmountWan: '{value} 万', a11yNoFlow: '没有净流入', a11yLabel: '{direction} {amount}',
              flowDirections: { inflow: '净流入', outflow: '净流出', zero: '持平' },
              refresh: '重新采集来源', refreshFailed: '重新采集失败，请稍后重试。', staleRead: '这次刷新没读出来，下面是上一次的读数。',
              /* 现货牌子的三种状态与详情。规则名与窗口一律用白话，详情里不出现内部标识。 */
              signalChip: '3 日净流 {amount} · 常态 {multiple}', signalInsufficient: '数据不齐',
              signalInsufficientWindowGap: '最近三个交易日不连续，中间缺的那天没有数据，这条不判',
              signalInsufficientBaseline: '常态基线还不足 20 个交易日，这条不判',
              signalInsufficientNotFresh: '最新一个定稿交易日已经六天以上没有更新，这条暂时判不了',
              signalInsufficientReason: '数据不齐：这条暂时判不了',
              signalTooltip: '{rule}｜窗口 {window}｜{kind}', signalRuleName: 'ETF 资金流异常', signalRuleWindow: '3 个交易日', signalKindObserved: '来源报告的事实',
              signalAriaAlert: '{chip}，{asset}',
              /* 牌子现在是入口：可见文字在前，后面说明点开会发生什么（label-in-name）。 */
              signalChipOpen: '{chip}，打开口径与来源',
              signalDetailTitle: 'ETF 资金流异常', signalDetailRule: '规则', signalDetailWindow: '窗口',
              signalDetailCumulative: '三日累计', signalDetailCoverage: '覆盖', signalCoverage: '{covered}/{required} 个交易日',
              signalDetailTradingDay: '数据所属交易日（UTC）', signalDetailObservedAt: '观测时间',
              signalDetailNote: '这是来源报告的净流事实，不是本机推算；数据所属交易日与观测时间不是同一件事。',
              signalDetailDialogTitle: 'ETF 资金流异常 · 口径与来源',
              /* 说明图标的读屏名：它解释的那个东西 + 「说明」，不念整段说明、不念「更多信息」。 */
              signalDetailHelpLabel: '口径与来源说明', signalInsufficientHelpLabel: '数据不齐说明',
              signalDetailGroupAnalysis: '这次分析', signalDetailGroupReadings: '读数', signalDetailGroupTime: '时间与来源'
            },
            sentiment: { title: '市场情绪', fearGreed: '恐惧与贪婪', observedAt: '观测时间', gaugeMarkers: { fear: '极恐', neutral: '中性', greed: '极贪' } },
            macroMarket: {
              sourceName: '宏观市场（Twelve Data）',
              sourceStates: {
                loading: '加载中', available: '可用', 'awaiting-collection': '等待首次采集',
                disabled: '未启用', 'credential-missing': '未配置 API Key', unavailable: '不可用'
              },
              manageSettings: '管理宏观市场设置'
            },
            /**
             * 格级/源级的两种「不读」结局。三句话不许混：未启用（没选中/源停用）、暂时读不到
             * （源状态读不到）、读不到（源启用但没数据，走各卡自己的读不到句）。
             */
            cellState: {
              notEnabled: '数据未被启用',
              sourceUnknown: '暂时读不到',
              sourceStale: '来源状态：上一次成功的读数 · {time}'
            },
            dailyBriefing: dailyBriefingText['zh-CN'],
            newsInterpretationResult: analysisNewsInterpretationResultText['zh-CN'],
            // 舆情解读最终文案里读者看得见的那几句：**唯一定义在 contracts**，这里只引用同一个值。
            newsInterpretationTemplate: {
              receivedLine: newsInterpretationTemplateText.receivedLine['zh-CN'],
              sectionTitles: newsInterpretationTemplateText.sectionTitles['zh-CN']
            }
          },
          calendar: {
            /* R47 休市标记（界面设计定稿表 v8，本组 27 键）：
               主句三键互斥、一天只出一条；同一天两类都成立时主句取 closed，假日名进 ⓘ。
               `{time}` 是**交易所当地时间**，照源原样印、不换算读者时区、主句不加时区后缀。
               **源没给时刻（缺失或空串），整条 ⓘ 不出现**：ⓘ 带的是交易所的钟点，没有钟点就没有
               要解释的东西；主句改用不带时刻的 `earlyClose` / `lateOpen`，事实没丢。不许编时刻、
               不许留占位，也不另存「不带时刻」的变体。
               `{dayType}` 只从 `dayType.*` 闭集取词，未知码一律 `generic`，绝不把码印给读者。
               `markersOff` 是**视图级**提示（源被读者关掉时不按天画），`unreadable` 才是按天的主句。
               ⓘ 的拼法固定：`note.holiday` + `note.join` + 交易所句（`note.marketOpen` /
               `note.earlyClose` / `note.lateOpen`），假日在前。连接符是**句号**（中文 `。`、
               英文 `. `）：每段自己起句，所以三句交易所句一律**大写开头**，同一句话只存一个键。
               不许 `toUpperCase()` / 拼首字母补大小写，也不许用分号当连接符。
               `note.holiday` 是**中性子句**：不许加「开市 / 休市 / 照常」，那天开不开由交易所句说；
               假日名读不到时用 `note.holidayNoName` 顶替那一句（不带冒号、不带占位），ⓘ 仍是两句。
               **名字的两个口径不合并**（Chief 2026-11-26）：联邦那一路的名字进 `note.holiday` /
               `note.merged`；交易所那一路的名字只在**联邦名缺席**时进三个 `*Named` 键，名字**替掉**
               那个 `{dayType}`（名字严格更具体，两个标签说同一件事）。所以一天最多一个名字，且它
               出现在说这件事的那一句里。名字原样印、只 trim，不翻译、不加工、不加 `(observed)`。
               `cell.*` 是**月格短词**（只放在日期格那一小行）：每个词都带主体（「美股」/「美国联邦」），
               因为月格里没有地方写「加密照常交易」——光秃秃的「休市」会被加密读者读成全都停了。
               它们是主句的压缩，半日市那个词**不带时刻**。没有 `cell.unreadable`：整年表拉不到时
               月格一个词都不铺，由视图一级的 `unreadable`（「休市信息暂时读不到」）交代。 */
            holiday: {
              closed: '美股休市 · 加密照常交易',
              holidayOpen: '美国联邦假日 · 加密照常交易',
              unreadable: '休市信息暂时读不到',
              earlyCloseAt: '美股半日市 · {time} 收盘',
              earlyClose: '美股半日市 · 加密照常交易',
              lateOpenAt: '美股开市延后至 {time} · 加密照常交易',
              lateOpen: '美股开市延后 · 加密照常交易',
              markersOff: '休市标记已关闭',
              markersOffNote: '「休市与假日」这个源在你的设置里被关掉了，所以日历不标休市。重新打开就恢复；数据本身没有坏。',
              note: {
                closed: '纽约证券交易所休市（{dayType}）。加密交易所 24/7 照常。',
                closedNamed: '纽约证券交易所因 {name} 休市。加密交易所 24/7 照常。',
                holiday: '美国联邦假日：{name}',
                holidayNoName: '美国联邦假日',
                marketOpen: '纽约证券交易所照常开市。',
                join: '。',
                merged: '美国联邦假日：{name}。纽约证券交易所休市（{dayType}）。',
                unreadable: '休市表这次没有取到，所以这一天是开是关我们不知道。加密 24/7 不受影响。',
                earlyClose: '当天交易时段缩短，{time} 收盘（交易所当地时间）。加密交易所 24/7 照常。',
                earlyCloseNamed: '交易时段因 {name} 缩短，{time} 收盘（交易所当地时间）。加密交易所 24/7 照常。',
                lateOpen: '纽约证券交易所当天延后开市（交易所当地时间）。加密交易所 24/7 照常。',
                lateOpenNamed: '纽约证券交易所当天因 {name} 延后开市（交易所当地时间）。加密交易所 24/7 照常。'
              },
              /* 月格那一小行只放这四个词：主句的压缩，主体不省、时刻不带。 */
              cell: { closed: '美股休市', earlyClose: '美股半日市', lateOpen: '美股开市延后', holidayOpen: '美国联邦假日' },
              dayType: { holiday: '假日', generic: '休市' }
            },
            /**
             * R46 期权月度到期（定稿表 2026-11-25，12 键）。三个「没有数字」的词**不许互换**：
             * 未接入＝源没接（含没配代理）；暂时读不到＝接了、这次读失败；未提供＝有 OI、没标的价。
             * 事件行在这三种情况下照常出现，不是「没有这件事」。
             * `{time}` 由壳的时间格式化器给出、**按 UTC 渲染并带时区标识**，所以文案里不再写「（UTC）」；
             * `{calls}` / `{puts}` 是 0–100 的整数、不带小数点，且必须来自**同一份** OI 快照。
             * 卡片上那个数是 **BTC+ETH 合计**；任一条腿不是数字就整格显示对应的那个词，不许拿一半当全部
             * （详情里才允许一条有数、一条缺数）。规模只算 Deribit 一家，不写「全网」「市场规模」。
             * `historyNote` 与 `scopeSentence` 一样只进详情行尾那颗 ⓘ：正文只留数字（用户 2026-11-26
             * 看真机后定：「这里又一堆废话」，说明句不压在数字上方）。它与状态无关，四态都带。
             */
            optionsExpiry: {
              title: { monthly: 'BTC/ETH 期权月度到期', quarterly: 'BTC/ETH 期权月度到期 · 季度大到期' },
              venueOnly: '仅 Deribit',
              /* 组内行标签（**不是**事件标题）：这一档当天的规模。`period` 是开集，闭集
                 （日 / 周 / 月 / 季）之外的档一律落到 `other`——**绝不把源给的档位码印给读者**。 */
              cadence: { daily: '日到期', weekly: '周到期', monthly: '月到期', quarterly: '季度到期', other: '其他到期' },
              scopeSentence: '只算这一家交易所，不含 CME、Binance 等平台的期权。',
              historyNote: '更早的到期没有规模记录：这个数从第一次有未平仓合约数的那次到期才开始有。',
              /* 「Deribit 当日合计」：一个词同时说清**范围**（只算一家）与**口径**（当日日/周/月三档
                 合计），所以不再并排来源位；范围句只说不含哪些平台、**不重复交易所名**，否则一个落点
                 里 Deribit 出现两次。
                 **不许**再写「月度规模 / 月度到期规模」，那会把三档合计说成一个月的量。 */
              sizeLabel: 'Deribit 当日合计',
              callsPuts: '看涨 {calls}% · 看跌 {puts}%',
              snapshot: '规模按 {time} 的未平仓合约数计算',
              caveat: '单所口径，不能当全市场到期量。名义规模 = 未平仓合约数 × 合约面值 × 标的价。',
              notConnected: '未接入',
              temporarilyUnreadable: '暂时读不到',
              notProvided: '未提供',
              /* 档位行点开后的那一行头：到期时刻。{time} 由壳的格式化器按 UTC 渲染（带时区标识），
                 与「规模按 {time}」同一个尺子，读者才分得清到期那一刻与快照那一刻。 */
              expiresAt: '到期时刻 {time}',
              /* 档位详情抽屉的头部标题：**档位名 + 覆盖范围**（界面设计 2026-11-26）。这一层不是
                 一条事件，所以不顶「事件详情」；范围在这里说一次，正文与 ⓘ 不再出现交易所名。 */
              tierDetailTitle: '{tier} · {venue}',
              /* 详情块底那行外链的标签（用户 2026-11-26：「详情里要有能直接打开过去的链接」）。
                 只说「看哪个页」，**不带交易所名**——块里已经有一处范围（标签/标题），不重复第二处。 */
              venueOpen: '查看期权页',
              /* 外链的读屏名：可见文字只有「查看期权页 + 币种」，读屏要听得出**去哪**
                 （{currency} 是 BTC / ETH）。中英各一条，别在渲染处拼字。 */
              venueOpenAria: '{currency} · 在 Deribit 查看期权页',
              /* 档位行的读屏名：{day} 是这一天、{time} 是行里那个时刻、{tier} 是档位名。
                 可见文字只有「时刻 + 档位名」，读屏要有那一天才知道点开的是哪天的哪一档。 */
              tierRowAria: '{day} {time} {tier}'
            },
            /* 架构师定的停用说明（逐字，改字要先过情报模块产品经理）。{date} 来自源注册表的
               `lastSuccessfulSyncAt`，不是另抄一份日期。 */
            blsUnavailableNotice: 'BLS 官方日历：当前网络环境无法自动获取（官方站点返回 403），自动同步已停止；库里的 BLS 事件来自上次成功同步（{date}），发布时间未知。',
            /* 官方源不可用时的两种画法共用这一句（Chief 2026-11-08 口径）：整月空 → 错误态；
               官方腿读不到但市场侧有行 → 说明行。「没有」与「拿不到」必须分得开。 */
            officialUnavailableShort: 'BLS 官方日程无法自动获取',
            officialUnavailableNote: '官方站点拒绝了当前网络（403），自动同步已停止。列表里的 BLS 事件来自 {date} 成功同步的内容；要拿到新的官方日程，请从官方站点导出 ICS 后手动导入。',
            /**
             * 月历格子里那个数字：**显示上限之外的条目总数**。
             *
             * 三层文案，各有各的用处，别合并：
             * - 格子里只有数字+量词（对「里面有什么」不作承诺，因为它同时含「一二级超限」与「未分级」两种）；
             * - 悬停一句话说清「另有 N 条未显示」；
             * - 读屏必须能分开两个数，否则读者听到的「其中几条重要」永远对不上。
             */
            cellOverflow: {
              chip: '+{count} 条',
              title: '另有 {count} 条未显示',
              aria: {
                both: '这一天共 {total} 条，此处显示 {shown} 条，另有 {hidden} 条未显示：其中 {tiered} 条一级或二级、{untiered} 条未分级',
                tieredOnly: '这一天共 {total} 条，此处显示 {shown} 条，另有 {hidden} 条未显示，均为一级或二级（超出显示上限）',
                untieredOnly: '这一天共 {total} 条，此处显示 {shown} 条，另有 {hidden} 条未显示，均为未分级'
              }
            },
            /* 月格角标降级：那天有短词、且未显示条数 ≥10 时，可见改成 `9+`；没有短词的日子照旧印真实
               数（`+12`）。**读屏仍报真实条数**，走 `minicalMoreAria`（「另有 {count} 条」），`9+` 不进 aria。
               与 `minicalMore` 是两把键：不复用同一个键再塞条件（条件在渲染处判）。 */
            minicalMoreCapped: '9+',
            /* 月级到期规模：这轮没读到「全部到期日的总持仓」时，这个月的到期不标重要性。
               同一件事只有这一个出口——**不设那把旧键**（撤过又被加回来过一次，
               去留以产品 2026-11-26 签字为准：不加），也不许在别处再写一句同义的话。 */
            minicalExpiryScale: { unavailable: '这轮没读到全部到期日的总持仓，所以这个月的到期没有标出哪些更重要。' },
            unifiedDay: { total: '当日共 {count} 条', grouped: '已按类型分组', groupCount: '{type} · {count} 条', empty: '当日暂无事件', timePending: '待定', timeSession: '会期（无公布时刻）', more: '还有 {count} 条', loading: '加载中', incomplete: '未完整加载', back: '返回当日列表', storageUnavailable: '存储受限，已有数据保留', coverage: '读取范围：{months}（UTC 月，含网格相邻月）；官方每月最多 200 条' },
            calendarPanel: { title: '日历源', configure: '在数据源中配置', loading: '正在加载日历源…', unavailable: '当前面板没有可配置的日历源。', pending: '待接入', enabled: '已启用', disabled: '未启用' },
            market: { marketReadFailure: { 'input-invalid': '这次读取的请求没有通过校验，刷新一次会重新发起。', 'read-threw': '这次读取没有完成，可以重试。', 'too-large': '这段窗口的事件太多，这次没有读完，可以重试。', 'cursor-loop': '读取没有继续向前，已停下，可以重试。' }, refreshOutcome: { succeeded: '刷新成功', failed: '刷新失败', unattempted: '本次尚未刷新' }, refreshTrigger: { manual: '手动', automatic: '自动' }, attemptFailure: { 'input-invalid': '请求无效', 'credential-not-configured': '未配置凭据', 'response-unavailable': '来源未响应', 'archive-unavailable': '证据归档不可用', 'parse-unavailable': '解析受限', 'storage-unavailable': '存储不可用', 'storage-pressure': '存储受限' }, collectedAt: '数据采集于', retainedData: '显示上次数据', automaticRefresh: '每 {interval} 分钟自动更新', officialActual: '官方公布值', officialPrevious: '官方前值', sourceAdvanced: '该来源此后已更新；以下数值与时间属于上方那条观测。', linkedTimeOfficial: '日历时间：官方', linkedTimeProvider: '日历时间：Narwhal', linkedTimePending: '日历时间：待定', missingValue: '暂无', importance: { high: '高', medium: '中', low: '低', unrated: '未分级' }, importanceUnratedDetail: '未分级（这类事件我们还没有分级）', locale: 'zh' as const, refresh: '刷新市场日历', loading: '正在读取市场事件…', pending: '正在刷新市场日历…', completed: '市场日历已更新', partial: '部分来源失败，保留已有数据', unavailable: '刷新未完成，已有数据可能过期', queryUnavailable: '市场事件读取受限', settings: '管理市场日历来源', unknownCountry: '未知国家', consensus: '市场预期', surprise: '预期差', surpriseBeat: '超预期', surpriseMiss: '低于预期', surpriseInline: '符合预期', surpriseUnavailable: '无一致预期', surpriseNotComparable: '预期差不可比', providerPrevious: '前值（Narwhal）', providerActual: '公布值（Narwhal）', comparison: '暂不可比较', owner: '市场 · 未验证',
              /* 按真实来源显示：旧的两档枚举把官方行说成「Narwhal」。键是 feed id，不是 provider——
                 三个 Narwhal feed 显示**同一个源名**（它们是同一次采集的三类，不是三个来源）。
                 `source` 保留为兜底：行上还没有真值时，宁可显示旧的固定名，也不显示 id。 */
              source: 'Narwhal',
              sourceUnknown: '未标来源', sourceByFeed: { 'macro-calendar-bls': 'BLS', 'macro-calendar-bea': 'BEA', 'macro-calendar-fed': '美联储', 'macro-calendar-narwhal-economic-data': 'Narwhal', 'macro-calendar-narwhal-financial-events': 'Narwhal', 'macro-calendar-narwhal-central-bank-activities': 'Narwhal' }, observed: '来源观测时间', lastGivenAt: '来源最后一次给出这条于', time: '发布时间', more: '更多市场事件', kinds: { 'economic-indicator': '经济指标', 'financial-event': '金融事件', 'central-bank-activity': '央行活动' }, statuses: { success: '已采集', 'success-empty': '本次无事件', 'all-skipped': '解析受限', partial: '部分事件可用', unavailable: '尚无可用批次', 'no-locale-rows': '来源未提供英文条目' }, collectorStopped: '已停止出数（最后 {at}）', collectorStoppedNoTime: '已停止出数' },
            eventStatus: { label: '发布进度', 'data-received': '数据已获取', upcoming: '待发布', 'awaiting-data': '待补值', backfilling: '待补值', missing: '未提供', 'storage-limited': '存储受限', 'time-pending': '时间待定', 'elapsed-unconfirmed': '计划时间已过', cancelled: '已取消' },
            workspaceLabel: '— MACRO / ECONOMIC CALENDAR',
            title: '经济日历',
            info: '日历说明',
            month: '当前月份',
            status: { loading: '正在加载经济日历…', empty: '本月没有任何事件。', beforeDataStart: '这个月早于数据起点，还没有这段数据。', noSourceEnabled: '日历来源都没有启用' },
            /* 来源没有读者当前语言的内容：这是「没有这种语言」，不是「本月没有事件」。
               它画在月区的说明行里，不进空态（产品 2026-11-09：空态只属于「都读到了、都为空」）。 */
           
            emptyState: { title: '尚未导入或采集官方日程', manageAction: '管理宏观日历' },
            failures: { 'calendar-query-unavailable': '经济日历暂时不可用。', 'query-input-invalid': '经济日历查询无效。', 'event-not-found': '未找到该事件详情。' },
            importance: { high: '高' },
            states: { scheduled: '待公布', released: '已发布', cancelled: '已取消' },
            categories: { inflation: '通胀', employment: '就业', growth: '增长', 'monetary-policy': '货币政策', consumption: '消费' },
            // 已注册的 9 个指标**引用**分析侧那一份（`registeredEventNames`），不再各写一套措辞；
            // `unknown` 是官方路线里没有注册名字的那些行（`labelKey === 'unknown'`）的兜底词，
            // 它不是任何一个发布的名字，所以留在这里。
            events: { ...registeredEventNames['zh-CN'], unknown: '官方宏观事件' },
            /*
             * 事件说明（R36 #34「说明文案」那一半，产品审定稿
             * `docs-private/iterations/r36-calendar-event-enrichment/04-event-explanations-final.md`）。
             * 26 段 / 26 个概念键：每段三段——这场发布是什么 / 为什么值得看 / 看哪里。
             * 最近一段是规则生成的到期事件（`options-expiry`），不是官方发布，说明照这件事本身写。
             * 按「概念」取键，不按族名各写一份——四对同一份数据的族共用一段（见该稿 §1①）；
             * 族 → 键的映射在 `calendarEventExplanation.ts`，不在这张表里。
             * 取不到键 → 详情里**整段不出现**：不留空行、不写兜底句、不拿别的族的文案顶上。
             */
            explanations: {
              'cpi': {
                what: '美国劳工统计局每月公布的消费者物价指数，统计城市家庭一篮子商品和服务的价格变化。',
                why: '它是市场给美联储降息路径定价时最常引用的通胀读数，读数超出预期时，美元和美债收益率往往同时动。',
                watch: '先看同比的绝对水平，再看环比是否连续多月偏高，最后看能源和食品之外的分项有没有扩散。'
              },
              'core-cpi': {
                what: '核心 CPI 是同一份发布里剔除食品和能源之后的读数。',
                why: '食品和能源波动大，核心更能看出通胀的趋势，所以利率预期更看重这一条。',
                watch: '看环比是否连续几个月停在同一个区间，以及房租、医疗服务这些变化慢的分项在往哪走。'
              },
              'nonfarm': {
                what: '美国劳工统计局每月初发布的非农就业报告，统计企业调查里的新增就业人数。',
                why: '它同时说明经济还在不在扩张、劳动力市场还有多紧，是美联储决定降息还是按兵不动的关键依据之一。',
                watch: '看新增人数的三个月均值、前两个月的修正方向，再看失业率和时薪有没有给出同一个信号。'
              },
              'unemployment': {
                what: '失业率来自同一份就业报告的家庭调查，是正在找工作却还没有工作的人占劳动力的比例。',
                why: '它往往比非农更早出现拐点，也决定市场怎么理解「劳动力市场在降温」这句话。',
                watch: '看三个月的累计变化，以及它和参与率、非农是不是同向。'
              },
              'unemployment-u6': {
                what: 'U6 是同一份报告里最宽的失业口径，把想找全职却只能做兼职的人、以及近期放弃找工作的人也算进来。',
                why: '它比官方失业率更贴近基层就业的松紧，经济转弱时上行更快，是判断衰退压力的旁证。',
                watch: '看 U6 与官方失业率之间的差距有没有扩大。'
              },
              'average-hourly-earnings': {
                what: '平均时薪是同一份就业报告里的工资读数，统计非农企业平均每小时付多少钱。',
                why: '工资是服务通胀最大的一块成本，涨得太快，市场就会担心通胀下不来。',
                watch: '看环比的三个月均值，以及它和生产率、核心服务通胀能不能对上。'
              },
              'real-average-hourly-earnings': {
                what: '实际平均时薪是平均时薪扣掉物价之后的读数，代表居民购买力的变化。',
                why: '工资涨得再快，如果被通胀吃掉，就不会变成消费，所以这一条决定工资上涨的实际含义。',
                watch: '看同比是正是负，以及它和个人支出、零售销售的方向是否一致。'
              },
              'average-weekly-hours': {
                what: '平均每周工时是同一份就业报告里的工作时间读数。',
                why: '企业通常先减少工时、再考虑裁员，所以工时下滑常常早于失业率上行。',
                watch: '看制造业工时和整体工时的分化，以及它和非农新增是否互相印证。'
              },
              'participation-rate': {
                what: '参与率是同一份就业报告里的劳动力供给读数，指适龄人口里在工作或积极找工作的人占多少。',
                why: '就业增长如果来自更多人进入劳动力市场，和来自企业招人需求，含义完全不同。',
                watch: '看月度变化，以及 25 到 54 岁这个核心年龄段的方向。'
              },
              'private-payrolls': {
                what: '私营部门就业是同一份报告里扣掉政府之后的就业人数。',
                why: '政府招聘会盖住私营需求的强弱，这一条更接近企业自己的用工意愿。',
                watch: '看它和非农总数的差额，以及服务业和商品生产谁在贡献。'
              },
              'manufacturing-payrolls': {
                what: '制造业就业是同一份报告里的行业分项，统计工厂的用工人数。',
                why: '制造业对利率和海外需求最敏感，它的转向常被当作周期的先行信号。',
                watch: '看连续几个月的方向，不要只看单月。'
              },
              'government-payrolls': {
                what: '政府就业是同一份报告里的公共部门用工人数，包括联邦、州和地方。',
                why: '私营部门走弱时，政府招聘能把非农总数托住，所以两者要分开看。',
                watch: '看联邦和地方各自的变化，以及它是否在解释非农与私营就业之间的缺口。'
              },
              'fomc': {
                what: 'FOMC 是美联储的议息会议，公布利率目标区间，会后有主席记者会，季度会议还会给出经济预测。',
                why: '它直接决定美元的融资成本，也是全球风险资产估值的锚，传导比任何一份数据都快。',
                watch: '看结果是否符合预期、声明措辞改了什么、点阵图给出的利率路径，以及记者会的语气。'
              },
              'gdp-real-growth': {
                what: '美国商务部每季度公布三次 GDP，按年化季率报实际增长，三次分别是初值、修正值和终值。',
                why: '它是判断经济有没有走向衰退、美联储还剩多少空间的主要依据，这一行报的是扣掉价格之后的增长。',
                watch: '看环比折年率和预期的差距，再看消费、投资、净出口各自贡献了多少。'
              },
              'gdp-real-level': {
                what: '实际 GDP 水平是同一份 GDP 报告里的总量，按年化后的链条美元计，不是增长率。',
                why: '它给出经济的绝对规模，用来看增长是在多大的体量上发生的。',
                watch: '看它的季度增量与上一季度的差距，并记住它和年化季率不是同一个数。'
              },
              'gdp-deflator': {
                what: 'GDP 平减指数是同一份 GDP 报告里的整体价格读数，包含经济里所有最终产品。',
                why: '它是最宽的通胀口径，和 CPI、PCE 放在一起，能看出通胀压力落在哪一层。',
                watch: '看它和 CPI、PCE 的背离，以及内需部分的价格方向。'
              },
              'final-sales': {
                what: '最终销售是同一份 GDP 报告里扣掉库存变化之后的销售读数。',
                why: '库存会让 GDP 的短期波动失真，最终销售更接近真实需求。',
                watch: '看它和 GDP 的差距，以及连续两个季度的方向。'
              },
              'pce-price': {
                what: 'PCE 物价指数是美国商务部每月随个人收入与支出报告公布的物价读数，权重来自居民实际买了什么；这一行是价格，不是支出金额。',
                why: '它是美联储更偏好的通胀口径，季度版本还进入它的经济预测。',
                watch: '看同比离 2% 还有多远，以及环比折成一年的速度是在升还是在降。'
              },
              'core-pce-price': {
                what: '核心 PCE 物价指数是同一份报告里剔除食品和能源之后的读数。',
                why: '美联储判断通胀能不能回到目标，主要看这一条，它也直接连到利率路径的预期。',
                watch: '看同比是否继续向 2% 收敛，以及近三个月环比折年的方向。'
              },
              'personal-income': {
                what: '个人收入是同一份报告里的居民收入读数，包括工资、经营收入、租金和转移支付。',
                why: '收入决定后面能不能撑住消费，是消费支出这条链的起点。',
                watch: '看环比是否稳定、工资收入这一项贡献多少，以及它和时薪的方向是否一致。'
              },
              'personal-spending': {
                what: '个人支出是同一份报告里的居民消费金额，按月公布；这一行是金额，不是物价，季调与未季调是同一组数的两个口径。',
                why: '消费占美国经济的大头，它的强弱直接决定增长能不能延续。',
                watch: '看扣掉价格之后的实际增速，以及它和零售销售是否互相印证。'
              },
              'real-personal-spending': {
                what: '实际个人消费支出是扣掉价格之后的消费金额，代表居民真正买到了多少东西。',
                why: '名义支出可能被涨价推高，实际支出才说明消费是在扩张还是在收缩。',
                watch: '看环比的实际增速，以及它和名义支出的差距有多大。'
              },
              'policy-rate-emu': {
                what: '欧洲央行管理委员会公布的利率决议，为主要再融资利率和存款便利利率定档。',
                why: '欧元区是全球美元之外最大的融资池，它的利率决定会改变欧元汇率和跨境资金流向。',
                watch: '看结果是否符合预期、声明对通胀和增长的表述变了什么，以及行长记者会的语气。'
              },
              'policy-rate-gb': {
                what: '英国央行货币政策委员会公布的银行利率决定，同时给出投票分布。',
                why: '英国通胀和工资的压力常被当作发达经济体里更早的样本，它的转向对全球利率预期有参考价值。',
                watch: '看投票是几比几、声明对工资和服务的说法，以及季度货币政策报告里的预测路径。'
              },
              'policy-rate-jp': {
                what: '日本央行公布的政策利率决定，会后有行长记者会。',
                why: '日元是全球套息交易的主要融资货币，日本利率方向一变，跨境资金的成本就跟着变。',
                watch: '看结果是否符合预期、声明对工资和通胀的表述，以及行长对下次调整的暗示。'
              },
              /*
               * R46 期权到期：概念键 `options-expiry`（族 `OPTIONS_EXPIRY`、辖区 `GLB`）。
               * 它不是官方发布——日期由规则生成（每月最后一个周五 08:00 UTC）——所以「为什么值得看」
               * 讲的是到期结算这件事本身，不是某个机构的数据。
               */
              'options-expiry': {
                what: 'Deribit 上 BTC 与 ETH 期权的月度到期，在每月最后一个周五 08:00 UTC 结算；季度末的那个月就是这一次，不另算一条。',
                why: '到期会把当月的未平仓合约一次性结算掉，所以日历上这一天的规模，是这批合约的到期名义金额。日期由规则决定、不用等公告，BTC 和 ETH 落在同一时刻。',
                watch: '看到期名义规模和看涨/看跌占比：前者是未平仓合约数 × 合约面值 × 标的价，是到期金额不是成交额；它只算 Deribit 一家，不含 CME、Binance 等平台，别当成所有交易所的到期量。'
              },
            },
            /*
             * AI 解读（R36 #34 第二半）：只在事件详情抽屉出现。生成时刻与依据范围必须露出来——
             * 读者要能分清「这段是模型写的、哪一刻写的、用了哪几项」，那是它与固定说明的分界。
             * 低档与未分级不会走到这里（服务侧就不生成），所以界面不需要为它们准备文案。
             */
            interpretation: {
              title: 'AI 解读',
              /* 一条模板键：时刻与依据范围之间的标点属于文案，不进代码（海报行那个病的第二次）。 */
              meta: '生成于 {time} · 依据：{scope}',
              /* 空依据与「读不懂」是两件事：空数组整行不画（这条是只有时刻的那一行）。 */
              metaTime: '生成于 {time}',
              /* 三项全认不出时的兜底：不拿空串、也不假装是某一项。 */
              basisFallback: '这条事件的数据',
              /* 读与生成共用一句中性文案：句子不按「读/生成」分叉。 */
              loading: '正在加载解读',
              unavailable: '这次没能生成解读。',
              retry: '重新生成',
              /* 读失败那一档的动作是**重读**（本地读取，不花钱），所以不叫「重新生成」。 */
              retryRead: '重试',
              /* 行状态（用户 2026-12-13 定的形态 A）：一行标签+值，行尾一颗图标触发。 */
              status: {
                absent: '未生成', generating: '生成中', ready: '已出稿',
                /* 已出稿带份数：手动重生成一次就是新的一份（用户 2026-12-13 要求能看出新旧）。 */
                readyVersion: '已出稿 · 第 {version} 版',
                /* 点下去服务回「没生成」：有原因码就照它说人话，没有原因（旧服务）也要说话，不许装没事。 */
                absentNoReason: '这次没有生成 · 原因未记录',
                /* 未登记的原因码：把码原样露出来（排查时这是唯一线索，不许统一成「原因未记录」）。 */
                absentWithCode: '这次没有生成 · {code}'
              },
              /* 服务侧在早退点回的原因码 → 人话。键闭集与契约同步，新增码要在这里补一条。 */
              requestFailure: {
                'event-unresolved': '这条事件解析不出来，无法生成解读',
                'no-actual': '这条还没有实际值，等发布之后再试',
                'tier-never': '这一档不生成 AI 解读',
                'no-consensus-fact': '这条缺少预期/前值，事实包不完整',
                'unknown': '这次没有生成，原因见详情'
              },
              failure: {
                'model-unavailable': '模型服务还没就绪，配置好之后再试。',
                'provider-error': '模型服务这次没有回答，可以重试。',
                /* 读失败不是「模型没回答」：我们根本没问过模型，两句话不能混成一句。 */
                'read-failed': '暂时读不到这条解读',
                timeout: '模型这次超时了，可以重试。',
                'invalid-output': '生成的文字没有通过校验，可以重试。',
                'fact-mismatch': '生成的文字引用了数据里没有的数，已丢弃，可以重试。'
              },
              scope: { event: '这条发布', actual: '实际值', previous: '前值', consensus: '预期', history: '往期读数' }
            },
            /* 结构日（规则算出的国际市场日程）的三组闭集，2026-12-02 架构师定 shape。
               不复用 `releaseTimeSource`：那个说的是「时刻从哪来」，这里 `dateBasis` 说的是
               「日期从哪来」，一个值压两种含义正是本次要修的病。`dayTiming` 与相位分开存，
               不由相位推出时点（同一相位换市场就变）。留空那一档不在这里：它不占词位，
               所以这一块没有「待定」这个值。 */
            structureDay: {
              dayTiming: { 'after-close': '收盘后', close: '收盘', open: '开盘', 'all-day': '全天' },
              phaseSuffix: { announcement: '公告', execution: '执行', effective: '生效' },
              dateBasis: { official: '官方', 'rule-derived': '按规则推算' },
              dateBasisNote: '未取到官方公告',
              singleAria: '单项日程'
            },
            abbreviations: {
              fomc: 'FOMC', cpi: 'CPI', 'core-cpi': 'Core CPI', 'nonfarm-payrolls': '非农', unemployment: '失业率',
              'average-hourly-earnings': '时薪', pce: 'PCE', 'core-pce': 'Core PCE', gdp: 'GDP', unknown: '宏观'
            },
            details: { title: '事件详情', category: '类别', period: '统计周期', source: '来源', sourceTitle: '源标题', time: '发布时间', importance: '重要性', state: '状态', actual: '实际值', previous: '前值', valueNotYet: '尚未公布', valueNotProvided: '源未给出', consensusMissing: '预期值未提供', consensusUnreadable: '暂时读不到', consensusUnreadableReason: '已有观测，但预期字段为空（数据缺口）。', consensusReadFailedReason: '这次没有读到市场观测（读取失败），不是没有预期。', consensusFromMarket: '预期来自市场源', content: '事件内容', contentCoverage: '覆盖指标', contentCoverageNone: '这条事件不覆盖指标', contentIdentity: '事件标识', contentOfficial: '官网', contentOfficialPending: '待核', contentOfficialNoCode: '这条没有对应指标码，没有官网', contentNotCaptured: '未提供', revisions: '数值修订', revisionsLoading: '正在读取修订…', revisionsNotRecorded: '未记录', revisionsUpdatedAt: '更新于', revisionsSource: '来源', 
              contentHierarchy: '指标层级', hierarchyOwned: '所属指标：{name}',
              sourceWritesTitle: '各来源记录', sourceWritesRevision: '写入记录',
              sourceWritesObservation: '当前观测',
              sourceWritesConsensusConflict: '预期多源不一致', sourceWritesActualConflict: '实际值多源不一致',
              sourceWritesPreviousConflict: '前值多源不一致', sourceWritesUncomparable: '多源预期不一致，暂不比较',
              hierarchyChildren: '分项：{names}', hierarchySeparator: '、', scheduledDateOnly: '官方未公布具体时间', timeNotPublished: releaseTimeWords['zh-CN'], timeNotPublishedReason: '这一场官方没有公布发布时间，所以这里不显示具体时刻。不是我们没读到。', editedTime: '已编辑', webBackfillTime: '网上补录', webBackfillTimeDomain: '网上补录 · {domain}',
              /* 同一期发过多次时，详情里逐条列：序号是事实，阶段名（初值/终值）是推断，不写。 */
              releaseOrdinal: '第 {index} 次',
              editTime: { label: '发布时间（可编辑）', save: '保存', cancel: '取消', restore: '恢复官方/惯例', saved: '已保存你的时间。', rejected: '保存失败：时间或日期不合法。', ambiguous: '该时刻在本地时区出现两次（夏令时切换），请换一个时间。', hint: '编辑会保存你的日期与时间，并覆盖官方与惯例值。' },
              /* 手动触发补采（用户 2026-12-10）：三行各一颗查询、详情顶部「整条查一遍」、日历页「补今天缺的」。 */
              backfill: {
                queryTime: '让丑牛查发布时间',
                queryConsensus: '让丑牛查市场预期',
                queryOfficial: '让丑牛查官网',
                queryAll: '整条让丑牛查一遍',
                queued: '排队中',
                done: '已补 · {domain}',
                doneWithoutDomain: '已补',
                missed: '没查到',
                consensusKept: '已排队 · 抓到后与现有值并列显示',
                allResult: '已派 {count} 项',
                todayAction: '补今天缺的',
                todayResult: '已派 {count} 条',
                todayEmpty: '今天没有缺的',
                gapRow: '今天还有 {count} 条缺预期',
                gapRowAction: '查',
                gapRowAria: '今天还有 {count} 条缺预期，打开当日事件列表',
              },
              /* 行尾那颗图标触发的读屏名（只收键，句子在文案表里）。 */
              interpretation: {
                generateAria: '生成这一条事件的 AI 解读',
                retryAria: '重新生成这一条事件的 AI 解读'
              },
              /* 人工填值那一格（原型 12f5364）：保存/取消复用上面 `editTime.save` / `.cancel`，不另落两份。 */
              valueEdit: {
                editAria: '编辑{field}',
                inputAria: '{field}，人工输入',
                clear: '清除人工值，回到来源值',
                saving: '正在保存',
                saved: '已保存',
                failed: '保存失败，这个值没有改动，可以再试',
                manual: '人工',
                /* 网上回补（用户 2026-12-07）：数不是官方给的，行尾必须说清楚是从哪找来的。 */
                webBackfill: '网上回补 · {domain}',
                /* 共识这一格自己一套说法（Chief 2026-12-10 §2.5）：网上抓来的预期不是数据商口径。 */
                webConsensus: '网上共识 · {domain}',
                webConsensusConflict: '两源不一致',
                webConsensusAlternate: '{value} · {domain}',
                empty: '不能为空；要清掉人工值请点「清除」',
                format: '只填数字，可以带负号和小数点，例如 -0.4',
                unit: '只填数字，不带 % 或单位',
                decimals: '最多三位小数',
                /* 身份键拼不出来（缺段 / 段里有分隔符 / 段超长）时不给铅笔，用这一句说明为什么：
                   默默不出现，读者会以为这个值本来就不让改。 */
                unavailable: '这条缺指标码或统计期，暂时不能填'
              } },
            sources: { federalReserve: 'Federal Reserve Board (Fed)', bea: '美国经济分析局（BEA）', blsManualIcs: '美国劳工统计局（BLS，手动 ICS）', blsAutomaticSchedule: '美国劳工统计局（BLS，自动年度日程）' },
            sourceMarkers: { federalReserve: 'Fed', bea: 'BEA', blsManualIcs: 'BLS', blsAutomaticSchedule: 'BLS' },
            periods: { officialNotPublished: '官方未提供统计期' },
            caveats: { 'official-value-revised': '已修正', 'official-time-not-published': '官方尚未公布具体发布时间。', 'official-timezone-not-published': '官方尚未公布发布时间所属时区。', 'official-period-not-published-in-ics': 'BLS ICS 未提供统计周期。', 'manual-ics-import': '此 BLS 日程来自手动导入的 ICS 文件。', 'bls-python-schedule': '此 BLS 日程由本机 Python requests 自动同步。' },
            moreEvents: '+{count} 项',
            dayEvents: { title: '{date} 的事件', listLabel: '当天全部事件', close: '关闭', moreAriaLabel: '+{count} 项事件' },
            manualImport: {
              action: '导入 BLS ICS',
              title: '导入 BLS ICS 日程',
              filename: '文件',
              actions: { confirm: '导入到日历', cancel: '取消', close: '关闭' },
              status: { importing: '正在导入本地 ICS 文件…' },
              counts: { totalEvents: 'BLS 日历事件', supportedReleaseGroups: '支持的发布组', generatedEvents: '生成的日历事件', unsupportedEvents: '未支持的事件', insertedCount: '新增日程', rescheduledCount: '改期日程', unchangedCount: '未变化日程' },
              results: { imported: '已将 BLS 日程导入日历。', unchanged: '此 BLS 日程与当前日历一致。' },
              failures: { 'invalid-file': '请选择完整的 BLS ICS 文件。', 'unsupported-calendar': '该 ICS 文件不是受支持的 BLS 发布日历。', 'no-supported-events': '该 BLS ICS 文件没有当前支持的发布日程。', 'persistence-failed': '无法保存此 BLS 日程，请稍后重试。' }
            },
            blsRefresh: {
              action: '刷新 BLS 数据',
              title: '刷新 BLS 发布数据',
              confirmation: '将请求 BLS 官方数据并更新对应完整发布组：CPI 与核心 CPI，或非农、失业率与平均时薪。',
              confirm: '刷新', cancel: '取消', pending: '正在刷新 BLS 数据…',
              /* 置灰的刷新键自己的行内句：为什么不能刷新、什么时候能好。
                 完整原因码不进正文（读者的说法在这里，码在键旁那颗 ⓘ 里）。 */
              blocked: '暂时不能刷新：官方站点拒绝了当前网络。恢复时间未知。',
              reasonCodeAria: '原因码',
              updated: '已刷新对应完整 BLS 发布组的数据。', unchanged: '对应完整 BLS 发布组的数据已是最新。', unavailable: '对应完整 BLS 发布组的官方数据暂不可用，未保存任何值。'
            },
            recordTimes: {
              // 两行只写字段名与值：说明（「不是发布时间」之类）归 ⓘ，不进正文。
              createdAt: '创建时间',
              actualDetectedAt: '实际值获取时间'
            },
            fomcRefresh: {
              publishedAt: '官方公布时间', retained: '刷新失败，显示上次官方值',
              action: '获取官方值',
              confirm: '获取', cancel: '取消',
              confirmation: '将请求 Fed 官方 FOMC 决议并更新此事件的已验证值。',
              pending: '正在获取 Fed 官方值…',
              updated: '已获取 Fed 官方值。', unchanged: 'Fed 官方值已是最新。', unavailable: 'Fed 官方值暂不可用，未保存任何值。'
            }
          },
          drawer: {
            title: '激活数字货币 Agent',
            subtitle: '以下为静态情报源预设，当前不会保存或启动任何采集。',
            tiers: { required: '必需', recommended: '推荐', optional: '可选' },
            sources: {
              'fear-greed': { name: '恐惧与贪婪指数', description: '市场风险偏好与拥挤度。' },
              'spot-momentum': { name: '现货市场动量', description: 'BTC / ETH 现货趋势与成交背景。' },
              'funding-rate': { name: '合约资金费率', description: '衍生品杠杆与拥挤度。' },
              'macro-calendar': { name: '宏观日历（CPI / 非农 / FOMC）', description: '宏观事件窗口与预期重定价风险。' },
              'stablecoin-defi': { name: '稳定币与 DeFi', description: '链上流动性与资金背景。' },
              'regulation-exchange': { name: '监管与交易所', description: '监管、公告与基础设施状态。' },
              'industry-news': { name: '行业新闻', description: '行业叙事与背景线索。' }
            },
            detailTitle: '选中情报源',
            detailFallback: '未选择情报源',
            sourceListTitle: '静态情报源',
            sourceListStatus: '7 / 7 预设',
            sourceDetails: {
              'fear-greed': { scope: '风险偏好 / 市场拥挤度', adapter: 'Metric REST', endpoint: 'Static preview', cadence: '每 10 分钟' },
              'spot-momentum': { scope: 'BTC / ETH 现货趋势', adapter: 'Market feed', endpoint: 'Static preview', cadence: '每 5 分钟' },
              'funding-rate': { scope: '合约杠杆拥挤度', adapter: 'Derivatives feed', endpoint: 'Static preview', cadence: '每 5 分钟' },
              'macro-calendar': { scope: 'CPI / 非农 / FOMC', adapter: 'Calendar feed', endpoint: 'Static preview', cadence: '每日' },
              'stablecoin-defi': { scope: '链上流动性', adapter: 'On-chain feed', endpoint: 'Static preview', cadence: '每小时' },
              'regulation-exchange': { scope: '公告与基础设施状态', adapter: 'Event feed', endpoint: 'Static preview', cadence: '每 15 分钟' },
              'industry-news': { scope: '行业叙事与背景', adapter: 'News feed', endpoint: 'Static preview', cadence: '每小时' }
            },
            detailFields: { scope: '覆盖范围', adapter: '适配器', endpoint: '连接', cadence: '采集节奏', status: '静态预览：不会保存、测试或启动采集。' },
            unverified: '尚未启用',
            activate: '开始预热并激活'
          }
        },
        views: {
          overview: '概览',
          timeline: '时间线',
          sentiment: '情绪'
        },
        filtersPanel: {
          timeRange: '时间范围',
          sourceGroup: '来源分组',
          scope: '关联范围',
          symbol: '标的',
          symbolPlaceholder: 'BTC',
          horizon: '情绪窗口',
          includeBackfill: '显示历史回填',
          layer: '情报层级',
          direction: '影响方向',
          eventFamily: '事件类型',
          sourceReliability: '来源可靠性',
          timeRanges: {
            '24h': '24 小时',
            '7d': '7 天',
            '30d': '30 天'
          },
          sourceGroups: {
            all: '全部来源',
            exchange: '交易所',
            regulator: '监管',
            media: '媒体',
            social: '社交'
          },
          scopes: {
            both: '持仓 + 自选',
            'active-exposure': '仅持仓',
            watchlist: '仅自选',
            all: '全部相关'
          },
          horizons: {
            '15m': '15 分钟',
            '1h': '1 小时',
            '4h': '4 小时',
            '24h': '24 小时'
          },
          layers: {
            all: '全部层级',
            macro: '宏观',
            industry: '行业',
            asset: '资产',
            exchange: '交易所',
            project: '项目',
            infrastructure: '基础设施'
          },
          directions: {
            all: '全部方向',
            bullish: '利多',
            bearish: '利空',
            neutral: '中性',
            mixed: '混合'
          },
          eventFamilies: {
            all: '全部事件',
            'text-event': '文本事件',
            'metric-event': '指标事件',
            mixed: '混合事件'
          },
          reliabilities: {
            all: '全部可靠性',
            official: '官方',
            'exchange-api': '交易所 API',
            aggregator: '聚合器',
            'page-extract': '页面提取',
            community: '社区'
          }
        },
        overview: {
          highImpact: '高影响事件',
          sentimentSummary: '情绪摘要',
          alertChanges: '告警相关变更',
          sourceFreshness: '来源最近更新时间',
          empty: '暂无数据',
          columns: {
            title: '事件',
            source: '来源',
            alertStatus: '告警状态'
          }
        },
        console: {
          statusStrip: {
            matchingEvents: '匹配事件',
            effectiveSignals: '有效信号',
            liveSources: '运行中来源',
            needsAttention: '待处理',
            filterSummary: '当前筛选',
            fearGreed: '恐惧贪婪',
            fearGreedNotCollected: '未采集',
            emptyHint: {
              'no-sources-enabled': '尚未启用任何可运行情报源。请打开情报源设置并启用采集。',
              'enabled-never-run': '来源已启用但尚未完成首次采集。请立即运行或等待调度。',
              'source-failed': '最近采集失败。请打开运行状态查看失败来源。',
              'filters-too-narrow': '当前筛选条件过窄，已隐藏可用事件。请清除筛选。',
              'no-sentiment-signal': '已有事件但未形成可计算情绪信号。请查看时间线或检查影响规则。',
              'no-recent-events': '当前时间范围内没有匹配事件。'
            },
            filterTokens: {
              timeRange: { '24h': '24小时', '7d': '7天', '30d': '30天', all: '全部时间' },
              sourceGroup: {
                all: '全部来源',
                exchange: '交易所',
                regulator: '监管',
                media: '媒体',
                social: '社交'
              },
              scope: { all: '全部相关', both: '持仓+自选', 'active-exposure': '仅持仓', watchlist: '仅自选' },
              layer: {
                all: '全部层级',
                macro: '宏观',
                industry: '行业',
                asset: '资产',
                exchange: '交易所',
                project: '项目',
                infrastructure: '基础设施'
              },
              direction: { all: '全部方向', bullish: '利多', bearish: '利空', neutral: '中性', mixed: '混合' },
              horizon: { '15m': '15分钟', '1h': '1小时', '4h': '4小时', '24h': '24小时' },
              symbol: {},
              eventFamily: { 'text-event': '文本事件', 'metric-event': '指标事件', mixed: '混合事件' },
              sourceReliability: {
                official: '官方',
                'exchange-api': '交易所 API',
                aggregator: '聚合器',
                'page-extract': '页面提取',
                community: '社区'
              }
            }
          },
          layerDesk: {
            title: '三层情报台',
            collectionState: '采集状态',
            latestEvent: '最新事件',
            noRecentEvent: '暂无近期事件',
            lastSuccess: '上次成功',
            readiness: '覆盖情况',
            readinessCounts: { live: '已上线', fixtureReady: 'Fixture', planned: '待实现' },
            plannedCoverage: '待实现覆盖',
            fixtureCoverage: 'Fixture 覆盖',
            fearGreedTitle: '恐惧与贪婪指数',
            fearGreedNotCollected: '未采集',
            collectionStates: {
              healthy: '健康',
              degraded: '部分可用',
              failed: '失败',
              pending: '待采集',
              paused: '已暂停',
              'none-enabled': '未启用'
            },
            readinessLabels: {
              live: '已上线',
              'fixture-ready': 'Fixture',
              planned: '待实现'
            }
          },
          recentEvents: {
            title: '近期有效事件',
            empty: '当前没有可展示事件。',
            columns: {
              event: '事件',
              layer: '层级',
              direction: '方向',
              source: '来源',
              time: '时间'
            }
          },
          sourceCoverage: {
            title: '来源覆盖',
            v2Required: 'V2',
            columns: {
              source: '来源',
              layer: '层级',
              state: '状态',
              items: '事件',
              impacts: '影响'
            },
            productionStates: {
              fresh: '新鲜',
              stale: '过期',
              pending: '待采集',
              failed: '失败',
              disabled: '未启用',
              'fixture-only': 'Fixture',
              planned: '待实现'
            },
            readinessLabels: {
              live: '已上线',
              'fixture-ready': 'Fixture',
              planned: '待实现'
            }
          },
          fearGreedBuckets: {
            'extreme-fear': '极度恐惧',
            fear: '恐惧',
            neutral: '中性',
            greed: '贪婪',
            'extreme-greed': '极度贪婪'
          },
          fearGreedInterpretation: {
            'extreme-fear': '风险偏好偏弱，可能意味着抛压，但不是自动做多信号。',
            fear: '市场偏防御，风险资产需要更强催化剂。',
            neutral: '该指数未给出明显拥挤信号。',
            greed: '风险偏好抬升，需关注拥挤与杠杆。',
            'extreme-greed': '拥挤风险偏高，应视为混合或回调风险输入。'
          },
          attentionKinds: {
            'source-failed': '来源采集失败',
            'source-pending': '来源待首次采集',
            'credential-missing': '缺少 API 凭证',
            'planned-source-visible': '待实现来源（仅路线图）',
            'fixture-ready-source-visible': 'Fixture 来源（非生产数据）'
          },
          filterTokens: {
            timeRange: { '24h': '24小时', '7d': '7天', '30d': '30天', all: '全部时间' },
            sourceGroup: {
              all: '全部来源',
              exchange: '交易所',
              regulator: '监管',
              media: '媒体',
              social: '社交'
            },
            scope: { all: '全部相关', both: '持仓+自选', 'active-exposure': '仅持仓', watchlist: '仅自选' },
            layer: {
              all: '全部层级',
              macro: '宏观',
              industry: '行业',
              asset: '资产',
              exchange: '交易所',
              project: '项目',
              infrastructure: '基础设施'
            },
            direction: { all: '全部方向', bullish: '利多', bearish: '利空', neutral: '中性', mixed: '混合' },
            horizon: { '15m': '15分钟', '1h': '1小时', '4h': '4小时', '24h': '24小时' },
            symbol: {},
            eventFamily: { 'text-event': '文本事件', 'metric-event': '指标事件', mixed: '混合事件' },
            sourceReliability: {
              official: '官方',
              'exchange-api': '交易所 API',
              aggregator: '聚合器',
              'page-extract': '页面提取',
              community: '社区'
            }
          }
        },
        detailContext: {
          contextTitle: '工作台上下文',
          filterSummary: '当前筛选',
          matchingEvents: '匹配事件',
          effectiveSignals: '有效信号',
          latestSuccess: '最近成功采集',
          needsAttention: '待处理项',
          plannedCoverage: '待实现能力',
          fearGreed: '恐惧与贪婪指数',
          fearGreedScore: '指数分数',
          fearGreedClassification: '分类',
          fearGreedUpdatedAt: '更新时间',
          fearGreedSource: '来源',
          fearGreedReadiness: '实现状态',
          fearGreedCollectionState: '采集状态',
          fearGreedNotCollected: '未采集',
          fearGreedIncludedInAggregate: '纳入聚合',
          fearGreedIncluded: '已纳入',
          fearGreedExcluded: '未纳入',
          fearGreedStateLabels: {
            live: '已采集',
            pending: '采集待完成',
            failed: '采集失败',
            'not-collected': '未采集'
          },
          fearGreedReadinessLabels: {
            live: '可采集',
            'fixture-ready': 'Fixture 可验证',
            planned: '待实现'
          },
          actions: {
            clearFilters: '清除筛选',
            openRuntime: '运行状态',
            openTimeline: '打开时间线',
            openSettings: '情报源设置'
          }
        },
        timelineView: {
          empty: '暂无时间线事件。',
          retryAssessment: '重试',
          columns: {
            event: '事件',
            source: '来源',
            eventType: '类型',
            publishedAt: '发布时间',
            detectedAt: '检测时间',
            symbols: '标的',
            assessmentStatus: '评估状态',
            alertStatus: '告警状态',
            layer: '层级',
            direction: '方向',
            confidence: '置信度',
            impactScope: '影响范围',
            revision: '有更新',
            noSymbols: '全市场'
          }
        },
        sentimentView: {
          empty: '暂无情绪聚合。',
          columns: {
            scope: '范围',
            horizon: '窗口',
            score: '分数',
            label: '标签',
            signals: '信号数',
            layerBreakdown: '层级贡献'
          }
        },
        detailPanel: {
          empty: '选择一行以查看详情。',
          sources: '来源',
          latestRevision: '最新修订',
          latestAssessment: '最新评估',
          rawEvidence: '原始证据',
          sentimentScope: '情绪范围',
          sentimentScore: '情绪分数',
          supportingEvents: '支撑事件',
          translationStatus: '翻译状态',
          translatedAt: '翻译时间',
          retryTranslation: '重试翻译',
          impacts: '影响评估',
          metricEvent: '指标事件',
          transmissionLogic: '传导逻辑',
          evidence: '证据',
          forecastMissing: '缺少预测值，已使用前值对比',
          forecast: '预测',
          previous: '前值',
          surprise: '意外方向',
          confidence: '置信度',
          magnitude: '幅度',
          expected: '预期',
          clusters: '聚类',
          items: '条目',
          supportingEvidence: '支撑证据',
          impactRules: '影响规则',
          omittedSupportingItems: '另有 {count} 条未展示'
        },
        translation: {
          translated: '译文',
          original: '原文',
          statuses: {
            translated: '已翻译',
            pending: '待翻译',
            failed: '翻译失败',
            stale: '已过期',
            'not-required': '无需翻译'
          }
        },
        operations: {
          open: '运行状态',
          title: '采集运行状态',
          close: '关闭',
          empty: '暂无来源运行数据。',
          lastSuccess: '上次成功',
          lastFailure: '上次失败',
          failures: '连续失败',
          runtimeStatuses: {
            healthy: '健康',
            degraded: '部分可用',
            failed: '失败',
            paused: '已暂停',
            pending: '待采集'
          }
        },
        display: {
          eventTypes: {
            news: '新闻',
            announcement: '公告',
            incident: '事故',
            maintenance: '维护',
            regulation: '监管',
            macro: '宏观',
            'exchange-status': '交易所状态',
            'system-status': '系统状态',
            'exchange-announcement': '交易所公告',
            blog: '博客'
          },
          aggregateLabels: {
            positive: '偏多',
            negative: '偏空',
            neutral: '中性',
            mixed: '混合'
          },
          scopeTypes: {
            'market-wide': '全市场',
            'risk-assets': '风险资产',
            'crypto-market': '加密市场',
            sector: '板块',
            symbol: '标的',
            watchlist: '自选',
            'active-position': '持仓',
            exchange: '交易所'
          },
          layers: {
            macro: '宏观',
            industry: '行业',
            asset: '资产',
            exchange: '交易所',
            project: '项目',
            infrastructure: '基础设施'
          },
          directions: {
            bullish: '利多',
            bearish: '利空',
            neutral: '中性',
            mixed: '混合'
          },
          reliabilities: {
            official: '官方',
            'exchange-api': '交易所 API',
            aggregator: '聚合器',
            'page-extract': '页面提取',
            community: '社区'
          },
          eventFamilies: {
            'text-event': '文本',
            'metric-event': '指标',
            mixed: '混合'
          }
        },
        filters: {
          both: '持仓 + 自选',
          'active-exposure': '仅持仓',
          watchlist: '仅自选',
          all: '全部相关'
        },
        columns: {
          time: '时间',
          title: '事件',
          relevance: '关联',
          alertStatus: '告警状态'
        },
        enums: {
          relevance: {
            'active-futures-position': '合约持仓',
            'active-spot-exposure': '现货敞口',
            watchlist: '自选',
            'position-and-watchlist': '持仓 + 自选',
            'market-wide-critical': '全市场重大',
            'related-sector': '相关板块',
            irrelevant: '无关'
          },
          alertStatus: {
            none: '未评估',
            suppressed: '已抑制',
            'timeline-only': '仅时间线',
            notify: '已通知'
          },
          assessmentStatus: {
            pending: '未评估',
            queued: '评估排队中',
            evaluating: '评估中',
            evaluated: '已评估',
            failed: '评估失败',
            'model-not-ready': '模型未就绪'
          }
        },
        sourceHealth: {
          collectionGap: '存在采集缺口',
          supportsHistoricalBackfill: '支持历史补采'
        }
      }
    },
    settings: {
macroCalendar: macroCalendarText['zh-CN'],
intelligenceSources: intelligenceSourcesText['zh-CN']
    }
  },
  'en-US': {
mi: miText['en-US'],
    pages: {
      intelligence: {
        title: 'Intelligence',
        subtitle: 'Intelligence control desk: collection status, layered coverage, and next actions',
        loading: 'Loading…',
        loadFailed: 'Load failed. Try again.',
        evaluateAlerts: 'Evaluate Recent Event Alerts',
        evaluatingAlerts: 'Evaluating…',
        empty: 'No relevant events yet. They will appear here once source collection is connected.',
        portal: {
          sampleMode: {
            watermark: 'SAMPLE DATA',
            banner: {
              title: 'Sample mode',
              replay: 'Real historical data · replayed offline',
              scenario: 'Scenario time {time} (not now)',
              noUpdate: 'Does not update',
              exit: 'Exit sample',
              connect: 'Connect real data'
            }
          },
          dailyBriefingGeneratedBanner: {
            title: 'Today’s brief is ready',
            generatedAt: 'Generated at {time}',
            pendingTitle: 'Today’s brief is not generated yet',
            pendingHint: 'Open the daily brief to generate it',
            dismiss: 'Got it'
          },
          moduleLabel: 'MARKET INTELLIGENCE / AGENTS',
          /**
           * "Could not read it" and "there is nothing configured" are two different facts.
           * No source configured is the reader's job (configure in settings); a failed read is
           * ours (try again). One shared sentence would leave the reader guessing which to do.
           */
          data: {
            temporarilyUnavailable: 'Temporarily unavailable',
            drawerUnavailable: 'This data is temporarily unavailable — it is not missing from your setup',
            retry: 'Try again',
            sourcesNotConfigured: 'No source configured yet',
            sourcesNotEnabled: 'The source is off',
            /** Says **which** cell is off: the source name goes in the bracket, never the sentence. */
            sourcesNotEnabledWithSource: 'The source is off ({source})',
            configureSources: 'Configure in settings',
            enableSources: 'Enable in settings'
          },
          agents: {
            crypto: { name: 'Crypto Market Analyst', lens: 'CRYPTO MARKET LENS', sourceSummary: '7 static intelligence sources' },
            stocks: { name: 'Equities Market Analyst', lens: 'EQUITIES MARKET LENS', sourceSummary: 'Sources pending' },
            futures: { name: 'Futures Market Analyst', lens: 'FUTURES MARKET LENS', sourceSummary: 'Sources pending' }
          },
          states: { available: 'Configure activation', comingSoon: 'Coming soon' },
          sourceSummary: { count: '{count} static sources', pending: 'Sources pending' },
          actions: { activate: 'Configure and activate', openDashboard: 'Open dashboard', unavailable: '—' },
          activation: {
            states: { unactivated: 'Not activated', 'waiting-data': 'Preparing data', active: 'Active', sample: 'Sample' },
            progress: 'Enabled {enabled}/{total}',
            actions: { configure: 'Configure activation', progress: 'View activation', open: 'Open dashboard', openSample: 'Open sample dashboard', sampleSwitch: 'Sample mode' },
            previewHint: 'Real historical data replayed offline; exit anytime, writes nothing.',
            drawer: {
              title: 'Activate the crypto analyst',
              subtitle: 'Enable every source below; sample mode stays available after activation.',
              capabilitiesTitle: 'Required capabilities',
              capabilities: { market: 'Market data', sentiment: 'Market sentiment', funding: 'Funding rates' },
              capabilityStates: { missing: 'Not enabled', enabled: 'Waiting for data', ready: 'Ready' },
              groupsTitle: 'Sources',
              tiers: { required: 'Required', recommended: 'Recommended', optional: 'Optional' },
              pending: 'Pending',
              enableRecommended: 'Enable all sources',
              enabling: 'Enabling…',
              failed: 'Enabling failed. Try again.',
              close: 'Close'
            }
          },
          analysisWorkspace: {
            openAgent: 'Full Agent panel', stop: 'Stop', approvalRequired: 'Waiting for tool approval. Open the full Agent panel to review, or stop this run.',
            title: 'Crypto analysis Agent', chat: 'Analysis conversation', openChat: 'Open the analysis chat', openAnalysisDrawer: 'Open Zodiac Hall', analysisDrawerTitle: 'Zodiac Hall', dashboard: 'Market dashboard', view: 'Switch workspace', selectedAnalysis: 'Selected analysis is bound', selectedEvent: 'Selected event', selectedNews: 'Selected news', contextAnalysis: 'Quoted analysis',
            newConversation: 'Market analysis conversation', newChatAction: 'New chat', sessionHistory: 'History', deleteSession: 'Delete chat', deleteSessionConfirm: 'Delete this conversation?', cancel: 'Cancel', noSessions: 'No conversations yet', untitledSession: 'Untitled session', loading: 'Loading Agent…', noSelection: 'Current market · Select a timeline entry to follow up', clearSelection: 'Current market',
            empty: 'Ask the analyst a question or select an analysis below.', input: 'Your question', placeholder: 'What market changes would you like to understand?', followUpPlaceholder: 'Ask about the selected analysis…',
            send: 'Send', sending: 'Analyzing', resize: 'Resize calendar and sentiment', failed: 'Send did not complete. Check the conversation and model configuration before retrying.', modelRequired: 'Select an available model for the crypto analyst in the shared Agent settings.',
            roles: { user: 'You', assistant: 'Market analyst', system: 'System' }, messageStates: { pending: 'Processing', error: 'Run failed', paused: 'Paused' },
            closeDetail: 'Close details', detailUnavailable: 'Details for this entry are unavailable.', readTrace: 'Last read', conclusionBlocks: { change: 'What changed', 'causal-chain': 'Causal chain', condition: 'Premises', macro: 'Macro', evidence: 'Evidence strength', 'data-gap': 'Data gaps' },
            sessionNarrative: { suggested: 'Do: ', avoid: 'Avoid: ', missing: 'Not available this time.' },
            evidenceAndReasoning: 'Evidence and reasoning', scenariosAndWatch: 'Scenarios and watch', scenarios: 'Scenarios', scenarioHorizons: { '0-15m': 'Within 15 minutes', '15m-2h': '15 minutes to 2 hours', '2h-24h': '2 to 24 hours', '1d-3d': '1 to 3 days' }, unknownScenarioHorizon: 'Other horizon', sectionCount: '{count} items', dataCutoffLabel: 'Data cutoff', notInvestmentAdvice: 'Not trading advice', triggerOrigin: {
              label: 'Triggered by: ', separator: ' · ', unknown: 'Unknown source',
              category: { marketStatus: 'Market state', keySentiment: 'Key sentiment', treasuryYield: 'Treasury yields', fearGreed: 'Fear and greed', marketFlows: 'Market flows', funds: 'Fund flows', dailyBriefing: 'Daily brief', calendarBroadcast: 'Calendar broadcast', perpetualPosition: 'Perpetual positions', ratePath: 'Rate path', macroRelease: 'Macro release', macroReading: 'Macro reading', macroDaily: 'Daily macro', scheduledOpen: 'Session open', readerRerun: 'Reader re-run', unknown: 'Unknown source' },
              // The 干支 name: English gets the animal only (no transliterated earthly branch).
              zodiac: { 'market-state': 'Rat', 'news-sentiment': 'Monkey', 'macro-calendar': 'Ox', 'etf-flows': 'Goat', 'open-interest': 'Dog', capital: 'Goat', 'funding-rate': 'Dog', 'fear-greed': 'Tiger', 'ust-rates': 'Dragon', dailyBriefing: 'Rabbit', calendarBroadcast: 'Ox', scheduledOpen: 'Rooster', readerRerun: '', unknown: '' },
              detail: { 'slot-asia': 'Asia open', 'slot-europe': 'Europe open', 'slot-us': 'US open', 'manual-refresh': 'manual re-run', 'manual-initial': 'manual run', 'manual-news': 'item interpretation' }
              , review: { label: 'This is a review', firstPrefix: 'first analysis' },
              triggerWhat: triggerSentenceCopy['en-US'],
              ruleUnnamed: triggerRuleNames['en-US'].ruleUnnamed, dataSourcesLabel: 'Data sources: ', dataSourcesAria: 'Data sources', dataSourcesEmpty: 'No data sources were recorded for this run.', unregisteredSource: ' (unregistered source)',
              basisMissing: 'No trigger basis was recorded for this run',
              triggerSentence: 'Just triggered: {rule} hit on {day}{readings}.',
              triggerSentenceNoReadings: 'Just triggered: {rule} hit on {day}.',
              triggerRevision: 'Just triggered: {rule} had a data revision on {day}; {label} was revised from {from} to {to}.',
              triggerRetry: 'Just triggered: the analysis for {rule} on {day} did not finish last time; this is the retry.',
              thresholdOver: 'over the {threshold} threshold',
              rule: triggerRuleNames['en-US'].rule,
              value: {
                netFlowUsd: 'net outflow',
                observedPct: '15-minute change', thresholdPct: 'threshold', observedRelativeFraction: 'relative deviation', thresholdRelativeFraction: 'threshold',
                ratePct: 'current rate', previousRatePct: 'previous rate', strongDropPct: 'open interest drop', priceChangePct: 'price change',
                dropPct: '15-minute open interest change', volumeMultiple: 'volume multiple', notionalUsd: 'notional open interest',
                strength: 'sentiment strength', dueOffsetMinutes: 'minutes after release',
                close: 'close', rangeHigh: 'range high', rangeLow: 'range low',
                returnPercent: '15-minute return', thresholdPercent: 'threshold', observedPercent: 'distance beyond the range'
              }
            }, changeFacts: 'Fields that changed', changeStructural: 'Structural changes', changeDomainAdded: 'Missing domains added', changeDomainRemoved: 'Missing domains resolved', changeCaveatAdded: 'Data caveats added', changeCaveatRemoved: 'Data caveats cleared', changeEvidenceAdded: 'Evidence added', changeEvidenceRemoved: 'Evidence removed', changeObservationsAdded: 'Observations added', changeObservationsRemoved: 'Left the window',
            changeSummary: 'What changed', noChange: 'No new change since the previous read.', latestConclusion: 'Latest AI conclusion', latestConclusionHint: 'Select a timeline entry below to read that entry in full on the left; the current binding is unchanged.', latestConclusionEmpty: 'No published AI conclusion yet. Start the first analysis from the timeline below.', latestConclusionAttemptFailed: 'The latest analysis attempt failed', latestConclusionLoading: 'Reading the latest AI conclusion…', latestConclusionUnavailable: 'The latest conclusion is unavailable. Try again later.', openDetail: 'Read in full',
            conclusionDirection: { label: 'Direction', bullish: 'Bullish', bearish: 'Bearish', range: 'Range-bound', undecided: 'No call yet', mixed: 'Conflicting signals' },
            directions: { title: 'Operation direction', horizons: { short: 'Short term (0-24h)', medium: 'Medium term (1-7d)', long: 'Long term (1-4w)' }, unknownHorizon: 'Other horizon', confidence: { label: 'Confidence', low: 'low', medium: 'medium', high: 'high' } },
            /**
             * Reader-facing names for the analysis identifiers. The model prompt keeps its own
             * Chinese vocabulary (the main process must not import renderer code);
             * analysisModelVocabulary.test.ts compares both so they cannot drift apart.
             */
            readableNames: {
              domain: { macro: 'Macro', capital: 'Capital', sentiment: 'Sentiment', funding: 'Funding', 'cross-asset': 'Cross-asset' },
              metric: {
                'current-usd': 'Current', 'change-1d-usd': '1 day change', 'change-7d-usd': '7 day change', 'change-30d-usd': '30 day change',
                'etf-net-flow-usd': 'ETF net flow', 'etf-net-flow-3d-usd': 'ETF 3-day cumulative net flow', 'etf-net-flow-5d-usd': 'ETF 5-day cumulative net flow', 'etf-net-flow-20d-usd': 'ETF 20-day cumulative net flow', 'funding-rate-percent': 'Funding rate', 'fear-greed-index': 'Fear & Greed',
                'fear-greed-band': 'Sentiment band', 'fear-greed-previous-band': 'Sentiment band at the previous release', 'fear-greed-change-points': 'Change since the previous release',
                'fear-greed-band-streak-days': 'Readings in a row in this band', 'fear-greed-percentile': 'One-year percentile', 'fear-greed-percentile-basis-days': 'One-year percentile basis days',
                'open-interest-notional-usd': 'Binance perpetual notional open interest', 'open-interest-change-24h-pct': 'Open interest 24h change', 'positioning-state': 'Positioning and funding state',
                'divergence-escalation': 'Divergence set needing explanation', 'divergence-liquidity-leverage': 'Divergence: money shrinking while shorts build', 'divergence-flows-price': 'Divergence: spot outflow with price holding', 'divergence-narrative-price': 'Divergence: bearish news not priced',
                'price-return-15m': '15-minute price return', 'price-return-2h': '2-hour price return',
                'price-return-8h': '8-hour price return',
                'price-return-24h': '24-hour price return', 'price-return-3d': '3-day price return',
                'relative-return-2h': '2-hour relative return (BTC vs ETH)', 'cpi-12-month-percent': 'CPI 12-month rate', score: 'Score',
                'dollar-index-level': 'Dollar index', 'dollar-index-return-15m': 'Dollar index 15-minute change',
                'dollar-index-return-1h': 'Dollar index 1-hour change', 'dollar-index-return-4h': 'Dollar index 4-hour change',
                'dollar-index-return-24h': 'Dollar index 24-hour change', 'gold-price-usd-oz': 'Gold price',
                'dollar-index-return-7d': 'Dollar index 7-day change',
                'gold-return-24h': 'Gold 24-hour change', 'gold-return-7d': 'Gold 7-day change',
                'us-10y-yield': 'US 10-year yield', 'us-10y-yield-change-1d': 'US 10-year 1-day change',
                'us-10y-real-yield': 'US 10-year real yield', 'us-10y-real-yield-change-1d': 'US 10-year real yield 1-day change',
                'us-2y-yield': 'US 2-year yield', 'us-2y-yield-change-1d': 'US 2-year 1-day change',
                'us-10y-breakeven-inflation': 'US 10-year breakeven inflation', 'us-10y-2y-term-spread': '10Y-2Y term spread',
                'policy-next-meeting-date': 'Next meeting date', 'policy-implied-probability': 'Market-implied probability for the next meeting',
                'policy-implied-probability-change-24h': 'Probability 24-hour change', 'policy-target-range': 'Policy target range',
                'policy-sep-median-current-year': 'SEP current-year median', 'policy-sep-median-path': 'SEP median path',
                'policy-last-decision-vote': 'Last decision vote',
                // Option skew (in the snapshot since 2026-11-28): a different reading from the index, never summed with it.
                'option-skew-risk-reversal-points': 'BTC option skew (25Δ / 30-day, vol points)', 'option-skew-change-5d-points': 'BTC option skew 5-day change (vol points)',
                'option-skew-coverage-days': 'BTC option skew coverage (days)',
                'event-name': 'Event', 'lifecycle-state': 'Lifecycle', 'scheduled-date': 'Scheduled date', 'scheduled-at': 'Scheduled time', importance: 'Importance',
                'official-release-date': 'Official release date', actual: 'Actual', previous: 'Previous', consensus: 'Expectation', surprise: 'Surprise (actual − expectation)',
                // Figures the reader entered by hand (same keys as the zh table):
                'reader-entered-actual': 'Actual (reader-entered)',
                'reader-entered-consensus': 'Expectation (reader-entered)',
                'reader-entered-surprise': 'Surprise (from reader-entered figures)', 'event-excerpt': 'Event excerpt', 'news-sentiment': 'News sentiment'
              },
              subject: {
                stablecoins: 'Stablecoins', BTC: 'BTC', ETH: 'ETH', market: 'Market', all: 'All', 'btc-vs-eth': 'BTC vs ETH',
                'consumer-price-index': 'Consumer price index', 'employment-situation': 'Employment situation', fomc: 'FOMC',
                pce: 'PCE', 'core-pce': 'Core PCE', gdp: 'GDP',
                'economic-indicator': 'Economic indicator', 'financial-event': 'Financial event', 'central-bank-activity': 'Central bank activity',
                'usd-index': 'Dollar index', gold: 'Gold', 'us-treasury': 'US Treasury rates',
                'no-change': 'No change', 'hike-25': 'Hike 25bp', 'hike-50-plus': 'Hike 50bp or more',
                'cut-25': 'Cut 25bp', 'cut-50-plus': 'Cut 50bp or more'
              },
              // 唯一 owner 见文件头 `registeredEventNames`。
              eventName: registeredEventNames['en-US'],
              lifecycleState: { scheduled: 'Scheduled', released: 'Released', cancelled: 'Cancelled' },
              fearGreedBand: {
                'extreme-fear': 'Extreme fear', fear: 'Fear', neutral: 'Neutral', greed: 'Greed', 'extreme-greed': 'Extreme greed'
              },
              positioningState: {
                'deleveraging': 'Deleveraging · longs cutting', 'short-crowded': 'Shorts crowded', 'long-crowded': 'Longs crowded',
                'refilling': 'Refilling · not crowded', neutral: 'Neutral', mixed: 'Mixed'
              },
              comparability: { comparable: 'Comparable', 'not-comparable': 'Not comparable' },
              caveat: {
                'futures-crowding-not-configured': 'Futures crowding is not configured', 'futures-crowding-unavailable': 'Futures crowding was not read this time', 'futures-crowding-empty': 'No futures crowding band today', 'futures-crowding-position-unknown': 'Futures crowding cannot tell which side the price is on',
                'max-items-truncated': 'Evidence count truncated', 'source-health-unavailable': 'Source health unavailable', 'query-unavailable': 'Query unavailable',
                'query-empty': 'Query returned nothing', 'evidence-unavailable': 'Evidence unavailable', 'not-comparable': 'Not comparable with other data',
                'news-sentiment-unavailable': 'News sentiment unavailable', 'news-sentiment-none-in-window': 'No new strong stories in this window (the store answered)', 'cross-asset-read-failed': 'The cross-asset legs could not be read this time', 'cross-asset-legs-missing': 'These legs could not be read this time',
                'option-skew-unavailable': 'Option skew unavailable',
                'option-skew-coverage-short': 'Option skew history under 30 days',
                'fear-greed-series-unavailable': 'The daily Fear & Greed series could not be read, so its band and change cannot be judged',
                'fear-greed-band-streak-window-capped': 'The streak reaches the edge of the window we can see, so only a lower bound is known',
                'macro-calendar-unavailable': 'Economic calendar unavailable', 'macro-calendar-empty': 'Economic calendar empty',
                'macro-calendar-consensus-unavailable': 'Market consensus missing', 'macro-calendar-query-not-wired': 'Economic calendar not wired',
                'reader-entered-value': 'Figure the reader entered',
                'tier1-absent-in-month': 'No tier-one release this month',
                'observed-unverified': 'Source identity unverified', 'provider-title-is-display-name': 'Event name is the provider title',
                'provider-surprise-not-comparable': 'Surprise not computable', 'provider-observation-identity-missing': 'Calendar observation has no stable identity',
                'provider-observation-page-unavailable': 'Calendar observation page unavailable', 'provider-observation-pages-truncated': 'Calendar observation pages truncated',
                'provider-observations-truncated': 'Calendar observations truncated', 'etf-unavailable': 'ETF data unavailable',
                'sentiment-not-computed-as-of': 'Sentiment not computed yet', 'domain-not-requested': 'Domain not requested', 'query-not-run': 'Query not run',
                'official-time-not-published': 'Official time not published', 'official-timezone-not-published': 'Official timezone not published',
                'official-period-not-published-in-ics': 'Official period not published', 'official-value-revised': 'Official value revised',
                'manual-ics-import': 'Manual calendar import', 'bls-python-schedule': 'BLS automatic schedule', 'bea-official-rss-release-page': 'BEA official release page',
                'us-cash-session': 'US cash session only', 'tokenized-index-proxy': 'Tokenised index proxy',
                'official-daily-close': 'Official daily close, may lag several trading days', 'synthetic-dollar-index': 'Synthesised dollar index (not the official ICE index)',
                'provider-time-series': 'Provider time series (bars on the provider cadence)', 'query-stale': 'Reading expired; not stated as current',
                'macro-rates-mixed-observation-dates': 'Two daily series disagree on the observation date; no difference stated',
                'policy-path-unavailable': 'Policy-path data unavailable', 'policy-path-facts-truncated': 'Policy-path facts truncated',
                'policy-path-24h-change-unavailable': '24-hour probability change not available yet', 'policy-path-sep-unavailable': 'SEP median unavailable',
                'policy-path-target-range-unavailable': 'Policy target range unavailable', 'policy-path-source-url-invalid': 'Policy-path source link invalid',
                'odds-are-market-pricing': 'Prediction-market pricing, not an official expectation', 'projections-from-latest-sep-meeting': 'SEP belongs to the latest publishing meeting'
              },
              term: { consensus: 'Market consensus', actual: 'Actual', previous: 'Previous', stablecoins: 'Stablecoins' }
            }
          },
          calendarCard: {
            title: 'What to watch', todaySection: 'Recently released', emptyLatest: 'No tier-1 or tier-2 indicators were released on the latest day',
            unknownCountry: 'Unknown',
            empty: 'No high-importance events in the next 7 days', unavailable: 'Calendar data is unavailable', refresh: 'Refresh',
            loading: 'Reading the calendar…', staleNotice: 'The latest read did not finish; these are the previous readings.',
            releasedEmpty: 'No released events in the last {days} days.',
            awaitingData: 'Scheduled time has passed; waiting for the value',
            reactionHint: 'Relative change in the 30 minutes around the release (not a causal claim)',
            dxy: 'DXY',
            // The card's left rail is 84px wide. These are shorter than the calendar page's labels:
            // "Economic indicators" overflowed the rail and the card's `overflow: auto` cut the
            // tag's first letters off in English.
            categories: { 'economic-indicator': 'Indicator', 'financial-event': 'Financial event', 'central-bank-activity': 'Central bank' },
            openCalendar: 'Open the economic calendar', switchToAgent: 'Switch to the market agent', switchToCalendar: 'Switch to the calendar card',
            openEventInCalendar: 'Open {name} in the calendar',
            collapseAgent: 'Collapse the agent', expandAgent: 'Open the market agent', closeAgent: 'Close', agentTitle: 'Market agent', clearConversation: 'Clear', copyEvent: 'Copy {name}', eventContext: { heading: 'Selected event', state: 'State', released: 'Released', upcoming: 'Not yet released', cancelled: 'Cancelled', missing: 'not published', related: 'Same hour', factsHeading: 'Facts held now', factsUnavailable: 'Nothing is held for this event; do not infer from that', factsPartial: 'These facts are incomplete; name what is missing', factsEvidence: 'Evidence',
              factsUnreadable: 'The calendar for this span could not be read; this brief has no calendar facts' }, importanceHigh: 'High importance', timePending: 'Time TBD',
            /* Events beyond the list whose source gave no rating: not listed, but the list is not everything. */
            filterNote: 'Only tier-1 and tier-2 indicators, and high-importance events',
            surprise: { beat: 'Above expectation', miss: 'Below expectation', inline: 'In line', unavailable: 'No consensus', notComparable: 'Surprise not comparable' }
          },
          analysisTimeline: {
            retryAnalysis: 'Retry analysis', attemptFailed: 'Last analysis was not published',
            postGeneration: 'Generate post', postGenerationRunning: 'Generating',
            failureReasons: { 'analysis-trigger-ledger-unreadable': 'The trigger record could not be read (a read failure on our side), so this analysis did not run. Try again.', 'analysis-invalid-output-schema': 'This version failed validation. The details panel names the part that failed; run it again with “Analyze again”.', 'analysis-invalid-json': 'The model reply was not valid JSON (it may have been cut off), so it was not published. Retry.', 'analysis-missing-evidence': 'The analysis output did not match the frozen evidence, so it was not published. The run\'s conversation shows which reference did not match.', 'analysis-provider-not-ready': 'No usable model was available, so this analysis did not start. Check that the selected model is available.', 'analysis-provider-error': 'The model service returned an error, so this analysis did not finish. Try again shortly.', 'analysis-timeout': 'Model invocation timed out. Retry.', 'analysis-empty-answer': 'The model returned no answer this time. Retry.', 'analysis-event-stale': 'The event this story reports happened too long ago to interpret, so it was not published or pushed.', failureAuthor: '{who} · this edition: ', failureAuthorUnknown: 'No author was recorded for this run: ', 'analysis-cancelled': 'The analysis was interrupted (app closed or task cancelled). Retry.' },
            /** The "Analyze now" chain picker (user, 2026-12-07): five chains that can run with nothing bound. */
            /** Request refusals in the failure view (user, 2026-12-07): a different badge from run failures. */
            requestRefusals: {
              title: 'Did not start (request refused)', badge: 'Did not start',
              rows: {
                'analysis-event-group-not-found': 'This chain has no group for today yet, so the request did not start',
                'analysis-not-eligible': 'There is no analysable item right now, so the request did not start',
                'analysis-not-enabled': 'Analysis is switched off, so the request did not start',
                'analysis-provider-not-ready': 'No usable model is available, so the request did not start',
                'analysis-already-available': 'That chain is already running (or already has a conclusion), so nothing new was queued',
                'analysis-run-rejected': 'The run did start and did not finish — see the run failure below',
                'analysis-invalid-request': 'The request was malformed (our side), so it did not start'
              },
              fallback: 'The request did not go through (reason: {code}); try again later, or check the latest decision.'
            },
            runTarget: {
              aria: 'Choose which analysis to run',
              options: {
                'market-state': 'Rat · Market state (intraday)',
                'market-state-weekly': 'Rat · Market state (weekly)',
                'fear-greed': 'Tiger · Fear and greed',
                capital: 'Goat · Fund flows',
                'open-interest': 'Dog · Perpetual positions',
                scheduledOpen: 'Rooster · Session open'
              },
              /* Ox's four task test buttons (user, 2026-12-15): same dropdown, but not analysis runs. */
              ox: {
                broadcast: 'Ox · Broadcast',
                preReleaseBackfill: 'Ox · Pre-release backfill',
                postReleaseValues: 'Ox · Post-release values or conclusion',
                interpretation: 'Ox · Interpretation'
              },
              oxReceipt: {
                running: 'Running one tick…',
                completed: 'Dispatched {count} this tick',
                skipped: 'One is already running, so nothing was dispatched twice',
                failed: 'Did not run ({code}); the reason is in the log'
              }
            },
            /**
             * Failure detail (user, 2026-11-30): the named reason, the run's session, and the raw model answer.
             * The reason is tiered by `failure_detail_code`; "not recorded" and "no reason" are different sentences.
             */
            failure: {
              title: 'Why this run failed',
              sections: { conclusion: 'conclusion', knownFacts: 'fact citations', transmissionHypotheses: 'transmission hypotheses', marketReaction: 'market reaction', supportingEvidence: 'supporting evidence', counterEvidence: 'counter evidence', scenarios: 'scenarios', directions: 'directions', nextCatalysts: 'next catalysts', dataCaveats: 'data caveats', evidenceRefs: 'evidence list', divergences: 'divergence stance' },
              shapeSection: 'The model wrote the "{section}" block with the wrong fields. That block requires these keys: {keys}.',
              shapeSectionNoKeys: 'The model wrote the "{section}" block incorrectly.',
              shapeTopLevel: 'The top-level fields of the model output were wrong: {details}.',
              missing: 'missing {keys}',
              extra: 'unexpected {keys}',
              code: 'This run did not finish (reason: {code}); run it again with “Analyze again”.',
              notRecorded: 'This run did not record a failure reason (older version).',
              dialogue: {
                template: '{question}: {reason}.',
                numberNotTraced: '{question}: the number {value} does not appear in the readings this run recorded.',
                unknownQuestion: 'one of the session questions',
                unknownReason: 'no usable answer came back',
                questions: {
                  previous: 'Question 1 (how the last 8 hours went)', judgement: 'Question 2 (what is driving it)',
                  expectation: 'Question 3 (what the next 8 hours may bring)', plan: 'Question 4 (what to do)', chip: 'Question 5 (direction)'
                },
                reasons: {
                  timeout: 'no answer arrived before it timed out', 'empty-answer': 'the model returned nothing',
                  'number-not-traced': 'a number in it has no source among this run\'s readings',
                  'model-not-ready': 'the model was not ready',
                  'text-invoker-missing': 'the call path was not wired (our side)', threw: 'the call was interrupted', 'invalid-json': 'could not be read (neither JSON nor prose)'
                }
              },
              details: { 'analysis-macro-release-missing-field': 'This analysis did not cover the release: either its body never cited the release, or one of the actual / consensus / previous readings never reached the conclusion, so it was not published.', 'analysis-sentiment-without-news-fact': 'This analysis cited market readings but never the news story that triggered it, so it was not published. At least one point must connect that story to the judgement.', 'trigger-ledger-unreadable': 'The trigger record for this run could not be read — a read failure on our side, not a bad model answer. Try again.', 'analysis-market-state-without-trigger-leg': 'This analysis never cited the reading of the leg that triggered it (Nasdaq 100 / BTC / ETH / US dollar / gold), so it was not published. At least one horizon must say how that leg moved.', 'analysis-markup-in-body': 'This version wrote web markup (folding tags) into the body. Folding belongs to the interface, not the text, so it was not published. Run it again with “Analyze again”.', 'analysis-raw-instant-in-body': 'This version wrote a machine instant (for example 2026-12-06T00:00:00.000Z) into the body. Readers cannot use that form — the interface formats every time — so it was not published. Run it again with “Analyze again”.', 'analysis-internal-code-in-body': 'This version wrote an internal reason code (for example option-skew-query-unavailable) into the body. Readers need plain words — write what could not be read and which part — so it was not published. Run it again with “Analyze again”.', 'analysis-direction-not-allowed': 'An operation direction was \'undecided\' or \'mixed\', so the analysis was not published. All three horizons must give an actionable direction (bullish / bearish / range).', 'http-429': 'The model service rate-limited the call (429), so this run did not finish.', 'http-4xx': 'The model service refused this request (4xx).', 'http-5xx': 'The model service returned a server error (5xx).', 'connect-failed': 'Could not reach the model service (the connection was refused or dropped).', 'gateway-timeout': 'The model call timed out; its budget ran out before an answer.', 'upstream-aborted': 'The upstream cut this call at its budget (about 55 seconds or more).', 'network-not-ready': 'The network was not ready at startup, so this request was never sent.', 'model-not-selected': 'No model could be resolved for this call, so the request was never sent.', 'provider-other': 'The model service returned an error that cannot be told apart further.', 'runtime-stopped': 'The app exited in the middle of this analysis, so the run was interrupted.', 'run-stalled': 'This run stalled past its timeout and was marked failed.', 'restart-expired': 'This analysis expired across the restart and was not caught up.', 'news-trigger-retired': 'The news item that triggered it was superseded, so this analysis was retired.' },
              sessionEntry: { open: 'Open this session', aria: 'Open the session for this analysis', notOpened: 'This session did not open', loading: 'Checking the session…' },
              rawOutput: { title: 'Raw model output', loading: 'Reading…', empty: 'This run left no model output', absent: 'This call left no output', corrupt: 'This output cannot be read (the archive is damaged)', withheld: 'This output was withheld (it may contain credentials)', truncated: 'Showing the first {count} characters', redacted: 'The text contained credentials; they were replaced with [REDACTED]', call: 'Call {n}', unreadable: 'This run\'s output could not be read', retry: 'Retry' }
            },
            narrativeChipDirectionOnly: '{direction}', triggerStatus: { label: 'Latest decision', since: 'since', signalBasisRule: '{rule} ({day})', signalBasisRuleNoDay: '{rule}', signalBasisSeparator: ' · ', slotOpen: 'open ', slotDelayed: 'caught up late', slotOnTime: 'started on time', slotLateBy: 'started {minutes}m {seconds}s late', slotLateByMinutes: 'started {minutes}m late', reasons: signalTriggerReasonText['en-US'] },
loadMore: 'Load more', selectEntry: 'Select a timeline entry to view details.',
            /** Accessible name of the daily-brief row: the whole row is one action, so say which issue opens. */
            openBriefingEdition: 'Open the daily brief of {time}',
            briefingFailed: 'This daily brief was not generated ({reason}). Open it to see this issue’s attempts.',
            briefingFailedUnknownReason: 'reason not recorded',
            openCalendarBroadcast: 'Open the calendar broadcast of {time}',
            broadcastAttempts: {
              title: 'Broadcast attempts · {count}',
              retry: 'Try again',
              retrying: 'Retrying',
              retried: 'Retried',
              allDeliveredMeta: '{count} delivered',
              batchHeader: '{time} · {mode} · {attempts} attempts, {delivered} delivered',
              batchHeaderAllDelivered: '{time} · {mode} · all {attempts} delivered',
              triggerMode: { manual: 'Manual', auto: 'Automatic' },
              attemptNo: 'Attempt {n}',
              delivered: 'Delivered',
              failed: 'Failed',
              objectMany: '{name} (+{more} more)',
              objectCountOnly: '{count} items',
              tiers: { '24h': 'Close broadcast', '2h': 'Two-hour broadcast', '1h': 'Hourly broadcast', '10min': 'Ten-minute broadcast', manual: 'Manual', daytype: 'Day-type broadcast', other: 'Unknown tier' }
            },
            dshFailure: {
              quota: 'The model account is out of credit, so today’s analyses did not run. They resume after a top-up.',
              unavailable: 'The local AI runtime is not running, so this one was not generated. Restarting the app brings it back.',
              unauthorized: 'The local AI rejected its connection credentials, so this one was not generated. Re-confirm them in settings.',
              'bot-not-found': 'That role has no conversation on the local AI side, so this one was not generated. Reopening “AI (direct)” rebuilds it.',
              'route-not-found': 'The local AI API rejected our address, so this one was not generated. This is a version mismatch; restarting or updating restores it.',
              'headers-too-large': 'The local AI service rejected the handshake because our request headers were too large, so this message was not sent. Retry once.',
              'not-ready': 'The local AI was still starting up, so this message was not sent. Retrying in a few seconds works.',
              'send-timeout': 'The message never reached the local AI — nothing came back for too long — so this one was not generated. Retry once.',
              'read-timeout': 'The local AI took the message but its answer could not be read, so this one was not generated. Retry once.',
              'run-timeout': 'This one waited too long for an answer and was stopped.',
              'run-not-started': 'The local AI never started working on this one, so nothing was generated. Trying again usually gets it going.',
              'run-failed': 'The AI reported an error, so this one was not generated.',
              'run-stopped': 'This run was stopped before it finished.',
              'empty-output': 'The AI answered with nothing, so this one was not generated.',
              'output-truncated': 'The AI answered only in part, so it was not used as a result.'
            },
            // The list spans event groups: on one screen each row says which event it belongs to,
            // so two conclusions seconds apart do not read as the same one posted twice.
            groupTypes: { macro: 'Macro', 'market-reaction': 'Market reaction', capital: 'Capital flows', sentiment: 'News', funding: 'Funding', 'cross-asset': 'Cross-asset' },
            groupBackground: 'Background news: {title}',
            settings: 'Settings', settingsTitle: 'AI analysis settings', analysisEnabled: 'Enable AI analysis',
            analysisEnabledHint: 'When off, nothing is analysed automatically and no model is called.', analysisModel: 'Analysis model', modelFollowDefault: 'Follow the default assistant model', followsDefaultPrefix: 'Following default: ',
            enableAnalysis: 'Enable AI analysis', analysisOffHint: 'AI analysis is off. Published analyses are kept; new ones start once it is enabled.',
            refusalModelUnconfigured: 'No usable default assistant model. Choose an analysis model first.', refusalModelUnavailable: 'That model cannot be called right now. Pick another one.',
            refusalFailed: 'Could not save. Retry.', saving: 'Saving…', save: 'Save', cancel: 'Cancel',
            entry: 'Message analysis / timeline', description: 'Review published summaries, predictions, and evidence coverage',
            workspaceLabel: '— MARKET ANALYSIS', title: 'AI intelligence analysis', back: 'Back to Agents', loading: 'Loading message analysis…', unavailable: 'Analysis detail is unavailable.', empty: 'No published message analysis yet.', noFailedRuns: 'No failed runs recently.', requestInitialAnalysis: 'Generate first analysis', refreshAnalysis: 'Analyze now', initialAnalysisQueued: 'First analysis queued; this panel updates when it finishes.', initialAnalysisUnavailable: 'No eligible published intelligence is available for analysis.', initialAnalysisFailed: 'The first-analysis job failed to start. Refresh and try again.', analysisRefreshAlreadyAvailable: 'The latest analysis is already available.', analysisWeeklyAlreadyRan: 'Already ran this week; nothing new was queued.', analysisPublished: 'Published: this analysis is now the newest row at the top of the list.', analysisStillRunning: 'The analysis is still running. Stopped waiting; it will appear here when it finishes.', analysisRefreshFailed: 'The re-analysis request did not go through. Try again.', analysisRefreshStale: 'This refresh did not come through; the rows below are from the previous read.', analysisPreparing: 'Preparing the data; no need to click again. The snapshot freeze is still running and its result will appear here.', analysisInternalFailure: 'The analysis could not start: an internal check failed, so retrying usually will not help. The original reason has been logged.', analysisServiceNotReady: 'The analysis service is still starting up. Try again shortly.', analysisProviderNotReady: 'No usable model is available. Choose a model in settings, then try again.', analysisInsufficientEvidence: 'The original record for this item is no longer in the retention window, so it cannot be analysed; start a new analysis from the latest item.', timeline: 'Analysis timeline', tabSuccess: 'Succeeded', tabFailed: 'Failed', tabsAria: 'Analysis records', detail: 'Analysis detail', dismissError: 'Dismiss message',
            eventGroup: 'Event group', analysisRun: 'Analysis run', summaryVersion: 'Summary version', evidenceCount: 'Evidence count', asOf: 'As of', dataCutoff: 'Data limits', conclusion: 'AI conclusion', confirmedFacts: 'Confirmed facts', transmission: 'Transmission view', marketReaction: 'Market reaction', noMarketReaction: 'No comparable market evidence is available; direction is not judged.', supportingEvidence: 'Supporting evidence', counterEvidence: 'Counter-evidence', catalysts: 'Next catalysts', auditInfo: 'View audit information', prediction: 'Predictions', noPrediction: 'This summary has no predictions.', conditions: 'Conditions', invalidation: 'Invalidation', verificationDue: 'Verification due', agentUnavailable: 'The follow-up Agent will be enabled in the next phase.', conclusionLanguageNote: 'This conclusion was generated in {language}; switching the interface language does not regenerate it.', conclusionLanguageLabel: 'Language note', regenerateConclusion: 'Regenerate', regenerateConclusionRunning: 'Regenerating…', regenerateConclusionPublished: 'A new conclusion is published. The earlier one is kept and still readable.',
            status: { published: 'Published', stale: 'Stale', superseded: 'Superseded', running: 'Analyzing now', failed: 'Analysis failed', pending: 'Pending', confirmed: 'Confirmed', 'partially-confirmed': 'Partially confirmed', invalidated: 'Invalidated', expired: 'Expired', 'insufficient-data': 'Insufficient data' }
          },
          newsSentiment: {
            hotTopics: {
              tabSentiment: 'Sentiment',
              tabPatrol: 'Hot topics patrol',
              tabDaily: 'Daily summaries',
              tabsLabel: 'Hot topics views',
              loading: 'Reading…',
              noChange: 'No change on the board this round; the agent was not called',
              changeTitle: 'This round',
              newTopics: 'New',
              dropped: 'Dropped',
              surges: 'Surge in discussion',
              /* Visible punctuation lives in the template: JSX passes numbers only. */
              roundSummary: '{newTopics} {newCount} · {dropped} {droppedCount} · {surges} {surgeCount}',
              changeLine: '{newTopics}: {newCount} · {dropped}: {droppedCount} · {surges}: {surgeCount}',
              interpretationTitle: 'Agent read',
              noInterpretation: 'No readout this round',
              postWorthyTitle: 'Post-worthy this round',
              postWorthyEmpty: 'No post-worthy topic this round',
              postWorthyReason: 'Reason: {reason}',
              failurePrefix: 'The agent was called but returned no readout: ',
              degradedPrefix: 'This round produced no readout: ',
              failureTimeout: 'model service timed out',
              failureBudget: 'quota exhausted',
              failureUnavailable: 'model service unavailable',
              failureModelOff: 'the local model is turned off',
              failureEmpty: 'empty response',
              failureOther: 'other reason',
              dailyTodayTitle: 'Today',
              dailySlotMissing: 'No summary for this slot yet',
              dailyHistoryTitle: 'Earlier summaries',
              agentCalled: 'The agent was called this round',
              agentNotCalled: 'The agent was not called this round'
            },
            title: 'Key sentiment',
            // The query returns at most 100 rows, so the window names its cap instead of saying "All".
            windowAll: 'Latest 100',
            loading: 'Loading news sentiment…',
            unavailable: 'News sentiment is unavailable.',
            staleRead: 'The refresh failed; the readings below are from the last successful read.',
            scoringPaused: {
              unavailable: 'Scoring paused — model unavailable',
              off: 'Scoring paused — model is turned off'
            },
            retry: 'Retry',
            refresh: 'Refresh',
            labels: { bullish: 'Bullish', bearish: 'Bearish', neutral: 'Neutral', mixed: 'Mixed' },
            engine: {
              model: 'Model',
              basis: 'Basis'
            },
            neutralFilter: { label: 'Neutral', all: 'With neutral', exclude: 'Without neutral' },
            // Accessible name only (aria-label) for the two whole-row actions; it never appears on screen.
            openItem: 'Open this story: {title}',
            openItemWithAnalysis: 'Open this story: {title} ({analysis})',
            updatedAt: 'Updated {time}',
            // Same block as the Chinese table: a rejected story has no timeline row, so the reason
            // lives on the card. Reason codes never reach the screen.
            autoAnalysis: {
              label: 'Not triggered',
              separator: ': ',
              reasonUnknown: 'reason not recorded',
              noRecord: 'no trigger record',
              queued: 'queued for analysis',
              running: 'analysis running',
              reasons: {
                ...signalTriggerReasonText['en-US'],
                'sentiment-rules-engine': 'judged by the fallback rules; not auto-analysed',
                'sentiment-below-magnitude': 'below the list threshold',
                'sentiment-magnitude-absent': 'no magnitude grade yet',
                'deep-read-declined': 'not worth a deeper read',
                'sentiment-no-story-key': 'no named entities, so it cannot be merged',
                'sentiment-stale': 'published more than 3 hours ago',
                'sentiment-before-enabled': 'published before auto analysis was enabled',
                'sentiment-invalid-time': 'time could not be read, so it is not judged',
                'sentiment-no-judgment': 'the judgment for this story could not be read'
              }
            },
            settings: 'Sentiment settings',

            drawer: {
              title: 'News sentiment',
              filters: { direction: 'Direction', source: 'Source', scope: 'Scope', all: 'Any' },
              scope: { market: 'Market', BTC: 'BTC', ETH: 'ETH' },
              columns: { time: 'Time', title: 'Title', polarity: 'Direction', source: 'Source', symbols: 'Symbols' },
              detail: { evidence: 'Evidence quote', audience: 'Who cares most', reason: 'Conclusion', body: 'Original', expandBody: 'Show full text', collapseBody: 'Show less', backoffNotice: 'Automatic analysis is paused after repeated failures; one successful manual run restores it.', analyseNow: 'Analyse now', strength: 'Strength', confidence: 'Confidence', noBody: 'Judged from the headline and summary only', prompt: 'Prompt', openOriginal: 'Open original' },
              emptyFiltered: 'No items match these filters.',
              moreActions: 'More actions',
              clearFilters: 'Clear filters',
              loadMore: 'Load more',
              settings: 'Settings',
              menuInterpretation: 'AI interpretation',
              menuInterpretationView: 'View AI interpretation',
              menuInterpretationAgain: 'Interpret again'
            },
            availability: {
              missing: 'No sources configured yet',
              disabled: 'Sources are off',
              unreadable: 'Temporarily unavailable',
              actionConfigure: 'Configure',
              actionEnable: 'Enable',
              actionRetry: 'Try again',
              reasonAria: 'Why this is shown',
              reasonMissing: 'None of the four news sources is configured.',
              reasonDisabled: 'All four news sources are switched off; turn one on to see items here.',
              reasonFailed: 'All four news sources are on, but this collection failed.',
              reasonNeverRan: 'All four news sources are on, but none has run yet.'
            },
            settingsModal: {
              title: 'Sentiment settings',
              modelScoring: 'Use a model to judge news direction',
              model: 'Judging model',
              followFast: 'Follow fast model: {name}',
              fastUnset: 'No fast model is configured in the model service',
              rescore: 'Rescore existing items', rescoring: 'Queueing…', rescored: 'Queued. Refresh once it finishes.', rescoreFailed: 'Could not queue the rescore. Try again.',
              rebuild: 'Refetch all bodies', rebuilding: 'Clearing and rebuilding…', rebuilt: 'Bodies and judgments cleared; refetching now. Refresh shortly.', rebuildFailed: 'Rebuild failed. Try again.',
              rebuiltWithCopy: 'The old store was kept as an unmodified copy and a new one is ready. Refresh this page to start using it.',
              save: 'Save',
              cancel: 'Cancel',
              saved: 'Saved',
              failed: 'Could not save'
            }
          },
          analysisDrawer: { title: 'Analysis timeline', open: 'Analysis timeline', failureList: 'Failure details', close: 'Close' },
          dashboard: {
            workLog: workLogText['en-US'],
            cockpit: {
              title: 'Dog · Perpetual cockpit',
              cardName: 'Perpetual cockpit',
              cardInfoAria: 'How to read this card',
              cardInfo: 'The dials and the price ruler read the latest hourly snapshot; liquidation figures are estimated, not exchange forced-liquidation data. Sources are listed in the details.',
              assetGroup: 'Which asset the cockpit shows',
              assetBtc: 'BTC',
              assetEth: 'ETH',
              obsPrefix: 'OBS',
              notConnected: 'not connected',
              cellMissing: 'no source set',
              cellDisabled: 'off',
              cellUnreadable: 'unreadable',
              sourceDisabled: '{source} is off',
              fundingSourceName: 'Binance perpetuals',
              fundingLoading: 'reading',
              fundingEmpty: 'none this window',
              /** One mid-dial cell while liquidation falls back to a live fetch: not the same as "not connected". */
              liquidationLoading: 'Fetching liquidation…',
              dialFlow: 'How money is moving',
              flowSubNotConnected: 'Inflow',
              flowIn: 'Inflow',
              flowOut: 'Outflow',
              flowFlat: 'Flat',
              dialRisk: 'Where it breaks',
              dialRemaining: 'How much is left',
              snapshotAsOf: 'data {time}',
              sampleValuesNote: 'Sample data',
              range7d: 'last 7 days {range}',
              deltaWindow: '24h',
              funding: 'Funding rate',
              ratios: 'Long/short ratio',
              ratioTopAccounts: 'top accounts',
              ratioAllAccounts: 'all accounts',
              ratioTopPositions: 'top positions',
              railNotConnected: 'liquidation levels not connected',
              openAria: 'Open the perpetual cockpit details'
            },
            cockpitDrawer: {
              title: 'Dog · Perpetual cockpit',
              headerMeta: 'Read {time} · {count} sections',
              headerMetaNoTime: '{count} sections',
              sectionInfoAria: 'How to read this section',
              assetBtc: 'BTC',
              assetEth: 'ETH',
              assetLabel: 'Asset {asset}',
              asOfLabel: 'Read at {time}',
              entry: 'Open the perpetual cockpit details',
              navLabel: 'Jump inside the drawer',
              nav: {
                dials: 'Dials', map: 'Map', heatmap: 'Heatmap', liquidation: 'Liquidation',
                liquidations: 'Bars', orders: 'Live', series: 'OI & funding',
                ratios: 'Ratio', footprint: 'Volume', whales: 'Whales'
              },
              anchorDials: 'Three dials',
              dialFlow: 'Where the money is moving',
              dialRisk: 'Where it would blow up',
              dialRemaining: 'How much is left',
              dialRange: 'Scale ±{value}%',
              snapshotAsOf: 'data {time}',
              sectionLightOk: 'This section is connected',
              sectionLightWarn: 'Part of this section is missing',
              sectionLightBad: 'This section could not be read ({code})',
              sectionLightDisabled: 'This section\'s source is not enabled',
              sectionLightEmpty: 'No data in this window',
              sectionLightAbsent: 'Nothing connected for this section',
              sectionLightLoading: 'Reading this section',
              drawerLightOk: 'All nine sections are connected',
              drawerLightBad: 'Key data could not be read',
              drawerLightGaps: '{count} sections have gaps: {names}',
              drawerLightAllMuted: 'No section has data',
              sectionNameSeparator: ', ',
              anchorSeries: 'Positioning & funding',
              anchorFunding: 'Funding rate',
              notConnected: 'not connected',
              anchorRatios: 'Long/short ratio',
              anchorFootprint: 'Volume by price',
              anchorLiquidation: 'Liquidation check',
              sectionDials: 'How money moves · where it breaks · how much is left',
              sectionSeries: 'Open interest and funding rate',
              sectionSeriesHow: 'The orange line is open interest, the purple one is funding: both rising means adding positions costs money; one rising alone is crowding',
              sectionRatiosHow: 'Read the three together: all above 1 means longs dominate; when they split, large traders and the wider market disagree',
              sectionFootprintHow: 'Look at where the widest band sits: that is where the most volume traded in these seven days',
              sectionLiquidationHow: 'A hit is price crossing a dense liquidation band in the last 24 hours; otherwise say there was no hit',
              liquidationHit: '{count} liquidation-band hits in the last 24 hours',
              liquidationNone: 'No hit in the last 24 hours',
              verdictZero: 'Last 24h: 0 fills',
              bannerPositioningFailed: 'Open interest could not be read',
              bannerStaleExtras: 'Liquidation / whale data is stale',
              bannerMore: '{count} more notices',
              bannerAssetNotice: 'Showing ETH',
              bannerRetry: 'Retry',
              verdictHit: 'Last 24h: {count} fills · largest {max}',
              liquidationVerdictNoHit: 'Last 24 hours: no hit',
              liquidationVerdictUnreadable: 'Last 24 hours: the check could not be read, so no verdict',
              liquidationVerdictInsufficient: 'Last 24 hours: volume was incomplete, so no verdict',
              anchorLiquidationBars: 'Liquidation history',
              anchorOrders: 'Recent liquidations',
              anchorWhale: 'Whale positions',
              sectionLiquidationBarsHow: 'A taller bar means more was force-closed in that hour: longs below, shorts above, on one dollar axis',
              sectionOrdersHow: 'One row per order: the largest in the latest batch, to feel the current pace',
              sectionWhaleHow: 'Where the two sides stack by price band; below are the largest of the same batch',
              liquidationBarsPeak: 'Peak {value} per bucket · {count} buckets · {from} → {to}',
              barsTipShort: 'Short liquidated',
              barsTipLong: 'Long liquidated',
              barsTipTotal: 'Total',
              ordersScope: 'Latest 100 · single venue sample',
              whaleScope: 'Hyperliquid on-chain sample only, not the whole market',
              extrasEmpty: 'No records in this window',
              sideLong: 'long',
              sideShort: 'short',
              baseUnit: 'coins',
              anchorHeatmap: 'Liquidation heatmap',
              sectionHeatmapHow: 'Time across, price down: the deeper the cell, the more is queued to liquidate at that price',
              heatmapEstimate: 'Estimate · not exchange liquidation data',
              heatmapPriceNow: 'Last',
              heatmapLegendPrefix: 'Queued',
              heatmapLegendBrighter: 'Brighter means more queued to liquidate at that price',
              heatmapLegendEmpty: 'Empty cell: nothing queued at that price in that hour',
              heatmapCellEmpty: 'No data',
              anchorMap: 'Liquidation map',
              sectionMapHow: 'One bar per price: the taller the bar, the more is queued to liquidate there; the dashed line is the last price',
              mapZoneBelow: 'Largest zone below',
              mapZoneAbove: 'Largest zone above',
              mapLegendLong: 'Long cumulative',
              mapLegendShort: 'Short cumulative',
              mapLeverageNote: 'No leverage split (the source has no leverage field)',
              mapNoStackNote: 'One total per price level, so tiers cannot be stacked',
              unitWan: 'K',
              unitYi: 'B',
              mapBarLow: 'Bars: low',
              mapBarMid: 'Bars: mid',
              mapBarHigh: 'Bars: high',
              sourceTitle: 'Scope and sources',
              sourceVenues: 'Data: Binance USDT-M market data / 0xRouter (estimates are marked inside each chart)',
              sourceBands: 'Volume-by-price bands and the liquidation layer are model estimates, not exchange force-liquidations'
            },
                        signalAnalysis: {
              label: 'Analysis progress',
              states: {
                published: 'The analysis is out; read it in the timeline',
                skipped: 'Not analysed this time',
                failed: 'Analysed but did not succeed'
                // No `stopped` line: that branch returns the reason sentence directly, so an outer
                // status sentence would never reach the screen.
              },
              offByReader: 'You turned auto-analysis off, so this signal will not be analysed automatically',
              stoppedReasons: {
                'run-cancelled': 'This run was cancelled',
                'run-superseded': 'A newer run replaced this one; nothing to wait for',
                'run-unrecognized': 'The state of this run could not be read',
                'run-expired': 'This analysis ran, but it is past the retention period, so the result cannot be seen'
              },
              /** Board constants live here, not in the ledger reason table: no row ever carries them. */
              boardReasons: {
                'signal-low-marker-only': 'Marked on the panel only; no separate analysis', 'signal-window-not-consecutive': 'The last three trading days are not consecutive, so this was not analysed.', 'signal-baseline-insufficient': 'Fewer than 20 trading days of baseline, so this was not analysed.', 'signal-below-baseline': 'Judged: the three-day total is under 2.5× normal.',
                'signal-readiness-unavailable': 'Data could not be read this time, so nothing could be judged'
              },
              reasonUnknown: 'Reason not recorded',
              separator: ': '
            },
            workspaceLabel: '— CRYPTO INTELLIGENCE',
            title: 'Crypto market checklist',
            description: 'Read capital, macro, crypto risk appetite, then leverage. Keep partial when coverage is missing; do not fill it as neutral.',
            /** The ⓘ beside the title: the sentence is `description`, this is only its short name. */
            descriptionLabel: 'How to read this board',
            configureSources: 'Configure intelligence sources',
            configDrawer: {
              title: 'Settings',
              /** 抽屉某屏渲染崩了：这一块没能显示（不是「读取失败」，读者没做任何动作）。 */
              screenCrashed: 'This part could not be shown. Try again.',
              sourceUnavailable: 'Not available (see details)',
              unreadable: 'Could not read',
              /** Screen-reader name for the ⓘ at the end of a row: the reason comes from the data. */
              reasonAria: 'Reason: {reason}',
              /** Screen-reader name for the ⓘ on a preview control (this row has an explanation). */
              infoAria: 'About this setting',
              discard: {
                title: 'You have unsaved changes. Discard them?',
                body: 'Closing now keeps none of the unsaved edits.',
                confirm: 'Discard changes',
                cancel: 'Keep editing'
              },
              values: {
                save: 'Save',
                saving: 'Saving…',
                autoUnknown: 'Unknown',
                autoUnknownReason: 'Whether the schedule is registered could not be read',
                modelFollowsDefault: 'Follows the platform default model',
                modelServiceConfigured: 'Configured',
                modelServiceUnconfigured: 'Not configured',
                autoOn: 'On',
                autoOff: 'Off',
                sentimentRuleOnly: 'Rules only',
                sentimentFollowsFastModel: 'Follows the fast model',
                sentimentUnknownReason: 'The scoring model settings could not be read'
              },
              openModelService: 'Open model service',
              scopeGlobal: 'Global',
              processingEntryAria: 'Open content processing settings (translation preferences, sentiment scoring)',
              menus: {
                sources: 'Data sources', sourcesData: 'Collection and data', processing: 'Content processing', analysis: 'AI analysis',
                briefing: 'Daily briefing', notifications: 'Notifications', runLog: 'Run log'
              },
              groups: {
                thisSource: 'This source',
                status: 'Status',
                policy: 'Collection policy',
                translation: 'Translation preferences',
                sentimentScoring: 'Judgment model'
              },
              rows: {
                enabled: 'Enable',
                capabilities: 'Capabilities and credentials',
                policyNote: 'Who runs collection',
                sentimentModel: 'Which model',
                sentimentModelSwitch: 'Use a model for judgment',
                analysisSwitch: 'Analysis',
                analysisModel: 'Analysis model',
                publishAt: 'Generation time',
                window: 'Statistics window',
                editions: 'Editions per run',
                briefingModel: 'Briefing model',
                briefingLanguages: 'Edition languages',
                autoGeneration: 'Auto-generation',
                channels: 'Channel event alerts',
                pushStrength: 'Minimum strength',
                calendar: 'Calendar alerts',
                leadTime: 'How early',
                importance: 'Importance',
                landedFilter: 'Notification condition',
                countries: 'Countries with data',
                reach: 'Delivery',
                masterSwitch: 'Master switch',
                timeZone: 'Time zone',
                language: 'Language',
                theme: 'Display style',
                proxy: 'Proxy mode',
                sourcesEnabled: 'Enabled',
                preset: 'Collection preset',
                healthBadge: 'Health',
                apiKey: 'API key',
                capabilityBoard: 'Dashboard capability',
                capabilityCalendar: 'Calendar capability',
                testConnection: 'Test connection',
                runNow: 'Run now',
                sourceFields: 'Source-specific fields',
                focusMarkets: 'Markets to watch',
                retention: 'Retention and replay',
                syncRuns: 'Run history',
                calendarFeeds: 'Macro calendar feeds',
                autoTranslate: 'Auto-translate',
                targetLocale: 'Target language',
                translationModel: 'Translation model',
                retentionMode: 'Raw archive and retention',
                generationLanguage: 'Generation language',
                aiEditing: 'Use AI editing',
                aiBackfill: 'Allow follow-up for missing conclusions',
                modelServiceJump: 'Model service',
                notificationJump: 'Notifications',
                notifyEvents: 'Intelligence event subscriptions',
                notifyEventSignal: 'Signal fired',
                notifyEventBriefing: 'Briefing ready',
                notifyEventSentiment: 'Sentiment',
                notifyEventCalendar: 'Calendar',
                notifyTiers: 'Four alert tiers',
                quietHours: 'Quiet hours',
              }
            },
            signalRead: {
              'query-failed': 'We could not check whether this signal has been analysed. The numbers above are unaffected.',
              'invalid-as-of': 'We could not check, at this instant, whether this signal has been analysed. The numbers above are unaffected.',
              'contract-invalid': 'We could not check whether this signal has been analysed (this does not mean it was not). The numbers above are unaffected.',
              ariaLabel: 'Could not check whether this signal has been analysed; the numbers are unaffected',
            },
            ustCurve: {
              title: 'Treasury yields · daily',
              info: 'FRED daily close: the last point is the observation date, never drawn up to today. Normalization is in basis points: 4.5% → 5.0% is +50bp, not +11%. Nominal 10Y = real yield + breakeven, and those two rows are the decomposition only, not drawn, so they cannot be added up when the three rows are on different dates; a spread needs both legs on the same trading day, and a missing day stays blank.',
              tableAria: 'Treasury yield readings',
              colName: 'Series',
              colLatest: 'Latest',
              colChange: 'Change (bp)',
              windows: { d1: '1D', w1: '1W', m1: '1M', y1: '1Y' },
              periods: { '1w': '1W', '1m': '1M', '3m': '3M', '1y': '1Y' },
              rows: {
                '3m': '3M', '2y': '2Y', '5y': '5Y', '10y': '10Y', '30y': '30Y',
                '10y2y': '10Y−2Y', '10y3m': '10Y−3M', real: '10Y real yield', breakeven: '10Y breakeven'
              },
              /* The row name opens a quote page in the system browser. `{tenor}` is the visible row name,
                 `{venue}` is the site name carried by the link table. */
              rowLinkAria: '{tenor} · View quotes on {venue}',
              /* Site names read the same in both locales. */
              venue: { cnbc: 'CNBC', fred: 'FRED' },
              notConnected: 'not connected',
              unreadableOne: 'temporarily unreadable',
              dash: '—',
              dashShort: 'not enough history for this window',
              dashLegMissing: 'missing {leg}',
              dashLegsDiffer: 'the two legs cover different days',
              axisLabel: 'Y axis',
              curveLabel: 'Curve',
              mode: { level: 'Yield', normalized: 'Change from start' },
              modeAria: 'Y axis reading',
              periodAria: 'Curve window',
              refresh: 'Refresh',
              loading: 'Reading daily Treasury yields…',
              ariaLevel: 'Daily Treasury yield chart: trading days along the horizontal axis, yield percent along the vertical axis',
              ariaNormalized: 'Daily Treasury yield chart normalized from the window start: trading days along the horizontal axis, basis-point change along the vertical axis',
              signs: { plus: '+', minus: '−', zero: '0' },
              templates: {
                percent: '{value}%',
                basisPoints: '{value}bp'
              }
            },
            crossAsset: {
              title: 'Nasdaq 100 / QQQ proxy × BTC × ETH', subtitle: 'Binance QQQUSDT, the tokenised perpetual proxy (24/7, default, labelled “Proxy”); the real Nasdaq 100 index (USTEC, US cash session) answers only when that leg cannot',
              chart: 'Common-anchor returns',
              rangeLabel: 'Return window',
              ranges: { '1h': '1H', '24h': '24H', '7d': '7D' },
              hintAnalysis: 'Closed data through {time}',
              hintCoverage: 'History coverage {coverage}',
              hintCorrelations: '{correlations} · samples {indexBtc} · {indexEth}',
              hintListSep: ' · ',
              eventLine: 'Event',
              eventLineIdentityUnconfirmed: 'An official calendar release falls in the same minute; not confirmed to be the same event, so both names are kept',
              eventsCollapsed: '{count} events folded',
              eventLineSeparator: ', ',
              eventFamily: {
                'us-employment-situation': 'Employment situation',
                'us-cpi': 'CPI',
                'us-pce': 'PCE',
                'us-gdp': 'GDP',
                'us-durable-goods': 'Durable goods',
                'us-fomc-decision': 'FOMC'
              },
              crossingLegend: 'Relative-strength leader change',
              crossingLatest: 'Latest: {crossing}',
              crossingName: '{current} over {previous} · {clock}',
              optionsExpiryLine: 'BTC/ETH options expiry (monthly)',
              readingMarket: 'BTC↔ETH move together; what carries information is how they move against QQQ and the dollar — that is what says where the driver comes from.',
              readingEvent: 'Read sideways at one instant: dollar up with gold down and BTC following = a discount-rate move; gold up with BTC down = BTC trading as the risk asset.',
              // The row is named after the instrument that actually answers it, so a price and its name
              // can never disagree. `assets.index` is the row's default instrument, and the name an
              // unanswered row carries because that is what it would display.
              assets: { index: 'QQQ', btc: 'BTC', eth: 'ETH' },
              indexNames: { real: 'Nasdaq 100', proxy: 'QQQ' },
              noData: 'No data', windowNoData: '—', forming: 'Live, unclosed',
              enableData: 'Enable data', refresh: 'Update history', loading: 'Loading market data…', unavailable: 'Market data unavailable',
              quoteLeg: { missing: 'Live quote not connected', stale: 'Live quote out of date' },
              windowNoPair: 'No close pair for this window in the store',
              quoteLegReasons: { missing: 'No trade for this asset arrived on the live trade stream (the stream may not be connected).', stale: 'The last trade is more than 15 seconds old, so the live quote counts as out of date.' },
              // What happened to the data, not what the renderer did with it.
              lineNoComparableData: 'no data in this stretch',
              lineNoComparableDataReason: 'This stretch has no complete run of closes, so there is no comparable curve.',
              // Sits beside the row name, in the same slot as the live badge; `{time}` is formatted once.
              staleAsOf: 'Out of date · as of {time}',
              statusHint: {
                allUnreachable: 'None of this card’s sources answered this time',
                allNotConnected: 'None of these rows has a source wired yet',
                partialUnreadable: 'Some sources did not answer; the readable rows still show',
                partialNotConnected: 'Some rows have no source wired yet, so they carry no reading',
                partialStale: 'Some readings are out of date · as of {time}'
              },
              sourceRefused: 'source not provided',
              planNotServedReason: '{name}: the provider does not offer this instrument on the current plan; last close {time}.',
              planNotServedReasonMore: '{name}: the provider does not offer this instrument on the current plan; last close {time}; {count} more are also unavailable.',
              staleRead: 'The refresh failed; the readings below are from the last successful read.',
              // Condition ①: say that a restart is what makes it take effect, and how to restart.
              contractMismatch: 'The interface and the main process are running different versions, so this data cannot be read. A restart is what makes it take effect: press “Restart the app” below, or quit the app completely and open it again; reloading the page is not enough.',
              quote: 'Nasdaq 100 latest close', observed: 'Trade time', analysis: 'Closed data through',
              observations: 'Cross-market observations', correlations: '24h · 5m return correlation', indexBtc: 'Nasdaq 100 ↔ BTC', indexEth: 'Nasdaq 100 ↔ ETH',
              proxyTag: 'Proxy', proxyCaveat: 'A tokenised synthetic: Binance QQQUSDT perpetual (24/7), not the standard Nasdaq 100 index. It is the default reading of this row; the real index takes over only when it cannot answer.',
              indexCaveat: 'The real Nasdaq 100 index (RealMarketAPI · USTEC); new five-minute bars appear only during the US cash session.',
              marketClosed: 'Market closed', marketClosedHint: 'Outside the US cash session (09:30–16:00 New York) no new five-minute bar is printed; this is the last bar that closed.',
              proxyMarketState: 'Tokenised proxy trades 24/7',
              statusTitle: 'Market status', statusColumns: { asset: 'Asset', latest: 'Latest', '15m': '15m', '1h': '1h', '24h': '24h', '7d': '7d' },
              assetLabels: { dxy: 'Dollar DXY', gold: 'Gold XAU' },
              statusReads: { dxy: 'A rising dollar is a crypto headwind', gold: 'Falling with BTC = discount-rate driven', index: 'Risk appetite', btc: 'Two natures: risk and liquidity', eth: 'Follows BTC with more beta' },
              syntheticTag: 'Synthetic', syntheticCaveat: 'This dollar index is synthesised from the ICE basket with published weights; it is not the official ICE DXY.',
              notConnected: 'Not connected', notConnectedHint: 'No data source admitted yet; it appears here once connected',
              // The cross-market reading (design 142), in the same plain words as the Chinese copy.
              reading: {
                title: 'How to read',
                scenarios: {
                  'risk-off': 'Money is hiding', 'discount-rate': 'Money got expensive', 'risk-on': 'Money is taking risk (still insured)',
                  'risk-on-recovery': 'No longer afraid', 'crypto-specific': 'Only crypto moved'
                },
                stories: crossAssetReadingStoryCopy['en-US'],
                verdict: 'Like: {scenario} · {story}',
                refuted: 'Unlike {scenario} ({leg} {direction})',
                // What the legs we do have rule out, when one leg has no value.
                ruledOut: 'Rules out {scenario} ({leg} did not move that way)',
                /* When no scenario matches the whole block is not drawn (user, 2026-11-26): there is no
                   "no recognisable combination" line, no "what the legs actually did" fallback and no
                   "closest was" sentence left for it to live in. */
                directions: { up: 'up {value}', down: 'down {value}', flat: 'unchanged' },
                legs: { dxy: 'the dollar', gold: 'gold', index: 'the index', btc: 'BTC' },
                correlation: 'ρ {value} · {window}·{interval} · {samples}/{expected}',
                correlationUnavailable: 'ρ unavailable (too few samples); this reading has no correlation backing',
                relative: 'BTC−index {btcMinusIndex} · ETH−BTC {ethMinusBtc}',
                undetermined: {
                  'window-not-judged': 'This window is not interpreted: the correlation is always the 24-hour one — switch back to 24H',
                  // A missing leg no longer stops the whole reading: name it, say the scenario cannot be
                  // pinned, and list what the legs we do have rule out (user, 2026-11-24).
                  'legs-missing': '{leg} has no value in this window, so the scenario cannot be pinned down',
                  stale: '{leg} stopped updating, so the scenario cannot be pinned down'
                },
                notices: {
                  'index-proxy': 'the index leg is the tokenised proxy', 'dxy-synthetic': 'the dollar is a synthetic index', 'gold-synthetic': 'gold is a synthetic quote'
                }
              },
              rowHint: '{name}: about this row',
              rowSourceLinkAria: 'View {name} on {site}',
              btcIndex: 'BTC − Nasdaq 100 · 1h', ethBtc: 'ETH − BTC · 1h', pp: 'pp', unit: 'USDT', samples: 'Samples', coverage: 'History coverage',
              states: { disabled: 'Disabled', connecting: 'Connecting', live: 'Live', stale: 'Delayed', limited: 'Resource limited', unavailable: 'Unavailable', missing: 'No data' },
              liveStateLabels: { disabled: 'Disabled', connecting: 'Connecting', live: 'Live', stale: 'Delayed', unavailable: 'Live unavailable' },
              liveHint: 'The live price comes from an unclosed price stream; all four windows still use closed bars. Observed at {time}',
              facts: { up: 'Nasdaq 100 and BTC rose over the last hour', down: 'Nasdaq 100 and BTC fell over the last hour', diverging: 'Nasdaq 100 and BTC diverged over the last hour', mixed: 'Nasdaq 100 and BTC directions differ or changes are small', unavailable: 'Insufficient or delayed data; no current assessment' },
              relativeFacts: { stronger: 'ETH outperformed BTC over 1h', weaker: 'ETH underperformed BTC over 1h', flat: 'ETH and BTC matched over 1h', unavailable: 'Insufficient or delayed data; no current assessment' }
            },
            sourceConfiguration: {
              title: 'Configure dashboard sources', close: 'Close', sourceList: 'Dashboard sources', configure: 'Configure in data sources', runNow: 'Run now', provider: 'Provider', readiness: 'Readiness', back: 'Back to sources', pending: 'Pending connection', pendingHint: 'This source is not connected yet and cannot be configured.', openFullSettings: 'Open full settings',
              marketConnection: { funding: 'Funding rates', market: 'Cross-market data', pending: 'Testing', passed: 'Passed', partial: 'Partial', failed: 'Failed', busy: 'Another request is running', limited: 'Rate limited', unavailable: 'Unavailable', rest: 'History', ws: 'Stream', assets: { index: 'QQQ', btc: 'BTC', eth: 'ETH' }, visibility: 'Market data updates live while the dashboard is visible; the collection preset controls funding only.' },
              loading: 'Loading source settings…', unavailable: 'Source settings are unavailable.', enabled: 'Enabled', disabled: 'Disabled', collectionPreset: 'Collection preset', testConnection: 'Test connection', saveFailed: 'Saving failed. Try again.', apiKey: { label: 'API Key', reveal: 'Show API key', hide: 'Hide API key', save: 'Save API Key', emptyHint: 'Enter an API key to save it.', savedHint: 'A credential is saved; enter a new API key to replace it.' }, requestBudget: 'Request budget: {maxRequests} requests / {windowSeconds} seconds',
              connection: { succeeded: 'Connection verified.', failed: 'Connection could not be verified. Try again.' },
              blsSchedule: {
                action: 'Sync official BLS schedule', pending: 'Syncing official BLS schedule…', confirmation: 'Sync the current-year official BLS schedule?',
                feedback: {
                  schedule: { updated: 'Schedule updated', unchanged: 'Schedule is current', unavailable: 'Schedule unavailable' },
                  cpi: { updated: 'CPI values updated', current: 'CPI values are current', 'not-required': 'CPI catch-up not required', unavailable: 'CPI values unavailable' },
                  employment: { updated: 'Employment values updated', current: 'Employment values are current', 'not-required': 'Employment catch-up not required', unavailable: 'Employment values unavailable' }
                }
              },
              schedule: { macro: 'Every {hours} hours after the last completed run; startup catch-up; Run now available.', manual: 'Manual only; enabling does not start collection.', interval: 'Every {minutes} minutes after the last completed run; initial run on enable.' },
              presets: { manual: 'Manual', balanced: 'Balanced', frequent: 'Frequent' },
              marketCalendar: {
                title: 'Market calendar', description: 'Collected by a product job; events stay unverified until an official link exists.', refresh: 'Refresh now', refreshing: 'Refreshing the market calendar…', succeeded: 'Market calendar refreshed.', failed: 'Market calendar refresh failed.',
                feeds: { 'macro-calendar-narwhal-economic-data': 'Economic data', 'macro-calendar-narwhal-financial-events': 'Financial events', 'macro-calendar-narwhal-central-bank-activities': 'Central bank activities' },
                owner: 'Market · unverified'
              },
              groups: { 'macro-calendar': 'Macro calendar', 'macro-regulation': 'Macro and regulation', 'crypto-market': 'Crypto market', 'aggregate-data-provider': 'Aggregate data providers' },
              sources: {
                'macro-calendar-fed': { name: 'Federal Reserve Board (Fed)', description: 'Official Federal Reserve Board (Fed) schedule', status: 'Schedule settings' },
                'macro-calendar-bea': { name: 'Bureau of Economic Analysis (BEA)', description: 'Official Bureau of Economic Analysis (BEA) schedule', status: 'Schedule settings' },
                'macro-calendar-bls': { name: 'Bureau of Labor Statistics (BLS)', description: 'Official BLS release schedule', status: 'Official schedule' },
                'zero-x-router-market-calendar': { name: '0xRouter market calendar', description: 'Economic data, financial events and central bank activities; collected by a product job and marked unverified.', status: 'Market calendar' },
                'macro-calendar-coinmarketcal': { name: 'CoinMarketCal', description: 'Event calendar; not connected yet.', status: 'Pending connection' },
                'fred-rates-liquidity': { name: 'FRED Rates & Liquidity', description: 'Official daily closes: US 2Y/10Y Treasury yields, the 10Y real yield and 10Y breakeven inflation; needs a FRED API key.', status: 'Source settings' },
                'fear-greed': { name: 'Alternative.me Fear & Greed', description: 'Market risk appetite', status: 'Source settings' },
                'btc-funding-rate': { name: 'Binance Futures Positioning', description: 'BTC / ETH perpetual funding rates', status: 'Source settings' },
                'stablecoin-capital-conditions': { name: 'DeFiLlama Stablecoin Capital Conditions', description: 'Verified USD stablecoin capital conditions', status: 'Source settings' },
                'zero-x-router-aggregate-provider': { name: '0xRouter', description: 'Aggregate data provider configuration', status: 'Source settings' },
                'policy-path-market': { name: 'FOMC decision market', description: 'Polymarket prices for each outcome of the next FOMC meeting; only derived readings and links are stored.', status: 'Source settings' },
                'twelve-data-market': { name: 'Twelve Data', description: 'Synthetic dollar index (ICE basket), gold, offshore yuan and the stablecoin peg; free tier 8 requests/minute, 800/day.', status: 'Source settings' },
                'realmarketapi-market': { name: 'RealMarketAPI (real DXY)', description: 'The real ICE dollar index (DXY), collected every 5 minutes; falls back to the ICE-basket synthesis when unconfigured or stale.', status: 'Source settings' }
              }
            },
            macroReleaseDynamics: {
              calendarAction: 'Open calendar',
              sourceName: 'Economic Calendar',
              sourceStates: { loading: 'Loading', available: 'Schedule read', empty: 'No schedule this month', unavailable: 'Schedule could not be read' },
              manageSettings: 'Manage macro calendar settings'
            },
            fearGreed: {
              title: 'Fear & Greed',
              loading: 'Loading Fear & Greed Index…',
              empty: 'No collected Fear & Greed observation.',
              score: 'Index score',
              observedAt: 'Observed at',
              sourceName: 'Fear & Greed Index',
              sourceStates: { loading: 'Loading', available: 'Index read', stale: 'Index is old · as of {time}', empty: 'No observation', unavailable: 'Index could not be read' },
              manageSettings: 'Manage Fear & Greed settings',
              buckets: { 'extreme-fear': 'Extreme fear', fear: 'Fear', neutral: 'Neutral', greed: 'Greed', 'extreme-greed': 'Extreme greed' }
            },
            defensivePremium: {
              title: 'Fear & Greed and Downside Premium',
              titleInfo: 'Read the Fear & Greed index together with the cost of downside protection from BTC options: one side is how afraid the market is, the other is how expensive it is to insure against a fall. It answers which band sentiment sits in, which way the premium is moving, and what the two together describe — the pairing only, with no direction and no trade signal. The two halves measure different things: Fear & Greed is a global crypto sentiment index, while the downside premium comes from BTC options on Deribit alone; they cannot be added together or used to confirm each other — how to read each half is in that half\'s own ⓘ. Dates on both halves are the data source\'s day (UTC). Sources: Fear & Greed from Alternative.me; skew from Deribit.',
              titleInfoLabel: 'About this card',
              window: 'Last 30 days',
              observedAt: 'Observed at',
              fearGreed: {
                name: 'Fear & Greed',
                axis: 'Index 0–100',
                asOf: 'As of',
                infoLabel: 'About the Fear & Greed reading',
                info: {
                  volatility: 'The Fear & Greed index already contains a volatility factor: when it and implied volatility rise together, that is one piece of evidence, not two.',
                  percentile: '{percentile}th percentile over the past year',
                  percentileInsufficient: 'Not enough history yet; no percentile'
                }
              },
              skew: {
                name: 'BTC options skew (Deribit)',
                asOf: 'As of',
                unit: 'percentage points',
                axis: 'BTC options skew (percentage points)',
                notConnected: 'Options skew is not connected yet.',
                empty: 'No option-skew reading collected yet.',
                accumulating: 'Still filling in: {collected} of 30 readings, {remaining} to go.',
                infoLabel: 'About options skew',
                openSourceAria: 'Open {name} on Deribit',
                info: {
                  definition: '30-day 25-delta risk reversal: 25-delta put IV − 25-delta call IV',
                  relative: 'An implied-volatility level means nothing on its own; only its own history gives it meaning. A rising line says options are more expensive than before.',
                  since: 'Skew only accumulates from the day it was connected; earlier days stay blank'
                },
                unavailable: {
                  connection: 'Options skew: Deribit is unreachable.',
                  source: 'Options skew: the source is unavailable.',
                  read: 'Options skew: the reading could not be read.'
                },
                direction: {
                  window: 'Last 5 days',
                  steeper: 'Widening',
                  flatter: 'Narrowing',
                  flat: 'Little changed'
                }
              },
              history: { remaining: 'Recording since {date} · {n} more readings needed' },
              chart: {
                fearGreedAria: 'Fear & Greed index chart: dates along the horizontal axis, the index from 0 to 100 along the vertical axis',
                skewAria: '25-delta risk reversal chart: dates along the horizontal axis, percentage points along the vertical axis',
                fearGreedSummary: 'Fear & Greed: {count} source days from {from} to {to}; first {first}, last {last}, index 0–100.',
                skewSummary: '25-delta risk reversal: {count} source days from {from} to {to}; first {first}, last {last}, in percentage points.'
              },
              volatility: {
                legendFearGreed: 'Fear & Greed',
                legendVix: 'VIX · US fear index ({from} → {to}, {change}) · through {asOf}',
                note: 'VIX is a US market index: compare the direction only, never the level.',
                chartAria: 'Fear & Greed and VIX, normalized to 100 at the window start, one axis: {from} to {to}.',
                baselineLine: 'baseline 100',
                cardLine: 'Price over the last {days} days: {priceReturn}; VIX over the same window: {vixChange}.'
              },
              dvol: {
                label: 'DVOL',
                eth: 'ETH',
                asOf: 'through {date}',
                withDay: '{label} {value} ({date})',
                unavailable: 'Temporarily unreadable'
              },
              stale: { pill: 'Stale', stopsAt: 'Data stops at {date}' },
              action: { refresh: 'Refresh', enable: 'Turn on', viewSource: 'View source' },
              verdict: {
                insufficient: 'Fewer than 5 days of skew, so no direction is called yet.',
                stale: 'Skew data stops at {date}, so no direction is called yet.',
                discontinuous: 'Skew readings are discontinuous, so no direction is called yet.'
              },
              degraded: {
                fearGreed: 'The Fear & Greed half cannot be read, so this line cannot combine the two.',
                skew: 'The skew half cannot be read, so this line cannot combine the two.'
              }
            },
            positioning: {
              title: 'Perpetual positioning & funding',
              ratioTitle: 'Long/short ratio',
              ratioAssetGroup: 'Which asset the long/short ratio shows',
              ratioHowTo: 'Read the three together: all above 1 means longs dominate; when they split, large traders and the wider market disagree',
              ratioWindow: 'Last 7 days · one point an hour',
              ratioBalance: '1.0',
              ratioOutlierRange: '{series} {ratio} is outside the displayed range',
              ratioChartAria: 'Three long/short ratio lines: top-trader positions, top-trader accounts, all accounts',
              ratioSeries: { topPositions: 'Top trader positions', topAccounts: 'Top trader accounts', allAccounts: 'All accounts' },
              ratioEmpty: 'No long/short ratio readings in the last 7 days.',
              ratioUnavailable: 'The long/short ratio could not be read this time.',
              ratioRetry: 'Retry',
              ratioLoading: 'Reading the long/short ratio…',
              footprintTitle: 'Volume by price',
              footprintAssetGroup: 'Which asset the volume-by-price chart shows',
              liquidationToggle: 'Liquidation layer',
              liquidationEstimated: 'estimated',
              liquidationNote: 'Model-estimated liquidation clusters, not exchange liquidation data; treat it as a reference, not a fact',
              liquidationNoteLabel: 'How the liquidation layer is estimated',
              liquidationUnavailable: 'The liquidation layer could not be read this time.',
              liquidationEmpty: 'No estimated liquidation levels in the last 7 days.',
              footprintWindow: 'Last 7 days · one bar an hour',
              footprintHowTo: 'Look at where the widest band sits: that is where the most volume traded in these seven days',
              footprintBuy: 'Aggressive buy',
              footprintSell: 'Aggressive sell',
              footprintWidest: 'Widest',
              footprintChartAria: 'Volume by price: aggressive buy and sell volume per price band, buys to the right and sells to the left',
              footprintEmpty: 'No volume-by-price readings in the last 7 days.',
              footprintUnavailable: 'The volume-by-price reading could not be read this time.',
              footprintRetry: 'Retry',
              footprintLoading: 'Reading volume by price…',
              retryCooling: 'Just tried — cooling down; the three endpoints share 10 reads a minute',
              rateLimited: 'Rate limited — retrying automatically in a moment; this minute the quota goes to the hourly collection',
              pairTitle: 'Perpetual positioning & funding · Binance USDT perpetual',
              loading: 'Loading perpetual positioning…',
              empty: 'No collected perpetual positioning observation.',
              unavailable: 'Perpetual positioning is unavailable.',
              contractMismatch: 'This data comes from another version of the app, so it cannot be read here. Quit the app completely and open it again to recover; reloading the page is not enough.',
              observedAt: 'Observed at',
              newestReading: 'latest reading',
              stale: 'stale',
              staleSuffix: ' · {stale}',
              missingValue: '—',
              notional: 'Notional open interest',
              fundingFact: 'Funding rate',
              entryAria: '{asset} · {fact} {value} · View on {venue}',
              rateLabel: 'Funding rate · 8h',
              oiShort: 'OI',
              rateShort: 'rate',
              settledAt: 'Rate settled at',
              legendLine: 'line = notional open interest',
              legendBar: 'bars = 8h funding rate',
              sourceMissing: 'No source configured yet',
              sourceDisabled: 'The source is not enabled ({source})',
              sourceUnreadable: 'Temporarily unreadable',
              /** One enabled cell that is still reading: an inline wait, not a failed read. */
              sourceLoading: 'Reading…',
              actionConfigure: 'Configure',
              actionEnable: 'Enable',
              actionRetry: 'Try again',
              enableData: 'Enable data',
              sourceReasonClock: 'The device clock is not valid, so the read has no instant.',
              sourceReasonQuery: 'The request returned nothing this time.',
              sourceReasonLabel: 'Why the read failed',
              fundingMissingLeg: '{asset} funding-rate history unknown ({reason})',
              fundingMissingReasons: { 'series-missing': 'nothing came back this time', 'value-invalid': 'the value failed its contract' },
              change1h: '1h',
              change24h: '24h',
              window7d: '7 days',
              window24h: '24 hours',
              windowGroup: 'Time window',
              stateWhy: 'Basis: open interest 24h {change}, rate {now} (three 8h periods ago {ago})',
              states: {
                'deleveraging': 'Deleveraging · longs cutting',
                'short-crowded': 'Shorts crowded',
                'long-crowded': 'Longs crowded',
                'refilling': 'Refilling · not crowded',
                'neutral': 'Neutral',
                'mixed': 'Mixed'
              },
              liquidationChip: 'Suspected liquidation {asset} {pct} · vol {multiple}×',
              liquidationChipLong: 'Suspected long liquidation {asset} {pct} · vol {multiple}×',
              liquidationChipShort: 'Suspected short liquidation {asset} {pct} · vol {multiple}×',
              liquidationNoteNoHit: 'Liquidation rule (last 24 hours): no hit.',
              liquidationNoteUnreadable: 'Liquidation read unavailable.',
              liquidationNoteInsufficient: 'Not enough data to judge liquidation this time.',
              liquidationHiddenHits: '{count} more suspected liquidations are not marked on the chart',
              markLong: 'Suspected long liquidation {pct}',
              markShort: 'Suspected short liquidation {pct}',
              markLongMany: 'Suspected long liquidations ×{count}',
              markShortMany: 'Suspected short liquidations ×{count}',
              signalHover: '{rule} | window {window} | {kind}',
              signalKindInferred: 'inferred',
              window15m: '15 minutes',
              signalDetailsTitle: 'Signal reading',
              signalDetailsRule: 'Rule',
              /** The rule's own words; the internal id never reaches the reader. */
              signalDetailsRuleName: 'Sharp open-interest drop',
              signalDetailsWindow: 'Window',
              signalDetailsDrop: 'Open interest change',
              signalDetailsVolume: 'Volume vs average',
              signalDetailsObservedAt: 'Observed at',
              signalDetailsNote: 'An inferred mark, not exchange liquidation data.',
              /** Four one-look bullets: the popover is a glance, not a document. */
              helpBullets: [
                'The line is notional open interest (hourly), the bars are the funding rate (8-hourly); both cover Binance alone.',
                'A negative rate has two readings: the longs have left, or shorts are piling in. Open interest tells them apart.',
                'A mark means open interest collapsed within 15 minutes on three conditions at once; it is inferred, not exchange liquidation data.',
                'The two lines are scaled to their own ranges, so their heights are not comparable; compare the end readings instead.'
              ],
              /** The longer notes: opened below the card, never inside the bubble. */
              helpDetailsLabel: 'Reading notes',
              helpDetails: [
                'Only a 15-minute collapse is marked, never a slow bleed: during a steady decline no single bucket passes the threshold, so the largest move on the chart often carries no mark at all. Read size from the two lines, speed from the marks.',
                'The “vol 3.4×” on the mark is that 15 minutes against the average of the previous 24 hours of same-length buckets: 1× is ordinary, 2× is the threshold. Quarterly rolls and large position moves also satisfy the three conditions.',
                'Windows: 7 days folds the 15-minute rows to one point per hour; 24 hours keeps the native points.',
                'Six states: open interest 24h ≤ −5% with the rate falling = deleveraging; ≥ +5% with the rate below zero = crowded shorts; ≥ +5% with the rate above +0.03% = crowded longs; ≥ +5% with the rate between zero and +0.03% = refilling; |Δ| < 5% = neutral; anything else is left unlabelled. Hover a label to see the two numbers behind it.'
              ],

              noRate: 'No funding rate in this window',
              sourceName: 'Binance Futures Positioning',
              sourceStates: { loading: 'Loading', available: 'Positioning read', stale: 'Positioning is old · as of {time}', partial: 'Positioning read; funding history has one leg', empty: 'No observation', unavailable: 'Positioning could not be read' },
              manageSettings: 'Manage Binance Futures Positioning settings',
              assets: { btc: 'BTC', eth: 'ETH' },
              venue: { binance: 'Binance' },
              paymentDirections: { 'long-pays-short': 'Longs pay shorts', 'short-pays-long': 'Shorts pay longs', neutral: 'Neutral' },
              paymentDirectionsCompact: { 'long-pays-short': 'Longs pay', 'short-pays-long': 'Shorts pay', neutral: 'Neutral' },
              changeArrows: { up: '↑', down: '↓' }
            },
            divergence: {
              title: 'Cross-panel divergence',
              chip: 'Divergence: funding – leverage',
              chipTip: 'Funding–leverage divergence | windows 7 days / 24 hours | observed',
              chipDetailsOpen: 'View data',
              chipDetailsTitle: 'Divergence reading',
              chipFreshLabel: 'Freshness',
              chipFresh: 'within its freshness window',
              chipAsOf: 'as of {at}',
              chipWhyLabel: 'Why this counts as a divergence',
              chipWhy: 'Stablecoins falling over 7 days, open interest rising over 24 hours, and funding negative: all three must hold.',
              helpLabel: 'How this card is produced',
              withheldGroup: ' ({count} pairs)',
              withheldListSep: ', ',
              labelSep: ': ',
              missingValue: '—',
              unavailableTrace: 'Divergence reading unavailable',
              loading: 'Comparing the three pairs…',
              empty: 'None of the three pairs diverged today: money, leverage and price point the same way.',
              unavailable: 'Cannot compare right now: the figures needed did not arrive together, so no conclusion today.',
              withheldTitle: 'Not compared',
              withheldReasons: {
                'window-mismatch': '{leg} covers a different day (data as of {at})',
                'leg-missing': '{leg} was not collected',
                'leg-stale': '{leg} is too old',
                'leg-unavailable': 'reading {leg} failed, which is not the same as no data'
              },
              sentimentNoScoredItems: '{leg}: no headline took a side today',
              legAsOf: '{leg} as of {at}',
              legs: {
                stablecoin: 'Stablecoins 7d', etf: 'ETF net flow 3d', 'open-interest': 'Open interest 24h',
                funding: 'Funding', price: 'Price 24h', sentiment: 'Bearish share'
              },
              /** The one-line summary on the card: five states, verbatim (design v2, 2026-11-08). No final stop. */
              summary: {
                divergence: 'One pair points in opposite directions today',
                quiet: 'Funding, leverage and price all point the same way today; no divergence',
                divergenceWithheldOne: 'One pair points in opposite directions today; one pair could not be judged: {reason}',
                divergenceWithheldMany: 'One pair points in opposite directions today; {count} pairs could not be judged',
                quietWithheldOne: 'Funding, leverage and price all point the same way today; one pair could not be judged: {reason}',
                quietWithheldMany: 'Funding, leverage and price all point the same way today; {count} pairs could not be judged',
                allWithheld: 'None of the three pairs could be judged today'
              },
              notes: [
                'Fixed thresholds, no model: the same numbers always read the same way; a pair shows only when two readings point opposite ways.',
                'Conflicting directions, or a leg right on its threshold, get marked and explained by the AI summary on the right.',
                "Sentiment is a model's label on headlines (share of bearish among those that took a stance in 24h), not exchange data.",
                'Readings are aligned first: a daily figure older than 36h, or a leg lagging its own cadence, gets no verdict — the row says which leg.'
              ],
              detailTitle: 'This reading',
              legNames: {
                stablecoin: 'Stablecoins', etf: 'ETF', 'open-interest': 'Open interest',
                funding: 'Funding', price: 'Price', sentiment: 'Sentiment'
              },
              boundAtLeast: 'rule ≥ {threshold}',
              boundAtMostNegative: 'rule ≤ {threshold}',
              boundAtMostAbsolute: 'rule: within {threshold}',
              directions: { bearish: 'Bearish', bullish: 'Bullish' },
              /** The observed state's neutral label: bad news, price unmoved. Not a direction colour, so its own key. */
              observedLabel: 'Bad news, price unmoved',
              invalidationLabel: 'Invalidated by',
              pairNames: { 'liquidity-leverage': 'Money × shorts', 'flows-price': 'Spot × price', 'narrative-price': 'Narrative × price' },
              pairs: {
                'liquidity-leverage': {
                  mechanism: 'Spendable stablecoins are shrinking while perpetual shorts keep building; a bounce would force them to cover.',
                  invalidation: 'Stablecoins turn positive over 7 days, or open interest falls 3% inside a day.'
                },
                'flows-price': {
                  mechanism: 'Spot funds are bleeding and leverage is coming off, yet price held: something bought the supply.',
                  invalidation: 'ETF flows turn positive, or price falls through 1%.'
                },
                'narrative-price': {
                  // The mechanism sentence is gone (design 2026-11-08 §九): the observed state now
                  // carries a neutral label and one fact, not a sentence that puts two possibilities
                  // side by side. The invalidation sentence stays.
                  invalidation: 'Price or open interest moves more than 1% in either direction.'
                }
              }
            },
            policyPath: {
              title: 'Policy path',
              openDetailAria: 'Open policy path details',
              probabilityCellOff: 'Rates are switched off',
              fedCellOff: 'Fed calendar is switched off',
              bothCellsOff: 'Policy path is off: both “rates” and “Fed calendar” must be on',
              dependencySourceOff: '{source} is switched off',
              range: 'Target range',
              meeting: 'Next meeting',
              daysAway: '{days} days',
              projection: 'SEP',
              probability: '{month} hike odds',
              outcomeLead: '{month} · {outcome}',
              longerRun: 'longer run',
              outcomes: { 'no-change': 'Hold', 'hike-25': 'hike 25bp', 'hike-50-plus': 'hike 50bp+', 'cut-25': 'cut 25bp', 'cut-50-plus': 'cut 50bp+' },
              basisNote: 'The odds are the mid of the bucket named above on Polymarket; the five buckets are normalised by their sum (usually slightly above 1, the venue margin), and 24h is that bucket before and after. It is what traders will transact at now, not a model forecast, and not the outcome.',
              basisInfoLabel: 'How to read the odds',
              marketExpectation: 'Market expectation · Polymarket',
              marketExpectationVolume: 'Volume {volume}',
              probabilityLabel: 'Hike odds',
              lastVote: 'Last',
              sepMedian: 'SEP median',
              sepPath: 'SEP median path', decision: 'Last decision', basis: 'Quotes and basis', close: 'Close',
              odds: 'Hike 25bp', change24h: '24h', range30d: 'Last 30 days', quote: 'Bid / ask',
              openSource: 'Source', median: 'Median', sepRange: 'Range', previous: 'Previous', vote: 'Vote', dissents: 'Dissents', venue: 'Venue', asOf: 'As of', empty: 'Meeting dates are synced; the decision and the odds are not collected yet.',
              unchanged: 'Hold',
              voteHint: '{for} in favour, {against} against',
              preferred: { raise: 'preferred a hike', lower: 'preferred a cut', maintain: 'preferred no change' },
              change24hPending: 'The odds series is younger than 24 hours; this appears once it fills',
              sepSteps: 'The SEP median sits {steps} × 25bp {direction} the range midpoint',
              sepStepsLevel: 'The SEP median matches the current range midpoint',
              sepStepsInfoLabel: 'How to read the SEP median path',
              distributionTitle: 'Current distribution',
              rangeLower: 'lower', rangeUpper: 'upper',
              shortOutcomes: { 'no-change': 'Hold', 'hike-25': 'Hike 25', 'hike-50-plus': 'Hike 50+', 'cut-25': 'Cut 25', 'cut-50-plus': 'Cut 50+' },
              compareNow: 'Now', compareDay: 'Day ago', compareWeek: 'Week ago',
              compareHint: 'A dash means there is no observation that far back yet, not zero.',
              compareHintInfoLabel: 'How to read the distribution',
              topRest: 'rest {value}',
              directions: { hike: 'Hike ≥25bp', hold: 'Hold', cut: 'Cut ≥25bp' },
              phasePreMeeting: '{days} days to the decision',
              phaseSettlement: 'Decided',
              markerRepricing: 'Repriced {value}pp',
              markerIntraday: 'Intraday {value}pp',
              upgradeGapAbove: 'The committee median sits {steps} × 25bp above the midpoint',
              upgradeGapBelow: 'The committee median sits {steps} × 25bp below the midpoint',
              upgradeGapLevel: 'The committee median matches the range midpoint',
              upgradeCompare: 'Last quarter {previousSteps} × 25bp · median {median}% vs midpoint {midpoint}%',
              upgradeCompareNoPrevious: 'Median {median}% vs midpoint {midpoint}%',
              upgradeQuote: 'Bid {bid} / ask {ask} · last 30 days {min}–{max}%',
              upgradeQuoteOnly: 'Bid {bid} / ask {ask}',
              settlementActual: 'actual {date}',
              settlementPriced: 'Priced {value}% one hour before',
              settlementOutcomeLine: 'Landed in {actual} · the leading band was "{priced}"',
              settlementPricedConclusion: 'Priced in',
              settlementHawkish: 'vs. pricing: hawkish +{value}pp',
              settlementDovish: 'vs. pricing: dovish -{value}pp',
              settlementConclusionMissing: 'No conclusion (no observation in the hour before)',
              judgedLabel: 'Assessed · last decision vs. pricing',
              judgedPriced: 'Priced in',
              judgedHawkish: 'hawkish +{value}pp',
              judgedDovish: 'dovish -{value}pp',
              settlementTitle: 'Last decision settlement',
              settlementActualLabel: 'Outcome',
              settlementPricingBefore: 'One hour before: ',
              settlementPricingAfter: '{hours}h after the decision (not a pre-decision price):',
              settlementOther: 'other',
              settlementPricedDetail: ' (the realised band was priced at {value} then)',
              settlementStatementLink: 'Statement',
              settlementConclusionLabel: 'Conclusion',
              newTargetRange: 'New target range',
              voteTally: 'Vote',
              decisionHike: 'Hike',
              decisionCut: 'Cut',
              settledMinutes: 'Settled {minutes} min ago',
              settledHours: 'Settled {hours} h ago',
              detail: 'Details',
              live: 'Live',
              delayed: 'Delayed',
              stale: 'Stale',
              unavailable: 'Unavailable',
              loading: 'Loading the policy path…'
            },
            capitalConditions: {
              title: 'Capital conditions', waiting: 'Reading…', empty: 'Capital-conditions data is not available yet.',
              contractMismatch: 'This data comes from another version of the app, so it cannot be read here. Quit the app completely and open it again to recover; reloading the page is not enough.',
              stablecoin: 'Stablecoins', asset: 'Asset', totalSupply: 'Total supply',
              totalSupplySourceNote: 'The total comes from DefiLlama’s public API, summing every USD stablecoin. The figure at the top of their site is a different aggregate, so the two differ by a few billion dollars — a difference of scope, not a data error.',
              change1d: '1D', change7d: '7D', change30d: '30D', stablecoinInsufficient: 'Insufficient data',
              latest: 'Latest', windowDays: '{days}-day', cumulativeShortfall: 'Under {days} days',
              cumulativeShortfallDetail: 'This window sums the latest {days} consecutive trading days. Only {covered} have data, so no figure is shown.',
              streakColumn: 'Streak',
              rowAsOf: 'As of {day}',
              rowSourceLinkAria: 'Open the data source for {name}',
              // Intraday row: amount first, the day in brackets, and the base named ("settled yesterday").
              liveTotal: 'So far {value} ({day})',
              liveTotalChange: 'So far {value} ({day}) · {change} vs settled yesterday',
              todayRowName: '{day} so far',
              liveMark: 'intraday · not final',
              liveSeries: 'intraday · not final',
              liveShort: 'intraday',
              streakDays: '{count} trading days', streakDaySingle: '1 trading day',
              shortFlowDirections: { inflow: 'Inflow', outflow: 'Outflow', zero: 'Flat' },
              lead: {
                title: 'External funding conditions',
                window: 'Daily · last 90 days · each row carries its own as-of date',
                windowHelp: 'Daily closes, usually one trading day behind. Weekends and holidays have no reading and are not filled in.',
                scopeNote: 'Credit spreads and dollar funding are early evidence of how loose money is. These readings belong to the capital desk and never state a price view.',
                infoAria: 'External funding conditions scope',
                creditGroup: 'Cost of money · credit spreads',
                usdGroup: 'Dollar supply',
                storyLabel: 'Analysis',
                chartAria: 'External funding conditions: {from} to {to}; {series}.',
                asOf: 'as of {date}',
                row: { hy: 'Credit spread HY', ig: 'Credit spread IG', reverseRepo: 'Overnight reverse repo', tga: 'Treasury General Account', usdJpy: 'USD/JPY' },
                trendAria: '{name}, trend over the last 90 days',
                state: { 'not-integrated': 'Not connected', unavailable: 'Not read', 'no-readings': 'No readings' },
                change: {
                  widen: 'widened {amount} since last', narrow: 'narrowed {amount} since last', flat: 'flat since last',
                  rise: 'up {amount} since last', fall: 'down {amount} since last',
                  increase: 'up {amount} since last', decrease: 'down {amount} since last'
                }
              },
              observedAt: 'Observed at', etfFlow: 'Market flows', chartWindow: 'Last 7 days · USD millions',
              chartWindowHelp: 'When today has no reading yet, today is not drawn: the window moves back one day and still covers 7 days.',
              fundsColumn: 'Stablecoin net inflow', btc: 'BTC ETF', eth: 'ETH ETF', etfScope: 'US spot ETF',
              infoAria: 'How to read this card',
              chartScopeNoteEtf: 'BTC / ETH are US spot ETF net flows, not the same money.',
              columnScopeNote: 'Column scope: stablecoins = all USD; BTC/ETH = US spot ETF.',
              etfUnknown: 'Unknown',
              etfMissingSourceUnreadable: 'could not be read this time, so this asset has no data',
              etfMissingAssetMissing: 'this asset has no data at all',
              etfMissingValueMissing: 'the latest day has no net flow figure',
              etfComparisonUnaligned: 'The two windows do not line up, so the comparison does not hold',
              etfComparisonLagging: 'behind by {days} trading day(s)',
              expandDaily: 'View daily values',
              dailyDialogTitle: 'Market flows · Daily values',
              dailyCaption: 'Daily values', dailyUnits: 'USD millions',
              dailyFundsShort: 'Stablecoins', dateColumn: 'Date',
              flowNotEnoughDays: 'Only {days} days have data in the last 7.',
              flowNoDays: 'No usable flow data for these 7 days.',
              a11yAmountMillion: '{value} million US dollars', a11yNoFlow: 'No net inflow', a11yLabel: '{direction} {amount}',
              flowDirections: { inflow: 'Net inflow', outflow: 'Net outflow', zero: 'Flat' },
              refresh: 'Re-collect sources', refreshFailed: 'Re-collection failed. Try again shortly.', staleRead: 'The refresh failed; the readings below are from the last successful read.',
              signalChip: '3-day flow {amount} · {multiple} of normal', signalInsufficient: 'Data incomplete',
              signalInsufficientWindowGap: 'The last three trading days are not consecutive; one in between has no data, so this is not judged.',
              signalInsufficientBaseline: 'Fewer than 20 trading days of baseline, so this is not judged.',
              signalInsufficientNotFresh: 'The newest settled trading day is more than six days old, so this cannot be judged yet.',
              signalInsufficientReason: 'Data incomplete: this reading cannot be judged right now',
              signalTooltip: '{rule} | window {window} | {kind}', signalRuleName: 'ETF flow anomaly', signalRuleWindow: '3 trading days', signalKindObserved: 'fact reported by the source',
              signalAriaAlert: '{chip}, {asset}',
              signalChipOpen: '{chip}, open scope and source',
              signalDetailTitle: 'ETF flow anomaly', signalDetailRule: 'Rule', signalDetailWindow: 'Window',
              signalDetailCumulative: 'Three-day total', signalDetailCoverage: 'Coverage', signalCoverage: '{covered}/{required} trading days',
              signalDetailTradingDay: 'Trading day (UTC)', signalDetailObservedAt: 'Observed at',
              signalDetailNote: 'This is a net flow the source reported, not a figure computed here; the trading day and the observation time are different things.',
              signalDetailDialogTitle: 'ETF flow anomaly · Scope and source',
              signalDetailHelpLabel: 'Scope and source help', signalInsufficientHelpLabel: 'Insufficient data help',
              signalDetailGroupAnalysis: 'This analysis', signalDetailGroupReadings: 'Readings', signalDetailGroupTime: 'Time and source'
            },
            sentiment: { title: 'Market sentiment', fearGreed: 'Fear & Greed', observedAt: 'Observed at', gaugeMarkers: { fear: 'Extreme fear', neutral: 'Neutral', greed: 'Extreme greed' } },
            macroMarket: {
              sourceName: 'Macro market (Twelve Data)',
              sourceStates: {
                loading: 'Loading', available: 'Available', 'awaiting-collection': 'Waiting for the first collection',
                disabled: 'Disabled', 'credential-missing': 'API key not configured', unavailable: 'Unavailable'
              },
              manageSettings: 'Manage macro market settings'
            },
            /** Two policy verdicts; 读不到 stays each card's own sentence. */
            cellState: {
              notEnabled: 'Data is not enabled',
              sourceUnknown: 'Status is temporarily unavailable',
              sourceStale: 'Source status: last successful reading · {time}'
            },
            // One row per feed in Source status. `{tag}` is the panel's own synthetic/proxy label.
            dailyBriefing: dailyBriefingText['en-US'],
            newsInterpretationResult: analysisNewsInterpretationResultText['en-US'],
            newsInterpretationTemplate: {
              receivedLine: newsInterpretationTemplateText.receivedLine['en-US'],
              sectionTitles: newsInterpretationTemplateText.sectionTitles['en-US']
            }
          },
          calendar: {
            /* R47 closure markers (UI copy table v7; 24 keys in this group):
               the three main sentences are mutually exclusive and a day prints exactly one;
               when both facts hold the closure wins and the holiday name goes into the ⓘ.
               `{time}` is **exchange local time**, printed as the source gave it, never converted
               to the reader's zone, no suffix on the main sentence; when the source gave no time
               the no-time key is used — never invent a time and never leave a placeholder.
               `{dayType}` only comes from the `dayType.*` closed set; an unknown code prints
               `generic`, never the code itself. `markersOff` is **view-level** (a source the reader
               turned off is not drawn per day); `unreadable` is the per-day sentence.
               The ⓘ is always `note.holiday` + `note.join` + an exchange sentence
               (`note.marketOpen` / `note.earlyClose` / `note.lateOpen`), holiday first; the joiner
               is a key too, so no component hardcodes the mark. `note.holiday` is a **neutral
               clause**: no open / closed / as-usual wording — the exchange sentence says that.
               An unreadable holiday name uses `note.holidayNoName` in its place (no colon, no
               placeholder), so the ⓘ stays two sentences and the fact is not lost.
               The joiner is a **full stop** (Chinese `。`, English `. `): each clause stands as its
               own sentence, so all three exchange sentences start **capitalised** and every
               sentence is stored exactly once — there is no standalone-only twin, no `toUpperCase()`
               and no first-letter patching, and a semicolon must never be the joiner.
               When the source gave no time (missing or empty string) the **whole ⓘ is absent**: it
               carries the exchange clock time, and with no clock time there is nothing to explain;
               the timeless main sentence already states the fact. Never invent a time, never leave a
               placeholder, and never store a second no-time variant.
               `cell.*` are the **month-grid short words** (the small line in a date cell): each one
               names its subject (`US …`), because the grid has no room for “Crypto trades as usual”
               and a bare “closed” reads to a crypto reader as everything stopped. They are the main
               sentence compressed, and the half-day word carries **no time**. There is no
               `cell.unreadable`: when the whole year cannot be fetched the grid prints no word at
               all — the view-level `unreadable` sentence says so. */
            holiday: {
              closed: 'US markets closed · Crypto trades as usual',
              holidayOpen: 'US federal holiday · Crypto trades as usual',
              unreadable: 'Holiday calendar temporarily unreadable',
              earlyCloseAt: 'US markets close early · {time}',
              earlyClose: 'US markets close early · Crypto trades as usual',
              lateOpenAt: 'US market opens late, at {time} · Crypto trades as usual',
              lateOpen: 'US market opens late · Crypto trades as usual',
              markersOff: 'Holiday markers are off',
              markersOffNote: 'The “Holidays and closures” source is turned off in your settings, so the calendar does not mark closures. Turn it back on to restore them; the data itself is fine.',
              note: {
                closed: 'The New York Stock Exchange is closed ({dayType}). Crypto exchanges run 24/7.',
                closedNamed: 'The New York Stock Exchange is closed for {name}. Crypto exchanges run 24/7.',
                holiday: 'US federal holiday: {name}',
                holidayNoName: 'US federal holiday',
                marketOpen: 'The New York Stock Exchange trades normally.',
                join: '. ',
                merged: 'US federal holiday: {name}. The New York Stock Exchange is closed ({dayType}).',
                unreadable: 'This year’s holiday table could not be fetched, so we do not know whether this day is open or closed. Crypto runs 24/7 either way.',
                earlyClose: 'The session is shortened and closes at {time} (exchange local time). Crypto exchanges run 24/7.',
                earlyCloseNamed: 'The session closes early for {name}, at {time} (exchange local time). Crypto exchanges run 24/7.',
                lateOpen: 'The New York Stock Exchange opens late that day (exchange local time). Crypto exchanges run 24/7.',
                lateOpenNamed: 'The New York Stock Exchange opens late that day for {name} (exchange local time). Crypto exchanges run 24/7.'
              },
              cell: { closed: 'US closed', earlyClose: 'US half day', lateOpen: 'US late open', holidayOpen: 'US holiday' },
              dayType: { holiday: 'holiday', generic: 'closed' }
            },
            /**
             * R46 options expiry (copy table 2026-11-25; 12 keys). The three "no number" words are not
             * interchangeable: not connected = no source (or no proxy); temporarily unreadable =
             * connected, this read failed; not provided = open interest but no underlying price. The
             * event row still prints in all three — it does not mean the event is absent.
             * `{time}` comes from the shell formatter, rendered in UTC with a zone marker, so the copy
             * never repeats "(UTC)". `{calls}` / `{puts}` are 0–100 integers from the same OI snapshot.
             * The card figure is BTC+ETH combined; when either leg has no number the whole cell shows
             * that word — never half of the total (the detail view may show one leg short).
             * `historyNote` is its own line in the detail body: not folded into `caveat`, not in the ⓘ.
             */
            optionsExpiry: {
              title: { monthly: 'BTC/ETH options expiry (monthly)', quarterly: 'BTC/ETH options expiry (monthly) · Quarterly expiry' },
              venueOnly: 'Deribit only',
              /* In-group row labels (NOT event titles): that bucket's size for the day. `period` is an open
                 set; anything outside daily / weekly / monthly / quarterly falls back to `other` — never
                 print the source's bucket code. */
              cadence: { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Quarterly', other: 'Other expiry' },
              scopeSentence: 'This is one venue only: options at CME, Binance and other exchanges are not included.',
              historyNote: 'Earlier expiries have no size record: the figure goes back only to the first expiry with recorded open interest.',
              /* `Deribit day total`: one phrase states both the scope (one venue) and the basis (the sum of
                 the day, week and month buckets), so no separate venue slot. The scope sentence only says
                 what is excluded and never repeats the venue. Never write it back as "monthly size" /
                 "monthly expiry notional". */
              sizeLabel: 'Deribit day total',
              callsPuts: 'Calls {calls}% · Puts {puts}%',
              snapshot: 'Size is calculated from open interest at {time}',
              caveat: 'Single-venue figure; it is not the market-wide expiry size. Notional = open interest × contract size × underlying price.',
              notConnected: 'Not connected',
              temporarilyUnreadable: 'Temporarily unreadable',
              notProvided: 'Not provided',
              expiresAt: 'Expires {time}',
              tierDetailTitle: '{tier} · {venue}',
              venueOpen: 'View options page',
              venueOpenAria: '{currency} · View the options page on Deribit',
              tierRowAria: '{tier} on {day} at {time}'
            },
            blsUnavailableNotice: 'BLS official calendar: this network cannot fetch it automatically (the official site returns 403) and automatic sync has stopped; the BLS events in the database come from the last successful sync ({date}), and their release times are unknown.',
            officialUnavailableShort: 'The BLS official schedule cannot be fetched',
            officialUnavailableNote: 'The site refuses this network (403), so automatic syncing has stopped. The BLS events listed come from the content synced on {date}; to get the current schedule, export the ICS from the official site and import it.',
            cellOverflow: {
              chip: '+{count} more',
              title: '{count} more not shown',
              aria: {
                both: '{total} events this day, {shown} shown here, {hidden} more not shown: {tiered} of them tier one or two, {untiered} untiered',
                tieredOnly: '{total} events this day, {shown} shown here, {hidden} more not shown, all tier one or two (over the display limit)',
                untieredOnly: '{total} events this day, {shown} shown here, {hidden} more not shown, all untiered'
              }
            },
            /* Mini-calendar badge, capped case: on a day that has a short word and ≥10 hidden entries the
               visible badge becomes `9+`; days without a short word still print the real count (`+12`).
               Screen readers keep the real count through `minicalMoreAria` — `9+` never goes into aria.
               A separate key from `minicalMore`: never one key plus a condition. */
            minicalMoreCapped: '9+',
            /* Month-level expiry size: when the total open interest across all expiries could not be read,
               this month's expiries are not marked for importance. One outlet only — the retired key stays
               absent (product sign-off 2026-11-26), never a second key, never the same sentence elsewhere. */
            minicalExpiryScale: { unavailable: 'The total open interest across all expiries was not available this round, so this month\'s expiries are not marked for importance.' },
            unifiedDay: { total: '{count} events today', grouped: 'Grouped by type', groupCount: '{type} · {count} events', empty: 'No events today', timePending: 'TBD', timeSession: 'Session (no publication time)', more: '{count} more', loading: 'Loading', incomplete: 'Partially loaded', back: 'Back to day list', storageUnavailable: 'Storage limited; existing data retained', coverage: 'Reading {months} (UTC months, including the grid\'s neighbouring months); up to 200 official events per month' },
            calendarPanel: { title: 'Calendar sources', configure: 'Configure in data sources', loading: 'Loading calendar sources…', unavailable: 'No calendar sources are available for this panel.', pending: 'Pending', enabled: 'Enabled', disabled: 'Disabled' },
            market: { marketReadFailure: { 'input-invalid': 'This read was rejected as invalid; refreshing sends it again.', 'read-threw': 'This read did not finish; you can retry.', 'too-large': 'This window holds more events than one read can finish; you can retry.', 'cursor-loop': 'The read stopped making progress and was cut off; you can retry.' }, refreshOutcome: { succeeded: 'Refresh succeeded', failed: 'Refresh failed', unattempted: 'Not refreshed this session' }, refreshTrigger: { manual: 'Manual', automatic: 'Automatic' }, attemptFailure: { 'input-invalid': 'Invalid request', 'credential-not-configured': 'No credential configured', 'response-unavailable': 'Source did not respond', 'archive-unavailable': 'Evidence archive unavailable', 'parse-unavailable': 'Parsing limited', 'storage-unavailable': 'Storage unavailable', 'storage-pressure': 'Storage limited' }, collectedAt: 'Data collected', retainedData: 'Showing previous data', automaticRefresh: 'Updates automatically every {interval} min', officialActual: 'Official actual', officialPrevious: 'Official previous', sourceAdvanced: 'This source has updated since; the figures and time below belong to the observation above.', linkedTimeOfficial: 'Calendar time: official', linkedTimeProvider: 'Calendar time: Narwhal', linkedTimePending: 'Calendar time: pending', missingValue: 'Unavailable', importance: { high: 'High', medium: 'Medium', low: 'Low', unrated: 'Unrated' }, importanceUnratedDetail: 'Unrated (we have not rated this kind of event yet)', locale: 'en' as const, refresh: 'Refresh market calendar', loading: 'Loading market events…', pending: 'Refreshing market calendar…', completed: 'Market calendar updated', partial: 'Some sources failed; existing data retained', unavailable: 'Refresh incomplete; existing data may be stale', queryUnavailable: 'Market events unavailable', settings: 'Manage market calendar source', unknownCountry: 'Unknown', consensus: 'Market consensus', surprise: 'Surprise', surpriseBeat: 'Above expectation', surpriseMiss: 'Below expectation', surpriseInline: 'In line', surpriseUnavailable: 'No consensus', surpriseNotComparable: 'Surprise not comparable', providerPrevious: 'Previous (Narwhal)', providerActual: 'Actual (Narwhal)', comparison: 'Not comparable yet', owner: 'Market · unverified',
              source: 'Narwhal',
              sourceUnknown: 'Source not specified', sourceByFeed: { 'macro-calendar-bls': 'BLS', 'macro-calendar-bea': 'BEA', 'macro-calendar-fed': 'Federal Reserve', 'macro-calendar-narwhal-economic-data': 'Narwhal', 'macro-calendar-narwhal-financial-events': 'Narwhal', 'macro-calendar-narwhal-central-bank-activities': 'Narwhal' }, observed: 'Source observed', lastGivenAt: 'The source last published this at', time: 'Published', more: 'More market events', kinds: { 'economic-indicator': 'Economic indicators', 'financial-event': 'Financial events', 'central-bank-activity': 'Central bank activities' }, statuses: { success: 'Collected', 'success-empty': 'No events this time', 'all-skipped': 'Parsing limited', partial: 'Partially available', unavailable: 'No available collection', 'no-locale-rows': 'The source provides no English items' }, collectorStopped: 'No new batches since {at}', collectorStoppedNoTime: 'No new batches' },
            eventStatus: { label: 'Release status', 'data-received': 'Data received', upcoming: 'Scheduled', 'awaiting-data': 'Awaiting value', backfilling: 'Awaiting value', missing: 'Not provided', 'storage-limited': 'Storage limited', 'time-pending': 'Time pending', 'elapsed-unconfirmed': 'Scheduled time elapsed', cancelled: 'Cancelled' },
            workspaceLabel: '— MACRO / ECONOMIC CALENDAR',
            title: 'Economic calendar',
            info: 'Calendar details',
            month: 'Current month',
            status: { loading: 'Loading economic calendar…', empty: 'No events this month.', beforeDataStart: 'This month is before the data start, so nothing has been collected for it yet.', noSourceEnabled: 'No calendar source is enabled' },
           
            emptyState: { title: 'No official schedule is imported or collected', manageAction: 'Manage Macro Calendar' },
            failures: { 'calendar-query-unavailable': 'Economic calendar is unavailable.', 'query-input-invalid': 'Economic calendar query is invalid.', 'event-not-found': 'Event detail was not found.' },
            importance: { high: 'High' },
            states: { scheduled: 'Scheduled', released: 'Released', cancelled: 'Cancelled' },
            categories: { inflation: 'Inflation', employment: 'Employment', growth: 'Growth', 'monetary-policy': 'Monetary policy', consumption: 'Consumption' },
            // 与 zh-CN 同一口径：已注册的引用分析侧词表，`unknown` 是兜底词。
            events: { ...registeredEventNames['en-US'], unknown: 'Official macro event' },
            /*
             * 事件说明（R36 #34「说明文案」那一半，产品审定稿
             * `docs-private/iterations/r36-calendar-event-enrichment/04-event-explanations-final.md`）。
             * 26 段 / 26 个概念键：每段三段——这场发布是什么 / 为什么值得看 / 看哪里。
             * 最近一段是规则生成的到期事件（`options-expiry`），不是官方发布，说明照这件事本身写。
             * 按「概念」取键，不按族名各写一份——四对同一份数据的族共用一段（见该稿 §1①）；
             * 族 → 键的映射在 `calendarEventExplanation.ts`，不在这张表里。
             * 取不到键 → 详情里**整段不出现**：不留空行、不写兜底句、不拿别的族的文案顶上。
             */
            explanations: {
              'cpi': {
                what: 'The US consumer price index, published monthly by the Bureau of Labor Statistics, tracks the prices urban households pay for a basket of goods and services.',
                why: "It is the inflation reading markets lean on most when pricing the Federal Reserve's rate path; when it comes in above expectations, the dollar and Treasury yields usually move together.",
                watch: 'Start with the year-over-year level, then check whether the monthly pace has stayed high for several months, and finally whether the rise is spreading beyond energy and food.'
              },
              'core-cpi': {
                what: 'Core CPI is the same release with food and energy removed.',
                why: 'Food and energy are volatile, so the core reading shows the trend more clearly — which is why rate expectations weight it more heavily.',
                watch: 'Check whether the monthly pace has held in the same range for months, and where slow-moving items such as rent and medical care are heading.'
              },
              'nonfarm': {
                what: 'The nonfarm payrolls report, published by the Bureau of Labor Statistics early each month, counts the jobs employers added.',
                why: "It says both whether the economy is still expanding and how tight the labour market is — one of the main inputs into the Fed's decision to cut or hold.",
                watch: "Look at the three-month average, the direction of the previous two months' revisions, and whether unemployment and hourly earnings tell the same story."
              },
              'unemployment': {
                what: 'The unemployment rate comes from the household survey in the same report: people who are looking for work and do not have it, as a share of the labour force.',
                why: 'It often turns before payrolls do, and it shapes how markets read the phrase "the labour market is cooling".',
                watch: 'Look at the three-month change, and whether it moves with participation and payrolls rather than against them.'
              },
              'unemployment-u6': {
                what: 'U6 is the broadest measure of unemployment in the same report: it adds people who want full-time work but can only find part-time, and those who have recently stopped looking.',
                why: 'It tracks the real looseness of the job market more closely than the official rate and rises faster when the economy weakens, so it is supporting evidence on recession pressure.',
                watch: 'Watch whether the gap between U6 and the official rate is widening.'
              },
              'average-hourly-earnings': {
                what: 'Average hourly earnings are the pay line in the same report: what nonfarm employers pay per hour on average.',
                why: 'Wages are the largest cost in services inflation, so a pace that stays too fast keeps markets worried that inflation will not come down.',
                watch: 'Look at the three-month average of the monthly change, and whether it lines up with productivity and core services inflation.'
              },
              'real-average-hourly-earnings': {
                what: 'Real average hourly earnings are hourly pay after prices are taken out, so they show what a wage actually buys.',
                why: 'A pay rise that inflation eats does not turn into spending, which is why this line gives wages their real meaning.',
                watch: 'Check whether the year-over-year change is positive or negative, and whether it moves in the same direction as personal spending and retail sales.'
              },
              'average-weekly-hours': {
                what: 'Average weekly hours are the hours worked line in the same report.',
                why: 'Firms usually cut hours before they cut jobs, so falling hours often come before unemployment rises.',
                watch: 'Watch the split between manufacturing and total hours, and whether the direction agrees with payroll growth.'
              },
              'participation-rate': {
                what: 'The participation rate is the labour supply line in the same report: the share of working-age people who are employed or actively looking.',
                why: 'Jobs growth driven by more people entering the labour market means something different from growth driven by hiring demand.',
                watch: 'Watch the monthly change and the direction for the 25-to-54 age group.'
              },
              'private-payrolls': {
                what: 'Private payrolls are the same report with government jobs removed.',
                why: 'Public hiring can mask how strong private demand really is, so this line sits closer to what firms themselves are choosing to do.',
                watch: 'Look at the gap to total payrolls, and whether services or goods production is doing the hiring.'
              },
              'manufacturing-payrolls': {
                what: 'Manufacturing payrolls are the factory jobs line within the same report.',
                why: 'Factory work is the most sensitive to interest rates and overseas demand, so its turns are often read as an early cycle signal.',
                watch: 'Follow the direction over several months rather than a single print.'
              },
              'government-payrolls': {
                what: 'Government payrolls are the public-sector jobs in the same report, at federal, state and local level.',
                why: 'When private hiring weakens, public hiring can hold up the headline number, so the two need to be read separately.',
                watch: 'Look at federal and local separately, and whether they explain the gap between total and private payrolls.'
              },
              'fomc': {
                what: "The FOMC sets the federal funds target range; the statement is followed by the chair's press conference, and quarterly meetings add the economic projections.",
                why: 'It sets the cost of dollar funding and anchors how risk assets are valued worldwide, so it moves markets faster than any single data release.',
                watch: 'Check whether the decision matched expectations, what changed in the statement, the rate path in the projections, and the tone of the press conference.'
              },
              'gdp-real-growth': {
                what: 'The Commerce Department publishes GDP three times each quarter — advance, second and third estimates — reporting real growth at an annualized quarterly rate.',
                why: 'It is the main read on whether the economy is heading into recession and how much room the Fed has left, and this line is growth after prices are removed.',
                watch: 'Compare the annualized rate with expectations, then look at how much consumption, investment and net exports each contributed.'
              },
              'gdp-real-level': {
                what: 'Real GDP, annualized level, is the total in the same GDP report — chained dollars, annualized — not a growth rate.',
                why: 'It gives the absolute size of the economy, so you can see how large a base the growth is happening on.',
                watch: 'Look at the quarterly increase against the previous quarter, and keep in mind it is not the same number as the annualized growth rate.'
              },
              'gdp-deflator': {
                what: 'The GDP deflator is the broad price line in the same GDP report, taking in every final product in the economy.',
                why: 'It is the widest inflation measure; read next to CPI and PCE it shows which layer the price pressure sits in.',
                watch: 'Watch where it diverges from CPI and PCE, and the price direction for domestic demand.'
              },
              'final-sales': {
                what: 'Final sales are the same GDP report with the change in inventories removed.',
                why: 'Inventories distort headline GDP in the short run, so final sales sit closer to actual demand.',
                watch: 'Look at the gap to GDP, and the direction across two consecutive quarters.'
              },
              'pce-price': {
                what: 'The PCE price index is the price reading in the monthly personal income and outlays report, weighted by what households actually buy; this line is a price, not a spending amount.',
                why: "It is the inflation measure the Fed prefers, and its quarterly version feeds the Fed's projections.",
                watch: 'Check how far the year-over-year rate still is from 2%, and whether the monthly pace, annualized, is rising or falling.'
              },
              'core-pce-price': {
                what: 'Core PCE is the same report with food and energy removed.',
                why: 'It is the measure the Fed mostly watches to judge whether inflation is returning to target, and it feeds straight into rate-path expectations.',
                watch: "Check whether the year-over-year rate keeps closing on 2%, and the direction of the past three months' monthly pace, annualized."
              },
              'personal-income': {
                what: 'Personal income is the household income line in the same report: wages, business income, rent and transfer payments.',
                why: 'Income decides whether spending can keep going, so it is the start of the spending chain.',
                watch: 'Check whether the monthly change is steady, how much wage income contributed, and whether it agrees with hourly earnings.'
              },
              'personal-spending': {
                what: 'Personal spending is the household spending amount in the same report, published monthly; this line is an amount rather than a price, and the seasonally adjusted and unadjusted versions are the same figure measured two ways.',
                why: 'Consumer spending is the largest part of the US economy, so its strength decides whether growth continues.',
                watch: 'Look at the real change after prices are taken out, and whether retail sales confirm it.'
              },
              'real-personal-spending': {
                what: 'Real personal consumption expenditure is household spending after prices are taken out: how much households actually bought.',
                why: 'Nominal spending can rise just because prices rose, so only the real figure says whether spending is expanding or shrinking.',
                watch: 'Look at the real monthly change, and how wide the gap to nominal spending is.'
              },
              'policy-rate-emu': {
                what: 'The ECB Governing Council sets the main refinancing rate and the deposit facility rate.',
                why: 'The euro area is the largest funding pool outside the dollar, so its decisions move the euro and cross-border flows.',
                watch: "Check whether the decision matched expectations, what changed in how the statement describes inflation and growth, and the tone of the president's press conference."
              },
              'policy-rate-gb': {
                what: "The Bank of England's Monetary Policy Committee sets Bank Rate and publishes the vote split.",
                why: 'UK inflation and wage pressure are often read as an early sample for advanced economies, so its turns carry information for global rate expectations.',
                watch: 'Look at the vote count, what the statement says about wages and services, and the path in the quarterly Monetary Policy Report.'
              },
              'policy-rate-jp': {
                what: 'The Bank of Japan sets its policy rate and holds a press conference by the governor afterwards.',
                why: 'The yen is the main funding currency in global carry trades, so a change in the direction of Japanese rates changes the cost of cross-border funding.',
                watch: 'Check whether the decision matched expectations, what the statement says about wages and inflation, and any hint the governor gives about the next move.'
              },
              /*
               * R46 options expiry: concept key `options-expiry` (family `OPTIONS_EXPIRY`, jurisdiction `GLB`).
               * It is not an official release — the date comes from a rule (08:00 UTC, last Friday of the
               * month) — so "why watch" explains the settlement itself, not an agency's figure.
               */
              'options-expiry': {
                what: "The monthly expiry of Deribit's BTC and ETH options settles at 08:00 UTC on the last Friday of each month; a quarter-end month is that same expiry, not an extra one.",
                why: 'Expiry settles the contracts still open for the month in one go, so the figure on the calendar is the notional amount expiring. The date comes from a rule rather than an announcement, and BTC and ETH settle at the same moment.',
                watch: "Look at the expiry notional and the calls/puts split: open interest × contract size × underlying price gives the amount expiring, not turnover. It counts Deribit only — options at CME, Binance and other venues are not included, so read it as one venue's expiry, not every exchange's."
              },
            },
            /*
             * AI interpretation (R36 #34, second half): the drawer only. The generation time and the
             * evidence scope are printed with the text — that is how a reader tells model-written
             * prose from the fixed explanation above it.
             */
            interpretation: {
              title: 'AI read',
              /* One template key: the separator belongs to the copy, not to JSX. */
              meta: 'Generated {time} · Based on: {scope}',
              metaTime: 'Generated {time}',
              basisFallback: "this event's data",
              loading: 'Loading the interpretation',
              unavailable: 'No read could be generated this time.',
              retry: 'Generate again',
              retryRead: 'Retry',
              /* Row status (user 2026-12-13, form A): label plus value, one icon trigger at row end. */
              status: {
                absent: 'Not generated', generating: 'Generating', ready: 'Generated',
                readyVersion: 'Generated · version {version}',
                absentNoReason: 'Nothing was generated this time; the reason was not recorded',
                absentWithCode: 'Nothing was generated this time · {code}'
              },
              requestFailure: {
                'event-unresolved': 'This event could not be resolved, so no read was generated',
                'no-actual': 'This event has no actual yet; try again after the release',
                'tier-never': 'This tier never generates an AI read',
                'no-consensus-fact': 'Consensus or previous is missing, so the fact pack is incomplete',
                'unknown': 'Nothing was generated this time; see details for the reason'
              },
              failure: {
                'model-unavailable': 'The model service is not ready yet; try again once it is configured.',
                'provider-error': 'The model did not answer this time; you can retry.',
                'read-failed': 'This interpretation cannot be read right now',
                timeout: 'The model timed out this time; you can retry.',
                'invalid-output': 'The generated text failed validation; you can retry.',
                'fact-mismatch': 'The generated text cited a number the data does not carry, so it was discarded; you can retry.'
              },
              scope: { event: 'this release', actual: 'actual', previous: 'previous', consensus: 'consensus', history: 'earlier readings' }
            },
            /* Rule-derived market-structure days: three closed sets (shape fixed 2026-12-02).
               Not reusing `releaseTimeSource`: that one answers "where does the time come from",
               while `dateBasis` answers "where does the date come from" - one value carrying two
               meanings is the defect this change removes. `dayTiming` is stored apart from `phase`,
               never derived from it (the same phase sits at a different point across markets).
               The "leave blank" tier has no value here: it occupies no word slot, so there is no
               pending placeholder at all. */
            structureDay: {
              dayTiming: { 'after-close': 'After', close: 'Close', open: 'Open', 'all-day': 'All day' },
              phaseSuffix: { announcement: 'Announcement', execution: 'Execution', effective: 'Effective' },
              dateBasis: { official: 'Official', 'rule-derived': 'Rule-derived' },
              dateBasisNote: 'No official announcement obtained',
              singleAria: 'Single-day schedule'
            },
            abbreviations: {
              fomc: 'FOMC', cpi: 'CPI', 'core-cpi': 'Core CPI', 'nonfarm-payrolls': 'NFP', unemployment: 'Unemployment',
              'average-hourly-earnings': 'Wages', pce: 'PCE', 'core-pce': 'Core PCE', gdp: 'GDP', unknown: 'Macro'
            },
            details: { title: 'Event detail', category: 'Category', period: 'Period', source: 'Source', sourceTitle: 'Source title', time: 'Release time', importance: 'Importance', state: 'State', actual: 'Actual', previous: 'Previous', valueNotYet: 'Not released yet', valueNotProvided: 'Not provided by the source', consensusMissing: 'No consensus provided', consensusUnreadable: 'Temporarily unreadable', consensusUnreadableReason: 'An observation exists, but its expectation field is empty (data gap).', consensusReadFailedReason: 'The market observation could not be read this time — this is not the same as having no expectation.', consensusFromMarket: 'Expectation comes from the market source', content: 'Event content', contentCoverage: 'Indicators covered', contentCoverageNone: 'This event covers no indicator', contentIdentity: 'Event identifier', contentOfficial: 'Official site', contentOfficialPending: 'Unverified', contentOfficialNoCode: 'No indicator code for this row, so there is no official site', contentNotCaptured: 'Not provided', revisions: 'Value revisions', revisionsLoading: 'Reading revisions…', revisionsNotRecorded: 'Not recorded', revisionsUpdatedAt: 'Updated', revisionsSource: 'Source', 
              contentHierarchy: 'Indicator level', hierarchyOwned: 'Belongs to: {name}',
              sourceWritesTitle: 'Records by source', sourceWritesRevision: 'Write record',
              sourceWritesObservation: 'Current observation',
              sourceWritesConsensusConflict: 'Sources disagree on consensus', sourceWritesActualConflict: 'Sources disagree on actual',
              sourceWritesPreviousConflict: 'Sources disagree on previous', sourceWritesUncomparable: 'Sources disagree on consensus; not compared',
              hierarchyChildren: 'Components: {names}', hierarchySeparator: ', ', scheduledDateOnly: 'Official time not published', timeNotPublished: releaseTimeWords['en-US'], timeNotPublishedReason: 'The official schedule does not publish a release time for this event, so no time is shown here. This is not a read failure on our side.', editedTime: 'Edited', webBackfillTime: 'found online', webBackfillTimeDomain: 'found online · {domain}',
              releaseOrdinal: 'Release {index}',
              editTime: { label: 'Release time (editable)', save: 'Save', cancel: 'Cancel', restore: 'Restore published/convention', saved: 'Your time has been saved.', rejected: 'Not saved: the time or date is not valid.', ambiguous: 'That instant occurs twice in this timezone (daylight saving). Pick another.', hint: 'An edit stores your date and time and overrides the published and convention values.' },
              /* Manual backfill (user, 2026-12-10): one lookup per row, "check all three" at the top of the drawer, "fill today's gaps" on the calendar page. */
              backfill: {
                queryTime: 'Ask the ox to look up the release time',
                queryConsensus: 'Ask the ox to look up the market expectation',
                queryOfficial: 'Ask the ox to look up the official page',
                queryAll: 'Ask the ox to check all three',
                queued: 'Queued',
                done: 'Found · {domain}',
                doneWithoutDomain: 'Found',
                missed: 'Not found',
                consensusKept: 'Queued · shown alongside the existing value once found',
                allResult: 'Queued {count}',
                todayAction: 'Fill today’s gaps',
                todayResult: 'Queued {count}',
                todayEmpty: 'Nothing missing today',
                gapRow: '{count} events today still have no consensus',
                gapRowAction: 'Look up',
                gapRowAria: '{count} events today still have no consensus; open the day list',
              },
              /* Screen-reader names for the row-end icon trigger (keys only; sentences live here). */
              interpretation: {
                generateAria: 'Generate the AI read for this event',
                retryAria: 'Generate the AI read for this event again'
              },
              /* The manual-value cell (prototype 12f5364): save/cancel reuse `editTime.save` / `.cancel` above. */
              valueEdit: {
                editAria: 'Edit {field}',
                inputAria: '{field}, manually entered',
                clear: 'Clear the manual value and go back to the source value',
                saving: 'Saving',
                saved: 'Saved',
                failed: 'Saving failed; the value was not changed. Try again.',
                manual: 'Manual',
                /* Web backfill (user 2026-12-07): the figure is not official; say where it came from. */
                webBackfill: 'Web backfill · {domain}',
                webConsensus: 'Web consensus · {domain}',
                webConsensusConflict: 'Sources disagree',
                webConsensusAlternate: '{value} · {domain}',
                empty: 'Cannot be empty; to remove the manual value, choose Clear',
                format: 'Numbers only, an optional minus sign and decimal point, e.g. -0.4',
                unit: 'Numbers only; no % or units',
                decimals: 'Up to three decimal places',
                unavailable: 'This row has no indicator code or period yet, so it cannot be filled in'
              } },
            sources: { federalReserve: 'Federal Reserve Board (Fed)', bea: 'Bureau of Economic Analysis (BEA)', blsManualIcs: 'Bureau of Labor Statistics (BLS, manual ICS)', blsAutomaticSchedule: 'Bureau of Labor Statistics (BLS, automatic annual schedule)' },
            sourceMarkers: { federalReserve: 'Fed', bea: 'BEA', blsManualIcs: 'BLS', blsAutomaticSchedule: 'BLS' },
            periods: { officialNotPublished: 'Official period not published' },
            caveats: { 'official-value-revised': 'Revised', 'official-time-not-published': 'Official release time has not been published.', 'official-timezone-not-published': 'Official release timezone has not been published.', 'official-period-not-published-in-ics': 'The BLS ICS does not provide a measurement period.', 'manual-ics-import': 'This BLS schedule was imported from a local ICS file.', 'bls-python-schedule': 'This BLS schedule was synchronized by local Python requests.' },
            moreEvents: '+{count} more',
            dayEvents: { title: 'Events on {date}', listLabel: 'All events for this day', close: 'Close', moreAriaLabel: '+{count} events' },
            manualImport: {
              action: 'Import BLS ICS',
              title: 'Import BLS ICS schedule',
              filename: 'File',
              actions: { confirm: 'Import to calendar', cancel: 'Cancel', close: 'Close' },
              status: { importing: 'Importing local ICS file…' },
              counts: { totalEvents: 'BLS calendar events', supportedReleaseGroups: 'Supported release groups', generatedEvents: 'Generated calendar events', unsupportedEvents: 'Unsupported events', insertedCount: 'Inserted schedules', rescheduledCount: 'Rescheduled events', unchangedCount: 'Unchanged schedules' },
              results: { imported: 'BLS schedule imported into the calendar.', unchanged: 'This BLS schedule matches the current calendar.' },
              failures: { 'invalid-file': 'Select a complete BLS ICS file.', 'unsupported-calendar': 'This ICS file is not a supported BLS release calendar.', 'no-supported-events': 'This BLS ICS file contains no currently supported release schedules.', 'persistence-failed': 'The BLS schedule could not be saved. Please try again.' }
            },
            blsRefresh: {
              action: 'Refresh BLS data',
              title: 'Refresh BLS release data',
              confirmation: 'This requests official BLS data and updates the matching complete release family: CPI and Core CPI, or Nonfarm Payrolls, Unemployment Rate, and Average Hourly Earnings.',
              confirm: 'Refresh', cancel: 'Cancel', pending: 'Refreshing BLS data…',
              blocked: 'Refreshing is unavailable: the official site rejects this network; the recovery time is unknown.',
              reasonCodeAria: 'Reason code',
              updated: 'BLS data for the matching complete release family was refreshed.', unchanged: 'BLS data for the matching complete release family is already current.', unavailable: 'Official BLS data is unavailable for the matching complete release family. No values were saved.'
            },
            recordTimes: {
              createdAt: 'Created',
              actualDetectedAt: 'Actual value received'
            },
            fomcRefresh: {
              publishedAt: 'Official publication time', retained: 'Refresh failed; showing previous official value',
              action: 'Fetch official value',
              confirm: 'Fetch', cancel: 'Cancel',
              confirmation: 'This requests the official Fed FOMC decision and updates verified values for this event.',
              pending: 'Fetching official Fed value…',
              updated: 'Official Fed value was fetched.', unchanged: 'Official Fed value is already current.', unavailable: 'Official Fed value is unavailable. No values were saved.'
            }
          },
          drawer: {
            title: 'Activate Crypto Agent',
            subtitle: 'This is a static source preset. It does not save or start collection.',
            tiers: { required: 'Required', recommended: 'Recommended', optional: 'Optional' },
            sources: {
              'fear-greed': { name: 'Fear & Greed Index', description: 'Market risk appetite and crowding.' },
              'spot-momentum': { name: 'Spot market momentum', description: 'BTC / ETH spot trend and trading context.' },
              'funding-rate': { name: 'Perpetual funding rate', description: 'Derivatives leverage and crowding.' },
              'macro-calendar': { name: 'Macro calendar (CPI / NFP / FOMC)', description: 'Macro event windows and repricing risk.' },
              'stablecoin-defi': { name: 'Stablecoins & DeFi', description: 'On-chain liquidity and capital context.' },
              'regulation-exchange': { name: 'Regulation & exchanges', description: 'Regulatory, announcement, and infrastructure status.' },
              'industry-news': { name: 'Industry news', description: 'Industry narratives and context.' }
            },
            detailTitle: 'Selected source',
            detailFallback: 'No source selected',
            sourceListTitle: 'Static intelligence sources',
            sourceListStatus: '7 / 7 preset',
            sourceDetails: {
              'fear-greed': { scope: 'Risk appetite / market crowding', adapter: 'Metric REST', endpoint: 'Static preview', cadence: 'Every 10 min' },
              'spot-momentum': { scope: 'BTC / ETH spot trend', adapter: 'Market feed', endpoint: 'Static preview', cadence: 'Every 5 min' },
              'funding-rate': { scope: 'Derivatives crowding', adapter: 'Derivatives feed', endpoint: 'Static preview', cadence: 'Every 5 min' },
              'macro-calendar': { scope: 'CPI / NFP / FOMC', adapter: 'Calendar feed', endpoint: 'Static preview', cadence: 'Daily' },
              'stablecoin-defi': { scope: 'On-chain liquidity', adapter: 'On-chain feed', endpoint: 'Static preview', cadence: 'Hourly' },
              'regulation-exchange': { scope: 'Announcements and infrastructure status', adapter: 'Event feed', endpoint: 'Static preview', cadence: 'Every 15 min' },
              'industry-news': { scope: 'Industry narrative and context', adapter: 'News feed', endpoint: 'Static preview', cadence: 'Hourly' }
            },
            detailFields: { scope: 'Scope', adapter: 'Adapter', endpoint: 'Connection', cadence: 'Cadence', status: 'Static preview: no save, test, or collection is performed.' },
            unverified: 'Not enabled',
            activate: 'Prewarm and activate'
          }
        },
        views: {
          overview: 'Overview',
          timeline: 'Timeline',
          sentiment: 'Sentiment'
        },
        filtersPanel: {
          timeRange: 'Time range',
          sourceGroup: 'Source group',
          scope: 'Relevance scope',
          symbol: 'Symbol',
          symbolPlaceholder: 'BTC',
          horizon: 'Sentiment horizon',
          includeBackfill: 'Show historical backfill',
          layer: 'Intelligence layer',
          direction: 'Impact direction',
          eventFamily: 'Event family',
          sourceReliability: 'Source reliability',
          timeRanges: {
            '24h': '24 hours',
            '7d': '7 days',
            '30d': '30 days'
          },
          sourceGroups: {
            all: 'All sources',
            exchange: 'Exchange',
            regulator: 'Regulator',
            media: 'Media',
            social: 'Social'
          },
          scopes: {
            both: 'Exposure + Watchlist',
            'active-exposure': 'Exposure Only',
            watchlist: 'Watchlist Only',
            all: 'All Relevant'
          },
          horizons: {
            '15m': '15 minutes',
            '1h': '1 hour',
            '4h': '4 hours',
            '24h': '24 hours'
          },
          layers: {
            all: 'All layers',
            macro: 'Macro',
            industry: 'Industry',
            asset: 'Asset',
            exchange: 'Exchange',
            project: 'Project',
            infrastructure: 'Infrastructure'
          },
          directions: {
            all: 'All directions',
            bullish: 'Bullish',
            bearish: 'Bearish',
            neutral: 'Neutral',
            mixed: 'Mixed'
          },
          eventFamilies: {
            all: 'All events',
            'text-event': 'Text event',
            'metric-event': 'Metric event',
            mixed: 'Mixed event'
          },
          reliabilities: {
            all: 'All reliability',
            official: 'Official',
            'exchange-api': 'Exchange API',
            aggregator: 'Aggregator',
            'page-extract': 'Page extract',
            community: 'Community'
          }
        },
        overview: {
          highImpact: 'High-impact events',
          sentimentSummary: 'Sentiment summary',
          alertChanges: 'Alert-relevant changes',
          sourceFreshness: 'Source last updated',
          empty: 'No data yet',
          columns: {
            title: 'Event',
            source: 'Source',
            alertStatus: 'Alert status'
          }
        },
        console: {
          statusStrip: {
            matchingEvents: 'Matching events',
            effectiveSignals: 'Effective signals',
            liveSources: 'Live sources',
            needsAttention: 'Needs attention',
            filterSummary: 'Active filters',
            fearGreed: 'Fear & Greed',
            fearGreedNotCollected: 'Not collected',
            emptyHint: {
              'no-sources-enabled': 'No runnable intelligence sources are enabled. Open source settings to enable collection.',
              'enabled-never-run': 'Sources are enabled but waiting for the first collection run.',
              'source-failed': 'Recent collection failed. Open runtime status to inspect failed sources.',
              'filters-too-narrow': 'Current filters are too narrow and hide available events. Clear filters.',
              'no-sentiment-signal': 'Events exist but no calculable sentiment signals were formed. Open the timeline.',
              'no-recent-events': 'No events match the current time range.'
            },
            filterTokens: {
              timeRange: { '24h': '24h', '7d': '7d', '30d': '30d', all: 'All time' },
              sourceGroup: { all: 'All sources', exchange: 'Exchange', regulator: 'Regulator', media: 'Media', social: 'Social' },
              scope: { all: 'All relevant', both: 'Positions + watchlist', 'active-exposure': 'Positions only', watchlist: 'Watchlist only' },
              layer: {
                all: 'All layers',
                macro: 'Macro',
                industry: 'Industry',
                asset: 'Asset',
                exchange: 'Exchange',
                project: 'Project',
                infrastructure: 'Infrastructure'
              },
              direction: { all: 'All directions', bullish: 'Bullish', bearish: 'Bearish', neutral: 'Neutral', mixed: 'Mixed' },
              horizon: { '15m': '15m', '1h': '1h', '4h': '4h', '24h': '24h' },
              symbol: {},
              eventFamily: { 'text-event': 'Text events', 'metric-event': 'Metric events', mixed: 'Mixed events' },
              sourceReliability: {
                official: 'Official',
                'exchange-api': 'Exchange API',
                aggregator: 'Aggregator',
                'page-extract': 'Page extract',
                community: 'Community'
              }
            }
          },
          layerDesk: {
            title: 'Three-layer desk',
            collectionState: 'Collection state',
            latestEvent: 'Latest event',
            noRecentEvent: 'No recent event',
            lastSuccess: 'Last success',
            readiness: 'Coverage',
            readinessCounts: { live: 'Live', fixtureReady: 'Fixture', planned: 'Planned' },
            plannedCoverage: 'Planned coverage',
            fixtureCoverage: 'Fixture coverage',
            fearGreedTitle: 'Fear & Greed Index',
            fearGreedNotCollected: 'Not collected',
            collectionStates: {
              healthy: 'Healthy',
              degraded: 'Partially available',
              failed: 'Failed',
              pending: 'Pending',
              paused: 'Paused',
              'none-enabled': 'Not enabled'
            },
            readinessLabels: {
              live: 'Live',
              'fixture-ready': 'Fixture-ready',
              planned: 'Planned'
            }
          },
          recentEvents: {
            title: 'Recent effective events',
            empty: 'No events to show right now.',
            columns: {
              event: 'Event',
              layer: 'Layer',
              direction: 'Direction',
              source: 'Source',
              time: 'Time'
            }
          },
          sourceCoverage: {
            title: 'Source coverage',
            v2Required: 'V2',
            columns: {
              source: 'Source',
              layer: 'Layer',
              state: 'State',
              items: 'Events',
              impacts: 'Impacts'
            },
            productionStates: {
              fresh: 'Fresh',
              stale: 'Stale',
              pending: 'Pending',
              failed: 'Failed',
              disabled: 'Disabled',
              'fixture-only': 'Fixture-only',
              planned: 'Planned'
            },
            readinessLabels: {
              live: 'Live',
              'fixture-ready': 'Fixture-ready',
              planned: 'Planned'
            }
          },
          fearGreedBuckets: {
            'extreme-fear': 'Extreme fear',
            fear: 'Fear',
            neutral: 'Neutral',
            greed: 'Greed',
            'extreme-greed': 'Extreme greed'
          },
          fearGreedInterpretation: {
            'extreme-fear': 'Risk appetite is weak. Can imply capitulation, but not an automatic long signal.',
            fear: 'Defensive mood. Risk assets may need stronger catalysts.',
            neutral: 'No strong crowding signal from this index.',
            greed: 'Risk appetite is elevated. Watch crowding and leverage.',
            'extreme-greed': 'Crowding risk is high. Treat as mixed or correction-risk input.'
          },
          attentionKinds: {
            'source-failed': 'Source collection failed',
            'source-pending': 'Source pending first run',
            'credential-missing': 'Missing API credential',
            'planned-source-visible': 'Planned source (roadmap only)',
            'fixture-ready-source-visible': 'Fixture-ready source (not production data)'
          },
          filterTokens: {
            timeRange: { '24h': '24h', '7d': '7d', '30d': '30d', all: 'All time' },
            sourceGroup: { all: 'All sources', exchange: 'Exchange', regulator: 'Regulator', media: 'Media', social: 'Social' },
            scope: { all: 'All relevant', both: 'Positions + watchlist', 'active-exposure': 'Positions only', watchlist: 'Watchlist only' },
            layer: {
              all: 'All layers',
              macro: 'Macro',
              industry: 'Industry',
              asset: 'Asset',
              exchange: 'Exchange',
              project: 'Project',
              infrastructure: 'Infrastructure'
            },
            direction: { all: 'All directions', bullish: 'Bullish', bearish: 'Bearish', neutral: 'Neutral', mixed: 'Mixed' },
            horizon: { '15m': '15m', '1h': '1h', '4h': '4h', '24h': '24h' },
            symbol: {},
            eventFamily: { 'text-event': 'Text events', 'metric-event': 'Metric events', mixed: 'Mixed events' },
            sourceReliability: {
              official: 'Official',
              'exchange-api': 'Exchange API',
              aggregator: 'Aggregator',
              'page-extract': 'Page extract',
              community: 'Community'
            }
          }
        },
        detailContext: {
          contextTitle: 'Workspace context',
          filterSummary: 'Active filters',
          matchingEvents: 'Matching events',
          effectiveSignals: 'Effective signals',
          latestSuccess: 'Latest successful collection',
          needsAttention: 'Needs attention',
          plannedCoverage: 'Planned capabilities',
          fearGreed: 'Fear & Greed Index',
          fearGreedScore: 'Index score',
          fearGreedClassification: 'Classification',
          fearGreedUpdatedAt: 'Updated at',
          fearGreedSource: 'Source',
          fearGreedReadiness: 'Readiness',
          fearGreedCollectionState: 'Collection state',
          fearGreedNotCollected: 'Not collected',
          fearGreedIncludedInAggregate: 'Included in aggregate',
          fearGreedIncluded: 'Included',
          fearGreedExcluded: 'Not included',
          fearGreedStateLabels: {
            live: 'Collected',
            pending: 'Collection pending',
            failed: 'Collection failed',
            'not-collected': 'Not collected'
          },
          fearGreedReadinessLabels: {
            live: 'Live',
            'fixture-ready': 'Fixture-ready',
            planned: 'Planned'
          },
          actions: {
            clearFilters: 'Clear filters',
            openRuntime: 'Runtime status',
            openTimeline: 'Open timeline',
            openSettings: 'Source settings'
          }
        },
        timelineView: {
          empty: 'No timeline events yet.',
          retryAssessment: 'Retry',
          columns: {
            event: 'Event',
            source: 'Source',
            eventType: 'Type',
            publishedAt: 'Published',
            detectedAt: 'Detected',
            symbols: 'Symbols',
            assessmentStatus: 'Assessment',
            alertStatus: 'Alert status',
            layer: 'Layer',
            direction: 'Direction',
            confidence: 'Confidence',
            impactScope: 'Impact scope',
            revision: 'Updated',
            noSymbols: 'Market-wide'
          }
        },
        sentimentView: {
          empty: 'No sentiment aggregates yet.',
          columns: {
            scope: 'Scope',
            horizon: 'Horizon',
            score: 'Score',
            label: 'Label',
            signals: 'Signals',
            layerBreakdown: 'Layer contribution'
          }
        },
        detailPanel: {
          empty: 'Select a row to view details.',
          sources: 'Sources',
          latestRevision: 'Latest revision',
          latestAssessment: 'Latest assessment',
          rawEvidence: 'Raw evidence',
          sentimentScope: 'Sentiment scope',
          sentimentScore: 'Sentiment score',
          supportingEvents: 'Supporting events',
          translationStatus: 'Translation status',
          translatedAt: 'Translated at',
          retryTranslation: 'Retry translation',
          impacts: 'Impact assessment',
          metricEvent: 'Metric event',
          transmissionLogic: 'Transmission logic',
          evidence: 'Evidence',
          forecastMissing: 'Forecast missing; compared against previous value',
          forecast: 'Forecast',
          previous: 'Previous',
          surprise: 'Surprise',
          confidence: 'Confidence',
          magnitude: 'Magnitude',
          expected: 'Expected',
          clusters: 'clusters',
          items: 'items',
          supportingEvidence: 'Supporting evidence',
          impactRules: 'Impact rules',
          omittedSupportingItems: '{count} more items not shown'
        },
        translation: {
          translated: 'Translated',
          original: 'Original',
          statuses: {
            translated: 'Translated',
            pending: 'Pending',
            failed: 'Failed',
            stale: 'Stale',
            'not-required': 'Not required'
          }
        },
        operations: {
          open: 'Runtime status',
          title: 'Collection runtime status',
          close: 'Close',
          empty: 'No source runtime data yet.',
          lastSuccess: 'Last success',
          lastFailure: 'Last failure',
          failures: 'Consecutive failures',
          runtimeStatuses: {
            healthy: 'Healthy',
            degraded: 'Partially available',
            failed: 'Failed',
            paused: 'Paused',
            pending: 'Pending collection'
          }
        },
        display: {
          eventTypes: {
            news: 'News',
            announcement: 'Announcement',
            incident: 'Incident',
            maintenance: 'Maintenance',
            regulation: 'Regulation',
            macro: 'Macro',
            'exchange-status': 'Exchange status',
            'system-status': 'System status',
            'exchange-announcement': 'Exchange announcement',
            blog: 'Blog'
          },
          aggregateLabels: {
            positive: 'Positive',
            negative: 'Negative',
            neutral: 'Neutral',
            mixed: 'Mixed'
          },
          scopeTypes: {
            'market-wide': 'Market-wide',
            'risk-assets': 'Risk assets',
            'crypto-market': 'Crypto market',
            sector: 'Sector',
            symbol: 'Symbol',
            watchlist: 'Watchlist',
            'active-position': 'Active position',
            exchange: 'Exchange'
          },
          layers: {
            macro: 'Macro',
            industry: 'Industry',
            asset: 'Asset',
            exchange: 'Exchange',
            project: 'Project',
            infrastructure: 'Infrastructure'
          },
          directions: {
            bullish: 'Bullish',
            bearish: 'Bearish',
            neutral: 'Neutral',
            mixed: 'Mixed'
          },
          reliabilities: {
            official: 'Official',
            'exchange-api': 'Exchange API',
            aggregator: 'Aggregator',
            'page-extract': 'Page extract',
            community: 'Community'
          },
          eventFamilies: {
            'text-event': 'Text',
            'metric-event': 'Metric',
            mixed: 'Mixed'
          }
        },
        filters: {
          both: 'Exposure + Watchlist',
          'active-exposure': 'Exposure Only',
          watchlist: 'Watchlist Only',
          all: 'All Relevant'
        },
        columns: {
          time: 'Time',
          title: 'Event',
          relevance: 'Relevance',
          alertStatus: 'Alert Status'
        },
        enums: {
          relevance: {
            'active-futures-position': 'Futures position',
            'active-spot-exposure': 'Spot exposure',
            watchlist: 'Watchlist',
            'position-and-watchlist': 'Exposure + watchlist',
            'market-wide-critical': 'Market-wide critical',
            'related-sector': 'Related sector',
            irrelevant: 'Irrelevant'
          },
          alertStatus: {
            none: 'Not evaluated',
            suppressed: 'Suppressed',
            'timeline-only': 'Timeline only',
            notify: 'Notified'
          },
          assessmentStatus: {
            pending: 'Not evaluated',
            queued: 'Queued for assessment',
            evaluating: 'Assessing',
            evaluated: 'Evaluated',
            failed: 'Assessment failed',
            'model-not-ready': 'Model not ready'
          }
        },
        sourceHealth: {
          collectionGap: 'Collection gap',
          supportsHistoricalBackfill: 'Historical backfill supported'
        }
      }
    },
    settings: {
macroCalendar: macroCalendarText['en-US'],
intelligenceSources: intelligenceSourcesText['en-US']
    }
  }
} as const

export type ProductText = typeof productText
export type IntelligencePageText = ProductText[keyof ProductText]['pages']['intelligence']
export type IntelligenceSourcesText = ProductText[keyof ProductText]['settings']['intelligenceSources']
