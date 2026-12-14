[English](./README.md) | [中文](./README.zh-CN.md)

<p align="center">
  <img src="./docs/assets/brand/mark.svg" width="56" height="56" alt="MacroBay 标志">
</p>

<h1 align="center">MacroBay 观潮</h1>

<p align="center">
  <strong>加密市场情报，每条都有出处。</strong>
</p>

<p align="center">
  <a href="./LICENSE"><img alt="许可证：AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-0f766e?style=flat-square"></a>
  <a href="./docs/reference/status-and-limitations.md"><img alt="状态：alpha" src="https://img.shields.io/badge/status-alpha-d97706?style=flat-square"></a>
  <a href="https://github.com/shawn-tangsc/MacroBay/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/shawn-tangsc/MacroBay/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <img alt="平台：macOS" src="https://img.shields.io/badge/platform-macOS-111111?style=flat-square">
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#看板上有什么">看板上有什么</a> ·
  <a href="#为什么从加密开始">为什么是加密</a> ·
  <a href="#数据来源">数据来源</a> ·
  <a href="#路线图">路线图</a> ·
  <a href="./docs/README.zh-CN.md">文档</a> ·
  <a href="./LICENSE">许可证</a>
</p>

<p align="center">
  <sub>本地优先。不内置行情数据，不内置 API Key，没有托管账号。与任何交易所或数据供应商均无附属关系。</sub>
</p>

<p align="center">
  <img src="./docs/assets/screenshots/zodiac-hall-home-zh.jpg" alt="十二生肖殿 · NEON 协作首页：中心是十二生肖角色的拓扑图，每个节点标着已完成、进行中、休眠或未启用，中间是小道童、祖师爷、巳蛇几个枢纽；左下是「角色与岗位」14 格与今日工作记录，右下是 ZODIAC-BUS 实时消息流" width="100%">
</p>

<p align="center">
  <sub>十二生肖殿——角色各自的岗位、此刻在忙什么、谁把活交给谁，都在这一屏上。</sub>
</p>

---

MacroBay 观潮 是一张给加密市场的桌面情报台。一屏之内，是真正推动价格的那些东西：永续资金费率与
持仓、稳定币供应与 ETF 流向、风险偏好、跨资产走势，以及会把一切重新定价的宏观数据。分析智能体
读的是同一批证据，它解释"发生了什么变化"，而每个数字都带着来源和截止时间。

追不到来源记录和时间戳的结论，就应该被报告成缺口。这就是整个产品：**不是一个只能凭信任接受的一段话。**

它不替你看盘：分时、指标、下单，还是你自己那套工具的事。它做的是另外两件事——盯住**会改变判断的
变化**，再用 AI 把这次变化讲清楚：哪条读数动了、动了多少、和什么有关、什么情况下这个判断会失效。
讲清楚之后，一条通知推到你手机上，带着出处和截止时间。

**内置 841 个经济指标代码、524 场已采集的日程事件**——美国劳工统计局、BEA、美联储、日本、加拿大等
官方日程，连同前值与市场预期，都在这一张表里对齐。数据来自公开接口，本身就够用，不必再去订阅那些
很贵的机构数据源和通知服务。

### 每日简报

每天早上大约三分钟的一页：市场在定价什么、夜里发生了什么、今天该盯什么。每个数字都带着来源和截止时间，
你可以自己核；没取到的会如实说成缺口，不会被悄悄填上。

<p align="center">
  <img src="./docs/assets/screenshots/brief-page-zh.png" alt="MacroBay 每日简报：一句结论、过去 24 小时要闻与宏观事件，以及支撑它们的数字，每个数字都带来源和截止时间" width="100%">
</p>

<p align="center">
  <sub>每天早上的一整页——每一条都带来源和截止时间。</sub>
</p>

### 凭什么信

- **每个数字都指得回原处。** 一条结论带着它的来源记录和读取截止时间，你可以自己去核，不必凭信任接受一段话。
- **缺口就报成缺口。** 没取到的会指名、分组，不会填一个看着像数据的中性值。
- **先落本地，再推理。** 来源先采进本地库、冻结成快照，只对这份快照做分析——所以结论背后有记录可查，数字也留在你自己的机器上。

## 下载

