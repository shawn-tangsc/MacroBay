# capability-map（Bot 能力清单）

- 维护者：情报产品能力线（运行时能力目录 `capabilityCatalog.ts` 与本目录同批维护）。
- 为什么是公共的：它回答「谁取什么、从哪个读口取」，是跨能力的运行时能力清单，不专属某一个角色或能力包。
- 被哪些包引用：当前 `market-intelligence` 的「苍鳞 · 素材」角色（`capability-map-skill-v1`），以及 `publish-material`、`publish-playbook` 两本技能文档；后续能力包只写 skill id，由构建期注册表解析到本目录。
- 内容：只有 `SKILL.md` 文本，不含代码。
