/**
 * 平台群任务通用件的公开入口（G0，2026-12-18）：群名、协议句、回执解析、成员名单与建群步骤。
 *
 * 这里不含任何产品的角色表、前缀或公告文案：这些由调用方传入。
 * 产品的 `askbot/publishGroupRequest.ts` 只留发帖默认值并从这里取通用件；
 * `askbot/groupCreate.ts` 与 `contracts/shortOrderId.ts` 只做转发保调用方。
 */
export { GROUP_NAME_TITLE_MAX_CHARS, buildGroupName, nameFingerprint, planGroupName } from './groupNaming'
export { shortOrderId } from './shortOrderId'
export { GROUP_CREATE_TIMEOUT_MS } from './groupTimeouts'
export {
  GROUP_HOST_BOT,
  GROUP_NOTICE_HARD_LIMIT,
  GROUP_NOTICE_SOFT_LIMIT,
  GROUP_REPLY_PREFIX,
  DISSOLVE_REPLY_PREFIX,
  NOTICE_REPLY_PREFIX,
  buildDissolveRequestGoal,
  buildGroupNoticeRequestGoal,
  buildGroupRequestGoal,
  firstPrefixedLine,
  parseDissolveReply,
  parseGroupNoticeStatus,
  parseGroupReply,
  parseNoticeReply,
  parseNoticeResult,
  runGroupNotice,
  type GroupRequestRunner
} from './groupProtocol'
export { groupMemberNames, type GroupMemberRole } from './groupMembers'
export { createGroupWithProbes, type GroupCreateOutcome } from './groupCreate'
