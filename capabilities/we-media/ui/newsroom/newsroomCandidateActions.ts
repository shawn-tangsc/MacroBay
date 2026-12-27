import type { CandidatePoolDeleteResult } from '../../contracts/candidateWrite'
import type { CandidateDirectStartResult, NewsroomReadClient } from '../read/newsroomReadClient'

/** §9.12 候选卡右键「生成帖子」：只调 preload 桥，未接/抛错给固定码。 */
export async function startCandidateDirectOf(
  client: NewsroomReadClient,
  candidateId: string
): Promise<CandidateDirectStartResult> {
  const send = client.postGenerationCandidate
  if (send === undefined) return Object.freeze({ ok: false, code: 'not-wired', detail: 'bridge-missing' })
  try {
    return await send(candidateId)
  } catch {
    return Object.freeze({ ok: false, code: 'failed' })
  }
}

/** §9.53 候选卡右键「删除」：只调 preload 桥，未接/抛错给固定码。 */
export async function deleteCandidateOf(
  client: NewsroomReadClient,
  candidateId: string
): Promise<CandidatePoolDeleteResult> {
  const remove = client.postGenerationCandidateDelete
  if (remove === undefined) return Object.freeze({ ok: false, code: 'not-wired', detail: 'bridge-missing' })
  try {
    return await remove(candidateId)
  } catch {
    return Object.freeze({ ok: false, code: 'failed' })
  }
}
