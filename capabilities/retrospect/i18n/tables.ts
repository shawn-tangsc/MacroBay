/**
 * 午马能力两语文案表（B1 配置面起步）。键集两语必须相等（由 `index.test.ts` 钉住）；
 * 可见文案零字面量；时间占位符由调用方按读者设置时区格式化后填入。
 */
export type RetrospectLanguage = 'zh-CN' | 'en-US'

export const retrospectText: Readonly<Record<RetrospectLanguage, Readonly<Record<string, string>>>> = Object.freeze({
  'zh-CN': Object.freeze({
    'retrospect.settings.title': '交易所账户与同步',
    'retrospect.settings.loading': '正在读取连接配置…',
    'retrospect.settings.disclosure': '午马只读你的账户，不会下单、撤单或转账。',
    'retrospect.settings.connectionsLabel': '交易所连接',
    'retrospect.settings.connectionsInfo': '两条连接各自配置、启停、校验和更新；一条失败或停用不影响另一条。',
    'retrospect.settings.infoAria': '说明',
    'retrospect.settings.connectedGroup': '已接入',
    'retrospect.settings.waitlistTitle': '待接入清单',
    'retrospect.settings.waitlistDescription': '这些交易所尚未接入，暂时只能查看，不能配置或启用。',
    'retrospect.settings.waitlistStatus': '待接入',
    'retrospect.settings.waitlistCardMeta': '暂不可配置',
    'retrospect.settings.globalDefault': '全局默认同步策略',
    'retrospect.settings.globalDefaultCurrent': '当前默认：{tier}',
    'retrospect.settings.globalDefaultDescription': '全局默认同步策略只对设为「跟随全局」的连接生效。',
    'retrospect.settings.strategy': '同步策略',
    'retrospect.settings.strategy.follow': '跟随全局',
    'retrospect.settings.strategy.manual': '手动',
    'retrospect.settings.strategy.balanced': '均衡',
    'retrospect.settings.strategy.realtime': '实时',
    'retrospect.settings.strategy.manualDesc': '只在你点「刷新快照」或「重同步交易」时更新；账户快照与交易同步都不自动更新。',
    'retrospect.settings.strategy.balancedDesc': '每 5 分钟刷新账户快照；交易同步开启时每 1 分钟拉取成交和收入。',
    'retrospect.settings.strategy.realtimeDesc': '每 5 分钟刷新账户快照；交易同步开启时每 1 分钟更新成交（有实时流的连接走推送并每 1 分钟用接口兜底）；对账约每 15 分钟一次。',
    'retrospect.settings.strategy.followDesc': '这条连接跟随全局默认同步策略。',
    'retrospect.settings.strategy.ownDesc': '这条连接使用自己的同步策略；改全局默认不会影响它。',
    'retrospect.settings.strategy.effectiveLine': '当前生效：{tier}。{desc}',
    'retrospect.settings.connectionStatus': '连接状态',
    'retrospect.settings.exchange': '交易所',
    'retrospect.settings.status': '状态',
    'retrospect.settings.lastSync': '上次成功同步',
    'retrospect.settings.lastError': '最近错误',
    'retrospect.settings.lastTest': '上次校验 {time}',
    'retrospect.settings.neverChecked': '还没有校验',
    'retrospect.settings.neverSynced': '还没有同步',
    'retrospect.settings.configure': '点击配置',
    'retrospect.settings.connMetaSynced': '截至 {time}',
    'retrospect.settings.lastSyncAt': '上次成功同步：{time}',
    'retrospect.settings.enable': '启用连接',
    'retrospect.settings.disable': '停用连接',
    'retrospect.settings.enableRequirement': '先让全部只读能力通过校验',
    'retrospect.settings.enableConnectionFirst': '先启用连接',
    'retrospect.settings.status.not-configured': '未配置',
    'retrospect.settings.status.testing': '校验中',
    'retrospect.settings.status.ready': '正常',
    'retrospect.settings.status.failed': '失败',
    'retrospect.settings.status.disabled': '已停用',
    'retrospect.settings.failure.invalid-credentials': '凭证无效',
    'retrospect.settings.failure.permission-insufficient': '只读权限不足',
    'retrospect.settings.failure.ip-not-allowlisted': 'IP 不在白名单',
    'retrospect.settings.failure.network-error': '网络或交易所不可用',
    'retrospect.settings.failure.exchange-unavailable': '网络或交易所不可用',
    'retrospect.settings.failure.rate-limited': '请求过于频繁',
    'retrospect.settings.failure.unknown': '失败',
    'retrospect.settings.error.invalid-credentials': '凭据无效，请检查 API Key、Secret（OKX 还包括 Passphrase）。',
    'retrospect.settings.error.permission-insufficient': '只读权限不足：缺少 {missing}。请更新 API Key 的只读权限后重新测试，通过后才能启用。',
    'retrospect.settings.error.ip-not-allowlisted': '当前 IP 不在 API Key 的白名单里。请到交易所添加后重试。',
    'retrospect.settings.error.network-error': '暂时连不上交易所，请稍后重试。',
    'retrospect.settings.error.exchange-unavailable': '暂时连不上交易所，请稍后重试。',
    'retrospect.settings.error.rate-limited': '请求过于频繁，请稍后重试。',
    'retrospect.settings.error.unknown': '连接失败，请稍后重试。',
    'retrospect.settings.error.disabled': '连接已停用，不会继续同步。',
    'retrospect.settings.creds': '只读凭据',
    'retrospect.settings.egressIp.label': '对外 IP',
    'retrospect.settings.egressIp.hint': '交易所看到的 IP。走代理时是代理出口 IP；把它加入 API Key 的 IP 白名单。',
    'retrospect.settings.egressIp.loading': '正在获取对外 IP…',
    'retrospect.settings.egressIp.unavailable': '暂时拿不到对外 IP。可以重试。',
    'retrospect.settings.egressIp.retry': '重试',
    'retrospect.settings.egressIp.refresh': '刷新对外 IP',
    'retrospect.settings.egressIp.checkedAt': '检测于 {time}',
    'retrospect.settings.egressIp.family.ipv4': 'IPv4',
    'retrospect.settings.egressIp.family.ipv6': 'IPv6',
    'retrospect.settings.egressIp.reason.proxy-error': '网络或代理不可用。',
    'retrospect.settings.egressIp.reason.network-error': '网络或代理不可用。',
    'retrospect.settings.egressIp.reason.timeout': '对外 IP 查询服务暂时不可用。',
    'retrospect.settings.egressIp.reason.rate-limited': '对外 IP 查询过于频繁，请稍后重试。',
    'retrospect.settings.egressIp.reason.invalid-response': '对外 IP 查询返回了无法识别的内容。',
    'retrospect.settings.showAria': '显示 {field}',
    'retrospect.settings.hideAria': '隐藏 {field}',
    'retrospect.settings.copyAria': '复制 {field}',
    'retrospect.settings.copied': '已复制',
    'retrospect.settings.copyFailed': '复制失败',
    'retrospect.settings.test': '测试连接',
    'retrospect.settings.testing': '校验中…',
    'retrospect.settings.connect': '连接交易所账户',
    'retrospect.settings.replaceCreds': '更换凭证',
    'retrospect.settings.save': '保存凭证',
    'retrospect.settings.saving': '保存中…',
    'retrospect.settings.cancel': '取消',
    'retrospect.settings.formTestPass': '凭证校验通过，可以保存并启用。',
    'retrospect.settings.formTestPartial': '凭证可用，但以下只读能力未通过：{missing}。补齐后才能启用。',
    'retrospect.settings.formTestFail': '凭证校验失败，请检查只读权限、IP 白名单或网络。',
    'retrospect.settings.formMissing': '必填字段未填：{field}。',
    'retrospect.settings.keyPlaceholder': '粘贴只读 API Key',
    'retrospect.settings.secretPlaceholder': '粘贴 API Secret',
    'retrospect.settings.passphrasePlaceholder': '粘贴 Passphrase',
    'retrospect.settings.listSeparator': '、',
    'retrospect.settings.readChecks': '只读权限检查',
    'retrospect.settings.checksAt': '校验于 {time}',
    'retrospect.settings.check.available': '可用',
    'retrospect.settings.check.missing-permission': '缺权限',
    'retrospect.settings.check.check-failed': '校验失败',
    'retrospect.settings.check.unchecked': '未校验',
    'retrospect.settings.writeKeyWarning': '这个 Key 带有交易或提现权限。本应用只读取数据，仍建议换成只读 Key。',
    'retrospect.settings.credentialsRemoved': '凭证已清除。这条连接已同步的数据仍保留，但不再更新。',
    'retrospect.settings.sync': '同步',
    'retrospect.settings.tradeSync': '交易同步',
    'retrospect.settings.tradeSyncDesc': '同步成交、手续费和资金费，用于交易列表和复盘。',
    'retrospect.settings.tradeSyncOff': '未开启',
    'retrospect.settings.tradeSyncError': '最近错误：{error}',
    'retrospect.settings.streamLive': '实时成交流',
    'retrospect.settings.streamPillLive': '已连接',
    'retrospect.settings.streamPillReconnecting': '正在重连',
    'retrospect.settings.streamPillFallback': '定时快照',
    'retrospect.settings.streamReconnectingLine': '实时流已断开，正在重连。',
    'retrospect.settings.streamFallbackLine': '实时流已断开，正在使用定时快照。',
    'retrospect.settings.pollLabel': '成交更新',
    'retrospect.settings.pollPill': '轮询',
    'retrospect.settings.pollLine': '交易同步开启时每 1 分钟轮询一次，v1 不建私有流。',
    'retrospect.settings.refresh': '刷新快照',
    'retrospect.settings.resync': '重同步交易',
    'retrospect.settings.refreshBusy': '正在刷新快照…',
    'retrospect.settings.resyncBusy': '正在重同步交易…',
    'retrospect.settings.lastSnapshot': '上次快照请求 {time}',
    'retrospect.settings.neverSnapshot': '还没有成功同步',
    'retrospect.settings.lastResync': '上次重同步 {time}',
    'retrospect.settings.neverResync': '还没有重同步过',
    'retrospect.settings.refreshReason': '连接未启用，无法刷新快照。',
    'retrospect.settings.resyncReasonDisabled': '连接未启用，无法重同步交易。',
    'retrospect.settings.resyncReasonOff': '交易同步未开启，无法重同步交易。',
    'retrospect.settings.credOps': '凭证操作',
    'retrospect.settings.changeCreds': '更换凭证',
    'retrospect.settings.clearCreds': '清除凭证',
    'retrospect.settings.clearTitleFor': '清除 {exchange} 的凭证？',
    'retrospect.settings.clearBody': '清除这条连接的凭证会停用它，并删除已保存的凭据（OKX 还包括 Passphrase）。这条连接已同步的持仓、交易和复盘仍会保留，但不再更新；另一条连接不受影响。',
    'retrospect.settings.confirmClear': '清除',
    'retrospect.settings.resyncTitle': '重同步交易？',
    'retrospect.settings.resyncBody': '会重新拉取这条连接最近 30 天的成交与收入，并重建这 30 天内的交易和收入归属；更早的已同步记录和复盘不受影响。',
    'retrospect.settings.confirmResync': '重同步',
    'retrospect.settings.infoCredsTitle': '如何创建只读 Key',
    'retrospect.settings.infoCredsP1': '币安：在 API 管理里新建 Key，只勾「读取」、不要勾交易或提现，需要时配 IP 白名单。OKX（欧易）：新建 API Key 时勾选「读取」，设置 Passphrase，并按 OKX（欧易）要求配置 IP 白名单。',
    'retrospect.settings.infoCredsP2': '保存后默认掩码显示；点眼睛或复制按钮才会读取明文，明文不进日志。',
    'retrospect.settings.saveFailed': '保存失败，请重试。',
    'retrospect.settings.operationFailed': '操作失败，请重试。',
    'retrospect.settings.revealFailed': '无法读取该字段。',
    'retrospect.settings.untested': '还没有校验',
    'retrospect.portfolio.title': '午马 · 持仓复盘',
    'retrospect.stream.task.snapshot': '账户快照',
    'retrospect.stream.task.tradeSync': '交易同步',
    'retrospect.stream.task.tradeReconcile': '交易对账',
    'retrospect.stream.task.retentionPrune': '保留期清理',
    'retrospect.stream.lineDone': '{title} · {task} · {exchange} · {result}',
    'retrospect.stream.lineWithReason': '{title} · {task} · {exchange} · {result} · {reason}',
    'retrospect.stream.lineWithReasonNoExchange': '{title} · {task} · {result} · {reason}',
    'retrospect.stream.linePruneDone': '{title} · {task} · {result} · 清理 {count} 条',
    'retrospect.stream.reason.exchange-not-implemented': '交易所暂不支持',
    'retrospect.stream.reason.sync-in-progress': '上一轮同步还没结束',
    'retrospect.stream.reason.connection-not-found': '找不到这条连接',
    'retrospect.stream.reason.invalid-payload': '任务参数无效',
    'retrospect.stream.reason.not-ready': '连接还没就绪',
    'retrospect.stream.reason.invalid-sync-policy': '同步策略设置无效',
    'retrospect.stream.reason.prune-failed': '清理没有完成',
    'retrospect.stream.reason.other': '其他原因（{code}）',
    'retrospect.portfolio.metaConnected': '只读账户 · {exchange}',
    'retrospect.portfolio.metaDisconnected': '只读账户 · 未连接',
    'retrospect.portfolio.exchangeJoiner': ' + ',
    'retrospect.portfolio.footer': '只读连接 · 不会下单、撤单或转账',
    'retrospect.portfolio.loading': '正在读取账户连接…',
    'retrospect.portfolio.noConnectionTitle': '还没有连接交易所账户。',
    'retrospect.portfolio.noConnectionReason': '连接后，这里会显示你的持仓、交易和复盘。',
    'retrospect.portfolio.connect': '连接交易所账户',
    'retrospect.portfolio.neverSyncedTitle': '还没有成功同步',
    'retrospect.portfolio.neverSyncedReason': '配置好连接并启用后，同步一次账户数据，这里会显示持仓。',
    'retrospect.portfolio.tabsLabel': '午马内容',
    'retrospect.portfolio.tabPositions': '持仓',
    'retrospect.portfolio.metaBase': '时刻 {time} · 金额单位 USDT',
    'retrospect.portfolio.metaConn': '账户快照截至 {time}',
    'retrospect.portfolio.viewLabel': '持仓视图',
    'retrospect.portfolio.viewExchange': '按交易所',
    'retrospect.portfolio.viewCoin': '按币种',
    'retrospect.portfolio.equity': '合约权益（USDT）',
    'retrospect.portfolio.unrealized': '合约未实现盈亏（USDT）',
    'retrospect.portfolio.unrealizedShort': '未实现盈亏',
    'retrospect.portfolio.unavailable': '不可用',
    'retrospect.portfolio.spotSection': '现货',
    'retrospect.portfolio.spotNotValued': '未估值',
    'retrospect.portfolio.spotQty': '数量 {total} {unit} · 可用 {free} · 冻结 {locked}',
    'retrospect.portfolio.spotSourceLine': '数量 {total} {unit}',
    'retrospect.portfolio.market.contract.binance': 'U 本位合约',
    'retrospect.portfolio.market.contract.okx': 'USDT 本位永续',
    'retrospect.portfolio.contractSection': 'U 本位合约',
    'retrospect.portfolio.contractLine1': '数量 {qty} · 名义敞口 {notional} USDT',
    'retrospect.portfolio.contractLine2': '开仓 {entry} · 标记 {mark} · 保证金 {margin} USDT · {lev}',
    'retrospect.portfolio.contractLine3': '强平价 {liq}（缓冲 {buffer}）',
    'retrospect.portfolio.rawLine': '原始 {count} 张 × {face} {base}/张 = {qty} {base}',
    'retrospect.portfolio.rawOnly': '原始 {count} 张',
    'retrospect.portfolio.walletTrade': '交易账户',
    'retrospect.portfolio.walletFund': '资金账户',
    'retrospect.portfolio.walletBalance': '可用 {free} · 冻结 {locked}',
    'retrospect.portfolio.walletTotal': '两钱包合计',
    'retrospect.portfolio.walletMissingNotice': '资金账户读不到；两钱包合计不可用，跨所现货合计不计入 OKX。',
    'retrospect.portfolio.walletMissingRow': '不可用（读不到资金账户余额）',
    'retrospect.portfolio.historyTag': '历史数据',
    'retrospect.portfolio.clearedNotice': '凭证已清除。这条连接已同步的数据仍保留，但不再更新。',
    'retrospect.portfolio.disabledTitle': '连接已停用',
    'retrospect.portfolio.disabledReason': '连接已停用，不会继续同步。',
    'retrospect.portfolio.disabledNotice': '连接已停用，不会继续同步。',
    'retrospect.portfolio.staleNotice': '数据已过期。上次成功更新：{time}。',
    'retrospect.portfolio.syncFailedNotice': '暂时连不上交易所，请稍后重试。',
    'retrospect.portfolio.partialNotice': '部分数据不可用，其余仍可查看。',
    'retrospect.portfolio.permissionTitle': '只读权限不足',
    'retrospect.portfolio.invalidTitle': '凭证无效',
    'retrospect.portfolio.connectionFailedTitle': '连接失败',
    'retrospect.portfolio.networkTitle': '这部分数据暂时拿不到。',
    'retrospect.portfolio.emptyTitle': '当前没有持仓。',
    'retrospect.portfolio.emptyReason': '这条连接读取成功，确实没有持仓。',
    'retrospect.portfolio.unmapped': '未映射资产',
    'retrospect.portfolio.unmappedNote': '元数据缺失，不折算、不猜；只显示原生符号与原始张数。',
    'retrospect.portfolio.metaUnavailableTag': '元数据不可用',
    'retrospect.portfolio.unsupportedSection': '不支持的市场',
    'retrospect.portfolio.unsupportedNote': '不支持的市场类型；不折算、不猜，不计入任何合计。',
    'retrospect.portfolio.unsupported': '不支持',
    'retrospect.portfolio.sideLong': '多头',
    'retrospect.portfolio.sideShort': '空头',
    'retrospect.portfolio.marketCoinm': '币本位合约',
    'retrospect.portfolio.byCoinCount': '{n} 条',
    'retrospect.portfolio.contractLong': '多头合约',
    'retrospect.portfolio.contractShort': '空头合约',
    'retrospect.portfolio.noHoldings': '无持仓',
    'retrospect.portfolio.total': '合计',
    'retrospect.portfolio.totalSpotKind': '现货数量',
    'retrospect.portfolio.totalLongKind': '多头合约名义',
    'retrospect.portfolio.totalShortKind': '空头合约名义',
    'retrospect.portfolio.totalPartial': '部分',
    'retrospect.portfolio.totalNotIncluded': '未计入',
    'retrospect.portfolio.totalExcluded': '未计入：{sources}'
    ,'retrospect.portfolio.actionAccount': '去配置'
    ,'retrospect.portfolio.overviewTitle': '总览'
    ,'retrospect.portfolio.overviewLabel': '跨所总览'
    ,'retrospect.portfolio.overviewEquityTotal': '合约权益合计'
    ,'retrospect.portfolio.overviewUnrealizedTotal': '合约未实现盈亏合计'
    ,'retrospect.portfolio.overviewSpotCoverage': '现货 {n} 个币种（未估值）'
    ,'retrospect.portfolio.overviewSpotUnavailable': '现货覆盖不可用'
    ,'retrospect.portfolio.overviewSpotLabel': '现货覆盖'
    ,'retrospect.portfolio.partialNamed': '部分数据不可用：{missing}。其余仍可查看。'
    ,'retrospect.portfolio.unavailableTotalsNamed': '暂时拿不到合计：{missing}。'
    ,'retrospect.portfolio.reason.instrument-metadata-unavailable': '标的规格未取到'
    ,'retrospect.portfolio.reason.missing-field': '部分字段缺失'
    ,'retrospect.portfolio.reason.wallet-unavailable': '部分钱包读不到'
    ,'retrospect.portfolio.reason.source-unreadable': '数据读不到'
    ,'retrospect.portfolio.reason.network-error': '暂时连不上交易所'
    ,'retrospect.portfolio.reason.exchange-unavailable': '交易所暂时不可用'
    ,'retrospect.portfolio.reason.rate-limited': '请求过于频繁'
    ,'retrospect.portfolio.reason.invalid-credentials': '凭据无效'
    ,'retrospect.portfolio.reason.permission-insufficient': '只读权限不足'
    ,'retrospect.portfolio.reason.ip-not-allowlisted': 'IP 不在白名单'
    ,'retrospect.portfolio.reason.stale-snapshot': '数据已过期'
    ,'retrospect.portfolio.reason.not-yet-synced': '尚未同步'
    ,'retrospect.portfolio.reason.not-enabled': '连接未启用'
    ,'retrospect.portfolio.reason.stream-disconnected': '实时数据流断开'
    ,'retrospect.portfolio.reason.mixed-settlement-unit': '结算单位不一致，未合并'
    ,'retrospect.portfolio.reason.partial-accounts': '部分账户读不到'
    ,'retrospect.portfolio.reason.unsupported-market': '不支持的市场未计入'
    ,'retrospect.portfolio.reason.other': '有数据暂时拿不到'
    ,'retrospect.portfolio.reason.unsupported-symbol': '交易所不支持该标的'
    ,'retrospect.portfolio.reason.invalid-request': '请求参数被交易所拒绝'
    ,'retrospect.portfolio.detailEntry': '开仓价'
    ,'retrospect.portfolio.detailMark': '标记价'
    ,'retrospect.portfolio.detailMargin': '保证金'
    ,'retrospect.portfolio.detailLeverage': '杠杆'
    ,'retrospect.portfolio.detailLiq': '强平价'
    ,'retrospect.portfolio.detailBuffer': '缓冲'
    ,'retrospect.portfolio.positionMissing': '暂不可用：{fields}'
    ,'retrospect.trades.tab': '交易'
    ,'retrospect.trades.meta': '合约最近 30 天 · 现货尽量回溯（以交易所可取回为准） · 时刻 {time} · 金额单位 USDT'
    ,'retrospect.trades.infoAria': '同步范围与重建'
    ,'retrospect.trades.scopeTitle': '同步范围与重建'
    ,'retrospect.trades.scopeBody': '合约的交易每条连接各自同步最近 30 天，两所不共享窗口；开始于同步窗口之前的合约交易标「需核对」。现货交易尽量回溯到交易所可取回的最早记录并保留在本地；更早的成交无法取回，不编造、不补 0，跨过可取回边界的交易标「需核对」且不给盈亏结论；现货数量以「持仓」页为准。转入和转出不作为交易。现货与合约分开分组、不混算盈亏。时间按设置时区显示。'
    ,'retrospect.trades.unassigned': '未归属收入'
    ,'retrospect.trades.unassignedCount': '未归属收入 {n}'
    ,'retrospect.trades.connSynced': '{exchange} 更新于 {time}'
    ,'retrospect.trades.neverSynced': '还没有成功同步'
    ,'retrospect.trades.filterStatus': '按交易状态筛选'
    ,'retrospect.trades.status.open': '进行中'
    ,'retrospect.trades.status.closed': '已平仓'
    ,'retrospect.trades.status.needsReview': '需核对'
    ,'retrospect.trades.statusCount': '{status} {n} 笔'
    ,'retrospect.trades.filterExchange': '交易所'
    ,'retrospect.trades.filterMarket': '市场'
    ,'retrospect.trades.filterPair': '币对'
    ,'retrospect.trades.filterTime': '时间范围'
    ,'retrospect.trades.exchangeAll': '全部交易所'
    ,'retrospect.trades.marketAll': '全部市场'
    ,'retrospect.trades.pairAll': '全部币对'
    ,'retrospect.trades.market.spot': '现货'
    ,'retrospect.trades.market.contract': '合约'
    ,'retrospect.trades.time.all': '全部时间'
    ,'retrospect.trades.time.7d': '最近 7 天'
    ,'retrospect.trades.time.30d': '最近 30 天'
    ,'retrospect.trades.spotNote': '现货与合约分开看；现货尽量回溯到交易所可取回的最早记录，更早的成交无法取回、不编造也不据此算盈亏。现货数量以「持仓」页为准。'
    ,'retrospect.trades.empty.open': '当前没有进行中的交易。'
    ,'retrospect.trades.neverSyncedTitle': '还没有同步交易'
    ,'retrospect.trades.neverSyncedReason': '开启交易同步并完成一次同步后，这里会显示交易记录。'
    ,'retrospect.trades.syncPendingTitle': '交易同步还没有完成'
    ,'retrospect.trades.syncPendingReason': '回补完成后这里会显示完整交易记录。'
    ,'retrospect.trades.empty.closed': '还没有已平仓的交易。'
    ,'retrospect.trades.empty.needsReview': '没有需核对的交易。'
    ,'retrospect.trades.empty.filtered': '没有符合筛选的交易。'
    ,'retrospect.trades.clearFilters': '清除筛选'
    ,'retrospect.trades.offTitle': '交易同步未开启'
    ,'retrospect.trades.offReason': '开启后会同步成交、手续费和资金费。'
    ,'retrospect.trades.offAction': '去开启'
    ,'retrospect.trades.excluded.label': '{exchange}：{reason}'
    ,'retrospect.trades.excluded.disabled': '连接已停用，交易数据不可用。'
    ,'retrospect.trades.excluded.cleared': '凭证已清除，交易数据不可用。'
    ,'retrospect.trades.clearedTitle': '凭证已清除'
    ,'retrospect.trades.excluded.tradeSyncOff': '交易同步未开启。'
    ,'retrospect.trades.excluded.failed': '交易数据不可用。'
    ,'retrospect.trades.loading': '正在读取交易记录…'
    ,'retrospect.trades.loadingDetail': '正在读取交易详情…'
    ,'retrospect.trades.empty.otherStates': '其他状态还有交易：{summary}。可切换上方状态查看。'
    ,'retrospect.trades.empty.reasonNone': '当前同步范围内没有交易记录。'
    ,'retrospect.trades.empty.reasonFiltered': '可以清除或调整筛选后再看。'
    ,'retrospect.trades.unassigned.emptyReason': '这些收入没有归属到任何一笔交易。'
    ,'retrospect.trades.detail.factsHeading': '交易事实'
    ,'retrospect.trades.detail.fillPrice': '价格 {price}'
    ,'retrospect.trades.detail.fillQty': '数量 {qty}'
    ,'retrospect.trades.excluded.failedWithReason': '{exchange}：{reason}，交易数据不可用。'
    ,'retrospect.trades.pnlWithheld': '需核对，暂不显示'
    ,'retrospect.trades.realized': '已实现'
    ,'retrospect.trades.unrealized': '未实现'
    ,'retrospect.trades.row.openLine': '开 {open} · 剩余 {remaining} · 均价 {entry}'
    ,'retrospect.trades.row.closedLine': '开 {open} → 平 {close} · 持仓 {held}'
    ,'retrospect.trades.row.avgLine': '均价 {entry} → {exit}'
    ,'retrospect.trades.row.costs': '手续费 {fees} · 资金费 {funding}'
    ,'retrospect.trades.row.costsSpot': '手续费 {fees}'
    ,'retrospect.trades.row.updated': '更新于 {time}'
    ,'retrospect.trades.duration.days': '{days} 天 {hours} 小时'
    ,'retrospect.trades.duration.hours': '{hours} 小时 {minutes} 分'
    ,'retrospect.trades.duration.minutes': '{minutes} 分'
    ,'retrospect.trades.reason.historyUnavailable': '更早的成交无法从交易所取回，这笔交易的历史不完整'
    ,'retrospect.trades.reason.window': '交易开始于同步窗口之前，历史不完整'
    ,'retrospect.trades.reason.pnlMismatch': '交易所回报的已实现盈亏与按成交重建的结果对不上'
    ,'retrospect.trades.reason.generic': '这笔交易的数据有缺口或对不上；在核对完成前，不给盈亏结论。'
    ,'retrospect.trades.detail.back': '交易列表'
    ,'retrospect.trades.detail.asOf': '数据截至 {time} · 金额单位 USDT'
    ,'retrospect.trades.detail.notFoundTitle': '交易不存在或暂不可用'
    ,'retrospect.trades.detail.notFoundReason': '这笔交易可能已被重新同步替换。'
    ,'retrospect.trades.detail.fact.opened': '开仓'
    ,'retrospect.trades.detail.fact.closed': '平仓'
    ,'retrospect.trades.detail.fact.held': '持仓时长'
    ,'retrospect.trades.detail.fact.qtyOpened': '开仓数量'
    ,'retrospect.trades.detail.fact.qtyClosed': '平仓数量'
    ,'retrospect.trades.detail.fact.remaining': '剩余数量'
    ,'retrospect.trades.detail.fact.avgEntry': '平均开仓价'
    ,'retrospect.trades.detail.fact.avgExit': '平均平仓价'
    ,'retrospect.trades.detail.realized': '已实现盈亏'
    ,'retrospect.trades.detail.unrealized': '未实现盈亏'
    ,'retrospect.trades.detail.gross': '毛盈亏'
    ,'retrospect.trades.detail.net': '已实现净额'
    ,'retrospect.trades.detail.fees': '手续费'
    ,'retrospect.trades.detail.funding': '资金费'
    ,'retrospect.trades.detail.otherIncome': '其他收入'
    ,'retrospect.trades.detail.fillsHeading': '成交与动作'
    ,'retrospect.trades.detail.fundingsHeading': '归属到这笔交易的资金费与收入'
    ,'retrospect.trades.detail.noFundings': '这笔交易没有归属的资金费或收入。'
    ,'retrospect.trades.detail.noFills': '这笔交易没有可列出的成交。'
    ,'retrospect.trades.detail.fillFee': '手续费 {fee}'
    ,'retrospect.trades.detail.fillNative': '原始 {count} 张 × {face} {base}/张 = {baseQty} {base}'
    ,'retrospect.trades.detail.fillRealized': '该笔已实现 {pnl}'
    ,'retrospect.trades.detail.action.open': '开仓'
    ,'retrospect.trades.detail.action.add': '加仓'
    ,'retrospect.trades.detail.action.reduce': '减仓'
    ,'retrospect.trades.detail.action.close': '平仓'
    ,'retrospect.trades.detail.action.reverse': '反手'
    ,'retrospect.trades.detail.historyUnavailable': '更早的成交无法从交易所取回；这笔交易的成本与盈亏无法完整计算，不给盈亏结论。当前持仓数量仍以「持仓」页为准。'
    ,'retrospect.trades.detail.needsReview': '这笔交易的数据有缺口或对不上；在核对完成前，不给盈亏结论。'
    ,'retrospect.trades.detail.reviewOpen': '这笔交易还在进行中，平仓后才能生成复盘。'
    ,'retrospect.trades.detail.sideBuy': '买入'
    ,'retrospect.trades.detail.sideSell': '卖出'
    ,'retrospect.trades.detail.amountAsset': '{amount} {asset}'
    ,'retrospect.trades.detail.amountOnly': '{amount}'
    ,'retrospect.trades.unassigned.title': '未归属收入'
    ,'retrospect.trades.unassigned.count': '{n} 条'
    ,'retrospect.trades.unassigned.countListed': '已列 {n} 条'
    ,'retrospect.trades.unassigned.pendingNotice': '交易同步完成前，这里只列已确认的未归属收入；之后可能还会增加。'
    ,'retrospect.trades.unassigned.pendingEmptyReason': '交易同步完成后，这里会显示完整的未归属收入。'
    ,'retrospect.trades.unassigned.explain': '这些收入无法确定只属于哪一笔交易，因此没有计入任何一笔交易的盈亏。'
    ,'retrospect.trades.unassigned.empty': '没有未归属收入。'
    ,'retrospect.trades.unassigned.type.funding': '资金费'
    ,'retrospect.trades.unassigned.type.realized-pnl': '已实现盈亏'
    ,'retrospect.trades.unassigned.type.rebate': '返佣'
    ,'retrospect.trades.unassigned.type.commission': '佣金'
    ,'retrospect.trades.unassigned.type.other': '其他收入'
    ,'retrospect.trades.unassigned.reason.no-matching-trade': '找不到对应的持仓周期'
    ,'retrospect.trades.unassigned.reason.multiple-candidate-trades': '同时匹配到多笔交易'
    ,'retrospect.trades.unassigned.reason.no-open-lifecycle': '找不到对应的持仓周期'
    ,'retrospect.trades.unassigned.reason.no-reducing-execution-match': '找不到对应的减仓成交'
    ,'retrospect.trades.unassigned.reason.multiple-reducing-event-matches': '同时匹配到多笔减仓事件'
    ,'retrospect.trades.unassigned.reason.missing-field': '收入数据不完整'
    ,'retrospect.trades.unassigned.reason.missing-execution': '缺少对应的成交记录'
    ,'retrospect.trades.unassigned.reason.unsupported-income-type': '无法识别这笔收入的类型'
    ,'retrospect.trades.unassigned.reason.unknown': '暂无法确定归属原因'
  }),
  'en-US': Object.freeze({
    'retrospect.settings.title': 'Exchange accounts and sync',
    'retrospect.settings.loading': 'Loading connection settings…',
    'retrospect.settings.disclosure': 'Read-only account access. No orders, cancels, or transfers.',
    'retrospect.settings.connectionsLabel': 'Exchange connections',
    'retrospect.settings.connectionsInfo': 'Each connection is configured, enabled, checked, and updated on its own. One failing or being disabled doesn\'t affect the other.',
    'retrospect.settings.infoAria': 'More info',
    'retrospect.settings.connectedGroup': 'Available',
    'retrospect.settings.waitlistTitle': 'Upcoming exchanges',
    'retrospect.settings.waitlistDescription': 'These exchanges aren\'t supported yet. They\'re shown for reference only and can\'t be configured or enabled.',
    'retrospect.settings.waitlistStatus': 'Not yet supported',
    'retrospect.settings.waitlistCardMeta': 'Not configurable yet',
    'retrospect.settings.globalDefault': 'Global default sync policy',
    'retrospect.settings.globalDefaultCurrent': 'Current default: {tier}',
    'retrospect.settings.globalDefaultDescription': 'The global default sync policy applies only to connections set to use it.',
    'retrospect.settings.strategy': 'Sync strategy',
    'retrospect.settings.strategy.follow': 'Use global default',
    'retrospect.settings.strategy.manual': 'Manual',
    'retrospect.settings.strategy.balanced': 'Balanced',
    'retrospect.settings.strategy.realtime': 'Real-time',
    'retrospect.settings.strategy.manualDesc': 'Updates only when you choose Refresh snapshot or Resync trades; neither account snapshots nor trade sync update automatically.',
    'retrospect.settings.strategy.balancedDesc': 'Refreshes account snapshots every 5 minutes; fetches fills and income every minute when trade sync is on.',
    'retrospect.settings.strategy.realtimeDesc': 'Refreshes account snapshots every 5 minutes. When trade sync is on, fills update every minute (connections with a live stream use the stream plus a once-a-minute REST fallback); reconciliation runs about every 15 minutes.',
    'retrospect.settings.strategy.followDesc': 'This connection uses the global default sync policy.',
    'retrospect.settings.strategy.ownDesc': 'This connection uses its own sync policy. Changing the global default won\'t affect it.',
    'retrospect.settings.strategy.effectiveLine': 'Effective now: {tier}. {desc}',
    'retrospect.settings.connectionStatus': 'Connection status',
    'retrospect.settings.exchange': 'Exchange',
    'retrospect.settings.status': 'Status',
    'retrospect.settings.lastSync': 'Last successful sync',
    'retrospect.settings.lastError': 'Last error',
    'retrospect.settings.lastTest': 'Last checked {time}',
    'retrospect.settings.neverChecked': 'Not checked yet',
    'retrospect.settings.neverSynced': 'Not synced yet',
    'retrospect.settings.configure': 'Configure',
    'retrospect.settings.connMetaSynced': 'As of {time}',
    'retrospect.settings.lastSyncAt': 'Last successful sync: {time}',
    'retrospect.settings.enable': 'Enable connection',
    'retrospect.settings.disable': 'Disable connection',
    'retrospect.settings.enableRequirement': 'Pass all read checks first',
    'retrospect.settings.enableConnectionFirst': 'Enable the connection first',
    'retrospect.settings.status.not-configured': 'Not configured',
    'retrospect.settings.status.testing': 'Checking',
    'retrospect.settings.status.ready': 'Connected',
    'retrospect.settings.status.failed': 'Failed',
    'retrospect.settings.status.disabled': 'Disabled',
    'retrospect.settings.failure.invalid-credentials': 'Invalid credentials',
    'retrospect.settings.failure.permission-insufficient': 'Limited access',
    'retrospect.settings.failure.ip-not-allowlisted': 'IP not allowed',
    'retrospect.settings.failure.network-error': 'Network or exchange unavailable',
    'retrospect.settings.failure.exchange-unavailable': 'Network or exchange unavailable',
    'retrospect.settings.failure.rate-limited': 'Too many requests',
    'retrospect.settings.failure.unknown': 'Failed',
    'retrospect.settings.error.invalid-credentials': 'Invalid credentials. Check the API key and secret (and the passphrase for OKX).',
    'retrospect.settings.error.permission-insufficient': 'Read-only access is incomplete: missing {missing}. Update the API key\'s read permissions and test again. The connection can be enabled once the checks pass.',
    'retrospect.settings.error.ip-not-allowlisted': 'This IP isn\'t allowed for the API key. Add it in the exchange settings and try again.',
    'retrospect.settings.error.network-error': 'Couldn\'t reach the exchange. Try again later.',
    'retrospect.settings.error.exchange-unavailable': 'Couldn\'t reach the exchange. Try again later.',
    'retrospect.settings.error.rate-limited': 'Too many requests. Try again later.',
    'retrospect.settings.error.unknown': 'The connection failed. Try again later.',
    'retrospect.settings.error.disabled': 'The connection is disabled and won\'t sync.',
    'retrospect.settings.creds': 'Read-only credentials',
    'retrospect.settings.egressIp.label': 'Outbound IP',
    'retrospect.settings.egressIp.hint': "The IP the exchange sees. With a proxy, this is the proxy's outbound IP. Add it to the API key's IP allowlist.",
    'retrospect.settings.egressIp.loading': 'Checking the outbound IP…',
    'retrospect.settings.egressIp.unavailable': "Couldn't load the outbound IP right now. Try again.",
    'retrospect.settings.egressIp.retry': 'Try again',
    'retrospect.settings.egressIp.refresh': 'Refresh outbound IP',
    'retrospect.settings.egressIp.checkedAt': 'Checked {time}',
    'retrospect.settings.egressIp.family.ipv4': 'IPv4',
    'retrospect.settings.egressIp.family.ipv6': 'IPv6',
    'retrospect.settings.egressIp.reason.proxy-error': 'Network or proxy unavailable.',
    'retrospect.settings.egressIp.reason.network-error': 'Network or proxy unavailable.',
    'retrospect.settings.egressIp.reason.timeout': 'The outbound IP lookup service is unavailable.',
    'retrospect.settings.egressIp.reason.rate-limited': 'Too many outbound IP lookups. Try again later.',
    'retrospect.settings.egressIp.reason.invalid-response': 'The outbound IP lookup returned an unrecognized response.',
    'retrospect.settings.showAria': 'Show {field}',
    'retrospect.settings.hideAria': 'Hide {field}',
    'retrospect.settings.copyAria': 'Copy {field}',
    'retrospect.settings.copied': 'Copied',
    'retrospect.settings.copyFailed': 'Copy failed',
    'retrospect.settings.test': 'Test connection',
    'retrospect.settings.testing': 'Checking…',
    'retrospect.settings.connect': 'Connect an exchange account',
    'retrospect.settings.replaceCreds': 'Replace credentials',
    'retrospect.settings.save': 'Save credentials',
    'retrospect.settings.saving': 'Saving…',
    'retrospect.settings.cancel': 'Cancel',
    'retrospect.settings.formTestPass': 'Credentials verified. You can save them and enable the connection.',
    'retrospect.settings.formTestPartial': 'Credentials work, but these read checks failed: {missing}. Fix these before enabling the connection.',
    'retrospect.settings.formTestFail': 'Credential check failed. Check read permissions, IP allowlist, or your network.',
    'retrospect.settings.formMissing': 'Required field missing: {field}.',
    'retrospect.settings.keyPlaceholder': 'Paste read-only API key',
    'retrospect.settings.secretPlaceholder': 'Paste API secret',
    'retrospect.settings.passphrasePlaceholder': 'Paste passphrase',
    'retrospect.settings.listSeparator': ', ',
    'retrospect.settings.readChecks': 'Read-only checks',
    'retrospect.settings.checksAt': 'Checked {time}',
    'retrospect.settings.check.available': 'OK',
    'retrospect.settings.check.missing-permission': 'No permission',
    'retrospect.settings.check.check-failed': 'Check failed',
    'retrospect.settings.check.unchecked': 'Not checked',
    'retrospect.settings.writeKeyWarning': 'This key has trading or withdrawal permissions. This app only reads data, but a read-only key is still recommended.',
    'retrospect.settings.credentialsRemoved': 'Credentials removed. Synced data for this connection stays on this device but no longer updates.',
    'retrospect.settings.sync': 'Sync',
    'retrospect.settings.tradeSync': 'Trade sync',
    'retrospect.settings.tradeSyncDesc': 'Syncs fills, fees, and funding for the trade list and reviews.',
    'retrospect.settings.tradeSyncOff': 'Off',
    'retrospect.settings.tradeSyncError': 'Last error: {error}',
    'retrospect.settings.streamLive': 'Live fills',
    'retrospect.settings.streamPillLive': 'Connected',
    'retrospect.settings.streamPillReconnecting': 'Reconnecting',
    'retrospect.settings.streamPillFallback': 'Scheduled snapshots',
    'retrospect.settings.streamReconnectingLine': 'The live stream is disconnected and reconnecting.',
    'retrospect.settings.streamFallbackLine': 'The live stream is disconnected. Using scheduled snapshots.',
    'retrospect.settings.pollLabel': 'Fill updates',
    'retrospect.settings.pollPill': 'Polling',
    'retrospect.settings.pollLine': 'Polls every minute when trade sync is on; no private stream in v1.',
    'retrospect.settings.refresh': 'Refresh snapshot',
    'retrospect.settings.resync': 'Resync trades',
    'retrospect.settings.refreshBusy': 'Refreshing snapshot…',
    'retrospect.settings.resyncBusy': 'Resyncing trades…',
    'retrospect.settings.lastSnapshot': 'Last snapshot request {time}',
    'retrospect.settings.neverSnapshot': 'Not synced yet',
    'retrospect.settings.lastResync': 'Last resynced {time}',
    'retrospect.settings.neverResync': 'Never resynced',
    'retrospect.settings.refreshReason': 'The connection is not enabled, so the snapshot can\'t be refreshed.',
    'retrospect.settings.resyncReasonDisabled': 'The connection is not enabled, so trades can\'t be resynced.',
    'retrospect.settings.resyncReasonOff': 'Trade sync is off, so trades can\'t be resynced.',
    'retrospect.settings.credOps': 'Credential actions',
    'retrospect.settings.changeCreds': 'Replace credentials',
    'retrospect.settings.clearCreds': 'Remove credentials',
    'retrospect.settings.clearTitleFor': 'Remove {exchange} credentials?',
    'retrospect.settings.clearBody': 'Removing credentials for this connection disables it and deletes the saved credentials (including the passphrase for OKX). Synced positions, trades, and reviews for this connection stay on this device but stop updating. The other connection isn\'t affected.',
    'retrospect.settings.confirmClear': 'Remove',
    'retrospect.settings.resyncTitle': 'Resync trades?',
    'retrospect.settings.resyncBody': 'Fetches the last 30 days of fills and income for this connection and rebuilds trades and income attribution in that window. Older synced records and reviews stay unchanged.',
    'retrospect.settings.confirmResync': 'Resync',
    'retrospect.settings.infoCredsTitle': 'Creating a read-only key',
    'retrospect.settings.infoCredsP1': 'Binance: create a key with read access only, no trading or withdrawals, and add an IP allowlist if required. OKX: create an API key with read access, set a passphrase, and configure the IP allowlist OKX requires.',
    'retrospect.settings.infoCredsP2': 'The saved key is masked by default. The eye and copy buttons read the full value only when you ask; the plaintext is never logged.',
    'retrospect.settings.saveFailed': 'Save failed. Try again.',
    'retrospect.settings.operationFailed': 'Something went wrong. Try again.',
    'retrospect.settings.revealFailed': 'Couldn\'t read this field.',
    'retrospect.settings.untested': 'Not checked yet',
    'retrospect.portfolio.title': 'Horse · Position review',
    'retrospect.stream.task.snapshot': 'Account snapshot',
    'retrospect.stream.task.tradeSync': 'Trade sync',
    'retrospect.stream.task.tradeReconcile': 'Trade reconcile',
    'retrospect.stream.task.retentionPrune': 'Retention prune',
    'retrospect.stream.lineDone': '{title} · {task} · {exchange} · {result}',
    'retrospect.stream.lineWithReason': '{title} · {task} · {exchange} · {result} · {reason}',
    'retrospect.stream.lineWithReasonNoExchange': '{title} · {task} · {result} · {reason}',
    'retrospect.stream.linePruneDone': '{title} · {task} · {result} · {count} pruned',
    'retrospect.stream.reason.exchange-not-implemented': 'This exchange is not supported yet',
    'retrospect.stream.reason.sync-in-progress': 'The previous sync is still running',
    'retrospect.stream.reason.connection-not-found': 'This connection no longer exists',
    'retrospect.stream.reason.invalid-payload': 'The task payload is invalid',
    'retrospect.stream.reason.not-ready': 'The connection is not ready',
    'retrospect.stream.reason.invalid-sync-policy': 'The sync policy setting is invalid',
    'retrospect.stream.reason.prune-failed': 'The cleanup did not complete',
    'retrospect.stream.reason.other': 'Other reason ({code})',
    'retrospect.portfolio.metaConnected': 'Read-only account · {exchange}',
    'retrospect.portfolio.metaDisconnected': 'Read-only account · not connected',
    'retrospect.portfolio.exchangeJoiner': ' + ',
    'retrospect.portfolio.footer': 'Read-only connection · never places orders, cancels, or transfers',
    'retrospect.portfolio.loading': 'Loading exchange connections…',
    'retrospect.portfolio.noConnectionTitle': 'No exchange account is connected yet.',
    'retrospect.portfolio.noConnectionReason': 'Connect one to see your positions, trades, and reviews here.',
    'retrospect.portfolio.connect': 'Connect exchange account',
    'retrospect.portfolio.neverSyncedTitle': 'Not synced yet',
    'retrospect.portfolio.neverSyncedReason': 'Once a connection is enabled and account data has synced, your positions will appear here.',
    'retrospect.portfolio.tabsLabel': 'Horse sections',
    'retrospect.portfolio.tabPositions': 'Positions',
    'retrospect.portfolio.metaBase': 'Time {time} · amounts in USDT',
    'retrospect.portfolio.metaConn': 'Account snapshot as of {time}',
    'retrospect.portfolio.viewLabel': 'Position view',
    'retrospect.portfolio.viewExchange': 'By exchange',
    'retrospect.portfolio.viewCoin': 'By coin',
    'retrospect.portfolio.equity': 'Contract equity (USDT)',
    'retrospect.portfolio.unrealized': 'Contract unrealized P&L (USDT)',
    'retrospect.portfolio.unrealizedShort': 'Unrealized P&L',
    'retrospect.portfolio.unavailable': 'Unavailable',
    'retrospect.portfolio.spotSection': 'Spot',
    'retrospect.portfolio.spotNotValued': 'Not valued',
    'retrospect.portfolio.spotQty': 'Qty {total} {unit} · Free {free} · Locked {locked}',
    'retrospect.portfolio.spotSourceLine': 'Qty {total} {unit}',
    'retrospect.portfolio.market.contract.binance': 'USD-M contracts',
    'retrospect.portfolio.market.contract.okx': 'USDT perpetual',
    'retrospect.portfolio.contractSection': 'USD-M contracts',
    'retrospect.portfolio.contractLine1': 'Qty {qty} · Notional {notional} USDT',
    'retrospect.portfolio.contractLine2': 'Entry {entry} · Mark {mark} · Margin {margin} USDT · {lev}',
    'retrospect.portfolio.contractLine3': 'Liquidation {liq} ({buffer} buffer)',
    'retrospect.portfolio.rawLine': 'Raw {count} contracts × {face} {base}/contract = {qty} {base}',
    'retrospect.portfolio.rawOnly': 'Raw {count} contracts',
    'retrospect.portfolio.walletTrade': 'Trading account',
    'retrospect.portfolio.walletFund': 'Funding account',
    'retrospect.portfolio.walletBalance': 'Free {free} · Locked {locked}',
    'retrospect.portfolio.walletTotal': 'Both wallets',
    'retrospect.portfolio.walletMissingNotice': 'The funding account could not be read; the two-wallet total is unavailable, and OKX is left out of cross-exchange spot totals.',
    'retrospect.portfolio.walletMissingRow': 'Unavailable (funding account balance could not be read)',
    'retrospect.portfolio.historyTag': 'History',
    'retrospect.portfolio.clearedNotice': 'Credentials removed. Synced data for this connection stays on this device but no longer updates.',
    'retrospect.portfolio.disabledTitle': 'Connection disabled',
    'retrospect.portfolio.disabledReason': "The connection is disabled and won't sync.",
    'retrospect.portfolio.disabledNotice': "The connection is disabled and won't sync.",
    'retrospect.portfolio.staleNotice': 'Stale data. Last successful update: {time}.',
    'retrospect.portfolio.syncFailedNotice': "Couldn't reach the exchange. Try again later.",
    'retrospect.portfolio.partialNotice': 'Some data is unavailable; the rest is still shown.',
    'retrospect.portfolio.permissionTitle': 'Limited read access',
    'retrospect.portfolio.invalidTitle': 'Invalid credentials',
    'retrospect.portfolio.connectionFailedTitle': 'Connection failed',
    'retrospect.portfolio.networkTitle': "This data can't be loaded right now.",
    'retrospect.portfolio.emptyTitle': 'No positions right now.',
    'retrospect.portfolio.emptyReason': 'This connection loaded successfully and has no positions.',
    'retrospect.portfolio.unmapped': 'Unmapped assets',
    'retrospect.portfolio.unmappedNote': 'Instrument metadata is missing; no conversion or guessing. Only the native symbol and raw contract count are shown.',
    'retrospect.portfolio.metaUnavailableTag': 'Metadata unavailable',
    'retrospect.portfolio.unsupportedSection': 'Unsupported markets',
    'retrospect.portfolio.unsupportedNote': 'Unsupported market type; no conversion or guessing, and not included in any total.',
    'retrospect.portfolio.unsupported': 'Not supported',
    'retrospect.portfolio.sideLong': 'Long',
    'retrospect.portfolio.sideShort': 'Short',
    'retrospect.portfolio.marketCoinm': 'COIN-M contracts',
    'retrospect.portfolio.byCoinCount': '{n} items',
    'retrospect.portfolio.contractLong': 'Long contracts',
    'retrospect.portfolio.contractShort': 'Short contracts',
    'retrospect.portfolio.noHoldings': 'No holdings',
    'retrospect.portfolio.total': 'Total',
    'retrospect.portfolio.totalSpotKind': 'Spot quantity',
    'retrospect.portfolio.totalLongKind': 'Long contract notional',
    'retrospect.portfolio.totalShortKind': 'Short contract notional',
    'retrospect.portfolio.totalPartial': 'Partial',
    'retrospect.portfolio.totalNotIncluded': 'Not included',
    'retrospect.portfolio.totalExcluded': 'Not included: {sources}'
    ,'retrospect.portfolio.actionAccount': 'Settings'
    ,'retrospect.portfolio.overviewTitle': 'Overview'
    ,'retrospect.portfolio.overviewLabel': 'Cross-exchange overview'
    ,'retrospect.portfolio.overviewEquityTotal': 'Total futures equity'
    ,'retrospect.portfolio.overviewUnrealizedTotal': 'Total futures unrealized PnL'
    ,'retrospect.portfolio.overviewSpotCoverage': '{n} spot assets (not valued)'
    ,'retrospect.portfolio.overviewSpotUnavailable': 'Spot coverage unavailable'
    ,'retrospect.portfolio.overviewSpotLabel': 'Spot coverage'
    ,'retrospect.portfolio.partialNamed': 'Some data is unavailable: {missing}. The rest is still shown.'
    ,'retrospect.portfolio.unavailableTotalsNamed': 'Totals are unavailable right now: {missing}.'
    ,'retrospect.portfolio.reason.instrument-metadata-unavailable': 'instrument specs are missing'
    ,'retrospect.portfolio.reason.missing-field': 'some fields are missing'
    ,'retrospect.portfolio.reason.wallet-unavailable': 'some wallets are unreadable'
    ,'retrospect.portfolio.reason.source-unreadable': 'the data is unreadable'
    ,'retrospect.portfolio.reason.network-error': 'the exchange is unreachable'
    ,'retrospect.portfolio.reason.exchange-unavailable': 'the exchange is temporarily unavailable'
    ,'retrospect.portfolio.reason.rate-limited': 'requests are being rate limited'
    ,'retrospect.portfolio.reason.invalid-credentials': 'credentials are invalid'
    ,'retrospect.portfolio.reason.permission-insufficient': 'read-only permission is insufficient'
    ,'retrospect.portfolio.reason.ip-not-allowlisted': 'the IP is not allowlisted'
    ,'retrospect.portfolio.reason.stale-snapshot': 'the data is stale'
    ,'retrospect.portfolio.reason.not-yet-synced': 'it has not synced yet'
    ,'retrospect.portfolio.reason.not-enabled': 'the connection is disabled'
    ,'retrospect.portfolio.reason.stream-disconnected': 'the live stream is disconnected'
    ,'retrospect.portfolio.reason.mixed-settlement-unit': 'settlement units differ, so they were not combined'
    ,'retrospect.portfolio.reason.partial-accounts': 'some accounts are unreadable'
    ,'retrospect.portfolio.reason.unsupported-market': 'unsupported markets are excluded'
    ,'retrospect.portfolio.reason.other': 'some data is unavailable'
    ,'retrospect.portfolio.reason.unsupported-symbol': 'The exchange does not support this symbol'
    ,'retrospect.portfolio.reason.invalid-request': 'The exchange rejected the request parameters'
    ,'retrospect.portfolio.detailEntry': 'Entry'
    ,'retrospect.portfolio.detailMark': 'Mark'
    ,'retrospect.portfolio.detailMargin': 'Margin'
    ,'retrospect.portfolio.detailLeverage': 'Leverage'
    ,'retrospect.portfolio.detailLiq': 'Liquidation'
    ,'retrospect.portfolio.detailBuffer': 'Buffer'
    ,'retrospect.portfolio.positionMissing': 'Unavailable: {fields}'
    ,'retrospect.trades.tab': 'Trades'
    ,'retrospect.trades.meta': 'Contracts: last 30 days · Spot: back as far as the exchange provides · As of {time} · Amounts in USDT'
    ,'retrospect.trades.infoAria': 'Sync scope and reconstruction'
    ,'retrospect.trades.scopeTitle': 'Sync scope and reconstruction'
    ,'retrospect.trades.scopeBody': 'Contract trades sync the last 30 days per connection; the two exchanges do not share a window. A contract trade that started before the sync window is marked Needs review. Spot trades go back as far as the exchange provides and stay in the local ledger; earlier fills cannot be retrieved, are not invented or replaced with 0, and a trade crossing that boundary is marked Needs review with no P&L conclusion. Current spot quantities come from Positions. Deposits and withdrawals are not trades. Spot and contracts are grouped separately and their P&L is never combined. Times use the selected time zone.'
    ,'retrospect.trades.unassigned': 'Unattributed income'
    ,'retrospect.trades.unassignedCount': 'Unattributed income {n}'
    ,'retrospect.trades.connSynced': '{exchange} updated {time}'
    ,'retrospect.trades.neverSynced': 'Not synced yet'
    ,'retrospect.trades.filterStatus': 'Filter by trade status'
    ,'retrospect.trades.status.open': 'Open'
    ,'retrospect.trades.status.closed': 'Closed'
    ,'retrospect.trades.status.needsReview': 'Needs review'
    ,'retrospect.trades.statusCount': '{status}: {n}'
    ,'retrospect.trades.filterExchange': 'Exchange'
    ,'retrospect.trades.filterMarket': 'Market'
    ,'retrospect.trades.filterPair': 'Pair'
    ,'retrospect.trades.filterTime': 'Time range'
    ,'retrospect.trades.exchangeAll': 'All exchanges'
    ,'retrospect.trades.marketAll': 'All markets'
    ,'retrospect.trades.pairAll': 'All pairs'
    ,'retrospect.trades.market.spot': 'Spot'
    ,'retrospect.trades.market.contract': 'Contracts'
    ,'retrospect.trades.time.all': 'All time'
    ,'retrospect.trades.time.7d': 'Last 7 days'
    ,'retrospect.trades.time.30d': 'Last 30 days'
    ,'retrospect.trades.spotNote': 'Spot and contracts are shown separately. Spot goes back as far as the exchange provides; earlier fills can\'t be retrieved, aren\'t invented, and aren\'t used to compute P&L. Current spot quantities come from Positions.'
    ,'retrospect.trades.empty.open': 'No open trades.'
    ,'retrospect.trades.neverSyncedTitle': 'Trades not synced yet'
    ,'retrospect.trades.neverSyncedReason': 'Turn on trade sync and finish a sync to see trade records here.'
    ,'retrospect.trades.syncPendingTitle': 'Trade sync is not complete yet'
    ,'retrospect.trades.syncPendingReason': 'Complete trade records will appear after the backfill finishes.'
    ,'retrospect.trades.empty.closed': 'No closed trades yet.'
    ,'retrospect.trades.empty.needsReview': 'No trades need review.'
    ,'retrospect.trades.empty.filtered': 'No trades match these filters.'
    ,'retrospect.trades.clearFilters': 'Clear filters'
    ,'retrospect.trades.offTitle': 'Trade sync is off'
    ,'retrospect.trades.offReason': 'Turn it on to sync fills, fees, and funding.'
    ,'retrospect.trades.offAction': 'Turn on'
    ,'retrospect.trades.excluded.label': '{exchange}: {reason}'
    ,'retrospect.trades.excluded.disabled': 'Connection is disabled; trade data is unavailable.'
    ,'retrospect.trades.excluded.cleared': 'Credentials were cleared; trade data is unavailable.'
    ,'retrospect.trades.clearedTitle': 'Credentials cleared'
    ,'retrospect.trades.excluded.tradeSyncOff': 'Trade sync is off.'
    ,'retrospect.trades.excluded.failed': 'Trade data is unavailable.'
    ,'retrospect.trades.loading': 'Loading trades…'
    ,'retrospect.trades.loadingDetail': 'Loading trade details…'
    ,'retrospect.trades.empty.otherStates': 'Other statuses have trades: {summary}. Switch the status above to view them.'
    ,'retrospect.trades.empty.reasonNone': 'No trades in the current sync scope.'
    ,'retrospect.trades.empty.reasonFiltered': 'Clear or adjust the filters and try again.'
    ,'retrospect.trades.unassigned.emptyReason': 'None of these income entries belong to a trade.'
    ,'retrospect.trades.detail.factsHeading': 'Trade facts'
    ,'retrospect.trades.detail.fillPrice': 'Price {price}'
    ,'retrospect.trades.detail.fillQty': 'Quantity {qty}'
    ,'retrospect.trades.excluded.failedWithReason': '{exchange}: {reason}; trade data is unavailable.'
    ,'retrospect.trades.pnlWithheld': 'Needs review, figures withheld'
    ,'retrospect.trades.realized': 'Realized'
    ,'retrospect.trades.unrealized': 'Unrealized'
    ,'retrospect.trades.row.openLine': 'Open {open} · Remaining {remaining} · Avg {entry}'
    ,'retrospect.trades.row.closedLine': 'Open {open} → Close {close} · Held {held}'
    ,'retrospect.trades.row.avgLine': 'Avg {entry} → {exit}'
    ,'retrospect.trades.row.costs': 'Fees {fees} · Funding {funding}'
    ,'retrospect.trades.row.costsSpot': 'Fees {fees}'
    ,'retrospect.trades.row.updated': 'Updated {time}'
    ,'retrospect.trades.duration.days': '{days}d {hours}h'
    ,'retrospect.trades.duration.hours': '{hours}h {minutes}m'
    ,'retrospect.trades.duration.minutes': '{minutes}m'
    ,'retrospect.trades.reason.historyUnavailable': 'Earlier fills cannot be retrieved from the exchange; this trade\'s history is incomplete'
    ,'retrospect.trades.reason.window': 'This trade started before the sync window; history is incomplete'
    ,'retrospect.trades.reason.pnlMismatch': 'Exchange-reported realized P&L does not match the result reconstructed from fills'
    ,'retrospect.trades.reason.generic': 'This trade has gaps or mismatches; no P&L conclusion until it is reviewed.'
    ,'retrospect.trades.detail.back': 'Trade list'
    ,'retrospect.trades.detail.asOf': 'Data as of {time} · Amounts in USDT'
    ,'retrospect.trades.detail.notFoundTitle': 'Trade not found or unavailable'
    ,'retrospect.trades.detail.notFoundReason': 'This trade may have been replaced by a resync.'
    ,'retrospect.trades.detail.fact.opened': 'Opened'
    ,'retrospect.trades.detail.fact.closed': 'Closed'
    ,'retrospect.trades.detail.fact.held': 'Duration'
    ,'retrospect.trades.detail.fact.qtyOpened': 'Opened quantity'
    ,'retrospect.trades.detail.fact.qtyClosed': 'Closed quantity'
    ,'retrospect.trades.detail.fact.remaining': 'Remaining'
    ,'retrospect.trades.detail.fact.avgEntry': 'Average entry price'
    ,'retrospect.trades.detail.fact.avgExit': 'Average exit price'
    ,'retrospect.trades.detail.realized': 'Realized P&L'
    ,'retrospect.trades.detail.unrealized': 'Unrealized P&L'
    ,'retrospect.trades.detail.gross': 'Gross P&L'
    ,'retrospect.trades.detail.net': 'Realized net'
    ,'retrospect.trades.detail.fees': 'Fees'
    ,'retrospect.trades.detail.funding': 'Funding'
    ,'retrospect.trades.detail.otherIncome': 'Other income'
    ,'retrospect.trades.detail.fillsHeading': 'Fills and actions'
    ,'retrospect.trades.detail.fundingsHeading': 'Funding and income attributed to this trade'
    ,'retrospect.trades.detail.noFundings': 'No funding or income is attributed to this trade.'
    ,'retrospect.trades.detail.noFills': 'No fills are available for this trade.'
    ,'retrospect.trades.detail.fillFee': 'Fee {fee}'
    ,'retrospect.trades.detail.fillNative': 'Raw {count} contracts × {face} {base}/contract = {baseQty} {base}'
    ,'retrospect.trades.detail.fillRealized': 'Realized on this fill {pnl}'
    ,'retrospect.trades.detail.action.open': 'Open'
    ,'retrospect.trades.detail.action.add': 'Add'
    ,'retrospect.trades.detail.action.reduce': 'Reduce'
    ,'retrospect.trades.detail.action.close': 'Close'
    ,'retrospect.trades.detail.action.reverse': 'Reverse'
    ,'retrospect.trades.detail.historyUnavailable': 'Earlier fills cannot be retrieved from the exchange; this trade\'s cost and P&L cannot be fully calculated, so no P&L conclusion is given. Current quantities still come from Positions.'
    ,'retrospect.trades.detail.needsReview': 'This trade has gaps or mismatches; no P&L conclusion until it is reviewed.'
    ,'retrospect.trades.detail.reviewOpen': 'This trade is still open. A review can be generated after it closes.'
    ,'retrospect.trades.detail.sideBuy': 'Buy'
    ,'retrospect.trades.detail.sideSell': 'Sell'
    ,'retrospect.trades.detail.amountAsset': '{amount} {asset}'
    ,'retrospect.trades.detail.amountOnly': '{amount}'
    ,'retrospect.trades.unassigned.title': 'Unattributed income'
    ,'retrospect.trades.unassigned.count': '{n} items'
    ,'retrospect.trades.unassigned.countListed': '{n} listed so far'
    ,'retrospect.trades.unassigned.pendingNotice': 'Until trade sync completes, only unattributed income confirmed so far is listed; more may appear later.'
    ,'retrospect.trades.unassigned.pendingEmptyReason': 'Complete unattributed income will appear after trade sync completes.'
    ,'retrospect.trades.unassigned.explain': 'These income entries cannot be attributed to a single trade, so they are not included in any trade\'s P&L.'
    ,'retrospect.trades.unassigned.empty': 'No unattributed income.'
    ,'retrospect.trades.unassigned.type.funding': 'Funding'
    ,'retrospect.trades.unassigned.type.realized-pnl': 'Realized P&L'
    ,'retrospect.trades.unassigned.type.rebate': 'Rebate'
    ,'retrospect.trades.unassigned.type.commission': 'Commission'
    ,'retrospect.trades.unassigned.type.other': 'Other income'
    ,'retrospect.trades.unassigned.reason.no-matching-trade': 'No matching position lifecycle'
    ,'retrospect.trades.unassigned.reason.multiple-candidate-trades': 'Multiple trades matched'
    ,'retrospect.trades.unassigned.reason.no-open-lifecycle': 'No matching position lifecycle'
    ,'retrospect.trades.unassigned.reason.no-reducing-execution-match': 'No matching reducing fill'
    ,'retrospect.trades.unassigned.reason.multiple-reducing-event-matches': 'Multiple reducing events matched'
    ,'retrospect.trades.unassigned.reason.missing-field': 'Income data is incomplete'
    ,'retrospect.trades.unassigned.reason.missing-execution': 'Matching fill is missing'
    ,'retrospect.trades.unassigned.reason.unsupported-income-type': 'Unrecognized income type'
    ,'retrospect.trades.unassigned.reason.unknown': 'Attribution reason is unknown'
  })
})

export function resolveRetrospectText(
  language: RetrospectLanguage,
  key: string,
  params?: Readonly<Record<string, string | number>>
): string {
  const table = retrospectText[language] ?? retrospectText['zh-CN']
  const template = table[key]
  if (template === undefined) return key
  if (params === undefined) return template
  return template.replace(/\{([a-zA-Z0-9_]+)\}/gu, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match)
}

export function localizedRetrospectText(
  language: RetrospectLanguage,
  text: Readonly<{ 'zh-CN': string; 'en-US': string }>
): string {
  return text[language] || text['zh-CN']
}
