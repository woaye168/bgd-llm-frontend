<p align="center"><img src="web/public/bgd.svg" width="76" alt="BGD"></p>
<h1 align="center">BGD-LLM</h1>
<p align="center">给小团队使用的 New API 成员控制台</p>
<p align="center">
  <a href="https://github.com/woaye168/bgd-llm-frontend/releases/latest"><img alt="最新发行版" src="https://img.shields.io/github/v/release/woaye168/bgd-llm-frontend?color=2866ce"></a>
  <a href="https://github.com/woaye168/bgd-llm-frontend/actions/workflows/release.yml"><img alt="测试与构建" src="https://github.com/woaye168/bgd-llm-frontend/actions/workflows/release.yml/badge.svg?branch=main"></a>
  <a href="docs/install.md"><img alt="Docker Compose" src="https://img.shields.io/badge/Docker-Compose-176ce5?logo=docker&logoColor=white"></a>
  <a href="LICENSE"><img alt="MITNC-1.0" src="https://img.shields.io/badge/license-MITNC--1.0-555"></a>
</p>
<p align="center"><a href="docs/install.md"><strong>安装与更新</strong></a> · <a href="https://github.com/woaye168/bgd-llm-frontend/releases/latest">下载离线包</a> · <a href="docs/verification.md">指标说明</a> · <a href="docs/delivery-plan.md">参与维护</a></p>

![个人概览：查看用量趋势、排行及请求记录](docs/screenshots/overview.png)

BGD-LLM 让成员在一个页面查清楚用量来自哪把密钥、哪个模型、哪次请求。它使用现有的 [New API](https://github.com/QuantumNous/new-api) 账号，不接管推理流量，也不另建管理后台。

| 页面 | 可以做什么 |
| --- | --- |
| 个人概览 | 按日期、模型或密钥查看趋势和请求明细，区分套餐与钱包扣减，查看全年活动日历。 |
| 模型目录 | 查询可用模型、接入协议、团队排行和近期请求结果。每个色块代表一次请求，最多 50 条；灰色表示结果不明。 |
| 密钥管理 | 创建、编辑、停用或删除本人密钥，按授权范围选择分组与模型，从密钥跳转到用量记录。 |

## 界面预览

以下截图由正式 Web 构建和合成数据生成。点击图片可查看原图。

![模型目录与所选日期内的近期请求](docs/screenshots/models.png)

<details>
<summary>首页与登录</summary>

![首页](docs/screenshots/home.png)
![登录](docs/screenshots/login.png)

</details>
<details>
<summary>套餐、单次请求与全年日历</summary>

![套餐详情](docs/screenshots/subscription.png)
![单次请求详情](docs/screenshots/request.png)
![全年日历](docs/screenshots/calendar.png)

</details>
<details>
<summary>团队排行、密钥列表与创建</summary>

![团队成员与模型分布](docs/screenshots/member.png)
![本人密钥](docs/screenshots/keys.png)
![创建密钥](docs/screenshots/create-key.png)

</details>
<details>
<summary>暗色与移动端</summary>

![暗色概览](docs/screenshots/overview-dark.png)
![暗色模型页](docs/screenshots/models-dark.png)
<p><img src="docs/screenshots/mobile-overview.png" alt="手机概览" width="32%"> <img src="docs/screenshots/mobile-models.png" alt="手机模型" width="32%"> <img src="docs/screenshots/mobile-keys.png" alt="手机密钥" width="32%"></p>

</details>

## 是否适合你的团队？

- 已有一个可用的 New API 实例。适配基线为 `v1.0.0-rc.53`，其他版本先核对[接口契约](docs/new-api-contract.md)。
- 有两个 HTTPS 域名：新版门户和原版控制台各自登录。账号、计费、模型和调用记录仍由同一实例管理。
- 团队同意登录成员查看其可见模型的团队排行和聚合数据，包含昵称与掩码账号。**不适合开放注册或需要组织间隔离的站点。**
- 能为服务端提供独立统计账号及 `user:read`、`log:read` 授权。不要使用 Root 凭据或把服务令牌放进 Web 配置。

## 快速安装

准备 Linux amd64、Docker 与 Compose 插件。可从 [Release](https://github.com/woaye168/bgd-llm-frontend/releases/latest) 下载部署附件，也可以检出稳定标签：

```sh
git clone --depth 1 --branch v1.1.1 https://github.com/woaye168/bgd-llm-frontend.git || exit 1
mkdir -m 700 bgd-llm && cd bgd-llm || exit 1
cp ../bgd-llm-frontend/compose.yaml .
cp ../bgd-llm-frontend/.env.example .env
cp ../bgd-llm-frontend/bgd-config.example.json bgd-config.json
mkdir -m 700 secrets
```

按[部署指南](docs/install.md#config)填写服务端环境和公开站点地址，安全挂载 `secrets/team_token`，确认容器用户可读。使用发行附件时，环境模板名为 `default.env.example`。配置完毕后：

```sh
# 在线方式；离线安装见部署指南
docker compose pull && \
  docker compose run --rm --no-deps -T stats node src/main.ts --verify-upstream && \
  docker compose up -d --wait
```

**预检失败不要启动或切换入口。** 默认仅在 `127.0.0.1:8088` 提供站点。入口代理只将 `/`、`/bgd-config.json`、`/bgd.svg`、`/bgd-assets/`、`/bgd-api/` 交给 Web；官方 `/api/`、推理路径和回调保持原样。宝塔、Nginx、权限排障与回退请见[完整安装说明](docs/install.md)。

## 工程与许可

React 19 + TypeScript + Vite 提供页面，Node.js 24 统计服务按当前成员权限裁剪团队数据。两个容器均不直连业务库。详见[架构](docs/architecture.md)、[开发与发布](docs/delivery-plan.md)。镜像：[Web](https://github.com/woaye168/bgd-llm-frontend/pkgs/container/bgd-llm-web) · [统计服务](https://github.com/woaye168/bgd-llm-frontend/pkgs/container/bgd-llm-server)。

Copyright (c) 2026 BGD。原创部分采用 [MIT + NO CLAUDE（MITNC-1.0）](LICENSE)，标识 `LicenseRef-MITNC-1.0`。这是有特定主体限制的源码可用许可，不是标准 MIT，也不是非商业许可。

感谢 New API、React、TanStack Query 和 LobeHub。项目通过 HTTP 对接独立部署的 [New API（AGPLv3）](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.53/LICENSE)。[第三方组件及图标声明](web/public/third-party.txt)单独保留，商标归原权利人所有。
