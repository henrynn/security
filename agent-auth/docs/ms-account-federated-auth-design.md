# 内部智能体 Microsoft 账号联合授权设计方案

## 1. 文档信息

- 文档名称：内部智能体 Microsoft 账号联合授权设计方案
- 适用场景：内部智能体产品中，用户在已登录本系统后，通过页面跳转方式绑定 Microsoft 个人账号或工作/学校账号，并在授权后由系统代表用户访问 Microsoft Graph 和可选的 Azure 资源
- 文档状态：设计稿
- 版本：v1.0

## 2. 背景与目标

### 2.1 背景

建设内部智能体平台。当前已有本系统自己的登录态，但需要进一步打通 Microsoft 账号授权能力，以支持如下体验：

1. 用户先登录本系统。
2. 用户点击“绑定 Microsoft 账号”。
3. 页面跳转到 Microsoft 登录与授权页面。
4. 用户完成登录和授权后回跳本系统。
5. 本系统获得该用户在 Microsoft 生态中的受托访问能力，用于后续智能体调用 Microsoft Graph，或在具备条件时访问 Azure 资源。

### 2.2 目标

本方案的目标是：

1. 提供一个页面式、低感知、可扩展的 Microsoft 账号绑定体验。
2. 支持 Microsoft 个人账号和工作/学校账号。
3. 在不将长期敏感凭据暴露给前端的前提下，安全地获取并管理用户授权。
4. 为内部智能体后续访问 Microsoft Graph、M365 数据和部分 Azure 资源提供统一授权底座。

### 2.3 非目标

本方案不覆盖以下内容：

1. 不设计完全绕过 Microsoft 应用注册的实现。该能力在 Microsoft 身份平台中不可行，应用必须先建立注册与信任关系后，平台才能签发 token。
2. 不在本期实现“无用户交互的个人 Microsoft 账号后台长期代操作业”模式。个人 Microsoft 账号更适合交互式 delegated access。
3. 不将“账号绑定”和“Azure 资源权限开通”混为一个流程；两者需要分别设计。

## 3. 约束与关键结论

### 3.1 关键结论

1. “页面跳转绑定 Microsoft 账号”可以实现，推荐标准方案为 OAuth 2.0 Authorization Code Flow，并使用 PKCE。
2. “不使用应用注册”不可实现。无论是 SPA 还是服务端应用，只要要从 Microsoft 身份平台获取 token，都必须有应用标识和对应注册。
3. “已绑定 Microsoft 账号”不等于“自动拥有 Azure 权限”。Azure 资源访问权限取决于目标租户中的身份映射和 Azure RBAC 授权。
4. 对个人 Microsoft 账号，如果需要访问某个企业 Azure 租户中的资源，正确路径应为：先完成 Microsoft 身份授权，再通过 Entra B2B/Guest 或等效外部身份接入方式进入目标租户，并单独分配 RBAC。

### 3.2 设计原则

1. 前端只负责发起授权和呈现结果，不直接保存长期 token。
2. 所有 token 交换、缓存和刷新在服务端统一完成。
3. 所有下游访问都以“最小权限”原则设计，按能力逐步增量申请 scope。
4. 将“身份绑定”“Microsoft 数据访问”“Azure 资源访问”拆分为独立能力层。
5. 用户体验应尽量做到一次绑定、多次复用、按需增量授权。

## 4. 总体架构

## 4.1 架构概览

```mermaid
flowchart LR
    U[用户浏览器] --> FE[前端应用]
    FE --> API[业务后端 API]
    API --> BIND[Microsoft Binding Service]
    BIND --> ENTRA[Microsoft Identity Platform]
    API --> VAULT[Token Broker / Token Vault]
    API --> LINKDB[(External Identity Link DB)]
    API --> ACCESS[Tenant Access Manager]

    VAULT --> GRAPH[Microsoft Graph Connector]
    VAULT --> AZ[Azure Connector]

    GRAPH --> MG[Microsoft Graph]
    AZ --> ARM[Azure Resource Manager / Azure APIs]
    ACCESS --> TENANT[目标 Entra Tenant]
```

## 4.2 模块职责

### 4.2.1 前端应用

职责：

1. 展示“绑定 Microsoft 账号”入口。
2. 发起授权跳转。
3. 展示绑定结果、授权状态、失效状态和重试入口。

