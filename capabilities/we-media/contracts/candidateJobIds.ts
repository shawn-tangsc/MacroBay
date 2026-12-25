import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'

/** 候选初读作业（manual 触发；入池/判定后入队；FIFO 单会话）。 */
export const WE_MEDIA_CANDIDATE_GATE_JOB = jobDefinitionIdOf('we-media', 'candidate-gate')
/** 候选到期移出 + 初读占用超时清扫（interval 60s）。 */
export const WE_MEDIA_CANDIDATE_EXPIRY_JOB = jobDefinitionIdOf('we-media', 'candidate-expiry')
/** 候选来源同步（interval 5 分钟；读申猴热点 worthy 与博主帖，逐条走 submitCandidate 入池，不直接叫醒）。 */
export const WE_MEDIA_CANDIDATE_SOURCE_SYNC_JOB = jobDefinitionIdOf('we-media', 'candidate-source-sync')
/** 现有池补评分（临时条件调度：有未评分才 setSchedule，清零 removeSchedule）。 */
export const WE_MEDIA_CANDIDATE_SCORE_JOB = jobDefinitionIdOf('we-media', 'candidate-score')
/** §9.17 现有池一次性时效复评（临时条件调度：有未复评才 setSchedule，清零 removeSchedule；不周期复评）。 */
export const WE_MEDIA_CANDIDATE_TIMELINESS_JOB = jobDefinitionIdOf('we-media', 'candidate-timeliness-review')
/** §9.20 两池各 30 条一次性整理（临时条件调度：某池可见 >30 才 setSchedule，收口 removeSchedule）。 */
export const WE_MEDIA_CANDIDATE_POOL_TRIM_JOB = jobDefinitionIdOf('we-media', 'candidate-pool-trim')

/** 初读占用超时：超过这个时长仍未给结论先释放占用重排 pending_gate，达到尝试上限才 gate_failed。 */
export const CANDIDATE_GATE_TIMEOUT_MS = 10 * 60_000
/** 初读超时重排的最大尝试次数：前两次释放占用重排，达到上限才 gate_failed(timeout)。 */
export const CANDIDATE_GATE_MAX_ATTEMPTS = 3
/** 一次初读叫醒最多领取的候选数（§9.37.2；与 score/timeliness 批上限同量级）。 */
export const CANDIDATE_GATE_BATCH_MAX = 5
/** 到期/超时清扫间隔。 */
export const CANDIDATE_EXPIRY_INTERVAL_MS = 60_000
/** 申猴候选来源同步间隔（5 分钟；@platform/jobs interval，不另造定时器）。 */
export const CANDIDATE_SOURCE_SYNC_INTERVAL_MS = 5 * 60_000
/** 补评分临时调度间隔（30 秒；有未评分候选时才挂）。 */
export const CANDIDATE_SCORE_INTERVAL_MS = 30_000
/** 一次性时效复评临时调度间隔（30 秒；有未复评候选时才挂）。 */
export const CANDIDATE_TIMELINESS_INTERVAL_MS = 30_000
/** 一次性整理临时调度间隔（30 秒；有池超 30 时才挂）。 */
export const CANDIDATE_POOL_TRIM_INTERVAL_MS = 30_000
