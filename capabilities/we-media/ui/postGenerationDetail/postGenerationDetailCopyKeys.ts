import { POST_RUN_TEXT } from '../postRunDetail/postRunDetailText'
import { PREP_LABEL_KEYS } from './postGenerationDetailParts'

function collectStrings(node: unknown, out: string[]): void {
  if (typeof node === 'string') {
    if (node.trim() !== '') out.push(node)
    return
  }
  if (node === null || typeof node !== 'object') return
  for (const value of Object.values(node as Record<string, unknown>)) collectStrings(value, out)
}

/** 抽屉里 `PostGenerationDetailContent` 用到的全部产品文案键（POST_RUN_TEXT + PREP_LABEL_KEYS，一次批量 ≤200）。 */
export const POST_GEN_DETAIL_COPY_KEYS: readonly string[] = Object.freeze(
  [...new Set([
    ...(() => { const out: string[] = []; collectStrings(POST_RUN_TEXT, out); return out })(),
    ...Object.values(PREP_LABEL_KEYS)
  ])]
)