前端不负责：

1. 存储 refresh token。
2. 直接调用 Microsoft Graph 高价值接口。
3. 处理复杂的 token 生命周期。

### 4.2.2 业务后端 API

职责：

1. 作为前端的统一业务入口。
2. 根据用户请求判断是否已绑定 Microsoft 身份。
3. 调用 Binding Service 发起授权、完成回调收口。
4. 调用 Token Broker 代表用户访问下游服务。

### 4.2.3 Microsoft Binding Service

职责：

1. 构造 OAuth/OIDC 授权请求。
2. 处理 `/authorize` 回跳的 callback。
3. 完成 authorization code 换 token。
4. 校验 `state`、`nonce`、租户与账号信息。
5. 将 Microsoft 身份与本系统用户建立绑定关系。

### 4.2.4 Token Broker / Token Vault

职责：

1. 安全保存 token cache。
2. 管理 access token / refresh token 生命周期。
3. 统一执行 token 刷新。
4. 对业务系统隐藏 MSAL 和底层协议细节。
5. 按资源目标获取 Graph token 或 Azure token。

### 4.2.5 Microsoft Graph Connector

职责：

1. 封装 Graph 访问逻辑。
2. 将智能体能力所需的 M365 数据访问能力标准化。
3. 对不同 scope 的能力进行路由和鉴权。

### 4.2.6 Azure Connector

职责：

1. 封装对 Azure Resource Manager 或其他 Azure API 的调用。
2. 基于用户委托身份访问 Azure 资源。
3. 对 RBAC 不足、租户不匹配、未入租户等错误进行归一化处理。

### 4.2.7 Tenant Access Manager

职责：

1. 检查用户是否已进入目标 Entra 租户。
2. 在需要时驱动 B2B Guest 邀请或接入流程。
3. 驱动目标租户管理员执行 Azure RBAC 分配。
4. 维护“用户与租户/订阅/资源范围”的授权映射状态。

## 5. 身份与权限模型

### 5.1 分层模型

本方案将权限模型分为三层：

1. 本系统身份层：用户已登录本系统。
2. Microsoft 委托授权层：用户已同意本系统以其身份访问 Microsoft 资源。
3. Azure 资源授权层：用户已在目标租户中具备对应 Azure RBAC 权限。

只有第一层和第二层同时成立时，系统才能访问 Microsoft Graph。

只有三层全部成立时，系统才能安全访问目标 Azure 资源。

### 5.2 账号类型支持

建议应用注册支持：

1. 工作/学校账号。
2. Microsoft 个人账号。

对应实现上，应用应配置为同时支持组织目录和个人 Microsoft 账号。

### 5.3 推荐的最小初始权限

首期建议仅申请如下基础 scope：

1. `openid`
2. `profile`
3. `email`
4. `offline_access`
5. `User.Read`

其中 `offline_access` 用于换取 refresh token，以支持后续静默续期。

后续业务功能如读取邮件、日历、文件、Teams 数据，应采用增量授权。

## 6. 核心流程设计

### 6.1 流程 A：绑定 Microsoft 账号

```mermaid
sequenceDiagram
    participant User as 用户
    participant FE as 前端
    participant API as 业务后端
    participant Bind as Binding Service
    participant Entra as Microsoft Identity Platform
    participant Vault as Token Broker
    participant DB as Link DB

    User->>FE: 点击“绑定 Microsoft 账号”
    FE->>API: POST /auth/microsoft/bind/start
    API->>Bind: 创建授权请求
    Bind-->>FE: authorizeUrl + state
    FE->>Entra: 浏览器跳转到 Microsoft 登录页
    Entra-->>User: 登录 + 同意页
    User->>Entra: 完成登录与授权
    Entra->>Bind: 回调 authorization code
    Bind->>Entra: 使用 code 换 token
    Entra-->>Bind: id token / access token / refresh token
    Bind->>DB: 写入绑定关系
    Bind->>Vault: 写入 token cache
    Bind-->>FE: 302 跳回绑定完成页
```

关键控制点：

1. `state` 必须与发起请求时的登录态、会话态或一次性绑定事务关联。
2. `nonce` 应用于防止 OIDC 重放。
3. 回调完成后需校验 `tid`、`oid`、`sub`、`iss` 等核心字段。
4. 若当前本系统用户已绑定其他 Microsoft 账号，应根据策略决定是否允许替换绑定。

