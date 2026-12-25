/**
 * 发帖两列（只读）IPC 方法名（技术方案 §2.1）。
 *
 * 能力包只写方法 id，不写产品 id：实际路由由平台 `invokeRegisteredMethod` 查生成表完成。
 */
export const POST_BOARD_IPC_METHODS = Object.freeze({
  postBoardList: 'weMedia.postBoardList',
  sendPostToChannels: 'weMedia.sendPostToChannels'
} as const)
