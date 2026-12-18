/**
 * 建群那一步（G0，2026-12-18：实现搬到 `@platform/ai/agent/capabilities/group`，
 * 90 秒单问闸、补问最多两次、迟到回执与 `NONE` 口径都在平台门面那一处）。
 *
 * 这里只转出保调用方（`createGroupWithProbes` / `GROUP_CREATE_TIMEOUT_MS`）。
 */
export {
  GROUP_CREATE_TIMEOUT_MS,
  createGroupWithProbes,
  type GroupCreateOutcome
} from '@platform/ai/agent/capabilities/group'
