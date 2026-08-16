# deepseek-harness-plugin-hub

> 原包名 `dsh-plugin-settings-hub`（DeepSeek Harness 插件设置中心）

dsh（DeepSeek Harness）client UI 插件：**侧边栏底部三个入口 + 浮层面板**，集中管理自建插件的设置、技能与 MCP 服务器。

![插件设置中心截图](docs/screenshot.png)

## 入口与面板

入口位于 Web 侧边栏底部 action 区（`sidebar.footer.action` slot），与官方 cordis 卡片入口同排。三个入口各打开一个左下浮层面板（同时只开一个）：

| 入口 | 面板内容 | 数据来源 |
| --- | --- | --- |
| ⚙ 插件设置 | 所有注册了 settings namespace 的插件（如 `dsh-codex-bridge`）各一张卡片，schema 驱动表单：string / number / boolean / enum / string-array 可编辑，secret 字段脱敏输入，「保存」逐字段写回（`settings.mutate`，带 revision 乐观锁），「恢复默认」清空用户层（`settings.replace {}`） | 本插件 host 端点（host 侧 `settings` 服务直读直写，见「已知限制」） |
| ✦ 技能 | 技能目录列表：名称、描述、来源（项目/用户/内置…）、模型可调用 / 仅用户调用、路径。只读（dsh 技能注册表无启停 API） | 本插件 host 端点（扫描 `~/.dsh/skills` 与项目 `.dsh/skills` 下的 `SKILL.md`） |
| ⬡ MCP | `cordis.yml` 中全部 `dsh-mcp-client` 实例：serverName、transport、启动命令/URL、运行状态（运行中/失败/已停用…），可一键 启用/停用（写回 loader entry 并持久化） | 本插件 host 端点（cordis loader entries） |

修改设置即时生效（namespace 声明 `applies: "restart"` 的会标注「重启后生效」）。

## 结构

```
package.json        # name: dsh-plugin-settings-hub，exports["./client"]，dsh.client 声明
cordis.patch.yml    # bundle patch：一行插件记录
src/index.js        # host 侧：webServer 上注册 /dsh-settings-hub/state、/mcp/toggle、/settings/mutate、/settings/replace
src/client.js       # client 侧：ModuleLoader bundle，footer 三入口 + 三面板
scripts/install.sh  # 幂等安装进 dsh profile
test/smoke.test.js  # host 端点行为 + client 语法冒烟
```

零第三方运行时依赖（React 由 dsh client 运行时提供）。

## 为什么不走官方 settings RPC

官方 `settings.describe` wire 协议在 `dsh-host-apiproxy` 里有一张**硬编码白名单**（`WEB_SETTINGS_NAMESPACES` + 模型 provider + 少量产品 namespace），第三方插件的 namespace 一律答 `settings-not-exposed`（官方注释称「把暴露声明移到 `settings.register()`」是 deferred work）。因此本插件的设置数据走自己的 host 端点：host 侧直接调 `settings` 服务的 `describe({redactSecrets:true})` / `mutate` / `replace`——与官方 RPC 同一条写路径，owner 侧 `scope.watch` 热应用照常触发。

## 安装

```sh
bash scripts/install.sh          # 默认装入 web profile，可用 DSH_PROFILE 覆盖
# 等价于：
dsh plugin --profile web add file:/path/to/插件设置中心
# 并在 ~/.dsh/profiles/web/package.json 的 dsh.profile.bundles 中追加 "dsh-plugin-settings-hub"
```

重启 dsh（`dsh --profile web`）后生效。

## 安全边界

- host 端点只响应 loopback Host（localhost / 127.0.0.1 / ::1）。
- 不写任何 CORS 头，跨源页面无法读取响应。
- MCP 启停（POST）额外要求自定义头 `x-dsh-settings-hub: 1`，跨源表单无法伪造。

## 已知限制

- 技能面板只读：官方 `skill.list` wire 协议与技能注册表均无启用/禁用接口。
- 设置表单按 schema 渲染 string / number / boolean / enum / string 数组；嵌套 object / dict 等复杂类型显示「暂不支持在面板中编辑」。
- 插件设置面板列出的是**全部**已注册 settings namespace（含官方 namespace），不做自建/官方区分。
- 本插件的 host 端点面向本机 loopback 暴露全部 settings namespace（官方 RPC 白名单之外的也能读写），请勿把 webServer 绑到非 loopback 地址后暴露在不可信网络中。
- 浏览器端视觉验证依赖 web profile 运行时；无浏览器环境时仅能验证 host 端点与构建/加载链路。
