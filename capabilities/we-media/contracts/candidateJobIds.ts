import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'

/** 候选初读作业（manual 触发；入池/判定后入队；FIFO 单会话）。 */
export const WE_MEDIA_CANDIDATE_GATE_JOB = jobDefinitionIdOf('we-media', 'candidate-gate')
/** 候选到期移出 + 初读占用超时清扫（interval 60s）。 */
export const WE_MEDIA_CANDIDATE_EXPIRY_JOB = jobDefinitionIdOf('we-media', 'candidate-expiry')

/** 初读占用超时：超过这个时长仍未给结论按处理失败（gate_failed，可重试），不是内容结论。 */
export const CANDIDATE_GATE_TIMEOUT_MS = 10 * 60_000
/** 到期/超时清扫间隔。 */
export const CANDIDATE_EXPIRY_INTERVAL_MS = 60_000
