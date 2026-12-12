/* 十二生肖殿的行标题与状态词：键在这里、句子在这里，两语各一份；库里只存键与参数。 */
export const workLogText = {
  'zh-CN': {
    title: {
      rat: { ruleTrigger: '行情观察台 · {object}', aiAction: '子鼠 · 行情观察台 · 行情观察' },
      // 播报单独一个带槽位的键：对象由播报那侧从这一批自己的事实给（`calendarBroadcastWorkLogContentOf`），
      // 与取证、解读区分开——那只都用 `aiAction`，否则殿上分不清「播报」与「解读」（Chief 2026-12-11）。
      ox: { aiAction: '丑牛 · 事件监听台 · 事件监听', webBackfill: '丑牛 · 网上取证', calendarBroadcast: '丑牛 · 日历播报 · {object}' },
      tiger: { ruleTrigger: '寅虎 · 情绪交易所 · 情绪判断', aiAction: '寅虎 · 情绪交易所 · 情绪判断' },
      // 对象 = 「日期 + 窗口」这句话：值由 `briefingWorkLogContent` 按这一期自己的语言填，词只在这里。
      rabbit: {
        aiAction: '卯兔 · 日报社 · {editionDate} 版 · 要闻 {newsItems} / 事件 {macroItems}',
        object: '{date} 版 · {hours} 小时窗口'
      },
      // 对象由辰龙的内容模块给（「美债 10Y · 4.92%」/「利率路径 · 某档」），与酉鸡同形；「动作」不承载信息，去掉。
      dragon: { aiAction: '辰龙 · 宏观研究所 · {object}' },
      snake: { aiAction: '巳蛇 · 新闻编辑部 · 写帖' },
      // 对象由资金面的内容函数给（「稳定币 7 日净流 · -12.0 亿」），与子鼠/辰龙/酉鸡同形；
      // 「动作」本身不承载信息，去掉——否则对象写进去也插不进句子（Chief 2026-12-11）。
      goat: { ruleTrigger: '未羊 · 资金账房 · {object}', aiAction: '未羊 · 资金账房 · {object}' },
      monkey: { ruleTrigger: '申猴 · 情报黑市 · 新闻分析', aiAction: '申猴 · 情报黑市 · 新闻分析' },
      rooster: { aiAction: '酉鸡 · {object}' },
      // 对象是「{品种} {事件词} {数值}」（产品经理 2026-12-11 定的唯一格式，前缀已有「合约赌坊」），模板只加这一次前缀。
      dog: { ruleTrigger: '合约赌坊 · {object}', aiAction: '合约赌坊 · {object}' }
    },
    field: {
      rat: { band: '档位', readsState: '读数状态' },
      ox: { slot: '播报档位', itemCount: '条数', deliveryState: '交付结果' },
      tiger: { legs: '六路读数', dataDay: '数据日' },
      rabbit: {
        edition: '期号', missingBlocks: '缺块',
        newsItems: '要闻条数', macroItems: '事件条数', blocksWithContent: '六块中有内容',
        readingsUnavailable: '读数读不到', readingsDisabled: '读数未配置', fundsRowsWithValue: '资金组有值行'
      },
      dragon: { actual: '实际值', forecast: '预期值', previous: '前值' },
      snake: { channels: '发往通道', reviewResult: '过审结果' },
      goat: { stablecoinDataDay: '稳定币数据日', etfTradingDay: 'ETF 数据日', gapCount: '缺口条数' },
      monkey: { strengthTier: '强度档', storyKey: '事件键' },
      rooster: { session: '场次', lateCatchUp: '迟到补跑', focusRef: '当日关注点' },
      dog: { oiWindow: '持仓窗口', fundingWindow: '资金费率窗口', gaps: '缺口' }
    },
    // 详情抽屉里「寅虎 · 情绪交易所 · 情绪研判」的内容区（用户 2026-12-12 批准，按原型 1:1）。
    // 四块：结论 / 读数 / 依据 / 失效条件；值都是「标签：值」里的值，不成句。
    detail: {
      tiger: {
        conclusion: '结论',
        currentState: '当前状态',
        readings: '读数',
        observedAt: '数据时点',
        evidence: '依据',
        invalidation: '失效条件',
        direction: '方向',
        directionLong: '偏多',
        directionShort: '偏空',
        directionRange: '震荡',
        index: '恐惧与贪婪指数',
        bandLabel: '档位',
        change: '与上次发布',
        streak: '档内连续',
        bandMove: '跨档变化',
        skew: '期权情绪',
        divergence: '价格与情绪背离',
        unit: '分',
        band: { extremeFear: '极端恐惧', fear: '恐惧', neutral: '中性', greed: '贪婪', extremeGreed: '极端贪婪' },
        value: {
          number: '{value}',
          points: '{points} 点',
          days: '{days} 天',
          bandSame: '未跨档 · {points} 点',
          bandCross: '{previous}→{band} · {points} 点',
          skewOnly: '25Δ 偏斜 {points} 点',
          skew: '25Δ 偏斜 {points} 点 · 5 日 {change} 点'
        },
        stance: { bearish: '看空', bullish: '看多', unpriced: '未定价' }
      }
    },
    hall: {
      title: '十二生肖殿',
      subtitle: '谁、什么时候、干了什么、成没成',
      action: {
        rat: '行情研判', ox: '日程播报', tiger: '情绪研判', rabbit: '日报编制',
        dragon: '宏观研判', snake: '发稿', horse: '复盘', goat: '资金研判',
        monkey: '新闻分析', rooster: '开盘播报', dog: '持仓研判', pig: '交易研判'
      },
      // 第二行只放对象（用户 2026-12-12）：动作已经在第一行写着，句式里再写一遍「研判/复盘/播报」
      // 就是同一句话说两遍。整行读作：动作（头行）/ 对象（这里）/ 结果（摘要行）。
      subject: '「{object}」',
      objectMissing: '对象未提供',
      // 详情抽屉「子鼠 · 市场状态」那一单（用户 2026-12-12 点头的原型）：方向、强度、触发、读数、失效。
      direction: { bullish: '偏多', bearish: '偏空', neutral: '中性', mixed: '分歧' },
      // 强度是内部 1–5 分：给读者只说底气，不印分数。
      strength: { weak: '证据弱', medium: '证据中等', strong: '证据强' },
      detailTrigger: '触发',
      detailSubject: '对象',
      detailInvalidation: '失效条件',
      // 触发条件一句（数字由渲染层从账本格式化后填进来）：方向按 observedPercent 的符号选下沿/上沿。
      triggerRangeBreakLow: '{leg} {minutes} 分钟收盘 {close}，跌破最近三日下沿 {bound}（越界 {breached}，门槛 {threshold}）',
      triggerRangeBreakHigh: '{leg} {minutes} 分钟收盘 {close}，升破最近三日上沿 {bound}（越界 {breached}，门槛 {threshold}）',
      // 用量（用户 2026-12-12）：行尾一个轻数字，详情四行明细；拿不到就不画。
      // 深评转出标记（用户 2026-12-12）：摘要下方一行小字，不加图标/按钮、不可点。
      transferredDeepReview: '已转深评',
      // 分析正文与触发来源（用户 2026-12-12）：正文是库里那一大块，触发来源必须是人话。
      analysisTitle: '分析',
      triggerTitle: '触发来源',
      usageLine: '{value} tok',
      usageInput: '输入',
      usageOutput: '输出',
      usageCalls: '调用',
      usageCached: '缓存命中',
      usageTokens: '{value} tok',
      usageCallCount: '{count} 次',
      retry: '重试',
      newRecords: '{count} 条新记录',
      unreadable: '有新记录没拉到',
      stalled: '疑似卡住，已 {minutes} 分钟无进展',
      disabled: '未启用',
      ruleTrigger: '触发规则：{rule}',
      usage: '今日用量 {amount}',
      dutyUnreadable: '祖师爷值班 · 值班数据读不到',
      filterOnly: '只看 {name}（点一下取消）',
      noRecordContent: '没有记录内容',
      detailNoContent: '这类任务还没有详情内容',
      bodyExpired: '正文已按保留期清理',
      bodyUnknown: '正文在别的库，本库证不了',
      bodyUnsupported: '这一块结构未知',
      collapsedSummary: '今日 {today} 条 · 正在干 {running} · 今日用量 {usage}',
      collapse: '收起',
      expand: '展开',
      duty: '祖师爷值班：今日 {today} 条，最近 {last}，失败 {failed} 条',
      records: '{count} 条记录',
      reconciled: '补记',
      accountSent: '已发出',
      accountConflict: '记录说失败（以账为准）',
      close: '关闭',
      chiefSelfTest: '测试群能力',
      chiefSelfTestRoom: '群',
      chiefSelfTestSeconds: '用时',
      loadEarlier: '加载更早的记录',
      activityTitle: '正在干活',
      activityEmpty: '现在没有角色在干活',
      cursorReset: '记录已清理，已重新载入',
      openDetail: '打开详情',
      postRun: {
        title: '发稿详情',
        no: '单号',
        demo: '演示数据',
        statusPhone: '手机',
        outcome: { ok: '成稿成功', fail: '成稿未成', run: '进行中', partial: '成稿成功' },
        send: { sent: '已发出', failed: '发送失败', unconfirmed: '无回执', nochannel: '无可用频道', none: '未投递' },
        action: {
          publish: '发布',
          publishHint: '发布动作还没接入',
          copy: '复制帖子文本', copied: '已复制', copyFailed: '复制失败',
          sent: '已发送', pending: '未发送', unconfirmed: '结果不明',
          sendHint: { nochannel: '无可用频道', notyet: '还没走到投递' },
          delivery: { title: '投递明细', channel: '频道', at: '时刻', phone: '手机', result: '结果', retry: '重发次数' }
        },
        phone: { ok: '已送达', unconfirmed: '结果不明', none: '未投递' },
        timelineEmpty: '这一单还没有任何一棒的记录',
        notReported: '数据未上报',
        runningNoSteps: '还在跑，暂时没有可显示的步骤',
        emptyGroup: '暂无记录',
        narrative: {
          judgment: '一句话判断', why: '凭什么', transmit: '它怎么传到钱上',
          wrong: '什么情况下这个判断错', money: '读者该拿钱怎么办',
          post: '这帖长什么样', process: '过程'
        },
        conflict: '记录说失败（以账为准）',
        unrecorded: '未记录',
        unrecordedWhy: { field: '库里没有这个字段', run: '这一单没记' },
        group: { prep: '开工前', products: '产物', collab: '群与协作', deliver: '发布与投递', fail: '失败四件' },
        prep: {
          material: '素材', question: '问题', audience: '受众与标的', conduction: '传导', readings: '关键读数',
          money: '钱怎么办', layout: '版面', candidates: '候选', brief: '简报', args: '论证',
          mood: '心情', identity: '身份', outline: '逻辑大纲'
        },
        outline: {
          beat: '三拍', five: '五段', beatPointers: '落={luo} 断={duan} 收={shou}',
          segment: { title: '标题', fact: '事实', angle: '观点', outlook: '预判', hook: '钩子' }
        },
        products: { review: '审稿', reviewRound: '审稿意见与改稿轮次', oncePassed: '一次过', roundN: '第 {n} 轮', premise: '初判', choice: '选观点', reviewOriginal: '审稿', passed: '过', rejected: '不过', quotes: '引用原文' },
        collab: { group: '群', members: '成员', handover: '交接' },
        deliver: { channel: '频道', at: '时刻', idem: '幂等键', retry: '重发次数', messageId: '外部消息 id' },
        fail: { code: '原因码', group: '群', step: '最后一步', last: '最后一句' }
      },
      stepQueued: '排队中',
      stepPreparing: '准备中',
      stepAnalyzing: '分析中',
      stepPersisting: '写入中',
      stepNotifying: '通知中',
      stepRecovering: '补记中',
      /** 「丑牛事业部」：丑牛带的小弟都归这一组（用户 2026-12-10）。 */
      oxDivision: '丑牛事业部',
      oxDivisionLead: '组长',
      oxDivisionNoActions: '今天没有动作',
      oxDivisionNoMembers: '还没有小弟',
      oxDivisionLastAction: '最近动作',
      oxDivisionStatusIdle: '待命',
      oxDivisionStatusWorking: '干活中',
      oxDivisionStatusDone: '已完成',
      oxDivisionStatusAbandoned: '已放弃',
      oxDivisionStatusArchived: '已归档',
      /** 已归档区（折叠，灰行；30 天无动作由存储那一侧标，不是删）。 */
      oxDivisionArchived: '已归档 · {count}',
      oxDivisionMembersUnreadable: '小弟名单读取失败',
      oxDivisionLoading: '正在读取小弟…',
      /** 情报页右列那块「丑牛事业部」的标题行与折叠。 */
      oxDivisionWorkingCount: '{count} 个在干',
      oxDivisionMore: '还有 {count} 个',
      oxDivisionInfoLabel: '丑牛事业部说明',
      oxDivisionInfoBody: '丑牛带的小弟在这里：补公布时刻、补市场预期、补官网。它们只在本组出现，失败每小时重试、最多 6 次，30 天没有动作就归档。',
      /** 最近一次动作：存的是键 + 参数，句子在这里（可见文案零字面量）。 */
      oxDivisionLastDone: '这一趟完成',
      oxDivisionLastFailed: '失败，{minutes} 分钟后再试',
      oxDivisionLastTimeout: '超时，{minutes} 分钟后再试',
      oxDivisionLastGaveUp: '试了 {attempts} 次，已放弃',
      oxDivisionLastArchived: '30 天没有动作，已归档',
      oxDivisionLastRevived: '重新开始',

      activityUnreadable: '状态未知（读不到）'
    },
    status: {
      queued: '已排队',
      skipped: '已跳过',
      recorded: '只记事件',
      running: '进行中',
      succeeded: '已完成',
      failed: '失败',
      refused: '已拒绝',
      abandoned: '已中止'
    }
  },
  'en-US': {
    title: {
      rat: { ruleTrigger: 'Market state · {object}', aiAction: 'Rat · Market state · market watch' },
      ox: { aiAction: 'Ox · Calendar monitor · event watch', webBackfill: 'Ox · Web evidence', calendarBroadcast: 'Ox · Calendar broadcast · {object}' },
      tiger: { ruleTrigger: 'Tiger · Fear & greed · sentiment check', aiAction: 'Tiger · Fear & greed · sentiment check' },
      rabbit: {
        aiAction: 'Rabbit · Daily briefing · {editionDate} · news {newsItems} / events {macroItems}',
        object: '{date} edition · {hours}h window'
      },
      dragon: { aiAction: 'Dragon · Macro release · {object}' },
      snake: { aiAction: 'Snake · Newsroom · draft post' },
      goat: { ruleTrigger: 'Goat · Capital flows · {object}', aiAction: 'Goat · Capital flows · {object}' },
      monkey: { ruleTrigger: 'Monkey · Top stories · news analysis', aiAction: 'Monkey · Top stories · news analysis' },
      rooster: { aiAction: 'Rooster · {object}' },
      dog: { ruleTrigger: 'Perpetual positioning · {object}', aiAction: 'Perpetual positioning · {object}' }
    },
    field: {
      rat: { band: 'Band', readsState: 'Reading state' },
      ox: { slot: 'Broadcast tier', itemCount: 'Items', deliveryState: 'Delivery' },
      tiger: { legs: 'Six legs', dataDay: 'Data day' },
      rabbit: {
        edition: 'Edition', missingBlocks: 'Missing blocks',
        newsItems: 'News items', macroItems: 'Macro events', blocksWithContent: 'Blocks with content',
        readingsUnavailable: 'Readings unavailable', readingsDisabled: 'Readings not configured', fundsRowsWithValue: 'Fund rows with value'
      },
      dragon: { actual: 'Actual', forecast: 'Forecast', previous: 'Previous' },
      snake: { channels: 'Channels', reviewResult: 'Review result' },
      goat: { stablecoinDataDay: 'Stablecoin data day', etfTradingDay: 'ETF trading day', gapCount: 'Gaps' },
      monkey: { strengthTier: 'Strength tier', storyKey: 'Story key' },
      rooster: { session: 'Session', lateCatchUp: 'Late catch-up', focusRef: 'Focus' },
      dog: { oiWindow: 'Open-interest window', fundingWindow: 'Funding window', gaps: 'Gaps' }
    },
    detail: {
      tiger: {
        conclusion: 'Conclusion',
        currentState: 'Current state',
        readings: 'Readings',
        observedAt: 'Data as of',
        evidence: 'Evidence',
        invalidation: 'Invalidation',
        direction: 'Direction',
        directionLong: 'Long',
        directionShort: 'Short',
        directionRange: 'Range',
        index: 'Fear & greed index',
        bandLabel: 'Band',
        change: 'Since last release',
        streak: 'Days in band',
        bandMove: 'Band change',
        skew: 'Options sentiment',
        divergence: 'Price vs sentiment',
        unit: 'pts',
        band: { extremeFear: 'Extreme fear', fear: 'Fear', neutral: 'Neutral', greed: 'Greed', extremeGreed: 'Extreme greed' },
        value: {
          number: '{value}',
          points: '{points} pts',
          days: '{days} days',
          bandSame: 'Same band · {points} pts',
          bandCross: '{previous} → {band} · {points} pts',
          skewOnly: '25Δ skew {points} pts',
          skew: '25Δ skew {points} pts · 5-day {change} pts'
        },
        stance: { bearish: 'Bearish', bullish: 'Bullish', unpriced: 'Unpriced' }
      }
    },
    hall: {
      title: 'Zodiac hall',
      subtitle: 'Who did what, when, and whether it worked',
      action: {
        rat: 'Market read', ox: 'Calendar briefing', tiger: 'Sentiment read', rabbit: 'Briefing compiled',
        dragon: 'Macro read', snake: 'Filing', horse: 'Review', goat: 'Liquidity read',
        monkey: 'News analysis', rooster: 'Open briefing', dog: 'Position read', pig: 'Trade read'
      },
      // Second line carries the object only (user 2026-12-12): the action is already on the first line.
      subject: '“{object}”',
      direction: { bullish: 'Bullish', bearish: 'Bearish', neutral: 'Neutral', mixed: 'Split' },
      strength: { weak: 'evidence weak', medium: 'evidence moderate', strong: 'evidence strong' },
      detailTrigger: 'Trigger',
      detailSubject: 'Subject',
      detailInvalidation: 'Invalidated by',
      triggerRangeBreakLow: '{leg} closed {close} on the {minutes}-minute bar, below the three-day low {bound} ({breached} past it, {threshold} threshold)',
      triggerRangeBreakHigh: '{leg} closed {close} on the {minutes}-minute bar, above the three-day high {bound} ({breached} past it, {threshold} threshold)',
      retry: 'Retry',
      newRecords: '{count} new records',
      unreadable: 'New records could not be fetched',
      stalled: 'Possibly stuck, no progress for {minutes} minutes',
      disabled: 'Not enabled',
      ruleTrigger: 'Triggered by {rule}',
      usage: 'Today {amount}',
      dutyUnreadable: 'On duty · figures unavailable',
      filterOnly: 'Only {name} (tap to clear)',
      noRecordContent: 'No record content',
      detailNoContent: 'No detail content for this kind of task yet',
      bodyExpired: 'Body was cleared by the retention window',
      bodyUnknown: 'Body lives in another store; cannot verify here',
      bodyUnsupported: 'This part has an unknown shape',
      collapsedSummary: 'Today {today} · {running} running · used {usage}',
      collapse: 'Collapse',
      expand: 'Expand',
      duty: 'Channel master on duty: {today} today, last {last}, {failed} failed',
      objectMissing: 'Object not provided',
      // Usage (user 2026-12-12): one light number on the row, four detail lines; nothing when absent.
      transferredDeepReview: 'Sent for deep review',
      // Analysis body and why it ran (user 2026-12-12).
      analysisTitle: 'Analysis',
      triggerTitle: 'Triggered by',
      usageLine: '{value} tok',
      usageInput: 'Input',
      usageOutput: 'Output',
      usageCalls: 'Calls',
      usageCached: 'Cached',
      usageTokens: '{value} tok',
      usageCallCount: '{count} calls',
      records: '{count} records',
      reconciled: 'backfilled',
      accountSent: 'Sent',
      accountConflict: 'Record says failed (account wins)',
      close: 'Close',
      chiefSelfTest: 'Test group capability',
      chiefSelfTestRoom: 'Group',
      chiefSelfTestSeconds: 'Duration',
      loadEarlier: 'Load earlier records',
      activityTitle: 'Working now',
      activityEmpty: 'No role is working right now',
      cursorReset: 'Records were cleaned up; reloaded',
      openDetail: 'Open details',
      postRun: {
        title: 'Post run',
        no: 'Order',
        demo: 'Demo data',
        statusPhone: 'Phone',
        outcome: { ok: 'Draft ready', fail: 'Draft failed', run: 'Running', partial: 'Draft ready' },
        send: { sent: 'Sent', failed: 'Send failed', unconfirmed: 'No receipt', nochannel: 'No channel', none: 'Not sent' },
        action: {
          publish: 'Publish',
          publishHint: 'Publish action is not wired yet',
          copy: 'Copy post text', copied: 'Copied', copyFailed: 'Copy failed',
          sent: 'Sent', pending: 'Not sent', unconfirmed: 'Unconfirmed',
          sendHint: { nochannel: 'No channel available', notyet: 'Not delivered yet' },
          delivery: { title: 'Delivery', channel: 'Channel', at: 'At', phone: 'Phone', result: 'Result', retry: 'Retries' }
        },
        phone: { ok: 'Delivered', unconfirmed: 'Unconfirmed', none: 'Not delivered' },
        timelineEmpty: 'No step recorded for this run yet',
        notReported: 'Data not reported',
        runningNoSteps: 'Still running; no steps to show yet',
        emptyGroup: 'No records yet',
        narrative: {
          judgment: 'The call', why: 'Why we think so', transmit: 'How it reaches the money',
          wrong: 'What would make us wrong', money: 'What the reader should do',
          post: 'What the post looks like', process: 'Process'
        },
        conflict: 'Record says failed (account wins)',
        unrecorded: 'Not recorded',
        unrecordedWhy: { field: 'The database has no such field', run: 'This run did not record it' },
        group: { prep: 'Before work', products: 'Products', collab: 'Group', deliver: 'Delivery', fail: 'Failures' },
        prep: {
          material: 'Material', question: 'Question', audience: 'Audience', conduction: 'Transmission', readings: 'Readings',
          money: 'Money plan', layout: 'Layout', candidates: 'Candidates', brief: 'Brief', args: 'Arguments',
          mood: 'Mood', identity: 'Identity', outline: 'Outline'
        },
        outline: {
          beat: 'Beats', five: 'Five parts', beatPointers: 'open={luo} turn={duan} close={shou}',
          segment: { title: 'Title', fact: 'Fact', angle: 'View', outlook: 'Outlook', hook: 'Hook' }
        },
        products: { review: 'Review', reviewRound: 'Review rounds', oncePassed: 'Passed first time', roundN: 'Round {n}', premise: 'First read', choice: 'Choice', reviewOriginal: 'Review text', passed: 'passed', rejected: 'rejected', quotes: 'Original texts' },
        collab: { group: 'Group', members: 'Members', handover: 'Handover' },
        deliver: { channel: 'Channel', at: 'At', idem: 'Idempotency key', retry: 'Retries', messageId: 'External message id' },
        fail: { code: 'Reason code', group: 'Group', step: 'Last step', last: 'Last line' }
      },
      stepQueued: 'Queued',
      stepPreparing: 'Preparing',
      stepAnalyzing: 'Analyzing',
      stepPersisting: 'Saving',
      stepNotifying: 'Notifying',
      stepRecovering: 'Backfilling',
      oxDivision: 'Ox division',
      oxDivisionLead: 'Lead',
      oxDivisionNoActions: 'No actions today',
      oxDivisionNoMembers: 'No assistants yet',
      oxDivisionLastAction: 'Last action',
      oxDivisionStatusIdle: 'Idle',
      oxDivisionStatusWorking: 'Working',
      oxDivisionStatusDone: 'Done',
      oxDivisionStatusAbandoned: 'Given up',
      oxDivisionStatusArchived: 'Archived',
      oxDivisionArchived: 'Archived · {count}',
      oxDivisionMembersUnreadable: 'Could not read the assistant list',
      oxDivisionLoading: 'Loading assistants…',
      oxDivisionWorkingCount: '{count} working',
      oxDivisionMore: '{count} more',
      oxDivisionInfoLabel: 'About the Ox division',
      oxDivisionInfoBody: 'The assistants the Ox runs: release times, consensus, and official pages. They stay inside this division; a failure retries hourly up to 6 times, and 30 idle days archive them.',
      oxDivisionLastDone: 'Finished this run',
      oxDivisionLastFailed: 'Failed; retry in {minutes} min',
      oxDivisionLastTimeout: 'Timed out; retry in {minutes} min',
      oxDivisionLastGaveUp: 'Gave up after {attempts} tries',
      oxDivisionLastArchived: 'Archived after 30 days idle',
      oxDivisionLastRevived: 'Restarted',

      activityUnreadable: 'Status unknown (unreadable)'
    },
    status: {
      queued: 'Queued',
      skipped: 'Skipped',
      recorded: 'Recorded only',
      running: 'Running',
      succeeded: 'Succeeded',
      failed: 'Failed',
      refused: 'Refused',
      abandoned: 'Abandoned'
    }
  }
} as const
