import type { DatabaseSync } from 'node:sqlite'

/**
 * 旧运行行回填（2026-12-22 定）：`job_runs` 以前挂 `product_id`，现在归属读 `capability_id`。
 * 不删旧列；按 `definition_id` 对照生成的 capabilityJobs 回填，认不出的留空。
 *
 * `owner` 的旧值 `product` 同时归一为 `capability`（历史只有能力作业标 product，
 * 平台任务一直是 platform），这样新查询按 `owner` 过滤时不会漏掉旧行。
 */
export function backfillJobRunCapabilityIds(
  db: DatabaseSync,
  capabilityIdsByDefinitionId: Readonly<Record<string, string>>
): void {
  db.exec("update job_runs set owner = 'capability' where owner = 'product'")
  const update = db.prepare(
    'update job_runs set capability_id = ? where capability_id is null and definition_id = ?'
  )
  for (const [definitionId, capabilityId] of Object.entries(capabilityIdsByDefinitionId)) {
    update.run(capabilityId, definitionId)
  }
}
