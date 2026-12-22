/** 由产品 productText/workLog 原样迁入的 sentiment 专属文案（zh-CN），逐字未改。 */
export const sentimentCopyZh = {
  "pages": {
    "intelligence": {
      "portal": {
        "dashboard": {
          "sentiment": {"title": "市场情绪", "fearGreed": "恐惧与贪婪", "observedAt": "观测时间", "gaugeMarkers": {"fear": "极恐", "neutral": "中性", "greed": "极贪"}},
          "defensivePremium": {
            "title": "恐惧与防跌溢价",
            "titleInfo": "把「恐惧与贪婪」和「BTC 期权的防跌溢价」放在一起读：一边是市场怕不怕，一边是买下跌保护贵不贵。它回答情绪落在哪一档、保费在往哪边动，以及两者合起来是什么局面——只表达组合，不给方向，也不给买卖点。两半口径不同：恐惧贪婪是全球加密情绪指数，防跌溢价来自 BTC、Deribit 单所的期权；两者不能相加，也不能互相印证；两半各自怎么读，看那一格自己的 ⓘ。两半的日期都是数据源日（UTC）。数据来源：恐惧贪婪来自 Alternative.me，偏斜来自 Deribit。",
            "titleInfoLabel": "关于这张卡",
            "window": "近 30 天",
            "observedAt": "观测时间",
            "fearGreed": {
              "name": "恐惧与贪婪",
              "axis": "指数 0–100",
              "asOf": "截至",
              "infoLabel": "关于恐惧贪婪",
              "info": {
                "volatility": "恐惧贪婪指数本身包含波动率因子：它和隐含波动率同涨时，不能当成两个独立证据。",
                "percentile": "过去一年排在第 {percentile}%",
                "percentileInsufficient": "历史不足，暂不给分位"
              }
            },
            "skew": {
              "name": "BTC 期权偏斜（Deribit）",
              "asOf": "截至",
              "unit": "百分点",
              "axis": "BTC 期权偏斜（百分点）",
              "notConnected": "期权偏斜还没接入。",
              "empty": "暂无已采集的期权偏斜读数。",
              "accumulating": "还在攒：已有 {collected} 个读数，还差 {remaining} 个。",
              "infoLabel": "关于期权偏斜",
              "openSourceAria": "打开 {name} 在 Deribit 的期权页面",
              "info": {
                "definition": "30 天 25Δ 风险反转：25Δ 看跌 IV − 25Δ 看涨 IV",
                "relative": "隐含波动率的绝对值没有意义，要和它自己的历史比；线往上只说明比过去贵。",
                "since": "偏斜是接入后才开始攒的，更早那段留白"
              },
              "unavailable": {
                "connection": "期权偏斜：Deribit 连不上。",
                "source": "期权偏斜：来源暂时不可用。",
                "read": "期权偏斜：读数没读出来。"
              },
              "direction": {
                "window": "近 5 天",
                "steeper": "走阔",
                "flatter": "收窄",
                "flat": "基本没动"
              }
            },
            "history": {
              "remaining": "从 {date} 开始记录 · 还差 {n} 个读数"
            },
            "chart": {
              "fearGreedAria": "恐惧贪婪指数走势图：横轴是日期，纵轴是 0 到 100 的指数值",
              "skewAria": "25Δ 风险反转走势图：横轴是日期，纵轴是百分点",
              "fearGreedSummary": "恐惧贪婪走势：{from} 至 {to}，共 {count} 个源日；首值 {first}，末值 {last}，指数 0–100。",
              "skewSummary": "25Δ 风险反转走势：{from} 至 {to}，共 {count} 个源日；首值 {first}，末值 {last}，单位百分点。"
            },
            "volatility": {
              "legendFearGreed": "恐惧贪婪指数",
              "legendVix": "VIX · 美股恐慌指数（{from} → {to}，{change}）· 截至 {asOf}",
              "note": "VIX 属美股，只看走势方向，不比高低。",
              "chartAria": "恐惧贪婪与 VIX 归一化走势：同一窗口起点 100、单轴倍数；{from} 至 {to}。",
              "baselineLine": "起点 100",
              "cardLine": "价格近 {days} 天 {priceReturn}，VIX 同期 {vixChange}。"
            },
            "dvol": {
              "label": "DVOL",
              "eth": "ETH",
              "asOf": "截至 {date}",
              "withDay": "{label} {value}（{date}）",
              "unavailable": "暂时读不到"
            },
            "stale": {
              "pill": "偏旧",
              "stopsAt": "数据停在 {date}"
            },
            "action": {
              "refresh": "刷新",
              "enable": "去启用",
              "viewSource": "查看来源"
            },
            "verdict": {
              "insufficient": "偏斜还不够 5 天，暂不判方向。",
              "stale": "偏斜数据停在 {date}，暂不判方向。",
              "discontinuous": "偏斜读数不连续，暂不判方向。"
            },
            "degraded": {
              "fearGreed": "恐惧贪婪这半读不到，这句结论给不出组合。",
              "skew": "偏斜这半读不到，这句结论给不出组合。"
            }
          },
          "fearGreed": {
            "title": "恐惧与贪婪",
            "loading": "正在加载恐惧与贪婪指数…",
            "empty": "暂无已采集的恐惧与贪婪指数。",
            "score": "指数得分",
            "observedAt": "观测时间",
            "sourceName": "恐惧与贪婪指数",
            "sourceStates": {
              "loading": "加载中",
              "available": "指数读到",
              "stale": "指数偏旧 · 截至 {time}",
              "empty": "暂无观测值",
              "unavailable": "指数读不到"
            },
            "manageSettings": "管理恐惧与贪婪设置",
            "buckets": {
              "extreme-fear": "极度恐惧",
              "fear": "恐惧",
              "neutral": "中性",
              "greed": "贪婪",
              "extreme-greed": "极度贪婪"
            }
          },
          "workLog": {
            "detail": {
              "tiger": {
                "conclusion": "结论",
                "currentState": "当前状态",
                "readings": "读数",
                "observedAt": "数据时点",
                "evidence": "依据",
                "invalidation": "失效条件",
                "direction": "方向",
                "directionLong": "偏多",
                "directionShort": "偏空",
                "directionRange": "震荡",
                "index": "恐惧与贪婪指数",
                "bandLabel": "档位",
                "change": "与上次发布",
                "streak": "档内连续",
                "bandMove": "跨档变化",
                "skew": "期权情绪",
                "divergence": "价格与情绪背离",
                "unit": "分",
                "band": {
                  "extremeFear": "极端恐惧",
                  "fear": "恐惧",
                  "neutral": "中性",
                  "greed": "贪婪",
                  "extremeGreed": "极端贪婪"
                },
                "value": {
                  "number": "{value}",
                  "points": "{points} 点",
                  "days": "{days} 天",
                  "bandSame": "未跨档 · {points} 点",
                  "bandCross": "{previous}→{band} · {points} 点",
                  "skewOnly": "25Δ 偏斜 {points} 点",
                  "skew": "25Δ 偏斜 {points} 点 · 5 日 {change} 点"
                },
                "stance": {
                  "bearish": "看空",
                  "bullish": "看多",
                  "unpriced": "未定价"
                }
              }
            },
            "title": {
              "tiger": {
                "ruleTrigger": "寅虎 · 情绪交易所 · 情绪判断",
                "aiAction": "寅虎 · 情绪交易所 · 情绪判断"
              }
            },
            "field": {
              "tiger": {
                "legs": "六路读数",
                "dataDay": "数据日"
              }
            }
          }
        },
        "analysisWorkspace": {
          "triggerOrigin": {"zodiac": {"fear-greed": "寅虎"}}
        },
        "data": {
          "sourcesNotEnabledWithSource": "来源没有启用（{source}）",
          "temporarilyUnavailable": "暂时读不到"
        }
      }
    }
  }
}
