# 内部智能体认证模式对比

## 1. 文档目的

本文对比两种常见的 Microsoft 身份接入模式，用于帮助团队在内部智能体场景下进行方案选型：

1. 先登录本系统，再绑定 Microsoft 账号
2. 直接使用 Microsoft 登录本系统

本文重点说明两种模式的：

1. 架构边界
2. 身份模型
3. 核心流程
4. 优缺点
5. 适用场景

## 2. 先说结论

如果团队已经有成熟的内部账号体系，而当前诉求主要是“在现有系统中补充 Microsoft Graph / Azure 授权能力”，推荐采用：

- `先登录本系统，再绑定 Microsoft 账号`

如果团队准备把 Microsoft 身份作为产品主登录方式，或者新系统从一开始就打算以 Microsoft 身份为核心，则更适合采用：

- `直接使用 Microsoft 登录本系统`

## 3. 两种模式的本质区别

### 3.1 模式 A：先登录本系统，再绑定 Microsoft

该模式下：

1. 你们自己的账号体系是主身份。
2. Microsoft 账号是外部授权身份。
3. 用户先进入本系统，再把 Microsoft 身份绑定到当前内部用户。

这个模式的核心目的是：

- 在不改变现有内部登录体系的前提下，为当前内部用户增加 Microsoft 侧的授权能力。

### 3.2 模式 B：直接 Microsoft 登录本系统

该模式下：

1. Microsoft 身份是主登录身份。
2. 用户进入系统时直接跳转 Microsoft 登录。
3. 回调后，本系统根据 Microsoft 身份匹配或创建本地账号。

这个模式的核心目的是：

- 让 Microsoft 成为本系统的主身份提供方。

## 4. 架构对比

### 4.1 模式 A 架构：先登录本系统，再绑定 Microsoft

```mermaid
flowchart LR
    U[用户] --> APP[你们应用]
    APP --> IA[内部认证]
    IA --> SESS[内部会话]
    SESS --> BIND[Microsoft Binding Service]
    BIND --> ENTRA[Microsoft Identity Platform]
    BIND --> LINKDB[(账号绑定表)]
    BIND --> TV[Token Vault]
    TV --> GRAPH[Microsoft Graph]
    TV --> AZ[Azure API]
```

#### 4.1.1 模块说明

1. 内部认证模块负责识别当前内部用户是谁。
2. Binding Service 负责发起 Microsoft 授权、接收回调和完成 token 交换。
3. Link DB 用于记录“内部用户”和“Microsoft 身份”之间的绑定关系。
4. Token Vault 负责安全保存 token cache，并在后续访问 Graph 或 Azure 时代表用户取 token。

#### 4.1.2 设计重点

1. 系统先有内部身份，再追加外部授权。
2. Microsoft 账号与内部账号之间是绑定关系，不是替代关系。
3. 更适合一个内部账号关联一个外部连接器的产品模型。

### 4.2 模式 B 架构：直接 Microsoft 登录本系统

```mermaid
flowchart LR
    U[用户] --> FE[前端/网站]
    FE --> ENTRA[Microsoft Identity Platform]
    ENTRA --> CB[回调处理器]
    CB --> MAP[本地账号映射/首登建号]
    MAP --> SESS[本地会话]
    SESS --> API[业务 API]
    API --> OBO[OBO / Token Broker]
    OBO --> GRAPH[Microsoft Graph]
    OBO --> AZ[Azure API]
```

#### 4.2.1 模块说明

1. 用户访问系统后直接走 Microsoft 登录。
2. 回调处理器负责登录收口和 token 获取。
3. 本地账号映射模块负责把 Microsoft 身份映射到本地用户。
4. 如需继续访问下游 Graph 或 Azure，可由服务端通过 Token Broker 或 OBO 模式继续处理。

#### 4.2.2 设计重点

1. Microsoft 身份天然成为主登录身份。
2. 本地用户模型通常需要围绕 Microsoft 身份来设计。
3. 更适合新系统或 Microsoft 优先的产品。

