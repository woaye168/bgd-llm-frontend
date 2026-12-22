# 开发、发布与恢复

## 本地开发

使用 Node.js 24 和 npm。分别在 `web`、`server` 目录安装锁定依赖。Web 使用 React 19、TypeScript 与 Vite，统计服务使用 Node 原生 TypeScript、HTTP 和 fetch。

```sh
cd web
npm ci
npm test
npm run build
# Linux 首次跑合成浏览器用例时安装 Chromium；Windows 默认使用本机 Chrome
npx playwright install chromium
npm run e2e
cd ../server
npm ci
npm test
```

Web 的 `npm run dev` 可通过 `NEW_API_URL` 连接获准的测试实例；不要注入统计凭据。统计服务的 `npm start` 和 `npm run verify:upstream` 需要[独立的服务端配置](install.md)。验证外观或交互时参考 `web/tests/portal.spec.ts` 的合成响应，不把真实请求记录和浏览器状态提交到仓库。

- 变更接口时核对[权限和取数边界](new-api-contract.md)，尤其是换号、历史缺值、分组变化及请求样本的去重。数据无法证明时展示未知，不用演示数据兜底。
- 依赖变更后核对锁文件、分发许可与[随 Web 发布的第三方声明](../web/public/third-party.txt)。React、React DOM、Scheduler、TanStack Query 和 LobeHub 图标遵循各自授权。品牌商标归原持有人。Node 与 Nginx 基础镜像及其系统组件保留各自许可，不纳入本项目原创许可。

## 发行版本

发布指的是创建可部署制品，不会登录任何生产服务器。文档、截图、CI 和内部工具的变化不需要改运行版本。不要覆盖已发布的标签。

需要出包时，确认两个组件的 `package.json`、锁文件根版本和 `.env.example` 中 `BGD_VERSION` 指向同一版本。npm 版本不带 `v`，Git 标签和镜像标签带 `v`。检查安装示例、升级兼容条件和变更记录；从要交付的提交推送稳定标签：

```sh
# 仅在确定发行时填写新的正式版本
TAG=vX.Y.Z
git tag -a "$TAG" -m "BGD-LLM $TAG"
git push origin "refs/tags/$TAG"
```

[发行工作流](../.github/workflows/release.yml) 负责测试、容器构建与发布。仓库需允许 Actions 写入 GHCR 和 Releases；首次发布另核对两个包的公开可见性。使用分叉仓库时一起检查工作流、Compose 和文档中的镜像所有者。不要给工作流添加 SSH 私钥或站点管理令牌。

发布成功的依据是两个对应标签的镜像及同一 [Release](https://github.com/woaye168/bgd-llm-frontend/releases) 下的七份附件：`compose.yaml`、`bgd-config.example.json`、`default.env.example`、`bgd-llm-{web,server}-linux-amd64.tar.gz` 两包及 `web.sha256`、`server.sha256`。工作流中途失败时核对已推送的镜像及草稿，不把半成品当作生产更新来源。

## 升级与恢复

按[部署指南](install.md)逐站选择明确版本。切换前记录两个运行容器各自的镜像 ID 和标签、配置和入口备份。混用版本时，共享变量不能证明两个容器的实际版本。上游认证或接口发生变化时，先核对普通成员身份、可见模型、日志字段和服务端授权；预检失败则不要切换。

更新失败时按原组合恢复两个服务及相应配置。只需撤回门户时恢复原入口规则，保留原版、网关、回调和长连接；门户不维护业务数据库，不需要回滚 New API 业务数据。
