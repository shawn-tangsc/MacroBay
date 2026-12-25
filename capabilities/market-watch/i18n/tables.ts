import { crossAssetReadingStoryCopy } from '../contracts/crossAssetReadingStoryCopy'

/**
 * market-watch 能力包的两语文案表（第⑥层）：从产品 `productText.ts` 的
 * `pages.intelligence.portal.dashboard.crossAsset` 与 `...dashboard.divergence` 两棵子树
 * 逐字搬入，不改一个字。键名保留原来的点分路径，便于与旧 `productText` 对账。
 *
 * 语言来自平台壳层（`useShellLanguage`），不再由产品注入解析函数。
 */

export const marketWatchText = {
  'zh-CN': {
    pages: {
      intelligence: {
        portal: {
          dashboard: {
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
            }
          }
        }
      }
    }
  ,
      settings: {
        loading: '加载中…',
        saveFailed: '保存失败，请重试。',
        saveFailureRetry: '重试',
        dashboardModuleTitles: { marketState: '市场状态' },
        cells: {
          usd: '美元',
          'usd-fallback': '美元（备用）',
          gold: '黄金',
          'gold-fallback': '黄金（备用）'
        },
        sourceNames: {
          'realmarketapi-market': 'RealMarketAPI 美元指数',
          'twelve-data-market': 'Twelve Data 宏观行情',
          'binance-xau-futures': '币安 XAU 永续',
          'binance-xau-spot': '币安 XAU 现货',
          'binance-futures-klines': '币安永续 K 线'
        },
        openSourceConfig: '打开 {name} 的配置',
        cellEnabled: { disable: '停用 {cell} 这一格', enable: '启用 {cell} 这一格' },
        collectionPolicy: {
          collectionPreset: '采集预设',
          frequency: '频率',
          builtinCadence: '内置频率',
          builtinCadenceNote: '这个源的采集节奏由产品内置，不能在这里调整。',
          builtinCadenceNoteAria: '内置频率说明',
          manualPresetNoteAria: '采集预设说明',
          notConfigurableAria: '这一行不能修改的说明',
          onDemandValue: '按需读取',
          onDemandNote: '画图时才读取，不需要设置采集节奏。',
          presets: { manual: '手动', balanced: '均衡', frequent: '高频' },
          durationMinutes: '{count} 分钟',
          durationHours: '{count} 小时',
          readoutNextAt: '间隔 {interval} · 约 {time}',
          readoutRunning: '间隔 {interval} · 正在采集',
          readoutNotStarted: '间隔 {interval} · 尚未开始',
          readoutNextUnreadable: '间隔 {interval} · 下次读不到',
          readoutManual: '手动：不自动采集',
          readoutDisabled: '未启用，不采集',
          readoutUnscheduled: '未安排',
          readoutScheduleUnreadable: '这次没读到采集排期，所以间隔和下次都没有显示。',
          presetIntervalsNote: '网页 30 分钟 / RSS 15 分钟 / 接口 10 分钟 / 状态页 2 分钟 / 宏观指标 6 小时；频繁约为均衡的 1/3，最快是状态页每分钟一次。',
          nextIsEstimateNote: '「下次」是推算的，会随任务队列前后浮动，不是承诺时刻；正在采集时不给倒计时。',
          readoutEdgesNote: '手动档只在点按钮或事件驱动时采，没有下次；排期读不到就写读不到，不写 0、也不写从未。'
        }
      }
},
  'en-US': {
    pages: {
      intelligence: {
        portal: {
          dashboard: {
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
            }
          }
        }
      }
    }
  ,
      settings: {
        loading: 'Loading…',
        saveFailed: 'Save failed. Try again.',
        saveFailureRetry: 'Retry',
        dashboardModuleTitles: { marketState: 'Market state' },
        cells: {
          usd: '美元',
          'usd-fallback': '美元（备用）',
          gold: '黄金',
          'gold-fallback': '黄金（备用）'
        },
        sourceNames: {
          'realmarketapi-market': 'RealMarketAPI dollar index',
          'twelve-data-market': 'Twelve Data macro market data',
          'binance-xau-futures': 'Binance XAU perpetual',
          'binance-xau-spot': 'Binance XAU spot',
          'binance-futures-klines': 'Binance perpetual K-lines'
        },
        openSourceConfig: 'Open the settings for {name}',
        cellEnabled: { disable: 'Stop reading the {cell} cell', enable: 'Read the {cell} cell again' },
        collectionPolicy: {
          collectionPreset: 'Collection Preset',
          frequency: 'Frequency',
          builtinCadence: 'Built-in cadence',
          builtinCadenceNote: 'This source is collected on a cadence built into the product; it cannot be changed here.',
          builtinCadenceNoteAria: 'About the built-in cadence',
          manualPresetNoteAria: 'About the collection preset',
          notConfigurableAria: 'About why this row cannot be changed',
          onDemandValue: 'On demand',
          onDemandNote: 'Read only when the chart draws; there is no collection cadence to set.',
          presets: { manual: 'Manual', balanced: 'Balanced', frequent: 'Frequent' },
          durationMinutes: '{count} minutes',
          durationHours: '{count} hours',
          readoutNextAt: 'Every {interval} · about {time}',
          readoutRunning: 'Every {interval} · collecting now',
          readoutNotStarted: 'Every {interval} · not started yet',
          readoutNextUnreadable: 'Every {interval} · next run unreadable',
          readoutManual: 'Manual: no automatic collection',
          readoutDisabled: 'Disabled, not collected',
          readoutUnscheduled: 'Not scheduled',
          readoutScheduleUnreadable: 'The collection schedule could not be read this time, so neither the interval nor the next run is shown.',
          presetIntervalsNote: 'Web pages 30 minutes / RSS 15 minutes / APIs 10 minutes / status pages 2 minutes / macro metrics 6 hours; Frequent is about 1/3 of Balanced, and the fastest is once a minute on status pages.',
          nextIsEstimateNote: '“Next” is derived from the interval and drifts with the job queue; it is not a promised time, and no countdown is shown while a run is in progress.',
          readoutEdgesNote: 'Manual only collects on demand or on an event, so it has no next run; when the schedule cannot be read it says so instead of showing 0 or “never”.'
        }
      }
}
} as const

