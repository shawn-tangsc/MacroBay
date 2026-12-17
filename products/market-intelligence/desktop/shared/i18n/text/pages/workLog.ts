/* 十二生肖殿的行标题与状态词：键在这里、句子在这里，两语各一份；库里只存键与参数。 */
export const workLogText = {
  'zh-CN': {
    title: {
      rat: { ruleTrigger: '行情观察台 · {object}', aiAction: '子鼠 · 行情观察台 · 行情观察', sourceCollection: '子鼠 · 行情观察台 · 定时采集 · {source}' },
      // 播报单独一个带槽位的键：对象由播报那侧从这一批自己的事实给（`calendarBroadcastWorkLogContentOf`），
      // 与取证、解读区分开——那只都用 `aiAction`，否则殿上分不清「播报」与「解读」（Chief 2026-12-11）。
      // 解读那一行：有对象用带槽位的 `.interpretation`；拿不到对象走 `.interpretationNoObject`
      // （无槽位）——模板里留着 `{object}` 会把占位原样印出来（2026-12-15）。
      ox: { aiAction: '丑牛 · 事件监听台 · 事件监听', webBackfill: '丑牛 · 网上取证 · {object}', calendarBroadcast: '丑牛 · 日历播报 · {object}', interpretation: '丑牛 · 发布解读 · {object}', interpretationNoObject: '丑牛 · 发布解读', sourceCollection: '丑牛 · 事件监听台 · 定时采集 · {source}' },
      tiger: { ruleTrigger: '寅虎 · 情绪交易所 · 情绪判断', aiAction: '寅虎 · 情绪交易所 · 情绪判断', sourceCollection: '寅虎 · 情绪交易所 · 定时采集 · {source}' },
      // 对象 = 「日期 + 窗口」这句话：值由 `briefingWorkLogContent` 按这一期自己的语言填，词只在这里。
      rabbit: {
        aiAction: '卯兔 · 日报社 · {editionDate} 版 · 要闻 {newsItems} / 事件 {macroItems}',
        object: '{date} 版 · {hours} 小时窗口'
      },
      // 对象由辰龙的内容模块给（「美债 10Y · 4.92%」/「利率路径 · 某档」），与酉鸡同形；「动作」不承载信息，去掉。
      dragon: { aiAction: '辰龙 · 宏观研究所 · {object}', sourceCollection: '辰龙 · 宏观研究所 · 定时采集 · {source}' },
      snake: { aiAction: '巳蛇 · 新闻编辑部 · 写帖' },
      // 对象由资金面的内容函数给（「稳定币 7 日净流 · -12.0 亿」），与子鼠/辰龙/酉鸡同形；
      // 「动作」本身不承载信息，去掉——否则对象写进去也插不进句子（Chief 2026-12-11）。
      goat: { ruleTrigger: '未羊 · 资金账房 · {object}', aiAction: '未羊 · 资金账房 · {object}', sourceCollection: '未羊 · 资金账房 · 定时采集 · {source}' },
      monkey: { ruleTrigger: '申猴 · 情报黑市 · 新闻分析', aiAction: '申猴 · 情报黑市 · 新闻分析', sourceCollection: '申猴 · 情报黑市 · 定时采集 · {source}' },
      rooster: { aiAction: '酉鸡 · {object}' },
      // 对象是「{品种} {事件词} {数值}」（产品经理 2026-12-11 定的唯一格式，前缀已有「合约赌坊」），模板只加这一次前缀。
      dog: { ruleTrigger: '合约赌坊 · {object}', aiAction: '合约赌坊 · {object}', sourceCollection: '戌狗 · 合约赌坊 · 定时采集 · {source}' }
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
      rooster: {
        session: '场次', lateCatchUp: '迟到补跑', focusRef: '当日关注点',
        // 库里存码、这里存句子（`valueKeys` 指过来）；抽屉不许把 `asia` 原样印给读者。
        value: { asia: '亚洲', europe: '欧洲', us: '美洲' }
      },
      // 布尔格子的两个词只此一处：写侧存 true/false，读侧按它翻。
      boolean: { yes: '是', no: '否' },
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
        monkey: '新闻分析', rooster: '开盘播报', dog: '持仓研判', pig: '交易研判',
        'channel-bot': '频道应答'
      },
      /* 祖师爷 · 频道应答（2026-12-18）：每次频道入站应答一条工作记录。 */
      channelReply: '频道应答',
      channelReplyReason: '失败原因',
      // 第二行只放对象（用户 2026-12-12）：动作已经在第一行写着，句式里再写一遍「研判/复盘/播报」
      // 就是同一句话说两遍。整行读作：动作（头行）/ 对象（这里）/ 结果（摘要行）。
      subject: '「{object}」',
      objectMissing: '对象未提供',
      actorUnknown: '未知角色',
      // 详情抽屉「子鼠 · 市场状态」那一单（用户 2026-12-12 点头的原型）：方向、强度、触发、读数、失效。
      direction: { bullish: '偏多', bearish: '偏空', range: '震荡', undecided: '暂不判断', neutral: '中性', mixed: '分歧' },
      // 强度是内部 1–5 分：给读者只说底气，不印分数。
      strength: { weak: '证据弱', medium: '证据中等', strong: '证据强' },
      detailTrigger: '触发',
      detailSubject: '对象',
      detailInvalidation: '失效条件',
      // 盘中详情页（用户 2026-12-15 拍板，原型 2026-12-14-zishu-intraday-detail-v1）：这次的读数与缺口。
      detailReads: '这次的读数',
      detailReadsWindow24h: '24 小时',
      detailReadsMissing: '这次没读到：{legs}',
      legBitcoin: '比特币', legEthereum: '以太坊', legNasdaq: '纳指', legDollar: '美元', legGold: '黄金',
      legIndexProxy: 'QQQ 代理',
      // 八步（用户 2026-12-15 原型 v2「它是怎么想到的」）：id 与顺序在 store/marketStateStepNames，这里只有读者名。
      detailTrace: '它是怎么想到的',
      detailTraceMeta: '{count} 步',
      detailJudgedUndecided: '判不出',
      detailStepMove: '谁在动', detailStepNature: '是什么结构', detailStepSync: '来路',
      detailStepWatch: '什么时候作废', detailStepDirection: '方向', detailStepConclusion: '结论',
      detailStepAction: '动作', detailStepReport: '整理成报道',
      // 触发条件一句（数字由渲染层从账本格式化后填进来）：方向按 observedPercent 的符号选下沿/上沿。
      triggerRangeBreakLow: '{leg} {minutes} 分钟收盘 {close}，跌破最近三日下沿 {bound}（越界 {breached}，门槛 {threshold}）',
      triggerRangeBreakHigh: '{leg} {minutes} 分钟收盘 {close}，升破最近三日上沿 {bound}（越界 {breached}，门槛 {threshold}）',
      // 用量（用户 2026-12-12）：行尾一个轻数字，详情四行明细；拿不到就不画。
      // 深评转出标记（用户 2026-12-12）：摘要下方一行小字，不加图标/按钮、不可点。
      // 新闻分析详情页（用户 2026-12-13 定稿，原型 v2）：缺块不画、不留空标题；技术元数据只在折叠里。
      naWhy: '为什么值得分析',
      naMagnitude: '量级',
      naSystemic: '系统节点',
      naSensitivity: '市场敏感度',
      naS1: 'S1 规模',
      naS2: 'S2 波及范围',
      naS3: 'S3 结构性',
      naS4: 'S4 罕见度',
      naS5: 'S5 时效',
      naScoreFormula: '清单总分 {score} = {formula}',
      naOfTen: '/10',
      naYes: '是',
      naNo: '否',
      naHigh: '高',
      naMedium: '中',
      naLow: '低',
      naAudienceTitle: '谁最关心',
      naEconomicTitle: '经济影响',
      naExtractedTitle: '这条新闻拆出了什么',
      naEventKind: '事件类',
      naEntities: '涉及实体',
      naQuotes: '原文引句',
      naDataTitle: '数据面',
      naCaveats: '数据警示',
      naSources: '源健康',
      naScoringTitle: '评分组成',
      naScoringCount: '{count} 项',
      naParsedLabel: '代码解析到',
      naMismatchLabel: '解析值不同',
      naGateTitle: '三档判定',
      naGatePass: '达标',
      naGateFail: '未达标',
      naTriggerSignal: '触发依据',
      naSeverity: '严重度',
      naTransmission: '传导机制',
      naReads: '读数核对',
      naInvalidation: '什么情况下这个看法会变',
      naDeepReview: '要不要转深评',
      naDeepReviewYes: '要转',
      naDeepReviewNo: '不转',
      naQaTitle: '原始问答',
      naQaCount: '{count} 问',
      naQaAsk: '题面要点',
      naQaAnswer: '原文答复',
      naMetaTitle: '这次怎么跑了',
      naAsOf: '数据截止',
      naFacts: '事实',
      naEvidence: '证据',
      naMissing: '缺的域',
      naModel: '模型',
      naCalls: '调用',
      naUsage: '用量',
      naSepColon: '：',
      naSepDot: ' · ',
      naListSeparator: '、',
      naEmptyAll: '数据未上报',
      naUnreadable: '这块读不到',
      naEmptyGroup: '暂无记录',
      naMissingField: '未记录 · 字段未落',
      naCountUnit: '条',
      naTimesUnit: '次',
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
      // 兜底监看（用户 2026-12-14）：记录还在跑时药丸跟 monitor.state 走；停住的行第二行给原因。
      monitorStalled: '停住了',
      // 详情「最后进展」一行：时刻必有，`active` 时后面跟「为什么算进展」那句。
      lastProgress: '最后进展：{time}',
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
      chiefSelfTest: '测试群能力', chiefDispatch: '小道童 · 派活 · {target}', chiefOpenGroup: '小道童 · 开群', chiefAddMembers: '小道童 · 拉人进群', chiefFallbackFinish: '小道童 · 兜底收口',
      chiefSelfTestRoom: '群', chiefTarget: '交给', chiefReason: '原因',
      groupEmpty: '暂无记录',
      chiefSelfTestSeconds: '用时',
      loadEarlier: '加载更早的记录',
      activityTitle: '正在干活',
      activityEmpty: '现在没有角色在干活',
      cursorReset: '记录已清理，已重新载入',
      openDetail: '打开详情',
      /** 失败行第二行翻不出人话时的那句（用户 2026-12-13：失败必须带原因）。 */
      failedReasonUnrecorded: '未记录原因',
      postRun: {
        title: '发稿详情',
        no: '单号',
        demo: '演示数据',
        statusPhone: '手机',
        outcome: { ok: '成稿成功', fail: '成稿未成', run: '进行中', partial: '部分完成', refused: '本次不写' },
        send: { sent: '已发出', failed: '发送失败', unconfirmed: '无回执', nochannel: '无可用频道', none: '未投递' },
        action: {
          publish: '发布',
          publishHint: '发布动作还没接入',
          copy: '复制帖子文本', copied: '已复制', copyFailed: '复制失败',
          sent: '已发送', pending: '未发送', unconfirmed: '结果不明',
          sendHint: { nochannel: '无可用频道', notyet: '还没走到投递' },
          delivery: { title: '投递明细', channel: '频道', at: '时刻', phone: '手机', result: '结果', retry: '重发次数' }
        },
        phone: { ok: '已送达', unconfirmed: '结果不明', none: '未投递', notDelivered: '未送达' },
        timelineEmpty: '这一单还没有任何一棒的记录',
        notReported: '数据未上报',
        runningNoSteps: '还在跑，暂时没有可显示的步骤',
        emptyGroup: '暂无记录',
        /** ⑧ 回执六项（契约 `payload.receipt`，2026-12-14 架构师定稿）：定长、原文、不切不截。 */
        /** 回执六项：键名是 ASCII（读屏与 aria 键要能用），项名照契约的六个中文键由读者表对接。 */
        receipt: {
          hook: '爆点', call: '判断', evidence: '依据',
          counterEvidence: '反证', invalidation: '失效条件', identity: '身份'
        },
        /** 过程行：这一棒一共交过几次（用户 2026-12-14：光秃秃的「×5」看不懂）。 */
        stepTimes: '交过 {count} 次',
        narrative: {
          judgment: '一句话判断', why: '凭什么', transmit: '它怎么传到钱上',
          wrong: '什么情况下这个判断错', money: '读者该拿钱怎么办',
          post: '这帖长什么样', process: '过程'
        },
        conflict: '记录说失败（以账为准）',
        /** 角色名对不上真名（写手占位／裸键）时的中立名（2026-12-14 规格 §2 ②）。 */
        actorUnknown: '未知角色',
        unrecorded: '未记录',
        unrecordedWhy: { field: '库里没有这个字段', run: '这一单没记', fieldShort: '字段未落' },
        group: {
          prep: '开工前', products: '产物', collab: '群与协作', deliver: '发布与投递', fail: '失败四件',
          judgement: '判断', material: '素材', outline: '大纲', review: '审稿', receipt: '回执'
        },
        prep: {
          material: '素材', question: '问题', audience: '受众与标的', conduction: '传导', readings: '关键读数',
          money: '钱怎么办', layout: '版面', candidates: '候选', brief: '简报', args: '论证',
          mood: '心情', identity: '身份', outline: '逻辑大纲',
          /** 动笔前三样分析（用户 2026-12-15：要能上报、详情里看得到）。 */
          pain: '痛点', itch: '痒点', payoff: '爽点'
        },
        /** ③ 判断／④ 素材／⑦ 审稿（2026-12-14 界面设计定稿规格 §5）。 */
        judgement: {
          initial: '初判', reader: '申猴解读', can: '能出', cannot: '不能出', aspects: '要看哪些方面',
          style: '体裁', styleDefaulted: '（按默认）', styleDefaultedNote: '初判没定体裁，按默认走',
          form: { opinionComment: '观点评论' },
          writer: '写手', unavailable: '这份解读没读到', fallback: '按评分判断'
        },
        material: {
          title: '素材标题', source: '来源与链接', publishedAt: '发布时间',
          fact: '事实句', quotes: '原文引句', readings: '读数明细', conduction: '传导', invalidation: '失效条件'
        },
        review: {
          stage: { card: '审卡与大纲', draft: '审正文', title: '审标题' },
          verdict: '结论', reason: '理由', rounds: '改稿轮次'
        },
        /** 过程行里同一棒改过：行首「第 N 次」。 */
        outline: {
          judgment: '判断', data: '数据', conversion: '换算', action: '行动', cost: '成本与门槛', sentiment: '情绪落点',
          segmentNo: '第 {n} 段',
          beat: '三拍', five: '五段', beatPointers: '落={luo} 断={duan} 收={shou}',
          segment: { title: '标题', fact: '事实', angle: '观点', outlook: '预判', hook: '钩子' }
        },
        products: { review: '审稿', reviewRound: '审稿意见与改稿轮次', oncePassed: '一次过', roundN: '第 {n} 轮', premise: '初判', choice: '选观点', reviewOriginal: '审稿', passed: '过', rejected: '不过', quotes: '引用原文' },
        collab: { group: '群', members: '成员', handover: '交接' },
        deliver: { channel: '频道', at: '时刻', idem: '幂等键', retry: '重发次数', messageId: '外部消息 id', phoneChannel: '手机（测试链路）', channelPhone: '手机', elapsed: '用时' },
        unit: { seconds: '{count} 秒' },
        /** 投递那条轴的四值（用户 2026-12-14：稿成不成与推没推到手机是两件事）。 */
        deliverState: { sent: '已发出', failed: '未发出', unconfirmed: '发出但没回执', nochannel: '无可用频道' },
        fail: { code: '原因码', group: '群', step: '最后一步', last: '最后一句', stepUnknown: '未知步骤' }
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

      /* zsh 监听帧的流水行（§9.5）：由写记录时顺带写；是谁/干了什么取行标题，结果是状态词。 */
      stream: {
        handoff: '已交给 {name}',
        acceptedFrom: '从 {name} 接手',
        line: '{title} · {result}',
        unknownActor: '未知角色'
      },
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
      abandoned: '已中止',
      stopped: '已中止'
    }
  },
  'en-US': {
    title: {
      rat: { ruleTrigger: 'Market state · {object}', aiAction: 'Rat · Market state · market watch', sourceCollection: 'Rat · Market state · scheduled collection · {source}' },
      ox: { aiAction: 'Ox · Calendar monitor · event watch', webBackfill: 'Ox · Web evidence · {object}', calendarBroadcast: 'Ox · Calendar broadcast · {object}', interpretation: 'Ox · Release interpretation · {object}', interpretationNoObject: 'Ox · Release interpretation', sourceCollection: 'Ox · Calendar monitor · scheduled collection · {source}' },
      tiger: { ruleTrigger: 'Tiger · Fear & greed · sentiment check', aiAction: 'Tiger · Fear & greed · sentiment check', sourceCollection: 'Tiger · Fear & greed · scheduled collection · {source}' },
      rabbit: {
        aiAction: 'Rabbit · Daily briefing · {editionDate} · news {newsItems} / events {macroItems}',
        object: '{date} edition · {hours}h window'
      },
      dragon: { aiAction: 'Dragon · Macro release · {object}', sourceCollection: 'Dragon · Macro research · scheduled collection · {source}' },
      snake: { aiAction: 'Snake · Newsroom · draft post' },
      goat: { ruleTrigger: 'Goat · Capital flows · {object}', aiAction: 'Goat · Capital flows · {object}', sourceCollection: 'Goat · Capital flows · scheduled collection · {source}' },
      monkey: { ruleTrigger: 'Monkey · Top stories · news analysis', aiAction: 'Monkey · Top stories · news analysis', sourceCollection: 'Monkey · Top stories · scheduled collection · {source}' },
      rooster: { aiAction: 'Rooster · {object}' },
      dog: { ruleTrigger: 'Perpetual positioning · {object}', aiAction: 'Perpetual positioning · {object}', sourceCollection: 'Dog · Perpetual positioning · scheduled collection · {source}' }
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
      rooster: {
        session: 'Session', lateCatchUp: 'Late catch-up', focusRef: 'Focus',
        value: { asia: 'Asia', europe: 'Europe', us: 'Americas' }
      },
      boolean: { yes: 'Yes', no: 'No' },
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
        monkey: 'News analysis', rooster: 'Open briefing', dog: 'Position read', pig: 'Trade read',
        'channel-bot': 'Channel reply'
      },
      channelReply: 'Channel reply',
      channelReplyReason: 'Failure reason',
      // Second line carries the object only (user 2026-12-12): the action is already on the first line.
      subject: '“{object}”',
      direction: { bullish: 'Bullish', bearish: 'Bearish', range: 'Range', undecided: 'Not judged', neutral: 'Neutral', mixed: 'Split' },
      strength: { weak: 'evidence weak', medium: 'evidence moderate', strong: 'evidence strong' },
      detailTrigger: 'Trigger',
      detailSubject: 'Subject',
      detailInvalidation: 'Invalidated by',
      detailReads: 'Readings this round',
      detailReadsWindow24h: '24h',
      detailReadsMissing: 'Not read this time: {legs}',
      legBitcoin: 'Bitcoin', legEthereum: 'Ethereum', legNasdaq: 'Nasdaq', legDollar: 'Dollar', legGold: 'Gold',
      legIndexProxy: 'QQQ proxy',
      detailTrace: 'How it got there',
      detailTraceMeta: '{count} steps',
      detailJudgedUndecided: 'Cannot judge',
      detailStepMove: 'Who moved', detailStepNature: 'What shape', detailStepSync: 'Where it came from',
      detailStepWatch: 'What voids it', detailStepDirection: 'Direction', detailStepConclusion: 'Conclusion',
      detailStepAction: 'Action', detailStepReport: 'Written up',
      triggerRangeBreakLow: '{leg} closed {close} on the {minutes}-minute bar, below the three-day low {bound} ({breached} past it, {threshold} threshold)',
      triggerRangeBreakHigh: '{leg} closed {close} on the {minutes}-minute bar, above the three-day high {bound} ({breached} past it, {threshold} threshold)',
      retry: 'Retry',
      newRecords: '{count} new records',
      unreadable: 'New records could not be fetched',
      stalled: 'Possibly stuck, no progress for {minutes} minutes',
      monitorStalled: 'Stalled',
      lastProgress: 'Last progress: {time}',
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
      actorUnknown: 'Unknown role',
      // Usage (user 2026-12-12): one light number on the row, four detail lines; nothing when absent.
      // News-analysis detail page (user 2026-12-13, prototype v2): missing blocks are not drawn; tech metadata lives in the folds.
      naWhy: 'Why it was analysed',
      naMagnitude: 'Magnitude',
      naSystemic: 'Systemic node',
      naSensitivity: 'Market sensitivity',
      naS1: 'S1 Scale',
      naS2: 'S2 Reach',
      naS3: 'S3 Structural',
      naS4: 'S4 Rarity',
      naS5: 'S5 Timeliness',
      naScoreFormula: 'Checklist score {score} = {formula}',
      naOfTen: '/10',
      naYes: 'Yes',
      naNo: 'No',
      naHigh: 'High',
      naMedium: 'Medium',
      naLow: 'Low',
      naAudienceTitle: 'Who cares most',
      naEconomicTitle: 'Economic impact',
      naExtractedTitle: 'What this story yielded',
      naEventKind: 'Event kind',
      naEntities: 'Entities',
      naQuotes: 'Quotes',
      naDataTitle: 'Data behind it',
      naCaveats: 'Data caveats',
      naSources: 'Sources healthy',
      naScoringTitle: 'How scoring went',
      naScoringCount: '{count} rows',
      naParsedLabel: 'Parsed by code',
      naMismatchLabel: 'Parsed value differs',
      naGateTitle: 'Gate verdicts',
      naGatePass: 'passes',
      naGateFail: 'below the bar',
      naTriggerSignal: 'Why it ran',
      naSeverity: 'Severity',
      naTransmission: 'Transmission mechanism',
      naReads: 'Readings checked',
      naInvalidation: 'What would change this view',
      naDeepReview: 'Send for deep review?',
      naDeepReviewYes: 'Yes',
      naDeepReviewNo: 'No',
      naQaTitle: 'Raw Q&A',
      naQaCount: '{count} questions',
      naQaAsk: 'Question',
      naQaAnswer: 'Answer, verbatim',
      naMetaTitle: 'How this run went',
      naAsOf: 'Data as of',
      naFacts: 'Facts',
      naEvidence: 'Evidence',
      naMissing: 'Missing domains',
      naModel: 'Model',
      naCalls: 'Calls',
      naUsage: 'Usage',
      naSepColon: ': ',
      naSepDot: ' · ',
      naListSeparator: ', ',
      naEmptyAll: 'Data was not reported',
      naUnreadable: 'This part could not be read',
      naEmptyGroup: 'No record',
      naMissingField: 'Not recorded · field absent',
      naCountUnit: 'items',
      naTimesUnit: 'times',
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
      chiefSelfTest: 'Test group capability', chiefDispatch: 'Xiao Daotong · Dispatch · {target}', chiefOpenGroup: 'Xiao Daotong · Open group', chiefAddMembers: 'Xiao Daotong · Add members', chiefFallbackFinish: 'Xiao Daotong · Fallback finish',
      chiefSelfTestRoom: 'Group', chiefTarget: 'Target', chiefReason: 'Reason',
      groupEmpty: 'No records yet',
      chiefSelfTestSeconds: 'Duration',
      loadEarlier: 'Load earlier records',
      activityTitle: 'Working now',
      activityEmpty: 'No role is working right now',
      cursorReset: 'Records were cleaned up; reloaded',
      openDetail: 'Open details',
      failedReasonUnrecorded: 'Reason not recorded',
      postRun: {
        title: 'Post run',
        no: 'Order',
        demo: 'Demo data',
        statusPhone: 'Phone',
        outcome: { ok: 'Draft ready', fail: 'Draft failed', run: 'Running', partial: 'Partly done', refused: 'Not written this time' },
        send: { sent: 'Sent', failed: 'Send failed', unconfirmed: 'No receipt', nochannel: 'No channel', none: 'Not sent' },
        action: {
          publish: 'Publish',
          publishHint: 'Publish action is not wired yet',
          copy: 'Copy post text', copied: 'Copied', copyFailed: 'Copy failed',
          sent: 'Sent', pending: 'Not sent', unconfirmed: 'Unconfirmed',
          sendHint: { nochannel: 'No channel available', notyet: 'Not delivered yet' },
          delivery: { title: 'Delivery', channel: 'Channel', at: 'At', phone: 'Phone', result: 'Result', retry: 'Retries' }
        },
        phone: { ok: 'Delivered', unconfirmed: 'Unconfirmed', none: 'Not delivered', notDelivered: 'Not delivered' },
        timelineEmpty: 'No step recorded for this run yet',
        notReported: 'Data not reported',
        runningNoSteps: 'Still running; no steps to show yet',
        emptyGroup: 'No records yet',
        receipt: {
          hook: 'Hook', call: 'The call', evidence: 'Evidence',
          counterEvidence: 'Counter-evidence', invalidation: 'Invalidation', identity: 'Identity'
        },
        stepTimes: 'submitted {count} times',
        narrative: {
          judgment: 'The call', why: 'Why we think so', transmit: 'How it reaches the money',
          wrong: 'What would make us wrong', money: 'What the reader should do',
          post: 'What the post looks like', process: 'Process'
        },
        conflict: 'Record says failed (account wins)',
        actorUnknown: 'Unknown role',
        unrecorded: 'Not recorded',
        unrecordedWhy: { field: 'The database has no such field', run: 'This run did not record it', fieldShort: 'field not landed' },
        group: {
          prep: 'Before work', products: 'Products', collab: 'Group', deliver: 'Delivery', fail: 'Failures',
          judgement: 'Judgement', material: 'Material', outline: 'Outline', review: 'Reviews', receipt: 'Receipt'
        },
        prep: {
          material: 'Material', question: 'Question', audience: 'Audience', conduction: 'Transmission', readings: 'Readings',
          money: 'Money plan', layout: 'Layout', candidates: 'Candidates', brief: 'Brief', args: 'Arguments',
          mood: 'Mood', identity: 'Identity', outline: 'Outline',
          pain: 'Pain', itch: 'Itch', payoff: 'Payoff'
        },
        judgement: {
          initial: 'Initial call', reader: 'Monkey reading', can: 'Can write', cannot: 'Cannot write', aspects: 'What to look at',
          style: 'Format', styleDefaulted: '(default)', styleDefaultedNote: 'The initial call named no format; the default was used',
          form: { opinionComment: 'Opinion comment' },
          writer: 'Writer', unavailable: 'This reading was not loaded', fallback: 'Score fallback'
        },
        material: {
          title: 'Material title', source: 'Source and link', publishedAt: 'Published',
          fact: 'Fact sentence', quotes: 'Quotes', readings: 'Readings', conduction: 'Transmission', invalidation: 'What would change it'
        },
        review: { stage: { card: 'Card and outline', draft: 'Draft', title: 'Title' }, verdict: 'Verdict', reason: 'Reason', rounds: 'Rounds' },
        outline: {
          judgment: 'Judgement', data: 'Data', conversion: 'Conversion', action: 'Action', cost: 'Cost and threshold', sentiment: 'Sentiment',
          segmentNo: 'Segment {n}',
          beat: 'Beats', five: 'Five parts', beatPointers: 'open={luo} turn={duan} close={shou}',
          segment: { title: 'Title', fact: 'Fact', angle: 'View', outlook: 'Outlook', hook: 'Hook' }
        },
        products: { review: 'Review', reviewRound: 'Review rounds', oncePassed: 'Passed first time', roundN: 'Round {n}', premise: 'First read', choice: 'Choice', reviewOriginal: 'Review text', passed: 'passed', rejected: 'rejected', quotes: 'Original texts' },
        collab: { group: 'Group', members: 'Members', handover: 'Handover' },
        deliver: { channel: 'Channel', at: 'At', idem: 'Idempotency key', retry: 'Retries', messageId: 'External message id', phoneChannel: 'Phone (test line)', channelPhone: 'Phone', elapsed: 'Duration' },
        unit: { seconds: '{count}s' },
        deliverState: { sent: 'Sent', failed: 'Not sent', unconfirmed: 'Sent, no receipt', nochannel: 'No channel' },
        fail: { code: 'Reason code', group: 'Group', step: 'Last step', last: 'Last line', stepUnknown: 'Unknown step' }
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

      stream: {
        handoff: 'Handed to {name}',
        acceptedFrom: 'Accepted from {name}',
        line: '{title} · {result}',
        unknownActor: 'Unknown role'
      },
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
      abandoned: 'Abandoned',
      stopped: 'Abandoned'
    }
  }
} as const
