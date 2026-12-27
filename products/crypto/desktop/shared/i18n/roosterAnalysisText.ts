/**
 * 酉鸡 · 完整分析 / 往期定调 / 任务抽屉 的可见文案（中英各一套）。
 *
 * 只放固定标签、固定状态句与固定结构句；读数、主线、依据正文、反证、观察点等内容
 * 由读模型给（数据），不在文案表里造句子。
 */
export const roosterAnalysisText = {
  'zh-CN': {
    nav: { past: '往期定调', analysis: '完整分析' },
    page: { brand: '酉鸡 · 跨资产策略师', badge: 'CROSS-ASSET STRATEGIST', sub: '每天 08:00 给 BTC / ETH 一份 24 小时定调，不下单、不读账户' },
    asset: { btc: 'BTC', eth: 'ETH' },
    common: {
      close: '关闭', missingData: '缺的数据', notAvailable: '读不到', retry: '重新读取', loading: '正在读取…', none: '没有', dash: '—', separator: '；', colon: '：', listSeparator: '、', frozenSource: '这一版冻结读数', sourceAt: '{owner} · 截至 {time}', sourceNoTime: '{owner}', sourceMissing: '来源没读到',
      sourceOwner: { 'market-watch': '行情', 'macro-research': '利率', derivatives: '衍生品', 'funds-ledger': '资金面', sentiment: '情绪', 'event-watch': '日程', 'market-open': '盘口' },
      sourceGroup: { rates: '利率', usd: '美元', gold: '黄金', ndx: '纳指', derivatives: '衍生品', funds: '资金面', sentiment: '情绪', calendar: '日程', 'cross-asset': '跨资产', other: '其他读数' }
    },
    formats: {
      usdLarge: '${value}B', usdTrillion: '${value}T', usdMid: '${value}M', usdThousand: '${value}K', usdPlain: '${value}',
      netInflow: '净流入 {value}', netOutflow: '净流出 {value}', netFlat: '净流持平',
      change24h: '24 小时 {value}', withBand: '{value}（{band}）',
      bp: '{value}bp', pp: '{value}pp', percent: '{value}%', fundingRate: '{value}%', fundingTiny: '<0.0001%', fundingTinyNegative: '> −0.0001%',
      volPoints: '{value} 波动点', points: '{value} 点', total24h: '24 小时合计 {value}',
      signPlus: '+{value}', signMinus: '−{value}', tagSeparator: ' · '
    },
    reason: {
      notWired: '这一版没接这个数据', readFailed: '这一次没读到', noSeries: '这版快照没有这条序列',
      empty: '确实没有', closed: '休市', disabled: '未启用', unknown: '没读到（原因没记录）'
    },
    state: {
      loading: '正在读取开盘定调…',
      notYetTitle: '今天 08:00 的定调还没出',
      notYetBody: '每天 08:00（你所在的时区）会自动出一次；出了之后会显示在这里。',
      failedTitle: '今天 08:00 的定调没出来',
      failedBody: '原因：{reason}。今天不拿旧稿顶替；今天不再自动重试，下一次是明天 08:00。',
      unreadableTitle: '今日定调没读到',
      unreadableBody: '读取失败，内容暂时显示不出来。',
      retry: '重新读取',
      running: '正在生成今天的 08:00 定调',
      runningAfter: '已过 08:00，完成后会发布',
      retrying: '正在自动再试（第 {attempt} 次，共 2 次）。',
      missedReason: '今天没有自动开始',
      previousTitle: '上一次判断', previousAt: '上一次发布 {time}', previousCallItem: '{asset} {direction}', previousCallJoin: '{first} · {second}', previousNone: '还没有上一次判断',
      reasons: {
        modelNoResponse: '模型没回应',
        marketDataUnavailable: '行情数据读不到',
        incompleteContent: '生成的内容不完整',
        internalError: '内部出错',
        unknown: '原因没记录'
      }
    },
    refresh: {
      button: '重新判断',
      confirmTitle: '重新判断一次？',
      confirmBody: '会用现在能拿到的最新数据再出一版，可能和现在不一样；原来的版本会保留。完成后这里会显示最新版，并按你的通知设置发一条通知。',
      cancel: '先不',
      confirm: '重新判断',
      running: '正在重新判断',
      keep: '完成后会显示新版；现在看到的是第 {version} 版',
      failed: '这次重新判断没成，原因：{reason}。第 {version} 版没有变。',
      failure: { notEnabled: '分析总开关没开', modelNoResponse: '模型没回应', incompleteContent: '生成的内容不完整', timeout: '这次重新判断没有在限定时间内完成', unknown: '内部出错' },
      success: '新版本已发布',
      unavailable: '现在不能重新判断'
    },
    version: {
      label: '第 {version} 版',
      menuAria: '切换版本',
      current: '当前查看',
      manual: '手动刷新 · {time}',
      oldBanner: '正在看第 {version} 版；最新是第 {latest} 版（{time}）。',
      oldBannerManual: '正在看第 {version} 版；最新是第 {latest} 版（手动刷新 · {time}）。',
      latest: '最新'
    },
    dir: { bullish: '看涨', bearish: '看跌', range: '震荡', 'no-call': '今天不判断' },
    alloc: { less: '少', normal: '照常', more: '多', label: '建议投入 {value}', dash: '—' },
    status: { 'pending-review': '还没核对', invalidated: '已不算数', expired: '已到期' },
    confidence: {
      high: '高', medium: '中', low: '低',
      label: '有多确定：{level} · {why}',
      reasons: {
        alignedComplete: '三个周期看法一致，数据齐全',
        directionOpposite: '24 小时和更长周期的看法相反',
        missingDomains: '缺了 {n} 项数据',
        inconsistent: '三个周期看法不一致',
        supportOppose: '支持来自 {support} 个方向，反向来自 {oppose} 个方向',
        fewSupport: '只有 {n} 个方向支持',
        opposeNotLess: '反向证据不比支持证据少'
      }
    },
    hero: {
      kicker: '{date} · 每天 08:00 · 今日定调',
      published: '发布 {time}',
      data: '数据到 {time}',
      manual: '手动刷新 · {time} · 第 {version} 版',
      basis: '按 USDT 价格涨跌算',
      assets: 'BTC / ETH',
      publishedPill: '已发布',
      late: '晚 {minutes} 分钟'
    },
    portrait: { tag: '定调中', name: '酉鸡 · 跨资产策略师', duty: '每天 08:00 · BTC / ETH 开盘定调', today: '今日定调', kpiState: { loading: '读取中', notYet: '今天还没出', failed: '没出来', unreadable: '没读到' } },
    call: {
      price: '现价', upper: '上方价位', lower: '下方价位', why: '为什么这么看', invalidation: '什么情况下不算数',
      confidence: '有多确定', last: '和上次比', noCallTitle: '今天不判断', noCallCore: '核心读数拿不到',
      allocLabel: '建议投入：{value}',
      unknownText: '暂时查不到：到点时读不到要核的那个数，暂时不知道还算不算数；不当作废，也不推通知。',
      expiredText: '24 小时已走完，等核对准不准。',
      invalidatedText: '已不算数：{time} 触发『{sentence}』（{observed}）。原判断保留，不再作数。',
      observedPrice: '收 {value}', observedReading: '读数 {value}', noData: '—',
      noCallCodes: {
        priceUnavailable: '核心读数拿不到：同源价读不到',
        priceHistoryUnavailable: '核心读数拿不到：算关键位与 σ 的历史 K 线不足',
        sigmaUnavailable: '核心读数拿不到：σ 的近 20 个交易日日收益不足'
      }
    },
    tape: { title: '行情带', sub: '{count} 块 · 数据到 {time}', source: '出处：{source}', missing: '读不到', empty: '没有这一块的读数' },
    labels: { btc: 'BTC', eth: 'ETH', sol: 'SOL', dxy: '美元指数', ust10: '10 年期美债', gold: '黄金', ndx: '纳指', total: '加密总市值', dom: 'BTC 市占率' },
    calendar: { tier: { high: '一级', medium: '二级', low: '三级' }, source: '出处：{source}' },
    chartLabels: {
      domains: {
        funding: '资金费率', oi: '未平仓合约', liquidation: '爆仓', etf: 'ETF 净流', stablecoin: '稳定币总供给',
        feargreed: '恐惧与贪婪', skew: '期权偏斜', dvol: 'DVOL', dxy: '美元指数', ust10: '10 年期美债', gold: '黄金', ndx: '纳指'
      },
      series: {
        'ust10-30d': '10 年期美债',
        'ust10-real-30d': '实际利率',
        'ust10-spread-30d': '期限利差',
        'dxy-7d': '美元指数',
        'gold-7d': '黄金',
        'ndx-7d': '纳指',
        'funding-btc-7d': 'BTC 资金费率',
        'funding-eth-7d': 'ETH 资金费率',
        'oi-btc-7d': 'BTC 未平仓合约',
        'oi-eth-7d': 'ETH 未平仓合约',
        'liquidation-btc-24h': 'BTC 爆仓',
        'liquidation-eth-24h': 'ETH 爆仓',
        'etf-btc-20d': 'BTC 现货 ETF 净流',
        'etf-eth-20d': 'ETH 现货 ETF 净流',
        'stablecoin-30d': '稳定币总供给',
        'feargreed-30d': '恐惧与贪婪',
        'skew-7d': '期权偏斜',
        'dvol-btc-7d': 'BTC DVOL',
        'dvol-eth-7d': 'ETH DVOL'
      },
      windows: { '24h': '24 小时', '7d': '7 天', '20d': '20 个交易日', '30d': '30 天' },
      other: '其他序列'
    },
    chart: {
      title: '价格与关键位', sub: '只画已经发生的价格和高低 · 数据到 {time}', '24h': '24 小时', '7d': '7 天',
      subWithSource: '只画已经发生的价格和高低 · {source} · 数据到 {time}',
      start: '起点 {time}', end: '截至 {time}', upper: '上方价位 {value}（24 小时最高）', lower: '下方价位 {value}（24 小时最低）',
      upperMissing: '上方价位（24 小时最高）：缺', lowerMissing: '下方价位（24 小时最低）：缺',
      high7: '7 日高 {value}', low7: '7 日低 {value}',
      high7Missing: '7 日高：缺', low7Missing: '7 日低：缺',
      missing: '{asset} 7 日高 / 7 日低：缺',
      aria: '{asset} {range} 价格与关键位',
      note: '图上的价位只取快照里已经发生的，不画未来，也不写目标价。',
      levelsNote: '红虚线是上方价位（24 小时最高），绿虚线是下方价位（24 小时最低）；7 天卡看 7 日高低。',
      note7: '7 天是已经发生的历史价，不是未来走势。',
      noSeries: '这一段的真实序列缺', source: '出处：{source}'
    },
    domains: {
      title: '跨资产走势', sub: '各域最近的走势，和依据里的冻结读数对得上；依据原文在顶部「版本与记录」里',
      missing: '缺的数据：{reason}', seriesMissing: '走势：缺', empty: '这一域没有真实序列', source: '出处：{source}', noReason: '这版快照没有这条序列',
      windows: { '24h': '近 24 小时', '7d': '近 7 天', '20d': '近 20 个交易日', '30d': '近 30 天' },
      items: {
        real: '实际利率', ust10: '10 年期美债', spread: '期限利差', dxy: '美元指数', gold: '黄金', ndx: '纳指',
        etf: 'BTC 现货 ETF 日净流', stable: '稳定币总供给', fund: '资金费率', oi: '未平仓', liq: '24 小时爆仓',
        fg: '恐惧贪婪', skew: '25Δ 偏斜', vol: 'DVOL', calendar: '日程'
      },
      tags: { synthetic: '合成', syntheticTitle: '合成指数，不是官方 ICE DXY', proxy: '代理', proxyTitle: 'QQQUSDT 代理，不是纳指点位', estimated: '估算' }
    },
    mainline: {
      title: '今天的主线', sub: '从宏观到 BTC / ETH 是怎么传过来的 · 完整链带出处',
      dominant: '主导今天的那一个', dominantTag: ' · 主导', impact: '落到 {asset}：{text}', source: '出处：{source}',
      unavailable: '这一版的主线没读到'
    },
    watch: { title: '接下来盯什么', sub: '事先写清盯哪几个数、在哪个窗口内', '24h': '24 小时', '7d': '1 周', '30d': '1 月', until: '到 {time}', none: '这一版没有观察点', windowEmpty: '这一窗口没有写观察点', noVersion: '今天还没有定调，暂时没有可盯的内容。' },
    periods: {
      title: '看多久', sub: '24 小时（主要）/ 1 周（背景）/ 1 月（背景）', cap: '怎么看（BTC / ETH）', range: '{start} → {end}', directionJoin: '{first} / {second}', noVersion: '今天还没有定调，周期看法暂时没有。',
      '24h': '24 小时（主要）', '7d': '1 周（背景）', '30d': '1 月（背景）',
      size: '建议投入',
      rule: '24 小时是这次的正式看法；1 周、1 月只当背景，不给建议投入。24 小时和长周期方向相反时，建议投入最多「少」。',
      until: '到 {time}'
    },
    hit: {
      title: '之前说得准不准', badge: '示意', note: '示意数据，不是实际复盘结果。',
      r30: '近 30 条', rall: '上线以来', checked: '已核对 {n} 条',
      v30: '已核对 7 条', vall: '已核对 12 条',
      rule: '样本不足 20 条只显示条数，不显示百分比。只算 24 小时主判断；今天不判断、提前不算数、没核对成不进分母。',
      show: '展开分组', hide: '收起分组', byDir: '按方向', byConf: '按有多确定',
      up: '看涨', down: '看跌', flat: '震荡', h: '高', m: '中', l: '低', n: '{n} 条',
      dUp: '3', dDown: '3', dFlat: '1', cH: '2', cM: '4', cL: '1',
      groupRule: '每组样本不足 20 条，只显示条数。', unavailable: '复盘统计没读到'
    },
    meeting: {
      title: '工作记录',
      tip: '晨会五步按真实运行记录显示：隔夜盘面、今日日程、各腿证据共用本版冻结快照时刻（数据到 HH:mm）；定调用运行开始时刻；发布留档用实际发布时刻。没有真实记录的一步写「未记录」，不套用设计稿的 07:40–08:00；旧版本没有时间线时只显示空态。',
      head: 'zsh · live',
      empty: '这一版没有可核的五步记录；真实运行时间线接上后会按时间列在这里。',
      unavailable: '工作记录没读到：{reason}',
      step1: '隔夜盘面', step2: '今日日程', step3: '各腿证据', step4: '定调', step5: '发布留档',
      status: { snapshot: '随快照', runStart: '运行开始', published: '已发布', notRecorded: '未记录' },
      detail: { snapshot: '取自本版冻结快照', runStart: '模型运行开始', published: '实际发布时刻', notRecorded: '没有这条真实记录' }
    },
    more: {
      title: '更多内容',
      drawerTitle: '版本与记录',
      evidence: {
        title: '依据', sub: '这一版生成时冻结的读数，不是模型引用清单', asOf: '数据到 {time}',
        missing: '读不到：{reason}', empty: '确实没有', closed: '休市', disabled: '未启用',
        domains: { macro: '宏观', capital: '资金面', sentiment: '情绪', funding: '资金费率', 'cross-asset': '跨资产', calendar: '日程', rates: '利率', usd: '美元', gold: '黄金', nasdaq: '纳指' },
        cards: { rates: '利率', usd: '美元', gold: '黄金', ndx: '纳指', derivatives: '资金费率 / 未平仓 / 爆仓', funds: 'ETF / 稳定币', sentiment: '恐贪 / 偏斜 / 波动率', other: '其他读数' },
        unavailable: '这一版的冻结读数没读到', noReason: '没读到（原因没记录）',
        units: {
          percent: '{value}%', score: '{value} 分', index: '{value}', indexPoint: '{value}', usd: '{value} 美元',
          pp: '{value} 个百分点', bp: '{value}bp', points: '{value} 点', volPoints: '{value} 波动点',
          btc: '{value} BTC', count: '{value} 个'
        },
        readingNames: {
          metricFallback: '该读数',
          metric: {
            'vix-index': 'VIX 波动率指数', 'dvol-index': '隐含波动率指数（DVOL）',
            'liquidation-long-usd-24h': '24 小时多头爆仓额', 'liquidation-short-usd-24h': '24 小时空头爆仓额',
            'liquidation-coverage-hours': '爆仓数据覆盖小时数',
            'net-position-long-base': '最新一小时多头净头寸', 'net-position-short-base': '最新一小时空头净头寸',
            'funding-rate-spread-pp': '跨所资金费率差', 'funding-arbitrage-venues': '费率差覆盖交易所数'
          }
        }
      },
      counter: { title: '最有力的反证 + 为什么仍然这么看', label: '最有力的反证', weigh: '为什么仍然这么看', none: '这一版没有反证' },
      flip: { title: '反过来会怎样', sub: '只影响下一次定调，不会改写今天这条，也不会因此通知', to: '→ 下次改{direction}', none: '这一版没有改口条件' },
      compare: {
        title: '和上次比', sub: '对比同一标的上一条已发布的 24 小时判断',
        prev: '上次', now: '这次', direction: '方向', size: '建议投入', upper: '上方价位', lower: '下方价位', why: '主要依据',
        flip: '改口', hold: '维持', holdAlloc: '维持（投入调了）', holdFallback: '维持 · 方向没变', flipFallback: '改口 · 上次{previous} → 今天{current}', nocall: '今天不判断，不做比较', first: '第一次定调', unread: '上一次没读到',
        firstWhy: '第一次定调：没有上一条已发布的判断，不做比较。',
        unreadWhy: '上一次没读到：有上一条判断但这次没读到，不猜上次是什么。',
        refreshNote: '对比对象：同一记录上一版（第 {version} 版）'
      },
      versions: {
        title: '版本与差异', rule: '发布后原文不改；新数据另起一版',
        showDiff: '看两版差异', hideDiff: '收起差异',
        onlyOne: '目前只有第 1 版，没有可对比的版本。', noPrevious: '这是第 1 版，没有上一版可对比。', diffUnavailable: '两版差异没读到',
        diff: '第 {to} 版与第 {from} 版的差异', current: '当前查看'
      },
      record: {
        title: '判断记录', id: '记录', slot: '定调', pub: '发布', data: '数据到', exp: '到期', snap: '快照', start: '起点价',
        note: '到期按同源价核对；只追加核对结果，不改这条判断。', manual: '手动刷新', daily: '每天 08:00'
      },
      gaps: { title: '缺的数据', item: '{label}：{reason}', none: '这一版没有缺的数据。' },
      boundary: { title: '边界与免责', text: '策略师只给怎么看和条件，执行归你。上下方价位只作区间参照，不是目标价。仅供参考，不构成投资建议。' }
    },
    intraday: {
      title: '盘中异动', blockSentence: '盘中复判只作附注，不改原判断；是否已不算数仍以失效条件为准。',
      failed: '复判没出来', unavailable: '盘中异动没读到', unavailableBody: '异动记录读取失败，暂时显示不出来。',
      failedReason: '复判没出来 · 原因：{reason}',
      unchanged: '原判断没有改', none: '到 {time} 没有需要复判的异动', noneWithUnchecked: '到 {time} 没有需要复判的异动（{categories}没检查）',
      notChecked: '还没检查', failedLine: '{time} 有异动，复判没出来 · 原因：{reason}',
      categories: { price: '价格', data: '数据', positioning: '仓位读数', news: '新闻' },
      failure: {
        reviewOutputMissing: '复判结果没写回来',
        reviewEnqueueLost: '复判没排上队',
        modelNoResponse: '模型没回应',
        incompleteContent: '生成的内容不完整',
        notEnabled: '盘中复判没开启',
        interrupted: '复判被打断',
        unknown: '内部出错'
      },
      triggered: '触发 {time}', dataCutoff: '数据到 {time}',
      happened: '发生了什么', implication: '对今天这条判断意味着什么', standing: '原判断还成不成立', watchNext: '接下来盯什么',
      holds: '仍成立', 'not-holds': '不成立', unclear: '看不清', rule: '规则触发'
    },
    history: {
      title: '往期定调', loading: '正在读取往期定调…',
      emptyTitle: '还没有往期定调', emptyBody: '每天 08:00 会出一次定调；出过之后会留在这里，方便回来对照。',
      errorTitle: '往期定调没读到', errorBody: '往期记录读取失败，列表暂时显示不出来。', retry: '重新读取',
      noMatchTitle: '没有符合条件的定调', noMatchBody: '换一个筛选条件，或清除筛选看全部。',
      clear: '清除筛选', more: '看更早的',
      filterInstrument: '标的', filterDirection: '怎么看', filterStatus: '目前', all: '全部',
      colWhen: '定调', colInstrument: '标的', colDirection: '怎么看（24 小时）', colSize: '建议投入', colStatus: '目前',
      rowDate: '{date} · {time}', version: '第 {version} 版', versionManual: '第 {version} 版（手动刷新 {time} 发布）',
      notCounted: '不计入准不准',
      summaryTitle: '之前说得准不准', summaryBadge: '示意', summaryDescription: '示意数据，不是实际复盘结果。',
      summaryRule: '样本不足 20 条，只显示条数，不显示百分比。只算 24 小时主判断。',
      summaryR30: '近 30 条', summaryRall: '上线以来', summaryChecked: '已核对 {n} 条'
    },
    drawer: {
      title: '酉鸡 · 开盘定调', oldTitle: '酉鸡 · 开盘播报',
      done: '已完成', running: '运行中', retrying: '正在再试', failed: '没出来',
      runningText: '正在生成今天的 08:00 定调', runningAfter: '已过 08:00，完成后会发布',
      retryingText: '这次没成，原因：{reason}；正在自动再试（第 {attempt} 次，共 2 次）。',
      failedTitle: '今天 08:00 的定调没出来', failedBody: '原因：{reason}。今天不再自动重试，下一次是明天 08:00。',
      failedRetries: '已自动再试 2 次（08:05、08:15）。',
      unavailableTitle: '详情没读到', unavailableBody: '判断记录读取失败，内容暂时显示不出来。',
      oldBadge: '改版前', oldText: '这是改版前的开盘播报，保留原样，只读，不再更新。',
      foot: '仅供参考，不构成投资建议', late: '晚 {minutes} 分钟',
      lateRule: '原定 08:00，实际 {time} 发布；看多久从 {time} 算起，到 {end}。',
      meta: '{date} · 每天 08:00 · 发布 {time} · 第 {version} 版 · 数据到 {cutoff}',
      manualMeta: '{date} · 每天 08:00 · 手动刷新 · {time} · 第 {version} 版 · 数据到 {cutoff}',
      intraday: '盘中异动 {n} 条 · 最近 {time}：{standing}',
      intradayFailed: '盘中异动 {n} 条 · 最近 {time} 复判没出来',
      intradayStandingHolds: '原判断仍成立', intradayStandingNotHolds: '原判断不成立', intradayStandingUnclear: '原判断看不清',
      missingData: '缺的数据：{text}', watch: '接下来盯什么', howLong: '看多久'
    }
  },
  'en-US': {
    nav: { past: 'Past calls', analysis: 'Full analysis' },
    page: { brand: 'Rooster · Cross-asset strategist', badge: 'CROSS-ASSET STRATEGIST', sub: 'A 24-hour BTC / ETH call every day at 08:00; no orders, no account access' },
    asset: { btc: 'BTC', eth: 'ETH' },
    common: {
      close: 'Close', missingData: 'Missing data', notAvailable: 'Could not read', retry: 'Reload', loading: 'Loading…', none: 'None', dash: '—', separator: '; ', colon: ': ', listSeparator: ', ', frozenSource: 'frozen readings in this version', sourceAt: '{owner} · as of {time}', sourceNoTime: '{owner}', sourceMissing: 'source not read',
      sourceOwner: { 'market-watch': 'Market data', 'macro-research': 'Rates', derivatives: 'Derivatives', 'funds-ledger': 'Flows', sentiment: 'Sentiment', 'event-watch': 'Calendar', 'market-open': 'Session' },
      sourceGroup: { rates: 'Rates', usd: 'US dollar', gold: 'Gold', ndx: 'Nasdaq', derivatives: 'Derivatives', funds: 'Flows', sentiment: 'Sentiment', calendar: 'Calendar', 'cross-asset': 'Cross-asset', other: 'Other readings' }
    },
    formats: {
      usdLarge: '${value}B', usdTrillion: '${value}T', usdMid: '${value}M', usdThousand: '${value}K', usdPlain: '${value}',
      netInflow: 'Net inflow {value}', netOutflow: 'Net outflow {value}', netFlat: 'Net flow flat',
      change24h: '24h {value}', withBand: '{value} ({band})',
      bp: '{value}bp', pp: '{value}pp', percent: '{value}%', fundingRate: '{value}%', fundingTiny: '<0.0001%', fundingTinyNegative: '> −0.0001%',
      volPoints: '{value} vol points', points: '{value} pts', total24h: '24h total {value}',
      signPlus: '+{value}', signMinus: '−{value}', tagSeparator: ' · '
    },
    reason: {
      notWired: 'not connected in this version', readFailed: 'could not be read this time', noSeries: 'this version’s snapshot has no such series',
      empty: 'nothing there', closed: 'market closed', disabled: 'not enabled', unknown: 'not read (no reason recorded)'
    },
    state: {
      loading: 'Reading the opening call…',
      notYetTitle: 'Today’s 08:00 call is not out yet',
      notYetBody: 'One is produced every day at 08:00 (your time zone); it shows here once published.',
      failedTitle: 'Today’s 08:00 call was not produced',
      failedBody: 'Reason: {reason}. Yesterday’s call is not used as a stand-in; no more automatic retries today, the next run is tomorrow at 08:00.',
      unreadableTitle: 'Today’s call could not be read',
      unreadableBody: 'Reading failed, so the content cannot be shown right now.',
      retry: 'Reload',
      running: 'Generating today’s 08:00 call',
      runningAfter: 'Past 08:00; it will be published when finished',
      retrying: 'Retrying automatically (attempt {attempt} of 2).',
      missedReason: 'today’s run never started',
      previousTitle: 'Previous call', previousAt: 'Last published {time}', previousCallItem: '{asset} {direction}', previousCallJoin: '{first} · {second}', previousNone: 'No previous call yet',
      reasons: {
        modelNoResponse: 'the model did not respond',
        marketDataUnavailable: 'market data could not be read',
        incompleteContent: 'the generated content was incomplete',
        internalError: 'an internal error occurred',
        unknown: 'no reason recorded'
      }
    },
    refresh: {
      button: 'Re-judge',
      confirmTitle: 'Re-judge now?',
      confirmBody: 'A new version will be produced from the latest data available now; it may differ from this one, and the existing version stays. When it is done, the latest version will appear here and a notification will be sent according to your notification settings.',
      cancel: 'Not now',
      confirm: 'Re-judge',
      running: 'Re-judging',
      keep: 'The new version will appear here when done; you are viewing version {version}.',
      failed: 'This re-judge did not go through: {reason}. Version {version} is unchanged.',
      failure: { notEnabled: 'the analysis switch is off', modelNoResponse: 'the model did not respond', incompleteContent: 'the generated content was incomplete', timeout: 'the re-judge did not finish in time', unknown: 'an internal error occurred' },
      success: 'New version published',
      unavailable: 'Cannot re-judge right now'
    },
    version: {
      label: 'Version {version}',
      menuAria: 'Switch version',
      current: 'Viewing',
      manual: 'Manual refresh · {time}',
      oldBanner: 'Viewing version {version}; the latest is version {latest} ({time}).',
      oldBannerManual: 'Viewing version {version}; the latest is version {latest} (manual refresh · {time}).',
      latest: 'Latest'
    },
    dir: { bullish: 'Bullish', bearish: 'Bearish', range: 'Range-bound', 'no-call': 'No call today' },
    alloc: { less: 'Less', normal: 'As usual', more: 'More', label: 'Suggested size: {value}', dash: '—' },
    status: { 'pending-review': 'Not checked yet', invalidated: 'No longer counts', expired: 'Window ended' },
    confidence: {
      high: 'High', medium: 'Medium', low: 'Low',
      label: 'How sure: {level} · {why}',
      reasons: {
        alignedComplete: 'all three horizons agree and the readings are complete',
        directionOpposite: '24 hours points against the longer horizons',
        missingDomains: '{n} readings missing',
        inconsistent: 'the three horizons disagree',
        supportOppose: '{support} directions support, {oppose} oppose',
        fewSupport: 'only {n} directions support',
        opposeNotLess: 'opposing evidence is at least as strong as supporting evidence'
      }
    },
    hero: {
      kicker: '{date} · daily 08:00 · Today’s call',
      published: 'Published {time}',
      data: 'Data as of {time}',
      manual: 'Manual refresh · {time} · version {version}',
      basis: 'Based on USDT price change',
      assets: 'BTC / ETH',
      publishedPill: 'Published',
      late: '{minutes} min late'
    },
    portrait: { tag: 'On call', name: 'Rooster · Cross-asset strategist', duty: 'Every day 08:00 · BTC / ETH opening call', today: 'Today’s call', kpiState: { loading: 'Loading', notYet: 'Not out yet', failed: 'Not produced', unreadable: 'Could not read' } },
    call: {
      price: 'Price', upper: 'Upper level', lower: 'Lower level', why: 'Why this view', invalidation: 'When it no longer counts',
      confidence: 'How sure', last: 'Vs last time', noCallTitle: 'No call today', noCallCore: 'Core reading unavailable',
      allocLabel: 'Suggested size: {value}',
      unknownText: 'Cannot tell yet: the reading needed at check time could not be read, so it is not known whether it still counts. Not treated as invalidated and no notification is sent.',
      expiredText: 'The 24-hour window has ended; waiting for the check.',
      invalidatedText: 'No longer counts: at {time} “{sentence}” was triggered ({observed}). The original call stays visible and no longer counts.',
      observedPrice: 'closed at {value}', observedReading: 'reading {value}', noData: '—',
      noCallCodes: {
        priceUnavailable: 'Core reading unavailable: the same-source price could not be read',
        priceHistoryUnavailable: 'Core reading unavailable: not enough history for key levels and σ',
        sigmaUnavailable: 'Core reading unavailable: fewer than 20 daily returns for σ'
      }
    },
    tape: { title: 'Market strip', sub: '{count} tiles · data as of {time}', source: 'Source: {source}', missing: 'Could not read', empty: 'No reading for this tile' },
    labels: { btc: 'BTC', eth: 'ETH', sol: 'SOL', dxy: 'US dollar index', ust10: '10-year UST', gold: 'Gold', ndx: 'Nasdaq', total: 'Crypto total cap', dom: 'BTC dominance' },
    calendar: { tier: { high: 'Tier 1', medium: 'Tier 2', low: 'Tier 3' }, source: 'Source: {source}' },
    chartLabels: {
      domains: {
        funding: 'Funding rate', oi: 'Open interest', liquidation: 'Liquidations', etf: 'ETF flows', stablecoin: 'Stablecoin supply',
        feargreed: 'Fear & greed', skew: 'Options skew', dvol: 'DVOL', dxy: 'US dollar index', ust10: '10-year UST', gold: 'Gold', ndx: 'Nasdaq'
      },
      series: {
        'ust10-30d': '10-year UST',
        'ust10-real-30d': 'Real yield',
        'ust10-spread-30d': 'Term spread',
        'dxy-7d': 'US dollar index',
        'gold-7d': 'Gold',
        'ndx-7d': 'Nasdaq',
        'funding-btc-7d': 'BTC funding rate',
        'funding-eth-7d': 'ETH funding rate',
        'oi-btc-7d': 'BTC open interest',
        'oi-eth-7d': 'ETH open interest',
        'liquidation-btc-24h': 'BTC liquidations',
        'liquidation-eth-24h': 'ETH liquidations',
        'etf-btc-20d': 'BTC spot ETF flows',
        'etf-eth-20d': 'ETH spot ETF flows',
        'stablecoin-30d': 'Stablecoin supply',
        'feargreed-30d': 'Fear & greed',
        'skew-7d': 'Options skew',
        'dvol-btc-7d': 'BTC DVOL',
        'dvol-eth-7d': 'ETH DVOL'
      },
      windows: { '24h': '24h', '7d': '7 days', '20d': '20 sessions', '30d': '30 days' },
      other: 'Other series'
    },
    chart: {
      title: 'Price and levels', sub: 'Only prices and highs/lows already seen · data as of {time}', '24h': '24h', '7d': '7d',
      subWithSource: 'Only prices and highs/lows already seen · {source} · data as of {time}',
      start: 'From {time}', end: 'As of {time}', upper: 'Upper level {value} (24h high)', lower: 'Lower level {value} (24h low)',
      upperMissing: 'Upper level (24h high): missing', lowerMissing: 'Lower level (24h low): missing',
      high7: '7-day high {value}', low7: '7-day low {value}',
      high7Missing: '7-day high: missing', low7Missing: '7-day low: missing',
      missing: '{asset} 7-day high / low: missing',
      aria: '{asset} {range} price and levels',
      note: 'Levels only use prices already in the snapshot; nothing ahead is drawn and no target is given.',
      levelsNote: 'The red dashed line is the upper level (24h high); the green dashed line is the lower level (24h low). The 7-day card uses the 7-day high and low.',
      note7: 'The 7-day view is past price, not a future path.',
      noSeries: 'No real series for this range', source: 'Source: {source}'
    },
    domains: {
      title: 'Cross-asset paths', sub: 'Recent path of each domain, consistent with the frozen readings in Evidence; Evidence itself is in Versions & record',
      missing: 'Missing data: {reason}', seriesMissing: 'Path: missing', empty: 'No real series in this domain', source: 'Source: {source}', noReason: 'this version’s snapshot has no such series',
      windows: { '24h': 'Last 24 hours', '7d': 'Last 7 days', '20d': 'Last 20 trading days', '30d': 'Last 30 days' },
      items: {
        real: 'Real yield', ust10: '10-year Treasury', spread: 'Term spread', dxy: 'Dollar index', gold: 'Gold', ndx: 'Nasdaq',
        etf: 'BTC spot ETF daily net flow', stable: 'Stablecoin supply', fund: 'Funding', oi: 'Open interest', liq: '24h liquidations',
        fg: 'Fear & greed', skew: '25Δ skew', vol: 'DVOL', calendar: 'Calendar'
      },
      tags: { synthetic: 'Synthetic', syntheticTitle: 'Synthetic index, not official ICE DXY', proxy: 'Proxy', proxyTitle: 'QQQUSDT proxy, not the Nasdaq index level', estimated: 'Estimated' }
    },
    mainline: {
      title: 'Today’s main line', sub: 'How it transmits from macro to BTC / ETH · full chain with sources',
      dominant: 'What drives today', dominantTag: ' · Driver', impact: 'On {asset}: {text}', source: 'Source: {source}',
      unavailable: 'The main line could not be read for this version'
    },
    watch: { title: 'What to watch next', sub: 'Which readings, and within which window', '24h': '24 hours', '7d': '1 week', '30d': '1 month', until: 'Until {time}', none: 'No watchpoints in this version', windowEmpty: 'No watchpoint was written for this window', noVersion: 'No call has been published today, so there is nothing to watch yet.' },
    periods: {
      title: 'How long', sub: '24 hours (main) / 1 week (background) / 1 month (background)', cap: 'View (BTC / ETH)', range: '{start} → {end}', directionJoin: '{first} / {second}', noVersion: 'No call has been published today, so there is no horizon view yet.',
      '24h': '24 hours (main)', '7d': '1 week (background)', '30d': '1 month (background)',
      size: 'Suggested size',
      rule: '24 hours is the formal view; 1 week and 1 month are background only and carry no suggested size. When 24 hours points against a longer horizon, suggested size is at most “Less”.',
      until: 'Until {time}'
    },
    hit: {
      title: 'How accurate before', badge: 'Illustrative', note: 'Illustrative data, not actual review results.',
      r30: 'Last 30', rall: 'Since launch', checked: '{n} checked',
      v30: '7 checked', vall: '12 checked',
      rule: 'Below 20 samples only the count is shown, no percentage. Only 24-hour main calls count; no-call, early invalidation and unchecked-at-expiry stay out of the denominator.',
      show: 'Show groups', hide: 'Hide groups', byDir: 'By direction', byConf: 'By how sure',
      up: 'Bullish', down: 'Bearish', flat: 'Range-bound', h: 'High', m: 'Medium', l: 'Low', n: '{n}',
      dUp: '3', dDown: '3', dFlat: '1', cH: '2', cM: '4', cL: '1',
      groupRule: 'Each group is below 20 samples, so only counts are shown.', unavailable: 'Review statistics could not be read'
    },
    meeting: {
      title: 'Work log',
      tip: 'The five steps use real run records: overnight markets, today’s calendar and evidence legs share the version’s snapshot freeze time (data as of HH:mm); the call uses the run start time; publishing uses the actual publish time. A step with no real record says “Not recorded” — the mock 07:40–08:00 times are not used. Older versions without a timeline show only the empty state.',
      head: 'zsh · live',
      empty: 'No verifiable five-step record for this version; real run times will be listed here once the timeline is connected.',
      unavailable: 'Work log could not be read: {reason}',
      step1: 'Overnight tape', step2: 'Today’s calendar', step3: 'Evidence by leg', step4: 'The call', step5: 'Publish & record',
      status: { snapshot: 'From snapshot', runStart: 'Run started', published: 'Published', notRecorded: 'Not recorded' },
      detail: { snapshot: 'taken from this version’s frozen snapshot', runStart: 'model run started', published: 'actual publish time', notRecorded: 'No real record for this step' }
    },
    more: {
      title: 'More',
      drawerTitle: 'Versions & record',
      evidence: {
        title: 'Evidence', sub: 'Readings frozen when this version was made, not a list of model citations', asOf: 'Data as of {time}',
        missing: 'Could not read: {reason}', empty: 'Nothing available', closed: 'Market closed', disabled: 'Not enabled',
        domains: { macro: 'Macro', capital: 'Capital', sentiment: 'Sentiment', funding: 'Funding', 'cross-asset': 'Cross-asset', calendar: 'Calendar', rates: 'Rates', usd: 'US dollar', gold: 'Gold', nasdaq: 'Nasdaq' },
        cards: { rates: 'Rates', usd: 'US dollar', gold: 'Gold', ndx: 'Nasdaq', derivatives: 'Funding / open interest / liquidations', funds: 'ETF / stablecoins', sentiment: 'Fear & greed / skew / volatility', other: 'Other readings' },
        unavailable: 'The frozen readings for this version could not be read', noReason: 'not read (no reason recorded)',
        units: {
          percent: '{value}%', score: '{value} pts', index: '{value}', indexPoint: '{value}', usd: '${value}',
          pp: '{value} pp', bp: '{value}bp', points: '{value} pts', volPoints: '{value} vol points',
          btc: '{value} BTC', count: '{value}'
        },
        readingNames: {
          metricFallback: 'This reading',
          metric: {
            'vix-index': 'VIX volatility index', 'dvol-index': 'Implied volatility index (DVOL)',
            'liquidation-long-usd-24h': 'Long liquidations, 24h', 'liquidation-short-usd-24h': 'Short liquidations, 24h',
            'liquidation-coverage-hours': 'Liquidation data coverage (hours)',
            'net-position-long-base': 'Latest-hour net long position (base)', 'net-position-short-base': 'Latest-hour net short position (base)',
            'funding-rate-spread-pp': 'Funding-rate spread across venues', 'funding-arbitrage-venues': 'Venues covered by the funding-rate comparison'
          }
        }
      },
      counter: { title: 'Strongest counter-evidence + why the call still stands', label: 'Strongest counter-evidence', weigh: 'Why the call still stands', none: 'No counter-evidence in this version' },
      flip: { title: 'What would flip it', sub: 'Affects the next call only; today’s call is not rewritten and no notification is sent', to: '→ next call turns {direction}', none: 'No flip conditions in this version' },
      compare: {
        title: 'Vs last time', sub: 'Compared with the same instrument’s previous published 24-hour call',
        prev: 'Last time', now: 'This time', direction: 'Direction', size: 'Suggested size', upper: 'Upper level', lower: 'Lower level', why: 'Main rationale',
        flip: 'Flipped', hold: 'Held', holdAlloc: 'Held (size changed)', holdFallback: 'Held · direction unchanged', flipFallback: 'Flipped · was {previous} → now {current}', nocall: 'No call today; nothing is compared', first: 'First call', unread: 'Previous call not read',
        firstWhy: 'First call: there is no previous published call, so nothing is compared.',
        unreadWhy: 'Previous call not read: a previous call exists but could not be read this time; it is not guessed.',
        refreshNote: 'Compared with: the previous version of the same record (version {version})'
      },
      versions: {
        title: 'Versions and differences', rule: 'Published text is not edited; new data makes a new version',
        showDiff: 'Show differences', hideDiff: 'Hide differences',
        onlyOne: 'Only version 1 exists, so there is nothing to compare.', noPrevious: 'This is version 1; there is no earlier version to compare.', diffUnavailable: 'The difference between the two versions could not be read',
        diff: 'Difference between version {to} and version {from}', current: 'Viewing'
      },
      record: {
        title: 'Call record', id: 'Record', slot: 'Call', pub: 'Published', data: 'Data as of', exp: 'Window ends', snap: 'Snapshot', start: 'Starting price',
        note: 'Checked against the same price source at expiry; results are only appended, this call is not changed.', manual: 'Manual refresh', daily: 'Daily 08:00'
      },
      gaps: { title: 'Missing data', item: '{label}: {reason}', none: 'Nothing is missing in this version.' },
      boundary: { title: 'Limits and disclaimer', text: 'The strategist only gives a view and conditions; execution is yours. Upper and lower levels are range references, not targets. For information only, not investment advice.' }
    },
    intraday: {
      title: 'Intraday moves', blockSentence: 'Intraday re-reads are annotations only: the original call is not changed, and whether it no longer counts is still decided by its invalidation conditions.',
      failed: 'Re-read not produced', unavailable: 'Intraday moves could not be read', unavailableBody: 'Reading the intraday record failed, so it cannot be shown right now.',
      failedReason: 'Re-read not produced · Reason: {reason}',
      unchanged: 'The original call is unchanged', none: 'No intraday move has needed a re-read by {time}', noneWithUnchecked: 'No intraday move has needed a re-read by {time} ({categories} not checked)',
      notChecked: 'Not checked yet', failedLine: '{time}: an intraday move occurred; the re-read was not produced · Reason: {reason}',
      categories: { price: 'price', data: 'data', positioning: 'positioning readings', news: 'news' },
      failure: {
        reviewOutputMissing: 'the re-read result was not recorded',
        reviewEnqueueLost: 'the re-read was not queued',
        modelNoResponse: 'the model did not respond',
        incompleteContent: 'the generated content was incomplete',
        notEnabled: 'intraday re-reads are not enabled',
        interrupted: 'the re-read was interrupted',
        unknown: 'an internal error occurred'
      },
      triggered: 'Triggered {time}', dataCutoff: 'Data as of {time}',
      happened: 'What happened', implication: 'What it means for today’s call', standing: 'Does the original call still stand', watchNext: 'What to watch next',
      holds: 'Still holds', 'not-holds': 'Does not hold', unclear: 'Unclear', rule: 'Rule triggered'
    },
    history: {
      title: 'Past calls', loading: 'Reading past calls…',
      emptyTitle: 'No past calls yet', emptyBody: 'One call is made every day at 08:00; once made, it stays here for you to look back on.',
      errorTitle: 'Past calls could not be read', errorBody: 'Reading the past-call list failed, so the list cannot be shown right now.', retry: 'Reload',
      noMatchTitle: 'No calls match these filters', noMatchBody: 'Try another filter, or clear the filters to see all calls.',
      clear: 'Clear filters', more: 'Show earlier',
      filterInstrument: 'Instrument', filterDirection: 'View', filterStatus: 'Now', all: 'All',
      colWhen: 'Call', colInstrument: 'Instrument', colDirection: 'View (24 hours)', colSize: 'Suggested size', colStatus: 'Now',
      rowDate: '{date} · {time}', version: 'Version {version}', versionManual: 'Version {version} (manual refresh published {time})',
      notCounted: 'Not counted',
      summaryTitle: 'How accurate before', summaryBadge: 'Illustrative', summaryDescription: 'Illustrative data, not actual review results.',
      summaryRule: 'Below 20 samples only the count is shown, no percentage. Only 24-hour main calls are counted.',
      summaryR30: 'Last 30', summaryRall: 'Since launch', summaryChecked: '{n} checked'
    },
    drawer: {
      title: 'Rooster · Opening call', oldTitle: 'Rooster · Opening broadcast',
      done: 'Done', running: 'Running', retrying: 'Retrying', failed: 'Not produced',
      runningText: 'Generating today’s 08:00 call', runningAfter: 'Past 08:00; it will be published when finished',
      retryingText: 'This attempt failed. Reason: {reason}. Retrying automatically (attempt {attempt} of 2).',
      failedTitle: 'Today’s 08:00 call was not produced', failedBody: 'Reason: {reason}. No more automatic retries today; the next run is tomorrow at 08:00.',
      failedRetries: 'Retried automatically 2 times (08:05, 08:15).',
      unavailableTitle: 'Details not read', unavailableBody: 'Reading the call record failed, so the content cannot be shown right now.',
      oldBadge: 'Before redesign', oldText: 'Opening broadcast from before the redesign, kept as it was, read-only, no longer updated.',
      foot: 'For information only, not investment advice', late: '{minutes} min late',
      lateRule: 'Scheduled 08:00, actually published {time}; the window counts from {time} until {end}.',
      meta: '{date} · daily 08:00 · published {time} · version {version} · data as of {cutoff}',
      manualMeta: '{date} · daily 08:00 · manual refresh · {time} · version {version} · data as of {cutoff}',
      intraday: 'Intraday moves {n} · latest {time}: {standing}',
      intradayFailed: 'Intraday moves {n} · latest re-read at {time} not produced',
      intradayStandingHolds: 'Original call still holds', intradayStandingNotHolds: 'Original call does not hold', intradayStandingUnclear: 'Original call unclear',
      missingData: 'Missing data: {text}', watch: 'What to watch next', howLong: 'How long'
    }
  }
} as const
