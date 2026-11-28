<!-- 此文件由 npm run docs:api 自动生成，请修改 src/features/api-guide/model/apiCatalog*.ts 后重新生成。 -->

# 域名与邮箱地址

**Domains and mailboxes**

读取域名并创建、启停、切换或删除邮箱地址。

> Read domains and create, enable, switch, or delete mailbox addresses.

本分类共 **9** 个端点。返回 [完整 API 索引](README.md) 或 [API 架构与安全说明](../API.md)。

<!-- endpoint:GET /api/domains catalog:e04a28567ea7 -->
## `GET /api/domains`

**读取可用收件域名 / List available receiving domains**

返回当前实例中的域名及其启用状态和邮箱数量。

> Return instance domains with active state and mailbox counts.

| 项目 | 内容 |
| --- | --- |
| 认证 | 登录用户；支持 Session Cookie 或 Access Token |
| 请求 | No parameters |
| 成功响应 | 200 · { domains } |

### cURL 示例

```bash
curl --request GET \
  --url "https://mail.example.com/api/domains" \
  --header "Authorization: Bearer om_at_..."
```

<!-- endpoint:GET /api/mailboxes catalog:bae17de082e6 -->
## `GET /api/mailboxes`

**列出当前用户邮箱 / List current-user mailboxes**

返回当前用户可见的邮箱地址、主邮箱、启用状态和分类。

> Return visible mailbox addresses, the primary mailbox, active state, and category.

| 项目 | 内容 |
| --- | --- |
| 认证 | 登录用户；支持 Session Cookie 或 Access Token |
| 请求 | No parameters |
| 成功响应 | 200 · { mailboxes } |

### cURL 示例

```bash
curl --request GET \
  --url "https://mail.example.com/api/mailboxes" \
  --header "Authorization: Bearer om_at_..."
```

<!-- endpoint:POST /api/mailboxes catalog:d57f1e145516 -->
## `POST /api/mailboxes`

**创建邮箱地址 / Create a mailbox address**

在启用域名下创建地址。新邮箱默认归入日常使用。临时分类仅在显式提供有效期时自动过期。

> Create an address on an active domain. New mailboxes default to Everyday. Temporary mailboxes expire only when a lifetime is explicitly provided.

| 项目 | 内容 |
| --- | --- |
| 认证 | 登录用户；支持 Session Cookie 或 Access Token |
| 请求 | JSON · address, category? (daily, temporary, automation), expiresInDays? (1–30; temporary only) |
| 成功响应 | 200/201 · { mailbox } |

### cURL 示例

```bash
curl --request POST \
  --url "https://mail.example.com/api/mailboxes" \
  --header "Authorization: Bearer om_at_..." \
  --header "Content-Type: application/json" \
  --data '{
  "address": "owner@example.com"
}'
```

<!-- endpoint:PATCH /api/mailboxes/:address catalog:a227e82e6b13 -->
## `PATCH /api/mailboxes/{address}`

**更新邮箱状态、主邮箱或分类 / Update mailbox status, primary flag, or category**

每次更新一个属性。主邮箱只能归入日常；临时邮箱可设置 1–30 天有效期或用 null 取消，改出临时分类也会清除有效期。

> Update one property. The primary mailbox must be Everyday. Temporary mailboxes can expire in 1–30 days; use null or leave the Temporary category to clear expiry.

| 项目 | 内容 |
| --- | --- |
| 认证 | 登录用户；支持 Session Cookie 或 Access Token |
| 请求 | Path · address; JSON · exactly one of isActive, isPrimary=true, category, expiresInDays |
| 成功响应 | 200 · { mailbox } |

### cURL 示例

```bash
curl --request PATCH \
  --url "https://mail.example.com/api/mailboxes/owner%40example.com" \
  --header "Authorization: Bearer om_at_..." \
  --header "Content-Type: application/json" \
  --data '{
  "isPrimary": true
}'
```

<!-- endpoint:DELETE /api/mailboxes/:address catalog:14fb4b9e7ea0 -->
## `DELETE /api/mailboxes/{address}`

**删除非主邮箱 / Delete a non-primary mailbox**

立即隐藏非主邮箱，并启动邮件、草稿和附件的异步清理。

