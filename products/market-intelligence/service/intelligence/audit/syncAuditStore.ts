/** 兼容转出：数据源同步审计存储已迁入 `capabilities/data-sources/audit/syncAuditStore.ts`。 */
export {
  createSyncAuditStore,
  createSyncAuditStoreIfAvailable,
  syncAuditPolicy,
  type SyncAuditStore
} from '@capabilities/data-sources'