## 5. 流程对比

### 5.1 模式 A 流程：先登录本系统，再绑定 Microsoft

```mermaid
sequenceDiagram
    participant U as 用户
    participant APP as 你们应用
    participant AUTH as 内部认证
    participant BIND as Binding Service
    participant ENTRA as Microsoft Identity Platform
    participant DB as Link DB
    participant TV as Token Vault

    U->>APP: 登录你们应用
    APP->>AUTH: 校验内部身份
    AUTH-->>APP: 建立内部会话

    U->>APP: 点击“绑定 Microsoft”
    APP->>BIND: 发起授权请求
    BIND->>ENTRA: /authorize
    ENTRA-->>U: 登录/同意页
    U->>ENTRA: 完成登录与授权
    ENTRA->>BIND: 回调 code
    BIND->>ENTRA: code 换 token
    ENTRA-->>BIND: id/access/refresh token
    BIND->>DB: 写入绑定关系
    BIND->>TV: 保存 token cache
    BIND-->>APP: 返回绑定成功
```

#### 5.1.1 流程特征

1. 用户必须先有本系统登录态。
2. Microsoft 授权是附加动作。
3. 回调后最关键的动作是“把 Microsoft 身份绑定到当前内部用户”。

### 5.2 模式 B 流程：直接 Microsoft 登录本系统

```mermaid
sequenceDiagram
    participant U as 用户
    participant APP as 你们应用
    participant ENTRA as Microsoft Identity Platform
    participant MAP as 本地账号映射
    participant API as 业务后端
    participant OBO as OBO/Token Broker

    U->>APP: 访问系统
    APP->>ENTRA: 跳转 Microsoft 登录
    ENTRA-->>U: 登录/同意页
    U->>ENTRA: 登录
    ENTRA->>APP: 回调 code
    APP->>ENTRA: code 换 token
    ENTRA-->>APP: id/access/refresh token
    APP->>MAP: 查找或创建本地用户
    MAP-->>APP: 返回本地用户
    APP-->>U: 登录成功

    U->>API: 发起业务请求
    API->>OBO: 请求下游 token
    OBO->>ENTRA: 代表用户获取 token
    ENTRA-->>OBO: Graph/Azure token
    OBO-->>API: 返回下游 token
```

#### 5.2.1 流程特征

1. Microsoft 登录本身就是系统登录。
2. 没有单独的“绑定”概念。
3. 本地账号更多是 Microsoft 身份的映射结果。

## 6. 关键差异对照表

| 维度 | 先登录本系统，再绑定 Microsoft | 直接 Microsoft 登录 |
|---|---|---|
| 主身份来源 | 本系统内部账号 | Microsoft 身份 |
| Microsoft 的角色 | 外部授权源 | 主登录身份源 |
| 是否需要账号绑定表 | 是，且是核心数据结构 | 仍建议有映射表，但主要用于登录映射 |
| 是否适合已有内部账号体系 | 非常适合 | 改造成本较高 |
| 用户路径 | 两步：登录 + 绑定 | 一步：直接登录 |
| 是否容易支持多个外部身份源 | 更容易 | 相对更难 |
| 是否容易解释权限归属 | 更容易 | 取决于本地映射设计 |
| 与现有系统耦合方式 | 对现有登录侵入较小 | 对现有登录体系侵入较大 |
| 典型适用场景 | 内部平台、已有账号体系、补充 Microsoft 授权 | 新系统、Microsoft 优先产品、统一身份入口 |

## 7. 优缺点分析

### 7.1 模式 A：先登录本系统，再绑定 Microsoft

#### 优点

1. 不需要推翻现有内部登录体系。
2. 可以清晰地把 Microsoft 授权绑定到某个内部用户。
3. 更适合后续扩展多个外部能力源，例如 Graph、GitHub、Slack、Jira。
4. 权限归属、审计、解绑逻辑更容易解释。
5. 更适合“已有内部用户，再补外部授权”的场景。