### 6.2 流程 B：智能体访问 Microsoft Graph

```mermaid
sequenceDiagram
    participant Agent as 智能体服务
    participant API as 业务后端
    participant Vault as Token Broker
    participant Graph as Graph Connector
    participant MG as Microsoft Graph

    Agent->>API: 请求读取用户 Microsoft 数据
    API->>Vault: 获取用户 Graph access token
    alt access token 有效
        Vault-->>API: 返回 token
    else access token 过期
        Vault->>Vault: 使用 refresh token 刷新
        Vault-->>API: 返回新 token
    end
    API->>Graph: 发起标准化 Graph 调用
    Graph->>MG: 调用 Graph API
    MG-->>Graph: 返回数据
    Graph-->>API: 返回标准化结果
    API-->>Agent: 返回业务数据
```

### 6.3 流程 C：访问 Azure 资源

```mermaid
sequenceDiagram
    participant User as 用户
    participant API as 业务后端
    participant Access as Tenant Access Manager
    participant Tenant as 目标 Entra Tenant
    participant RBAC as Azure RBAC
    participant Vault as Token Broker
    participant Azure as Azure Connector

    User->>API: 连接目标 Azure 租户/订阅
    API->>Access: 检查入租户与资源权限状态
    alt 用户未进入目标租户
        Access->>Tenant: 触发外部用户接入/B2B 邀请
        Tenant-->>User: 完成邀请接收
    end
    alt 用户无资源权限
        Access->>RBAC: 执行最小权限授权流程
    end
    API->>Vault: 获取 Azure 访问 token
    Vault->>Azure: 调用 Azure APIs
    Azure-->>API: 返回 Azure 数据
```

说明：

1. Microsoft 账号绑定成功后，仍可能没有 Azure 访问权限。
2. Azure 权限取决于目标租户对该用户的接纳方式和 Azure RBAC 角色分配。

## 7. 推荐的接口设计

以下为建议的内部 API 草案。

### 7.1 发起绑定

`POST /api/v1/auth/microsoft/bind/start`

请求体：

```json
{
  "returnUrl": "/settings/integrations/microsoft",
  "requestedScopes": [
    "openid",
    "profile",
    "email",
    "offline_access",
    "User.Read"
  ]
}
```

响应体：

```json
{
  "bindRequestId": "br_123",
  "authorizeUrl": "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?...",
  "expiresIn": 600
}
```

### 7.2 授权回调

`GET /api/v1/auth/microsoft/callback`

查询参数：

1. `code`
2. `state`
3. `error`
4. `error_description`

处理结果：

1. 绑定成功则跳转到 `returnUrl?bindStatus=success`
2. 用户取消则跳转到 `returnUrl?bindStatus=cancelled`
3. 授权失败则跳转到 `returnUrl?bindStatus=failed`

### 7.3 查询绑定状态

`GET /api/v1/auth/microsoft/bind/status`

响应示例：

```json
{
  "bound": true,
  "provider": "microsoft",
  "displayName": "user@outlook.com",
  "tenantId": "xxxx-xxxx",
  "scopes": [
    "User.Read"
  ],
  "tokenHealth": "healthy",
  "boundAt": "2026-04-21T09:00:00Z"
}
```

### 7.4 解绑

`POST /api/v1/auth/microsoft/unbind`

说明：

1. 删除本系统中的绑定关系。
2. 删除本地 token cache。
3. 不等价于撤销用户已在 Microsoft 侧做出的 consent，若需要彻底撤销，应引导用户进入 Microsoft 侧管理页面。

### 7.5 申请 Azure 连接

`POST /api/v1/azure/access/request`

请求体：

```json
{
  "targetTenantId": "xxxx-xxxx",
  "subscriptionId": "yyyy-yyyy",
  "requestedRole": "Reader",
  "scope": "/subscriptions/yyyy-yyyy"
}
```

## 8. 数据模型设计

### 8.1 ExternalIdentityLink

建议表：`external_identity_link`

字段建议：

