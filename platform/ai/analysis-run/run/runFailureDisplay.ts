import { ANALYSIS_ERROR_CODES } from '../contracts/analysisErrorCodes'
import { analysisRunDisplayStatusOf } from '../contracts/analysisRunDisplayStatus'

export { analysisRunDisplayStatusOf }

/** 规则拒收在读者面的唯一文案键（「已拒收 / Declined」）；`refused` 的原键原词不动。 */
export const ANALYSIS_DECLINED_STATUS_KEY = 'pages.intelligence.portal.dashboard.workLog.status.declined'

/** 规则拒收药丸的中性灰（产品 2026-12-26 定：既不是失败红，也不是告警黄）。 */
export const ANALYSIS_DECLINED_STATUS_TONE = 'muted' as const

export type AnalysisRunOutcome = Readonly<{
  /** 内部生命周期状态（工作记录闭集）：running/succeeded/failed/stopped/skipped/refused（其它既有值原样）。 */
  internalStatus: string
  /** 仅事件过时 / 有效低分两类为 'declined'，其余 'default'。 */
  display: 'default' | 'declined'
  /** 传给原因句的原始码（不在这里造文案）。 */
  reasonCode?: string
  reasonDetailCode?: string
}>

/**
 * 写 / 读 / 实时流共用的唯一归类：
 * - 事件过时（`analysis-event-stale`）→ 内部 `stopped`、显示 `declined`；
 * - 有效低分（`score=<n>`）→ 内部 `skipped`、显示 `declined`；
 * - `refused` 永远保留原义（请求被拒/未开始），不被这两类借用；
 * - 其余失败仍是 `failed`，其它状态原样。
 */
export function analysisRunOutcomeOf(
  run: Readonly<{ status: string | null; failureCode?: string | null; failureDetailCode?: string | null }>
): AnalysisRunOutcome {
  const status = run.status ?? ''
  const failureCode = run.failureCode ?? undefined
  const reasonDetailCode = (run.failureDetailCode ?? '').trim()
  const reasonFields = {
    ...(failureCode === undefined || failureCode === '' ? {} : { reasonCode: failureCode }),
    ...(reasonDetailCode === '' ? {} : { reasonDetailCode })
  }
  if (status === 'refused') return Object.freeze({ internalStatus: 'refused', display: 'default' as const })
  if (failureCode === 'analysis-event-stale' && (status === 'failed' || status === 'stopped')) {
    return Object.freeze({ internalStatus: 'stopped', display: 'declined' as const, ...reasonFields })
  }
  if (failureCode === 'analysis-news-score-below-threshold'
    && VALID_BELOW_THRESHOLD.test(reasonDetailCode)
    && (status === 'failed' || status === 'skipped')) {
    return Object.freeze({ internalStatus: 'skipped', display: 'declined' as const, ...reasonFields })
  }
  return Object.freeze({ internalStatus: status, display: 'default' as const, ...reasonFields })
}

/**
 * 失败 / 正常没干活的**读者面归类与一句人话**（2026-12-20 用户：「失败两个字只能是真的失败才行」）。
 *
 * 两件事放一处，避免读侧各写一份：
 * 1. `analysisRunDisplayStatusOf`：历史行不改写，读侧按 `failure_code` / `failure_detail_code` 归类——
 *    旧的 `failed + analysis-event-stale` 读成 `stale`，旧的 `failed + 低于门槛的合法分数` 读成 `skipped`；
 *    再问仍缺的 `score-missing` 仍是真失败（`failed`）。
 * 2. `analysisFailureSentenceOf`：写进 work log `payload.detail` 的那一句（殿行第二行读它）。
 *    没有这一句，殿行只能落「未记录原因」。
 */

const SCORE_ITEM_NAMES: Readonly<Record<string, string>> = Object.freeze({
  s1: 'S1', s2: 'S2', s3: 'S3', s4: 'S4', s5: 'S5'
})

const VALID_BELOW_THRESHOLD = /^score=(\d+)$/u

