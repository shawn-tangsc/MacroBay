/** 候选池只读 IPC 方法名（S2，技术方案 §三 3.2）。 */
export const CANDIDATE_IPC_METHODS = Object.freeze({
  candidateBoard: 'weMedia.candidateBoard',
  candidateDetail: 'weMedia.candidateDetail'
} as const)
