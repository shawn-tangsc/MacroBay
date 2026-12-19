/** 由产品 productText/workLog 原样迁入的 sentiment 专属文案（en-US），逐字未改。 */
export const sentimentCopyEn = {
  "pages": {
    "intelligence": {
      "portal": {
        "dashboard": {
          "sentiment": {"title": "Market sentiment", "fearGreed": "Fear & Greed", "observedAt": "Observed at", "gaugeMarkers": {"fear": "Extreme fear", "neutral": "Neutral", "greed": "Extreme greed"}},
          "defensivePremium": {
            "title": "Fear & Greed and Downside Premium",
            "titleInfo": "Read the Fear & Greed index together with the cost of downside protection from BTC options: one side is how afraid the market is, the other is how expensive it is to insure against a fall. It answers which band sentiment sits in, which way the premium is moving, and what the two together describe — the pairing only, with no direction and no trade signal. The two halves measure different things: Fear & Greed is a global crypto sentiment index, while the downside premium comes from BTC options on Deribit alone; they cannot be added together or used to confirm each other — how to read each half is in that half's own ⓘ. Dates on both halves are the data source's day (UTC). Sources: Fear & Greed from Alternative.me; skew from Deribit.",
            "titleInfoLabel": "About this card",
            "window": "Last 30 days",
            "observedAt": "Observed at",
            "fearGreed": {
              "name": "Fear & Greed",
              "axis": "Index 0–100",
              "asOf": "As of",
              "infoLabel": "About the Fear & Greed reading",
              "info": {
                "volatility": "The Fear & Greed index already contains a volatility factor: when it and implied volatility rise together, that is one piece of evidence, not two.",
                "percentile": "{percentile}th percentile over the past year",
                "percentileInsufficient": "Not enough history yet; no percentile"
              }
            },
            "skew": {
              "name": "BTC options skew (Deribit)",
              "asOf": "As of",
              "unit": "percentage points",
              "axis": "BTC options skew (percentage points)",
              "notConnected": "Options skew is not connected yet.",
              "empty": "No option-skew reading collected yet.",
              "accumulating": "Still filling in: {collected} of 30 readings, {remaining} to go.",
              "infoLabel": "About options skew",
              "openSourceAria": "Open {name} on Deribit",
              "info": {
                "definition": "30-day 25-delta risk reversal: 25-delta put IV − 25-delta call IV",
                "relative": "An implied-volatility level means nothing on its own; only its own history gives it meaning. A rising line says options are more expensive than before.",
                "since": "Skew only accumulates from the day it was connected; earlier days stay blank"
              },
              "unavailable": {
                "connection": "Options skew: Deribit is unreachable.",
                "source": "Options skew: the source is unavailable.",
                "read": "Options skew: the reading could not be read."
              },
              "direction": {
                "window": "Last 5 days",
                "steeper": "Widening",
                "flatter": "Narrowing",
                "flat": "Little changed"
              }
            },
            "history": {
              "remaining": "Recording since {date} · {n} more readings needed"
            },
            "chart": {
              "fearGreedAria": "Fear & Greed index chart: dates along the horizontal axis, the index from 0 to 100 along the vertical axis",
              "skewAria": "25-delta risk reversal chart: dates along the horizontal axis, percentage points along the vertical axis",
              "fearGreedSummary": "Fear & Greed: {count} source days from {from} to {to}; first {first}, last {last}, index 0–100.",
              "skewSummary": "25-delta risk reversal: {count} source days from {from} to {to}; first {first}, last {last}, in percentage points."
            },
            "volatility": {
              "legendFearGreed": "Fear & Greed",
              "legendVix": "VIX · US fear index ({from} → {to}, {change}) · through {asOf}",
              "note": "VIX is a US market index: compare the direction only, never the level.",
              "chartAria": "Fear & Greed and VIX, normalized to 100 at the window start, one axis: {from} to {to}.",
              "baselineLine": "baseline 100",
              "cardLine": "Price over the last {days} days: {priceReturn}; VIX over the same window: {vixChange}."
            },
            "dvol": {
              "label": "DVOL",
              "eth": "ETH",
              "asOf": "through {date}",
              "withDay": "{label} {value} ({date})",
              "unavailable": "Temporarily unreadable"
            },
            "stale": {
              "pill": "Stale",
              "stopsAt": "Data stops at {date}"
            },
            "action": {
              "refresh": "Refresh",
              "enable": "Turn on",
              "viewSource": "View source"
            },
            "verdict": {
              "insufficient": "Fewer than 5 days of skew, so no direction is called yet.",
              "stale": "Skew data stops at {date}, so no direction is called yet.",
              "discontinuous": "Skew readings are discontinuous, so no direction is called yet."
            },
            "degraded": {
              "fearGreed": "The Fear & Greed half cannot be read, so this line cannot combine the two.",
              "skew": "The skew half cannot be read, so this line cannot combine the two."
            }
          },
          "fearGreed": {
            "title": "Fear & Greed",
            "loading": "Loading Fear & Greed Index…",
            "empty": "No collected Fear & Greed observation.",
            "score": "Index score",
            "observedAt": "Observed at",
            "sourceName": "Fear & Greed Index",
            "sourceStates": {
              "loading": "Loading",
              "available": "Index read",
              "stale": "Index is old · as of {time}",
              "empty": "No observation",
              "unavailable": "Index could not be read"
            },
            "manageSettings": "Manage Fear & Greed settings",
            "buckets": {
              "extreme-fear": "Extreme fear",
              "fear": "Fear",
              "neutral": "Neutral",
              "greed": "Greed",
              "extreme-greed": "Extreme greed"
            }
          },
          "workLog": {
            "detail": {
              "tiger": {
                "conclusion": "Conclusion",
                "currentState": "Current state",
                "readings": "Readings",
                "observedAt": "Data as of",
                "evidence": "Evidence",
                "invalidation": "Invalidation",
                "direction": "Direction",
                "directionLong": "Long",
                "directionShort": "Short",
                "directionRange": "Range",
                "index": "Fear & greed index",
                "bandLabel": "Band",
                "change": "Since last release",
                "streak": "Days in band",
                "bandMove": "Band change",
                "skew": "Options sentiment",
                "divergence": "Price vs sentiment",
                "unit": "pts",
                "band": {
                  "extremeFear": "Extreme fear",
                  "fear": "Fear",
                  "neutral": "Neutral",
                  "greed": "Greed",
                  "extremeGreed": "Extreme greed"
                },
                "value": {
                  "number": "{value}",
                  "points": "{points} pts",
                  "days": "{days} days",
                  "bandSame": "Same band · {points} pts",
                  "bandCross": "{previous} → {band} · {points} pts",
                  "skewOnly": "25Δ skew {points} pts",
                  "skew": "25Δ skew {points} pts · 5-day {change} pts"
                },
                "stance": {
                  "bearish": "Bearish",
                  "bullish": "Bullish",
                  "unpriced": "Unpriced"
                }
              }
            },
            "title": {
              "tiger": {
                "ruleTrigger": "Tiger · Fear & greed · sentiment check",
                "aiAction": "Tiger · Fear & greed · sentiment check"
              }
            },
            "field": {
              "tiger": {
                "legs": "Six legs",
                "dataDay": "Data day"
              }
            }
          }
        },
        "analysisWorkspace": {
          "triggerOrigin": {"zodiac": {"fear-greed": "Tiger"}}
        },
        "data": {
          "sourcesNotEnabledWithSource": "The source is off ({source})",
          "temporarilyUnavailable": "Temporarily unavailable"
        }
      }
    }
  }
}
