/**
 * 发帖记录（只读）IPC 方法名，属发帖能力（we-media）的业务读口。
 *
 * 殿的五个通用读口已走平台通道 `window.platform.agentHall.*`；产品只保留这一件只读业务口：
 * 殿行指回的那一单在帖子库里的正文、这一版留痕与投递尝试。
 * 方法无条件登记（少一条会撞启动基线）；没注入读口回 unavailable，「帖子库没有这一单」才是 source: null。
 */
export const POST_RUN_SOURCE_PRODUCT_ID = 'market-intelligence'

export const POST_RUN_SOURCE_IPC_METHODS = Object.freeze({
  postRunSource: 'intelligence.postRunSource'
})