/** 真失败 / 正常没干活 / 已过期的一句人话（写进殿行 `payload.detail`，也用于读侧旧行补句）。 */
export function analysisFailureSentenceOf(
  errorCode: string | null | undefined,
  detailCode: string | null | undefined
): string | undefined {
  const detail = (detailCode ?? '').trim()
  // 重启对账写下的过期（2026-12-20 界面设计复核）：不是事件过时效，用产品现有那句。
  if (errorCode === 'restart-expired' || detail === 'restart-expired') {
    return '重启后这次分析已过期，没有再补跑。'
  }
  switch (errorCode) {
    case ANALYSIS_ERROR_CODES.eventStale:
      return detail.length === 0
        ? '事件已过时效，按规则不解读、也不推送。'
        : `事件已过时效，按规则不解读、也不推送（${detail.replace(/^不能[:：]\s*/u, '')}）。`
    case 'analysis-news-score-below-threshold': {
      if (detail.startsWith('score-missing')) {
        const items = detail.slice('score-missing'.length).replace(/^[:：]/u, '').split(',').map(item => item.trim()).filter(Boolean)
        const names = items.map(item => SCORE_ITEM_NAMES[item] ?? item.toUpperCase())
        return names.length === 0
          ? '第一问权重评分缺项·模型未按格式给出。'
          : `第一问权重评分缺项（缺 ${names.join('、')}）·模型未按格式给出。`
      }
      const score = VALID_BELOW_THRESHOLD.exec(detail)
      if (score !== null) {
        return `第一问权重评分有效但低于进列表门槛（得分 ${score[1]}），按规则没有继续解读、也不推送。`
      }
      return '第一问权重评分不足，按规则没有继续解读、也不推送。'
    }
    case 'analysis-news-input-missing':
      return '第一问缺少标题和条目 id，没有调用模型。'
    case ANALYSIS_ERROR_CODES.providerError:
      if (/timeout|超时/iu.test(detail)) return '模型调用超时，分析没有完成。'
      return detail.length === 0 ? '模型服务这次出错，分析没有完成。' : `模型服务这次出错，分析没有完成（${detail}）。`
    case ANALYSIS_ERROR_CODES.providerNotReady:
      return '分析暂时不可用，这次分析没有开始。'
    case ANALYSIS_ERROR_CODES.authorNotRegistered:
      return '这次分析的作者还没有登记，分析没有开始。'
    case ANALYSIS_ERROR_CODES.timeout:
      return '模型调用超时，分析没有完成。'
    case ANALYSIS_ERROR_CODES.emptyAnswer:
      return '模型这次没有给出回答。'
    case ANALYSIS_ERROR_CODES.invalidOutputSchema:
      return '这一版的输出没有通过校验。'
    case ANALYSIS_ERROR_CODES.invalidJson:
      return '模型返回的不是合法 JSON。'
    case ANALYSIS_ERROR_CODES.missingEvidence:
      return '这一版的输出和本次冻结的证据对不上。'
    case 'analysis-news-identity-missing':
      return '这一版的正文没有以这条新闻的身份行开头。'
    case 'analysis-news-evidence-missing':
      return '这一版没有引用这条新闻自己的证据。'
    case ANALYSIS_ERROR_CODES.runInterrupted:
      return '这次运行被打断，没有跑完。'
    case ANALYSIS_ERROR_CODES.storageFailed:
      return '分析结果没有存住。'
    case ANALYSIS_ERROR_CODES.triggerLedgerUnreadable:
      return '没有读到这次运行的触发记录。'
    case ANALYSIS_ERROR_CODES.unsafeOutput:
      return '这一版结论里有不该出现的内容，没有发布。'
    case ANALYSIS_ERROR_CODES.insufficientData:
      return '这次能拿到的证据不够，分析没有做成。'
    case ANALYSIS_ERROR_CODES.archiveUnavailable:
      return '这次要用的原始记录读不到（归档暂不可用），分析没有开始。'
    case ANALYSIS_ERROR_CODES.predictionUnsupportedCondition:
      return '这一版给的条件目前没法按规则核验，分析没有完成。'
    case ANALYSIS_ERROR_CODES.notAvailable:
      return '这份分析现在没有可读的结果，可能还没生成，也可能已不在。'
    default:
      return undefined
  }
}