**[macOS · Apple Silicon（.dmg）](https://github.com/shawn-tangsc/MacroBay/releases/latest/download/MacroBay-arm64.dmg)** ·
**[macOS · Intel（.dmg）](https://github.com/shawn-tangsc/MacroBay/releases/latest/download/MacroBay-x64.dmg)** ·
**[Windows · x64（.exe）](https://github.com/shawn-tangsc/MacroBay/releases/latest/download/MacroBay-x64-setup.exe)** ·
[全部版本](https://github.com/shawn-tangsc/MacroBay/releases)

安装包**未做代码签名，也未做公证**，所以第一次打开需要两步：

1. **macOS**：把 App 拖进「应用程序」，然后**右键（或按住 Control 点按）App → 打开**，在弹窗里
   确认「打开」。直接双击会被 Gatekeeper 拦下。**如果菜单里没有「打开」这一项**（macOS 15 及以后
   已移除），打开**系统设置 → 隐私与安全性**，在页面下方点「仍要打开」。
2. **Windows**：运行安装程序。SmartScreen 会提示「Windows 已保护你的电脑」，点
   **更多信息 → 仍要运行**。

每次下载新版本都要重走这两步，直到发布签名版本。两种方式都打不开时，兜底做法在
[下载与安装](docs/getting-started/download-and-install.zh-CN.md)。

Intel 版是 `MacroBay-x64.dmg`：**已构建、已随版本发布，但还没有在 Intel 真机上验收**。上面 Apple
Silicon 的下载链接不变；`latest-mac.yml` 只由 arm64 那条构建产出。

<div align="center">

### ⭐ 如果它对你有用，一个 star 能让它继续做下去

</div>

> 观潮是我一个人在做，全部开源。
> Star 是我唯一能看到的「真的有人在用」的信号，也决定了下一个需要它的人能不能搜到。
>
> **[→ 给项目点个 star](https://github.com/shawn-tangsc/MacroBay/stargazers)** · 两秒钟的事。

给那些"说完一句话还得接得住追问"的人——不管这是你的第一轮周期，还是第四轮。

## 这套东西适合谁

- **[靠这个吃饭的人 →](./docs/product/for-professionals.zh-CN.md)** —— 一屏替掉五个标签页，结论经得起
  一句"你怎么知道"。
- **[还在学这个市场的人 →](./docs/product/for-newcomers.zh-CN.md)** —— 同一块看板，只是它会一边让你看，
  一边把底下的水管讲清楚。

## 为什么从加密开始

加密是最难糊弄的市场读法，所以也是最值得把读法做对的地方。

- **这个市场没有收盘。** 资金费率在 UTC 0 点翻面，公告在凌晨三点落地，CPI 在盘中公布。没有
  收盘价替你把故事收敛，于是时间和来源本身，就是分析的一部分。
- **信号是散的。** 交易所公告与 API 变更、系统故障、稳定币供应、ETF 流向、资金费率、情绪、
  宏观数据——没有任何一个单一信息源能告诉你"什么变了"。
- **修订是静默的。** 昨天读到的数字今天可能被改写。如果工具直接覆盖旧读数，你就丢掉了从判断
  错误里学习的唯一线索。

所以这张情报台有三个习惯：一屏看完，每条读数留时间，让 AI 交代它是怎么得出结论的。

## 看板上有什么

看板是简报的证据层。在简报里点开任何一个结论，落到的就是这里：同一条读数、它的窗口、来源和截止时间，
以及简报取数用的那些面板。

看板是「别错过变化」的那一层，不是行情终端：不画分时，也不给点位。变化发生、AI 把它翻成一句能读的
话之后，通知会按你启用的通道推出去——日报生成完成、情报模块的信号被触发、达到强度门槛的舆情、
以及日历事件发布前与发布后。

通知可以发到 **Telegram、Slack、Discord、QQ 与飞书**；可以同时启用多条，一条通知每条通道各发一份，
哪条没发出去会单独说明原因。

<p align="center">
  <img src="./docs/assets/screenshots/dashboard-window-zh.png" alt="MacroBay 看板：AI 结论、市场状态、同起点收益率、市场情绪与资金面、永续持仓与资金费率、来源状态，以及右侧的利率路径与重点舆情" width="100%">
</p>

<p align="center">
  <sub>简报背后的工作台——AI 结论、市场状态、跨资产收益、资金面、情绪与资金费率，右栏是利率路径、日程与舆情。。</sub>
</p>

- **资金费率与持仓。** BTC、ETH 永续合约的资金费率，谁付钱给谁，以及今天这个数字背后的历史，
  而不是一个孤零零的报价。
- **资金与流向。** 稳定币供应与 ETF 净流入流出——流动性总得待在某处。
- **风险偏好。** 恐惧贪婪指数被当成证据来读：带观测时间和所处区间，而不是一句判决。
- **跨资产，同一把尺。** DXY、黄金、QQQ、美债 10 年期、BTC、ETH 归一化到同一张图上。
- **不改写历史的日历。** 计划发布值、实际观测值、后续修订值是彼此独立的记录——FOMC、CPI、
  PCE、非农都带官方发布值。
- **交易所与链上事件。** Binance、OKX 的公告与 API 变更，以及 Coinbase、Kraken、Solana 的
  运行状态。
- **工作过程可见的分析智能体。** 它读同一批证据，把事实和假设分开，在某个选择会改变结论时提出
  结构化问题，并展示它调用过的工具。

## 看得多了，底层逻辑就通了

多数工具默认你已经知道"资金费率为什么重要"。这里，解释就写在数字旁边：关键读数都有一句白话说明
它意味着什么，每条结论都把因果链、成立条件和缺口摊开。

这正是新手过去要靠十篇推文加一个群才能拼出来的东西：价格为什么动、通过哪个渠道动、什么情况会
证明它错了。看上几次，黑箱就变成了因果——你不需要先背二十个指标，你在看的是钱为什么这样流，
而且每一步都有出处。一条读数只给你一个数字，下一条会告诉你它通过哪个渠道起作用——看过几条，你
自己就能把这段行情讲清楚。

它不是课程，也不是建议。只是一个每次打开都把推理过程摆出来的台子。

## 一次合格的回答长什么样

每份分析都要把五件事分开写，缺一不可：

| 组成 | 含义 |
| --- | --- |
| **事实** | 观测到的数值，逐条绑定到来源记录 |
| **假设** | 这次解读默认成立的前提 |
| **条件** | 什么情况下结论会失效 |
| **缺口** | 现有证据回答不了的部分 |
| **时间边界** | 观测时间，以及查询使用的 `asOf` 截止点 |

后来的修订不会被回填进更早的答案。9 点读一次市场、21 点再读一次，应该是两个不同且都站得住的
答案——而不是一个被悄悄改写的答案。

## 几个角色一起干活的时候

看板上的分析不是一个大模型在说话，是二十二个角色分工：十二只各守一块市场（行情、日历、情绪、日报、
宏观、新闻、复盘、资金、舆情、开盘、持仓、盘中），其中两只还没启用；另有六位写手，只在具体那一单里
出现。还有的角色在频道里接住你的话、判断该谁做，一层负责把结果送到你手机。

一单要几个人接的时候，它们会自己拉一个工作群：建群先发一张「谁交什么」的卡，一棒做完叫下一棒，
每一棒都写进记录；中途没人接活超过阈值，会有人进群叫醒主持的那一个。

你提一个要求，正常是这样走的：

1. 接活的那个角色按自己的写法出稿。
2. 平台把成稿投出来，随后再补一条署名。
3. 结束。中间不会多出一串「正在处理」。

卡住了也会有一句「失败了，卡在哪一步」，而不是沉默。只有你当面提的这一单才回告；系统自己在后台
批量做的事，不会来打扰你。

分工上有一条硬边界：**谁写内容，谁不碰投递和记录**。角色只管写；投递走平台的通道，记录写进各自的
工作日志，两边各有一个事实来源，不互相抄。平台也不读你收到的那段话去判断对错——它只管两件事：
是不是空的、有没有响应。拿到就说拿到，没拿到就说没拿到，不会把「查不到」写成「没有」。

细节见 [多角色协作](./docs/product/agent-team.zh-CN.md)。

## 它不是什么

- **不是喊单服务。** 不给买卖点，不承诺收益，不卖"alpha"。
- **不是行情或点位工具。** 没有 K 线、没有目标价、没有买卖点、没有筹码分布、没有订单流。
  它不替代你已经在看的图，只负责告诉你图背后发生了什么。
- **不是交易机器人。** 不下单，不管仓位，不连券商或交易所账户。
- **不是托管账号。** 没有 MacroBay 服务器保存你的数据或密钥；没有注册，也没有取消订阅。
- **不是数据包。** 内置的是适配器，不是数据：没有替你买的订阅，也没有任何凭证——你有权限访问哪些
  来源，就启用哪些。

## 数据来源

经过筛选的来源，覆盖加密原生、市场数据、新闻与宏观层，选它们的理由很简单：加密恰好是免费和低成本
数据足够好的领域。交易所公告与 API 变更（Binance、OKX）、交易所与链的状态和发布（Coinbase、Kraken、
Solana、GitHub Releases）、市场数据（Binance 现货与合约、CoinGecko、DeFiLlama 稳定币与 TVL、
ETF 流向、恐惧贪婪指数）、新闻（主流行业媒体与项目官方博客，具体来源在设置里按需开启），以及决定大类资产环境的宏观层
（FRED、SEC、CFTC、美联储，日历背后是 BLS、BEA 与美联储的官方发布日程）。

部分来源需要你自己的账号、Key 或网络访问，覆盖范围也因来源而异。没有启用的来源会以明确的缺口
呈现，绝不会被填成一个中性的占位值。

## 快速开始

想直接用？到 [Releases](https://github.com/shawn-tangsc/MacroBay/releases) 下载。要从源码运行需要
**Node.js 22+** 和 **pnpm 10**；要自己打安装包用 `pnpm dist:mac`（见
[打包](./docs/development/packaging.zh-CN.md)）。

```bash
pnpm install
pnpm dev
```

完整步骤：**[快速开始](./docs/getting-started/quick-start.zh-CN.md)**。

1. **设置 → 模型服务**：添加一个供应商和 API Key，启用它，并为智能体选择默认模型。
2. **设置 → 情报源**：启用你有权限访问的来源，需要凭据的填入凭据。
3. 打开左侧**情报**，直接落在数字货币看板。
4. 向分析智能体提问：*最近一次宏观数据发布有什么变化，会影响哪些资产？*

答案应当说明哪些已知、哪些缺失、证据来自哪里，以及它使用的截止时间。

## 状态

MacroBay 目前是 **alpha**（`0.4.6`）。macOS 是主要开发和构建平台；0.4.0 有人实际安装使用过，之后
没有再做真机安装验收。面板仍需你自己的供应商凭据；读不到的数据会如实报成缺口。macOS 安装包可从
源码构建但未签名，Windows 安装器能在 CI 和 Windows 11 x64 真机上构建，但安装后的运行态尚未验证，
Linux 尚未配置打包。详见[状态与限制](./docs/reference/status-and-limitations.zh-CN.md)。

## 路线图

优先做加密纵深：更多交易所与衍生品覆盖、ETF 与资金流历史、链上信号、事件驱动的告警；复盘与
回放让一个判断在事后仍然可以被检查。运行时保持模型与智能体可替换，这样情报台可以持续加深，
而不会长成一块铁板。详见 [ROADMAP.md](./ROADMAP.md)。

## 文档

| 上手 | 理解产品 | 在此基础上构建 |
| --- | --- | --- |
| [快速开始](./docs/getting-started/quick-start.zh-CN.md) | [产品概览](./docs/product/overview.zh-CN.md) | [架构](./docs/platform/architecture.zh-CN.md) |
| [安装](./docs/getting-started/installation.zh-CN.md) | [分析流程](./docs/product/analysis-workflow.zh-CN.md) | [开发环境](./docs/development/setup.zh-CN.md) |
| [首次运行](./docs/getting-started/first-run.zh-CN.md) | [可追溯性](./docs/product/traceability.zh-CN.md) | [新增产品模块](./docs/development/adding-a-product.zh-CN.md) |
| [模型服务](./docs/getting-started/model-service.zh-CN.md) | [分析智能体](./docs/product/analyst-agent.zh-CN.md) | [平台与产品模块](./docs/platform/platform-and-products.zh-CN.md) |
| [状态与限制](./docs/reference/status-and-limitations.zh-CN.md) | — | — |

English documentation: [docs/README.md](./docs/README.md)

## 数据与隐私

MacroBay 是你所配置供应商的客户端。AGPL-3.0 许可证覆盖代码，不覆盖数据。没有 MacroBay 托管的数据
服务，没有转售，也没有代理：数据留在你的机器上，密钥留在本地密钥存储里。供应商条款、密钥、
速率限制以及任何商业用途由你负责。

[数据与第三方服务](./docs/reference/data-disclaimer.zh-CN.md)

## 反馈

安装、数据源、代理这类问题请发到 **Q&A**：[去提问](https://github.com/shawn-tangsc/MacroBay/discussions/new?category=q-a)，
不要开 issue。Bug 和具体的功能需求走 issue 模板。

早期的反馈会直接改变路线图：加什么，以及砍什么。

## 参与贡献

- [贡献指南](./CONTRIBUTING.md)
- [安全策略](./SECURITY.md)
- [行为准则](./CODE_OF_CONDUCT.md)

Electron 41 · React 19 · TypeScript 5.8 · pnpm 10。本地 AI 开发笔记可能放在 `AGENTS.md`；
该文件不属于公开仓库的一部分。

## 许可证

[AGPL-3.0](./LICENSE) © 2026 MacroBay contributors

你可以自己用、改、自己部署、分享给朋友，都不用付费、不用申请。只有一件事不允许：把改过的版本
做成对外经营的托管服务，却不公开你的改动。数据、你自己的 Key、你本机上的东西都不在这份许可里。
