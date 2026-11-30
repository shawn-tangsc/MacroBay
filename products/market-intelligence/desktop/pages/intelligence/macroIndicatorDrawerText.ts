import { productText } from '../../shared/i18n/productText'

/**
 * The 关键指标 · 预期变化 drawer's copy.
 *
 * It lives beside the component, like `economicCalendarText.ts` does for the calendar page: the
 * product's own vocabulary stays in the product module, in both locales, so no visible sentence is
 * ever a literal inside JSX.
 *
 * 抽屉里每一块（曲线、政策卡、三张卡、迷你日历、右列当日事件）都读真数据，这张表里
 * 没有任何「示意数据」标记——那类标记撤掉之后不许再长回来。
 */
export const macroIndicatorDrawerText = {
  'zh-CN': {
    title: '关键指标 · 预期变化',
    open: '打开关键指标 · 预期变化',
    rateTitle: '利率数学期望',
    /* 标题右侧那颗小箭头的读屏名（可见文字只有图标）。 */
    marketLinkAria: '在 Polymarket 打开这一期的盘口',
    rateUnit: 'bp',
    rateNote: '纵轴＝加权期望（bp）· 零以上＝预期加息 / 零以下＝预期降息',
    rateUnreadable: '暂时读不到',
    rateFlat: '持平 · 较上一日',
    rateNoHistory: '无历史可比',
    rateDeltaUp: '↑ +{value}bp · 较上一日',
    rateDeltaDown: '↓ −{value}bp · 较上一日',
    rateTruncated: '序列已截断，只画了最近 {days} 天',
    chartAria: '利率数学期望曲线：每个点是那一刻五档概率的加权期望，单位 bp',
    eventNames: {
      cpi: 'CPI 年率', coreCpi: '核心 CPI', payrolls: '新增就业', corePce: '核心 PCE',
      decision: '议息决议', minutes: '会议纪要'
    },
    panelExpectation: '加权期望',
    panelVsYesterday: '较上一日',
    panelFlat: '持平',
    policyRate: '政策利率',
    policyPending: '12-09 待发布',
    policyExpectation: '12 月加息 25bp',
    policyMix: { hike25: '加息 25', hike50: '加息 50+', other: '其余' },
    facts: {
      nextMeeting: '下次会议',
      range: '政策区间',
      sep: 'SEP 中位',
      lastVote: '上次票型'
    },
    cards: {
      cpi: { title: 'CPI 年率', state: '11-10 已发布', unit: '同比', core: '核心年率', next: '下次发布', consensus: '预期' },
      payrolls: { title: '新增就业', state: '11-06 已发布', unit: '非农新增', unemployment: '失业率', next: '下次发布', consensus: '预期' },
      pce: { title: 'PCE 核心', state: '10-29 已发布', unit: '核心同比', next: '下次发布', consensus: '预期' }
    },
    cardStates: {
      notAvailable: '未提供',
      /* 四种「没有数」不许互相冒充（产品 41 号文）：读失败 / 待发布 / 无此数据 / 未提供。 */
      unreadable: '暂时读不到',
      readFailed: '读取失败',
      scheduled: '待发布',
      noSuchData: '无此数据',
      readFailedNote: '这一路读数没有完成，重开一次会重试。',
      noSuchDataNote: '这一期本来就没有来源。',
      sourceNoValueNote: '来源未提供这一项。',
      /* 卡面只留字段和值：状态词说清「本期没有这个数」就够，原因进 ⓘ 浮层。 */
      missingCurrent: '{period} · 本期无此数',
      missingCurrentNoPeriod: '本期无此数',
      notRecorded: '本月未发布',
      previousPeriod: '上一期 {value}',
      /* 回退顺序落到哪一档，就把那一档的出处与期次写出来：不写的话，9 月的值挂在 10 月那格里。 */
      previousPeriodFrom: '上一期 {value}（{source} · {period}）',
      previousUnreadable: '上一期 暂时读不到',
      noConsensus: '暂无预期',
      consensusSource: '{source} · {asOf}',
      vsPrevious: '较上期（未修正）{value}'
    },
    /**
     * 距发布：>24 小时说整数天；≤24 小时才倒计时；**源只给日期时永远只说天数**（`today` 处理 0 天）。
     * 「已过」不设键——那一格直接不画，挂着「下次发布」说过去的事就是自相矛盾。
     */
    /**
     * 左卡「已发布」的时间标签（三档，深金）。**超过 3 天不渲染任何标签、整卡降权**——
     * 那条是「不渲染 + 类名」，不需要键。
     *
     * 取整与倒计时**相反**：倒计时是「还没到」，向上取整（不出现「还有 0 分」）；这里是「已经过了」，
     * 向下取整会把 59 秒说成「刚发布 0 分钟」，所以 <1 分钟统一写「刚发布 1 分钟」。
     */
    published: {
      minutes: '刚发布 {minutes} 分钟',
      hours: '刚发布 {hours} 小时',
      yesterday: '昨天发布',
      beforeYesterday: '前天发布',
      daysAgo: '{days} 天前'
    },
    /** 卡面骨架：期次与时刻、来源行、口径、预期差三态、折叠那句。 */
    cardFace: {
      whenPublished: '{period} · {time} 发布',
      whenNext: '下次发布 {period} · {date}',
      noSchedule: '下次发布 · 暂无排期',
      sourceLine: '来源 {source} · {time}',
      chipUp: '高于预期',
      chipDown: '低于预期',
      chipFlat: '符合预期',
      expectedMissing: '暂无预期',
      expectedState: '预期状态 {state}',
      approx: '约 {value}',
      volume: '成交量 {value}',
      observed: '观测 {time}',
      /* 只有官方序列的**观测日**、没有那次发布时用这句：不写「发布」，那天没有发布。 */
      updatedAt: '更新于 {date}',
      beforeRelease: '（发布前）',
      expectedAllMissing: '本期暂无预期（盘未开）',
    /* 预期数字可点时的读屏名（可见文字就是那个数字，链接不需要额外标记）。 */
    marketLinkAria: '{name} 的盘口（{value}），在浏览器中打开',
      /* 还没读完 ≠ 没盘：这一档只在读数还在路上时用，读完就换成值或「暂无预期」。 */
      loading: '预期读取中',
      stateMarket: '有盘',
      stateProvider: '有预期',
      stateNoSchedule: '暂无排期'
    },
    /** 卡面骨架：期次与时刻、来源行、口径、预期差三态、折叠那句。 */
    /** 轮播的四个入口都要可访问名：两个箭头、两个圆点，另加一句组名。 */
    carousel: {
      prev: '查看已发布',
      next: '查看下次发布'
    },
    /** 三张卡共用的行名（左右两卡按同一顺序逐行对齐，行位不删、不折、不藏）。 */
    cardRows: {
      yoy: '年率',
      mom: '月率',
      coreYoy: '核心年率',
      coreMom: '核心月率',
      nonfarm: '非农',
      unemployment: '失业率',
      avgHourlyMom: '时薪月率',
      avgHourlyYoy: '时薪年率'
    },
    countdown: {
      days: '{days} 天后',
      today: '今天',
      hoursMinutes: '还有 {hours} 小时 {minutes} 分',
      minutes: '还有 {minutes} 分'
    },
    expectedDiff: '预期差 年率 {yoy} · 核心 {core}',
    // 来源按**真实 provider** 显示：写死一个名字等于替数据编出处。
    /* 官方序列的品牌名；旧源即将删除、不赋品牌名，Narwhal 用日历那份既有文案。 */
    sourceFred: 'FRED',
    minicalMonth: '{year} 年 {month} 月',
    minicalTitle: '发布日历',
    // 图例多两格（界面设计 2026-11-26 定稿）：红框＝节假日、下缘橘条＝一级指标发布或期权交割。
    // 没有图例读者只能猜这两种框线什么意思。
    // 橘条只表示一级指标发布；到期另有一条上缘蓝条，图例文案复用 `minicalMarks.expiry`——
    // 那个词写的是「重要到期」（用户 2026-11-26）：蓝条只有过门槛的到期才点，词不改会被读成
    // 「这个月没有到期」。
    minicalLegend: { done: '已发布', todo: '待发布', today: '今天', holiday: '节假日', bar: '一级指标', structure: '市场结构日' },
    // 描边与橘条读屏听不到：每格补一句视觉隐藏文本，跟着日期的可访问名一起读。
    minicalMarks: { tierOne: '一级指标发布', expiry: '重要到期' },
    minicalTools: { prev: '上一个月', next: '下一个月', back: '回到本月', refresh: '刷新市场日历', configure: '配置日历', refreshing: '正在刷新…', refreshed: '已刷新' },
    minicalNoData: '暂无日程数据',
    // 角标：数的是「格子里没显示出来的条数」，不是「重要条数」——所以是 +N，不是「N 条重要」。
    minicalMore: '+{count}',
    minicalMoreAria: '还有 {count} 条未显示',
    missingCurrentWhy: '去年同月（2025-10）的 CPI 从未发布，这一期的同比没有分母，所以本期没有这个数。',
    missingCurrentWhyAria: '为什么本期没有这个数',
    previousLabel: '上一期',
    minicalUnavailable: '暂时读不到这个月的日程',
    mkDay: {
      summary: '与利率相关 {related} 条',
      /* 值级缺失（不是「读不到」也不是「没有序列」）：经济指标行有发布、源没给数。
         与 `market.missingValue`（'暂无'，服务前值/时刻缺失）不是一回事，**不许复用**。 */
      valueMissing: '未提供',
      /* 日详情顶部那句解释，只出现一次；右列每行已有行尾的 `未提供`，不重复。 */
      publishedWithoutValues: '已发布 · 来源未提供数值',
      other: '其他 {count} 条 · 均不影响利率预期',
      collapse: '收起 {count} 条 · 均不影响利率预期',
      none: '今天没有影响利率预期的事件',
      /* 自动跳到别的日子时必须说清：这是哪一天、为什么不是今天。 */
      notToday: '今天没有发布 · 下面是最近一个有发布的日子',
      sequence: '{name} · {index}/{total}',
      intervalRows: { 'market.tax-loss-harvest': '税损收割季（10-01～12-31）', 'market.earnings-season': '财报季（约六周）', 'market.year-end-window-dressing': '年末 window dressing（12 月最后两周）' },      /* 「经济指标」组内的第二层：一级/二级/三级用指标码分级，没有码的（讲话、源内身份行）是「未分级」。 */
      restGroup: '其余 {count} 条',
      highEventGroup: '高重要性事件 · {count} 条',
      expiryGroup: '期权到期 · {count} 条',
      structureGroup: '市场结构日 · {count}',
      tierGroup: '{tier} · {count} 条',
      tiers: { '1': '一级指标', '2': '二级指标', '3': '三级指标', other: '未分级' },
      /* 两个 tab（界面设计 2026-11-16）：条数进标签，**0 也显示 `(0)`**——tab 条是框架，
         不随当天数据变形，否则读者会以为功能没了。读不到时不带数字（数量未知，写 0 就是撒谎）。 */
      tabStandard: '标准表 ({count})',
      tabUnmapped: '未入标准表 ({count})',
      tabUnmappedUnknown: '未入标准表',
      tabsAria: '按来源切换当天事件',
      /* 未映射行上读屏补的一句；行内不写（视觉上已经在那个 tab 里了）。 */
      unmappedAria: '未入标准表',
      /* 空与读不到是两件事，句子必须能分开。 */
      unmappedEmpty: '这一天没有未入标准表的事件',
      unmappedEmptyNote: '标准表 {count} 条照常在左边那个 tab 里。',
      unmappedUnavailable: '未入标准表：这次读不到',
      unmappedUnavailableNote: '不是没有，是这次没读到。',
      /* 事件目录弹框（头部按钮打开）。范围写在标题里：全量读口到位之前如实写「本月」。 */
      repeatCount: '本期 {count} 次',
      /* 映射规则表（用户 2026-11-16：这里要看的是「源内 id ↔ 我们的指标码」，不是事件清单）。 */
      mappingTitle: '映射规则',
      mappingOpenAria: '打开映射规则表',
      mappingFilter: '按 id / 指标码 / 名字筛选',
      mappingExport: '导出 Excel',
      mappingExportEmpty: '当前没有可导出的行',
      /* 导出按钮旁那句（用户 2026-11-17：导出是全表，别管筛选）。 */
      mappingExportAllNote: '导出的是两张表的全部行，与当前筛选无关',
      /* 页签下面那句，解释「未映射少了、已映射没涨」：数字从读口取，不写死。 */
      mappingTabCodes: '码表 ({count})',
      mappingOnlyWithData: '只看有数据的',
      mappingCodeCountryNote: '事件类型的国家由具体事件决定',
      mappingCodeColumns: { code: '码', country: '国家', name: '名称', tier: '分级', measure: '口径', official: '官网页', status: '状态', sourceIds: '源 id 数', dataVolume: '数据量' },
      mappingCountryAll: '全部国家', mappingCountryFilter: '按国家筛选',
      mappingCodeStatus: { active: '生效', 'not-built': '不建', pending: '待补', retired: '已退役' },
      mappingOfficialOpen: '查看', mappingOfficialPending: '待核', mappingOfficialNone: '—',
      /* 悬停里**不许出现英文 token**：每个待补理由一句白话，键与码表闭集同名，加值不配文案就编译红。
         「机构没有可长期引用的公开页」与「我们还没能核到」是两种事实，两句话不许合并成一句。 */
      mappingOfficialPendingReasons: {
        'official-source-todo': '我们还没能核到机构页',
        'official-source-not-public': '该机构没有可长期引用的公开发布页',
        'source-name-broken': '源给的名字认不出发布方',
        'awaiting-data': '这类数据还没进库',
        'period-unresolved': '期次解不出，暂对不到页',
        'name-incomplete': '名表补不全，暂对不到页'
      },
      mappingCodeEmpty: '没有匹配的码',
      mappingSheetCodes: '码表',
      mappingTabUnmapped: '未映射 ({count})',
      mappingTabsAria: '切换已映射与未映射',
      mappingUnmappedEmpty: '暂无未收录的新事件',
      mappingUnavailable: '映射规则这次读不到',
      /* 子项的归属小字：`母指标名 · 子项`。母名查不到时这里只写「子项」。 */
      /* 导出文件里的三个工作表名（不是页签文案：页签带条数，工作表名不带）。 */
      mappingSheetUnmapped: '未映射',
      mappingUnmappedColumns: { sourceId: '源内 id', country: '国家', rows: '行数', sample: '样本名字', firstSeen: '首次出现', providers: '来源', reason: '原因' },
      /* 原因一律**白话**：内部枚举不给读者看。键与读口闭集同名，改一处两处一起改。 */
      mappingUnmappedReasons: {
        'no-code': '没有对应的码', 'period-unresolved': '源没给统计期', 'no-standard-row': '没进标准表',
        'unknown-event-type': '事件，不是指标', 'missing-country': '源没给国家', 'bad-identity': '认不出是什么',
        'no-values': '这次没带数值'
      },
      mappingReasonFilter: '按原因筛选', mappingReasonAll: '全部原因',
      /* 分级用星级：列里和筛选项同一套写法；读屏名写全（「一级（三颗星）」），不只念符号。 */
      mappingTierStars: { '1': '★★★', '2': '★★', '3': '★', other: '—' },
      mappingTierAria: { '1': '一级（三颗星）', '2': '二级（两颗星）', '3': '三级（一颗星）', other: '未分级' },
      mappingTierFilterMulti: '按分级筛选（可多选）', mappingCountryFilterMulti: '按国家筛选（可多选）',
      /* 官网页筛选：三档与那一列同义（已核 = 有机构页；待核 = 还没核到；— = 不建/退役，没有页）。 */
      mappingOfficialFilterMulti: '按官网页筛选（可多选）', mappingOfficialChecked: '已核',
      /* 分级的中文名：导出里与星级同一格（`★★★ 一级`），界面只画星星，读屏名另有一套。 */
      mappingTierNames: { '1': '一级', '2': '二级', '3': '三级', other: '未分级' },
      /* 第三个页签：经济事件与央行活动——**不参与映射**，所以这一页没有原因筛选，也没有分级。 */
      mappingTabEvents: '事件 ({count})',
      mappingEventColumns: { time: '时间', country: '国家', title: '标题', provider: '来源', status: '状态' },
      mappingEventsEmpty: '暂无事件',
      mappingEventTitleMissing: '源未提供标题',
      mappingSheetEvents: '事件',
      /* 导出比界面多两列：中英名各一列（界面一格两行，导出拆开才筛选得动）。 */
      mappingExportNameZh: '中文名', mappingExportNameEn: '英文名',
      /* 状态闭集之外的值（源以后加了新状态）显示「无法确认」，不印枚举、也不留空。 */
      mappingStatusUnknown: '无法确认',
      catalogTitle: '全部事件',
      catalogOpenAria: '打开全部事件表',
      catalogNameFilter: '按名称筛选（中英均可）',
      catalogCountryFilter: '按国家筛选',
      catalogImportanceFilter: '按重要性筛选（high / medium / low）',
      catalogSourceLabelTag: '源原文名',
      catalogColumns: { name: '名称', country: '国家', period: '期间', date: '最近一次发布', next: '下次发布', time: '时刻', importance: '重要性' },
      catalogImportance: { high: '高', medium: '中', low: '低' },
    },
    weekday: ['一', '二', '三', '四', '五', '六', '日'],
    surprise: { beat: '超预期 {value}', miss: '低于预期 {value}', inline: '符合预期' },
    dataBy: 'Data by',
    closeHint: '关闭'
  },
  'en-US': {
    title: 'Key indicators · expectations',
    open: 'Open key indicators · expectations',
    rateTitle: 'Rate expectation',
    marketLinkAria: 'Open this market on Polymarket',
    rateUnit: 'bp',
    rateNote: 'Vertical axis = weighted expectation (bp) · above zero = a hike is priced, below = a cut',
    rateUnreadable: 'Not readable right now',
    rateFlat: 'Unchanged · vs yesterday',
    rateNoHistory: 'No earlier reading to compare',
    rateDeltaUp: '↑ +{value}bp · vs yesterday',
    rateDeltaDown: '↓ −{value}bp · vs yesterday',
    rateTruncated: 'Series truncated — only the last {days} days are drawn',
    chartAria: 'Rate expectation curve: each point is the five-bucket weighted expectation at that instant, in bp',
    eventNames: {
      cpi: 'CPI YoY', coreCpi: 'Core CPI', payrolls: 'Payrolls', corePce: 'Core PCE',
      decision: 'Rate decision', minutes: 'Meeting minutes'
    },
    panelExpectation: 'Weighted expectation',
    panelVsYesterday: 'vs yesterday',
    panelFlat: 'Unchanged',
    policyRate: 'Policy rate',
    policyPending: '12-09 scheduled',
    policyExpectation: 'A 25bp hike in December',
    policyMix: { hike25: 'Hike 25', hike50: 'Hike 50+', other: 'Other' },
    facts: { nextMeeting: 'Next meeting', range: 'Target range', sep: 'SEP median', lastVote: 'Last vote' },
    cards: {
      cpi: { title: 'CPI YoY', state: '11-10 published', unit: 'YoY', core: 'Core YoY', next: 'Next release', consensus: 'Expectation' },
      payrolls: { title: 'Payrolls', state: '11-06 published', unit: 'NFP change', unemployment: 'Unemployment', next: 'Next release', consensus: 'Expectation' },
      pce: { title: 'Core PCE', state: '10-29 published', unit: 'Core YoY', next: 'Next release', consensus: 'Expectation' }
    },
    cardStates: {
      notAvailable: 'Not available',
      unreadable: 'Not readable right now',
      readFailed: 'Read failed',
      scheduled: 'Not released yet',
      noSuchData: 'No such data',
      readFailedNote: 'This reading did not complete; reopen the drawer to retry.',
      noSuchDataNote: 'This period has no source at all.',
      sourceNoValueNote: 'The source did not provide this item.',
      missingCurrent: '{period} · no value for this period',
      missingCurrentNoPeriod: 'no value for this period',
      notRecorded: 'Not released this month',
      previousPeriod: 'Previous {value}',
      previousPeriodFrom: 'Previous {value} ({source} · {period})',
      previousUnreadable: 'Previous: not readable right now',
      noConsensus: 'No expectation',
      consensusSource: '{source} · {asOf}',
      vsPrevious: 'vs previous (unrevised) {value}'
    },
    expectedDiff: 'Surprise YoY {yoy} · core {core}',
    published: {
      minutes: 'Published {minutes} min ago',
      hours: 'Published {hours} h ago',
      yesterday: 'Published yesterday',
      beforeYesterday: 'Published the day before yesterday',
      daysAgo: '{days} days ago'
    },
    cardFace: {
      whenPublished: '{period} · published {time}',
      whenNext: 'Next release {period} · {date}',
      noSchedule: 'Next release · no schedule',
      sourceLine: 'Source {source} · {time}',
      chipUp: 'above expectation',
      chipDown: 'below expectation',
      chipFlat: 'in line',
      expectedMissing: 'No expectation',
      expectedState: 'Expectation status {state}',
      approx: 'about {value}',
      volume: 'Volume {value}',
      observed: 'observed {time}',
      updatedAt: 'Updated {date}',
      beforeRelease: '(before release)',
      expectedAllMissing: 'No expectation for this period (market not open)',
      marketLinkAria: '{name} market ({value}), opens in your browser',
      /* Not yet read ≠ no market: only while the read is in flight. */
      loading: 'Reading expectations',
      stateMarket: 'Market open',
      stateProvider: 'Data provider',
      stateNoSchedule: 'No schedule'
    },
    carousel: {
      prev: 'View released',
      next: 'View next release'
    },
    cardRows: {
      yoy: 'YoY',
      mom: 'MoM',
      coreYoy: 'Core YoY',
      coreMom: 'Core MoM',
      nonfarm: 'Nonfarm',
      unemployment: 'Unemployment',
      avgHourlyMom: 'Avg hourly MoM',
      avgHourlyYoy: 'Avg hourly YoY'
    },
    countdown: {
      days: 'in {days} days',
      today: 'today',
      hoursMinutes: '{hours}h {minutes}m left',
      minutes: '{minutes}m left'
    },
    // 来源按**真实 provider** 显示：写死一个名字等于替数据编出处。
    /* 官方序列的品牌名；旧源即将删除、不赋品牌名，Narwhal 用日历那份既有文案。 */
    sourceFred: 'FRED',
    minicalMonth: '{month}/{year}',
    minicalTitle: 'release calendar',
    minicalLegend: { done: 'Published', todo: 'Scheduled', today: 'Today', holiday: 'Holiday', bar: 'Tier 1', structure: 'Market structure' },
    minicalMarks: { tierOne: 'Tier 1 release', expiry: 'Major expiry' },
    minicalTools: { prev: 'Previous month', next: 'Next month', back: 'This month', refresh: 'Refresh market calendar', configure: 'Configure calendar', refreshing: 'Refreshing…', refreshed: 'Refreshed' },
    minicalNoData: 'No calendar data yet',
    minicalMore: '+{count}',
    minicalMoreAria: '{count} more not shown',
    missingCurrentWhy: 'October 2025 CPI was never published, so this period has no year-over-year denominator.',
    missingCurrentWhyAria: 'Why this period has no value',
    previousLabel: 'Previous',
    minicalUnavailable: 'This month\'s schedule is not readable right now',
    mkDay: {
      summary: 'Related to rates {related}',
      valueMissing: 'Not provided',
      publishedWithoutValues: 'Published · the source gave no value',
      other: 'Other {count} · none move rate expectations',
      collapse: 'Collapse {count} · none move rate expectations',
      none: 'No events that move rate expectations today',
      notToday: 'Nothing released today · showing the most recent day with a release',
      sequence: '{name} · {index}/{total}',
      intervalRows: { 'market.tax-loss-harvest': 'Tax-loss harvesting season (Oct 1 – Dec 31)', 'market.earnings-season': 'Earnings season (~6 weeks)', 'market.year-end-window-dressing': 'Year-end window dressing (last two weeks of December)' },
      restGroup: '{count} more',
      highEventGroup: 'High-importance events · {count}',
      expiryGroup: 'Options expiry · {count}',
      structureGroup: 'Market structure · {count}',
      tierGroup: '{tier} · {count} events',
      tiers: { '1': 'Tier 1', '2': 'Tier 2', '3': 'Tier 3', other: 'Untiered' },
      tabStandard: 'Standard ({count})',
      tabUnmapped: 'Not mapped ({count})',
      tabUnmappedUnknown: 'Not mapped',
      tabsAria: 'Switch the day\'s events by source',
      unmappedAria: 'Not mapped',
      unmappedEmpty: 'No unmapped events on this day',
      unmappedEmptyNote: 'The {count} standard events are in the other tab.',
      unmappedUnavailable: 'Not mapped: not readable right now',
      unmappedUnavailableNote: 'Not empty — this read did not come back.',
      repeatCount: '{count} releases this period',
      mappingTitle: 'Mapping rules',
      mappingOpenAria: 'Open the mapping rules table',
      mappingFilter: 'Filter by id / metric key / name',
      mappingExport: 'Export to Excel',
      mappingExportEmpty: 'Nothing to export from this tab',
      mappingExportAllNote: 'Exports every row of both sheets, regardless of the current filter',
      mappingTabCodes: 'Code table ({count})',
      mappingOnlyWithData: 'Only codes with data',
      mappingCodeCountryNote: 'The country of an event-type code is decided by each event',
      mappingCodeColumns: { code: 'Code', country: 'Country', name: 'Name', tier: 'Tier', measure: 'Measure', official: 'Official page', status: 'Status', sourceIds: 'Source ids', dataVolume: 'Rows' },
      mappingCountryAll: 'All countries', mappingCountryFilter: 'Filter by country',
      mappingCodeStatus: { active: 'Active', 'not-built': 'Not built', pending: 'Pending', retired: 'Retired' },
      mappingOfficialOpen: 'Open', mappingOfficialPending: 'Unverified', mappingOfficialNone: '—',
      /* 见中文那份的说明：悬停里不许出现英文 token，理由句与闭集同名键一一对应。 */
      mappingOfficialPendingReasons: {
        'official-source-todo': 'We could not reach the agency\'s page yet',
        'official-source-not-public': 'The agency has no durable public release page',
        'source-name-broken': 'The source name does not identify a publisher',
        'awaiting-data': 'This data has not arrived yet',
        'period-unresolved': 'The period cannot be resolved yet',
        'name-incomplete': 'The name set is incomplete'
      },
      mappingCodeEmpty: 'No matching codes',
      mappingSheetCodes: 'Code table',
      mappingTabUnmapped: 'Unmapped ({count})',
      mappingTabsAria: 'Switch between mapped and unmapped',
      mappingUnmappedEmpty: 'No new events to include yet',
      mappingUnavailable: 'Mapping rules are not readable right now',
      mappingSheetUnmapped: 'Unmapped',
      mappingUnmappedColumns: { sourceId: 'Source id', country: 'Country', rows: 'Rows', sample: 'Sample name', firstSeen: 'First seen', providers: 'Sources', reason: 'Reason' },
      mappingUnmappedReasons: {
        'no-code': 'No matching code', 'period-unresolved': 'Source gave no period', 'no-standard-row': 'Not in the standard table',
        'unknown-event-type': 'Event, not an indicator', 'missing-country': 'Source gave no country', 'bad-identity': 'Cannot identify',
        'no-values': 'No values in this release'
      },
      mappingReasonFilter: 'Filter by reason', mappingReasonAll: 'All reasons',
      mappingTierStars: { '1': '★★★', '2': '★★', '3': '★', other: '—' },
      mappingTierAria: { '1': 'Tier 1 (three stars)', '2': 'Tier 2 (two stars)', '3': 'Tier 3 (one star)', other: 'Untiered' },
      mappingTierFilterMulti: 'Filter by tier (multi)', mappingCountryFilterMulti: 'Filter by country (multi)',
      mappingOfficialFilterMulti: 'Filter by official page (multi)', mappingOfficialChecked: 'Verified',
      mappingTierNames: { '1': 'Tier 1', '2': 'Tier 2', '3': 'Tier 3', other: 'Untiered' },
      mappingTabEvents: 'Events ({count})',
      mappingEventColumns: { time: 'Time', country: 'Country', title: 'Title', provider: 'Source', status: 'Status' },
      mappingEventsEmpty: 'No events',
      mappingEventTitleMissing: 'No title from the source',
      mappingSheetEvents: 'Events',
      mappingExportNameZh: 'Chinese name', mappingExportNameEn: 'English name',
      mappingStatusUnknown: 'Cannot confirm',
      catalogTitle: 'All events',
      catalogOpenAria: 'Open the full event table',
      catalogNameFilter: 'Filter by name (any language)',
      catalogCountryFilter: 'Filter by country',
      catalogImportanceFilter: 'Filter by importance (high / medium / low)',
      catalogSourceLabelTag: 'source label',
      catalogColumns: { name: 'Name', country: 'Country', period: 'Period', date: 'Latest release', next: 'Next release', time: 'Time', importance: 'Importance' },
      catalogImportance: { high: 'High', medium: 'Medium', low: 'Low' },
    },
    weekday: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
    surprise: { beat: 'Above forecast {value}', miss: 'Below forecast {value}', inline: 'In line' },
    dataBy: 'Data by',
    closeHint: 'Close'
  }
} as const