export type MarketWatchTextLanguage = keyof typeof marketWatchText
export type MarketWatchTextTables = typeof marketWatchText
export type MarketWatchCrossAssetText = MarketWatchTextTables[MarketWatchTextLanguage]['pages']['intelligence']['portal']['dashboard']['crossAsset']
export type MarketWatchDivergenceText = MarketWatchTextTables[MarketWatchTextLanguage]['pages']['intelligence']['portal']['dashboard']['divergence']

function flatten(node: unknown, prefix: string, into: Map<string, string>): void {
  if (typeof node === 'string') { into.set(prefix, node); return }
  if (Array.isArray(node)) { node.forEach((item, index) => flatten(item, `${prefix}.${index}`, into)); return }
  if (node !== null && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) flatten(value, prefix === '' ? key : `${prefix}.${key}`, into)
  }
}

/** 面板用到的、原本住在 productText 公共区（不在 crossAsset/divergence 两棵子树）里的键。 */
const SHARED_KEYS: Record<MarketWatchTextLanguage, Readonly<Record<string, string>>> = {
  'zh-CN': { 'pages.intelligence.portal.data.retry': '再试一次' },
  'en-US': { 'pages.intelligence.portal.data.retry': 'Try again' }
}

const TABLES: Record<MarketWatchTextLanguage, ReadonlyMap<string, string>> = {
  'zh-CN': (() => { const m = new Map<string, string>(); flatten(marketWatchText['zh-CN'], '', m); for (const [k, v] of Object.entries(SHARED_KEYS['zh-CN'])) m.set(k, v); return m })(),
  'en-US': (() => { const m = new Map<string, string>(); flatten(marketWatchText['en-US'], '', m); for (const [k, v] of Object.entries(SHARED_KEYS['en-US'])) m.set(k, v); return m })()
}

/** 参数替换：`{name}` 由调用方给；缺参数时保留占位。 */
export function formatMarketWatchText(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (match, key: string) => {
    const value = params[key]
    return value === undefined ? match : String(value)
  })
}

export function resolveMarketWatchText(
  language: MarketWatchTextLanguage,
  key: string,
  params?: Readonly<Record<string, string | number>>
): string {
  const template = TABLES[language]?.get(key) ?? ''
  return template === '' ? '' : formatMarketWatchText(template, params)
}
