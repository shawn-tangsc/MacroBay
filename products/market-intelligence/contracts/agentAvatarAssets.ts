/**
 * 产品角色包的头像素材：角色 id → 图片路径（仓库根 / 打包后 resources 根下的相对路径）。
 *
 * 头像属产品身份，和角色表一起归产品层；平台不手抄生肖头像表，由构建期
 * `scripts/generate-bypass-embed-roles.mts` 把这份映射写进 `build/bypass-embed-roles.json`，
 * 平台只读生成物。写手、小弟没有图片头像，不在此表（建 bot 时退回图形头像）。
 */
export const agentAvatarAssets: Readonly<Record<string, string>> = Object.freeze({
  'zodiac-rat': 'products/market-intelligence/desktop/pages/intelligence/assets/agent-rat.jpg',
  'zodiac-ox': 'products/market-intelligence/desktop/pages/intelligence/assets/agent-ox.jpg',
  'zodiac-tiger': 'products/market-intelligence/desktop/pages/intelligence/assets/agent-tiger.jpg',
  'zodiac-rabbit': 'products/market-intelligence/desktop/pages/intelligence/assets/agent-rabbit.jpg',
  'zodiac-dragon': 'products/market-intelligence/desktop/pages/intelligence/assets/agent-dragon.jpg',
  'zodiac-snake': 'products/market-intelligence/desktop/pages/intelligence/assets/agent-snake.jpg',
  'zodiac-horse': 'products/market-intelligence/desktop/pages/intelligence/assets/agent-horse.jpg',
  'zodiac-goat': 'products/market-intelligence/desktop/pages/intelligence/assets/agent-goat.jpg',
  'zodiac-monkey': 'products/market-intelligence/desktop/pages/intelligence/assets/agent-monkey.jpg',
  'zodiac-rooster': 'products/market-intelligence/desktop/pages/intelligence/assets/agent-rooster.jpg',
  'zodiac-dog': 'products/market-intelligence/desktop/pages/intelligence/assets/agent-dog.jpg',
  'zodiac-pig': 'products/market-intelligence/desktop/pages/intelligence/assets/agent-pig.jpg'
})
