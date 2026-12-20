/**
 * 兼容转发壳：DSH 作者登记机制已下沉平台；等并行改动的调用方落库后删除本壳。
 */
export {
  configureDshAuthors,
  dshAnalysisAuthorFor,
  registerDshAnalysisAuthor,
  registerDshAnalysisAuthorForRole,
  resetDshAnalysisAuthors,
  type DshAnalysisAuthor,
  type DshAuthorBindings,
  type DshAuthorRole
} from '@platform/ai/analysis-run/run/dshAuthors'
export { DSH_AUTHOR_ZODIAC_KEYS } from './analysisDshRoles'
