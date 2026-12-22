import type { NewsroomDemoCandidateSnapshot } from './newsroomCandidateModel'

/**
 * 22:48 v4 设计的候选两池示例（9+9）。只在 UI 展示层使用：
 * 有真实候选读口时用真实数据；没有/真实为空时用本示例并在池上标「演示数据」；
 * 不写库、不参与真实计数、不提供挑选/初判等写动作。读不到仍是错误态，不拿示例顶。
 */
export const NEWSROOM_DEMO_CANDIDATES: NewsroomDemoCandidateSnapshot = Object.freeze({
  pools: {
    material: [
      { text: '一个 15 年没动过的比特币钱包，突然把 1,000 枚 $BTC 全转出去了。', src: null, by: 'hou', intake: { canWrite: 'yes', validity: '24h', life: 'ok' } },
      { text: '以太坊质押退出队列升到近 150 万枚 ETH、约 22 亿美元', src: 'ValidatorQueue 数据，币安广场转述', by: 'agent', intake: { canWrite: 'yes', validity: '3d', life: 'ok' } },
      { text: '渣打这篇研报讲的是「难迁移」，不是「要卖」', src: '渣打这篇研报（币安广场转述）', by: 'link', intake: { canWrite: 'yes', validity: '7d', life: 'ok' } },
      { text: '这个地址疑似把这批收到的符文卖成 BTC', src: 'Galaxy 研究主管的监测，Odaily 转述', by: 'hou', intake: { canWrite: 'yes', validity: '12h', life: 'soon' } },
      { text: 'Binance 给三只合约的预估分红额分别是 12.4620、6.7098、7.8158 美元。', src: 'Binance', by: 'image', intake: { canWrite: 'yes', validity: '48h', life: 'ok' } },
      { text: '核心 CPI 年率 2.9%（前值 2.6%）、核心 CPI 月率 0.2%（前值 0.3%）', src: '美国官方日历口径', by: 'module', intake: { canWrite: 'yes', validity: 'nextData', life: 'ok' } },
      { text: '韩国那边的比特币，比全球其他地方贵了 4.81%。', src: null, by: 'image', intake: { canWrite: 'yes', validity: '24h', life: 'soon' } },
      { text: '12 月 8 日开曼群岛法院暂停了 BitMart 母公司 GBM Global Holding 的董事会权力', src: null, by: 'link', intake: { canWrite: 'yes', validity: '7d', life: 'ok' } },
      { text: '俄罗斯地方执法和电力公司一起端了一个秘密矿场，现场扣下 14 台机器。', src: null, by: 'user', intake: { canWrite: 'no', validity: 'none', life: 'no' } }
    ],
    view: [
      { text: '转出不等于抛售', by: 'agent', intake: { canWrite: 'yes', validity: '24h', life: 'ok' } },
      { text: '队列是排队，不是成交。', by: 'agent', intake: { canWrite: 'yes', validity: '3d', life: 'ok' } },
      { text: '110 万枚在这篇里只是个构成项', by: 'user', intake: { canWrite: 'yes', validity: '7d', life: 'ok' } },
      { text: '「难迁」是报告写的，「要卖」是读的人加上去的。', by: 'link', intake: { canWrite: 'yes', validity: '7d', life: 'ok' } },
      { text: '归集跟卖出是两件事', by: 'module', intake: { canWrite: 'yes', validity: '48h', life: 'soon' } },
      { text: '这是归集，不是抛售', by: 'hou', intake: { canWrite: 'yes', validity: '48h', life: 'ok' } },
      { text: '这 5.21% 是多年积下来的，一天真烧的才 21,800 枚。', by: 'image', intake: { canWrite: 'yes', validity: '3d', life: 'ok' } },
      { text: '一个站点、14 台机器，就是个案', by: 'agent', intake: { canWrite: 'no', validity: 'none', life: 'no' } },
      { text: '宏观没有替你做决定', by: 'user', intake: { canWrite: 'yes', validity: 'nextData', life: 'ok' } }
    ]
  }
})
