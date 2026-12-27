/**
 * 申猴 · 情报黑市（v2 静态还原）的中英两套界面文案。
 *
 * 键空间：`pages.intelligence.bazaar.*`；能力自持（同 we-media newsroomText），由
 * `bazaarTextRuntime` 按壳层语言解析；组件只写键/模板，不写字面量。
 * 内容数据（新闻标题/正文/解读、热点 tag、时刻）不在这里；状态/枚举/标签/模板/占位都走这里。
 */
export type BazaarTextLanguage = 'zh-CN' | 'en-US'

export const bazaarText = {
  'zh-CN': {
    brand: {
      title: '申猴 · 情报黑市',
      badge: 'INTELLIGENCE BAZAAR',
      sub: '观潮 / MacroBay · {count} 个新闻源 · 热点另榜'
    },
    pill: {
      running: '{who} · 正在分析'
    },
    settings: {
      open: '情报黑市设置'
    },
    state: {
      listUnavailable: '舆情流水没有读出来：{reason}',
      hotUnavailable: '热点榜没有读出来：{reason}',
      detailUnavailable: '这条新闻没有读出来：{reason}',
      analysisUnavailable: '这条新闻的分析结论没有读出来：{reason}',
      patrolUnavailable: '解读没有读出来：{reason}',
      hotNotCaptured: '尚未抓取热点榜',
      hotNoneMarket: '这一轮没有市场热点',
      windowEmpty: '这个时间窗口里没有舆情',
      detailMissing: '这条新闻已经不在了',
      noSelectable: '暂无可查看的热点或舆情',
      nothingReadable: '热点或舆情没有读出来，暂时没有可看的条目',
      squadUnavailable: '班组状态没有读出来：{reason}',
      bodyFailed: '正文没抓到，判断依据只有标题与摘要。',
      bodyShort: '正文太短，判断依据只有标题与摘要。',
      analysisMissing: '这条新闻的分析结论读不到'
    },
    common: {
      dash: '—'
    },
    detail: {
      empty: '点选热点、舆情或博主帖，查看详情'
    },
    stage: {
      stateUnknown: '状态未知',
      crew: {
        running: '运行中',
        queued: '排队中',
        idle: '空闲'
      },
      crewTask: {
        hotClassify: '热点分类',
        hotPatrol: '热点盯榜',
        hotSummary: '热点综述',
        bloggerLead: '观点研判',
        bloggerValue: '信息价值判定',
        working: '处理中'
      },
      statusPattern: '{state}：{subject}',
      flowQing: '青尾 取数',
      flowMo: '墨尾 提炼',
      flowMonkey: '申猴 终审',
      flowQingWatch: '青尾 盯榜',
      arrow: '→',
      deputyQing: '青尾',
      deputyMo: '墨尾'
    },
    slip: {
      hot: '热点 #{rank}',
      captured: '抓取 {time}',
      scanPattern: '{who} · {state}',
      blogger: '博主帖',
      news: '舆情',
      importance: '重要性 {n}',
      discussing: '浏览 {n}'
    },
    hot: {
      title: '热点追踪',
      subtitle: '币安广场热榜 · 与舆情流水分开',
      meta: '抓取 {time} · {count} 条',
      expired: ' · 榜单已过期',
      importance: '重要性 {n}',
      discussing: '浏览 {n}',
      kicker: '热点追踪 · 币安广场热榜 #{rank}',
      interpretation: '解读',
      link: '来源',
      openTopic: '打开话题页',
      noInterpretation: '（本条暂无解读）',
      persistedDays: '已持续 {n} 天',
      newBadge: '新'
    },
    news: {
      title: '舆情流水',
      subtitle: '按发布时间 · 新 → 旧',
      windowGroup: '时间窗口',
      windows: {
        all: '最近 60 条',
        '1h': '1 小时',
        '4h': '4 小时',
        '24h': '24 小时',
        '7d': '7 天'
      },
      meta: '{count} 条 · 最新 {time}',
      emptyFiltered: '当前筛选下没有条目',
      kicker: '舆情流水 · 新闻条目',
      published: '发布 {time}',
      deepRead: '深读 {value}',
      deepReadYes: '是',
      deepReadNo: '否',
      deepReadUnanswered: '未回答',
      audienceChip: '受众 {value}',
      scoreStateAdmission: '评分状态：仅完成收录，尚未评分。页面不补分数。',
      originalTitle: '原文标题',
      factTitle: '事实',
      interpretationFactTitle: '解读 · 事实',
      marketTitle: '解读 · 市场影响',
      excerptTitle: '正文摘录（库内原文前 {n} 字，全文 {m} 字）',
      excerptTitleNoFull: '正文摘录（库内原文前 {n} 字）',
      emptyBody: '库内暂无正文与解读。',
      whyTitle: '为什么值得分析',
      magnitudeLabel: '量级',
      magnitudeValue: '{n}/10',
      systemicLabel: '系统节点',
      systemicYes: '是',
      systemicNo: '否',
      sensitivityLabel: '市场敏感度',
      scale: {
        s1: 'S1 规模',
        s2: 'S2 波及范围',
        s3: 'S3 结构性',
        s4: 'S4 罕见度',
        s5: 'S5 时效'
      },
      formula: '清单总分 {score} = 4×{s1} + 2×{s2} + 2×{s3} + 2×{s4} + 3×{s5}',
      audienceTitle: '谁最关心',
      economicTitle: '经济影响',
      extractedTitle: '这条新闻拆出了什么',
      kind: '事件类',
      entities: '涉及实体',
      quotes: '原文引句',
      checksTitle: '读数核对',
      checkLine: '{label}：{value} · {time}',
      checkLineNoTime: '{label}：{value}',
      invalidationTitle: '什么情况下这个看法会变',
      deepReviewTitle: '要不要转深评',
      deepReviewYes: '要转',
      deepReviewNo: '不转'
    },
    bloggers: {
      title: '博主帖',
      subtitle: '博主的观点与解读',
      emptyNoPosts: '最近 7 天没有带图或视频的博主帖',
      unavailable: '博主帖没有读出来：{reason}',
      original: '原帖',
      truncated: '只显示前 {n} 字',
      detailKicker: '博主帖 · 观点',
      detailTextUnavailable: '这条帖子的正文没有读出来',
      openItem: '查看这条博主帖：@{handle}',
      mediaAltPhoto: '博主帖配图',
      mediaAltVideo: '博主帖视频封面',
      mediaAltGif: '博主帖动图封面',
      mediaOpen: '打开原帖',
      mediaGifBadge: '动图',
      mediaImageUnavailable: '图片没有读出来',
      mediaCoverUnavailable: '封面没有读出来',
      collectionSuccess: '采集成功 {time}',
      collectionFailed: '采集失败 {time}',
      collectionNone: '尚未采集',
      collectionUnreadable: '采集状态没有读出来',
      metrics: {
        views: '浏览 {n}',
        replies: '回复 {n}',
        reposts: '转发 {n}',
        likes: '点赞 {n}',
        bookmarks: '收藏 {n}',
        capturedAt: '采集于 {time}',
        viewsGrowth: '浏览增速约 {n}/小时'
      }
    },
    time: {
      daySep: '{month} 月 {day} 日'
    },
    kind: {
      exploit: '漏洞利用',
      halt: '暂停交易·提现',
      listing: '上币·上线',
      delisting: '下架·停止交易',
      etfApproval: 'ETF 审批',
      enforcement: '执法·处罚',
      macroRelease: '宏观数据发布',
      policy: '政策·监管规则',
      marketMove: '行情波动',
      etfFlow: 'ETF 资金流',
      capitalFlow: '资金流',
      corporate: '公司动态',
      other: '其他'
    },
    source: {
      secRss: 'SEC 监管公告',
      coindeskRss: 'CoinDesk 新闻',
      binanceAnnouncements: '币安公告',
      binanceSquareNews: '币安广场新闻',
      blockbeatsNewsflash: 'BlockBeats 律动',
      okxLatestAnnouncements: 'OKX 公告',
      federalReserveRss: '美联储新闻稿',
      cftcRss: 'CFTC 监管公告',
      xArticles: 'X'
    },
    analysisState: {
      label: {
        published: '已分析',
        queued: '已排上队',
        running: '正在分析',
        notTriggered: '未触发',
        noRecord: '没有触发记录'
      },
      withReason: '{state}：{reason}',
      reasonUnknown: '原因没记录',
      aria: '分析状态：{state}',
      ariaWithReason: '分析状态：{state}，{reason}',
      reasons: {
        'sentiment-rules-engine': '规则判断，不触发自动分析',
        'deep-read-declined': '不值得深读',
        'sentiment-below-magnitude': '量级不到进列表的门槛',
        'sentiment-magnitude-absent': '还没有量级判定',
        'sentiment-no-story-key': '挑不出实体，无法归并',
        'sentiment-stale': '发布已超过 3 小时',
        'sentiment-before-enabled': '早于自动分析启用的时刻',
        'sentiment-invalid-time': '时间读不出来，不判断',
        'sentiment-no-judgment': '这条新闻的判定暂时读不到',
        'market-state-cooldown': '离上一条新闻排上队不到一小时，这条这次没排上',
        'signal-repeated-failure-backoff': '这条规则连续几次都没跑成，先停下等人工处理；手动跑一次成功即可恢复自动分析',
        'signal-batch-oversized': '这次要分析的新闻太多，挤在了一批里没能提交，下一轮会重新分批'
      }
    },
    sensitivity: {
      high: '高',
      medium: '中',
      low: '低'
    }
  },
  'en-US': {
    brand: {
      title: 'Monkey · Intelligence Bazaar',
      badge: 'INTELLIGENCE BAZAAR',
      sub: 'MacroBay · {count} news sources · hot topics on a separate board'
    },
    pill: {
      running: '{who} · Analysing'
    },
    settings: {
      open: 'Intelligence settings'
    },
    state: {
      listUnavailable: 'The sentiment stream could not be read: {reason}',
      hotUnavailable: 'The hot board could not be read: {reason}',
      detailUnavailable: 'This news item could not be read: {reason}',
      analysisUnavailable: 'The analysis conclusion for this news item could not be read: {reason}',
      patrolUnavailable: 'The interpretation could not be read: {reason}',
      hotNotCaptured: 'No hot board has been captured yet.',
      hotNoneMarket: 'No market hot topics this round.',
      windowEmpty: 'There are no sentiment items in this time window.',
      detailMissing: 'This news item is no longer available.',
      noSelectable: 'No hot topics or sentiment items to view yet.',
      nothingReadable: 'The hot topics or the sentiment stream could not be read, so there is nothing to view yet.',
      squadUnavailable: 'The crew status could not be read: {reason}',
      bodyFailed: 'The body could not be fetched; it was judged from the headline and summary only.',
      bodyShort: 'The body is too short; it was judged from the headline and summary only.',
      analysisMissing: 'The analysis conclusion for this news item could not be read.'
    },
    common: {
      dash: '—'
    },
    detail: {
      empty: 'Select a hot topic, news item, or blogger post to view details'
    },
    stage: {
      stateUnknown: 'Status unknown',
      crew: {
        running: 'Running',
        queued: 'Queued',
        idle: 'Idle'
      },
      crewTask: {
        hotClassify: 'Hot topic classification',
        hotPatrol: 'Hot topic patrol',
        hotSummary: 'Hot topic recap',
        bloggerLead: 'Post impact review',
        bloggerValue: 'Information value review',
        working: 'Working'
      },
      statusPattern: '{state}: {subject}',
      flowQing: 'Qingwei · Fetch',
      flowMo: 'Mowei · Distill',
      flowMonkey: 'Monkey final review',
      flowQingWatch: 'Qingwei · Watching the board',
      arrow: '→',
      deputyQing: 'Qingwei',
      deputyMo: 'Mowei'
    },
    slip: {
      hot: 'Hot topic #{rank}',
      captured: 'Captured {time}',
      scanPattern: '{who} · {state}',
      blogger: 'Blogger post',
      news: 'Sentiment',
      importance: 'Importance {n}',
      discussing: '{n} views'
    },
    hot: {
      title: 'Hot topics',
      subtitle: 'Binance Square hot board · separate from Sentiment',
      meta: 'Captured {time} · {count} items',
      expired: ' · board expired',
      importance: 'Importance {n}',
      discussing: '{n} views',
      kicker: 'Hot topics · Binance Square hot board #{rank}',
      interpretation: 'Interpretation',
      link: 'Source',
      openTopic: 'Open topic page',
      noInterpretation: '(No interpretation for this topic)',
      persistedDays: 'Active {n} days',
      newBadge: 'New'
    },
    news: {
      title: 'Sentiment stream',
      subtitle: 'By publish time · new → old',
      windowGroup: 'Time window',
      windows: {
        all: 'Latest 60',
        '1h': '1 hour',
        '4h': '4 hours',
        '24h': '24 hours',
        '7d': '7 days'
      },
      meta: '{count} items · latest {time}',
      emptyFiltered: 'No items under this filter',
      kicker: 'Sentiment stream · news item',
      published: 'Published {time}',
      deepRead: 'Deep read {value}',
      deepReadYes: 'Yes',
      deepReadNo: 'No',
      deepReadUnanswered: 'Not answered',
      audienceChip: 'Audience {value}',
      scoreStateAdmission: 'Scoring status: collected only, not scored yet. This page does not fill in a score.',
      originalTitle: 'Original title',
      factTitle: 'Facts',
      interpretationFactTitle: 'Interpretation · Facts',
      marketTitle: 'Interpretation · Market impact',
      excerptTitle: 'Body excerpt (first {n} chars of the stored original, {m} in total)',
      excerptTitleNoFull: 'Body excerpt (first {n} chars of the stored original)',
      emptyBody: 'No body or interpretation stored for this item.',
      whyTitle: 'Why it was analysed',
      magnitudeLabel: 'Magnitude',
      magnitudeValue: '{n}/10',
      systemicLabel: 'Systemic node',
      systemicYes: 'Yes',
      systemicNo: 'No',
      sensitivityLabel: 'Market sensitivity',
      scale: {
        s1: 'S1 Scale',
        s2: 'S2 Reach',
        s3: 'S3 Structural',
        s4: 'S4 Rarity',
        s5: 'S5 Timeliness'
      },
      formula: 'Checklist score {score} = 4×{s1} + 2×{s2} + 2×{s3} + 2×{s4} + 3×{s5}',
      audienceTitle: 'Who cares most',
      economicTitle: 'Economic impact',
      extractedTitle: 'What this story yields',
      kind: 'Event kind',
      entities: 'Entities',
      quotes: 'Quotes',
      checksTitle: 'Readings checked',
      checkLine: '{label}: {value} · {time}',
      checkLineNoTime: '{label}: {value}',
      invalidationTitle: 'What would change this view',
      deepReviewTitle: 'Send for deep review?',
      deepReviewYes: 'Yes',
      deepReviewNo: 'No'
    },
    bloggers: {
      title: 'Blogger posts',
      subtitle: 'Opinion and commentary from bloggers',
      emptyNoPosts: 'No blogger posts with images or video in the last 7 days.',
      unavailable: 'Blogger posts could not be read: {reason}',
      original: 'Original post',
      truncated: 'Showing the first {n} characters.',
      detailKicker: 'Blogger post · Opinion',
      detailTextUnavailable: 'This post\'s text could not be read',
      openItem: 'View this blogger post: @{handle}',
      mediaAltPhoto: 'Photo in the blogger post',
      mediaAltVideo: 'Video cover in the blogger post',
      mediaAltGif: 'GIF cover in the blogger post',
      mediaOpen: 'Open original post',
      mediaGifBadge: 'GIF',
      mediaImageUnavailable: 'Image could not be read',
      mediaCoverUnavailable: 'Cover could not be read',
      collectionSuccess: 'Collection succeeded {time}',
      collectionFailed: 'Collection failed {time}',
      collectionNone: 'Not collected yet',
      collectionUnreadable: 'Collection status could not be read',
      metrics: {
        views: '{n} views',
        replies: '{n} replies',
        reposts: '{n} reposts',
        likes: '{n} likes',
        bookmarks: '{n} bookmarks',
        capturedAt: 'Captured {time}',
        viewsGrowth: 'View growth ~{n}/hour'
      }
    },
    time: {
      daySep: '{month}/{day}'
    },
    kind: {
      exploit: 'Exploit',
      halt: 'Trading/withdrawal halt',
      listing: 'Listing',
      delisting: 'Delisting',
      etfApproval: 'ETF approval',
      enforcement: 'Enforcement',
      macroRelease: 'Macro release',
      policy: 'Policy & rules',
      marketMove: 'Market move',
      etfFlow: 'ETF flow',
      capitalFlow: 'Capital flow',
      corporate: 'Corporate',
      other: 'Other'
    },
    source: {
      secRss: 'SEC regulatory notices',
      coindeskRss: 'CoinDesk News',
      binanceAnnouncements: 'Binance announcements',
      binanceSquareNews: 'Binance Square News',
      blockbeatsNewsflash: 'BlockBeats',
      okxLatestAnnouncements: 'OKX announcements',
      federalReserveRss: 'Federal Reserve press releases',
      cftcRss: 'CFTC regulatory notices',
      xArticles: 'X'
    },
    analysisState: {
      label: {
        published: 'Analysed',
        queued: 'Queued',
        running: 'Analysing',
        notTriggered: 'Not triggered',
        noRecord: 'No trigger record'
      },
      withReason: '{state}: {reason}',
      reasonUnknown: 'reason not recorded',
      aria: 'Analysis status: {state}',
      ariaWithReason: 'Analysis status: {state}, {reason}',
      reasons: {
        'sentiment-rules-engine': 'judged by the fallback rules; not auto-analysed',
        'deep-read-declined': 'not worth a deeper read',
        'sentiment-below-magnitude': 'below the list threshold',
        'sentiment-magnitude-absent': 'no magnitude grade yet',
        'sentiment-no-story-key': 'no named entities, so it cannot be merged',
        'sentiment-stale': 'published more than 3 hours ago',
        'sentiment-before-enabled': 'published before auto analysis was enabled',
        'sentiment-invalid-time': 'time could not be read, so it is not judged',
        'sentiment-no-judgment': 'the judgment for this story could not be read',
        'market-state-cooldown': 'Less than an hour after the previous news item was queued, so this one was not queued this time',
        'signal-repeated-failure-backoff': 'This rule failed several times in a row, so it is paused; one successful manual run restores automatic analysis',
        'signal-batch-oversized': 'Too many stories landed in one batch for the submission to carry; they are split again next round'
      }
    },
    sensitivity: {
      high: 'High',
      medium: 'Medium',
      low: 'Low'
    }
  }
} as const