/**
 * 「休市标记已关闭」与「休市表这次读不到」那两句、各带一个 ⓘ 原委：**句子只有一个来源**——
 * 产品文案表的 `pages.intelligence.portal.calendar.holiday` 那几对键
 * （看板那张卡与当日列表的按天标记读同一批键，改一句不会只改一半）。
 *
 * 这里只做「取哪几个键」的映射，不放句子；渲染侧把它交给 `helpTrigger`。
 * 为什么要有这一层：`.tsx` 里出现 `*Note` 结尾的标识符会被正文门禁拦（说明句只许进 ⓘ），
 * 所以在 `.ts` 里取好、`.tsx` 只传值——与 `mappingRulesCopy.ts` 同一个做法。
 *
 * `unreadable` 是**视图级**那一句（整年表没拉到时月格一个词都不铺，改由它在标题行交代，
 * 判据 3 / 13）；它与按天标记里同一句话同源，不另写措辞。
 */
export function holidayMarkersCopy(locale: 'zh-CN' | 'en-US'): Readonly<{
  off: string; help: string; unreadable: string; unreadableHelp: string
}> {
  const { markersOff, markersOffNote, unreadable, note } =
    productText[locale].pages.intelligence.portal.calendar.holiday
  return { off: markersOff, help: markersOffNote, unreadable, unreadableHelp: note.unreadable }
}

export type MacroIndicatorDrawerText = typeof macroIndicatorDrawerText['zh-CN'] | typeof macroIndicatorDrawerText['en-US']