| 字段 | 类型 | 说明 |
|---|---|---|
| id | string | 主键 |
| internal_user_id | string | 本系统用户 ID |
| provider | string | 固定为 `microsoft` |
| home_account_id | string | MSAL 账户标识 |
| tenant_id | string | Microsoft `tid` |
| object_id | string | Microsoft `oid`，组织账号优先使用 |
| subject | string | OIDC `sub` |
| login_hint | string | 展示用途，可存邮箱或账号提示 |
| account_type | string | `msa` / `aad` |
| consented_scopes | json | 已授权 scope 集合 |
| status | string | `active` / `revoked` / `reauth_required` |
| bound_at | datetime | 绑定时间 |
| updated_at | datetime | 更新时间 |

约束建议：

1. 一个 `internal_user_id + provider` 仅允许一个 active 绑定。
2. 一个 Microsoft 外部身份是否允许绑定多个内部账号，需要按业务规则决定。默认不建议允许。

### 8.2 Token Cache Store

建议表：`external_token_cache`

字段建议：

| 字段 | 类型 | 说明 |
|---|---|---|
| id | string | 主键 |
| link_id | string | 关联外部身份绑定 |
| cache_blob | encrypted blob | MSAL token cache |
| key_version | string | 加密密钥版本 |
| last_refresh_at | datetime | 上次刷新时间 |
| expires_hint_at | datetime | 预估过期时间 |
| status | string | `healthy` / `expired` / `invalid_grant` |

说明：

1. 建议使用平台 KMS 或密钥管理服务加密。
2. 不建议自行拆字段保存 refresh token 明文。

### 8.3 AzureAccessGrant

建议表：`azure_access_grant`

字段建议：

| 字段 | 类型 | 说明 |
|---|---|---|
| id | string | 主键 |
| internal_user_id | string | 本系统用户 ID |
| target_tenant_id | string | 目标租户 |
| subscription_id | string | 目标订阅 |
| scope | string | RBAC 授权范围 |
| expected_role | string | 期望角色 |
| onboarding_status | string | `pending_invite` / `pending_rbac` / `ready` / `failed` |
| last_checked_at | datetime | 最近检查时间 |

## 9. 安全设计

### 9.1 协议安全

1. 使用 Authorization Code Flow。
2. 使用 PKCE 防止 code interception。
3. 必须校验 `state` 与 `nonce`。
4. 仅允许白名单 redirect URI。

### 9.2 凭据安全

1. refresh token 与 token cache 仅保存在服务端。
2. token cache 采用静态加密与访问审计。
3. 业务日志中不得打印 authorization code、access token、refresh token。
4. 前端 session 与绑定事务需绑定，避免登录态串号。

### 9.3 权限安全

1. 默认仅申请低风险 delegated permissions。
2. 按能力逐步增量申请 scope，避免首屏大范围授权。
3. Azure 访问采用最小 RBAC，按订阅、资源组或资源级别授权。

### 9.4 风险控制

重点异常场景：

1. 用户取消同意。
2. 用户切换了错误的 Microsoft 账号。
3. token 因密码变更、租户策略或 Conditional Access 失效。
4. 用户已绑定，但未进入目标 Azure 租户。
5. 用户已进入租户，但无 RBAC 权限。

系统应对：

1. 将异常归一化为明确的前端可展示状态。
2. 对需要重新授权的情况标记 `reauth_required`。
3. 对 Azure 权限不足提供明确的租户管理员操作引导。

## 10. 按绑定用户逐个分配 Azure RBAC 的设计

### 10.1 设计目标

在绑定方案中，系统需要支持如下能力：

1. 每个已登录的内部用户可以绑定自己的 Microsoft 身份。
2. 每个绑定用户可以单独申请或获得不同的 Azure 资源权限。
3. Azure 权限可以细化到用户级别，而不是只能由平台统一持有。

本节的设计目标是：

1. 支持“按内部登录 ID 单独授权”的产品能力。
2. 保持与 Azure RBAC 原生授权模型一致。
3. 明确内部用户标识与 Azure 实际授权主体之间的映射关系。

### 10.2 核心结论

内部登录 ID 可以作为产品层的授权归属主键，但不能直接作为 Azure RBAC 的赋权对象。

Azure RBAC 最终只能赋给目标租户中可识别的安全主体，例如：

1. `User`
2. `Group`
3. `Service Principal`
4. `Managed Identity`

因此，“按绑定用户逐个分配 Azure RBAC”的正确实现应为：