> Hide a non-primary mailbox immediately and start asynchronous mail, draft, and attachment cleanup.

| 项目 | 内容 |
| --- | --- |
| 认证 | 登录用户；支持 Session Cookie 或 Access Token |
| 请求 | Path · address |
| 成功响应 | 202 · { ok: true } |

### cURL 示例

```bash
curl --request DELETE \
  --url "https://mail.example.com/api/mailboxes/owner%40example.com" \
  --header "Authorization: Bearer om_at_..."
```

<!-- endpoint:POST /api/mailboxes/organize catalog:0159420c9b65 -->
## `POST /api/mailboxes/organize`

**批量分类或排序 / Bulk categorize or reorder mailboxes**

批量分类最多 100 个地址。排序提交一个分类内完整的非主邮箱列表，最多 500 个。所有地址必须属于当前账户。

> Categorize up to 100 addresses. Reorder a complete category of up to 500 non-primary mailboxes. Every mailbox must be owned by the current account.

| 项目 | 内容 |
| --- | --- |
| 认证 | 登录用户；支持 Session Cookie 或 Access Token |
| 请求 | JSON · action (categorize\|reorder), category, addresses[] |
| 成功响应 | 200 · { ok: true } |

### cURL 示例

```bash
curl --request POST \
  --url "https://mail.example.com/api/mailboxes/organize" \
  --header "Authorization: Bearer om_at_..." \
  --header "Content-Type: application/json" \
  --data '{
  "action": "categorize",
  "category": "automation",
  "addresses": [
    "first@example.com",
    "second@example.com"
  ]
}'
```

<!-- endpoint:GET /api/mailbox-transfers catalog:4fb3ca496433 -->
## `GET /api/mailbox-transfers`

**查看邮箱转移请求 / List mailbox transfer requests**

仅返回当前账户参与的收发请求及其接收编号，不返回邮件内容。

> Return incoming and outgoing requests for this account and its own transfer ID, without any message content.

| 项目 | 内容 |
| --- | --- |
| 认证 | 浏览器 Session Cookie |
| 请求 | No parameters |
| 成功响应 | 200 · { userId, transfers } |

### cURL 示例

```bash
curl --request GET \
  --url "https://mail.example.com/api/mailbox-transfers" \
  --cookie "omnimail_session=..."
```

<!-- endpoint:POST /api/mailbox-transfers catalog:e8dacb6a319d -->
## `POST /api/mailbox-transfers`

**发起邮箱转移 / Request a mailbox transfer**

仅转移非主邮箱。接收方须在 3 天内明确接受；草稿始终由原账户保留。

> Transfer a non-primary mailbox only. The recipient must explicitly accept within three days. Drafts stay with the original owner.

| 项目 | 内容 |
| --- | --- |
| 认证 | 浏览器 Session Cookie |
| 请求 | JSON · address, recipientId (UUID), includeHistory (boolean) |
| 成功响应 | 201 · { id } |

### cURL 示例

```bash
curl --request POST \
  --url "https://mail.example.com/api/mailbox-transfers" \
  --cookie "omnimail_session=..." \
  --header "Content-Type: application/json" \
  --data '{
  "address": "alias@example.com",
  "recipientId": "00000000-0000-4000-8000-000000000001",
  "includeHistory": false
}'
```

<!-- endpoint:PATCH /api/mailbox-transfers/:id catalog:51dcc28845c3 -->
## `PATCH /api/mailbox-transfers/{id}`

**接受、拒绝或撤回转移 / Accept, decline, or cancel a transfer**

接收方可接受或拒绝，发起方可撤回。接受时重新校验归属、域名、配额和正在处理的邮件。

> The recipient can accept or decline; the sender can cancel. Acceptance rechecks ownership, domain, quotas, and in-progress mail.

| 项目 | 内容 |
| --- | --- |
| 认证 | 浏览器 Session Cookie |
| 请求 | Path · id (UUID); JSON · action (accept\|decline\|cancel) |
| 成功响应 | 200 · { ok: true } |

### cURL 示例

```bash
curl --request PATCH \
  --url "https://mail.example.com/api/mailbox-transfers/resource_id" \
  --cookie "omnimail_session=..." \
  --header "Content-Type: application/json" \
  --data '{
  "action": "accept"
}'
```
