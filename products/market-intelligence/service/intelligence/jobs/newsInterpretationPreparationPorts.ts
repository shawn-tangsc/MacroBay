/** 产品旧路径转发壳（§4.1.10）：能力侧端口装配在 `capabilities/intelligence/jobs/newsInterpretationPreparationPorts.ts`，经 `@capabilities/intelligence` 转出；产品注入在 `newsInterpretationPreparationWiring.ts`；到期随旧路径清理批删除。 */
export {
  newsInterpretationPreparationPorts,
  type NewsInterpretationPreparationInput
} from '@capabilities/intelligence'