1. 内部登录用户绑定 Microsoft 身份。
2. 系统将该绑定身份映射到目标租户中的实际 Entra 主体。
3. Azure RBAC 最终赋给该 Entra 主体，而不是赋给内部系统自己的用户 ID。

### 10.3 架构补充

```mermaid
flowchart LR
    IU[内部登录用户]
    LINK[Microsoft 绑定关系]
    EID[目标租户中的 Entra 主体]
    GRANT[Azure RBAC 授权记录]
    ARM[Azure Resource Manager]

    IU --> LINK
    LINK --> EID
    EID --> GRANT
    GRANT --> ARM
```

该模型表达的是一条明确映射链：

1. 内部用户是产品语义中的使用者。
2. 绑定关系确定这个用户对应哪个 Microsoft 身份。
3. 目标租户中的 Entra 主体是 Azure 认可的实际 RBAC 主体。
4. Azure 角色分配最终落在该主体上。

### 10.4 主体映射规则

推荐的主体映射规则如下：

1. 一个内部用户在一个目标租户内，最多映射到一个当前有效的 Entra 主体。
2. 一个 Entra 主体可以对应多个 Azure 角色分配记录，但应按 scope 拆分。
3. 若绑定的是个人 Microsoft 账号，则必须先通过外部用户接入方式进入目标租户，再形成可赋权的 guest 用户对象。
4. 若绑定的是组织账号，且其本身已属于目标租户或具备可识别主体，则可以直接复用现有主体。

### 10.5 推荐数据模型

在现有设计基础上，新增两张表。

#### 10.5.1 EntraPrincipalBinding

建议表：`entra_principal_binding`

字段建议：

| 字段 | 类型 | 说明 |
|---|---|---|
| id | string | 主键 |
| internal_user_id | string | 本系统用户 ID |
| external_identity_link_id | string | 关联 Microsoft 绑定关系 |
| target_tenant_id | string | 目标 Azure / Entra 租户 ID |
| principal_object_id | string | 目标租户中的 Entra 对象 ID |
| principal_type | string | `user` / `group` / `service_principal` / `managed_identity` |
| principal_display_name | string | 展示用途 |
| principal_user_type | string | `member` / `guest` / `n/a` |
| source_mode | string | `direct` / `b2b_invited` / `group_mapped` |
| status | string | `pending` / `active` / `disabled` / `not_found` |
| created_at | datetime | 创建时间 |
| updated_at | datetime | 更新时间 |

说明：

1. 这张表负责把“内部登录用户”与“目标租户里真正可赋 Azure RBAC 的主体”关联起来。
2. 若未来要支持按组赋权，`principal_type` 可以为 `group`。

#### 10.5.2 AzureRbacAssignmentRecord

建议表：`azure_rbac_assignment_record`

字段建议：

| 字段 | 类型 | 说明 |
|---|---|---|
| id | string | 主键 |
| internal_user_id | string | 本系统用户 ID |
| principal_binding_id | string | 关联 Entra 主体映射 |
| target_tenant_id | string | 目标租户 ID |
| subscription_id | string | 目标订阅 ID |
| scope | string | RBAC 范围，如订阅/资源组/资源 |
| role_definition_name | string | 角色名称，如 `Reader` |
| role_definition_id | string | Azure 角色定义 ID |
| assignment_object_id | string | Azure 角色分配对象 ID |
| assignment_mode | string | `direct_user` / `group_inherited` |
| status | string | `pending` / `active` / `revoked` / `failed` |
| assigned_by | string | 操作人或系统标识 |
| assigned_at | datetime | 授权时间 |
| revoked_at | datetime | 撤销时间 |
| last_checked_at | datetime | 最近校验时间 |

说明：

1. 这张表用于记录产品层视角下的用户授权事实。
2. 即使底层 Azure 已有角色分配，也建议在产品数据库中保存业务对账记录。

### 10.6 流程设计

#### 10.6.1 单用户逐个授权流程