function flattenTable(table: unknown, prefix: string, out: Map<string, string>): void {
  if (typeof table === 'string') {
    out.set(prefix, table)
    return
  }
  if (table === null || typeof table !== 'object') return
  for (const [key, value] of Object.entries(table as Record<string, unknown>)) {
    flattenTable(value, prefix === '' ? key : `${prefix}.${key}`, out)
  }
}

const TABLES: Readonly<Record<BazaarTextLanguage, ReadonlyMap<string, string>>> = {
  'zh-CN': (() => {
    const map = new Map<string, string>()
    flattenTable(bazaarText['zh-CN'], '', map)
    return map
  })(),
  'en-US': (() => {
    const map = new Map<string, string>()
    flattenTable(bazaarText['en-US'], '', map)
    return map
  })()
}

export function fillBazaarTemplate(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (params === undefined) return template
  return template.replace(/\{([\w-]+)\}/g, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}

export function resolveBazaarText(
  language: BazaarTextLanguage,
  path: string,
  params?: Readonly<Record<string, string | number>>
): string {
  const template = TABLES[language].get(path)
  if (template === undefined) return path
  return fillBazaarTemplate(template, params)
}

export function bazaarTextKeys(language: BazaarTextLanguage): ReadonlySet<string> {
  return new Set(TABLES[language].keys())
}
