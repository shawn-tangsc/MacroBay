[English](./README.md) | [中文](./README.zh-CN.md) | [← 仓库首页](../README.zh-CN.md)

# MacroBay 观潮

**把市场信息变成可以核对的分析。**

![MacroBay 每日简报：一页纸，每个数字都带来源和截止时间](./assets/screenshots/brief-hero-zh.png)

MacroBay 是一个本地桌面应用：打开看板，问分析智能体“最近发生了什么”，然后查看每个数字背后的
来源和截止时间。它不是把新闻丢给模型、再生成一段没有依据的总结。

这个项目会持续迭代：新的 AI 能力和更深的投资情报覆盖是路线图的一部分，不是一次性 demo。

## 三分钟跑起来

```bash
pnpm install
pnpm dev
```

完整步骤见：**[快速开始](./getting-started/quick-start.zh-CN.md)**。

1. **设置 → 模型服务**：添加供应商和 API Key，启用，并选择**智能体默认模型**。
2. **设置 → 数据源**：启用你能访问的来源，需要凭据的填入凭据。
3. 打开左侧**数字货币**，直接落在数字货币看板。
4. 问分析智能体一个问题，例如：**“最近这组宏观数据变化了什么？会影响哪些资产？”**

部分信息源对网络环境有要求；如果来源已启用但面板一直为空，先检查网络和代理设置。

答案里应该能看出：已知什么、缺什么、证据来自哪里、截至什么时间。

## 你能用它做什么

- **看市场画面**：看板把宏观背景、跨资产观察、资金条件和最新分析放在一起。
- **一页看完一天**：每日简报把同一批证据收成一期——市场在定价什么、变了什么、该盯什么。
- **追问原因**：分析智能体读取同一批证据，解释变化，而不是给一段无法核对的总结。
- **核对数字**：打开一个读数背后的证据，查看来源和观测边界。
- **跟踪日程事件**：宏观日历区分发布、修订和截止时间。

## 数据源

数据源是筛选过的，不绑定单一数据供应商：目录里有多种**免费或低成本平台**的接入，按需启用即可。
部分来源需要你自己的账号、API Key 或网络环境，不同来源的覆盖范围也不一样。

## 一个答案应该长什么样

有用的分析会把四件事分开：

```text
事实    来源实际说了什么
假设    解读默认成立的前提
条件    什么情况下结论会改变
缺口    现有证据回答不了什么
```

同时说明**截至什么时候**有效。如果之后出现了修订，历史答案不会偷偷使用新版本。

## 它不是什么

- 不是交易机器人，不会下单。
- 不提供无条件的投资建议。
- 不是托管服务：数据和凭据留在本机。
- 不内置行情数据：供应商和数据源凭据由用户自己配置。

## 数据与第三方服务

AGPL-3.0 许可证只覆盖代码，不覆盖行情数据或供应商内容。MacroBay 不转售、不托管、不代理第三方数据；
你对供应商的使用受该供应商条款约束。

[数据与第三方服务](./reference/data-disclaimer.zh-CN.md)

## 反馈

欢迎在仓库的 Issues 里提问题、数据源建议和功能请求；这些反馈会直接影响路线图。

## 当前状态

应用可以从源码运行，也提供安装包：arm64 安装包可以构建并随版本发布；0.4.0 期间有用户在 Apple 芯片
机器上实际安装使用过，0.4.1 起没有再做过真机安装验收。Intel 版随版本发布，但尚未在 Intel 真机验收。
Windows x64 安装器可构建、可发布，未做真机安装验收（缺 Windows 环境）；Linux 未打包。两个安装包
都未签名、未公证。渠道方面，五个渠道都能收发单聊消息，同一时刻只能启用一条。参见
[状态与限制](reference/status-and-limitations.zh-CN.md)。

## 文档

- [快速开始](./getting-started/quick-start.zh-CN.md)
- [安装](./getting-started/installation.zh-CN.md)
- [下载与安装](./getting-started/download-and-install.zh-CN.md)
- [第一次运行](./getting-started/first-run.zh-CN.md)
- [产品概览](./product/overview.zh-CN.md)
- [分析流程](./product/analysis-workflow.zh-CN.md)
- [宏观日历](./product/calendar.zh-CN.md)
- [丑牛的宏观日历](./product/ox-macro-calendar.zh-CN.md)
- [可追溯性](./product/traceability.zh-CN.md)
- [数字货币市场解读员](./product/crypto-market-analyst.zh-CN.md)
- [给靠这个吃饭的人](./product/for-professionals.zh-CN.md)
- [给还在学这个市场的人](./product/for-newcomers.zh-CN.md)
- [舆情（新闻情绪）](./product/news-sentiment.zh-CN.md)
- [分析智能体](./product/analyst-agent.zh-CN.md)
- [多角色协作](./product/agent-team.zh-CN.md)
- [多 agent 协作聊天室](./product/multi-agent-chat.zh-CN.md)
- [在手机上跟 AI 交互](./product/mobile-channel.zh-CN.md)
- [祖师爷：频道里应你的那位](./product/zushiye.zh-CN.md)
- [巳蛇的新闻编辑部](./product/newsroom.zh-CN.md)
- [戌狗的合约驾驶舱](./product/dog-cockpit.zh-CN.md)
- [架构](./platform/architecture.zh-CN.md)
- [路线图](../ROADMAP.zh-CN.md)
- [Git 工作流](./development/git-workflow.zh-CN.md)

### 在平台上做东西

- [开发环境](./development/setup.zh-CN.md)
- [测试](./development/testing.zh-CN.md)
- [打包与发布](./development/packaging.zh-CN.md)
- [发布说明正文的格式约束](./development/release-notes.zh-CN.md)
- [新增产品](./development/adding-a-product.zh-CN.md)

### 组件与界面规范

- [状态组件](./development/ui-state-components.zh-CN.md)
- [Loading 规范](./development/loading-standard.zh-CN.md)
- [图标按钮](./development/icon-button.zh-CN.md)
- [状态药丸](./development/status-pill.zh-CN.md)
- [筛选胶囊](./development/filter-chip.zh-CN.md)
- [页内标签](./development/tabs.zh-CN.md)
- [分段选择](./development/segmented.zh-CN.md)
- [抽屉](./development/drawer.zh-CN.md)
- [常驻侧面板](./development/side-panel.zh-CN.md)
- [弹窗](./development/modal.zh-CN.md)
- [确认对话框](./development/confirm.zh-CN.md)
- [轻提示](./development/toast.zh-CN.md)
- [悬停提示](./development/tooltip.zh-CN.md)
- [浮层说明](./development/popover.zh-CN.md)
- [菜单](./development/menu.zh-CN.md)
- [结构化文本](./development/structured-text.zh-CN.md)
- [禁用控件与它的原因](./development/disabled-hint.zh-CN.md)
- [关闭一个装着未保存输入的容器](./development/unsaved-changes.zh-CN.md)
- [图表](./development/charts.zh-CN.md)

## 许可证

[AGPL-3.0](../LICENSE) © 2026 MacroBay contributors