```mermaid
sequenceDiagram
    participant U as 用户
    participant APP as 你们应用
    participant ACCESS as Tenant Access Manager
    participant ENTRA as 目标 Entra 租户
    participant MAP as Principal Binding Service
    participant RBAC as Azure RBAC
    participant DB as 授权记录库

    U->>APP: 申请访问某个 Azure 订阅/资源
    APP->>ACCESS: 检查绑定状态与租户接入状态
    alt 未在目标租户中存在主体
        ACCESS->>ENTRA: 发起 B2B 邀请或主体接入流程
        ENTRA-->>U: 完成邀请接受
    end
    ACCESS->>MAP: 查询或创建 Entra 主体映射
    MAP-->>ACCESS: 返回 principal_object_id
    ACCESS->>RBAC: 对该主体执行角色分配
    RBAC-->>ACCESS: 返回角色分配结果
    ACCESS->>DB: 写入 principal binding 和 RBAC 记录
    ACCESS-->>APP: 返回开通成功
```

#### 10.6.2 Azure 调用时的权限解析流程

```mermaid
sequenceDiagram
    participant Agent as 智能体/业务服务
    participant API as 业务后端
    participant DB as 授权记录库
    participant Vault as Token Broker
    participant Azure as Azure Connector

    Agent->>API: 以内部用户身份请求 Azure 数据
    API->>DB: 查询 internal_user_id 对应的有效 RBAC 记录
    DB-->>API: 返回 principal binding 和角色范围
    API->>Vault: 代表该绑定用户获取 Azure token
    Vault-->>API: 返回用户委托 token
    API->>Azure: 调用目标资源
    Azure-->>API: 返回结果或权限错误
```

### 10.7 赋权策略建议

#### 10.7.1 优先顺序

推荐按如下优先级设计赋权策略：

1. 先支持“逐用户直接赋权”
2. 用户数量增大后，再补“按组赋权”
3. 平台级自动化能力再单独使用 `service principal` 或 `managed identity`

#### 10.7.2 为什么先做逐用户赋权

原因：

1. 产品语义最直观，便于验证需求。
2. 绑定关系与权限关系一一对应，便于审计。
3. 对 PoC 和首期上线最容易解释和验收。

#### 10.7.3 何时考虑按组赋权

当满足以下条件时，建议引入按组赋权：

1. 同类用户的授权范围和角色高度一致。
2. 用户规模扩大，逐人分配运维成本过高。
3. 需要让租户管理员通过 Entra 组统一管理准入。

### 10.8 校验与对账机制

建议系统定期执行授权对账任务，至少覆盖：

1. 数据库中的 `principal_object_id` 是否仍存在。
2. 记录中的 Azure 角色分配是否仍有效。
3. 绑定用户的 token 是否仍可正常获取。
4. 用户是否已被移出目标租户或其 guest 状态已失效。

若发现异常，建议：

1. 将授权记录标记为 `invalid` 或 `reauth_required`
2. 在前端提示用户重新接入或联系管理员
3. 对高风险权限变更记录审计日志

### 10.9 前端展示建议

对于每个已绑定用户，建议在产品页面展示以下状态：

1. 当前绑定的 Microsoft 账号
2. 当前连接的 Azure 租户
3. 当前映射到的 Entra 主体类型和名称
4. 已开通的角色及范围
5. 待审批、待接入、待授权、已失效等状态

### 10.10 验收标准

新增以下 Azure RBAC 逐用户能力验收项：

1. 系统可以基于内部用户查到唯一的有效 Entra 主体映射。
2. 系统可以为不同内部用户写入不同的 Azure RBAC 分配记录。
3. 两个内部用户即使访问同一 Azure 订阅，也可以拥有不同角色和不同 scope。
4. 当目标主体不存在或权限被撤销时，系统可以准确识别并反馈状态。

## 11. 用户体验设计建议

### 11.1 首次绑定

建议 UI 文案：

1. 按钮：`绑定 Microsoft 账号`
2. 提示：`绑定后可授权智能体访问你的 Microsoft 工作数据`

### 11.2 二次授权

当用户首次仅授权基础权限，后续新增邮件、文件、日历等能力时，建议采用增量授权：

1. 在用户触发相关功能时再提示授权。
2. 在授权页前先告知将新增读取哪些数据。

### 11.3 Azure 连接

建议单独设计为“连接 Azure 租户/订阅”流程，不要把它和基础 Microsoft 账号绑定合并在一个按钮后面。原因如下：

1. 两者权限含义不同。
2. 失败原因不同。
3. 审批和管理员参与方式不同。

## 12. 推荐实施路径

### 阶段 1：最小可用版本

目标：