#### 缺点

1. 用户第一次使用时流程更长。
2. 产品上需要解释“登录”和“绑定”是两件事。
3. 如果未来想完全改成 Microsoft 主登录，需要额外迁移账号模型。

### 7.2 模式 B：直接 Microsoft 登录本系统

#### 优点

1. 用户路径更短。
2. 不需要单独解释“绑定”。
3. 如果系统大量依赖 Microsoft 生态，整体体验更统一。
4. 对于新系统，整体身份模型更干净。

#### 缺点

1. 需要重新定义本地账号和 Microsoft 身份的关系。
2. 对已有内部登录体系改造较大。
3. 如果未来还要支持非 Microsoft 登录方式，模型会更复杂。
4. 首次登录建号、内部权限分配、组织归属等问题需要重新设计。

## 8. 数据模型差异

### 8.1 模式 A 推荐的数据模型

核心表建议：

1. `internal_user`
2. `external_identity_link`
3. `external_token_cache`

说明：

1. `internal_user` 是已有主账号体系。
2. `external_identity_link` 记录某个内部用户绑定了哪个 Microsoft 身份。
3. `external_token_cache` 记录该绑定关系对应的 token cache。

### 8.2 模式 B 推荐的数据模型

核心表建议：

1. `user`
2. `identity_principal`
3. `token_cache`

说明：

1. `identity_principal` 通常以 Microsoft 身份为主键来源之一。
2. 首次登录时，根据 Microsoft 声明信息进行用户创建或映射。
3. 本地用户更多是业务补充信息，而不是独立主身份源。

## 9. 产品设计影响

### 9.1 模式 A 的产品表现

页面上通常会出现两个概念：

1. 已登录本系统
2. 已绑定 Microsoft 账号

这意味着产品需要明确展示：

1. 当前绑定的是哪个 Microsoft 账号
2. 是否已授权对应能力
3. 是否需要重新授权
4. 是否允许替换绑定

### 9.2 模式 B 的产品表现

页面上通常不会强调“绑定”概念，而是：

1. 使用 Microsoft 登录
2. 如果还需要更高权限，则在功能触发时发起增量授权

此时产品需要重点设计：

1. 首次登录建号
2. 账号补充资料
3. 租户归属判断
4. 权限不足时的管理员同意或组织开通流程

## 10. 对内部智能体场景的建议

对于“内部智能体 + 已有内部账号体系 + 追加 Microsoft Graph / Azure 授权”这一类场景，推荐优先采用：

- `先登录本系统，再绑定 Microsoft`

原因如下：

1. 对现有系统改造最小。
2. 更容易做清晰的权限归属和审计。
3. 更适合作为统一外部连接器框架的起点。
4. 可以先落地 Microsoft，再扩展到更多外部集成。

如果后续产品方向明确转向“Microsoft 身份即产品主身份”，再考虑演进到：

- `直接 Microsoft 登录`

## 11. 演进建议

推荐演进路径：

1. 第一步：先采用“先登录本系统，再绑定 Microsoft”，快速验证授权链路与业务价值。
2. 第二步：在绑定成功率、活跃度和权限模型稳定后，评估是否需要把 Microsoft 登录上升为主登录入口。
3. 第三步：若要转向 Microsoft 主登录，再规划本地账号映射、首登建号、权限迁移和存量用户迁移。

## 12. 最终建议

如果团队当前目标是：

- 在现有内部系统中引入 Microsoft 授权能力
- 不大改现有登录体系
- 优先验证智能体访问 Microsoft Graph / Azure 的产品价值

则建议采用：

- `先登录本系统，再绑定 Microsoft`

如果团队目标是：

- 构建一个以 Microsoft 身份为核心的新系统
- 将 Microsoft 作为主登录入口
- 弱化或取消现有内部账号体系

则建议采用：

- `直接 Microsoft 登录`
