import type { NewsInterpretationEndpointDependencies } from '../analysis/analysisNewsInterpretationRequest'

/**
 * 能力侧把冻结预计算端口转成新闻解读读/写端点依赖。
 *
 * 能力包不认识产品的快照准备实现与来源目录：`prepareSnapshot` 与 `catalog` 都由装配注入。
 */
export type NewsInterpretationPreparationInput = Pick<
  NewsInterpretationEndpointDependencies,
  'prepareSnapshot' | 'pipeline' | 'readItem' | 'repository' | 'latestNewsSentiment' | 'catalog' | 'now'
>

export function newsInterpretationPreparationPorts(
  deps: NewsInterpretationPreparationInput
): NewsInterpretationPreparationInput {
  return {
    prepareSnapshot: deps.prepareSnapshot,
    pipeline: deps.pipeline,
    ...(deps.readItem === undefined ? {} : { readItem: deps.readItem }),
    repository: deps.repository,
    ...(deps.latestNewsSentiment === undefined ? {} : { latestNewsSentiment: deps.latestNewsSentiment }),
    catalog: deps.catalog,
    now: deps.now
  }
}