1. 完成 Microsoft 账号绑定。
2. 支持最小基础 scope。
3. 打通 Graph `User.Read`。

交付项：

1. App Registration 配置完成。
2. 绑定按钮与回调页完成。
3. Binding Service 与 Token Broker 完成。
4. `external_identity_link` 与 token cache 持久化完成。

### 阶段 2：智能体读取 M365 数据

目标：

1. 基于增量授权接入邮件、日历、文件等能力。
2. 统一 Graph Connector。

交付项：

1. 能力与 scope 对照表。
2. token 失效与重授权机制。
3. 智能体调用 Graph 的标准 SDK 层。

### 阶段 3：Azure 资源访问

目标：

1. 支持连接目标租户。
2. 支持用户进入租户与 RBAC 开通。
3. 支持最小 Azure 资源读取。

交付项：

1. Tenant Access Manager。
2. Azure 连接申请流程。
3. Azure Connector。

## 13. 方案取舍与决策记录

### 13.1 为什么不能做成“无应用注册”

因为 Microsoft 身份平台签发 token 的前提是应用已在平台中建立信任关系。应用注册不是“后台管理偏好”，而是协议中的基础身份对象。

### 13.2 为什么不建议前端直接长期持有 token

原因：

1. refresh token 泄露风险高。
2. 难以做统一审计和失效控制。
3. 不利于多能力、多资源目标的授权编排。

### 13.3 为什么要把 Azure 授权拆开

因为 Microsoft 登录得到的是身份与同意，Azure 资源访问得到的是 RBAC 权限，两者在平台模型上是独立的。

## 14. 开发清单

### 14.1 配置项

1. `MICROSOFT_CLIENT_ID`
2. `MICROSOFT_TENANT_MODE=common`
3. `MICROSOFT_REDIRECT_URI`
4. `MICROSOFT_POST_LOGOUT_REDIRECT_URI`
5. `MICROSOFT_BASE_SCOPES`
6. `TOKEN_CACHE_KMS_KEY_ID`

### 14.2 服务端待开发能力

1. 绑定请求创建接口
2. OAuth callback 处理器
3. token cache 持久化与刷新
4. Microsoft 身份绑定状态查询
5. 解绑接口
6. Graph Connector
7. Azure Access Manager

### 14.3 前端待开发能力

1. 绑定入口与状态页
2. 绑定结果展示
3. 重授权提示
4. Azure 连接页

## 15. 验收标准

### 15.1 绑定成功标准

1. 用户点击按钮后能正确跳转到 Microsoft 登录页。
2. 用户登录并同意后能回跳本系统。
3. 本系统能正确识别 Microsoft 账号并建立绑定。
4. 本系统能代表用户成功调用 `User.Read`。

### 15.2 安全标准

1. 前端不落地 refresh token。
2. 回调中的 `state`、`nonce` 均有校验。
3. token cache 加密存储。
4. 日志无敏感 token 泄露。

### 15.3 Azure 能力标准

1. 对未入目标租户的用户，系统能明确提示接入流程。
2. 对无 RBAC 权限的用户，系统能明确提示缺失角色与目标范围。
3. 对权限已就绪的用户，系统能成功访问指定 Azure 资源。

## 16. 附录：建议的能力分层

| 能力 | 推荐资源 | 推荐授权方式 | 是否需要额外管理员参与 |
|---|---|---|---|
| 读取当前用户基本资料 | Microsoft Graph | Delegated | 否 |
| 读取邮件/日历/文件 | Microsoft Graph | Delegated | 视权限范围而定 |
| 访问组织目录高级数据 | Microsoft Graph | Delegated / Application | 通常需要 |
| 访问 Azure 订阅资源 | Azure APIs | Delegated + Azure RBAC | 是 |

## 17. 最终建议

最终推荐采用如下落地策略：

1. 接受“必须使用 App Registration”这一平台前提。
2. 对外实现为“页面跳转式绑定”，满足无缝体验诉求。
3. 以服务端 Token Broker 作为所有 Microsoft 能力访问的统一底座。
4. 将“基础 Microsoft 绑定”与“Azure 权限开通”拆成两个产品流程。
5. 先从低风险 delegated permissions 启动，再逐步扩展到更复杂能力。

该方案能够兼顾用户体验、安全性、平台合规性和后续智能体能力扩展。
