import type { DatabaseSync } from 'node:sqlite'

import { CREATE_ESCALATION_TABLE_SQL, createEscalationStore } from './newsSentimentEscalationStore'
import { CREATE_MODEL_HEALTH_TABLE_SQL, createModelHealthStore } from './newsSentimentModelHealthStore'

/**
 * 评分库里的两张**附属表**：待升级（正文缺失→升级给申猴）与「打分模型不可用」的健康状态。
 *
 * 合成一个口的原因只有两个：建表都是幂等的 `create if not exists`，放在主存储里各占两行会把它
 * 推过 500 行门禁；而这两张表都是「评分这一侧自己写、别处读」的小表，归在一起比散着好找。
 */
export function createSentimentAuxStores(db: DatabaseSync) {
  db.exec(CREATE_ESCALATION_TABLE_SQL)
  db.exec(CREATE_MODEL_HEALTH_TABLE_SQL)
  return {
    /** 待升级行：正文缺失时写一行，触发侧读并标 handled_at。 */
    escalations: createEscalationStore(db),
    /** 「打分模型不可用」的持久状态：评分写、查询读（列表那行说明用它，不靠组件再算）。 */
    modelHealth: createModelHealthStore(db)
  }
}
