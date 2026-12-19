import type { AnalysisRun, AnalysisSummary, Prediction } from '@platform/ai/analysis-run'
import { crossAssetReadingStoryCopy, crossAssetReadingStoryIds, type CrossAssetReadingStoryId } from '../contracts/crossAssetReadingStoryCopy'
import { MARKET_STATE_WEEKLY_TRIGGER_PREFIX } from './marketStateTriggerKeys'

/**
 * 周档写进预测台账的那一行（技术方案 186 §1/§4；用户 2026-12-13 放行）。
 *
 * 为什么单独一个文件而不是塞进 `analysisRecordBuilders`：那一份处理的是「模型给了几个情景就写几行
 * 预测」，条件是模型写的；周档这一行的条件**不来自模型**——它是派生谓词「下周同一时刻档位是否仍是
 * 这一档」，由判读状态机算。两种来源混在一个函数里，下一个人就会以为周档也在解析正文。
 *
 * 三条边界：
 * 1. **到期时刻由调用方给**（市场状态的 `weeklyRegimeDueAt`：下一个周一 08:00 读者时区 → 定格 UTC）。
 *    这里**一个字都不算**：自己算就会写死 08:00Z，上海与纽约的读者会各错一次，而且改时区后
 *    「什么时候到期」会跟着漂。拿到不是规范 UTC 或不在开窗之后的，直接判 `invalid-due-at`。
 * 2. **档位由调用方给**（判读状态机此刻的判读）。**不读正文一个字**：题面里的「作废条件」与
 *    「这一周属哪一档」都是散文，解析它就是判措辞（AGENTS 2026-12-09 禁）。
 * 3. **判不出来就不写**：没有档位、或档位不在闭集里，返回 `no-regime`，让调用方记一行——
 *    不拿一个占位档位顶上（那会让台账里出现一条永远「成立」的假判断）。
 */
export type WeeklyRegimePredictionOutcome =
  | Readonly<{ kind: 'created'; prediction: Prediction<'BTC' | 'ETH'> }>
  | Readonly<{ kind: 'not-weekly-run' }>
  | Readonly<{ kind: 'no-regime' }>
  | Readonly<{ kind: 'invalid-due-at' }>

export type WeeklyRegimePredictionInput = Readonly<{
  summary: AnalysisSummary
  run: AnalysisRun
  /** 下一个周一 08:00（读者时区）定格成的 UTC；由市场状态的纯函数产出，这里只做形状检查。 */
  dueAt: string
  /** 判读状态机此刻的档位（闭集 id）。缺席＝这一跑没判出档，不写行。 */
  regime: string | undefined
  createdAt: string
  idFactory: () => string
}>

/** 规范化 UTC 毫秒时刻：与账本里其它时刻同一形状，写库前就挡住本地时区串。 */
function isCanonicalInstant(value: string): boolean {
  try {
    return new Date(value).toISOString() === value
  } catch {
    return false
  }
}

function isStoryId(value: string): value is CrossAssetReadingStoryId {
  return (crossAssetReadingStoryIds as readonly string[]).includes(value)
}

export function weeklyRegimePredictionOf(input: WeeklyRegimePredictionInput): WeeklyRegimePredictionOutcome {
  if (!input.run.triggerKey.startsWith(MARKET_STATE_WEEKLY_TRIGGER_PREFIX)) return { kind: 'not-weekly-run' }
  const regime = input.regime?.trim()
  // 不在闭集里就是「没判出来」，不是「判成了别的档」：闭集外的串写进条件是核验不出来的。
  if (regime === undefined || regime === '' || !isStoryId(regime)) return { kind: 'no-regime' }
  // 到期必须晚于开窗，且必须是规范 UTC：本地时区串（`+08:00`）会让「下周一 08:00」漂成别的时刻。
  if (!isCanonicalInstant(input.dueAt) || !isCanonicalInstant(input.createdAt) || input.dueAt <= input.createdAt) {
    return { kind: 'invalid-due-at' }
  }
  const language = input.summary.proseLanguage ?? 'zh-CN'
  const prediction: Prediction<'BTC' | 'ETH'> = {
    id: `mi-pr-${input.idFactory()}`, schemaVersion: 1, summaryId: input.summary.id,
    /**
     * 台账的 `asset` 列是闭集 BTC / ETH，周档没有单一标的。取 BTC 作**风险资产的锚**：
     * 档位说的是「风险资产这一层在往哪走」，BTC 是这一层里最先、最连续被读到的那条腿。
     * （要改成 `MARKET` 得动列约束与核验器的 supportedAssets，不在这一笔里顺手做。）
     */
    asset: 'BTC',
    horizonStart: input.createdAt,
    // 窗口就是「到下一个周一 08:00 为止」：到期那一刻核「还是不是这一档」。
    horizonEnd: input.dueAt,
    baseCase: crossAssetReadingStoryCopy[language][regime],
    // 派生谓词：不来自模型、可纯状态机核（186 §4 第 1 条）。写进去的是它能被读回来核的那一句。
    conditions: [`regime_persisted(${regime})`],
    // 正文里的作废条件不解析，这一列留空——空白的「没有写」比编一句机器话更诚实。
    invalidation: '',
    nextCatalyst: null,
    status: 'pending',
    verificationDueAt: input.dueAt,
    createdAt: input.createdAt
  }
  return { kind: 'created', prediction }
}
