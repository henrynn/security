# Agent Auth POC

这是一个最小可运行的 POC，用来演示：

1. 用户先登录你们自己的应用（本 POC 中用一个本地假登录代替）。
2. 用户点击“绑定 Microsoft 账号”。
3. 浏览器跳转到 Microsoft 登录与授权页面。
4. 回调后服务端完成 code 换 token，并把绑定状态持久化到本地文件。

## 功能范围

- 本地假登录
- Microsoft OAuth 2.0 Authorization Code Flow
- 支持 PKCE
- 可选的 `client_secret`
- 绑定状态查询
- 解绑
- 本地文件持久化
- PowerShell 本地部署脚本
- Docker 本地容器运行脚本

## 前置条件

需要先在 Microsoft Entra 中创建一个应用注册，否则无法从 Microsoft 身份平台获取 token。微软身份平台签发 token 依赖应用注册这一信任关系。

建议为该应用配置：

1. 支持工作/学校账号和个人 Microsoft 账号。
2. 回调地址包含 `http://localhost:3000/auth/microsoft/callback`
3. 基础委托权限包含 `openid profile email offline_access User.Read`，其中 `offline_access` 用于 refresh token。

如果你使用服务端保管 token 的方式，最稳妥的是配置 Web 平台回调并使用 `client_secret`。如果你要试验纯 PKCE 模式，可以把 `MICROSOFT_CLIENT_SECRET` 留空，但前提仍然是应用已注册。

## 本地运行

1. 复制环境变量模板

```powershell
Copy-Item .env.example .env
```

2. 按实际应用注册信息修改 `.env`

3. 启动

```powershell
./scripts/run-local.ps1
```

4. 浏览器打开 `http://localhost:3000`

## Docker 运行

```powershell
./scripts/run-docker.ps1
```

## 数据持久化

本地数据保存在：

- `./data/poc-db.json`

其中包含：

- 本地演示用户
- Microsoft 账号绑定记录

## 主要文件

- `src/server.mjs`: POC 服务端
- `public/index.html`: 演示页面
- `public/app.js`: 页面逻辑
- `scripts/run-local.ps1`: 本地运行
- `scripts/run-docker.ps1`: Docker 本地运行
- `scripts/setup-env.ps1`: 初始化 `.env`

## 说明

这版 POC 没有接入真正的 Azure RBAC 开通流程；它的目标是打通“本系统登录态 + Microsoft 绑定回调 + token 持久化”这条主链路。正式环境里仍建议把 token cache 放到安全存储，并把 Azure 接入流程拆成单独模块。
