/* 只搬位置，不改句子：本条文案归这个文件独占，改之前先看清它属于哪条线。 */
import { releaseTimeWords } from '../releaseTimeWords'

export const dailyBriefingText = {
  'zh-CN': {
    entry: '今日简报', title: '每日简报',
    /** 海报抬头（用户 2026-12-04 20:08）：带上来源名，中文按原样不带两侧空格。页面标题与通知标题都不用这一句。 */
    posterTitle: '观潮·每日简报', help: { generation: '生成说明', progress: '进度说明' }, close: '关闭', backToDashboard: '返回看板', generateNow: '立即生成', generating: '正在生成今天的日报…', generatingShort: '正在生成', regenerateInPanel: '在下方面板里重新生成', headerGenerate: '生成或重新生成今天的日报', headerGenerateTarget: '生成或重新生成本期日报（{date}）',
    // 期模型之后，顶部这一颗是"现在就按某一期跑一次"，不再兼着"重新生成整天那一条"。
    manualGenerate: '手动生成', manualGenerateTarget: '手动生成本期日报（{date}）', exportImage: '导出图片', exportingImage: '正在导出…', exported: '已导出', exportFailed: '导出失败', generateHint: '正在生成，完成后这一页会自己更新，不用刷新。', regenerate: '重新生成', previousUnderRegenerate: '上一版 · 正在重新生成', regenerateToday: '重新生成今天的日报', generateToday: '立即生成今天的日报', regenerating: '正在重新生成…', regenerateFailed: '重新生成失败', staleUnderFailure: '下面是上一次生成的版本。', loading: '正在读取日报…', unavailable: '日报暂不可用', retry: '重试',
    /** 手动发起的那一次，按钮说的是「这一次跑哪一期」；「重新生成」只留给重跑当前版。 */
    manualRunning: '正在生成 {date} {time} {language}',
    // 升级没跑完时读者看到的就是这一句与一个按钮；它是状态，不是说明，所以一直在明面上。
    migration: { incomplete: '日报数据升级未完成，现在用的是旧数据。其余功能正常，升级完成后新功能会自动可用。', retry: '重试升级', retrying: '正在重试…' },
    /** 设置里的时区读不到时，窗口按系统时区算；说清为什么会和设定不同。 */
    timeZoneFromSystem: '设置里的时区读不到，这份日报的窗口按系统时区计算。',
    window: '过去 24 小时（至 {time}）', edition: '版次 {time}', metaCutoff: '统计截止 {time}（{zone}）', 
    periodScheduled: '期 {time}（定期）', periodManual: '期 {time}（手动）', readings: '{available} 项', readingsUnit: '项', readingsAllMissing: '四项数据都读不到', denseDay: '今日信息较多',
    noValue: '—',
    // 与「本版没采集」分开：那是我们没做，这是我们这次没拿到——读者据此决定等不等下一次。
    // 纳指走永续代理的那些天，点位不是纳指自己的——不标出来，读者会把 QQQ 的点位当纳指用。
    perpetualContract: '永续合约', indexProxy: '（QQQ 永续代理）',
    // 持仓块那个 $ 金额的名字：与卡片名同一事实、同一种说法（A0.11）。
    leverageOpenInterest: '未平仓合约名义额',
    sections: { news: '过去 24 小时要闻', macro: '过去 24 小时事件', data: '过去 24 小时数据', conclusion: '结论', basis: '依据', next: '接下来 7 日关注', limits: '数据缺口与限制', leverage: '持仓与费率', policyPath: '利率路径',  policyRange: '政策区间', rangeUnavailable: '区间未收录',
      // The card says what the dial is, not which section it belongs to: the section is already titled.
      policyProbability: '利率概率',
      // Two headings with meaning: "资金" covers flows and the stablecoin stock, so it is not "流向";
      // and the other line is prices and sentiment together, which is what the five cells are.
      markets: '行情与情绪' },
    /** 「行情与情绪」段标题行尾那颗 ⓘ：两件读者自己会算、算完会对不上而发问的事。 */
    marketsNote: '变化均相对上一交易日收盘。实际 10Y 与通胀补偿取自不同观测日，两者相加不等于 10Y。',
    marketsPercentileNote: '高位/低位按这一行自己序列的近 20 个采样日分位：≥95% 记高位、≤5% 记低位，不足 20 个不出标记。利率、指数、美元与黄金按交易日取样，加密与资金费率按 UTC 日取样。',
    newsFocus: '重点', newsOriginal: '原文',
    newsCount: '{count} 条',
    labelSeparator: '：',
    citationSources: { macroCalendar: '宏观日历', news: '新闻', analysis: '分析证据' },
    countries: { US: '美国', EU: '欧元区', EZ: '欧元区', DE: '德国', FR: '法国', GB: '英国', JP: '日本', CN: '中国' },
    policyOutcomes: { 'no-change': '维持利率', 'hike-25': '加息 25bp', 'hike-50-plus': '加息 50bp+', 'cut-25': '降息 25bp', 'cut-50-plus': '降息 50bp+' },
    // Which meeting these odds belong to, and how far away it is. Without the month a reader cannot
    // tell 12 月 from 3 月, and the sheet pairs the move with the countdown on one line.
    policyOutcomeLead: '{month} 月{outcome}',
    policyDaysAway: '{days} 天',
    // The card's heading names what the number is: a bare "BTC" over a big percentage says nothing about
    // whether the percentage is open interest or a price move.
    positioningChange: '{asset} · 未平仓合约名义额',
    positioningFee: '费率',
    positioningOpenInterest: '持仓', positioningOpenInterestLabel: '未平仓合约',
    comparison: { label: '较上一版 变化', sameDirection: '维持 {direction}', directionChanged: '方向由 {from} 转为 {to}', funding: '资金费率 BTC {value}', stablecoin: '稳定币 {value}', etf: '美国比特币现货基金 {value}', newMacro: '新增 {count} 条宏观事件' },
    groups: { market: '行情', funds: '资金', sentiment: '情绪' },
    tiers: { must: '重点', support: '补充', reference: '参考' },
    states: { available: '', stale: '陈旧', unavailable: '不可用', 'source-disabled': '未启用' },
    // 分享卡只回答一件事：这个数是哪个时点的。五种口径各不相同，所以逐条写出来，
    // 不合并成一个读者没见过的词；没有依据时干脆不标，不拿一句话去凑。
    // 只有数据不是名字所承诺的口径时才写一句；24 小时的涨跌本来就有下面的时刻在说。
    staleBasis: { lastClose: '最近一次收盘', seriesLevel: '最新水平（当天没有 24 小时涨跌）', published: '上一交易日的官方收盘' },
    reasons: { 'not-collected': '未采集', 'query-failed': '读取失败', 'capital-gate': '随资金面数据不可用', 'etf-unavailable': 'ETF 数据不可用' },
    changeReasons: { 'no-baseline': '无基线', 'insufficient-window': '窗口不足' },
    // 变化对比的基准：滚动 24 小时写作 1d，交易日取上一收盘，发布型取上次发布。
    changeWindows: { '24h': '24h', '1d': '1d', daily: '1d', '7d': '7d', '30d': '30d', latest: '', 'trading-day': '较上一交易日收盘', 'publication-day': '较上次发布' },
    changeBaselineSpan: '（{from} → {to}）',
    units: { points: '点' },
    rowTotal: '总量 {value}',
    // The window's travel. A small word beside the number, never coloured: amplitude is volatility,
    // not direction, and the level/value colour rule has no entry for it.
    amplitude: '振幅 {value}',
    // 10Y 那一格名称后面的小字：价差来自利率契约自己的序列，这里只负责把数摆到名称边。
    rowSpreadTo2y: '较 2Y {value}bp',
    rowPercentileHigh: '高位',
    rowPercentileLow: '低位',
    /**
     * 今天开不开市（用户 2026-11-28）：页头一句话，不进数据区。三种日型各自一句；
     * 名字是源给的英文原名、不翻译，所以名字只做占位符，绝不进一张节日名表（新节日会立刻缺名）。
     */
    session: {
      closed: '今日美股休市',
      cryptoOpen: '加密照常交易',
      earlyClose: '今日美股半日市 · 提前收盘',
      earlyCloseAt: '美东时间 {time} 收盘',
      // 与日历页同一个词（`calendar.holiday.lateOpen` 写「美股开市延后」），不另造一种说法。
      lateOpen: '今日美股开市延后',
      /** 名字的包装：三种日型共用一条，名字由源给、原样不译。 */
      namePart: '（{name}）',
      /** 周末不是节日：这个词由文案表给，数据里只留 `weekend: true`。 */
      weekendWord: '周末',
      /** 非交易日的半句：读者看到的「纳指 −0.08%」到底是哪一天的收盘。 */
      readingsDate: '美股取 {date} 收盘'
    },
    rowCurrent: '当前 {value}',
    rows: { fearGreed: '恐惧贪婪', fundingBtc: '资金费率 BTC', fundingEth: '资金费率 ETH', stablecoin: '稳定币', etfBtc: '美国比特币现货基金', etfEth: '美国以太坊现货基金', btc: 'BTC', eth: 'ETH', index: '纳指', dxy: '美元', dxySynthetic: '美元（合成）', gold: '黄金', us10y: '美债 10Y 名义收益率', us10yReal: '实际 10Y', breakeven: '通胀补偿' },
    empty: { news: '今天没有方向明确的舆情', next: '未来 7 天没有高影响事件', conclusion: '还没有已发布结论' },
    newsEmptyCodes: { 'no-directional-news': '今天没有方向明确的舆情', 'news-unavailable': '舆情暂不可用', 'news-source-disabled': '舆情来源未启用' },
    /** 「读不到」那句的前缀：正文与限制清单共用，原因句在后。 */
    macroUnreadable: '暂时读不到：',
    macroWebValue: '（网页）',
    macroEmptyCodes: { 'calendar-unavailable': '日历自动同步已停止，简报里的日历内容来自上次成功同步', 'calendar-source-disabled': '日历来源未启用', 'calendar-stale': '日历数据已过期（最后成功采集在 {hours} 小时前）', 'calendar-not-collected': '日历还没有成功采集过', 'calendar-collect-failed': '最近一次日历采集失败', 'calendar-write-failed': '日历数据已经采到，但没能写入本地库', 'calendar-catch-up-failed': '这次补采没有成功', 'calendar-catch-up-timeout': '补采没有在限定时间内完成', 'calendar-catch-up-unknown': '补采结果未知（已排上）' },
    /**
     * 「未来 7 天」这一栏的两段话：主句说**我们判不出**（不是「没有」——「没有」是替来源下断言），
     * 小标题给我们自己的一级排期（真排期、有日期、有依据）。
     *
     * 理由在 R44 之后变了：不再「来源没给重要性」，而是**这些事件我们还没分级**（档由我们自己的
     * 身份→族→档表判，未分级就是还没判过）。用词是「分级」不是「定档」——行上的值就叫「未分级」，
     * 同一屏还有「日历时间：待定」，说「定档」会被读成日期没定（Chief 2026-11-24 拍）。
     *
     * 什么时候出这句、什么时候出「没有高影响事件」那两句，判据在服务侧
     * （`dailyBriefingEmptyCodes.nextEmptyCode`）：周里有事件且一条已分级的都没有才是这句；
     * 周里零事件仍走「没有高影响事件」。
     *
     * 硬约束：**不许把一级排期写成「高影响事件」**——前者是我们的一级清单，后者是分级判出来的。
     */
    nextImportanceUnknown: { sentence: '未来 7 天：高影响事件无法判定（这些事件我们还没分级）', scheduleTitle: '一级指标排期' },
    /**
     * 过去 24 小时那段（产品 2026-11-14 定）：**先报总数与构成**，再说明细。
     * 总数取自读完之后的全部行，明细按类型配比 2/1/1、合计最多 3；`others` = 总数 − 明细，永远这么算。
     * 一条都没有时只说「没有已收录的发布」，「已收录」三个字不能省。
     */
    pastWindow: {
      /**
       * 表头只写**短句**（用户 2026-11-14 第三次重申：正文只留字段名与值，解释进 ⓘ）：
       * `过去 24 小时 · 3 条`。构成明细单独一个键、只进 ⓘ，不再拼成一句长句塞正文。
       */
      header: '过去 24 小时 · {count} 条',
      composition: '经济指标 {indicators} · 央行与讲话 {centralBank} · 金融事件 {financial}',
      /**
       * **只给「导出文本 / 分享海报」用**（那一面是一句话的成文，不是界面正文）。
       * 界面正文只用上面 `header` + `composition`（构成进 ⓘ）——两处**不许混用**：
       * 正文里出现这句长句就是违规（用户 2026-11-14 第三次重申）。
       */
      counts: '过去 24 小时：共 {total} 条发布（经济指标 {indicators} · 央行与讲话 {centralBank} · 金融事件 {financial}）',
      others: '另有 {count} 条',
      emptyCollected: '这段时间没有已收录的发布',
      noRelease: '过去 24 小时没有宏观发布',
      noHighImpact: '过去 24 小时没有高影响宏观发布'
    },
    /** 行级小标签：来源没给重要性时写「未提供」，不挑一档顶上去。 */
    importanceUnprovided: '未提供',
    macro: { actual: '实际', consensus: '预期', previous: '前值', noConsensus: '无预期', cancelled: '已取消', timeNotPublished: releaseTimeWords['zh-CN'], surprise: { beat: '超预期', miss: '低于预期', inline: '符合预期', 'consensus-unavailable': '无预期' } },
    /** 这一栏截断时才说（`02` v2.125）：条数是真摆出来的行数，不是候选总数。 */
    conclusion: { invalidation: '什么会推翻它', conditions: '判断前提', counter: '证伪条件', outlook: '前瞻', watch: '观察点', whatWouldChange: '什么会推翻', basisHeld: '依据成立', basisOverturned: '依据被推翻', basisPartlyHeld: '依据部分成立', gaps: '数据缺口', caveats: '数据限制' },
    next: { category: { 'economic-indicator': '数据', 'financial-event': '金融事件', 'central-bank-activity': '央行' }, focus: '重点关注', count: '{count} 个高影响事件 · 按时间排序', importance: { high: '高影响', medium: '中影响', low: '低影响' }, expected: '预期', previous: '前值', noExpected: '预期未收录', soon: '距现在 {days} 天', why: '为什么关注', watchHigher: '高于预期', watchLower: '低于预期', watchInline: '符合预期', watchOther: '其他情形' },
    citations: '证据',
    translated: '译',
    polarity: { bearish: '偏空', bullish: '偏多', mixed: '冲突', neutral: '中性' },
    flow: { in: '净流入', out: '净流出' },
    horizons: { short: '短期', medium: '中期', long: '长期' },
    visuals: { direction: '方向带：左→右为短/中/长周期', etf: 'ETF 最近交易日净流入/流出', scale: '刻度 ±{max}', news: '过去 24 小时舆情极性', next: '未来 7 天高影响事件' },
    languageTabs: { label: '简报语言', 'zh-CN': '中文版', 'en-US': '英文版', missing: '今天还没有{language}。切语言只读已经生成的内容，不会自动开始；要这一版，点下面的按钮。', generateMissing: '生成{language}', missingCurrentPeriod: '本期还没有{language}。', missingHistorical: '这一天还没有{language}。这一版还不支持补生成历史日报。' },
    history: { title: '过去 14 天', loading: '正在读取历史版次…', today: '今天', currentPeriod: '本期', emptyToday: '今天这一期还没有生成；计划 {time}（{zone}）生成。', emptyTodayManual: '本期没有简报。这一期是手动生成的，没有固定时刻。可以现在手动生成一次。', emptyBodyHistorical: '这一天没有留下简报。', emptyBody: '每天 {time}（{zone}）生成。到了时间会自动出，也可以现在手动生成一次。', currentPeriodNotRun: '本期（{date}）还没有生成过。本期在每天 {time}（{zone}）截止。', gapCount: '{count} 缺口', missing: '缺口', missingRun: '未运行', generationFailed: '生成失败', editionLanguages: { zh: '中文版', en: '英文版', both: '中英版' }, deletePeriod: '删除这一版…', 
      emptyTodayMissed: '这一期没有生成（{time} 已经过去）。可以现在手动生成一次。',
        deletePeriodBlocked: '生成中不能删除这一期', rowMenu: '这一期的操作', deleteEditionCurrent: '删除这一版…', deleteEdition: { 'zh-CN': '删除中文版…', 'en-US': '删除英文版…' }, deleteEditionTitle: '删除 {target}？', deleteEditionDescription: '正文和它的会话记录一起删掉，不可撤销；这一期的排期和生成记录不动，明天照常生成。', deleteEditionConfirm: '删除这一版', editionToolsBlocked: '这一版还没有可读的正文，这一组暂时不能按', deleteNoEdition: '这一期没有可删除的版本', deleteTitle: '删除 {date} 的{language}？', deleteDescription: '这会删掉这一版的正文和它的会话记录，不可撤销；这一期的生成记录和运行历史会保留。', deleteConfirm: '删除', deleteCancel: '取消', deletePartial: '{date} 这一期删了一部分，还有 {count} 条没删掉。', deleteUnknownRemaining: '{date} 这一期删了一部分，无法确认还剩几条。', deleteRetry: '重试删除', deleteDone: '已删除 {target}。', deleteNothing: '这一期没有可删除的{language}。', runInterrupted: '上次没跑完', deletedPeriod: '这一期已删除', languageNotPublished: '这次没有这一版', runCatchUp: '补跑', runScheduled: '定时', runManual: '手动', retryOne: '重试', regeneratePeriod: '重新生成这一期', railNotRun: '这一期没有生成过', railFailedReason: '这次没生成出来', missedAtCutoff: '到点时没能生成', failureBadge: '失败', railNoTitle: '打开看正文', openSession: '打开会话', openSessionAria: '打开 {when} 这次生成的会话', sessionNotOpened: '这次没有打开这条会话', dayEmpty: '这一天还没有简报', timePlanned: '计划', timeCutoff: '截止', timeStarted: '{time} 发起', timeActual: '实际', periodCount: '共 {count} 期', windowHoursShort: '{hours}h', windowHoursLong: '{hours} 小时', notRecorded: '未记录', runRetry: '重试', runAutoRetry: '自动重试',  notRunTitle: '这一天还没有生成过', notRunPlanned: '计划生成时刻是每天 {time}（{zone}）。这一天没有版次。', notRunUnknownPlanned: '这一天没有版次，也没有留下生成记录。', backfillBlocked: '这一版还不支持补生成历史日报', backfillAction: '生成这一天', generationWindowOnly: '只能生成最近 3 天（含今天）', noConclusion: '无结论', generated: '生成', readOnly: '历史版次只读', otherLocale: '另有英文版', empty: '还没有历史版次', languages: { 'zh-CN': '中文', 'en-US': '英文' }, attempts: { show: '生成记录', hide: '收起生成记录', expand: '展开', collapse: '收起', title: '生成记录', times: '次', nth: '第 {n} 次', succeeded: '成功', failed: '失败', running: '进行中', cleaned: '那一次已清理', none: '还没有生成记录', unreadable: '生成记录读不到' } },
    // 档位说明由策略表算出来（first / last / count / step 四个参数），不在这里另写一遍数字：
    // 之前“06:00–10:00”那句话就是手写的，表放宽到全天之后它成了一处撒谎的文案。
    generationGridHint: '可选时刻：全天每 {step} 分钟一档（{first}–{last}，共 {count} 档）',
    periodDialog: {
      title: '添加一期', hint: '每一期只写一种语言；同一时刻的中英两版是两期，各占一行。',
      generationTime: '生成时刻', windowHours: '统计窗口', language: '语言', windowValue: '{hours} 小时',
      conflict: '与已有的一期重复：{time} · {window} · {language}。请改其中一项。',
      invalid: '这一期的取值无效，请重新选择。', cancel: '取消', save: '保存', saving: '保存中…'
    },
    manualRunDialog: {
      title: '手动生成一期', cutoff: '截止时刻', now: '现在', nowHint: '截止时刻取你按下生成的那一刻（{zone}）。', cutoffHintLabel: '解释：截止时刻', repeatHintLabel: '解释：重复生成', duplicateHintLabel: '解释：替换已有版次', windowHint: '统计窗口决定这一版覆盖多长时间；12 小时看半天，48 小时看两天。', windowHintLabel: '解释：统计窗口', languageHint: '这一版用哪种语言写。一期可以同时有中文版和英文版，各自一行。', languageHintLabel: '解释：语言',
      date: '日期', dateHintLabel: '解释：日期', dateHint: '这一版归档到哪一天。默认是你现在在的那一天；只能生成最近 3 天（含今天），未来不行。',
      generateTarget: '将生成到 {date} {time}', generateTargetNow: '将生成到 {date}',
      windowHours: '统计窗口', language: '语言', windowValue: '{hours} 小时',
      repeatable: '同一时刻、同一语言只保留一版：再点一次会先问你要不要替换那一版。',
      cutoffInFuture: '截止时刻晚于现在：那一份还没有发生，先换一个已经过去的时刻。', alreadyRunning: '已经有一版在生成，等它跑完再试。', duplicateTitle: '这一版已经有了', duplicateBody: '同一时刻、同一语言已经生成过一版（窗口不同也算同一版）。替换会覆盖它，旧内容不保留。', duplicateReplace: '替换',
      cutoffUnreadable: '这个时刻换算不出来，换一个再试。',
      cancel: '取消', run: '生成', running: '生成中…'
    },
    stateReasons: {
      noBrief: '简报只读取已启用的来源和已发布的结论。打开需要的来源并完成一次采集后，今天的消息、数据和结论会出现在这里。',
      noBriefAt: '还没有生成过日报。生成时间每天 {time}（{zone}）；也可以点「立即生成」马上生成。',
      todayNotRun: '今天这期还没运行，原因未知。可以点「立即生成」补上。',
      unreadable: '这次读取没有完成。可以重试，或先检查看板来源是否已启用。',
      unreadableSince: '这次读取没有完成；上次成功生成于 {moment}。',
      nothingEnabled: '四块数据都没有接通。先检查情报源，再打开今天。',
      documentInvalid: '这一版的文档读不懂：版本或结构与本机不一致，所以没有渲染。可以重新读取；仍然是这个结果，就重新生成这一版。',
      noEditions: '还没有历史版次。'
    },
    settings: {
      periods: {
        timeValue: '每天 {time}',
        windowValue: '最近 {hours} 小时',
        label: '第 {index} 期',
        meta: '每天 {time} 生成 · 截至 {time} 的最近 {hours} 小时 · 主语言 {language}',
        add: '添加一期',
        // 升级后第一屏就是这里：0 条时它要自己说明"为什么空"，而不是让人去找一个已经不在设置页里的入口。
        empty: '还没有设置任何一期',
        emptyHint: '每一期各有自己的生成时间、统计窗口和语言；加一期之后，它会在到点时自动生成。',
        loading: '正在读期配置…',
        loadFailed: '期配置没读出来，重试一次。',
        retryLoad: '再读一次',
        saveFailed: '这一期没存上，再试一次。',
        editRow: '编辑第 {index} 期',
        deleteRow: '删除第 {index} 期',
        deleteTitle: '删除第 {index} 期？',
        deleteBody: '删掉的是这一期的**排期**：明天起不再自动生成。已经生成的日报不受影响，还能看。',
        deleteConfirm: '删除',
        removeFailed: '这一期没删掉，再试一次。',
        // 「自动生成」这一行的值：只说排期注册的三种事实，不写「开/关」（读不到 ≠ 关着）。
        autoLabel: '自动生成',
        autoRegistered: '每天到点自动跑',
        autoNotRegistered: '每天到点不会自动跑，可以手动生成',
        autoUnknown: '未知',
        autoUnknownReason: '排期注册状态没读到，所以这里显示未知；这不等于没有注册。',
        autoRetry: '重试读取排期注册状态',
        language: '生成语言',
        languageFollow: '{language}（跟随界面语言）',
        languageFallback: '{language}（按界面语言显示）',
        languageUnsupported: '你的界面语言是{language}，这份日报用英语呈现。',
        cost: '这一期会写作 {count} 次（主语言 1 次 + 附加语言 {extra} 次），慢一倍。',
        costLabel: '成本说明'
      },
      languageNames: { 'zh-CN': '中文', 'en-US': '英文' }
    },
    emptyGuide: '四块数据都没有接通。先检查情报源，再打开今天。',
    noBriefTitle: '还没有可用的日报',
    noBriefBody: '简报只读取已启用的来源和已发布的结论。先在「配置看板来源」里打开需要的源，等一次采集完成后，今天的消息、数据和结论会出现在这里。',
    unavailableHint: '这次读取没有完成。可以重试，或先检查看板来源是否已启用。',
    configureSources: '配置情报源',
    completeness: { missingVersion: '本期只有一版：另一版没有生成。', missingReadings: '本期缺 {n} 项数据。' },
    copy: '复制日报', copied: '已复制', copyFailed: '复制失败，请重试',
    aiSettings: { open: '日报 AI 设置', title: '日报 AI 设置', notApplied: 'AI 编辑未生成',
      notice: {
        noModel: '模型还没配置，本期只有数据，没有 AI 写的解读。配好模型后重新生成就能补上。',
        failed: '模型这次没写成（{reason}），本期只有数据，没有 AI 写的解读。可以重新生成试一次。',
        quota: '今天的模型调用额度用完了，本期只有数据，没有 AI 写的解读。额度恢复后自动恢复。'
      },
      noticeAction: { configure: '去配置', regenerate: '重新生成' },
      noticeReason: {
        'model-unavailable': '模型不可用', 'model-not-ready': '模型尚未就绪', 'provider-disabled': '模型供应商已停用',
        'missing-api-key': '密钥失效了', 'rate-limited': '请求太频繁被限了', 'editorial-timeout': '等太久没写完',
        'provider-error': '模型服务返回了错误'
      }, failedHint: 'AI 没有通过校验，日报未生成；可以重试或检查 AI 设置。', failure: { 'editorial-disabled': 'AI 编辑已关闭', 'model-unavailable': '默认模型不可用', 'editorial-timeout': 'AI 编辑超时', 'editorial-fallback': 'AI 输出未通过校验', 'invalid-shape': 'AI 输出格式不合规', 'unknown-fact': 'AI 引用了不存在的事实', 'unknown-number': 'AI 写入了事实包外的数字', 'forbidden-content': 'AI 输出包含禁用内容', 'too-long': 'AI 输出超长', 'language-mismatch': 'AI 输出语言不符', 'invalid-output-language': '正文语言与本期不一致', 'model-not-ready': '模型尚未就绪', 'provider-disabled': '模型供应商已停用', 'missing-api-key': '模型供应商缺少 API Key', timeout: 'AI 调用超时', cancelled: 'AI 调用被取消', 'rate-limited': '模型请求被限流', 'provider-error': '模型供应商返回错误', 'invalid-json': 'AI 返回的不是合法 JSON', 'schema-validation-failed': 'AI 输出未通过结构校验', 'invalid-translation': '译文未通过校验', 'agent-turn-output-truncated': 'AI 单轮输出被截断', 'source-failed': '情报源采集失败', 'candidate-overflow': '候选数据超出上限', 'build-failed': '日报生成失败', 'store-failed': '日报保存失败', 'time-invalid': '生成时间无效', 'direction-conflict': 'AI 的结论方向与数据层相反', 'row-set-mismatch': 'AI 改动了本期行集合', 'attempt-not-recorded': '这次运行没能记下自己的尝试记录，已停止', 'run-timeout': '这次运行超时仍未返回，可以重试', 'missing-hidden-reason': '数据被隐去，但没写原因', 'missing-macro-why': '宏观条目缺「为什么重要」', 'invalid-macro-why': '宏观条目的「为什么重要」不合规', 'invalid-conclusion-synthesis': '结论综述未通过校验', 'missing-conclusion-synthesis': '缺结论综述', 'copied-conclusion': '结论照抄了之前的分析', 'missing-conclusion-evidence': '结论缺证据', 'missing-conclusion-divergence': '结论未说明分析转向', 'missing-mechanism': '结论缺机制说明', 'data-only-summary': '结论只是复述数字', 'missing-outlook': '结论缺未来判断', 'repeated-direction': '结论开头重复方向', 'duplicate-statement': '结论有重复句子', 'invalid-number-format': '结论数字写法不合规', 'asset-equality-claim': '把 BTC 与 ETH 说成相同', 'missing-trading-day-date': '交易日数据没交代是哪一天', 'date-out-of-window': '只能生成最近 3 天的简报（含今天）', 'run-interrupted': '应用在这之前被关闭了，这次没写完', 'model-quota-exhausted': '模型账号余额不足，暂时生不出来' }, loading: '正在读取设置…', enabled: '使用 AI 编辑', enabledHint: '默认跟随平台默认模型；关掉只保留事实层。', model: '模型', webSearch: '允许补查缺失结论', webSearchHint: '仅在本地缺少高影响事件结论时搜索；来源/时间写入日报，截止到本期生成时间。', webSearchOff: '日报未授权 WebSearch', webSearchOffHint: '若 Web Search 源已配置，点“去授权”打开日报 AI 设置开启；若未配置，先到 设置 → 网页搜索 → 供应商 配置。', webSearchNeedsSetup: '无法开启：请先在 设置 → 网页搜索 → 供应商 配置并启用搜索源。', webSearchUnsupported: '当前模型不支持 Anthropic 内置搜索；补查将使用平台 Web Search（需已启用搜索源）。网页搜索供应商属于平台设置，请到设置里改。',
        researchMode: '补查方式', researchModePlatform: '平台 Web Search',
        modelServiceNote: '模型服务属于平台设置，请到设置里改。',
        goModelService: '去模型服务', goWebSearchProviders: '去搜索供应商',
        webSearchBannerUnsupported: '当前模型不支持内置搜索，补查将走平台 Web Search',
        webSearchBannerBothDetails: '补查需要已配置并启用的搜索源（设置 → 网页搜索 → 供应商）；当前模型也不支持内置搜索，配置好之后补查将走平台 Web Search。',
        webSearchBannerConfigure: '去配置', webSearchBannerProviders: '去网页搜索供应商', goEnable: '去授权', followDefault: '跟随平台默认模型', modelUnavailable: '当前自选模型不可用会回落默认；默认也不可用时只出事实层。', failed: '保存失败，请重试', loadFailed: '设置没读到，请重试。' },
    limits: {
      expand: '展开问题留痕', retryRead: '重新读取',
      collapse: '收起',
      counts: { blocking: '{count} 阻塞', warning: '{count} 警告', info: '{count} 提示' },
      severity: { blocking: '阻塞', warning: '警告', info: '提示' },
      categories: { data: '数据获取', baseline: '变化基线', backfill: '回补', ai: 'AI 生成', evidence: '证据', system: '系统', timing: '时点' },
      groupCount: '{count} 项',
      groupExample: '例：{text}',
      openGroup: '查看「{label}」的 {count} 项明细',
      drawerTitle: '「{label}」明细（{count} 项）',
      drawerClose: '关闭明细',
      // 左抽屉（期次列表）：把手是唯一能被看见的入口，所以它的读屏名要说清「打开什么」。
      railDrawerOpen: '打开期次列表',
      railDrawerTitle: '期次列表',
      railDrawerClose: '关闭期次列表',
      groupLabels: {
        'row-disabled': '来源未启用', 'row-unavailable': '数据不可用', 'row-stale': '数据陈旧', 'row-no-value': '没有可用数值',
        'etf-no-history': '无可用历史', 'capital-gate': '随资金面数据不可用', 'row-no-percentile': '不参与分位',
        'no-baseline': '变化基线缺失', 'no-baseline-last-release': '变化基线缺失', 'insufficient-window': '比较窗口不足',
        'news-disabled': '新闻来源未启用', 'news-unavailable': '新闻舆情不可用',
        'news-source-silent': '新闻源很久没有新条目', 'news-source-failed': '新闻源采集失败',
        'calendar-disabled': '日历来源未启用', 'calendar-unavailable': '日历不可用',
        // 空窗两档（A 窗口里没有发布 / B 有发布但被重要性筛掉）共用这一个短标签：说的是「这一栏为空」，
        // 不替读者判断是哪一档——具体那句在标题里。
        'macro-quiet': '宏观栏为空',
        'macro-consensus': '预期值未收录', 'macro-actual': '实际值未收录', 'macro-previous': '前值未收录', 'macro-value-conflict': '来源数值冲突',
        'backfill-done': '核心数据回补', 'backfill-generic': '核心数据回补',
        'ai-fallback': '模型回落', 'ai-websearch': 'WebSearch 未授权', 'ai-failure': 'AI 编辑未完成',
        'source-failure': '情报源采集失败', 'system-failure': '生成或存储未完成',
        'document-invalid': '文档读不懂',
        'evidence-gap': '数据缺口', 'evidence-caveat': '数据限制', 'evidence-no-citation': '反证未附证据',
        'evidence-conflict': '来源冲突', 'evidence-none': '没有证据脚注', 'timing-late': '生成晚于截止'
      },
      roles: { source: '来源', time: '时间', advice: '建议' },
      listSeparator: '、',
      sources: {
        stablecoin: 'DefiLlama 稳定币', etf: 'CryptoETF', fearGreed: 'Alternative.me', funding: 'Binance 合约',
        market: '行情数据', macro: '宏观行情', rates: '宏观利率', calendar: '宏观日历', news: '新闻来源',
        analysis: '分析结论', webSearch: 'WebSearch 证据', editorial: '日报 AI 编辑', backfill: '历史接口回补',
        settings: '日报生成设置', collector: '情报源', system: '生成服务'
      },
      row: {
        noBaseline: '{row}：昨日无可比数据，已隐藏变化',
        noBaselineLastRelease: '{row}：昨日无可比数据，已隐藏变化；上次发布于 {time}，间隔 {interval}',
        insufficientWindow: '{row}：比较窗口不足，未显示变化',
        stale: '{row}：数据陈旧，最后观测于 {time}',
        unavailable: '{row}：数据不可用',
        disabled: '{row}：来源未启用，未显示数据',
        noValue: '{row}：没有可用数值',
        etfNoHistory: '{row}：{time} 前无可用历史，最近交易日数据尚未返回', etfNoHistoryNoTime: '{row}：最近交易日数据尚未返回',
        capitalGate: '{row}：随稳定币/资金面数据不可用',
        noPercentile: '{row}：这一行取的是合成序列（不是正式美元指数），因此不参与近 20 日分位，没有高低位'
      },
      interval: { minutes: '{count} 分钟', hours: '{count} 小时', days: '{count} 天' },
      macro: { consensusMissing: '{event}：预期值未收录', actualMissing: '{event}：实际值未收录', previousMissing: '{event}：前值未收录', valueConflict: '同一事件两个来源数值冲突：这一格不显示数值' },
      calendarDisabled: '宏观日历来源未启用，事件与未来日程未显示',
      calendarUnavailable: '宏观日历暂不可用',
      newsDisabled: '新闻来源未启用，舆情未显示',
      newsUnavailable: '新闻舆情暂不可用',
      /** 源静默：活着、只是很久没有新条目。与「连续失败」是两句话，永不共用。 */
      newsSourceSilent: '{source}：{hours} 小时没有新条目（最后一条是 {time}）',
      newsSourceFailed: '{source}：连续 {count} 次采集失败',
      backfill: { done: '已回补 {count} 个核心数据行：{rows}', generic: '已执行一次核心数据回补' },
      ai: { fallback: '自选模型不可用，本期回落到默认模型', webSearchOff: 'WebSearch 未授权，缺失的宏观结论无法补查', failure: 'AI 编辑未完成：{reason}' },
      evidence: { gap: '数据缺口：{text}', caveat: '数据限制：{text}', noCitation: '反证未附证据：{text}', conflict: '来源冲突：{text}', none: '本期结论没有证据脚注' },
      system: { failure: '生成或存储未完成：{reason}', documentInvalid: '这一版的文档读不懂：版本或结构与本机不一致' },
      timing: { late: '本期在统计截止后 {interval}生成' },
      advice: {
        enableSource: '在「配置看板来源」里启用该来源，等一次采集完成后再生成。',
        checkSource: '检查来源网络与凭据，等一次成功采集后再生成；沿用上次数据时按陈旧值阅读。',
        waitCollection: '等一次采集完成后再生成。',
        restoreCapital: '先恢复稳定币与资金面数据，ETF 会随之恢复。',
        etfAfterOpen: '{time} 前 ETF 还没有可用数据。ETF 净流入按 T+1 发布，上一个交易日的数在次日上午才有。', etfAfterOpenNoTime: 'ETF 还没有可用数据；净流入按 T+1 发布，上一个交易日的数在次日上午才有。', etfSourceDisabled: 'ETF 净流入的来源没有启用。',
        waitNextRelease: '等下一次发布或上一交易日数据后再比较；本期不显示变化。',
        widenWindow: '把统计窗口调到 24 小时以上，或等下一期。',
        noPercentile: '这一行有值和变化，只是不参与分位；正式序列恢复后会自动重新参与。',
        fillConsensus: '在宏观日历来源里补齐预期值；缺失时结论不计算预期差。',
        checkCalendar: '在「配置情报源」里启用宏观日历，或等日历采集恢复。',
        calendarWriteFailed: '检查本地存储空间与写入错误；来源本身是正常的，不必检查网络与凭据。',
        macroQuiet: '无需处理；记在这里是为了说明这一栏确实为空。',
        checkNews: '在「配置情报源」里启用新闻来源，或等舆情采集恢复。',
        backfill: '无需操作；若同一指标反复回补，检查常规采集是否按时完成。',
        modelFallback: '在模型服务里恢复自选模型，或继续使用默认模型。',
        webSearch: '在日报 AI 设置里授权 WebSearch，然后重新生成。',
        retryAi: '重新生成；若反复失败，检查日报 AI 设置和模型服务。',
        evidence: '按现有证据阅读，必要时重新生成并要求结论引用证据。',
        citeEvidence: '以带脚注的证据为主；可重新生成并要求反证引用证据。',
        officialSource: '以官方来源为准；冲突未消解前降低该条证据权重。',
        keepRunning: '保持应用在生成时间运行；错过时会在下次打开补生成。',
        system: '重新生成；若反复失败，检查本地存储和运行状态。',
        rereadEdition: '重新读取一次；仍然是这个结果，就重新生成这一版。'
      }
    },
    generationProgress: {
      title: '生成阶段',
      running: '进行中',
      workingHint: '正在生成，完成后自动显示',
      waiting: '等待',
      elapsed: '已用 {duration}',
      repair: '修正',
      finished: '已完成',
      note: '写作和校验各是一次模型调用，会停一会儿；这一步会显示已用时间，说明它仍在运行。',
      railRunning: '生成中',
      /** 「生成中」那行的第二句：阶段 · 已用时。拿不到进度时退回 railRunning，不许编。 */
      railStageWithElapsed: '{stage} · 已 {duration}',
      unknown: '生成还在进行，只是这一步没取回来，会自动再试。',
      unknownStage: '进度未知'
    },
    generationTrace: {
      title: '生成阶段',
      completed: '已完成',
      failed: '失败',
      attempt: '本次尝试',
      // One instant, said as a start: a bare "17:01:47" beside "attempt" reads as "17 hours of trying".
      startedAt: '开始于 {time}',
      notStartedYet: '尚未开始',
      // The wait before a run may open an attempt: what it is waiting for, how long, how often.
      waitingSummary: '等待行情数据就绪',
      // 只报「等了多久」：探测次数是内部机制，留在日志里，不上屏。
      waitingElapsed: '已等 {seconds} 秒',
      waitingHint: '正在等待核心行情，等到了才开始计时。',
      duration: '耗时 {duration}',
      expand: '展开阶段',
      collapse: '收起阶段',
      // 用户 2026-11-06 定的原话（`02` v2.144）：没有步骤记录时说这一句，面板不许空着。
      missing: '这次没有留下步骤记录', notExecutedCount: '{count} 步未执行', stepsCount: '{count} 步', allCompleted: '全部完成',
      failedAt: '失败于：{stage}',
      notRecorded: '未记录',
      // "Not recorded" is for a finished run that left no row; a run in flight has not started that step yet.
      states: { success: '成功', failed: '失败', skipped: '跳过', pending: '未记录', notStarted: '未开始', notNeeded: '无需修正', notRun: '未执行' },
      stages: { source: '数据采集', candidates: '候选池', selection: 'AI 选择', 'field-backfill': '响应/回补', writing: '写作', validation: '校验', 'repair-1': '修正 1', 'repair-2': '修正 2', 'repair-3': '修正 3', store: '落库/发布' },
      // 数据版：写作没写出正文、但这一版照常落库。名字只说存的是哪一版，
      // 定义放在这一行自己的说明里——「数据版」只在这里定义一次。
      dataEditionStore: '保存数据版',
      dataEditionStoreHelp: '数据版：这一版有数据、没有 AI 编辑写的正文。这一步把它存进本地。',
      stageHelpLabel: '查看{stage}的阶段说明',
      // 每个阶段固定的一行逻辑说明，只在问号 tooltip 里出现：时间线本身不铺长文。
      stageHelp: {
        source: '按本期截止时间读取当时的数据：窗口、源与禁用/缺失状态，不取晚于截止时间的值。',
        candidates: '汇总 24h 宏观/新闻、7 日事件、数据行、杠杆与利率路径，去重后算 relevance/materiality 并套用上限。',
        selection: '把完整候选交给 AI，由它给出 shown/items、focus 与 hidden reason；缺 consensus 不是隐藏理由。',
        'field-backfill': '执行 AI 请求的字段/回补，校验 asOf ≤ cutoff；本地 store 优先，缺失才查历史 API，失败记 gap。',
        writing: '用已选 facts 生成 lede/items/hidden/importance/nextFocus；数字只能取自 facts，输出 JSON。',
        validation: '校验 schema、未知 fact/数字、hidden 覆盖、语言、citation、缺 why 与截断。',
        'repair-1': '带校验错误重写一次。',
        'repair-2': '第二次带校验错误重写。',
        'repair-3': '第三次带校验错误重写；仍失败就终止，不落库。',
        store: '写 edition、更新 banner、清理 attempt；失败不落库。'
      },
      durationUnits: { milliseconds: '{count} ms', seconds: '{count} 秒', minutes: '{count} 分 {seconds} 秒' }
    },
    /**
     * 失败原因的句子：**逐码三段**（哪一步 / 发生了什么 / 接下来怎么办）+ 四种句式。
     * `02` v2.143 定死了结构与规则：键集合必须等于 `aiSettings.failure` 的键，新增码同笔补句，
     * 缺一即红。拼句子的代码在 `briefingFailureSentence.ts`，这里只放话音。
     */
    failureSentences: {
      'editorial-disabled': { step: '生成', what: '日报的 AI 编辑开关是关的，没人写稿', next: '到「日报设置」把 AI 编辑打开再生成一次' },
      // 新增码同笔补句（`02` v2.143）：超窗拒收没有"跑了"的过程，句子只说这一次没开始。
      'date-out-of-window': { step: '生成', what: '选中的日期不在能生成的范围（最近 3 天，含今天）', next: '选今天或往前 3 天内的日期再生成一次' },
      'run-interrupted': { step: '写稿', what: '应用在这之前被关闭了，这次没写完', next: '重新生成一次即可；写完之前别关窗口' },
      // 这一条的重试是**做不到**的：先给读者一句真话，再说该做什么（用户 2026-12-01 真机）。
      'model-quota-exhausted': { step: '写稿', what: '模型服务不可用：账号余额不足，模型没有回话', next: '到「日报设置」换一个可用模型，或给模型账号充值；充值前重新生成不会成功' },
      'model-unavailable': { step: '生成', what: '当前默认模型不可用，稿子写不出来', next: '到「日报设置」选一个可用模型' },
      'editorial-timeout': { step: '写稿', what: '等到超时也没返回，这次没写完', next: '再试一次；反复出现就换一个模型或检查网络' },
      'editorial-fallback': { step: '校验', what: '写出来的内容有一处对不上数据，重写也没成', next: '重新生成一次；反复出现就看一眼数据缺口' },
      'invalid-shape': { step: '写稿', what: '返回的格式不对，没能解析成一份日报', next: '重新生成一次；反复出现就换模型' },
      'invalid-output-language': { step: '校验', what: '写出来的正文语言和本期不一致，重写也没改过来', next: '重新生成一次；反复出现就换一个模型' },
      'unknown-fact': { step: '校验', what: '引用了数据里没有的一条事实', next: '重新生成一次' },
      'unknown-number': { step: '校验', what: '写进了一个数据里没有的数字', next: '重新生成一次' },
      'forbidden-content': { step: '校验', what: '写出的内容里有不允许出现的表述', next: '重新生成一次' },
      'too-long': { step: '校验', what: '写得太长，超过一份日报的篇幅', next: '重新生成一次' },
      'language-mismatch': { step: '校验', what: '写出来的语言与这一期要的语言不一致', next: '检查这一期的语言设置，或重新生成一次' },
      'model-not-ready': { step: '生成', what: '模型还没准备好，没开始写', next: '等几秒再试；一直这样就看「日报设置」里的模型状态' },
      'provider-disabled': { step: '生成', what: '模型供应商被停用了', next: '到平台设置里启用这个供应商' },
      'missing-api-key': { step: '生成', what: '模型供应商没有填 API Key', next: '到平台设置里填上这个供应商的 API Key' },
      timeout: { step: '生成', what: '调用模型一直没有响应', next: '再试一次；反复出现就换模型或检查网络' },
      cancelled: { step: '生成', what: '这次调用被取消了', next: '重新生成一次' },
      'rate-limited': { step: '生成', what: '模型那边限流了，请求被挡回', next: '等一会儿再生成' },
      'provider-error': { step: '写稿', what: '模型没有返回结果', next: '再试一次；还是不行就到「日报设置」换一个模型或检查网络' },
      'invalid-json': { step: '写稿', what: '返回的不是一段能读的 JSON', next: '重新生成一次；反复出现就换模型' },
      'schema-validation-failed': { step: '校验', what: '返回的结构对不上日报的格式', next: '重新生成一次' },
      'invalid-translation': { step: '校验', what: '译文没通过校验', next: '重新生成一次' },
      'agent-turn-output-truncated': { step: '写稿', what: '单轮输出被截断，内容不完整', next: '重新生成一次' },
      'source-failed': { step: '数据采集', what: '情报源采集失败，数据没到齐', next: '到「数据缺口与限制」看是哪一项，重试读取或检查来源' },
      'candidate-overflow': { step: '候选池', what: '候选太多，超出这一期能处理的上限', next: '缩短统计窗口，或减少启用的来源' },
      'build-failed': { step: '落库', what: '生成过程出错了，没能产出这一期', next: '重新生成一次' },
      'store-failed': { step: '落库', what: '日报存不下来', next: '检查磁盘空间后重试' },
      'time-invalid': { step: '生成', what: '这一期的生成时间算不出来（时区或时刻有问题）', next: '检查设置里的时区与生成时刻' },
      'direction-conflict': { step: '校验', what: '结论方向与数据层相反', next: '重新生成一次' },
      'row-set-mismatch': { step: '校验', what: '改动了这一期该有的行', next: '重新生成一次' },
      'attempt-not-recorded': { step: '生成', what: '这次运行没能记下自己的尝试记录，已停止', next: '重新生成一次' },
      'run-timeout': { step: '生成', what: '这次运行超时仍未返回', next: '再试一次；反复出现就缩短统计窗口' },
      'missing-hidden-reason': { step: '校验', what: '有一条数据没在正文里出现，也没说明为什么', next: '重新生成一次；反复出现就看「数据缺口与限制」' },
      'missing-macro-why': { step: '校验', what: '一条宏观事件缺了「为什么重要」那句说明', next: '重新生成一次' },
      'invalid-macro-why': { step: '校验', what: '宏观事件的「为什么重要」写法不合规', next: '重新生成一次' },
      'invalid-conclusion-synthesis': { step: '校验', what: '结论综述的字段不全或写法不合规', next: '重新生成一次；反复出现就换一个模型' },
      'missing-conclusion-synthesis': { step: '校验', what: '这一期缺结论综述', next: '重新生成一次' },
      'copied-conclusion': { step: '校验', what: '结论照抄了之前的分析，没有给出新的判断', next: '重新生成一次' },
      'missing-conclusion-evidence': { step: '校验', what: '结论没有引用任何支撑它的证据', next: '重新生成一次' },
      'missing-conclusion-divergence': { step: '校验', what: '之前的分析转向过，结论没有说明这次转向', next: '重新生成一次' },
      'missing-mechanism': { step: '校验', what: '结论只讲了结果，没讲清楚为什么（机制）', next: '重新生成一次' },
      'data-only-summary': { step: '校验', what: '结论只是复述数字，没有给出判断', next: '重新生成一次' },
      'missing-outlook': { step: '校验', what: '结论缺未来一到三天的方向判断', next: '重新生成一次' },
      'repeated-direction': { step: '校验', what: '结论开头又写了一遍方向标签', next: '重新生成一次' },
      'duplicate-statement': { step: '校验', what: '结论里有重复的句子', next: '重新生成一次' },
      'invalid-number-format': { step: '校验', what: '结论里的数字写法不合规', next: '重新生成一次' },
      'asset-equality-claim': { step: '校验', what: '把 BTC 和 ETH 说成了同一件事', next: '重新生成一次' },
      'missing-trading-day-date': { step: '校验', what: '引用的交易日数据没说是哪个交易日的', next: '重新生成一次' },
    },
    /** 表外码的唯一出口：走这一句，**绝不印出码本身**（`02` v2.145）。 */
    failureSentenceFallback: { step: '生成', what: '这一期没能生成出来', next: '重新生成一次；反复出现就查看「数据缺口与限制」' },
    failureSentenceTemplates: {
      unfinishedNoDuration: '{stage}没跑完：{what}',
      stoppedAt: '这次在{step}就停下了：{what}',
      next: '接下来：{next}'
    },
    failurePanel: {
      editorialTitle: 'AI 编辑失败，日报未生成',
      generationTitle: '日报生成失败',
      codeLabel: '原因',
      detailLabel: '详情',
      suggestionLabel: '建议',
      unknownCode: '未知原因',
      // 结论校验类的失败码（缺字段/写法不合规）过去落到「未知原因」，读者看不出该改什么方向。
      conclusionRejected: '结论未通过校验：缺字段或写法不合规',
      advice: {
        model: '打开模型服务或 AI 设置，确认供应商已启用、API Key 已填写，并选择一个可用模型后重试。',
        retryOrModel: '换一个模型，或稍后重新生成；若反复出现，请在 AI 设置里换用输出上限更高的模型。',
        retryOrSettings: '先重新生成；若反复失败，检查日报 AI 设置和所选模型，再试一次。',
        data: '这不是模型问题：请检查情报源采集和候选数据，等一次采集完成后再生成。',
        system: '先重新生成；若反复失败，检查本地存储空间和运行状态。'
      },
      detail: { 'default-unavailable': '平台默认模型不可用', 'custom-unavailable': '自选模型不可用', selection: '模型返回的选择结果格式不正确' },
      conclusionDetail: {
        missing: '缺：{fields}',
        problem: '问题在：{field}',
        separator: '、',
        fields: { direction: '方向', confidence: '置信度', summary: '摘要', outlook: '未来判断', conditions: '触发条件', counterEvidence: '反证条件', watch: '观察项', regimeChange: '状态标记', confirmed: '已应验', refuted: '已推翻', coreTension: '核心矛盾', whatWouldChange: '推翻条件', evidenceRefs: '证据引用' }
      },
      openAiSettings: 'AI 设置',
      openModelService: '打开模型服务'
    },
    settingsDrawer: {
      open: '日报设置', title: '日报设置',
      sections: { generation: '生成', ai: 'AI 编辑' },
      sectionFailed: { generation: '生成设置未保存', ai: 'AI 编辑未保存' },
      saveFailed: '保存失败：{sections}',
    },
    // 发布结果条三颗图标按钮的读屏名：名字只回答「这是什么」，句子由解析器给。
    // 读屏名与可见文案同一张表、同一套点分键——调用点传完整路径，不内联手写解析。
    push: {
      stripInfoLabel: '结果说明',
      actionInfoLabel: '动作说明',
      closeStrip: '关闭结果条',
      // 逐通道的三档结果：状态词只给药丸取键，颜色落在圆点与描边上，字永远用正文色
      // （`--danger` 当正文前景在深色下只有 3.25–3.94，正文门槛 4.5）。
      rowReceived: '收到',
      rowNotReceived: '没到',
      rowPending: '等回执'
    },
    generationSettings: {
      open: '生成设置', title: '日报生成设置',
      generationTime: '生成时间',
      manualUtcNote: '时区无效，手动生成会按 UTC 时刻生成。',
      windowHours: '统计窗口',
      note: '保存后从下一份日报生效；已生成的版次保留当时的窗口和截止时间，不回溯改写。',
        noteLabel: '生效说明',
        retry: '重试',
      save: '保存', saving: '保存中…', cancel: '取消', loading: '正在读取设置…', failed: '保存失败，请重试'
    }
  },
  'en-US': {
    entry: 'Daily brief', title: 'Daily brief', posterTitle: 'MacroBay · Daily brief', help: { generation: 'About generation', progress: 'About the steps' }, close: 'Close', backToDashboard: 'Back to dashboard', generateNow: 'Generate now', generating: 'Generating today’s brief…', generatingShort: 'Generating', regenerateInPanel: 'Regenerate in the panel below', headerGenerate: 'Generate or regenerate today’s brief', headerGenerateTarget: 'Generate or regenerate this issue ({date})',
    manualGenerate: 'Manual generate', manualGenerateTarget: 'Generate this issue now ({date})', exportImage: 'Export image', exportingImage: 'Exporting…', exported: 'Exported', exportFailed: 'Export failed', generateHint: 'Generating now — this page updates itself when it finishes; no refresh needed.', regenerate: 'Regenerate', previousUnderRegenerate: 'Previous issue · regenerating', regenerateToday: 'Regenerate today’s brief', generateToday: 'Generate today’s brief now', regenerating: 'Regenerating…', regenerateFailed: 'Regeneration failed', staleUnderFailure: 'Below is the edition from the previous run.', loading: 'Reading today’s brief…', unavailable: 'The brief is unavailable', retry: 'Retry',
    /** A manual run names the issue it is writing; "regenerating" stays for the current one. */
    manualRunning: 'Generating {date} {time} {language}',
    migration: { incomplete: "The briefing data upgrade didn't finish, so the old data is still in use. Everything else works; the new features become available once it completes.", retry: 'Retry upgrade', retrying: 'Retrying…' },
    /** The settings zone was unreadable, so the window used the machine's zone. */
    timeZoneFromSystem: 'The time zone in settings could not be read, so this brief\'s window uses your system time zone.',
    window: 'Last 24 hours (to {time})', edition: 'Edition {time}', metaCutoff: 'Cutoff {time} ({zone})', 
    periodScheduled: 'Period {time} (scheduled)', periodManual: 'Period {time} (manual)', readings: '{available} items', readingsUnit: 'items', readingsAllMissing: 'No data available', denseDay: 'A dense day',
    noValue: '—',
    perpetualContract: 'Perpetual', indexProxy: ' (QQQ perpetual proxy)',
    leverageOpenInterest: 'Open interest notional',
    sections: { news: 'Past 24 hours', macro: 'Events in the past 24 hours', data: 'Past 24 hours in numbers', conclusion: 'Conclusion', basis: 'Evidence', next: 'Next 7 days', limits: 'Data gaps & limits', leverage: 'Positioning & funding', policyPath: 'Rate path',  policyRange: 'Target range', rangeUnavailable: 'Range unavailable',
      policyProbability: 'Rate probability',
      markets: 'Markets & sentiment' },
    marketsNote: 'Changes are measured against the previous session close. The real 10Y and the breakeven come from different observation days, so adding them does not give the 10Y.',
    marketsPercentileNote: 'High and low are the percentile of this row’s own series over its latest 20 sampling days: 95% or above marks high, 5% or below marks low, and fewer than 20 sampling days shows no marker. Rates, the index, the dollar and gold sample by trading day; crypto and funding sample by UTC day.',
    newsFocus: 'Focus', newsOriginal: 'Original',
    newsCount: '{count} items',
    labelSeparator: ': ',
    citationSources: { macroCalendar: 'Macro calendar', news: 'News', analysis: 'Analysis evidence' },
    countries: { US: 'United States', EU: 'Euro area', EZ: 'Euro area', DE: 'Germany', FR: 'France', GB: 'United Kingdom', JP: 'Japan', CN: 'China' },
    policyOutcomes: { 'no-change': 'No change', 'hike-25': 'Hike 25bp', 'hike-50-plus': 'Hike 50bp+', 'cut-25': 'Cut 25bp', 'cut-50-plus': 'Cut 50bp+' },
    policyOutcomeLead: '{outcome} in {month}',
    policyDaysAway: '{days} days',
    positioningChange: '{asset} · open interest notional',
    positioningFee: 'Fee',
    positioningOpenInterest: 'OI', positioningOpenInterestLabel: 'Open interest',
    comparison: { label: 'Change vs previous edition', sameDirection: 'holding {direction}', directionChanged: 'Direction turned from {from} to {to}', funding: 'BTC funding {value}', stablecoin: 'Stablecoins {value}', etf: 'US spot Bitcoin fund {value}', newMacro: '{count} new macro events' },
    groups: { market: 'Market', funds: 'Flows', sentiment: 'Sentiment' },
    tiers: { must: 'Must', support: 'Support', reference: 'Reference' },
    states: { available: '', stale: 'Stale', unavailable: 'Unavailable', 'source-disabled': 'Disabled' },
    // This reading is a fallback, not the exact 24h value; unmarked, the poster reads as live.
    // Where the fallback came from: the curve's last point is not the exact 24h pair, and the
    // last close is not today's reading.
    staleBasis: { lastClose: 'Most recent close', seriesLevel: 'Latest level (no 24-hour move that day)', published: 'Official close of the prior session' },
    reasons: { 'not-collected': 'Not collected', 'query-failed': 'Read failed', 'capital-gate': 'Unavailable with the capital snapshot', 'etf-unavailable': 'ETF data unavailable' },
    changeReasons: { 'no-baseline': 'No baseline', 'insufficient-window': 'Window too short' },
    // What each change is measured against: a rolling window, a session close, a release.
    changeWindows: { '24h': '24h', '1d': '1d', daily: '1d', '7d': '7d', '30d': '30d', latest: '', 'trading-day': 'vs prior session close', 'publication-day': 'vs last publication' },
    changeBaselineSpan: ' ({from} → {to})',
    units: { points: 'pts' },
    rowTotal: 'Total {value}',
    amplitude: 'Amplitude {value}',
    rowSpreadTo2y: 'vs 2Y {value}bp',
    rowPercentileHigh: 'High',
    rowPercentileLow: 'Low',
    session: {
      closed: 'US markets closed today',
      cryptoOpen: 'crypto trades as usual',
      earlyClose: 'US markets close early today',
      earlyCloseAt: 'close {time} ET',
      lateOpen: 'US market opens late today',
      namePart: ' ({name})',
      weekendWord: 'weekend',
      readingsDate: 'US close is from {date}'
    },
    rowCurrent: 'Current {value}',
    rows: { fearGreed: 'Fear & Greed', fundingBtc: 'Funding BTC', fundingEth: 'Funding ETH', stablecoin: 'Stablecoins', etfBtc: 'US spot bitcoin ETF', etfEth: 'US spot ether ETF', btc: 'BTC', eth: 'ETH', index: 'Nasdaq', dxy: 'Dollar', dxySynthetic: 'Dollar (synthetic)', gold: 'Gold', us10y: 'US 10Y nominal yield', us10yReal: '10Y real yield', breakeven: 'Breakeven' },
    empty: { news: 'No directional news today', next: 'No high-impact event in the next 7 days', conclusion: 'No published conclusion yet' },
    newsEmptyCodes: { 'no-directional-news': 'No directional news today', 'news-unavailable': 'News sentiment is unavailable', 'news-source-disabled': 'News sources are disabled' },
    /** Prefix for "could not read it"; the reason sentence follows. Shared by body and limits. */
    macroUnreadable: 'Not readable right now: ',
    macroWebValue: ' (web)',
    macroEmptyCodes: { 'calendar-unavailable': 'Calendar auto-sync has stopped; calendar content in this brief comes from the last successful sync', 'calendar-source-disabled': 'Calendar sources are disabled', 'calendar-stale': 'The calendar data is stale (last successful collection {hours} hours ago)', 'calendar-not-collected': 'The calendar has never been collected successfully', 'calendar-collect-failed': 'The last calendar collection failed', 'calendar-write-failed': 'The calendar data was collected but could not be written to the local store', 'calendar-catch-up-failed': 'This catch-up attempt did not succeed', 'calendar-catch-up-timeout': 'The catch-up did not finish in time', 'calendar-catch-up-unknown': 'The catch-up result is unknown (it was queued)' },
    nextImportanceUnknown: { sentence: 'Next 7 days: high-impact events cannot be determined (we have not rated these events yet)', scheduleTitle: 'Tier-1 indicator schedule' },
    pastWindow: {
      header: 'Past 24 hours · {count} releases',
      composition: 'Economic indicators {indicators} · Central banks & speeches {centralBank} · Financial events {financial}',
      counts: 'Past 24 hours: {total} releases (economic indicators {indicators} · central banks & speeches {centralBank} · financial events {financial})',
      others: '{count} more',
      emptyCollected: 'No releases collected for this window',
      noRelease: 'No macroeconomic releases in the past 24 hours',
      noHighImpact: 'No high-impact macro release in the past 24 hours'
    },
    importanceUnprovided: 'Not provided',
    macro: { actual: 'Actual', consensus: 'Expectation', previous: 'Previous', noConsensus: 'No expectation', cancelled: 'Cancelled', timeNotPublished: releaseTimeWords['en-US'], surprise: { beat: 'Beat', miss: 'Miss', inline: 'In line', 'consensus-unavailable': 'No expectation' } },
    conclusion: { invalidation: 'What would invalidate it', conditions: 'Premises', counter: 'Falsifiers', outlook: 'Outlook', watch: 'Watch', whatWouldChange: 'What would overturn it', basisHeld: 'Basis held', basisOverturned: 'Basis overturned', basisPartlyHeld: 'Basis partly held', gaps: 'Data gaps', caveats: 'Data limits' },
    next: { category: { 'economic-indicator': 'Data', 'financial-event': 'Financial event', 'central-bank-activity': 'Central bank' }, focus: 'Focus', count: '{count} high-impact events · ranked by crypto relevance', importance: { high: 'High impact', medium: 'Medium impact', low: 'Low impact' }, expected: 'Expectation', previous: 'Previous', noExpected: 'Expectation not available', soon: 'In {days} days', why: 'Why it matters', watchHigher: 'Higher than expected', watchLower: 'Lower than expected', watchInline: 'In line with the expectation', watchOther: 'Other scenario' },
    citations: 'Evidence',
    translated: 'Translated',
    polarity: { bearish: 'Bearish', bullish: 'Bullish', mixed: 'Mixed', neutral: 'Neutral' },
    flow: { in: 'Net inflow', out: 'Net outflow' },
    horizons: { short: 'Short', medium: 'Medium', long: 'Long' },
    visuals: { direction: 'Direction ribbon: short / medium / long', etf: 'ETF net flow, latest trading day', scale: 'Scale ±{max}', news: 'News polarity, past 24 hours', next: 'High-impact events, next 7 days' },
    languageTabs: { label: 'Brief edition language', 'zh-CN': 'Chinese edition', 'en-US': 'English edition', missing: 'This issue has no {language} yet. Switching language only reads what was already written; use the button below to make this edition.', generateMissing: 'Generate the {language}', missingCurrentPeriod: 'This issue has no {language} yet.', missingHistorical: 'This day has no {language} edition. This version cannot backfill a past day yet.' },
    history: { title: 'Past 14 days', loading: 'Reading earlier editions…', today: 'Today', currentPeriod: 'This issue', emptyToday: 'Today’s edition has not been generated yet; it is planned for {time} ({zone}).', emptyTodayManual: 'No briefing for this issue yet. It was generated by hand, so it has no fixed time. You can generate one now.', emptyBodyHistorical: 'Nothing was kept for this day.', emptyBody: 'It generates daily at {time} ({zone}). When the time comes it appears by itself — or generate one now.', currentPeriodNotRun: 'This issue ({date}) has not been generated yet. It closes daily at {time} ({zone}).', gapCount: '{count} gaps', missing: 'Missing', missingRun: 'Not run', generationFailed: 'Generation failed', editionLanguages: { zh: 'Chinese', en: 'English', both: 'Bilingual' }, deletePeriod: 'Delete this edition…', 
      emptyTodayMissed: 'This edition was not generated ({time} has passed). You can generate it now.',
        deletePeriodBlocked: 'Cannot delete an issue while it is generating', rowMenu: 'Issue actions', deleteEditionCurrent: 'Delete this edition…', deleteEdition: { 'zh-CN': 'Delete the Chinese edition…', 'en-US': 'Delete the English edition…' }, deleteEditionTitle: 'Delete the {target} edition?', deleteEditionDescription: 'The report and its session links are deleted, and it cannot be undone. The schedule and run history stay, so tomorrow still generates.', deleteEditionConfirm: 'Delete this edition', editionToolsBlocked: 'This edition has no readable text yet, so this group is unavailable', deleteNoEdition: 'This issue has no edition to delete', deleteTitle: 'Delete the {language} of {date}?', deleteDescription: 'This deletes that edition and its session links. It cannot be undone; this issue’s generation attempts and run history are kept.', deleteConfirm: 'Delete', deleteCancel: 'Cancel', deletePartial: 'Part of the {date} issue was deleted; {count} rows remain.', deleteUnknownRemaining: 'Part of the {date} issue was deleted; the remaining rows cannot be confirmed.', deleteRetry: 'Retry delete', deleteDone: 'Deleted {target}.', deleteNothing: 'This issue has no {language} to delete.', runInterrupted: 'Last run did not finish', deletedPeriod: 'This issue was deleted', languageNotPublished: 'Not published in this run', runCatchUp: 'Caught up', runScheduled: 'Scheduled', runManual: 'Manual', retryOne: 'Retry', regeneratePeriod: 'Regenerate this issue', railNotRun: 'This issue was never generated', railFailedReason: 'Nothing was produced this time', missedAtCutoff: 'Nothing was generated at its cutoff', failureBadge: 'Failed', railNoTitle: 'Open to read', openSession: 'Open session', openSessionAria: 'Open the session for {when}', sessionNotOpened: 'This session did not open', dayEmpty: 'No briefing yet for this day', timePlanned: 'Scheduled', timeCutoff: 'Cutoff', timeStarted: 'started {time}', timeActual: 'Generated', periodCount: '{count} issues', windowHoursShort: '{hours}h', windowHoursLong: '{hours} hours', notRecorded: 'not recorded', runRetry: 'Retry', runAutoRetry: 'Auto-retry',  notRunTitle: 'This day was never generated', notRunPlanned: 'It runs daily at {time} ({zone}). This day has no edition.', notRunUnknownPlanned: 'This day has no edition, and no attempt was recorded.', backfillBlocked: 'This version cannot backfill a past day yet', backfillAction: 'Generate this day', generationWindowOnly: 'Only the last 3 days (today included) can be generated', noConclusion: 'No conclusion', generated: 'generated', readOnly: 'History is read-only', otherLocale: 'English edition available', empty: 'No earlier editions yet', languages: { 'zh-CN': 'Chinese', 'en-US': 'English' }, attempts: { show: 'Attempts', hide: 'Hide attempts', expand: 'Show', collapse: 'Hide', title: 'Generation attempts', times: 'attempts', nth: 'Attempt {n}', succeeded: 'Succeeded', failed: 'Failed', running: 'Running', cleaned: 'That attempt was cleaned up', none: 'No attempts yet', unreadable: 'Attempts could not be read' } },
    generationGridHint: 'Available times: every {step} minutes around the clock ({first}–{last}, {count} slots)',
    periodDialog: {
      title: 'Add an issue', hint: 'Each issue writes one language; the Chinese and English editions of the same moment are two issues.',
      generationTime: 'Generation time', windowHours: 'Window', language: 'Language', windowValue: '{hours} hours',
      conflict: 'This duplicates an existing issue: {time} · {window} · {language}. Change one of them.',
      invalid: 'One of these values is not valid; choose again.', cancel: 'Cancel', save: 'Save', saving: 'Saving…'
    },
    manualRunDialog: {
      title: 'Generate an issue now', cutoff: 'Cutoff', now: 'Now', nowHint: 'The cutoff is the moment you press Generate ({zone}).', cutoffHintLabel: 'Explain: cutoff', repeatHintLabel: 'Explain: repeating a run', duplicateHintLabel: 'Explain: replacing an existing edition', windowHint: 'The window decides how much time this edition covers: 12 hours is half a day, 48 hours is two days.', windowHintLabel: 'Explain: window', languageHint: 'Which language this edition is written in. One period can have both a Chinese and an English edition, each its own row.', languageHintLabel: 'Explain: language',
      date: 'Date', dateHintLabel: 'Explain: date', dateHint: 'Which day this edition is filed under. Defaults to the day you are on; only the last 3 days (today included) can be generated, not a future one.',
      generateTarget: 'Will generate into {date} {time}', generateTargetNow: 'Will generate into {date}',
      windowHours: 'Window', language: 'Language', windowValue: '{hours} hours',
      repeatable: 'One edition per cutoff and language: pressing again asks whether to replace that edition.',
      cutoffInFuture: 'That cutoff is still in the future — nothing has happened there yet. Pick a time that has passed.', alreadyRunning: 'Another run is already generating; wait for it to finish.', duplicateTitle: 'This edition already exists', duplicateBody: 'An edition already exists at that cutoff in that language (a different window still counts as the same). Replacing overwrites it; the old text is not kept.', duplicateReplace: 'Replace',
      cutoffUnreadable: 'That time could not be resolved here; pick another one.',
      cancel: 'Cancel', run: 'Generate', running: 'Generating…'
    },
    stateReasons: {
      noBrief: 'The brief reads only enabled sources and published conclusions. Open the sources you need and let one collection finish; today’s messages, numbers and conclusion will appear here.',
      noBriefAt: 'No brief has been generated yet. It runs daily at {time} ({zone}); or use “Generate now” to make today’s edition immediately.',
      todayNotRun: 'Today’s edition has not run yet, and the reason is unknown. Use “Generate now” to make it.',
      unreadable: 'This read did not finish. Retry, or check whether the dashboard sources are enabled.',
      unreadableSince: 'This read did not finish; it last generated at {moment}.',
      nothingEnabled: 'All four data points are disconnected. Check the sources, then open today again.',
      documentInvalid: 'This edition’s document cannot be read: its version or structure does not match this app, so nothing was rendered. Read it again; if the result is the same, regenerate this edition.',
      noEditions: 'No earlier editions yet.'
    },
    settings: {
      periods: {
        timeValue: 'Daily at {time}',
        windowValue: 'Last {hours} hours',
        label: 'Edition {index}',
        meta: 'Runs daily at {time} · last {hours} hours to {time} · primary language {language}',
        add: 'Add an edition',
        // The first screen after an upgrade: with no period it must explain itself, not point at an
        // entry that no longer exists in settings.
        empty: 'No period is set up yet',
        emptyHint: 'Each period has its own generation time, window and language. Once you add one, it generates on schedule.',
        loading: 'Reading period configuration…',
        loadFailed: 'Could not read the period configuration. Try again.',
        retryLoad: 'Read again',
        saveFailed: 'That period was not saved. Try again.',
        editRow: 'Edit period {index}',
        deleteRow: 'Delete period {index}',
        deleteTitle: 'Delete period {index}?',
        deleteBody: 'This removes the **schedule**: it will not generate automatically from tomorrow. Editions already generated are kept and stay readable.',
        deleteConfirm: 'Delete',
        removeFailed: 'That period was not removed. Try again.',
        autoLabel: 'Auto-generation',
        autoRegistered: 'Runs on its own every day',
        autoNotRegistered: 'Will not run on its own; you can generate it by hand',
        autoUnknown: 'Unknown',
        autoUnknownReason: 'The schedule registration could not be read, so this says unknown; that is not the same as not registered.',
        autoRetry: 'Read the schedule registration again',
        language: 'Edition language',
        languageFollow: '{language} (follows the interface)',
        languageFallback: '{language} (shown in the interface language)',
        languageUnsupported: 'Your interface is {language}; this brief is shown in English.',
        cost: 'This edition will be written {count} times (1 primary + {extra} extra), roughly twice as slow.',
        costLabel: 'What this costs'
      },
      languageNames: { 'zh-CN': 'Chinese', 'en-US': 'English' }
    },
    emptyGuide: 'All four data points are disconnected. Check the sources, then open today again.',
    noBriefTitle: 'No daily brief yet',
    noBriefBody: 'The brief reads only enabled sources and published conclusions. Open the dashboard sources, wait for one collection, and today’s messages, numbers and conclusion will appear here.',
    unavailableHint: 'This read did not finish. Retry, or check whether the dashboard sources are enabled.',
    configureSources: 'Configure sources',
    completeness: { missingVersion: 'This edition has only one version: the other one was not generated.', missingReadings: 'The brief is missing {n} data items.' },
    copy: 'Copy brief', copied: 'Copied', copyFailed: 'Copy failed — try again',
    aiSettings: { open: 'Brief AI settings', title: 'Brief AI settings', notApplied: 'AI editing did not run',
      notice: {
        noModel: 'No model is configured, so this edition has the data only, without the written read. Configure a model and regenerate to fill it in.',
        failed: 'The model did not finish this time ({reason}), so this edition has the data only. You can regenerate and try again.',
        quota: 'Today’s model quota is used up, so this edition has the data only. It resumes when the quota resets.'
      },
      noticeAction: { configure: 'Configure', regenerate: 'Regenerate' },
      noticeReason: {
        'model-unavailable': 'the model is unavailable', 'model-not-ready': 'the model is not ready', 'provider-disabled': 'the model provider is disabled',
        'missing-api-key': 'the key is no longer valid', 'rate-limited': 'the request was rate-limited', 'editorial-timeout': 'it waited too long',
        'provider-error': 'the model service returned an error'
      }, failedHint: 'AI failed validation, so the brief was not generated. Retry or check AI settings.', failure: { 'editorial-disabled': 'AI editing is off', 'model-unavailable': 'Default model unavailable', 'editorial-timeout': 'AI editing timed out', 'editorial-fallback': 'AI output failed validation', 'invalid-shape': 'AI output shape is invalid', 'unknown-fact': 'AI cited a fact that does not exist', 'unknown-number': 'AI wrote a number outside the fact packet', 'forbidden-content': 'AI output contains forbidden content', 'too-long': 'AI output is too long', 'language-mismatch': 'AI output language mismatch', 'invalid-output-language': 'Text is not in this edition’s language', 'model-not-ready': 'Model is not ready', 'provider-disabled': 'Model provider is disabled', 'missing-api-key': 'Model provider has no API key', timeout: 'AI invocation timed out', cancelled: 'AI invocation was cancelled', 'rate-limited': 'Model request was rate-limited', 'provider-error': 'Model provider returned an error', 'invalid-json': 'AI did not return valid JSON', 'schema-validation-failed': 'AI output failed schema validation', 'invalid-translation': 'Translation failed validation', 'agent-turn-output-truncated': 'AI output was truncated', 'source-failed': 'Source collection failed', 'candidate-overflow': 'Too many candidates', 'build-failed': 'Brief generation failed', 'store-failed': 'Brief could not be saved', 'time-invalid': 'Invalid generation time', 'direction-conflict': 'AI concluded the opposite of the data layer', 'row-set-mismatch': 'AI changed this edition’s rows', 'attempt-not-recorded': 'This run could not record its own attempt, so it stopped', 'run-timeout': 'This run did not return in time — you can retry', 'missing-hidden-reason': 'A data row was hidden without a reason', 'missing-macro-why': 'A macro event has no “why it matters”', 'invalid-macro-why': 'A macro event’s “why it matters” is invalid', 'invalid-conclusion-synthesis': 'Conclusion synthesis failed validation', 'missing-conclusion-synthesis': 'No conclusion synthesis', 'copied-conclusion': 'Conclusion copies an earlier analysis', 'missing-conclusion-evidence': 'Conclusion cites no evidence', 'missing-conclusion-divergence': 'Conclusion does not mention the turn', 'missing-mechanism': 'Conclusion has no mechanism', 'data-only-summary': 'Conclusion only repeats numbers', 'missing-outlook': 'Conclusion has no outlook', 'repeated-direction': 'Conclusion repeats the direction', 'duplicate-statement': 'Conclusion repeats a sentence', 'invalid-number-format': 'A conclusion number is written wrong', 'asset-equality-claim': 'BTC and ETH treated as equal', 'missing-trading-day-date': 'A trading-day figure has no session date', 'date-out-of-window': 'Only the last 3 days (including today) can be generated', 'run-interrupted': 'the app was closed before this finished writing', 'model-quota-exhausted': 'The model account is out of balance' }, loading: 'Reading settings…', enabled: 'Use AI editing', enabledHint: 'Follows the platform default model; turn it off to keep only the fact layer.', model: 'Model', webSearch: 'Allow missing-conclusion research', webSearchHint: 'Only when a high-impact conclusion is missing; sources/time are cited and capped at this edition\'s generation time.', webSearchOff: 'WebSearch is not authorized for the brief', webSearchOffHint: 'If the source is configured, open Brief AI settings to authorize it; otherwise configure a provider under Settings → Web Search → Providers first.', webSearchNeedsSetup: 'Cannot enable: configure and enable a provider under Settings → Web Search → Providers first.', webSearchUnsupported: 'This model does not support Anthropic built-in web search; research will use the platform Web Search (a configured provider is required). Web-search providers are a platform setting — change them in Settings.',
        researchMode: 'Research via', researchModePlatform: 'Platform web search',
        modelServiceNote: 'Model service is a platform setting — change it in Settings.',
        goModelService: 'Open model service', goWebSearchProviders: 'Open search providers',
        webSearchBannerUnsupported: 'This model has no built-in search; research will use the platform Web Search',
        webSearchBannerBothDetails: 'Research needs a configured, enabled search provider (Settings → Web Search → Providers). This model also has no built-in search, so once configured, research will use the platform Web Search.',
        webSearchBannerConfigure: 'Configure it', webSearchBannerProviders: 'Open web-search providers', goEnable: 'Authorize', followDefault: 'Follow the platform default', modelUnavailable: 'An unavailable custom model falls back to the default; if that is unavailable too, only the fact layer is shown.', failed: 'Save failed — try again', loadFailed: 'Could not read the settings. Try again.' },
    limits: {
      expand: 'Show diagnostics', retryRead: 'Read again',
      collapse: 'Collapse',
      counts: { blocking: '{count} blocking', warning: '{count} warnings', info: '{count} notes' },
      severity: { blocking: 'Blocking', warning: 'Warning', info: 'Note' },
      categories: { data: 'Data access', baseline: 'Change baseline', backfill: 'Backfill', ai: 'AI generation', evidence: 'Evidence', system: 'System', timing: 'Timing' },
      groupCount: '{count} items',
      groupExample: 'Example: {text}',
      openGroup: 'Show the {count} items in {label}',
      drawerTitle: '{label} ({count} items)',
      railDrawerOpen: 'Open the issue list',
      railDrawerTitle: 'Issue list',
      railDrawerClose: 'Close the issue list',
      drawerClose: 'Close details',
      groupLabels: {
        'row-disabled': 'Source disabled', 'row-unavailable': 'Data unavailable', 'row-stale': 'Stale data', 'row-no-value': 'No usable value',
        'etf-no-history': 'No usable history', 'capital-gate': 'Blocked by the capital snapshot', 'row-no-percentile': 'No percentile',
        'no-baseline': 'Change baseline missing', 'no-baseline-last-release': 'Change baseline missing', 'insufficient-window': 'Comparison window too short',
        'news-disabled': 'News sources disabled', 'news-unavailable': 'News sentiment unavailable',
        'news-source-silent': 'A news source has gone quiet', 'news-source-failed': 'A news source keeps failing',
        'calendar-disabled': 'Calendar sources disabled', 'calendar-unavailable': 'Calendar unavailable',
        'macro-quiet': 'Macro section empty',
        'macro-consensus': 'Expectation not collected', 'macro-actual': 'Actual not collected', 'macro-previous': 'Previous not collected', 'macro-value-conflict': 'Sources disagree',
        'backfill-done': 'Core data backfill', 'backfill-generic': 'Core data backfill',
        'ai-fallback': 'Model fallback', 'ai-websearch': 'WebSearch not authorized', 'ai-failure': 'AI editing incomplete',
        'source-failure': 'Source collection failed', 'system-failure': 'Generation or storage incomplete',
        'document-invalid': 'Document cannot be read',
        'evidence-gap': 'Data gap', 'evidence-caveat': 'Data limit', 'evidence-no-citation': 'Counter-evidence without citation',
        'evidence-conflict': 'Source conflict', 'evidence-none': 'No evidence footnotes', 'timing-late': 'Generated after cutoff'
      },
      roles: { source: 'Source', time: 'Time', advice: 'Advice' },
      listSeparator: ', ',
      sources: {
        stablecoin: 'DefiLlama stablecoins', etf: 'CryptoETF', fearGreed: 'Alternative.me', funding: 'Binance futures',
        market: 'Market snapshot', macro: 'Macro market', rates: 'Macro rates', calendar: 'Macro calendar', news: 'News sources',
        analysis: 'Analysis conclusion', webSearch: 'WebSearch evidence', editorial: 'Brief AI editor', backfill: 'Historical interface backfill',
        settings: 'Brief generation settings', collector: 'Intelligence sources', system: 'Generation service'
      },
      row: {
        noBaseline: '{row}: no comparable data for yesterday, so the change is hidden',
        noBaselineLastRelease: '{row}: no comparable data for yesterday, so the change is hidden; last published {time}, {interval} ago',
        insufficientWindow: '{row}: the comparison window is too short, so no change is shown',
        stale: '{row}: stale data, last observed {time}',
        unavailable: '{row}: data unavailable',
        disabled: '{row}: source is disabled, so no value is shown',
        noValue: '{row}: no usable value',
        etfNoHistory: '{row}: no usable history before {time}; the latest trading day has not arrived', etfNoHistoryNoTime: '{row}: the latest trading day has not arrived',
        capitalGate: '{row}: unavailable with the stablecoin/capital snapshot',
        noPercentile: '{row}: this row uses a synthetic series (not the official dollar index), so it takes no part in the 20-day percentile and never shows a high or low marker'
      },
      interval: { minutes: '{count} min', hours: '{count} hours', days: '{count} days' },
      macro: { consensusMissing: '{event}: expectation not collected', actualMissing: '{event}: actual not collected', previousMissing: '{event}: previous not collected', valueConflict: 'Two sources disagree on this event, so its value is not shown' },
      calendarDisabled: 'Macro calendar sources are disabled, so events and the upcoming schedule are hidden',
      calendarUnavailable: 'The macro calendar is unavailable',
      newsDisabled: 'News sources are disabled, so sentiment is hidden',
      newsUnavailable: 'News sentiment is unavailable',
      newsSourceSilent: '{source}: no new item for {hours} hours (last one at {time})',
      newsSourceFailed: '{source}: {count} collection attempts failed in a row',
      backfill: { done: 'Backfilled {count} core data rows: {rows}', generic: 'A core-data backfill ran for this edition' },
      ai: { fallback: 'The selected model was unavailable, so this edition fell back to the default model', webSearchOff: 'WebSearch is not authorized, so missing macro conclusions could not be researched', failure: 'AI editing did not finish: {reason}' },
      evidence: { gap: 'Data gap: {text}', caveat: 'Data limit: {text}', noCitation: 'Counter-evidence has no citation: {text}', conflict: 'Source conflict: {text}', none: 'This conclusion has no evidence footnotes' },
      system: { failure: 'Generation or storage did not finish: {reason}', documentInvalid: 'This edition’s document cannot be read: its version or structure does not match this app' },
      timing: { late: 'Generated {interval} after the statistics cutoff' },
      advice: {
        enableSource: 'Enable the source in dashboard sources and wait for one collection, then generate again.',
        checkSource: 'Check the source network and credentials, then wait for a successful collection; read retained data as stale.',
        waitCollection: 'Wait for one collection, then generate again.',
        restoreCapital: 'Restore the stablecoin/capital snapshot first; the ETF rows recover with it.',
        etfAfterOpen: 'ETF has no usable data before {time}. Net flows are published T+1: the previous session\'s figure arrives the next morning.', etfAfterOpenNoTime: 'ETF has no usable data; net flows are published T+1: the previous session\'s figure arrives the next morning.', etfSourceDisabled: 'The ETF net-flow source is not enabled.',
        waitNextRelease: 'Compare after the next release or trading day; this edition shows no change.',
        widenWindow: 'Set the statistics window to 24 hours or more, or wait for the next edition.',
        noPercentile: 'The level and its change are real; only the percentile is skipped. It takes part again once the official series is back.',
        fillConsensus: 'Fill in the expected value in the macro calendar source; without it the conclusion cannot compute a surprise.',
        checkCalendar: 'Enable the macro calendar under intelligence sources, or wait for calendar collection to recover.',
        calendarWriteFailed: 'Check local storage space and write errors; the source itself is fine, so network and credentials are not the problem.',
        macroQuiet: 'Nothing to do; recorded so an empty section is not mistaken for a gap.',
        checkNews: 'Enable news sources under intelligence sources, or wait for sentiment collection to recover.',
        backfill: 'No action needed; if the same metric keeps backfilling, check that routine collection runs on time.',
        modelFallback: 'Restore the selected model in the model service, or keep using the default.',
        webSearch: 'Authorize WebSearch in Brief AI settings, then regenerate.',
        retryAi: 'Regenerate; if it keeps failing, check Brief AI settings and the model service.',
        evidence: 'Read with the available evidence; regenerate and require the conclusion to cite evidence if needed.',
        citeEvidence: 'Rely on cited evidence first; regenerate and require counter-evidence to cite evidence.',
        officialSource: 'Prefer the official source; lower the weight of this evidence until the conflict is resolved.',
        keepRunning: 'Keep the app running at the generation time; a missed run is caught up on the next open.',
        system: 'Regenerate; if it keeps failing, check local storage and runtime status.',
        rereadEdition: 'Read it again; if the result is the same, regenerate this edition.'
      }
    },
    generationProgress: {
      title: 'Generation steps',
      running: 'Running',
      workingHint: 'Generating — it appears when the run finishes',
      waiting: 'Waiting',
      elapsed: 'Elapsed {duration}',
      repair: 'Revision',
      finished: 'Done',
      note: 'Writing and validation are one model call each, so they hold still for a while; the elapsed time keeps counting, which is how you know it is still running.',
      railRunning: 'Generating',
      /** The running row's second sentence: stage · elapsed. Falls back to railRunning when unknown. */
      railStageWithElapsed: '{stage} · {duration} elapsed',
      unknown: 'The generation is still running; this step just could not be read. It will be asked again.',
      unknownStage: 'progress unknown'
    },
    generationTrace: {
      title: 'Generation stages',
      completed: 'Completed',
      failed: 'Failed',
      attempt: 'This attempt',
      startedAt: 'started {time}',
      notStartedYet: 'Not started yet',
      waitingSummary: 'Waiting for market data',
      waitingElapsed: 'waited {seconds}s',
      waitingHint: 'Waiting for core market data; the steps start once it can be read.',
      duration: 'Took {duration}',
      expand: 'Show stages',
      collapse: 'Hide stages',
      missing: 'No step record was kept this time', notExecutedCount: '{count} steps not run', stepsCount: '{count} steps', allCompleted: 'all done',
      failedAt: 'Failed at: {stage}',
      notRecorded: 'Not recorded',
      states: { success: 'Success', failed: 'Failed', skipped: 'Skipped', pending: 'Not recorded', notStarted: 'Not started', notNeeded: 'No repair needed', notRun: 'Not run' },
      // One word per stage, at most 14 characters: the rail's name column is narrow, and a truncated
      // stage name tells the reader nothing about what the step does. The full sentence stays in the
      // question mark's explanation (stageHelp), which is where a reader goes for detail.
      stages: { source: 'Collect', candidates: 'Candidates', selection: 'AI pick', 'field-backfill': 'Backfill', writing: 'Writing', validation: 'Validation', 'repair-1': 'Repair 1', 'repair-2': 'Repair 2', 'repair-3': 'Repair 3', store: 'Publish' },
      dataEditionStore: 'Save the data edition',
      dataEditionStoreHelp: 'Data edition: this edition has the data but no AI-written text. This step saves it locally.',
      stageHelpLabel: 'About the {stage} stage',
      // One fixed line per stage, shown only in the question-mark tooltip.
      stageHelp: {
        source: 'Reads the as-of snapshot at the edition cutoff: window, sources and disabled/missing state; never values after the cutoff.',
        candidates: 'Collects 24h macro/news, 7-day events, data rows, leverage and rate path; dedupes, scores relevance/materiality and applies caps.',
        selection: 'Hands the full candidate set to the AI to pick shown/items, focus and hidden reasons; missing expectation is not a hidden reason.',
        'field-backfill': 'Runs the AI’s field/backfill requests and checks asOf ≤ cutoff; local store first, history API only when missing, failures become gaps.',
        writing: 'Writes lede/items/hidden/importance/nextFocus from the selected facts, numbers only from facts, as JSON.',
        validation: 'Checks schema, unknown facts/numbers, hidden coverage, language, citations, missing why and truncation.',
        'repair-1': 'Rewrites once with the validation errors.',
        'repair-2': 'Rewrites a second time with the validation errors.',
        'repair-3': 'Rewrites a third time with the validation errors; a further failure stops the run.',
        store: 'Writes the edition, updates the banner and clears the attempt; a failure stores nothing.'
      },
      durationUnits: { milliseconds: '{count} ms', seconds: '{count} s', minutes: '{count} min {seconds} s' }
    },
    /** One entry per failure code: the stage, what happened, and what to do next (structure is fixed). */
    failureSentences: {
      'editorial-disabled': { step: 'Generate', what: 'AI editing for the brief is switched off, so nothing was written', next: 'Turn AI editing on in Brief settings and generate again' },
      'date-out-of-window': { step: 'Generate', what: 'the chosen date is outside the window that can be generated (the last 3 days, today included)', next: 'Pick today or one of the previous 3 days and generate again' },
      'run-interrupted': { step: 'Writing', what: 'the app was closed before this finished writing', next: 'Generate again; keep the window open until it finishes' },
      'model-quota-exhausted': { step: 'Writing', what: 'the model service is unavailable: the account is out of balance and never answered', next: 'Choose another model in Brief settings, or top up the account; generating again will not succeed until then' },
      'model-unavailable': { step: 'Generate', what: 'the current default model is unavailable, so nothing could be written', next: 'Pick a working model in Brief settings' },
      'editorial-timeout': { step: 'Writing', what: 'it ran out of time waiting for the write, so this one was not finished', next: 'Try again; if it keeps happening, switch models or check the network' },
      'editorial-fallback': { step: 'Validation', what: 'one part of the draft did not match the data and the rewrite did not land either', next: 'Generate again; if it keeps happening, look at the data gaps' },
      'invalid-shape': { step: 'Writing', what: 'the reply came back in a shape this app cannot read as a brief', next: 'Generate again; if it keeps happening, switch models' },
      'invalid-output-language': { step: 'Validation', what: 'the text was not in this edition’s language, and the rewrite did not fix it', next: 'Generate again; if it keeps happening, switch models' },
      'unknown-fact': { step: 'Validation', what: 'it cited a fact the data does not contain', next: 'Generate again' },
      'unknown-number': { step: 'Validation', what: 'it wrote a number the data does not contain', next: 'Generate again' },
      'forbidden-content': { step: 'Validation', what: 'the text contained wording that is not allowed', next: 'Generate again' },
      'too-long': { step: 'Validation', what: 'it ran past the length of one brief', next: 'Generate again' },
      'language-mismatch': { step: 'Validation', what: 'it was written in a different language from the one this issue asks for', next: 'Check this issue’s language setting, or generate again' },
      'model-not-ready': { step: 'Generate', what: 'the model was not ready yet, so writing never started', next: 'Wait a few seconds and try again; if it persists, check the model status in Brief settings' },
      'provider-disabled': { step: 'Generate', what: 'the model provider is disabled', next: 'Enable that provider in platform settings' },
      'missing-api-key': { step: 'Generate', what: 'the model provider has no API key', next: 'Add that provider’s API key in platform settings' },
      timeout: { step: 'Generate', what: 'the model call never came back', next: 'Try again; if it keeps happening, switch models or check the network' },
      cancelled: { step: 'Generate', what: 'the call was cancelled', next: 'Generate again' },
      'rate-limited': { step: 'Generate', what: 'the model side rate-limited the request', next: 'Wait a while and generate again' },
      'provider-error': { step: 'Writing', what: 'The model did not return a result', next: 'Try again; if it keeps happening, choose another model in Brief settings or check the network' },
      'invalid-json': { step: 'Writing', what: 'the reply was not readable JSON', next: 'Generate again; if it keeps happening, switch models' },
      'schema-validation-failed': { step: 'Validation', what: 'the reply’s structure does not match the brief format', next: 'Generate again' },
      'invalid-translation': { step: 'Validation', what: 'the translation failed validation', next: 'Generate again' },
      'agent-turn-output-truncated': { step: 'Writing', what: 'one turn’s output was cut off, so the text is incomplete', next: 'Generate again' },
      'source-failed': { step: 'Collect', what: 'a source failed to collect, so the data is incomplete', next: 'See which item it is under data gaps and limits, then read again or check the source' },
      'candidate-overflow': { step: 'Candidates', what: 'there were more candidates than this issue can handle', next: 'Shorten the window, or enable fewer sources' },
      'build-failed': { step: 'Publish', what: 'something went wrong while building, so nothing was produced', next: 'Generate again' },
      'store-failed': { step: 'Publish', what: 'the brief could not be saved', next: 'Check disk space and try again' },
      'time-invalid': { step: 'Generate', what: 'the issue’s generation time cannot be computed (zone or clock)', next: 'Check the time zone and generation time in settings' },
      'direction-conflict': { step: 'Validation', what: 'the conclusion points the opposite way from the data', next: 'Generate again' },
      'row-set-mismatch': { step: 'Validation', what: 'it changed the rows this issue should have', next: 'Generate again' },
      'attempt-not-recorded': { step: 'Generate', what: 'this run could not record its own attempt, so it stopped', next: 'Generate again' },
      'run-timeout': { step: 'Generate', what: 'this run did not return in time', next: 'Try again; if it keeps happening, shorten the window' },
      'missing-hidden-reason': { step: 'Validation', what: 'a data row was left out of the text without saying why', next: 'Generate again; if it keeps happening, look at the data gaps' },
      'missing-macro-why': { step: 'Validation', what: 'a macro event is missing its “why it matters” sentence', next: 'Generate again' },
      'invalid-macro-why': { step: 'Validation', what: 'a macro event’s “why it matters” sentence does not match the contract', next: 'Generate again' },
      'invalid-conclusion-synthesis': { step: 'Validation', what: 'the conclusion synthesis has missing fields or invalid wording', next: 'Generate again; if it keeps happening, switch models' },
      'missing-conclusion-synthesis': { step: 'Validation', what: 'this issue has no conclusion synthesis', next: 'Generate again' },
      'copied-conclusion': { step: 'Validation', what: 'the conclusion copies an earlier analysis instead of making a new call', next: 'Generate again' },
      'missing-conclusion-evidence': { step: 'Validation', what: 'the conclusion cites no evidence at all', next: 'Generate again' },
      'missing-conclusion-divergence': { step: 'Validation', what: 'the earlier analysis turned, and the conclusion does not say so', next: 'Generate again' },
      'missing-mechanism': { step: 'Validation', what: 'the conclusion states the outcome but not why it happened', next: 'Generate again' },
      'data-only-summary': { step: 'Validation', what: 'the conclusion repeats the numbers without making a call', next: 'Generate again' },
      'missing-outlook': { step: 'Validation', what: 'the conclusion has no one-to-three-day direction', next: 'Generate again' },
      'repeated-direction': { step: 'Validation', what: 'the conclusion opens by repeating the direction tag', next: 'Generate again' },
      'duplicate-statement': { step: 'Validation', what: 'the conclusion repeats one of its own sentences', next: 'Generate again' },
      'invalid-number-format': { step: 'Validation', what: 'a number in the conclusion is written in a form the contract does not allow', next: 'Generate again' },
      'asset-equality-claim': { step: 'Validation', what: 'it treats BTC and ETH as the same thing', next: 'Generate again' },
      'missing-trading-day-date': { step: 'Validation', what: 'a trading-day reading is quoted without the session it belongs to', next: 'Generate again' },
    },
    /** The only exit for a code the table does not carry: this sentence, and never the code. */
    failureSentenceFallback: { step: 'Generate', what: 'this issue could not be produced', next: 'Generate again; if it keeps happening, look under data gaps and limits' },
    failureSentenceTemplates: {
      unfinishedNoDuration: '{stage} did not finish: {what}',
      stoppedAt: 'This run stopped at {step}: {what}',
      next: 'Next: {next}'
    },
    failurePanel: {
      editorialTitle: 'AI editing failed, so the brief was not generated',
      generationTitle: 'Daily brief generation failed',
      codeLabel: 'Reason',
      detailLabel: 'Details',
      suggestionLabel: 'Suggested fix',
      unknownCode: 'Unknown cause',
      conclusionRejected: 'The conclusion failed validation: a field is missing or the wording does not match the contract',
      advice: {
        model: 'Open the model service or AI settings, confirm the provider is enabled and has an API key, then pick an available model and retry.',
        retryOrModel: 'Switch to another model, or regenerate later; if it keeps happening, choose a model with a higher output limit in AI settings.',
        retryOrSettings: 'Regenerate first; if it keeps failing, check the brief AI settings and the selected model, then try again.',
        data: 'This is not a model problem: check intelligence source collection and candidate data, wait for a collection, then generate again.',
        system: 'Regenerate first; if it keeps failing, check local storage space and runtime status.'
      },
      detail: { 'default-unavailable': 'The platform default model is unavailable', 'custom-unavailable': 'The selected model is unavailable', selection: 'The model returned an invalid selection result' },
      conclusionDetail: {
        missing: 'Missing: {fields}',
        problem: 'Problem in: {field}',
        separator: ', ',
        fields: { direction: 'direction', confidence: 'confidence', summary: 'summary', outlook: 'outlook', conditions: 'conditions', counterEvidence: 'counter-evidence', watch: 'watch items', regimeChange: 'regime marker', confirmed: 'confirmed', refuted: 'refuted', coreTension: 'core tension', whatWouldChange: 'overturn threshold', evidenceRefs: 'evidence references' }
      },
      openAiSettings: 'AI settings',
      openModelService: 'Open model service'
    },
    settingsDrawer: {
      open: 'Brief settings', title: 'Brief settings',
      sections: { generation: 'Generation', ai: 'AI editing' },
      sectionFailed: { generation: 'Generation settings were not saved', ai: 'AI editing was not saved' },
      saveFailed: 'Save failed: {sections}',
    },
    // Screen-reader names for the publish result strip's three icon buttons. The name says what
    // the control is; the sentence comes from the resolver. Same table and same dotted keys as the
    // visible copy — call sites pass the full path and never resolve by hand.
    push: {
      stripInfoLabel: 'About this result',
      actionInfoLabel: 'About this action',
      closeStrip: 'Close the result strip',
      // Per-channel outcomes: the pill takes the tone on its dot and border; the word stays in
      // body colour (danger as a foreground is 3.25–3.94 in dark mode, under the 4.5 threshold).
      rowReceived: 'received',
      rowNotReceived: 'did not receive',
      rowPending: 'awaiting receipt'
    },
    generationSettings: {
      open: 'Generation settings', title: 'Brief generation settings',
      generationTime: 'Generation time',
      manualUtcNote: 'Automatic generation is paused; a manual run uses the UTC time.',
      windowHours: 'Statistics window',
      note: 'Applies from the next brief. Editions that already exist keep the window and cutoff they were generated with.',
        noteLabel: 'When this applies',
        retry: 'Retry',
      save: 'Save', saving: 'Saving…', cancel: 'Cancel', loading: 'Reading settings…', failed: 'Save failed — try again'
    }
  }
} as const
