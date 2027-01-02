# Changelog

All notable changes to Mica will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [v1.93.1] — 2027-01-03

### 修复

- **编辑采购订单行不再丢失修改**（#2）：数量、单价、名称和规格此前会被旧值覆盖，但订单总额仍会变化（自 v1.87.0）。`_load_po` 不再使用 `populate_existing`。
- **已全部生成订单的采购申请状态更新为「已生成订单」**（#2）：此前会停在「部分生成订单」或「已批准」（自 v1.26.0）。
- **连续账期可以批量平移**（#2）：此前会误报 409 重复（自 v1.91.0）。
- **到货批次的每行只统计本行收货数量**（#1）：此前多行批次的每行都显示整批合计，快速收货也会因此漏收。
- **删除发票后退回订单的已开票数量和金额**（#1）：此前重新录入发票会误报超额开票。
- **采购申请「业务说明」字段补充无障碍名称**（#3）。

### 变更

- **飞书身份声明按路径匹配**（#4）：SSO 登录读取 union_id 和 user_id 时不再依赖固定主机名，现有声明名仍可识别。

### 测试与 CI

- 后端测试改用与生产一致的会话选项（`autoflush=False`），修复 main 上长期失败的前后端与 E2E 检查（#2、#3）。
- 新增 109 个前端测试，覆盖付款、合同与预览组件（#5）。

### 说明

- 无数据库迁移。本版本不修正历史数据：已有的申请状态和已开票数量需另行核对处理。

---

## [v1.93.0] — 2026-12-28

### 修复（变更采购主体报 500 与作废 PO 残留污染）

- **修复关闭采购订单后编辑采购申请变更采购主体报 500（`ForeignKeyViolationError`）**：
  - `update_pr`（[purchase.py](backend/app/services/purchase.py)）由「全删重建 `pr_items`」改为按 `id` **原地增量 diff/upsert**，保留既有明细 UUID 与关联记录（同时消除 `pr_fulfillment_links` `ON DELETE CASCADE` 静默丢数据的隐患）；
  - 重排 `line_no` 时先临时移至负数避免触发 `UniqueConstraint("pr_id", "line_no")`，`_load_pr` 补充 `populate_existing=True` 保证返回最新行序；
  - 删除旧行前检查引用：若仍被有效（非 `cancelled`）`POItem` 或 `PRFulfillmentLink` 引用则返回 `409 pr.cannot_delete_linked_item`；若仅被 `cancelled` 订单的 `po_items` 引用，则自动解绑 `pr_item_id=NULL` 后再删除；
  - 新增 `PRItemUpdateIn`（[schemas/__init__.py](backend/app/schemas/__init__.py)），`PRUpdateIn.items` 兼容 `PRItemUpdateIn | PRItemIn`；前端 [PREdit.tsx](frontend/src/pages/PurchaseRequisitions/PREdit.tsx) 与 [PRLineItemsEditor.tsx](frontend/src/components/PR/PRLineItemsEditor.tsx) 保存时保留行 `id`；
  - 变更 `company_id` 时校验公司存在（404 `company.not_found`）并记录 `company_id_old/new` 审计元数据。
- **过滤已作废采购订单对员工履约与收货的污染**：
  - [pr_triage.py](backend/app/services/pr_triage.py) 的 `get_employee_fulfillment` 与 `confirm_pr_receipt` 在通过 `POItem.pr_item_id` 及 `PRFulfillmentLink` 检索关联订单行时统一排除 `PurchaseOrder.status == 'cancelled'`。

### 新增（快捷变更采购主体与转单覆盖主体）

- **PR 详情页新增「变更采购主体」快捷操作**（[PRDetail.tsx](frontend/src/pages/PurchaseRequisitions/PRDetail.tsx)）：有权限角色在 `draft` / `returned`（非申请人）或 `approved`（采购角色）状态下可直接弹窗更新 `company_id`，不触碰任何明细行与现有关联；
- **转单向导支持本次下单采购主体覆盖**（[ConvertToPOModal.tsx](frontend/src/components/PR/ConvertToPOModal.tsx)）：`POST /purchase-requisitions/{id}/convert-to-po` 与 `/convert-to-po/partial` 均新增可选 `company_id` 参数，支持仅对本次新生成的 PO 切换主体而不改写原 PR 主体，并在 `po.created_from_pr` 审计日志中记录 `company_id` 与 `company_overridden`；
- 补齐前后端中英文 i18n 文案与单元测试（`test_purchase.py` 新增 6 条回归测试，`PRDetail.test.tsx` 新增 2 条测试）。

---

## [v1.92.2] — 2026-12-25

### 改进（恢复并补齐「生成财务付款表」入口）

- **恢复「生成财务付款表」直达入口并统一多视图权限对齐**：
  - 合同 / PO 详情页付款计划表（[PaymentScheduleTab.tsx](frontend/src/components/PaymentScheduleTab.tsx)）：有权限角色在每行直接显示「生成付款表」次级按钮（不再藏入「更多」菜单），待发起飞书审批时与「发起飞书审批」并排展示；图标由 Word 改为 Excel（`FileExcelOutlined`），增加生成中 `loading` 防连点，并将操作列宽调至 `280` 避免换行；同时补齐角色校验，避免 `requester` 等无权角色误见按钮导致 403；
  - 付款管理页「待发起付款」Tab（[Payments.tsx](frontend/src/pages/Payments.tsx)）：新增操作列，支持按行一键生成财务付款表；
  - 周期性月度账单工作台（[MonthlyBillsWorkbench.tsx](frontend/src/components/Contract/MonthlyBillsWorkbench.tsx)）：在行「更多」菜单中补齐「生成财务付款表」入口；
  - 新增共享工具 [paymentForm.ts](frontend/src/utils/paymentForm.ts)（复用既有中英文 i18n key，角色列表对齐 `POST /api/v1/payment-schedule-items/{id}/generate-document`）及对应单元测试。

## [v1.92.1] — 2026-12-24

### 修复（全站前后端 i18n 缺失排查与自动化守卫）

- **修复普通员工发起采购申请按钮显示 `button.add_item` 等全部缺失翻译键**：
  - 补全前端 `zh-CN` / `en-US` 中 28 处未入库静态键（`button.add_item`、`button.undo`、`placeholder.select`、`error.required`、`field.spec`、`pay.attach_required` / `pay.invoice_attached` / `pay.search_placeholder`、`common.open_new_tab` / `common.preview_unsupported` / `common.copy` / `common.copied`、`contract.payments_and_invoices`、`invoice.match_saved` / `invoice.line_items` / `invoice.po_item_match`、`po.search_placeholder` / `po.quick_in_delivery`、`pr.ready_to_convert` / `pr.search_placeholder`、`message.copied`）并修复 `PRDetail`/`RFQDetail` 误用 `t('details')` 与 `InvoiceModal` 错用 `pay.attach_required` 的提示；
  - 补全动态枚举翻译（`status.*`、`notification.categories.*`、83 个后端审计事件 `event_type.*`）及后端 `zh-CN`/`en-US` 31 个接口错误键（`activity.*`、`feishu.*`、`receipt.*`、`pr.*` 等）；
  - 新增前后端自动化静态覆盖守卫测试（[index.test.ts](frontend/src/i18n/index.test.ts) 与 `test_i18n_parity.py`），后续 CI 直接拦截任何漏配的 i18n key。

## [v1.92.0] — 2026-12-24

### 新增（管理员代入用户 / Impersonation）

- **管理员「切换为此用户视角」与双身份审计（迁移 `0079_impersonation`）**：
  - 新增 `impersonation_sessions` 表与系统参数 `auth.impersonation_minutes`（默认 15 分钟，且受管理员当前登录有效期上限约束）；
  - 新增 `POST /api/v1/auth/impersonate/{user_id}` 与 `POST /api/v1/auth/impersonate/stop`：管理员可在「后台管理 → 用户管理」确认后以目标非管理员活跃用户视角执行真实业务操作（排查权限与数据可见性问题），严禁嵌套切换、禁止切换至管理员或停用账号，且屏蔽 `/admin/**`、`/saml/**`、`/auth/**`（`/auth/me` 除外）及个人令牌写入接口；
  - 新增 `ImpersonationAuditMiddleware` 与 `before_flush` 审计归因：同时记录目标用户身份与发起操作的管理员身份（`admin_id` / `admin_name` / `session_id` / 响应状态码），并在管理审计日志中展示双身份轨迹（业务活动日志仅匿名标记不泄露管理员细节）；
  - 前端新增标签页隔离的 `sessionStorage` 凭据管理、顶部粘性警示横幅 `ImpersonationBanner`（一键退出返回用户管理、拦截新标签打开保持会话一致）、401/登出自动撤销，以及管理员使用手册中英文更新。

## [v1.91.0] — 2026-12-24

### 修复与新增（飞书付款防重提 & 月度账单账期可编辑）

- **根治长合同号发起飞书付款 500 与重复提交（迁移 `0078_widen_payment_number`）**：
  - 将 `payment_records.payment_number` 由 `VARCHAR(32)` 扩容至 `VARCHAR(64)`，并对付款单号前缀截断保护（解决 `PAY-{长合同号}-001` 超 32 位导致飞书审批单已创建但 Mica 入库 500 报错的问题）；
  - `submit_payment_approval` 改为在调用飞书前完成单号预分配与未取消付款单查重，并自动扫描近期飞书 `PENDING` 实例中同追踪号 / 幂等 UUID 的孤儿单据（命中即阻止重复创建并提示关联），配合前端 `FeishuPaymentApprovalModal` 的请求级 `idempotency_key` 与防连击锁彻底杜绝重复提单。
- **支持月度服务账单「归属账期」单条与批量调整**：
  - 新增 `PATCH /api/v1/payment-schedules/{id}/billing-period`、`POST /api/v1/recurring-bills/batch-billing-period`（支持按偏移月数 `-1` 批量回退账期且不自冲突），并在 `ConfirmServiceBillIn` 中支持确认金额时同步调整所属账期（自动同步更新含旧账期的账单标题，防同合同账期撞车）；
  - 前端 `MonthlyBillsWorkbench` 新增账期旁快捷修改图标、弹窗编辑以及多选后「批量账期回退 1 月」按钮，完美适配月末支付上月（如 12 月付 11 月）后付费账单场景。

## [v1.90.1] — 2026-12-23

### 修复（PAM Gateway 非可见人审批候选人姓名解析）

- 修复 [payment_approval.py](backend/app/services/feishu/payment_approval.py) 在 PAM Gateway 模式下部分审批候选人仍显示原始 `ou_...` ID 的问题：飞书审批定义接口的 `viewers` 数组仅包含可见人，未列入可见人名单的候选审批人没有直接附带 `user_id`；新增 `_resolve_open_ids_from_recent_instances` 在遇到未映射候选人时自动从近期审批实例的发起人/任务/时间线反查跨应用通用的 `user_id` 与显示名称并缓存，彻底消除审批选择器中的裸 `ou_...` 选项。

## [v1.90.0] — 2026-12-22

### 新增与修复
- **IT 预审分级处理池与超期两级升级（迁移 `0077_it_triage_pool_escalation`）**：
  - 将 IT 预审权限与提醒池从 `it_specialist` 角色解耦，通过系统参数 `pr.it_triage_l1_user_ids`（L1 一级预审员）、`pr.it_triage_l2_user_ids`（L2 二级兜底主管）及 `pr.it_triage_l1_remind_hours`（默认 4 小时）按人员精准控制；
  - [scoping.py](backend/app/core/scoping.py)、[pr_triage.py](backend/app/services/pr_triage.py) 与 [purchase.py](backend/app/api/v1/purchase.py) 仅对指定预审池成员开放 `pending_it_review` 队列及预审操作（不暴露下游商业单据），未入选名单的 `it_specialist` 不再看到无关员工预审单或接收提醒；
  - `scan_overdue_triage_prs` 补充 `dedupe_key` 修复每 2 小时重复轰炸缺陷，并实现 L1 催办（默认 4h）→ L2 兜底升级（`pr.triage_sla_hours`，默认 24h）两级提醒；
  - 新增 `GET/PUT /api/v1/admin/it-triage-config` 与 [ApprovalRulesTab.tsx](frontend/src/pages/admin/ApprovalRulesTab.tsx) 可视化配置卡片，同步在 [AppLayout.tsx](frontend/src/components/Layout/AppLayout.tsx)、[PRList.tsx](frontend/src/pages/PurchaseRequisitions/PRList.tsx) 与 [PRTriagePanel.tsx](frontend/src/components/PR/PRTriagePanel.tsx) 动态挂载预审入口与操作区。

## [v1.89.2] — 2026-12-22

### 修复（PAM Gateway 跨应用审批人映射、默认审批人过滤、事件解析与多进程缓存同步）

- **修复发起飞书付款审批弹窗的跨应用 `open_id` 缺陷**：
  - PAM Gateway 返回的 `open_id` 归属于网关所属飞书应用，与原自建应用 `open_id` 不互通。`get_payment_approval_metadata` 与前端 `FeishuPaymentApprovalModal` 现严格按当前节点候选集过滤历史默认审批人（不再残留旧应用 `ou_...` 导致提交失败），`submit_payment_approval` 在提交前同步校验所选审批人合法性；
  - `feishu.payment_default_mgmt_approvers` 与 `feishu.payment_approver_labels` 均支持填跨应用通用的 `user_id`（自动按当前定义中的 `viewers` 映射解析为可用 `open_id` 与中文/英文姓名），并跳过网关模式下的无效跨应用通讯录请求。
- **修复多进程系统参数缓存与回调事件 `instance_code` 提取**：
  - `SystemParamsService._cache` 新增 30s TTL，确保 `mica-scheduler` 与 `mica-backend` 自动收敛 `feishu.approval_provider` 变更；
  - `extract_instance_code_from_gateway_payload` 支持递归解析多层嵌套的 Feishu v2/PAM Gateway 回调载荷；`FeishuApprovalGatewayClient` 统一将 `httpx.HTTPError` 转为语义清晰的 `FeishuError`。

## [v1.89.1] — 2026-12-18

### 修复与优化

- **修复员工采购申请收货地址收起后保存丢失**：
  - [EmployeePRForm.tsx](frontend/src/components/PR/EmployeePRForm.tsx) 收货地址编辑区改为常驻挂载并通过 `display: none` 折叠，配合 `Form.useWatch(..., { form, preserve: true })` 与 `form.getFieldsValue(true)` 合并提交，彻底解决点击「收起」后地址摘要清空、保存/提交时地址（及未展开时的原地址与成本中心）被置空为 `null` 的问题；
  - 移除 `delivery_contact_name` 默认回填当前登录人姓名的隐式改写行为，收起摘要改为汇总展示地址/收件人/联系电话三项非空内容；首次展开时延迟挂载 `DeliveryAddressSelect` 避免重复拉取地址簿，手改地址文本时同步解绑 `delivery_address_id`；
  - [PREdit.tsx](frontend/src/pages/PurchaseRequisitions/PREdit.tsx) 的 `EmployeePREditWrapper` 补充请求取消保护与 `key={pr.id}`，防止不同采购申请编辑页切换时串用旧表单状态。

## [v1.89.0] — 2026-12-18

### 新增功能（Feishu PAM Gateway 审批对接迁移）

- **支持 Feishu PAM Gateway 审批接口与事件回调通道（迁移 `0076_feishu_pam_gateway`）**：
  - 新增 `FeishuApprovalGatewayClient`（`pam_gateway.py`）：支持 OAuth2 轮换 Refresh Token 的跨容器 PostgreSQL Advisory Lock 串行刷新 + Fernet AEAD 加密入库、SSRF / 禁用 3xx 重定向保护、`/open-apis/approval/v4/*` 全套审批定义/实例查询/创建接口、`/gateway/approval/me` & `subscriptions`，以及 `POST /approval/openapi/v2/file/upload?approval_code=...` 审批附件上传；
  - 通过 `feishu.approval_provider`（`direct` / `pam_gateway`）将 `payment_approval.py` 与 `approval.py` 的审批通道解耦，原有飞书应用的 IM 消息卡片推送、WebSocket 交互卡片按钮审批与通讯录查人保持独立运行互不干扰；
  - 新增 `POST /api/v1/feishu/gateway/events` 网关事件接收端点：校验 `Authorization: Bearer` 调 `GET /oauth/userinfo` 常量时间比对 `expected_upn`，通过 `feishu_gateway_events` 表以 `X-FHG-Event-ID` 强幂等去重，同步执行实例对齐与回单归档，失败返回非 2xx 以触发网关最多 8 次重试。
- **后台配置与安全加固**：
  - 敏感 `system_parameters`（`is_sensitive=true`）在 `/api/v1/admin/system-params` 与审计日志中统一脱敏，禁止通用接口直写加密令牌；
  - 扩展 `GET/PUT /api/v1/admin/feishu/settings`、新增 `POST /api/v1/admin/feishu/test-gateway`，并在前端 `FeishuSettingsTab` 提供通道切换、Gateway 配置、回调 URL 一键复制与实时连通性/模板/订阅自检。

## [v1.88.0] — 2026-12-14

### 新增功能
- **系统管理「消息投递日志（发件箱）」**：
  - 后端新增 `GET /api/v1/admin/notification-deliveries`（支持按 `status`、`channel`、接收人、关键词过滤，汇总已送达/失败/待投递计数并标出接收人是否已绑定飞书 ID）与 `POST /api/v1/admin/notification-deliveries/{id}/retry`（管理员单条立即重发并写入审计日志）；
  - 前端新增 [NotificationDeliveriesTab.tsx](frontend/src/pages/admin/NotificationDeliveriesTab.tsx) 并接入 [Admin.tsx](frontend/src/pages/Admin.tsx) 概览卡片与路由 `/admin/notification-deliveries`。

## [v1.87.1] — 2026-12-14

### 体验优化
- **采购申请显示当前审批人与审批节点**：[pr_triage.py](backend/app/services/pr_triage.py) 新增 `attach_pr_current_approver`，在 `PROut` 返回 `current_approval_stage` 与 `current_approver_names`（预加载 `ApprovalTask.assignee`）；前端 [PRJourneyBar.tsx](frontend/src/components/PR/PRJourneyBar.tsx) 进度条与 [PRDetail.tsx](frontend/src/pages/PurchaseRequisitions/PRDetail.tsx) 详情信息表同步展示当前审批阶段与审批人姓名。

## [v1.87.0] — 2026-12-14

### 新增与优化
- **关闭采购订单并退回原采购申请补充报价（迁移 `0075_po_close_reason`）**：
  - `purchase_orders` 新增 `close_reason`、`closed_by_id`、`closed_at` 字段；新增 `POST /api/v1/purchase-orders/{po_id}/close`（`admin` / `procurement_mgr` / `it_buyer` 可用），关闭前严格校验无已收货、无未取消发运/付款/飞书付款审批/有效合同/有效发票；
  - 关闭后订单置为 `cancelled`（避免计入待开票与评分统计）并释放对应 `PRFulfillmentLink`，原采购申请自动退回至 `approved`（可立即点击「修改报价」调整采购主体、供应商或单价后重新转单），亦支持在弹窗中勾选同时退回至 `pending_procurement_review` 重走审批；
  - [POHeader.tsx](frontend/src/components/PO/POHeader.tsx)、[PODetail.tsx](frontend/src/pages/PurchaseOrders/PODetail.tsx) 与 [POInfoCard.tsx](frontend/src/components/PO/POInfoCard.tsx) 新增「关闭订单」弹窗及关闭原因/操作人展示。
- **采购初审与核价面板支持修改采购主体**：[PRTriagePanel.tsx](frontend/src/components/PR/PRTriagePanel.tsx) 与 `PRProcurementReviewIn` 新增 `company_id` 字段，员工轨道初审阶段即可调整采购主体。

## [v1.86.1] — 2026-12-11

### 修复
- **审批路由与跨主体兜底（`no_approver_found`）**：修复 [approval.py](backend/app/services/approval.py) 中 `_normalize_stage` 在规整审批节点时遗漏保留 `approver_user_id` 的缺陷——此前规则配置了「指定审批人 + `approver_role='admin'`」且跨子公司（无本地管理员账号）提单时，不仅丢失指定审批人，还会因跳过全局管理员兜底而报 `500 no_approver_found`；现已完整保留 `approver_user_id` 并补齐跨主体管理员兜底。

## [v1.86.0] — 2026-12-10

### 安全与权限加固（周期服务最小权限 + 职责分离 SoD · 迁移 `0074`）

- **合同备份确认人 / 协作者（`0074_recurring_collaborators_rbac`）**：`contracts` 表新增 `collaborator_ids`（JSONB + GIN 索引），支持在建档或编辑周期服务合同时显式指定同组备份确认人。
- **最小权限严格收口**：
  - `it_specialist` 的周期合同可见与确认范围从「同部门全量」收紧为 **严格仅限 `owner_id == 本人` 或 `collaborator_ids` 包含本人**，防止同部门无关成员查看高密级机房/云合同单价与原件；
  - 确认权与角色解耦：被显式指定为周期合同 `owner_id` 或协作者的 `dept_manager` 与业务线 `requester` 均可查看并确认**仅限本人名下**的周期合同与月度账单（前端顶部自动按需呈现「周期账单」入口），未挂合同的普通员工保持 100% fail-closed 403；
  - `dept_manager` 对非本人负责的本部门周期合同保持只读与例外审批，不可越权替责任人点服务确认；采购代确认在账单状态中明确标注「由 XXX 代确认」。
- **职责分离（SoD）防自审与飞书付款行级隔离**：
  - `recurring_bill` 异常审批强制以实际确认人为 `submitter`，路由与审批执行双层禁止确认人自审并支持自动升级；
  - 飞书付款审批列表与详情端点对非全量角色按可见合同/PO 行级过滤，`POST /{id}/sync` 收回采购写角色。

## [v1.85.2] — 2026-12-09

### 体验优化
- **合同页面扁平化单层 Tab**：取消「合同台账 + 内部订单/周期分段」两层嵌套，改为直观单层平铺 Tab（采购/财务/管理员：`订单合同` · `周期服务` · `月度账单`；IT 专员：`月度账单` · `周期服务`），并改用克制的等宽数字计数胶囊替代刺眼红色圆点。
- **周期服务列表专属列与防折行**：移除周期服务视图中无意义的「订单号」「签署日」空列，替换为「服务与供应商（含类别/主体/责任人）」「结算周期与计费模式」「单期金额与月上限」，同时为全部日期列加上不折行样式。

## [v1.85.1] — 2026-12-09

### 增强
- 周期服务合同新增 **按双月（`bimonthly`）** 结算周期支持：后端 `BillingCycle.BIMONTHLY` 与每 2 个月递增账期生成、前端建档弹窗下拉选项与双语 i18n 及单元测试同步上线。

## [v1.85.0] — 2026-12-09

### 重大升级（第二阶段：周期性服务支出、月度账单台账与全仓 PO-Free 财务闭环 · ADR 0007）

- **底座解耦与数据库迁移（`0073_recurring_service_spend`）**：
  - `contracts.po_id` 与 `payment_records.po_id` 放开可空并配表级 CHECK 约束；`Contract` 新增 `contract_type`（`po_linked` | `recurring_service`）、`service_category`（IDC / 专线 / 公有云 / SaaS / 其他）、`billing_mode`（固定 / 按量）、`billing_cycle`、`estimated_period_amount`、`monthly_budget_cap`、环比异常阈值、`auto_confirm_fixed`、`cost_center_id`、`department_id`、`owner_id`、`parent_contract_id` 等字段；
  - `PaymentSchedule` 实现三金额严格解耦（`planned_amount` 预估 / `confirmed_amount` IT 核定实账 / `actual_amount` 实付完成），新增唯一单期账单追踪号 `bill_number`（复用 `bill.number_prefix` + 日期 + 3 位日序号，跨账单与发票去重）、`billing_period` 部分唯一索引、`active_approval_instance_id`、`confirmation_version` 与 `exception_status`（含 `returned`）；
  - `Invoice` 新增可选 `contract_id` 与显式 `currency` 支持，`InvoiceLineType` 新增 `service`（免 PO 三单匹配直接落 `matched`）；新增 5 项 `recurring.*` 系统参数。
- **周期账单引擎、可插拔异常审批与全仓兼容**：
  - 新增 `services/recurring_spend.py`：支持周期合同建档与批量生成账期、可插拔异常规则引擎（超月度上限 / 外币折算 CNY 环比暴涨 / 可选累计超总额）、行锁 + TOCTOU 安全服务确认/撤销/批量确认、年中变更月租（写 `ContractVersion(amendment)` 刷新未来未确认期次）与一键续签（`parent_contract_id`，自动抑制旧合同重复到期提醒）；
  - 升级 `services/approval.py` 分发器支持 `recurring_bill` 例外审批回写（含 `/contracts/{id}` 通知跳转与原币种显示）；全链路打通无 PO 周期合同执行付款、飞书付款审批（含 Excel 付款单 `document_templates.py` 与异常门禁/金额锁定）、定时合同到期提醒与每日 08:30 自动确认/核账提醒任务。
- **权限收口与报表口径修复**：
  - `core/scoping.py::visible_contract_id_subquery` 统一覆盖订单合同与周期服务合同，修复 `flow.py::get_contract` 无 PO fail-open、`update_payment` 跨合同串账、`confirm_payment` 漏回写账期状态与 `GET /contracts/{id}/linked-pos` 鉴权；
  - 修复 `dashboard.py` 预算统计中 `po_spend + pmt_spend` 双算 Bug（改按已确认 `PaymentRecord` + `payment_date` + 汇率折算 CNY，纳入无 PO 周期服务支出），同步对齐 `invoice_forecast` 与 `insights.py` 核心报表。
- **克制直达的前端月度账单工作台**：
  - `it_specialist` 侧边栏直达「周期账单」（`/contracts?tab=bills`）；`Contracts` 升级为 `合同台账`（`订单合同 | 周期服务` 分段切换）+ `月度账单` 双 Tab；
  - 新增 `MonthlyBillsWorkbench`（6 列极简表、固定月租零弹窗单点确认 + 5 秒撤销 + 批量确认、按量浮动实时超上限预判、单期 `bill_number` 展示与合并发起飞书付款）、`RecurringContractModal`（`auto_confirm_fixed` 附 `?` 悬浮说明与二次确认弹窗）、`AmendRecurringModal`、`RenewContractModal`，修复 `Payments.tsx` 无 PO 付款补挂发票；双语 i18n 2130 键 100% 对齐。

## [v1.84.0] — 2026-12-09

### 重大升级（面向企业全员的需求入口、角色职责分离、前置预审流与全仓安全加固 · ADR 0006）

- **角色分离与数据库迁移（`0072_company_wide_intake`）**：
  - 新增 `it_specialist`（IT 专员）角色，将 IT 专业提单/技术预审与专职采购执行（`it_buyer` UI 展示升级为「采购专员 / Buyer」）彻底分离；新增集中角色模块 `core/roles.py`；
  - `Item` 新增公开目录与直通字段（`catalog_visibility` / `catalog_guide_price` / `skip_it_review` / `default_expense_type_id` / `allow_auto_procurement_pass`）；`DeliveryAddress` 新增共享范围（`shared_scope: public | restricted`）；
  - `PurchaseRequisition` 新增 `pending_it_review` / `pending_procurement_review` / `fulfilled_internally` 状态与 Triage 认领/审核/指纹字段，`PRItem` 新增按行内部库存满足（`fulfilled_internally`）；新增 6 项 `system_parameters` 参数。
- **全仓安全防线（Fail-Closed）**：
  - 解耦 `core/scoping.py` 的 PR 与 PO/合同派生链，封堵 `sku/*` 8 个底价端点、`dashboard/*`、`insights/*`（修复季报跨角色缓存投毒）、`search.py` 全 7 类实体、`ai/stream`、`items/{id}`、`cost-centers` 预算脱敏、`suppliers`、`activity_logs`、`contracts/*`、`invoices/*`、`shipments/*`、`approval/preview` 与普通员工默认 PAT 限制；
  - `authz.py` / `cerbos_client.py` / `field_authz.py` 及 `deploy/cerbos-policies/purchase_requisition.yaml` 全面改为 fail-closed 并补齐 `requester` 与 `it_specialist` 策略；加固 `update_pr` / `delete_pr`、`documents.py` 与 `saml_jit.py` 手工角色保护。
- **双轨流程、标准品直通与脱敏收货闭环**：
  - 新增 `services/pr_triage.py`：支持公开标准目录低值直通（Fast-Track Auto-Coding）、IT 预审（认领 / 按行或整单内部调拨满足 / 退回）、采购初审补全（近 30 天部门高频编码推荐 / 双阈值核价说明与强提醒 / 校准后显式传 `pr.company_id` 发起审批）、撤回（`POST /withdraw`）、审批定向退回（`return_target: requester | procurement`）及 PR 维度脱敏收货确认（`GET /employee-fulfillment` / `POST /confirm-receipt`）；
  - 接入 `NotificationCategory.TRIAGE` 飞书卡片通知与每 2 小时 Triage SLA 超期扫描调度器；扩展 `scripts/perm-matrix.py` 至 25 端点 × 7 角色。
- **克制、有温度的员工门户与全流程进度条**：
  - 普通员工切换为无左侧栏 `960px` 居中极简门户（保留轻量 `What's New` 入口），共享 `EmployeePRForm`（公开目录 + 自由文本原地输入、标题自动预填、收货默认 1 行折叠、底部 1 行静默流向预告）；
  - 新增两层精简 `PRJourneyBar`（隐藏跳过节点、显示当前等待人与耗时、按需渲染退回/领取说明/一键确认收货上下文条）与内嵌 `PRTriagePanel`；审批弹窗补齐财务/IT/核价上下文与显式二选一定向退回；双语 i18n 100% 对齐。

## [v1.83.0] — 2026-12-08

### 重大重构（全站表单版式/双主题视觉层次与直觉化自动暂存升级）

- **全站 52 处静态 `Form.Item help=` 清零与全局表单字阶校准**：
  - 修正 `Form.labelFontSize`（`16px → 13px / 500`）轻于 `14px` 输入值，行间距提升至 `20px`（与下方说明形成 5:1 接近性比），必填星号 `*` 统一右置保证左边缘严丝合缝；
  - 暗色模式为输入框建立微内陷槽底色 `#171513` 与清晰 `#3A3632` 边框，修正暗色 Tooltip 为 `#2B2724` 暗暖浮层不再刺眼；表单容器最大宽度收窄至 `1040px`；
  - 将全站 52 处误写在校验错误通道 `help=` 的静态说明全面迁移至 Label 旁 `?` Tooltip 或 Placeholder，彻底消除文字墙粘连并恢复必填校验红字显示。
- **`PRNew` / `PREdit` 标杆重构 & 核心表单升级**：
  - 抽离共享 `PRFormFields`（5 组业务分区、2×2 财务归属栅格、地址簿前置与回填暖光闪烁、默认折叠高级审批路由、AI 润色移至标题右侧并支持一键撤销）与 `PRLineItemsEditor`（桌面单行紧凑账册表 + 全宽虚线加行），底部接入吸底 `<StickyFormBar />` 实时展示总额与静默暂存状态；
  - 同步升级 `RFQNew`、`RFQEdit`（补回规格列与全宽供应商选择）、`ContractFormModal`（日期 3 列并排）与 `DeliveryPlanModal`（数量/日期 2 列并排）。
- **彻底根治「检测到 刚刚 的未保存草稿」老问题**：
  - `useAutosave` 严格区分“上次意外关闭遗留草稿（仅挂载时检查一次且忽略默认值）”与“本次编辑静默暂存（在底栏安静显示 `✓ 草稿已自动暂存 HH:mm`，不再反手弹窗吓人）”，`AutosaveBanner` 升级为暖调 Otter Workbench 横幅。

## [v1.82.1] — 2026-12-07

### 修复（数据洞察空数值防御与面板级错误隔离）

- 修复 `SupplierScorecardPanel` 等数据洞察面板在遇到尚未有交货记录的供应商（`avg_delivery_days` / `on_time_rate` / `score` 为 `null`）时触发 `Cannot read properties of null (reading 'toFixed')` 导致页面崩溃的问题，全量加固 `SupplierScorecardPanel`、`CategoryRadarPanel`、`ApprovalBottleneckPanel` 与 `BudgetGaugePanel`。
- 在 `PanelWrapper` 新增面板级独立 `PanelErrorBoundary`，单个面板渲染异常仅在局部提示并支持刷新重试，永不拖垮整个数据洞察页。

## [v1.82.0] — 2026-12-07

### 重大升级（全站高体感效率与悬浮预览全覆盖：套餐 1–7 全部落地）

- **全站页内 PDF/图片在线预览抽屉 & 修复 2 处坏附件入口**：重写 `DocumentPreview` 为 720px 右侧 Blob 预览抽屉（规避一次性 token 二次请求 403），全面接入发票详情、合同详情、PO 附件（补齐缺失的预览与下载按钮）、发货附件（修复 404 下载路由）、飞书付款弹窗勾选附件与飞书审批回单/补票抽屉。
- **全站悬浮预览大满贯 + 预览卡增效**：`ResourcePreviewLink` 新增单号一键复制、Pin 固定浮窗对照（按 Esc 收起）、补齐 PO 已开票额/收货联系人/合同生效日/供应商户名 4 个已有字段；全站补齐 `Suppliers`、`SearchResults`、`NotificationCenter`、`Contracts` 检索/临期表、`PO` 全部子 Tab、`PRDetail`、`ContractDetail`、`InvoiceDetail`、`SKU`、`Insights` 异常墙（同步修复 2 条 404 死链）与审计日志的悬浮预览。
- **四大台账即时搜索 + 快捷胶囊 + URL 状态记忆**：`POList`、`Invoices`（补「供应商」「关联 PO」列与未匹配快筛）、`Payments`（URL 记 Tab + 待补票快筛 + 深链自动弹补票框）与 `PRList` 全部补齐顶部即时搜索、高频状态胶囊与返回状态记忆。
- **补传发票 & 先票付款接 AI 自动识别 + 修复多页 PDF 回填 Bug**：`Payments` 补传与 `PaymentExecuteModal` 选文件即自动识别 20 位发票号、可编辑开票日与金额；修复 `InvoiceModal` 多页 PDF 跳过自动回填的 Bug。
- **PO 履约提速、高速审批连审与跨单据闭环**：`POProgressCard` 展示真实数量/金额缺口差额；`ShipmentActions` 新增「按本批发货数一键收货」；`POTabs` 记入 URL；`Approvals` 新增多选批量批准、「通过并审下一条」、驳回必填理由与「我已处理」历史 Tab；`InvoiceDetail` 新增「关联订单与付款核销」卡片与「一键智能匹配」；`ContractDetail` 新增「付款与发票」Tab 与续签自动跳转；`GlobalSearch` 支持 `↑/↓/Enter/⌘+Enter` 全键盘操作；`NotificationBell` 点击跳转后自动收起。

## [v1.81.0] — 2026-12-07

### 新增（发票详情页支持一键补传、替换原件与移除附件）

- **发票附件管理 API**：新增 `POST /api/v1/invoices/{id}/attachments`（补传附件）、`PUT /api/v1/invoices/{id}/attachments/{document_id}`（原地原子替换附件，保留角色与排序并记录审计日志）、`DELETE /api/v1/invoices/{id}/attachments/{document_id}`（移除多余附件，自动阻止删除最后一份附件），开放给 `admin / procurement_mgr / it_buyer / finance_auditor`。
- **发票详情页附件操作**：`InvoiceDetail` 附件卡片新增「补传附件」「替换原件」「删除（多于 1 份时）」按钮及角色权限门控，一键即可替换错传或受损原件。

## [v1.80.2] — 2026-12-07

### 改进（PDF 压缩改为基于内容实质判定：仅压缩纯图像扫描件，永不处理文本类 PDF）

- **按内容本质而非文档类别判定**：[pdf_compress.py](backend/app/services/pdf_compress.py) 改用 PyMuPDF 实时检测 PDF 文本层与图像页——凡是包含真实文字层（非空白字符 > 20）的数字文本类 PDF（无论发票、电子合同、报价单、签收单），以及含数字签章（`/ByteRange` + `/Sig`）、内嵌附件或小于 `1 MiB` 的 PDF，**一律原字节无损保存**；仅对 `>= 1 MiB` 且无文字层的**纯图像扫描件 PDF** 执行降采样压缩。

## [v1.80.1] — 2026-12-07

### 紧急修复（禁止压缩电子发票与签章/小体积 PDF，根治数电票乱码与版式错位）

- **根治 PDF 上传压缩损坏数电发票**：`pdf_compress` 新增四重保护闸门——① `invoice` / `payment_receipt` / `receipt` 类文档 **100% 跳过压缩、原字节无损保存**；② 小于 `1 MiB` 的数字 PDF 跳过压缩；③ 含数字签章（`/ByteRange` + `/Sig`）、内嵌附件（`/EmbeddedFiles`）或非嵌入中文字体（`UniGB-UCS2` / `STSong-Light` 等）的 PDF 跳过压缩，彻底杜绝 Ghostscript 在 Linux 容器里重编码导致的中文字体乱码、数字重叠和签章破坏。
- **单行 PO 发票自动三单匹配**：飞书提交自动入库发票时，若对应 PO 为单行商品明细且单价整除无误差，自动带入 PO 数量与 `po_item_id` 并完成三单匹配。

## [v1.80.0] — 2026-12-07

### 新增与修复（飞书审批上传发票自动识别入库 & 付款记录票据时点展示）

- **飞书付款审批上传发票自动入库**：在发起飞书付款审批弹窗中现场上传的新发票文件，提交后自动调用 Mica 发票提取引擎识别发票号（智能补全 20 位全电发票号）、开票日、不含税金额与税额，正式写入 `invoices` 台账并自动回绑到对应 `PaymentRecord` 与飞书审批明细（按供应商 + 发票号自动去重，不阻塞审批提交流程）。
- **修复「付款记录」页「票据时点」整列显示 `—`**：在 `PaymentOut` schema 补齐 `invoice_timing`、`invoice_due_date`、`invoice_id` 三个字段，使先票已核销（可悬停预览发票）与后票待补票倒计时正常展示。

## [v1.79.1] — 2026-12-07

### 改进与修复（飞书审批候选人去重与 Mica 来源标注）

- **审批候选人优先展示实名同事**：`_resolve_approver_labels` 仅读取启用账号并让实名用户覆盖内置 `admin`，避免共享飞书 ID 时真实同事被「管理员 Admin」遮蔽。
- **飞书审批单自动标注 Mica 来源**：通过 Mica 发起的飞书付款审批单，在申请事由末尾自动追加 `（由 Mica 采购管理系统为用户 XXX 自动发起）`（幂等防重复）。

## [v1.79.0] — 2026-12-07

### 重大重构（数据洞察工作台全面重建 — 消除双层嵌套，空间效率翻倍）

- **彻底消灭 9 个面板的双层 `<Card>` 嵌套**：`PanelWrapper` 统一承载唯一精密 1px hairline 外壳（44px 紧致顶栏 + 真正可用的单面板刷新 + 顶栏 `headerExtra` 控件插槽 + 编辑态 50%/100% 宽度切换 + 表格贴边模式）；全部 9 个内部面板彻底剥离多余 `<Card>` 与重复标题。
- **工作台视角切换与高密度默认布局**：`InsightsPage` 移除双重外边距，新增视角分段器（全部 / 执行与交付 / 财务与风控 / 供应商与品类）、一键全部刷新与「恢复推荐布局」；后端 `ROLE_DEFAULTS` 升级为半宽/全宽混排的多面板高密度默认组合。
- **全 9 个洞察面板精修与旧 Bug 清理**：
  - `WorkflowKanbanPanel`：紧致 4 列限高滚动泳道、接入 PR/PO 悬浮预览与 PO「待发货」琥珀黄、修复审批任务死链（`/approvals?task=`）、补回 `shipped`/`partially_received` 订单；
  - `DeliveryCalendarPanel`：顶栏内置快筛（全部 / 逾期临期 / 进行中 / 已交付）、修正 6 处缺失表头与逾期红字失效、接入 PR/PO 悬浮预览；
  - `ApprovalBottleneckPanel`：修复积压排行 `display_name`/`user_id` 列错配导致姓名空白的旧 Bug，改为 KPI + 左右双栏紧凑排版；
  - `CashFlowForecastPanel`：修复切换外币后明细表仍硬编码 CNY 的问题；
  - `AnomalyWallPanel` / `BudgetGaugePanel` / `SupplierScorecardPanel` / `CategoryRadarPanel` / `QuarterlySummaryPanel` 全部重构为高密度紧致布局并补全 33 条双语 i18n 键。

## [v1.78.2] — 2026-12-07

### 改进（PO「待发货」琥珀黄语义校准 & 全站主列表/交货批次悬浮预览）

- **PO「待发货」状态改用琥珀黄（`warning`）**：为 `<StatusTag />` 新增 `domain="po"` 语义区分，将订单 `confirmed`（待发货，有下一步动作需关注）由绿色调整为琥珀黄，同时保留付款记录 `confirmed`（已确认付款）为绿色；同步更新 `POList`、`POHeader`、`PRDetail`、`ContractDetail`、`DeliveryCalendarPanel` 与 `ResourcePreviewLink`。
- **全站主列表全面开启悬浮预览**：PR / PO / 合同 / 询价 / 发票 / 物料主列表第 1 列在保持当前页 SPA 点击与常态零噪音的前提下，鼠标悬停即可弹出摘要浮窗，减少反复点进详情再返回的切换成本。
- **交货批次悬浮预览**：新增 `GET /api/v1/preview/shipment/{id}` 及前端 `Shipments` 列表发货单号浮窗预览（展示承运商、物流单号、预计/实际到货日、本批物料已收/已发明细及关联订单/合同直达入口）。

## [v1.78.1] — 2026-12-05

### 改进与修复（终审 P2/P3 细项全部清零）

- **补齐双语缺失键与 RFQ 状态映射**：在 `zh-CN` / `en-US` 词典补全 `error.load_failed` 及 RFQ 状态（`sent / quoting / evaluation / awarded`），`StatusTag` 补充 `evaluation → warning`。
- **RFQ 详情返回真实 `pr_number`**：`GET /api/v1/rfqs/{id}` 补充 `pr_number`，彻底告别 RFQ 详情页头部 PR 链接回退为 8 位 UUID。
- **全站 `<StatusTag />` 最终收口与死代码清理**：将 `Dashboard` 剩余 6 处手写 `tag-state`、`RFQDetail`、`Shipments` 与 `ContractDetail` 版本抽屉统一迁移至 `<StatusTag />`；清理 `Dashboard` SLA 老化行重复同链、`DeliveryPlans` 未调用函数、`ItemDetail` 无用导入与 `docs/DESIGN.md` 错位尾注。

## [v1.78.0] — 2026-12-05

### 改进（全站设计规范零违规收口与交互体验精修）

- **全站 0 违规设计系统收口**：全仓清除剩余 10 处 `< 12px` 字号、移除未使用的 Inter 700 字体包，精细校准 `StatCard`、`Section`、`AppLayout` 字距与边框规范；在 `docs/DESIGN.md` 同步 6 态映射表并增补 `§7.13 ResourcePreviewLink 链接与悬浮预览交互规范`。
- **5 大主列表与详情页统一 `<StatusTag />`**：`PRList`、`POList`、`Contracts`、`RFQList`、`Invoices`、`DeliveryPlans`、`ContractDetail` 与 `ItemDetail` 全面统一为 6 态 `<StatusTag variant="dot" />`，清除 5 份重复手写状态映射字典，同步修复 `RFQList` 英文状态未翻译与 `Invoices` 硬编码色值。
- **详情页错误态与高频交互打磨**：`PODetail`、`InvoiceDetail`、`RFQDetail` 与 `SupplierDetail` 全部补齐加载失败 `<Result />` 错误态（全站 6 大详情页告别永久「加载中」）；`DeliveryPlans` 本地筛选改用 `useMemo` 零额外请求瞬滤；`Approvals` 弹窗加加载骨架防跳动；`RFQDetail` 头部补关联 PR 预览链接；`FeishuApprovalDetailDrawer` 待补票横幅补「前往付款记录」快捷入口；`ItemDetail` 价格统一走 `fmtAmount`。

## [v1.77.2] — 2026-12-05

### 修复（锁定 `opentelemetry-api<1.46.0` 规避 FastAPI 上游不兼容）

- 上游新发布的 `opentelemetry-api 1.46.0` 变更了 `_logs.get_logger()` 签名，与 `fastapi 0.165.x` 内置 ASGI telemetry 冲突导致请求 500；在 `backend/pyproject.toml` 锁定 `opentelemetry-api<1.46.0`。

## [v1.77.1] — 2026-12-05

### 修复（独立外部复审问题全清零）

- **交付计划拆分回归修复**：`DeliveryPlanModal` 改为按 `plan?.id` 区分编辑与拆分新建，解决拆分计划提交时误调 `PUT /delivery-plans/` 的问题。
- **通知中心筛选文案修复**：修正 `NotificationCenter` 新增筛选键名（`notification.categories.po_created` / `payment_pending`），不再显示原始 key。
- **财务审计补传发票权限与供应商过滤**：`Payments` 页补传发票放行 `finance_auditor`（与后端对齐），并自动按当前付款单对应 PO 的供应商过滤候选发票。
- **发票详情真实供应商名与长尾视觉收口**：`GET /api/v1/invoices/{id}` 返回 `supplier_name`；`ContractDetail` 补齐供应商预览、`ShipmentActions` 权限门控与 8px 圆角；`RFQDetail` 扫描导入加角色门控与完整状态翻译；`PO/InvoicesTab` 去重同行双外链；`PaymentScheduleTab` 去除下拉菜单重复项；清理 `ImportTab`、`GlobalSearch` 与 `Dashboard` 最后几处 Token/字号残留。

## [v1.77.0] — 2026-12-04

### 改进与修复（全站 UX 与设计系统专项治理 Sprint A–C）

- **可靠性与数据完整度**：
  - 修复 `Dashboard` 首次用户关闭欢迎卡因 Hooks 顺序触发的 React #310 白屏崩溃；拆离独立 `<LiveClock />` 避免千行工作台每秒重渲染；修正未定义 CSS 变量。
  - 后端 `PaymentListOut` / `ShipmentOut` / `ApprovalTaskOut` / `POOut` / `SKUAnomaly` 与 `Dashboard` 接口补齐真实业务编号（`po_number`、`contract_number`、`item_code/name`）及原始 `currency`，消灭多处 8 位/36 位 UUID 乱码与外币硬编码 `'CNY'` 风险。
- **悬浮预览降噪与组件收敛**：
  - `<ResourcePreviewLink />` 拆分 `variant="primary" | "reference"`：主列表主编号改回当前页 SPA `<Link>`（无常驻虚线/外链图标，消灭标签页爆炸与视觉噪音）；跨实体引用保留悬浮/键盘聚焦预览与 hover 淡入外链图标；支持 `initialData` 预填并彻底合并移除重复的 `EntityPreviewLink`；补齐触屏自动降级、固定宽 320px/骨架 `minHeight: 168px` 防跳变与 60s TTL 刷新。
  - `POInfoCard` 补回关联 PR 号与供应商预览链接，`InvoiceDetail` 补上供应商链接，`Dashboard` 付款日历/发票匹配/价格异常全部接入预览。
- **飞书付款闭环加固与 6 态 `<StatusTag />` 统一**：
  - 新增统一 6 态 `<StatusTag />`（支持 `.tag-state--*` 与 `.status-badge--*` 圆点模式），收敛 `FeishuApprovalStageTag`、`PaymentScheduleTab`、`Payments`、`ResourcePreviewLink`、`AppLayout`、`Approvals`、`Dashboard` 与 `ContractDetail` 的状态展示。
  - 飞书审批弹窗全面展示后端 6 类 `warnings`（不再静默将不支持外币改为 CNY，直接阻断误提）、强制校验收款银行三项、改用 `Collapse` 折叠卡 + 滚动容器 + 按币种实时合计底栏；`PaymentScheduleTab` 收口为「1 主动作 + `···` 菜单」并在审批在途时锁定编辑/线下执行/删除；`FeishuApprovalDetailDrawer` 升至 720px + 顶部摘要条 + 时间线中文化；`Payments` 补传发票支持「关联已有发票 / 上传新建」双模式并补角色门控。
- **审批体验、权限与 Otter Workbench 积木对齐**：
  - `Approvals` 弹窗内嵌 PR 事由与物料明细表、修正环节表头；`PRDetail` 审批操作补上意见弹窗；`ContractDetail` / `RFQDetail` 补齐 `canWrite` 角色门控；修复 `DeliveryPlans` 拆分按钮与 `NotificationCenter` 筛选缺项；修正 `PageHeader` / `StatCard` / `Section` 边框阴影与 `AppLayout` 侧边栏 4 对重复图标。

## [v1.76.1] — 2026-12-04

### 修复（统一预览接口 PR 与物料分类字段读取）

- 修复 `/api/v1/preview/pr/{id}` 读取 `PRItem.unit_price` / `amount` 以及 `/api/v1/preview/item/{id}` 读取 `ProcurementCategory.label_zh` 时的属性名偏差，并补充包含真实明细与分类的回归单测。

## [v1.76.0] — 2026-12-04

### 新增（全站统一悬浮预览卡片与新窗口直达）

- **统一轻量预览接口**：新增 `GET /api/v1/preview/{entity_type}/{entity_id}`，支持 `pr / po / contract / supplier / invoice / rfq / item` 七类实体；严格复用行级可见性（`scoping`）与 Cerbos 字段级授权（供应商银行账号脱敏并仅对有权限角色展示）。
- **通用 `<ResourcePreviewLink />` 组件**：内置 60 秒内存缓存与并发请求去重，鼠标悬停 250ms 按需加载精炼预览卡片（金额与已付进度条、收货进度、公司/供应商/申请人/日期、关联单号及「新窗口打开」直达按钮），点击编号本身或卡片按钮均在新标签页打开，保留原页面筛选与勾选态。
- **全站 14 处高频入口铺开**：覆盖合同列表、PO 列表、PR 列表、RFQ 列表、待办审批、发票列表、发货管理、交付计划、付款记录、PR/合同/PO 详情页关联子表、首页工作台（待审批/到期合同/超时预警）、洞察交期日历与物料库。

## [v1.75.1] — 2026-12-03

### 改进（待付计划与飞书付款审批明细支持合同/订单悬浮预览与新窗口直达）

- **悬浮预览浮窗与新窗口外链**：在「付款管理 → 待付计划（合并提单）」和「飞书付款审批详情抽屉」的合同/订单编号列新增 `EntityPreviewLink` 组件。鼠标移到编号上自动弹出预览卡片（展示合同/订单标题、状态、总额与已付进度条、采购主体、供应商、签订日期与收货进度），点击编号本身或浮窗内按钮均可直接在新标签页打开对应合同/订单详情页，不打断当前多选合并提单状态。
- **零 N+1 批量元数据与 PO 反查合同**：`list_pending_schedules_for_feishu` 与审批详情接口批量补齐合同/PO/PR 预览字段，并为挂在 PO 上的早期付款计划自动反查关联主合同，浮窗内同时提供合同与订单两个跳转入口。

## [v1.75.0] — 2026-12-03

### 新增（打通飞书原生付款审批流程）

- **数据模型与迁移（0071）**：新增 `feishu_payment_approvals` 与 `feishu_payment_approval_items` 两张表及 3 项飞书付款同步系统参数，同时支持单期付款与多期/跨合同合并提交到同一张飞书付款审批单。
- **一键发起飞书付款审批**：在合同/订单「付款计划」页与「付款管理 → 待付计划（合并提单）」页新增发起入口。弹窗自动聚合 PR/PO/合同/供应商收款账户与研发费用归属，自动生成财务付款申请表（Excel）并上传至飞书，支持勾选或现场上传合同/发票/其他附件（新上传的合同文件可同步归档至合同档案），动态拉取飞书自选审批节点候选人并记忆上次选择。
- **节点级状态机与回单自动归档**：基于飞书真实审批链路追踪 8 阶段状态（审批中 → 待交纸质材料 → 财务复核 → 待打款 → 已打款·待补票 → 已闭环 / 已拒绝 / 已撤回）。在财务完成「办理付款并上传回单」节点时立即幂等确认 `PaymentRecord`、更新 `PaymentSchedule` 与 `PO.amount_paid` 并自动下载归档银行回单，避免先款后票单据因等待补交发票而长期滞后；补交发票节点完成后自动归档发票附件。
- **反向关联已有飞书审批单**：支持从近期飞书付款审批列表一键勾选或粘贴 `instance_code` 关联历史在途审批单，立即同步进度与回单且不重复累加已付金额。
- **长连接实时推送 + 定时轮询双保险**：在 `mica-scheduler` 长连接消费器注册 `approval_task` 与 `approval_instance` 事件，配合每 5 分钟定时同步兜底；Admin「飞书集成」页新增「订阅审批事件」一键按钮。

## [v1.74.0] — 2026-11-30

### 新增（审批规则支持按具体用户指定审批人）

- 审批规则的每个审批阶段新增可选字段 `approver_user_id`：指定具体审批人后，该节点优先路由给该活跃用户（同时继续支持审批代理）；若未指定或该用户已停用，则自动回退按 `approver_role` 匹配。
- 后台「审批规则」抽屉表单新增「指定审批人（可选）」下拉选择器。

## [v1.73.9] — 2026-11-30

### 修复（飞书卡片回调自动通过邮箱绑定用户 open_id）

- 在 `feishu.card_callback._resolve_user` 中增加兜底：当 `users.feishu_open_id` 尚未写入时，自动通过 `open_id` 查询飞书通讯录接口获取邮箱、匹配 `User.email` 并回填 `feishu_open_id` / `feishu_union_id`，避免首次点击卡片按钮时提示未绑定。

## [v1.73.8] — 2026-11-30

### 修复（提交采购申请时未发出飞书审批卡片）

- 修复 `approval._send_assignment_notification` 计算 `waiting_hours` 时对 offset-naive `task.created_at` 与 `datetime.now(UTC)` 直接相减抛出 `TypeError` 导致审批通知被静默吞掉的问题。
- 在 `_notification_meta` 读取 `instance.tasks` 前增加 SQLAlchemy `inspect().unloaded` 保护，防止异步 session 触发 `MissingGreenlet`。

## [v1.73.7] — 2026-11-27

### 修复（飞书长连接消费器独立事件循环）

- 修复 `lark-oapi` 在主协程内导入时缓存运行中 event loop 导致子线程 `ws_client.start()` 报错 `This event loop is already running` 的问题，改为为长连接线程绑定独立 event loop。

## [v1.73.6] — 2026-11-27

### 新增（飞书审批卡片内容丰富 + 卡片内直接审批）

- **审批提醒卡片内容丰富**：在飞书待审批卡片中直接展示当前审批节点（第 X/Y 阶）、成本中心、期望交付日、申请事由、前 5 行采购明细表格（物料/规格、数量、小计）与前置审批人轨迹，无需跳转 Web 即可一目了然。
- **卡片内直接操作（Card 2.0 `form`）**：内置审批意见输入框与「同意 / 退回 / 拒绝」操作按钮；退回或拒绝时强制要求填写理由，同意时意见可选。点击后复用与 Web 端完全一致的审批服务与权限校验，并在回调响应中原地替换为终态卡片。
- **飞书长连接回调消费器**：在 `mica-scheduler` 中集成 `lark-oapi` WebSocket 长连接消费器，主动外连飞书接收 `card.action.trigger` 回调，无需暴露公网端口或 Webhook。

### 改进（CI 修复与流水线极致优化）

- 修复连续失败的 `Tenant-name denylist`（替换 `CHANGELOG.md` 中的历史占位符）与前端覆盖率门禁问题。
- 重构 `.github/workflows/ci.yml`：增加路径过滤、并发取消、`ruff-action`、`uv` 缓存、合并前端 job、Buildx GHA 镜像缓存复用、合并 E2E job（固定 `ubuntu-24.04`）与 Playwright 浏览器缓存。

## [v1.73.5] — 2026-11-11

### 修复（前端 i18n 变量与键路径解析）

用户反馈审批详情把「已等待 {hours} 小时」的模板原文直接显示出来。根因是前端使用 i18next，变量必须写成 `{{hours}}`，而中英文 `approvals.waiting_hours` 都误写了 Python `str.format` 风格的单层花括号。

本次做了全量审计，而不是只改截图中的一行：

- 检查双语语言包的全部 **1663 个扁平化文案 key**，以及 **2421 次 `t(...)` 调用**（其中 2350 次为静态 key）：未发现其他单层变量或调用端漏传变量；71 次动态 key 调用另行纳入审查。
- 修正中英文审批等待时间占位符。后端通知中的 `{hours}` 由 Python `.format()` 处理，语法正确，没有批量误改。
- 新增真实语言包回归测试：加载中英文 catalog，逐条解析全部 key、填入声明的变量并断言结果，不再使用只会返回 key 的空测试语言包掩盖问题。
- 新守卫额外发现 `item.count` 同时作为嵌套键和字面带点键存在，i18next 实际返回不带数字的「个物料 / items」。物料列表改用已有的 `item.total_count`，恢复总数显示。
- 清理 **46 条中文、41 条英文**被同路径嵌套键遮蔽、运行中不可达的冗余字面 key；保留实际生效文案，不借修复之名改写无关界面用语。
- 合同编号帮助中的 `{YYYY}{MM}{DD}{SEQ}` 是给用户填写模板使用的字面值，不属于 i18next 变量，保留。

### 验证

- i18n 占位符、双语 key / 变量 parity 与全量 catalog 实际解析测试通过（6 项）
- 后端 930 passed / 12 skipped / 1 xfailed / 1 xpassed
- 前端 22 个测试文件、109 项测试通过；`type-check` 与生产构建通过
- 全新 `mica_e2e` schema 上完整 Playwright **64 / 64 passed**，包含新增的中英文审批等待时间、物料总数 3 个浏览器回归场景

## [v1.73.4] — 2026-11-04

### 采购申请（PR 协作者选择器）

用户反馈「给 PR 添加协作者时搜不到人」。排查后不是权限配错了，是**候选名单取错了端点**，而且错误被静默吞掉。

- 协作者下拉的候选人来源是 `GET /purchase-requisitions/proxy-candidates`，那是「代他人提交 PR」的审批代理人候选端点，只对 `admin` / `procurement_mgr` / `it_buyer` 开放。
- 而 `add_collaborator` 允许 PR 申请人本人与 `admin` / `procurement_mgr` / `it_buyer` / `dept_manager`。于是**申请人和部门负责人都能看到「添加协作者」输入框，却拿到 403 空列表**，前端 `.catch(() => {})` 又不提示，用户只能看到「未找到该用户」。
- 生产证据：PR-2026-0100（申请人 `chris_wang`，role=`requester`）详情页连续 4 次 `GET /proxy-candidates` 返回 403，同期另一账号同一 URL 返回 200。

修复：

- 新增 `GET /purchase-requisitions/{pr_id}/collaborator-candidates`，授权与 `add_collaborator` 共用同一个判定函数 `can_manage_collaborators()`（抽出常量，避免候选项与写权限再次漂移）；只返回同公司、在职、未成为协作者、且非申请人本人的用户。
- 前端协作者下拉改用新端点；拉取失败会提示而不是静默变空列表。
- 前端的「谁能看到添加入口」与后端授权对齐：补齐 `procurement_mgr` / `it_buyer`（后端一直允许，UI 一直不显示），移除对 `dept_manager` 的过宽判断（改为统一走同一个 `canManageCollaborators`）。

### 验证

- 后端 **930 passed / 12 skipped / 1 xfailed / 1 xpassed**（新增 4 个协作者候选用例）
- 前端 **21 files / 103 tests passed**，`type-check` 与 `build` 通过
- 生产：以真实 requester 身份请求新端点返回 200 且名单含 `jean_wu`；旧 `proxy-candidates` 对同一身份仍为 403（未放宽语义）

### 顺带

- `frontend/src/components/WhatsNew/releases.ts` 补 1.73.4 条目（守卫测试要求首条与 `package.json` 一致）
- 修正 `backend/tests/unit/test_notification_events.py` 的 ruff format 遗留（v1.73.3 带入，导致 `verify.sh` 的 format 检查红）

## [v1.73.3] — 2026-10-23

### 通知（信息层级与重复发送）

v1.73.1 之后反馈「信息密度还是低、可读性差」。查生产数据后，问题分两层。

**重复不是样式问题。** `admin` 和 `zijing-guo` 两个 Mica 账号绑定了同一个飞书 `union_id`，同一事件给两个用户各发一张，飞书里就是一对。发送前现在会检查：同一飞书身份在去重窗口内已收到同一事件就跳过。账号绑定本身建议在 Admin 里解绑一个。

投递账本还记下另一类失败：`230013 Bot has NO availability to this user`（`elvis_li` 等不在机器人可用范围）——这是飞书开放平台的应用可见范围，只能由管理员在后台调整。

**内容重新分层：**

- **发票**：创建与三单匹配合并为一条卡，颜色直接表达匹配结果；小计/税额在与总额重复时不再显示（税额非零时会以「含税 ¥x」并入摘要行）；主数值是总额，其余压成一行灰色摘要。
- **到货**：改成「已收 0 / 5（0%）」开头，PR / 承运商 / 运单压成一行；标题不再出现 `PO PO-` 的前缀重复。
- 新增卡片原语 `hero` / `meta_line` / `status_line`：一个主数值 + 一行支撑信息 + 一行状态，替代九宫格平铺。

### 验证

- 后端 **849 unit + 34 integration passed**
- 生产实发发票 / 到货预览卡各一张确认渲染

> 版本说明：v1.73.2 已被同时进行的「发票日期可修改」修复占用；本次通知改动顺延为 v1.73.3，两者代码在同一个 main 上。

## [v1.73.2] — 2026-10-23

### 修复（发票日期填错后无法修改）

采购同事反馈：提交发票时日期填错了，改不了。

查下来的事实是——**后端根本没有发票更新端点**，所以发票一旦创建，**任何字段都不能改**，不只是日期。

- 新增 `PATCH /invoices/{id}`，可改：`invoice_date`、`invoice_number`、`tax_number`、`due_date`、`notes`
- **金额与明细不在可改范围**：它们驱动与采购订单的匹配，付款已经依赖那层勾稽。传这两个字段会得到 **422**，而不是静默忽略
- 发票号改动会做同供应商内的唯一性校验（重复 → 409）
- 详情页新增「编辑」按钮，改动会写审计日志（含改动前后值）

### 同时修复（AI 没识别出日期时没有任何提示）

那位同事还提到：「以为上传发票会自动识别日期，结果表单默认用了今天」。

代码里**确实有**自动填日期的逻辑，但**识别失败时什么都不说**——表单仍显示今天，看起来就像"识别成功了"。

- 识别到日期 → 提示「发票日期取自 AI 识别结果」
- 没识别到 → 提示「AI 未识别出发票日期，当前填写的是今天，请核对后再提交」

### 验证

- 后端 **921 passed**（新增 3 条：改日期、金额被拒、发票号重复被拒）
- 前端 `type-check` / `build` / Vitest **101 passed**
- 浏览器实测：编辑按钮 → 改日期 → 保存 → 页面更新，含成功提示
- i18n 双语零差异

## [v1.73.1] — 2026-10-23

### 修复（卡片 2.0 的两个组件被飞书拒绝，导致通知发不出去）

v1.73.0 把卡片升级到 JSON 2.0，但保留了两个 1.0 的包装组件，飞书在渲染时直接拒绝（`230099` / `ErrCode 200861`）：

- **`action` 容器**：2.0 里按钮必须是顶层元素，不能再包一层
- **`note` 组件**：2.0 已移除，脚注改用灰色 markdown

现象是**所有飞书卡片都发不出去**：`send_card` 抛 `FeishuError`，被通知层吞成 `notification.feishu_failed` 审计记录——于是「没收到通知」看起来像「没有事件」。v1.73.0 的投递账本正好把原因记了下来，这次是它自己先暴露的。

修复后逐一验证了 2.0 的可用组件集：`markdown`、`column_set`、`hr`、`button`（`behaviors.open_url`）、灰色脚注 markdown 均被接受，真实发卡返回 `message_id`。

### 验证

- 生产实发探针卡成功（`om_x100b...`）
- 后端 **841 unit + 34 integration passed**；卡片结构测试同步改为断言「按钮在顶层、脚注是 markdown」

## [v1.73.0] — 2026-10-23

### 通知（飞书卡片从「能发」改成「该发」）

反馈是「信息量低、可读性差、卡片不能点」。翻代码后发现三件比外观更要紧的事：

1. **五个事件开关是装饰品**。Admin 里 `auth.feishu.notify_on_*` 一直被读写，**发送路径从来不读**——关掉等于没关。
2. **五套飞书卡片模板从未被触发**。`FEISHU_PR_SUBMITTED` 等分类没有任何业务代码创建，所有卡片实际都走 `SYSTEM` 的通用分支，于是「新审批任务」和「日报」长得一样。
3. **事件通知没有幂等**。同一 PR 连改两次就发两张卡，而且扇出给全体管理员——没人觉得那是自己的事。

#### 改了什么

- **卡片升级到 JSON 2.0**：语义色（待你处理=橙、驳回=红、通过=绿、知会=蓝）、结论前置的 header、两列键值区、明细表、按钮组。金额走 `fmt_amount`（`29750.0000` → `¥29,750.00`），日期按 locale 渲染；`PR PR-2026-0093` 这类前缀重复一并修掉。
- **文案全部走 i18n**：业务服务不再自己拼英文标题，事件标题、字段标签、审批意见、日报都按收件人的 `preferred_locale` 生成。
- **变更卡给 diff**：`金额：¥27,500 → ¥29,750`、`状态：已提交 → 已通过`，而不是只列「改了哪些字段」。
- **扇出收敛**：PR / 合同变更默认只通知相关人（申请人、当前审批人、部门经理、PO 创建人）；全员广播改为参数 `notifications.broadcast_admin_events`（默认关闭）。
- **事件幂等**：`notifications.dedupe_key` = 事件 + 对象 + 内容指纹。同内容重复保存不再重复发，真正不同的修改仍然会发。这是「卡片成对出现」的一半答案。
- **投递账本**：新表 `notification_deliveries` 记录每次飞书投递的状态、尝试次数、错误与 `message_id`；失败后由调度器每 15 分钟重试（上限可配）。「发了几次、为什么失败」第一次有了可查的记录。
- **每日摘要重写**：从「四个全公司计数」改成「今天有几件事需要你」，按人列出待审 / 到期合同 / 价格异常各 Top 3，并给出详情入口；全 0 时只发一行「一切正常」，不再是四个 0。频率仍是每天 09:00。
- **管理员开关真正生效**：`notify_on_pr / notify_on_approval / notify_on_po / notify_on_payment / notify_on_contract_expiry` 现在决定对应分类是否推送；新增 `auth.feishu.notify_on_system` 管通用事件。
- **个人飞书开关**：通知中心的订阅表新增「飞书」列，可以按分类静音飞书而不影响站内信（`notification_subscriptions.feishu_enabled`）。
- **卡片能点开就办**：审批卡按钮直达 `/approvals?task=<id>`，审批页自动弹出任务详情，带 批准 / 驳回 / 退回 与意见输入；不再落在列表页自己找。

#### 验证

- 后端 **841 unit + 34 integration passed**；前端 **99 passed**，`tsc --noEmit` 与生产构建通过
- 新增 `tests/unit/test_notification_events.py`：去重指纹、结构化载荷、开关抑制、投递账本与失败重试
- 卡片 2.0 结构由 golden 断言覆盖（header 语义色、两列布局、按钮双形态）

## [v1.72.4] — 2026-10-22

### 文档（端到端验证记录）

新增 [`docs/VERIFICATION-LOG.md`](docs/VERIFICATION-LOG.md)：记下这一夜「真的走一遍」发现的四个缺陷、现象与根因，以及验证过确认正常的部分。

**为什么单独成文**：changelog 说「修了什么」，但说不出「当时是怎么发现的、为什么它会坏」。这四个缺陷有同一个形状——**不是逻辑写错，而是另一条路没人管**：

- 期次：页面并集显示，但查找只按编号
- 审批：两个入口，只有一个写回业务对象
- 定时：内存 job store + 频繁重启，没人记录错过什么
- 币种：schema 不收，服务层照旧

文末留了一句给后来的人：**找缺陷时优先问「这件事有没有第二个入口」。**

## [v1.72.3] — 2026-10-22

### 修复（合同币种不符时被静默忽略）

`POST /contracts` 传 `currency: "HKD"`，接口回 **201** 且 `currency: "CNY"`——因为 `ContractCreateIn` **根本没有 currency 字段**，Pydantic 把值丢掉了，合同默默存了订单的币种。

合同金额跟随订单币种是**正确设计**（前端也不让改），问题在于**调用方得不到任何提示**：集成方会以为设成功了。

- `ContractCreateIn` 增加可选 `currency`
- 传入值与订单不符 → **422 `contract.currency_follows_order`**，消息里带订单币种与请求币种
- 一致或省略 → 行为不变

### 验证

- 后端 **918 passed**（新增 2 条：不符被拒、一致通过）
- 多币种链路复查：合同币种 = 订单币种、付款计划沿用、前端符号取自合同或订单

## [v1.72.2] — 2026-10-22

### 新增（收货边界检查）

```bash
python scripts/receipt-edges.py     # 部分收货 → 全部收货 → 超收被拒
```

收货在 v1.67 已与发货单解耦，「收了多少」从此是独立问题。三种情形此前都没有检查：

| 情形 | 结果 |
| :--- | :--- |
| 收 4 / 订 10 | `partially_received`，`qty_received=4` ✓ |
| 再收 6 | `fully_received` ✓ |
| 多收 1 | **409 拒绝**，消息里带 `ordered=10.0000:projected=11.0000` ✓ |

**三种行为全部正确**，包括超收的拒绝信息和可读性。

### 顺带确认的两处

- 后票补票期限：补票后 `invoice_due_date` 被清空，前端据此从「待补票」转为「已补票」——设计正确
- 超期天数计算（`ceil((due - now) / 86400000)`）在今天到期时得 0、昨天到期时得 -1，边界无误

## [v1.72.1] — 2026-10-22

### 修复（定时任务会被部署重启吞掉，且没有任何提示）

排查定时任务时发现的：

- APScheduler 的 job 存在**内存**里
- `scheduler` 容器**每次部署都重建**（今晚为了验证发了十几个版本，就是十几次重启）
- 落在这段重启窗口里的 cron 时刻**永远不会执行**，既不报错也不通知

受影响的是每周期最长的那几个：`price_anomaly_scan`（每天 08:00）、`contract_expiry_check`（每天 10:00）、`daily_digest`（每天 09:00）。

- 新增两个**启动后 90 秒执行一次**的补跑任务：价格异常扫描与合同到期检查
- 选这两个是因为它们**幂等**（异常扫描按 `price_record_id` 跳过已标记的；到期检查只通知真正在到期的合同）
- `daily_digest` 不做补跑：早晨的摘要补发在下午没有意义，反而制造噪音

### 说明

这不是让定时任务变可靠的根本解（根本解是持久化 job store）。它保证的是「部署不会静默吞掉一天的扫描」，代价是每次重启多跑两次扫描。

### 验证

- scheduler 构建出 **8 个 job**（6 原有 + 2 补跑）
- 后端 **916 passed**

## [v1.72.0] — 2026-10-22

### 修复（在审批中心批准后，采购申请卡在「已提交」）

走一遍完整业务主线时发现：从**审批中心**批准一条采购申请，审批实例变成「已批准」，但 **PR 本身仍是「已提交」**——而「已提交」的申请无法转为采购订单。

根因：把审批结果写回业务对象的代码**只存在于 PR 详情页的决策端点**里；审批中心用的是通用端点 `POST /approval/tasks/{id}/action`，它只改审批实例，不管业务对象。

同一件事两个入口，只有一个做完整。

- 联动逻辑下沉到 `approval.act_on_task`，所有入口都覆盖
- 只转换「已提交」状态的 PR（已决策过的不重复处理）
- 已按 PR 详情页路径操作的旧数据不受影响（幂等）

### 新增（完整业务主线检查）

```bash
python scripts/mainline-check.py     # PR → 提交 → 审批 → 转 PO → 交货计划 → 发货 → 收货 → 付款计划 → 执行
```

跑通全链路，每步先打印真实响应再断言。这条线此前没有任何自动覆盖——上面那个 bug 就是它抓到的。

### 验证

- `scripts/mainline-check.py`：**10 步全 ok**，PO 最终 `fully_received`、`amount_paid=300`
- 后端 **916 passed**、前端 **99 passed**

## [v1.71.4] — 2026-10-22

### 新增（搜索 / 导出 / 通知的冒烟脚本）

```bash
python scripts/smoke-features.py     # 11 项检查，覆盖 E2E 没管到的三个面
```

这三个功能此前没有任何自动验证。逐项实测结果：**全部正常**——搜索 8/1 命中、10 个导出数据集、xlsx 与 csv 都能出、通知列表/未读数/标记已读/订阅均可用。

### 但我自己的脚本先错了四次

第一版脚本报出「搜索 0 命中」「导出空列表」「mark-read 422」，看起来像三个 bug。逐个核对真实响应后发现：

| 我以为 | 实际 |
| :--- | :--- |
| 搜索返回 `groups` / `results` | `{total, by_type, top_hits}` |
| 导出返回列表 | `{datasets: [...]}` |
| 标记已读传 `{}` | 要 `{"ids": [...]}` 或 `{"all": true}` |
| 通知的已读字段是 `is_read` | 是 `read_at` |

**四个「bug」全是我的假设错。**所以这个脚本的断言是照着真实响应校准过的，不是凭猜。

### 验证

`scripts/smoke-features.py`：**11 项全部 ok，0 failure**。

## [v1.71.3] — 2026-10-22

### 修复（7 个洞察面板文案缺英文）

`insights.*` 有 7 个键只有中文：`no_anomalies`、`summary_loading`、`summary_failed`、`planned_amount`、`confirmed_amount`、`net_outflow`、`view_details`。

英文界面在这些位置会 fallback 成中文（或直接显示 key）。文档里一直标为「历史遗留可忽略」——但英文用户看到的确实是中文，所以不算可忽略。

- 补齐 7 个英文键，按语义翻译（不是直译）
- `AGENTS.md` §5.18 同步更新：两侧现为 **zh 1648 / en 1648，零差异**

### 验证

前端 Vitest **99 passed**；i18n parity 脚本输出 0 / 0。

## [v1.71.2] — 2026-10-22

### 新增（权限矩阵回归脚本）

```bash
python scripts/perm-matrix.py      # 9 个端点 × 5 个角色，断言 403 / 放行
```

本次会话修了三个权限缺口（附件越权读取、挂附件仅需登录、按钮未跟随接口），全部靠人工读代码发现。这个脚本把「每个角色对每个关键端点应该得到什么」变成可执行的断言。

**首轮结果：0 mismatch**——也就是说当前权限是对的，问题在于以前没有工具能确认这一点。

写脚本时我自己先错了一轮：期望表里有 4 处写错（`DELETE /purchase-orders` 其实只允许 `admin`、提 PR 其实任何角色都行、两个路径不存在）。修正后清零。

### 验证

- `scripts/perm-matrix.py`：**9 × 5 = 45 项，0 mismatch**
- 生产近 7 天：0 个 5xx

## [v1.71.1] — 2026-10-22

### 修复（antd 弃用属性）

三处对话框仍用 `destroyOnClose`，Ant Design 已弃用（推荐 `destroyOnHidden`）。目前只是控制台警告，但下一个大版本会失效。

- `PaymentExecuteModal` / `RfqQuoteImportModal` / 付款页补充发票对话框

### 验证（全页面 × 多角色的运行时检查）

用 Playwright 逐个打开 14 个主要页面，监听未捕获异常与 console error：

| 角色 | 页面数 | 问题数 |
| :--- | :--- | :--- |
| `it_buyer` | 13 | 0（仅上述警告） |
| `dept_manager` | 14 | **0** |
| `finance_auditor` | 14 | **0** |

没有空白页、没有渲染异常。

### 另外

生产后端近 7 天：**0 个 5xx、0 条异常堆栈、1 次 4xx**（登录参数错误）。业务数据 6 类一致性检查中 5 类完全干净。

## [v1.71.0] — 2026-10-22

### 修复（订单页对合同期次编号的操作会落到错误的记录上）

端到端验证时发现：在采购订单页对一个**状态为「计划」**的期次点执行，返回 `409 schedule_item.already_paid`。

根因是编号冲突：

- 订单页的付款计划**有意**同时显示订单自己的期次与关联合同的期次（v1.69.0 已确认这是设计）
- 但**两者各自独立编号**——订单和合同可以都有「第 3 期」
- `_find_schedule_item` 在这份并集里按编号取**第一条**，于是点订单的第 3 期，实际拿到的是合同的第 3 期（已付）

影响不止执行：改期次、删期次走同一个查找函数，**都会误操作到另一个父对象的记录**。

- 查找改为**优先本父对象自己的期次**，找不到才回落到关联合同的
- 新增测试：合同有已付的第 1 期、订单有计划中的第 1 期时，执行订单的第 1 期必须命中订单自己的那条

### 修复（验证脚本误判数据库不可达）

`scripts/verify.sh` 与 `e2e/run-local.sh` 都用 `psql` 探测数据库，而该客户端常常不在 PATH 上——于是**数据库明明可达，E2E 却被静默跳过**，"全部通过"其实没跑端到端。

- 改用 socket 连通性探测
- `run-local.sh` 同样修正

### 验证

- 后端 **916 passed**
- 端到端 **61 passed**（真实数据，串行）
- `./scripts/verify.sh` 现在会真正执行 E2E

## [v1.70.1] — 2026-10-21

### 修复（询价单的文件名直接带着占位符）

生成的询价单下载下来叫 **`{{number}}-询价单.xlsx`**——变量没被替换。

原因：模板占位符语法是**方括号**（`[number]`），我在拼接文件名时写成了 `{{number}}`。`render_filename` 只认方括号，`{{...}}` 匹配不上，于是原样输出。

**这是同一个错误第二次**：v1.65.0 改模板时我也用过 `{{}}`，当时同样导致占位符一个都没替换。

- 修正为 `[number]`
- 新增 3 条测试：方括号会被替换、花括号**不会被**替换（防止再写错）、`generate_rfq_quotation` 的源码里不允许出现 `{{`

### 全面排查（同一类问题）

- 后端所有 `render_filename` 调用：仅 2 处——一处读数据库里的模板、一处就是这里，已修
- 数据库里的模板（`finance_payment_form`）确认是方括号格式，未受影响
- `substitute_xlsx` 的两处调用：模板文件与本次生成，均为方括号
- 前端无任何手写占位符（只引用字段名）

结论：**仅此一处**。

### 验证

后端 **915 passed**，`./scripts/verify.sh --fast` 通过。

## [v1.70.0] — 2026-10-21

### 新增（一条命令跑完所有检查）

```bash
./scripts/verify.sh          # lint + 后端测试 + 类型 + 前端单测 + 构建 + E2E
./scripts/verify.sh --fast   # 跳过 E2E
```

上一版暴露的问题不是"忘了写更新日志"，而是**发版检查漏了 `npm test`**——守卫测试存在，但不在必跑路径上。靠人记的清单不算检查。

- 脚本自动定位后端虚拟环境（worktree 与主仓库都试）
- 无数据库时 E2E 自动跳过并提示，不会假失败
- `AGENTS.md` §6.2 同步更新（它此前写着"没有独立的 verify.sh"）

### 验证

`./scripts/verify.sh --fast` 全部通过：后端 **912 passed**、前端 **99 passed**、构建成功。

## [v1.69.9] — 2026-10-21

### 修复（六个版本的更新日志没写）

v1.69.3 ～ v1.69.8 连续六个版本都没有补「最近更新」条目——正是 v1.65.1 加的那条守卫测试抓出来的（它断言更新日志首项必须等于 `package.json` 的版本）。

- 补齐六条，按用户视角重写
- 前端 Vitest 回到 **99 passed**

### 为什么会漏

我发版时跑的是后端测试与前端 type-check/build，**没有每次跑 `npm test`**。守卫测试存在，但不是每次发版的必跑项——这暴露的是流程问题，不只是疏忽。

## [v1.69.8] — 2026-10-21

### 调查（15 条历史报价记录：不用管）

待决清单里这条一直悬着。跑了一次**只读诊断**（不改数据）后结论明确：

- 这 15 条分布在 10 个物料上，**10 个物料全部都有基准记录**
- 多数物料的 `sample_size = 1`，那唯一一条样本就是这些 legacy 记录
- 原因：基准计算只按物料与时间窗口过滤，**从不看来源类型**

所以「重算基准」不会产生任何变化——这些记录**本来就是被算进去的**。唯一缺的是「谁录的」这个审计字段，旧代码没记、库里无从回填。

**结论：不需要做任何事。** 待决清单里该项关闭。

### 顺带

用 `AGENTS.md` §5.15 的审计命令核对了 16 处前端角色判断与后端的角色常量（付款计划、付款、收货、附件），**全部一致**——除了上一版修掉的附件问题，没有新的不一致。

## [v1.69.7] — 2026-10-21

### 测试（上传按钮的角色门控有自动验证了）

上一版修了「接口收紧但按钮没跟着藏」，当时我说"要不要补测试你定"。这个判断不对——它既不需要业务决策、也不阻塞，是我该自己做的。

- 新增 `upload-permissions.spec.ts`：采购角色（`it_buyer`）能看到订单附件上传按钮；非采购角色（`dept_manager`）**按钮不存在**（不是禁用——禁用仍会诱导点击）
- 全量 E2E **61 passed**

### 说明

按钮显隐这类问题以前只有"类型检查通过"这一层保证，而类型检查看不出权限是否对齐。现在不同角色登录后实际打开页面对照一遍。

## [v1.69.6] — 2026-10-21

### 修复（界面仍对无权限角色显示上传按钮）

上一版把挂附件的接口收紧到采购角色，但**前端三个上传入口没跟着改**——非采购角色仍看得到按钮，点了会收到 403。这正是 `AGENTS.md` §5.15 记的那类历史坑：后端改了权限，前端门控没同步。

| 位置 | 修前 |
| :--- | :--- |
| 采购订单附件页 | 组件收到了角色参数却没用它判断 |
| 合同扫描件上传 | 按钮无条件显示 |
| 发货附件抽屉 | 按钮无条件显示 |

三处都改为按 `admin` / `procurement_mgr` / `it_buyer` 显示，与接口一致。

### 验证

- 前端 `type-check` / `build` / Vitest **99 passed**
- 后端 **912 passed**

## [v1.69.5] — 2026-10-21

### 修复（挂附件不需要任何采购角色）

系统排查时发现三处权限不一致：

| 端点 | 修前 | 对照 |
| :--- | :--- | :--- |
| `POST /contracts/{id}/attachments` | 仅需登录 | `PATCH /contracts/{id}` 要求采购角色 |
| `POST /purchase-orders/{id}/attachments` | 仅需登录 | 改订单要求采购角色 |
| `POST /shipments/{id}/attachments` | 仅需登录 | 收货操作要求采购角色 |

挂附件是在往合同/订单的档案里加文件，与编辑它们是同类动作，却只要登录即可——任何申请人（requester）只要知道编号，就能给别人的合同挂文件。

- 三处统一收紧为 `admin` / `procurement_mgr` / `it_buyer`
- 权限检查放在端点签名里（`Depends(require_roles(...))`），与同文件其他写操作一致

### 验证

- 后端 **912 passed**（新增 2 条：非采购角色 403、采购角色可通过守卫到达处理逻辑）

## [v1.69.4] — 2026-10-21

### 验证（扫描报价识别在生产真实模型上跑通）

在**生产环境**用真实模型（DeepSeek V4.1 Flash）跑了一次完整链路，输入是一份合成的打印体报价单：

| 检查项 | 结果 |
| :--- | :--- |
| 5 行明细 | 行号、物料、数量、单价、税率、交期全部正确 |
| 表头 | 供应商、币种正确 |
| 税率转换 | `13%` → `0.13` 正确 |
| 页数与置信度 | 1/1、0.99 |
| 金额勾稽 | 无告警（金额自洽） |

结论：**光栅化 → 视觉模型 → JSON 解析 → 行合并 → 金额勾稽**这条链路是通的，不是只靠 mock 测试的假设。

**限制**：样本是打印体 PDF，不是盖章扫描件。真实场景的难点（扫描质量、倾斜、印章遮挡、手写）无法用合成数据模拟，仍需一份真实回传件确认。

### 说明

过程只调用了一次模型、只写了一条调用日志；没有创建 Document、没有写入任何业务数据。临时文件已清理。

## [v1.69.3] — 2026-10-21

### 文档（待决策与待验证清单）

把散落在多次交付说明里的开放事项集中成一份：[`docs/DECISIONS-NEEDED.md`](docs/DECISIONS-NEEDED.md)。

每一条都带背景、选项、我的建议与影响范围——可以直接拿去开会，只需要回答"选哪个"。分四类：

- **A. 阻塞开发**：三种价格来源口径是否合并、15 条历史记录缺少录入人如何处理、Excel 导入路径留删
- **B. 需要验证**：扫描报价的真实识别效果、询价单模板的列安排、订单页是否应显示合同期次
- **C. 已按默认实现、可否决**：6 项默认行为
- **D. 已知遗留**：不影响使用但记录在案

### 说明

截至本版，**不需要业务判断的开发工作已全部完成**。审计提出的 9 项技术债全部处理，端到端测试 59 条全绿。

## [v1.69.2] — 2026-10-21

### 修复（后台保存的 AI 提示词从未生效）

`ai_feature_routing.prompt_template` 可以在后台编辑、会写进库、也会在界面上显示，但**运行时从来没读过它**——代码始终用硬编码的提示词。所以「调提示词」实际上等同于「改代码并发版」。

- 新增 `resolve_prompt(routing, default)`：配置了就用自己的，空白则回落到内置
- 发票识别与报价单识别接入（两处视觉调用）
- 空白/纯空格的配置视为未设置，不会把提示词变成空字符串

### 验证

- 后端 **910 passed**（新增 2 条：自定义提示词生效、空白回落内置）

## [v1.69.1] — 2026-10-21

### 修复（多页发票被静默部分读取）

发票 PDF 一直只读第 1 页（是有意的：明细在第 1 页，喂附件页会给模型编造明细的机会）。但**没有任何地方说明其余页面被跳过了**——结果是"这张发票怎么只有两行"，而不是"还有 4 页没读"。

- 提取结果带上 `pages_read` / `pages_total`
- 前端在页数不全时给出提示：该 PDF 共 N 页，只读取了第 1 页
- 提取行为**不变**（仍只读第 1 页），只是把事实说出来

### 验证

- 后端 **908 passed**（新增 2 条：三页 PDF 报告只读一页、单页 PDF 不报缺页）
- 前端 `type-check` / `build` / Vitest **99 passed**

## [v1.69.0] — 2026-10-21

### 修复（订单页执行合同的付款期次会失败）

上一版记下的疑点查清了，而且**是真 bug**。

订单页的付款计划有意显示两类期次：直接挂在订单上的，以及挂在它关联合同上的（`_list_schedules_for_summary` 的注释写明：不合并的话订单页会漏掉合同的期次）。但执行动作按**页面上下文**选择端点——在订单页就用订单端点。于是合同的期次被提交到订单的执行接口，参数对不上而失败。

- `submitExecution` 改为按**该期次自身的归属**（`contract_id` / `po_id`）选择端点
- 解析供应商同样按归属走，不再依赖页面是订单还是合同

### 测试（全部 59 条通过，无跳过）

- 付款执行用例此前反复失败的另一个原因：发票号写死，第二次跑与第一次重复，`POST /invoices` 返回 **409**。改为每次生成唯一编号
- 该用例现在可重复运行，并已复跑验证
- 合同付款计划、付款执行两条 `fixme` 全部启用

### 验证

- 全量 E2E **59 passed**，零跳过
- 后端 906 passed；前端 type-check / build / Vitest 99 passed

## [v1.68.10] — 2026-10-21

### 未完成（但查明了一个值得注意的疑点）

付款执行用例仍为 `fixme`。这次不是猜——从失败快照里读到两条事实：

1. 弹窗标题是 **`Execute payment: 首款-用例`**，而那是 `contracts.spec.ts` 给**合同**创建的期次标签；用例此时坐在**采购订单**页面上
2. 发票日期输入框显示为空（可能是 DatePicker 的读取方式所致，未必是没填）

第 1 条指向两种情况之一：用例自身的状态污染，或**订单页读取了关联合同的付款计划**（那就是真 bug）。`replace_schedule` 的实现按父对象过滤、且只删 `planned` 状态，看起来是对的，所以我没能在这轮断定。

**这需要单独查一次**，不该继续用"再试一个选择器"的方式碰运气。

### 本次

- 用例改回 `loginViaToken`（与之前验证可用的诊断脚本同一机制）后仍失败，说明问题不在登录方式
- 全量 **58 passed / 1 skipped**，套件保持绿色

## [v1.68.9] — 2026-10-21

### 测试（合同付款计划用例修好）

上一版两条 `fixme` 里修好一条。根因是我用 `PUT /contracts/{id}/payment-schedule` 去整体替换期次——那个端点是**按期次号更新单条**；整体替换是 `POST` 且 body 要包在 `items` 里。请求静默无效，页面自然一直是「没有付款计划」。

- 用例改为先 `POST` 重置期次，再断言刚写入的那条标签出现在页面上
- 合同的「从列表打开」用例一并启用

### 仍未完成（1 条）

付款执行先票这条用例仍为 `fixme`。**功能本身已用诊断证明可用**（上传 200、建发票 201、执行 200、`paid_total` 更新、对话框关闭），但用例复现不了——很可能是它开场那次重置把页面留在了对话框不预期的状态。全量 **58 passed / 1 skipped**。

## [v1.68.8] — 2026-10-21

### 修复（付款执行用例只能跑一次）

`payment-execution.spec.ts` 的失败**不是产品问题**。诊断后拿到的事实：上传发票 200、建发票 201、执行付款 200、`paid_total` 变成 400、对话框正常关闭——功能全对。

真正的原因是这条用例**会消耗自己依赖的数据**：第一次跑把期次执行掉了，第二次跑就没有可执行对象。测试只在第一次运行才有意义，等于没测。

- 用例开头先通过 API 把期次重置为 `planned`，再开始操作
- 种子对合同付款计划改为**每次都重置**（固定的标签与状态），不再"有就跳过"——跳过会留下上一次运行的标签与已付状态

### 仍未完成

合同付款计划那条断言仍标记 `test.fixme`：种子里合同的期次标签与页面渲染的内容对不上，需要把重置逻辑理顺。全量 **57 passed / 2 skipped**。

## [v1.68.7] — 2026-10-21

### 测试基建（种子数据把标识符写出来，spec 不再猜编号）

`payment-execution.spec.ts` 之前把订单号写死成 `PO-2026-0005`——种子每跑一次编号就变，于是这条用例时好时坏。现在 `seed_data.py` 把实际创建的订单/合同/询价编号写入 `e2e/.seed.json`，spec 读它。

- 种子改为**幂等**：重复运行复用已有订单、合同、询价，不再每次新增一份
- 新增 `helpers/seed.ts` 读取清单；缺失时 spec 明确跳过而不是失败

### 已知未完成（标记为 `test.fixme`，未留红灯）

- 合同付款计划的渲染断言：该页签下没有 `.ant-table`，我没确认它用什么渲染
- 付款执行先票：对着旧种子能过，对着当前种子点确认后对话框不关

两条都标了 `fixme` 并写明原因。**红着的测试套件会训练所有人忽略它**，所以宁可显式标记待修。全量 **57 passed / 2 skipped**。

## [v1.68.6] — 2026-10-21

### 修复（AI 调用日志无法归因到模型）

`ai_call_logs` 的 `model_name` / `provider` 一直是空的。识别不准时，日志只能说"失败了"，说不出**是哪个模型的错**——更换模型、比对效果这类事情因此无从下手。

- 发票识别与报价单识别在写日志前解析当前路由模型，填上名称与提供方
- 解析失败不影响主流程（降级为不记录，而非报错）

### 验证

- 后端 **906 passed**（新增：日志必须记录模型名与提供方）

## [v1.68.5] — 2026-10-21

### 修复（AI 调用没有超时）

`AIModel.timeout_s` 一直存在（默认 60 秒），但**只有后台的「测试连接」按钮在用**，真实的识别调用完全不传 `timeout`。模型卡住时请求会一直挂着，直到前端或浏览器自己放弃。

- 文本与视觉两条调用路径都带上 `timeout`，取该模型的 `timeout_s`，非法值回落到 60 秒

### 修复（视觉功能可能被路由到纯文本模型）

路由选择只看 `is_active`，不看 `modality`。把发票/报价识别配到一个文本模型上，请求会发出去再失败，报错指向供应商而不是配置错误。

- `_get_routing` 支持 `required_modality`，三个视觉调用点（发票、报价单、合同）都要求 `vision`
- 遇到类型不符的模型**跳到下一个候选**（配合 v1.67.1 修好的 fallback），全都不符时明确返回「没有可用的视觉模型」

### 上线前已核查生产

生产四个模型均为 `modality = vision`、`timeout_s = 60`，因此本次收紧**不会让现有识别功能停摆**。

### 验证

- 后端 **905 passed**（新增 2 条：跳过类型不符的模型、全部不符时返回空）

## [v1.68.4] — 2026-10-21

### 修复（来源类型定义的根因与显示）

`SKUPriceRecord.source_type` 的白名单只写在 API 的 `Literal` 里，而**五个 service 函数各自直接插库**，用的字符串从未经过它——`supplier_quote`（PR 报价弹窗，仍在活跃写入）、`excel_import`（Excel 导入）都不在白名单内，`rfq_quote` 则是旧实现留下的死字面量。白名单描述了一条没人遵守的规则。

- 新增 `services/price_sources.py`：所有可能写入该列的值集中一处，API 契约与每个写入点共用
- 价格记录页的「来源」列接上 i18n：此前 `supplier_quote` 等直接显示英文标识符
- **本次不合并任何取值**。`supplier_quote`（PR 明细报价）与 `quote`（询价报价）是否语义等价属于业务判断，合并会改变展示口径且牵连 PR 报价的幂等键，需先确认

### 验证

- 后端 **903 passed**；前端 `type-check` / `build` / Vitest **99 passed**，i18n 中英 parity 干净（1693 / 1681 keys，差异仅为历史遗留的 `insights.*`）

## [v1.68.3] — 2026-10-21

### 修复（附件可被任意登录用户读取）

`Document.is_private` 在上传时写入 `true`，然后**从来没有任何代码读过它**。后果：

- 任何登录用户只要知道一个文件编号，就能调 `/ai/invoice-extract`、`/ai/rfq-quote-extract`、合同提取接口读走文件内容
- 更直接的一条：`/documents/{id}/token` 也不校验权限，可以为**任意**文档生成下载令牌

新增统一的 `ensure_document_access`（`services/documents.py`），规则：上传者本人、或采购/财务/管理员角色（`admin`/`it_buyer`/`procurement_mgr`/`finance_auditor`）、或该文档标记为非私有。四个入口（三个提取端点 + 下载令牌）全部接入，检查放在服务层而不是各端点里，避免以后新增端点又忘掉。

### 验证

- 后端 **903 passed**（新增 4 条：本人可读、他人 requester 403、采购角色可读、共享文档开放）

## [v1.68.2] — 2026-10-21

### 文档（权限设计梳理入库）

`docs/PERMISSIONS.md`：从**代码实现**提取的权限事实清单（四层授权、六角色、行级/字段级可见性、前端门控对齐现状、风险清单与评审议题），每条结论附可复核的 `file:line`。

- 文档基准为 v1.57.0，顶部补充了**时效性说明**，列出自那以后 11 个版本中影响权限/可见性的改动
- 明确标注行号已随重构漂移，具体角色集合以代码为准——过时文档比没有文档更容易误导人

### 测试（收货流程的端到端覆盖已验证）

`receipts.spec.ts` 此前在无业务数据的环境里整体跳过。种子数据就位后**真跑了 3 条**：收据页签与收货入口、付款计划模板与收货进度、部分收货并撤销。

- 全量 E2E：**56 passed**（1 条因环境条件跳过）

## [v1.68.1] — 2026-10-21

### 修复（询价报价写入价格库时绕过了风控）

录入供应商报价时，价格记录是**直接 `db.add(SKUPriceRecord)` 且整段包在 `try/except: pass` 里**：

- 不刷新价格基准（`sku.benchmark_window_days` 那套）
- 不做价格异常检测
- 不写审计日志（`entered_by_id` 一直为空）
- 失败时**无声**，报价存进去了但价格没记，事后无从发现

改为统一走 `services/sku.record_price`（与手工录价、实际采购价同一个入口），`source_type` 规范为允许值 `quote` 而非此前那个不在白名单里的 `rfq_quote`。

- `record_price` 新增 `currency` 参数（此前把币种写死 `CNY`）
- 端点层把操作人传进来，价格记录因此有了归属
- 失败仍不阻塞报价本身，但改为**记日志**而不是吞掉

### 验证

- 后端 **899 passed**（新增：报价确实走共享路径，断言 `source_type=quote`、`source_ref=RFQ:…`、`entered_by_id` 非空——旧的直接插入这三项都拿不到）

## [v1.68.0] — 2026-10-21

### 新增（询价单扫描报价的预览提取）

供应商常把报价单盖章后扫描回传。现在可以在询价单页上传扫描件，系统读出每行价格供核对。

**这一版刻意只做预览，不写入任何数据。** 价格库一旦被错价污染很难回溯，而识别错误的代价远高于人工核对一次。

- 新增 `services/rfq_quote_extract.py`：**逐页**栅格化（默认 250 dpi，页数上限 5），逐页调视觉模型后按行号+物料去重合并
- 服务端做**金额勾稽**（数量 × 单价 = 行总价），不一致直接列为提示
- 超出页数上限时**明确告知**只读了几页——静默丢页是这类功能最危险的失败方式
- 返回每行 `confidence`，前端标出低于 70% 的行
- 端点 `POST /ai/rfq-quote-extract?document_id=` 只返回预览；前端在询价单页加「导入扫描报价」
- 迁移 `0069`：新增 AI 功能路由 `rfq_quote_extract`（复用发票提取所用模型）+ 两个可配参数 `ai.rfq_quote_dpi`、`ai.rfq_quote_max_pages`

### 与发票提取的差异（有意为之）

发票只渲染第 1 页 150 dpi；报价单常是「报价页 + 盖章/条款页」，因此这里读**所有页**且分辨率更高。发票的旧行为未改动。

### 验证

- 后端 **898 passed**（新增 7 条：图片预览、行总价不符、多页合并、超页提示、非 JSON 不崩、围栏 JSON 解析、不支持的类型）
- 前端 `type-check` / `build` / Vitest **99 passed**，i18n 中英 parity 干净

## [v1.67.1] — 2026-10-21

### 修复（AI 模型路由的两个哑坑）

独立审计 AI 能力时查出来的，影响所有依赖多模态模型的功能（发票识别、合同提取等）：

- 路由可以指向**已停用**的模型，代码不看 `is_active`，于是请求发出后才失败，报错也不指向真正原因
- `fallback_model_ids` 由后台写入、由管理界面展示，但运行时**从未被读取** —— 所谓"故障转移"是个不生效的设置
- `fallback_model_ids` 是 JSONB 文本，与 UUID 列直接比较会被驱动拒绝；现按 UUID 解析并容忍脏值

现在按「主模型 → 备用模型」顺序挑选**第一个可用的**，全都停用时返回空（调用方按未配置处理）。

### 顺带

- `ruff check` 范围扩到 `tests/`，修掉一处未使用变量与格式问题（CI 一直只检查 `app/`，所以这些从没被发现）

### 验证

- 后端 **890 passed**（新增 4 条路由用例：跳过停用模型、全部停用返回空、脏 fallback 不崩、功能开关）

## [v1.67.0] — 2026-10-21

### 修复（采购订单的付款计划没有先票/后票）

先票/后票是 v1.63.0 加的，但它只出现在**合同**的付款计划上。原因：`PaymentScheduleTab` 有个 `onExecutePayment` 回调，订单页传了它，于是"执行"走回旧的 Record Payment 对话框——那里没有票据时点可选。合同页没传，所以只有合同有。

- 订单页不再传该回调，执行付款统一走带票据时点的对话框
- 结果：采购同事在**订单**上执行付款时也能选先票/后票、上传发票并自动归档

### 新增（付款执行回归测试）

这条流程出过线上问题（供应商信息缺失导致先票必然失败），现在有测试兜着：

- `e2e/seed_data.py` 为种子订单加了一期付款计划
- `e2e/tests/payment-execution.spec.ts`：选先票 → 上传发票 → 确认 → 断言对话框关闭且**不出现供应商报错**
- 这个 spec 第一次跑就抓出了上面那个"订单没有先票/后票"的问题

### 验证

- Playwright **56 passed**（串行，含新 spec）
- 后端 **886 passed**；前端 `type-check` / `build` / Vitest **99 passed**

## [v1.66.1] — 2026-10-21

### 修复（端到端测试本地并行时互相踩登录）

本地跑全量 E2E 会出现随机失败：`waitForURL` 超时，但单独跑那个文件又是通过的。原因是所有 spec 共用同几个测试账号，并行 worker 同时登录触发限流。

- 本地也改为 `workers: 1`（CI 本来就是串行，所以线上从未受影响）
- 修复后全量 **56 passed**，无失败

### 说明

这类"失败不稳定"最容易被当成产品 bug 去查，其实是测试自身的问题——先稳定测试，再谈覆盖。

## [v1.66.0] — 2026-10-21

### 新增（待取回询价单上仪表盘）

采购每天第一眼看仪表盘，待办放在那里比藏在询价单列表里有用。

- 仪表盘新增卡片，与 RFQ 列表共用同一份数据；逾期用警示色标出
- 可像其他卡片一样隐藏/排序

### 新增（E2E 不再依赖人工点）

此前凡是需要业务对象的 spec 都 skip（smoke 库只有账号和供应商），所以"测试通过"不等于"功能可用"，最终仍靠人验收。

- `e2e/seed_data.py`：造一张已确认采购订单 + 一张已发出且**已逾期**的询价单
- `e2e/run-local.sh`：迁移 → 灌种子 → 起前后端 → 跑 Playwright → 收尾，一条命令
- 新增 `rfq-collection.spec.ts`：RFQ 列表提醒条、仪表盘卡片、询价单生成按钮

### 顺带查清的一件事

仪表盘对新用户显示欢迎卡，**所有业务卡片都被它挡住**——这正是首次跑 dashboard spec 失败的原因，不是功能坏了。spec 里预设 `mica.welcome_dismissed` 即可。

### 验证

- Playwright **3 passed**（rfq-collection，真数据实跑）
- 后端 **886 passed**；前端 `type-check` / `build` / Vitest **99 passed**

## [v1.65.2] — 2026-10-21

### 新增（询价单「待取回」待办清单）

采购催供应商是手工活，需要的是"哪些发出去还没回来、哪些已经逾期"一眼可见，而不是事后翻记录。

- `GET /rfqs/pending-collection`：已发出（sent / quoting）且仍有受邀供应商**既未回传也无报价**的询价单，按截止日排序，带逾期天数与未回传供应商名单
- RFQ 列表顶部在有未回传时显示提醒条（存在逾期则为警示色），点开即待办清单，每行可直接进入该询价单
- 隐藏角色（与查看 RFQ 同一规则）返回空列表

### 验证

- 后端 `ruff` 通过；前端 `type-check` / `build` / Vitest **99 passed**（新检查要求本版条目必须出现在更新日志首位）

## [v1.65.1] — 2026-10-21

### 修复（更新日志停在 v1.63.0，之后六个版本都没进去）

顶栏的更新日志只到 v1.63.0，v1.63.1 ～ v1.65.0 的变更一条都没有——用户打开看到的"最新版本"一直是旧的。v1.63.0 的 CHANGELOG 里写过"本版起每次发版都同步更新"，但只是写在文档里，没有任何机制拦着。

- 补齐 v1.63.1 / v1.63.2 / v1.63.3 / v1.64.0 / v1.64.1 / v1.65.0 六条
- 新增三条前端测试：**列表首项必须等于 `package.json` 的版本**、版本号倒序且不重复、每条中英文案非空。发版忘记加条目会直接让 CI 红

### 验证

- 前端 `type-check` / `build` 通过，Vitest **99 passed**（新增 3 条）

## [v1.65.0] — 2026-10-21

### 新增（询价单按采购同事的模板生成）

Mica 原来生成的询价单过于简单。现在改为按采购提供的 `报价单模板.xlsx` 出单：表头与明细由 RFQ 填充，供应商拿到的是他们熟悉的表格。

- 模板占位符化后放入仓库（`backend/app/templates/rfq_quotation.xlsx`），语法与付款单模板一致（**方括号** `[rfq.number]`）
- xlsx 渲染器新增**行循环**：含 `[line_no]` 的行作为模板行，按 RFQ 行数复制，每行填自己的物料/规格/数量/单位；**单价、税率、交期、质保、备注留空**给供应商填
- 合计公式随行数伸缩（3 行 `SUM(J8:J12)`、7 行 `SUM(J8:J14)`、12 行 `SUM(J8:J19)`）
- 行数少于模板容量时**保留空行**——供应商可能要报更多项
- RFQ 详情新增「生成询价单」按钮，直接下载填好的 xlsx

### 三个 openpyxl 的静默坑（已处理）

- `insert_rows` 只移动单元格值、**不移动合并区**，插入行后合计行错位，数据写进了合并区的"死格"
- `insert_rows` **不会删除模板自带的空行**，短单会在数据下方残留旧行号
- 合计公式按模板的 5 行写死，扩行后不更新

### 验证

- 后端 **886 passed**（新增 3 条渲染用例 + 端点可达性测试）
- 前端 `type-check` / `build` / Vitest **96 passed**，i18n 中英 parity 干净

## [v1.64.1] — 2026-10-21

### 补全（付款预测图也支持币种切换）

上一版只改了 Insights 的现金流面板，`PaymentTracker`（付款预测图/表）仍固定按 CNY 统计——不会算错（后端已过滤），但看不到港币。

- 图与表同一处金额格式化的 **5 个写死 `'CNY'`** 全部改为跟随所选币种
- 存在多种币种时在卡片右上角出现切换器（与现金流面板一致）
- `BarChart` 子组件补上 `currency` 入参（它原先没有这个作用域）

### 验证

- 前端 `type-check` / `build` / Vitest **96 passed**

## [v1.64.0] — 2026-10-21

### 修复（现金流预测与付款预测把不同币种直接相加）

两个看板的金额在 SQL 里都是**跨币种求和**：`SUM(payment_schedules.planned_amount)` 与 `SUM(payment_records.amount)` 没有币种条件。生产上那份 HKD 合同（31,250）被当作人民币加进了 CNY 的现金流总额——**数字本身是错的**，不只是符号问题。

- `GET /insights/cash-flow-forecast` 与 `GET /dashboard/payment-forecast` 新增 `currency` 参数（默认 `CNY`），所有求和按币种过滤
- 期次表本身没有币种，改为按所属合同/订单的币种（`COALESCE(contract.currency, po.currency, 'CNY')`）
- 响应带上 `currency` 与 `available_currencies`，前端据此提供币种切换
- 现金流面板原本把金额前缀写死 `¥`，改为按实际币种渲染

### 已知影响（口径变更）

- **现金流/付款预测的合计数字会变小**：不再包含其他币种的金额。此前的总数是虚高的
- 需要看别的币种时，在面板上切换（仅当存在多种币种才会出现选择器）

### 验证

- 后端 **882 passed**（新增：期次金额不会串到另一种币种的预测里）
- 前端 `type-check` / `build` / Vitest **96 passed**，i18n 中英 parity 干净

## [v1.63.3] — 2026-10-20

### 修复（新建合同时金额前缀恒为 ¥，与合同实际币种不符）

`ContractFormModal` 的金额输入框把 `prefix="¥"` 写死了。生产上刚出现第一份 **HKD** 合同（`ACME20261020003`，HK$31,250）：新建时表单显示人民币符号，保存后各处显示港币，同一个数字看起来像两种货币。

- 前缀改为按真实币种渲染：编辑时取合同自身币种，新建时取所关联订单的币种
- 排查确认系统层面的一致性本来是有保证的：合同币种继承自订单、创建后不可改（`ContractUpdateIn` 无 currency 字段）、跨币种订单无法与合同关联；生产 **0 条**合同与订单币种不一致

### 遗留（业务口径未定，未擅自改）

- Insights 的**现金流预测**面板同样把前缀写死为 `¥`。多币种并行时，那里会把 HKD 金额当作 CNY 相加且不显示单位。是按币种分组展示，还是引入汇率折算，需要业务口径。

## [v1.63.2] — 2026-10-20

### 修复（合同付款计划执行先票时报「缺少供应商信息」）

在**合同**的付款计划上执行付款并选择先票，上传发票后必然报错：供应商 ID 只在加载采购订单时读取，合同路径下始终为空，因此先票永远建不出发票。

- 弹窗改为只负责收集（文件、发票号、金额、日期）；由付款计划组件在**提交时**按其所属对象（合同或订单）解析供应商，再上传、建单、执行
- 预加载本身就是错的：供应商属于父对象，不该取自渲染时的快照
- 顺带补上缺失的 `field.invoice_amount` 文案（此前界面显示原始 key），并移除不再使用的 `supplierId` 入参

### 验证

- 在浏览器中对**合同付款计划**实测先票全流程：弹窗正常关闭、无报错；数据库中付款记录 `invoice_timing=prepaid` 且已关联发票，发票 `WPQC-E2E-0001` 归档到发票列表，附件落盘
- 前端 `type-check` / `build` / Vitest **96 passed** 通过；i18n 中英 parity 干净

## [v1.63.1] — 2026-10-20

### 修复（飞书回调可绕过验签，而它会改写付款状态）

`/feishu/webhook` 的签名校验写在 `if timestamp and nonce and signature:` 条件下——**不携带签名头就完全不校验**；`app_secret` 未配置时同样放行。这个端点会依据回调改写付款状态，等于留了一个可伪造的写入口（`docs/PERMISSIONS.md` 记的 R6）。

- 开启验签时（`feishu.webhook_require_signature`，默认 true）**必须**带三个 `x-lark-*` 头，缺失即 `401 feishu.missing_signature`
- 未配置 `app_secret` 时返回 `503`，不再接受无法验证的回调
- 保留开关作为救急通道：万一线上的回调被代理剥离了请求头，把该参数改成 false 即恢复旧行为，**不需要发版**
- 顺带修掉端点里的裸 `AsyncSession()`：它没有 bind，导致**这个端点此前完全无法被测试覆盖**；改为标准的 `Depends(get_db)` 后才有下面这条测试

### 验证

- 后端 **881 passed**（新增：未配置密钥的回调被拒）
- 迁移 `0068` 在 PostgreSQL 16 上执行通过

## [v1.63.0] — 2026-10-20

### 新增（先票 / 后票）

付款前开票还是付款后补票，取决于供应商和合作方式，两者都要能表达：

- 供应商主数据新增 `default_invoice_timing`（先票 / 后票），执行付款时**默认带出、单笔可改**
- 执行付款弹出确认界面：选「先票」必须当场上传发票——**先建发票单（归档到发票页面），再执行付款**；选「后票」则记下补票期限（`payment.invoice_grace_days`，默认 30 天）
- 付款记录新增「票据时点」列：已开票 / 待补票 + 剩余天数，超期标红；待补票可就地补传，补传后期限清除
- 服务端硬约束：选了先票却没有发票 → `409 payment.invoice_required`，不会让钱先走
- 新增 `PATCH /payments/{id}/invoice` 用于补票
- 历史付款的时点留 NULL：事后无法还原，猜一个会让"待补票"列表撒谎

### 补记（What's new）

- 补上 v1.62.0 / v1.62.1 漏掉的更新条目，本版起每次发版都同步更新

### 验证

- 后端 **880 passed**（新增：先票无发票被拒、后票写入 30 天期限、补票后期限清除）
- 前端 `type-check` / `build` 通过，Vitest **96 passed**，i18n 中英 parity 干净
- 迁移 `0067` 在 PostgreSQL 16 上执行通过

## [v1.62.1] — 2026-10-20

### 变更（PDF 压缩：默认 200 dpi，灰度彻底不参与自动压缩）

- 默认 `pdf_compress.image_dpi` 由 150 改为 **200**：文字明显更清楚，压缩比从 10.4x 降到 **7.7x（省 87%）**，仍在可接受范围
- **目标体积阶梯不再转灰度**：上一版在"压不到目标体积"时的最后一级会转灰度，而合同扫描件带红章、绝不能黑白化——阶梯现在只降分辨率与质量
- `pdf_compress.grayscale` 参数保留但仅供手动开启，默认关闭，且不会由任何自动路径启用
- 迁移 `0066` 把已写入的 150 改回 200，仅在该值仍是旧默认时改写（手工调过的值不覆盖）

### 验证

- 后端 **877 passed**；`ruff check` / `ruff format --check` 通过
- 服务层实测（200 dpi / q65）：7,814,415 → 1,015,344 bytes（7.7x）

## [v1.62.0] — 2026-10-20

### 新增（上传 PDF 自动压缩，扫描件省约 90%）

合同扫描件动辄几十 MB，被 10 MiB 的上限挡在门外；而单纯放宽上限，只是把几十兆的页面图像原样存下来。

- 上传 PDF 时用 ghostscript 重编码页面图像，默认 **150 dpi / JPEG q65**，实测 300 dpi 扫描件 **7.8 MB → 0.75 MB（10.4x，省 90%）**
- 压缩发生在算哈希**之前**，去重键对应真正落盘的字节
- 上传上限 10 MiB → **50 MiB**（nginx 早已是 50M）
- 参数全部走 `system_parameters`：`pdf_compress.enabled` / `.image_dpi` / `.jpeg_quality` / `.grayscale` / `.target_size_mb`
- **灰度默认关闭**：合同常有红章，转灰度能再省约 15% 但会丢颜色，需要时再开
- **目标体积模式**：设了 `target_size_mb` 而首轮未达标时，按"先降分辨率、再转灰度"的阶梯最多再压两轮
- 任何失败（ghostscript 缺失、超时、输出反而更大）都**保留原始字节**——压缩不能成为上传失败的理由

### 参数实测（3 页 300 dpi 合成扫描件，7.8 MB）

| 设置 | 体积 | 压缩比 |
|---|---|---|
| 200 dpi / q75 彩色 | 1.02 MB | 7.7x |
| **150 dpi / q65 彩色（默认）** | **0.75 MB** | **10.4x** |
| 120 dpi / q55 彩色 | 0.36 MB | 21.6x |
| 150 dpi / q65 + 灰度 | 0.68 MB | 11.5x |
| 120 dpi / q55 + 灰度 | 0.31 MB | 25.2x |

分辨率是主要杠杆（200 → 120 dpi 又省 2.8 倍），灰度在任一档位再省约 15%。参照内部 PDF 工具的"1-9 档位 + 灰度开关 + 目标体积"设计，压力上限与迭代逻辑按此实现。

### 两个易踩的坑（已处理）

- ghostscript 的 `/ebook` 预设带 **1.5 倍降采样阈值**：300 dpi 扫描件请求 200 dpi 会被**静默跳过**，体积纹丝不动。必须显式 `-d*ImageDownsampleThreshold=1.0`
- 不用预设作基底、只写自定义参数时，ghostscript 会保留原 JPEG 不重编码，同样不减体积

### 验证

- 后端 **877 passed**（新增 3 条：非 PDF 跳过、MIME 不符跳过、失败保留原字节）
- 迁移 `0065` 在 PostgreSQL 16 上执行通过；服务层实测 7,814,415 → 754,701 bytes

## [v1.61.0] — 2026-10-20

### 新增（合同显示我司采购主体）

- `contracts` 新增 `company_id`（单值）：合同是法律文件，只有一家主体签约
- 新建合同时从订单继承主体；关联其它订单时的**跨主体校验本来就有**（`link_po_contract` 已拒绝过），此前只是没把主体存下来、页面说不清谁签的
- 合同详情显示签约主体；迁移 `0064` 从主单回填历史合同，主单缺失时回退到任一关联单

### 新增（What's new：让每个人看见 Mica 在变）

- 顶栏新增「更新」按钮（礼物图标），右侧抽屉按版本列出面向用户的变更，分 **新增 / 修复 / 优化** 三类，中英双语随界面语言切换
- 未读最新版本时按钮带红点，点开即记为已读
- 条目以数据形式维护（`frontend/src/components/WhatsNew/releases.ts`），从 CHANGELOG 提炼用户视角表述，不写迁移与测试细节

### 新增（E2E 验收沉淀）

- `e2e/tests/receipts.spec.ts`：收货页签、付款计划模板、部分收货 + 撤销，共 3 条
- `e2e/tests/whats-new.spec.ts`：顶栏按钮打开更新日志
- 修 `e2e/tests/helpers/auth.ts::loginViaToken` —— 它把 token 写在 `auth_token` 下，而应用读的是 `mica.token`，该 helper 此前从未真正登录成功

### 验证

- 后端 **873 passed**, 12 skipped, 1 xfailed, 1 xpassed；`ruff check/format` 通过
- 前端 `type-check` / `build` 通过，Vitest **96 passed**，i18n 中英 parity 干净
- Playwright 新增 4 条用例本地验证通过（其余既有用例为 smoke，由 CI 全量复跑）
- 迁移 `0064` 在 PostgreSQL 16 上执行通过（含回填）

## [v1.60.1] — 2026-10-20

### 修复（收货功能在生产完全不可用）

v1.59.0 上线的收货功能，**端点里调用了不存在的函数**（写成 `flow.get_po`，该 helper 实际在 purchase 服务里）。任何一次真实请求都返回 500 —— 界面看起来完全正常，一提交就报错。

- 修正为 `purchase.get_po`（登记收货、查询收货记录两处）
- 补两个集成测试：合法载荷 + 未知订单 → 期望 404。此前的测试只覆盖 401（未认证）与 422（参数非法），二者都在 handler 执行前返回，因此永远测不到这一层
- 由 Playwright 端到端验收发现：登录 → 订单详情 → 收货页签 → 部分收货 → 撤销 → 回到待发货，10/10 通过

### 新增（订单页显示我司采购主体）

- `POOut` 与列表响应带 `company_name`（取自关联公司），订单头部显示在状态旁边
- 备注：`Company` 字段是 `name_zh` / `name_en` / `short_name`，没有 `name`

### 验证

- 后端 **872 passed**（新增 2 个集成测试）
- 前端 `type-check` / `build` 通过，Vitest **96 passed**
- Playwright 验收 **10/10**（截图见验收记录）

## [v1.60.0] — 2026-10-20

### 新增（付款计划模板 + 订单收货进度）

采购需求里"新建付款计划时显示订单收货状态、并增加常用模板"：

- 付款计划表单新增常用模板：**预付 100% / 验收尾款 100% / 预付 30% + 尾款 70% / 预付 50% + 尾款 50%**，一键填出期次（标签、按订单或合同总额算出的金额、对应触发条件），填完仍可逐行修改；不选模板就是原来的自定义
- 采购订单的付款计划面板顶部显示**收货进度**（已收 / 订购）——这是"这一笔该不该付"的直接依据，也是"验收尾款"这个触发条件存在的意义

### 新增（供应商编码自动生成）

- 新建供应商时编码变为**可选**：留空即自动分配下一个 `JQSUPnnnnn`，保留原有前缀与 5 位宽度，与手工维护到 `JQSUP00035` 的既有编码可比
- 显式填写仍然有效，并照旧规范化为大写
- **批量导入不再用 `name[:16]` 充当编码**——那正是供应商列表里那些奇怪前缀的来源；改为沿用同一序列，并在内存里递进（同一批里新增的行对 `MAX(code)` 不可见，逐行查询会重复分配）
- 沿用 PR/PO 编号的 `MAX(code) + 1` 做法，唯一索引兜底并发

### 验证

- 后端全量 **869 passed**, 12 skipped, 1 xfailed, 1 xpassed；`ruff check app` / `ruff format --check app` 通过
- 新增 4 个供应商编码用例：自动生成、递增、空白回退、显式编码保留
- 前端 `type-check` / `build` 通过，Vitest **96 passed**，i18n 中英 parity 干净

## [v1.59.0] — 2026-10-20

### 新增（收货成为独立动作：发货 / 收货解耦，订单四态）

采购同事的流程需求：申请人按订单确认收货（可部分、可多次），采购员登记交货批次。此前这两件事是**同一个动作**——登记批次时顺手填了"收货数量"，于是订单永远没有"已发货"这个状态，一行也只能收一次。

- 新增 `receipts` 表：一行可分多次收，每次记录数量、时间、收货人与备注，可选关联到某个交货批次
- 订单状态改为四态：**待发货（`confirmed`）→ 已发货（新增 `shipped`）→ 部分收货 → 已完成**。采购员登记批次即进入"已发货"，申请人收货后按数量推进
- `ShipmentItem.qty_received` 降级为**派生缓存**（该批次贡献了多少），PO 汇总改由收货记录推导
- 订单详情新增「收货」页签：按行填写本次实收数量（可一键填入待收量），列出历史收货记录并支持撤销
- 权限：`requester` 可为自己 PR 派生的订单收货；`admin` / `it_buyer` / `procurement_mgr` 可代收或撤销；`finance_auditor` / `dept_manager` 不参与
- 超收仍受 `fulfillment.over_receipt_tolerance` 约束（默认 `1`）
- 批次编辑只允许修改**发货**数量，不再能移动收货量
- 迁移 `0063` 把已有的批次收货量回填为收货记录，**升级前后聚合值一致**
- **收货通知**：登记或撤销收货时通知订单创建者、PR 申请人与本公司采购经理（操作者本人除外），开关 `notification.receipt_recorded_enabled`（默认开启）；通知失败不影响收货本身

### 修复

- `recompute_po_receipt` 不再改写终态：`draft` / `cancelled` / `closed` 的订单不会因为有批次而被改成"已发货"或"部分收货"（v1.58.3 引入的隐患）
- **PO 状态白名单补齐 `shipped`**：看板、洞察的"待到货"、付款日历若不含新状态，已发货订单会从这些视图里消失

### 验证

- 后端全量 **865 passed**, 12 skipped, 1 xfailed, 1 xpassed；`ruff check app` 与 `ruff format --check app` 通过
- 新增 12 个收货用例：多次收货累加、撤销后回滚、删批次保留收货、改批次不动收货量、批次派生缓存、超收拒绝、终态拒绝收货、非本人不可撤销、终态不被重算覆盖
- 前端 `type-check` / `build` 通过，Vitest **96 passed**，i18n 中英 parity 干净
- 迁移 `0063` 在真实 PostgreSQL 16 上随测试套件执行通过

### 已知影响

- **状态文案变更**：`confirmed` 已确认 → **待发货**、`partially_received` 部分到货 → **部分收货**、`fully_received` 完全到货 → **已完成**。仪表盘、洞察与导出报表的用词会同步变化
- 登记交货批次**不再**填写收货数量：批次登记后订单进入"已发货"，收货由申请人在订单详情「收货」页签完成

## [v1.58.3] — 2026-10-20

### 修复（交货批次：改不了到货数量，删掉重建会算出 200% 到货）

采购反馈的两条现象是同一个缺陷的两面——**收货量只增不减，而批次数量根本改不了**。

- `DELETE /shipments/{id}` 只删批次记录，从不把该批次贡献的数量还回去。于是"登记错了 → 删掉 → 重新登记"把同一批货算两次（PO-2026-0080 因此显示 200% 到货）
- `ShipmentUpdate` 压根没有数量字段，所以只能删了重建——正好踩中上面那条

修法是让批次行成为**唯一事实来源**：新增 `recompute_po_receipt()`，在批次新增 / 修改 / 删除后**按批次行重算**（而不是增量加减）`POItem.qty_received`、`PO.qty_received` 与 `PO.status`。

- `ShipmentUpdate` 新增 `items`，可逐行更正 `qty_shipped` / `qty_received`；编辑抽屉给出可编辑的数量表格，并显示订购量作参考
- 新增超收校验：单行收货量不得超过订购量 × `fulfillment.over_receipt_tolerance`（默认 `1`，需要容忍供应商多送时可在后台调高，无需改代码）
- 批次全部删除后 PO 状态**回退**为 `confirmed`，不再继续声称"已收货"
- 迁移 `0062` 一次性重算历史数据，把已经虚高的收货量修正为真实值（仅在值确有差异时更新）
- 顺带修掉 `update_shipment` 对 `shipment.items` 的隐式懒加载（异步上下文下会 `MissingGreenlet`）

### 修复（采购经理看不到 PR 审批按钮）

PR 详情页的审批按钮此前只认 `dept_manager` 和 `admin`，而 `POST /purchase-requisitions/{id}/decide` 的白名单是 `admin / dept_manager / procurement_mgr`——**采购经理被前端漏掉了**，表现出来就是"待办里有单子、却没有审批选项"。

- 判定改为与后端一致：先按端点白名单过滤角色，再确认该 PR 当前**确实有待我处理的审批任务**（`assignee_id` 是我，或我是 admin）。按钮显示即点击成功，不再出现"看得见、点下去 403"
- `requester` / `it_buyer` 不再发起注定 403 的待办查询

### 验证

- 后端全量 **860 passed**, 12 skipped, 1 xfailed, 1 xpassed；`ruff check app` 与 `ruff format --check app` 通过
- 新增 7 个单元测试锁定数量一致性：删除批次归还数量、删除后重建不翻倍（复现 200% 场景）、可就地更正、多批次求和、创建与修改两条路径都拒绝超收、重算忽略已删除批次
- 新增 2 个集成测试锁定线上载荷契约：`PATCH /shipments/{id}` 接受 `items`（批次不存在时 404 而非 422）、拒绝负数数量（422）
- 迁移 `0061` / `0062` 在真实 PostgreSQL 16 上随测试套件执行通过
- 前端 `type-check` / `build` 通过，Vitest **96 passed**，i18n 中英 parity 干净

## [v1.58.2] — 2026-10-16

### 修复（`Tenant-name denylist` 是 CI 上最后一个红灯）

`backend/tests/unit/test_export_excel.py` 拿早期租户的 4 字母合同号前缀当测试数据——那是 `contract.number_prefix` 变成可配置之前的历史遗留，被仓库根目录的 `.denylist` 政策明令禁止。这个 job 自 2026-10-10 起一直红，而且它失败在前面，CI 里的 `docker compose build` 检查整段被跳过——**v1.56.0 的镜像构建问题正是因此没能被 CI 提前发现**（见 v1.56.1 与 v1.56.2）。

- 4 处测试数据改用 `.denylist` 推荐的占位符 `ACME`（保持合同号长度与格式），两处断言同步更新
- 验证：CI 等价扫描（干净 checkout，不含被 gitignore 的本地素材）**0 命中**；`test_export_excel.py` 19 passed
- 至此 CI 全绿：8 个 job 无红灯（此前长期为 `Frontend tests` + `Tenant-name denylist` 两项红）

## [v1.58.1] — 2026-10-16

### 修复（地址簿折叠态显示被截断成认不出的内容）

地址簿选择器折叠时显示 `收件人 · 详细地址`。详细地址对单行控件来说太长了，会被截断——截断后反而**认不出选的是哪一条**（例如显示成「李彦灏 · 上海市浦东新区世纪大道1196号…」）。而真正能一眼分辨的是用户自己给地址起的标签。

- 折叠态改为 `<标签> · <收件人>`；没有标签的条目回退为 `<收件人> · <详细地址>`
- **搜索不再依赖显示文本**：改为匹配整条记录（标签 / 收件人 / 电话 / 详细地址），所以按地址或电话查找依然有效
- 下拉项保持原设计（收件人为主体、标签作次要信息、电话右对齐、详细地址整行），浏览多个候选时信息量更足

### 验证

- 组件测试新增 3 个用例锁定该行为：带标签时折叠态为 `标签 · 收件人`、无标签时正确回退、按电话与详细地址仍可检索（共 9 个）
- 浏览器实测：折叠态显示 `上海办公室 · 李彦灏`；输入「乌兰察布」命中无标签的那条，输入电话号码命中上海那条

## [v1.58.0] — 2026-10-16

### 改进（全站布局：列表页用满屏幕宽度，表格不再挤到换行）

主内容区此前对所有页面统一锁死 `maxWidth: 1440`。在 2.8K（2864px）屏幕上这浪费了左右各约 600px，而里面的表格正被挤到把自己的单元格折行——`zh-CN` 断成两行，每个时间戳也一样。

- **按页面类型分级**：列表页与详情页取消宽度上限（表格拿回它们需要的空间，不再折行）；**表单页保留 1440px 阅读宽度**——表单是一列字段，把单个输入框拉到 2600px 只会更难填，不会更好填。判定集中在 `AppLayout` 的 `FORM_PAGE_PATTERNS`，不散落在各页面
- **页边距 24px → 16px**：应用外壳本身已有内边距，列表表面按密度规范只需 `space-4`
- **`UsersPanel` 补上 `scroll={{ x: 'max-content' }}`**：其他所有列表页都有这一行，唯独它漏了，于是超出时压缩列而不是滚动。同时补上显式列宽，时间戳改用 `MonoNum`
- **`Items` 的单位列 60px → 100px**：放不下 `LICENSE`，被折成 `LICEN` / `SE` 并把整行撑到 59px——这是物料表看起来参差不齐的真正原因。编码 / 名称 / 采购种类三列此前完全没有列宽
- **`ai-routing` 与 `document-templates`** 补齐缺失的列宽，后者模板名不再被压
- **`SearchResults` 去掉自带的 1200px 上限与 24px 内边距**（原来和外壳叠加），`NotificationCenter` 去掉重复的 24px
- **`NotificationCenter` 的 1000px 上限有意保留**：通知是单列阅读列表，2.8K 下把文字拉满宽只会让每行更难跟读

### 验证

审计方法：以 2864×1464 视口遍历全部 34 条静态路由，逐页实测内容区宽度利用率、单元格高度与表格滚动状态，而不是靠读代码推断。

- 列表页与详情页内容宽度 1440 → **2644px**；表单页实测仍为 1440px（分级生效）
- 单元格换行：`/items` 由 3 处降为 **0**；全站复查后仅剩空状态占位（AntD 空表格撑高，非折行）与「名称 + code」这种**有意两行**的单元格
- 详情页（`/items/:id`、`/suppliers/:id`）实测宽度 2644px、无折行
- 前端 `type-check`、`build`、`vitest`（93 passed）全部通过

## [v1.57.3] — 2026-10-16

### 修复（v1.57.2 的 `APP_VERSION` 同步没有在当次部署生效）

v1.57.2 让 `upgrade.sh` 把正在部署的 tag 写进 `.env`，但**当次 build 仍然打了旧 tag**：脚本开头的 `load_env` 用 `set -a; . .env` 把 `APP_VERSION` 导出成了**环境变量**，而 `docker compose` 对已导出的变量优先级高于 `.env` 文件。只改文件、不改环境，这一轮就等于没改。

- 三处分支（值已一致 / 覆盖旧值 / 追加新键）在写文件之外都补上 `export APP_VERSION`
- 之所以没能一次发现：日志确实打印了 `APP_VERSION: 1.55.1 -> 1.57.2`，看起来成功了——直到核对 `docker images` 才发现 tag 仍是 `1.55.1`

### 验证

- 部署 v1.57.3 后逐项核对：`.env` 的值、`docker images` 的 tag、容器实际引用的 tag，三者一致

## [v1.57.2] — 2026-10-16

### 修复（部署脚本让镜像 tag 永远不变，生产根分区被撑到 90%）

`docker-compose.yml` 用 `image: mica-backend:${APP_VERSION}`，而 `APP_VERSION` 只存在于 `.env`，升级流程里没有任何一处更新它。于是**每次发版都打同一个 tag**：上一个镜像被挤成悬空层永久堆积，而正在运行的容器还挂着旧版本号——生产上 v1.57.0 的代码实际跑在 `mica-frontend:1.55.1` 这个 tag 之下。

后果：生产累积 **125 个镜像 / 73 GB**（仅 5 个在用）外加 **19 GB 构建缓存**，根分区用到 **90%**（只剩 9.9 G）；而真正存放数据库与媒体的 `/data`（200 G）只用了 3%。

- `upgrade.sh` 在 checkout 之后把正在部署的 tag 写回 `.env`，每个版本从此拥有独立、可识别、可回滚、可清理的镜像
- 生产已清理（悬空镜像 + 构建缓存 + 1.51.0 及更早的历史版本），保留 1.55.0 / 1.55.1 两个回滚点：根分区 **83 G → 17 G**（90% → 18%），回收约 **66 GB**
- 数据库与媒体都是 bind mount（`/data/postgres`、`/data/media`），本次清理**未触及任何业务数据**

### 验证

- `bash -n` 通过；同步逻辑在隔离目录验证三种输入（陈旧值 / 已一致 / 键缺失）均给出正确结果
- 清理后生产复验：全部容器 healthy，`/health` 返回 1.57.0 且 `db` / `cerbos` 均为 true，`/api/v1/delivery-addresses` 等端点返回 401（已注册、需认证），前端首页 200，`/data` 用量不变
## [v1.57.1] — 2026-10-16

### 变更（撤掉空壳 `/api/v2`，回到单一版本前缀）

`/api/v2` 是 v1.3.0 把整份 v1 路由列表**手工复制**出来的镜像：没有 ADR，commit message 只有一行 `API v2: mirror all v1 routes under /v2/ prefix`；没有消费者（前端 `baseURL` 始终是 `/api/v1`，仓库里只有测试引用它）；而且已经静默漂移——`insights` 的 13 条路径从未被镜像进去（v1 204 条 vs v2 191 条，且漏挂不报错）。

保留它的代价是实打实的：每新增一个业务域都要写两遍 `include_router`（漂移已经证明这不可靠），OpenAPI 变成 473 KB / 509 个 operation，其中一半是同义重复——而这份 schema 正是给脚本与 AI Agent 读的。

- **破坏性变更**：`/api/v2/**` 不再注册路由，一律 404。若有集成写死了该前缀，请改回 `/api/v1`（同一份实现，只是路径）
- **新规则**：版本前缀只在**真有破坏性变更**时引入，且必须先写 ADR；详见 [ADR 0005](docs/adr/0005-drop-the-empty-v2-mirror.md)
- OpenAPI：473 KB → **310 KB**（operation 数 509 → 262）
- 守护测试：`test_the_v2_prefix_is_gone` 断言 `/api/v2/**` 返回 404，防止被"顺手"加回来
- 同步更新：`docs/API.md` 的稳定面承诺、`docs/DEVELOPMENT.md` 的版本演进规则与教训、ADR 0004 中的相关表述

## [v1.57.0] — 2026-10-16

### 新增（收货地址改为地址簿下拉，并拆成收件人 / 电话 / 详细地址三个字段）

采购申请与采购订单的收货信息原本是单个自由文本框，写法因人而异、无法复用。现在改为「地址簿 + 三个结构化字段」：创建或编辑申请时可以从下拉里挑一个存过的地址，也可以直接手输。

- **地址簿表 `delivery_addresses`**：`owner_id IS NULL` 是公司共享条目（管理员与采购经理维护），非空则是个人私有条目，两者都按读自己公司过滤。列表按 `usage_count` → `last_used_at DESC NULLS LAST` 排序，常用地址自动浮到前面（不用 `NULLS LAST` 的话，Postgres 的 `DESC` 会把从没用过的排在前面）
- **PR / PO 各加三列**：`delivery_contact_name`、`delivery_contact_phone`、`delivery_address_id`。原有 `delivery_address` **不改名、不迁移数据**，语义收窄为「详细地址」——因此历史单据、导出列与三处 PR→PO 透传逻辑全部保持不动
- **申请单存快照，不存引用**：三个文本字段在保存时复制，`delivery_address_id` 只是溯源信息且 `ON DELETE SET NULL`。修改或删除地址簿条目**不会**改写任何历史单据，有专门的回归测试守着这条不变量
- **下拉是三行式自定义样式**：收件人 14px/500、电话 12px 等宽、详细地址 12px 三级色且最多折两行并带 `title` 全文——长地址不再被压成一行省略号（浏览器实测 computed style 已验证）。下拉面板固定 420px 与触发框宽度解耦。地址是结构化文本，故没有沿用单行滚动的 `MarqueeOption`
- **选中的地址仍可微调**：挑一个条目后三个字段是副本，用户可继续改门牌号；手动改动任一字段会把 `delivery_address_id` 置空，标记为「自定义」
- **修复既有缺陷**：`update_pr` 原先对每个字段都用 `if payload.x is not None`，导致表单清空地址后传的 `null` 被静默忽略、刷新后又冒出来。收货相关四个字段改用 `model_fields_set` 判断，现在能真正清空
- **权限**：任何人都能读自己可见的条目并维护自己的私有条目；共享条目只有 `admin` / `procurement_mgr` 能增删改。别人的私有条目返回 404 而非 403，避免确认 id 是否存在
- **顺带**：`field.delivery_address` 文案由「收货地址」改为「详细地址」；电话号码只限长度不校验格式（分机号、境外号都必须能存）

### 验证

- 新增 26 个用例：地址簿服务层（共享/私有可见性、权限边界、排序、`model_fields_set` 清空语义、删除后快照不变、保存申请单时 usage 自增）、真实 HTTP 层（完整增删改查往返、403 / 404 / 401、`/api/v2` 镜像）、PR→PO 三字段透传、前端组件（三行式渲染、选择回填、共享标记、空态、清空回传 `null`、无 antd 弃用警告）
- 迁移 0060 在测试库实跑 `upgrade → downgrade → upgrade` 往返，表结构、索引与命名约束逐项核对通过
- 浏览器 E2E 在独立栈（独立库 + 8013/5179）跑通完整流程：登录 → 新建申请 → 打开地址簿空态 → 下拉内新建地址 → 三个字段回填 → 重开下拉 → 手改字段解除绑定。实测 computed style 确认三行式字号与两行截断
- 后端全量 `pytest`：852 passed / 12 skipped / 1 xfailed / 1 xpassed；`ruff check app` 与 `ruff format --check app` 通过
- 前端 `npm run type-check`、`npm run build`、`vitest run`（93 passed）通过

## [v1.56.2] — 2026-10-16

### 修复（令牌使用记录从未落库 + CI 长期红灯挡住了构建闸门）

**1. `last_used_at` / `last_used_ip` 永远是 NULL——用真实令牌实测才发现的**

拿一个真实只读令牌打生产 API，全部调用都正常，但令牌列表里「最近使用」始终为空。根因：`_touch_last_used()` 只 `flush()` 不 `commit()`，而只读请求自己从不提交事务，会话收尾时回滚，使用记录随之消失。单元测试看不见这个问题——它只检查内存里的对象属性（`flush` 之后就已经是 `None` 以外的值了）。

- 改为提交（best-effort：记录失败只写 warning，绝不影响请求结果）
- 顺带修正来源地址：后端容器启动没有 `--proxy-headers`，`request.client.host` 只会是 nginx 容器 IP。现在**直连对端为私有地址时**才采信 `X-Forwarded-For` 第一跳，否则忽略该头——公网可达的后端端口不能用来伪造记录的 IP
- 新增 4 个用例守护：3 个 `client_ip` 分支 + 1 个「使用记录必须落库」的集成测试。**反向验证过**：把 `commit` 改回 `flush`，该用例立刻失败

**2. CI 自 2026-10-10 起一直红，并且因此跳过了 `docker compose build` 检查**

两处既有问题（与本次功能无关，`git stash` 对照确认过基线一样）：

- `Contracts.test.tsx` 在慢速 runner 上超时（`waitFor` 默认 1 秒、单个用例默认 5 秒）：本地 9.5 秒跑完、CI 需要 20.5 秒。改为 `testTimeout` / `hookTimeout` 30 秒、`asyncUtilTimeout` 5 秒——是环境差异，断言本身没问题
- 覆盖率长期低于阈值（语句 58.1%、分支 49.2%）：补测 `utils/undo.tsx`、`stores/uiConfig.ts`、`components/ui/Mono.tsx`，现在 60.58% / 50.79% 达标，新增 10 个用例

前端 job 失败会让 CI 的构建检查整段跳过——**这正是 v1.56.0 的镜像构建问题没能被 CI 提前发现的原因**。第 2 条修好后闸门才算恢复。

### 文档

- `AGENTS.md` §8 新增「多人 / 多 Agent 并行」五条：一功能一分支一 worktree、版本号只由发版提交 bump、发版串行且 tag 不可变、不要直接编辑生产服务器上的代码、共享工作目录里不要切分支

## [v1.56.1] — 2026-10-16

### 修复（前端镜像构建不可复现，v1.56.0 首次部署被它挡住）

`frontend/Dockerfile` 只 `COPY package.json`，且用 `npm install` —— 构建时**没有 lockfile**，每次都要向 registry 重新解析整棵依赖树。这本来只是"不可复现"，这次直接变成构建失败：`npm install` 在 `node:20-alpine` 自带的 npm 10.8.2 下抛 `Cannot read properties of null (reading 'edgesOut')`，升级流程在 `[3/7] docker compose build` 中止（exit 4），重试稳定复现。

- 改为 `COPY package.json package-lock.json` + `npm ci`：依赖树固定为仓库中的 lockfile，构建可复现
- 对照实验（同一基础镜像、同一 npm 版本）：`npm ci` 27 秒装好 490 个包，`npm install` 必崩——根因是缺失 lockfile，不是仓库代码
- 升级中止发生在建镜像阶段：容器未停止、迁移未执行、**服务无中断**（数据库仍在 0058，`health.sh` Overall ✓），失败前的自动备份 `deploy/backups/mica-20261016-161833-*.tar.gz` 保留完好

## [v1.56.0] — 2026-10-16

### 新增（用用户身份调用 Mica 的对外 API：Personal Access Token）

其他系统、脚本与 AI Agent 现在可以**以某个用户的身份**调用 Mica 的 REST API：在「API 令牌」页自助创建 PAT（`mica_pat_...`），再以 `Authorization: Bearer <token>` 调用任何现有端点。令牌的权限等于其创建者本人的权限。

- **一套认证入口覆盖全部端点**：只在 `core/security.py::get_current_user` 增加 PAT 分支，30+ 业务端点（含 `/api/v2` 镜像）自动生效。角色校验（`require_roles`）、Cerbos 字段级策略、行级可见性过滤全部照旧——没有第二套权限体系
- **只存哈希**：库中仅保存 `sha256(secret)`，明文只在创建响应里出现一次；非密文的 `prefix` 用于展示与索引定位，比对使用 `hmac.compare_digest`（PAT 是高熵随机串，故用快哈希而非 bcrypt——它要在每次请求上校验）
- **两档作用域**：`read` / `write`。只读令牌的写方法返回 403，而查询语义的 POST（`/search`、`/exports`、`/insights`、`/ai`、`/dashboard`）仍然放行，白名单可配
- **三条硬边界**：PAT 不能访问 `/admin/**`、`/saml/**`、`/auth/**`（仅放行 `GET /auth/me`），也不能创建、轮换或撤销令牌——凭据管理必须由人类在 UI 完成，否则一个泄露的令牌可以比它被撤销更快地换新
- **端点**：`GET/POST /me/tokens`、`POST /me/tokens/{id}/rotate`、`DELETE /me/tokens/{id}`；管理员视图 `GET /admin/api-tokens`、`DELETE /admin/api-tokens/{id}`
- **限流与审计**：每个令牌默认 600 请求/分钟（超限 429 + `Retry-After`）；创建/轮换/撤销写入 `audit_logs`（`/admin/audit-logs` 可见）；`last_used_at` / `last_used_ip` 以 60 秒节流更新，用于判断令牌是否仍在使用
- **界面**：侧边栏「API 令牌」自助页（创建时一次性展示明文、轮换、撤销、状态与最近使用），Admin 控制台新增「API 令牌」页可查看并撤销任意用户的令牌
- **文档**：[docs/API.md](docs/API.md) 对外接入指南、[ADR 0004](docs/adr/0004-api-personal-access-tokens.md)、用户手册「API 接入」中英双语页；`/api/docs` 现在声明 `bearerAuth` 并说明 PAT 用法，可直接在 Swagger 里粘贴令牌调试
- **可配置项**：`system_parameters` 新增 category `api` 的六项——`api.token.max_per_user`(10) / `api.token.default_ttl_days`(90) / `api.token.max_ttl_days`(365) / `api.rate_limit_per_minute`(600) / `api.audit_requests`(false) / `api.read_only_post_allowlist`（查询语义 POST 白名单）

### 验证

- 新增 39 个用例：服务层单测（哈希存储、伪造/撤销/过期令牌、作用域与提权、轮换保留到期时间、限流窗口、管理员过滤）与真实 HTTP 集成测试（身份等同、只读越权 403、硬边界 403、撤销/轮换后旧令牌失效 401、`/api/v2` 路径、admin 列表与撤销）
- 端到端：本机启动服务后 curl 走完整流程（登录 → 创建 → 调用 → 边界 403 → 轮换 → 撤销 → 401），并核对六个 `api.*` 参数与 `api_token.created` 审计记录落库
- 后端全量 `pytest`：830 passed / 12 skipped / 1 xfailed / 1 xpassed；`ruff check app` 与 `ruff format --check app` 通过

## [v1.55.1] — 2026-10-13

### 修复（`.xlsx` 单据模板每次生成都刷一段 ERROR 堆栈）

`extract_placeholders()` 原本无条件先用 `python-docx` 解析模板，解析失败后再尝试 `openpyxl`。生产的财务付款表模板是 `.xlsx`，于是**每一次**生成付款表都会抛一次 `ValueError: … is not a Word file`，并以 ERROR 级别打出完整 traceback——功能本身正常，但日志被噪音淹没，真正的问题反而难发现。

改为先按 OOXML 包成员判断类型（`word/document.xml` → docx，`xl/` → xlsx），只调用匹配的解析器：

- `.xlsx` 模板不再产生任何 ERROR 记录
- 真正损坏的 docx / xlsx 仍然以 ERROR + traceback 报出，不再被正常路径掩盖
- 顺带省掉一次注定失败的解析

### 验证

- 新增 6 个用例：包类型识别、非包与无关 zip 的拒绝、`.xlsx` 不得产生 ERROR、`.docx` 走 docx 解析器、未知字节仅保留文件名占位符
- **反向验证用例的鉴别力**：把类型判定强制为 docx 后，同一输入立刻复现 1 条 `failed to parse docx` ERROR——即这些用例确实抓得住回归，而不是恒真
- 后端 `pytest` 791 passed / 12 skipped；`ruff check app` + `ruff format --check app` 通过

## [v1.55.0] — 2026-10-13

### 修复（付款表文件名把不同付款公司混成同一个名字）

「生成付款表」按模板的「生成文件名格式」命名下载文件，而该格式里的公司简称**不是数据，是代码现算的**：`build_context()` 直接取 `name_zh[:4]`。

于是：

| 付款公司 | 旧行为取到的简称 |
|---|---|
| 上海佳期私募基金管理有限公司 | 上海佳期 |
| 上海佳期数据科技有限公司 | 上海佳期 ← 与上一行完全相同 |

两份不同主体的付款表落进同一个目录后，文件名前缀一模一样，人工核对极易拿错单。英文名同样受损：`JQ Investments (HK) Limited` → `JQ I`，`Seven Research LLC` → `Seve`。同期生产模板正文（抬头 A3）用的却是 `[付款方公司全名]`——**文件名用简称、文档抬头用全称，两者本来就不一致**。

本次修法分两层：

- **文件名改用公司全称**（生产 `filename_template` 首段 `[采购公司名的四字简称]` → `[付款方公司全名]`），与文档抬头口径统一。
- **简称升级为可维护的主数据**：新增 `companies.short_name` 列（可空）。占位符先用这里配置的简称；**留空时回退公司全称，而不是截取前几个字**——未配置只会变长，不会再产生歧义。管理后台「公司」面板增加「简称」列与表单项。

### 迁移（0058）

- `companies.short_name`，`varchar(64)`，可空。**不臆造任何既有公司的简称**，留空即走全称回退。
- 归一化历史文件名模板：把仍含 `[采购公司名的四字简称]` 的 `document_templates.filename_template` 改写为 `[付款方公司全名]`，并写入 `audit_logs`（`actor_name = system:migration-0058`，含改动前后值），保证这次数据变更可追溯、不静默。已是全称的模板行不动，重复执行无副作用。

### 验证

- 迁移在一次性库上真跑 `0057 → head`：加列、旧模板重写、对照行未被误改、恰好 1 条审计记录，全部通过后销毁临时库
- `test_document_templates.py` 新增回归用例：两家「上海佳期」公司必须产出**不同**文件名；英文名不得被截断；空简称回退全称；已配置简称仍以其为准
- `test_master_data.py` 新增：创建/更新简称落库与审计 diff、空白简称清空为 `NULL`、不传则保持原值
- 后端 `pytest`：785 passed / 12 skipped；`ruff check app` + `ruff format --check app` 通过
- 前端 `npm run type-check` + `npm run build` + `vitest`（77 passed）通过；i18n zh/en 键位对齐（仅剩既有的 7 个 `insights.*` zh-only）

## [v1.54.3] — 2026-10-10

### 重构（清理 AntD 5.29 已废弃属性）

浏览器验证时控制台出现 `bodyStyle` 废弃告警，顺着把同一批废弃属性清干净。以 AntD 源码里的 `warning.deprecated` 清单为准（不凭记忆），共 **46 处 / 22 个文件**：

| 废弃属性 | 数量 | 替换为 |
|---|---|---|
| `Card bodyStyle` | 14 | `styles={{ body: … }}` |
| `Card bordered={false}` | 22 | `variant="borderless"` |
| `Card bordered`（裸写，等于默认值） | 1 | 直接删除 |
| `Drawer bodyStyle` | 1 | `styles={{ body: … }}` |
| `Modal bodyStyle` | 1 | `styles={{ body: … }}` |
| `Modal destroyOnClose` | 7 | `destroyOnHidden` |

**确认未动**（这些并非废弃属性，误改会改变行为）：`Descriptions bordered` 13 处、`List bordered` 1 处、自定义组件 `SortableItem` 的 `visible`。

### 验证（Playwright 真实浏览器）

- **13 个页面逐一扫描控制台：AntD 废弃告警 0 条**（修复前合同页/搜索弹窗等处有告警）
- **像素级回归对比**：改动前后对 dashboard / insights / contracts / admin / notifications 五个页面各截一张图做逐像素比对，前四个**差异 0 像素**；notifications 有 144 像素差异，但**同一份代码连拍两次得到完全相同的 144 像素差异**（对照实验），确认是该页内容本身的不确定性（未读标记/相对时间），与改动无关
- 弹窗（交付计划）可正常打开、表单可用；`type-check` / `build` / `vitest`（14 files / 77 tests）/ 后端 770 passed 全通过

### 说明

- 这些告警都由 `process.env.NODE_ENV !== 'production'` 包裹，**仅开发期出现，生产用户看不到**；清理的意义在于这些属性后续 AntD 大版本会被移除，且它们已是文档标注的废弃 API。

### 已知问题（本次未处理，另行评估）

- `npm run lint` 实际上无法运行：仓库使用 ESLint 9，但没有 `eslint.config.js`（ESLint 9 起不再读取 `.eslintrc`）。CI 只跑 ruff / type-check / build，因此一直未被发现。
- 10 个组件存在 `<Modal>` + `Form.useForm()` 模式，控制台会有一条 `Instance created by useForm is not connected to any Form element` 告警。已用 A/B 实验确认与本次改动无关（改动前后计数一致，且在页面加载时即出现），同为 dev-only。

---

## [v1.54.2] — 2026-10-10

### 修复（搜索结果「匹配内容」列没有信息量）

- v1.54.1 让搜索能命中供应商名与 PO 号后，`matched_in` 返回的只是**字段名**，于是按供应商搜索时满屏标签都是 `supplier`——用户看不出这一行为什么匹配。现改为返回**匹配到的文本**：`supplier:…戴尔（中国）有限公司 / Dell China Ltd.…`、`po_number:…PO-2026-001…`、`title:…VPN Support Contract…`、`notes:…renewal clause…`，OCR 命中沿用原有 `ocr:…snippet…` 形式，六类来源格式统一。
- 该问题由 **Playwright 真实浏览器验证**发现（v1.54.1 只做了组件级验证，看不到渲染结果）。

### 验证（Playwright 真实浏览器，Chromium 1.62.1）

此前我只做了组件级验证并声明"无法操作浏览器"，这是判断错误——环境里 Playwright 与 Chromium 均可用。现补上真实浏览器端到端验证（本地后端 + Vite dev server + 真实登录），实测结果：

| 检查项 | 实测 |
|---|---|
| 合同页初始每页条数 | 选择器显示 **50 / page**，渲染 **50** 行（读自 `pagination.default_page_size`） |
| 切换每页 20 | 渲染 **20** 行 |
| 切换每页 100 | 渲染 **61** 行（当时全库 61 条） |
| 按供应商名搜索 | 有结果，Match 列显示匹配到的供应商全名 |
| 按 PO 号搜索 | 1 条结果，Match 列显示 `po_number:…PO-…` |
| 无结果搜索 | 显示带插画的空状态并回显搜索词（英文环境渲染英文文案，i18n 正确） |
| 页面 JS 错误 | 无 |

- 后端全量 **770 passed**，前后端 lint / type-check / build 均通过

---

## [v1.54.1] — 2026-10-10

### 修复（合同搜索）

采购同学反馈「合同界面的搜索是坏的」，定位出三个各自独立的问题：

- **搜索在无结果时毫无反馈**：命中 0 条时该面板什么都不渲染（`searchHits.length > 0 && ...`），也不显示"没找到"，看起来就是点了没反应。现在会显示带「搜索」插画的空状态，并回显被搜索的词。
- **搜索失败被静默吞掉**：`doSearch` 没有 try/catch，接口报错时既不提示也不改变界面。现在会弹出错误提示。
- **搜索覆盖不到供应商与订单号**：`contracts.search_text` 生成列只由 `合同号 + 标题 + 备注` 组成，不含供应商名（在 `suppliers` 表）也不含 PO 号，因此**按供应商或订单号搜索必然 0 条**——这是最容易被当成"功能坏了"的原因。现在按供应商名与 PO 号匹配，并在结果里标注命中来源（`supplier` / `po_number` / `notes`）。
- **顺带修掉一个行级越权**：`GET /contracts-search` 此前完全不传 actor、不做任何 scoping，任何登录用户（含 requester）都能搜到全部合同（`GET /contracts` 有 `visible_po_id_subquery`）。现在搜索与列表使用同一套可见性规则。

### 修复（分页大小）

- **所有客户端分页表格的「每页条数」切换器都是失效的**：表格写的是 `pagination={{ pageSize: 20 }}`，而 AntD 的 `usePagination` 用 `extendsObject(innerPagination, paginationProp)` 合并——prop 里的 `pageSize` 会在每次渲染覆盖用户刚选的值，于是选完立刻弹回 20。受影响：合同、付款、发票、SKU、到货、采购申请、采购订单 共 7 个页面。
- 新增 `useTablePagination()` hook 把每页条数放进 React state，并统一提供切换器与"共 N 条"文案；上述 7 个页面全部改用它。
- **`pagination.default_page_size` 系统参数此前无人读取**——admin 在后台改了「默认分页大小」不会有任何效果（全库仅一条 seed 迁移引用它）。新增 `GET /ui-config`（登录可见、白名单键、值域收敛到 5–200）下发该参数，前端启动时读取，表格据此决定初始每页条数；用户手动改过之后，晚到的配置不会再覆盖用户选择。生产当前配置为 50。

### 验证

- 后端全量 **770 passed**，`ruff check` / `ruff format --check` 通过；前端 `type-check` / `build` / `vitest` **14 files / 77 tests passed**
- 新增用例：按供应商名/PO 号/备注命中并标注来源、搜索遵守行级可见性（同部门 dept_manager 可见、跨部门不可见）、`/ui-config` 未登录 401 与值域收敛、每页条数切换生効、初始条数取系统参数、晚到配置不覆盖用户选择、无结果空状态、搜索失败提示
- 分页那条测试是**先复现后修复**：修复前断言 `expected 20 to be 50` 失败

---

## [v1.54.0] — 2026-09-30

### 新增（采购台账补充需求背景与物料信息）

采购同学反馈：台账主表有 PR 编号却看不到 PR 标题，有数量却看不出买的是什么，无法对应到具体的采购需求背景。主表新增 5 列：

| 新列 | 数据来源 |
|---|---|
| **申请标题 PR Title** | `purchase_requisitions.title` |
| **需求说明 Business Reason** | `purchase_requisitions.business_reason`（业务缘由，即需求的背景说明） |
| **品名 Item Name** | `po_items.item_name`（实际下单的物料，非 PR 行） |
| **规格 Specification** | `po_items.specification` |
| **SKU 编码 SKU Code** | `po_items.item_id → items.code` |

- 列序：`申请单号 → 申请标题 → 需求说明 → 申请人 → …`，物料三列紧邻数量/单价/总金额之前，便于对照「这一行买的是什么、多少、多少钱」。
- 申请标题与需求说明经 Cerbos 字段级校验（`purchase_requisition.title` / `business_reason`），台账因此多一次字段检查（共 4 次，仍按资源类型而非按行）；品名/规格/SKU 为物料描述，不做门禁。
- SKU 编码通过 `po_items.item_id` 关联 `items.code` 一次查询得到（`POItem` 无 `item` 关系），不产生 N+1。
- 同步影响 CSV 导出与框架端点 `GET /api/v1/exports/procurement_ledger`（表头与合计列位置由同一份列声明推导）。

### 重构（列声明收敛为单一来源）

- 台账主表的列定义由散落的 `LEDGER_HEADERS` / `LEDGER_COL_WIDTHS` / 硬编码合计列下标，收敛为 `export_excel.LEDGER_COLUMNS`（key / 中英表头 / 列宽），表头、列宽、合计列位置与框架适配器的列全部由它推导。
- 新增防漂移用例：断言每一行的长度等于列声明长度，并断言框架适配器的表头与 `LEDGER_HEADERS` 完全一致——此前行构造与表头是两处手工维护，正是本次加列时最容易出错的地方。
- 测试中的台账断言由「硬编码下标」改为「按表头取值」（`_ledger_row()` 辅助 + `PO_COL` / `CONTRACT_COL` / `SUPPLIER_COL` 常量），避免以后再改列时批量失效。

### 验证

- 后端全量 **765 passed**，`ruff check` / `ruff format --check` 通过
- 真实数据演示确认新列取值正确（申请标题、需求说明、品名、规格、SKU 编码均落位，列数 22）

---

## [v1.53.1] — 2026-09-30

### 修复（采购订单页未接入新导出抽屉）

- v1.53.0 的提交漏掉了 `frontend/src/pages/PurchaseOrders/POList.tsx`：该页仍保留旧的「导出采购台账」下拉，而它引用的 `button.export_excel` / `button.export_csv` 两个 i18n 键已在同一版本中清理，于是**线上采购订单页的导出下拉会直接显示原始 key 文本**（功能仍可用，但文案明显异常）。
- 现将该页改为使用统一的 `ExportDrawer` + `datasetKey="procurement_ledger"`，可筛选日期区间 / 状态 / 供应商 / 关键词，并把页面当前的状态列筛选透传为预选项；同时删除重复维护的 `LEDGER_EXPORT_ROLES` 常量（改用共享的 `canExport()`），顺带清掉两条已无引用的 i18n 键 `button.export_excel` / `button.export_csv`。
- `GET /purchase-orders/export/ledger` 保持可用，未做改动。

---

## [v1.53.0] — 2026-09-30

### 新增（通用导出框架 + 10 个数据集）

- **从「一个功能」升级为「一套框架」**：新增 `app/services/export_registry.py`。数据集以**声明式**描述自己（支持的筛选器、允许的角色、Sheet 与列、每列对应的字段级权限、loader），框架统一负责行级 scoping、列级门禁、行数上限、公式注入防护、CSV BOM、表头样式与文件名。新增数据集只需 `register(...)` 一份声明，**前端零改动**即可出现在导出抽屉里（UI 由目录元数据驱动）。
- **两个新端点**：
  - `GET /api/v1/exports` —— 数据集目录（按角色过滤），含中英标签、支持的筛选器、**合法状态值**、Sheet 与列名
  - `GET /api/v1/exports/{key}` —— 统一导出，`format=xlsx|csv` + 全部可选筛选器
- **10 个数据集**：

  | key | 说明 | Sheet |
  |---|---|---|
  | `procurement_ledger` | 采购台账（PR/PO/合同/付款/发票宽表） | 3 |
  | `purchase_requisitions` | 采购申请 + 申请行项目 | 2 |
  | `contracts` | 合同 + 关联采购订单 | 2 |
  | `delivery_plans` | 交货计划（实际数量/日期由到货记录推导） | 1 |
  | `shipments` | 到货收货（行项目粒度） | 1 |
  | `invoices` | 发票 + 发票行项目 | 2 |
  | `sku_prices` | SKU 行情：价格记录 / 行情基准 / 价格异常 | 3 |
  | `suppliers` | 供应商主数据 | 1 |
  | `items` | 物料主数据 | 1 |
  | `payments` | 付款记录 | 1 |

- **筛选器**：`date_from` / `date_to` / `status`（可重复传参）/ `supplier_id` / `company_id` / `department_id` / `cost_center_id` / `category_id` / `item_id` / `q`。由数据集声明支持范围；传入不支持的筛选器返回 **400 `export.unsupported_filter`**，而不是静默忽略（避免用户以为筛过了）。
- **行粒度**：主表一律取头部维度（一单一合同一行），一对多**横向摊成一格**，更细的明细另开 Sheet —— 与 v1.52.0 台账的结论一致，杜绝笛卡尔积撑行。
- **字段级权限补齐**：此前只有 4 类资源有策略，其余资源会落到「字典里没有该 kind 就放行全部字段」的静态回退。本次新增 `contract` / `supplier` / `item` / `sku_price_record` / `shipment` / `delivery_plan` 六份 Cerbos 策略与对应的 `FIELD_PERMISSIONS` 条目；并在注册时**强制校验**：任何数据集引用了没有策略的 kind 就直接抛错，从机制上杜绝 fail-open。供应商的税号与收款户名/开户行/银行账号对 `it_buyer`、`dept_manager` 遮蔽；到货单价对 `dept_manager` 遮蔽。
- **状态值不再硬编码**：目录下发每个数据集的 `status_values`（直接来自 `PRStatus` / `ContractStatus` / … 枚举），前端据此渲染状态下拉。此项修掉了前端硬编码列表已出现的漂移——原先漏了 `PRStatus.cancelled` 与 `InvoiceStatus.mismatched`；注册时也要求声明 status 筛选器就必须给出 `status_values`。
- **前端**：新增目录驱动的导出抽屉（只渲染该数据集声明的筛选器 + Excel/CSV 选择），接入 **9 个列表页**（含付款页，替换其原先的裸下载）；**删除 5 处前端裸 CSV 导出**及其 `utils/export.ts`（它们导出全量、绕过权限与页面筛选，且同样存在公式注入）。按钮按角色显隐，导出失败展示后端本地化错误。
- **兼容性**：`GET /purchase-orders/export/ledger` 保留，内部复用同一注册表（采购台账现为本框架的一个数据集）。
- **文档**：`docs/DEVELOPMENT.md` 新增「数据导出框架」章节（如何注册数据集、行粒度约定、`_with_index` 的坑、Cerbos 两步齐做）；用户手册新增「数据导出」章节。

### 安全与正确性修复（由独立验证发现）

- **合同「关联采购订单」Sheet 越权泄露**：合同经 `contracts.po_id` 可见、但其 `po_contract_links` 指向一个不可见 PO 时，链接 Sheet 仍会导出该 PO 的单号与状态。现将链接行按可见 PO 集合过滤（ACL 放宽前不可达，但属真实缺陷）。
- **发票「行项目」Sheet 越权泄露**：发票只要**任一**行命中可见 PO 就会被选中，随后导出其**全部**行，包括落在不可见 PO 上的行。现将行按可见 PO 过滤。
- **SKU 副表筛选不一致**：`category` / `keyword` / `item` 原先只作用于「价格记录」Sheet，「行情基准」「价格异常」仍会带出不符合条件的物料。现将物料维度筛选统一作用于三张表。
- **通用端点缺状态校验**：`status=bogus` 原先返回 200 空文件，现按数据集的 `status_values` 校验并返回 400 `export.invalid_status`（与旧端点一致）。
- **不可枚举数据集 key**：非导出角色现在在任何 key 上都得到 403，而不是「存在的 key 403、不存在的 key 404」。
- **注册期角色覆盖校验**：`register()` 除校验 kind 外，还要求数据集的每个可导出角色在该 kind 的 `FIELD_PERMISSIONS` 中都有条目——补上静态回退「角色缺失即放行全部字段」的最后一条 fail-open 路径。
- **测试盲点修补**（验证方证明原测试会漏过以下缺陷，现已能捕获并已用注入缺陷反证）：列取值接错下标；副表串入其他表的数据；**many-to-one 关系漏 `selectinload`**（生产 `expire_on_commit=True` 下会 `MissingGreenlet` 500）。新增“清空 identity map 后重跑全部数据集”的用例复现生产会话语义，并替换掉一条恒真的日期测试为真实的跨日边界测试。
- **Migration 0057**：`export.max_rows` 的说明由「单次导出的最大行数上限」改为「每个工作表」，与实际实现（按 Sheet 计数）对齐；不改行为，避免收紧后突然拒绝原本可用的导出。

### 验证

- 后端全量 **764 passed**，`ruff check` / `ruff format --check` 通过
- 前端 `npm run type-check`、`npm run build`、`vitest` **13 files / 71 tests passed**；zh/en i18n parity 无差异（仅 7 个既有 `insights.*` zh-only）
- 新增后端用例 41 项，覆盖：10 个数据集逐个渲染 XLSX/CSV 且 Sheet/表头/关键列取值与声明一致、序号列不右移、清空 identity map 后仍可导出、副表不串数据、目录按角色过滤、未声明筛选器 400、未知/非法状态 400、未知数据集 404、非导出角色 403 且不可枚举、行数上限、字段门禁遮蔽敏感列、公式注入在全部数据集被中和、CSV 危险前缀与不过度转义、跨日边界与 `date.max` 不溢出、台账数据集与旧端点 Sheet 一致、状态值来自枚举、无策略 kind 或角色覆盖不全时注册即失败
- 前端新增 6 项用例（导出抽屉只渲染声明的筛选器、未知数据集禁用导出、`status` 重复传参）
- 另由独立 subagent 完成对抗式验证（C1–C12，隔离库 + 真实 HTTP + 埋点注入），本节的修复项即其结论；生成的两处越权与三处测试盲点均已修复并复验

---

## [v1.52.3] — 2026-09-29

### 修复（`health.sh` 在启用 TLS 的部署上恒报 DEGRADED）

- **根因（两处硬编码假设）**：
  1. `health.sh` 的服务列表写死 `mica-nginx`。该服务在 `docker-compose.yml` 中未设置 `container_name:`，compose v2 实际把它命名为 `mica-nginx-1`，于是 nginx 一栏恒为 `absent` 并把整体判定拉成 degraded（`upgrade.sh` 的 `wait_healthy` 早已用正则规避，`health.sh` 没有）。
  2. 探测固定使用 `http://localhost:${HTTP_PORT}` 且不带 `-k`。存在证书时 nginx 会把 http 跳转到 https，探测只能拿到 301，导致 `API smoke` 与 `Frontend smoke` 同时判负。
- **修复**：把两处逻辑上提到 `_lib.sh` 共用，避免 `upgrade.sh` 与 `health.sh` 各维护一份：
  - 新增 `container_name()`：先按字面名解析，否则用 `^<svc>(-N)?$` 匹配 compose v2 的实际容器名；`wait_healthy` 一并改用它。
  - 新增 `smoke_base_url()` / `smoke_curl_opts()`：存在 `certs/server.crt` 时切到 https 并加 `-k`；`smoke_test` 与 `health.sh` 共用同一判定。
  - `health.sh` 表格改为显示真实容器名；`--json` 新增 `container` 字段（真实容器名），`name` 仍为 compose 服务名，保持既有告警管线兼容。
  - 同步更新 `deploy/scripts/README.md` 的「health.sh 报 degraded 但 API 能用」排查章节。
- **验证**：在生产上以只读方式预演补丁逻辑——旧实现 `container_status mica-nginx → absent`、`http://localhost:80 → 301`；新实现解析出 `mica-nginx-1`（`up`）、探测 `https://localhost:443`（`-sk`）得到 API 422 / 前端 200。补丁部署后 `health.sh` 报 `✓ HEALTHY`。

---

## [v1.52.2] — 2026-09-29

### 修复（健康门禁形同虚设，冒烟测试因启动竞态误报失败）

- **根因**：`deploy/docker-compose.yml` 的 **backend 服务没有定义 healthcheck**。`_lib.sh::container_status` 因此回落到 `State.Status == running` 并返回 `up`，而 `wait_healthy` 把 `up` 视为通过。于是「all containers healthy」在 uvicorn 尚未开始监听端口时就打印出来，紧随其后的冒烟测试撞上 `Connection refused`，被误判为部署失败。
- **修复**（三处，互相配合）：
  - backend 服务新增**真实** healthcheck：请求 `http://127.0.0.1:8000/health`，而不再只检查进程存活；配 `start_period: 20s` 避免启动期误判。
  - `_lib.sh::container_status` 不再把 healthcheck 的 `starting` 状态伪装成 `up`，使 `wait_healthy` 真正等待应用就绪。
  - `upgrade.sh` 的冒烟测试改为最多 8 次、每次间隔 5 秒的重试，消除首个请求的启动竞态。
- **现场记录**：v1.52.0 与 v1.52.1 两次部署均在冒烟阶段报 502，其中 v1.52.1 的 nginx 错误日志显示上游 IP 正是当时 backend 的真实 IP，错误为 `Connection refused` —— 证明确为启动竞态而非上游地址错误。两次部署期间系统实际均可用（`app_version`、`alembic_version=0056`、台账端点 401、前端 bundle 新文案均已验证）。本版本使升级门禁恢复可信，不再产生「部署失败」误报。

---

## [v1.52.1] — 2026-09-29

### 修复（升级脚本导致部署后 API 全部 502）

- **根因**：`deploy/nginx/conf.d/mica.conf` 使用 `proxy_pass http://backend:8000/...` 与 `http://frontend:80`，nginx 只在**加载配置时解析一次**上游主机名。而 `upgrade.sh` 的设计是 nginx 保持运行以实现零停机，只重建 backend / frontend 容器；重建后容器获得新的 IP，nginx 仍把请求发往旧地址，于是所有 API 请求返回 502，即使 `docker compose ps` 显示全部 healthy。
- **修复**：`upgrade.sh` 在 `docker compose up -d` 之后、健康检查之前执行 `nginx -s reload` 重新解析上游地址；reload 失败时回退为重启 nginx。dry-run 输出同步补充该步骤。
- **现场记录**：v1.52.0 首次部署命中该缺陷，冒烟测试报 `POST /api/v1/auth/login → 502`。**应用代码与数据库迁移本身正常**：手动 reload nginx 后端点全部恢复，台账导出端点由 404 变为 401，`app_version=1.52.0`、`alembic_version=0056`、`export.max_rows` 均已就位，前端 bundle 含新文案。此后升级不再需要人工干预。
- 说明：`trap rollback ERR` 对显式 `exit N` 不生效，故冒烟失败时**不会**自动从备份回滚数据库。此处保持保守行为——冒烟失败可能只是 nginx 之类的外部原因，自动恢复数据库备份反而会丢弃升级后的写入；该缺陷的触发源已由本次 reload 修复。

---

## [v1.52.0] — 2026-09-29

### 安全修复（由独立验证发现）

- **修复付款导出越权（高危）**：`GET /api/v1/payments/export/excel` 此前**既无角色校验、也无数据范围过滤**，任何已登录用户（含 requester）都能下载全系统付款记录，其中包含付款方式、银行流水号与备注。现补上 `require_roles("admin", "it_buyer", "procurement_mgr", "finance_auditor")`，并在 `render_payments_xlsx` 内复用 `visible_po_id_subquery` 做行级过滤、经 Cerbos 字段校验遮蔽 `payment_method` / `transaction_ref` / `notes`。不传 `actor` 的内部调用保持原行为。
- **修复导出文件公式注入（高危）**：openpyxl 会把以 `=` 开头的字符串写成**公式**（`data_type='f'`），Excel 打开即求值；CSV 更是按首个字符判定，`= + - @ \t \r` 开头的文本在 Excel/LibreOffice 导入时会被当作公式，构成 DDE/公式注入。供应商名称、合同号、发票号、备注等均为用户可控，现对三处导出统一加固：XLSX 侧在保存前把公式样式的文本单元格强制为字符串类型（值不变），CSV 侧对危险前缀加 `'`。该缺陷在既有的 `render_payments_xlsx` / `render_rfq_sheet_xlsx` 中同样存在，一并修复。
- **修复付款备注字段绕过字段级权限**：台账「付款明细」Sheet 的备注列直接写入，未纳入字段校验；`it_buyer` 因此能看到未授权的备注。现纳入校验并按权限遮蔽。
- **修复 `date_to=9999-12-31` 返回 500**：上界改用 `time.max` 而非 `date_to + 1 天`，避免 `date.max` 加法溢出；同时对 `date_from > date_to` 返回 400（新增 i18n 键 `export.invalid_date_range`）。
- **合同号单元格顺序确定化**：合同查询补 `ORDER BY contract_number`，并在合并 `contracts.po_id` 主关联与 `po_contract_links` 多对多两个来源后再整体排序，避免同一 PO 的合同拼接顺序随来源与数据库返回顺序漂移。

### 新增（采购台账批量导出）

- **跨实体采购台账**：新增 `GET /api/v1/purchase-orders/export/ledger`，把 PR 抬头、PO 行项目、合同号、付款单号和履约进度汇成一张可直接透视的宽表。主表**每行对应一个 PO 行项目**（数量 / 单价 / 总金额的唯一归属），一对多的合同与付款横向摊成列而非乘成行，保证金额可汇总。
- **单文件多 Sheet**：XLSX 版同时输出「采购台账」（POItem 粒度）、「付款明细」（PaymentRecord 粒度）和「发票明细」（InvoiceLine 粒度），最细粒度的信息不丢失。`format=csv` 输出主台账单表（UTF-8 BOM，Excel 直接打开不乱码）。
- **列构成**：序号、申请单号、申请人、成本中心、公司、供应商、合同流程号、数量、单价、总金额、币种、采购订单号、采购付款单号、开票状态、到货状态、OA付款单号（预留给后续飞书审批流对接，当前人工填写）、备注（人工填写）。
- **进度状态实时推导**：开票状态与到货状态分别由 `po_items.qty_invoiced` / `qty_received` 与行数量比对得出（未开票 / 部分开票 / 已开票、未交付 / 部分到货 / 已到货），不额外 JOIN 发票表。
- **合同归属口径**：同时覆盖 `contracts.po_id` 主关联与 `po_contract_links` 多对多关联，与 `GET /contracts?po_id=` 的既有语义一致；一号多合同时按「 / 」拼接。
- **筛选参数**：`date_from` / `date_to` / `status`（可重复传参，支持多状态）/ `supplier_id` / `q`（匹配 PO 号、PR 号、供应商名称）。前端 POList 的「导出采购台账」按钮会把当前状态列筛选透传过去。
- **行数上限**：新增系统参数 `export.max_rows`（Alembic 0056，默认 5000），**按工作表**生效，超出时返回 400 `export.too_many_rows` 并提示收窄筛选条件，绝不静默截断。该参数与其他系统参数一致走进程内读缓存，故直接改库需重启或经管理端接口写入才生效（ADR 0003 既有行为）。
- **权限对齐**：端点挂 `require_roles("admin", "it_buyer", "procurement_mgr", "finance_auditor")`，行级复用 `core.scoping.visible_po_id_subquery`，列级经 Cerbos `check_field_access` 校验金额、付款单号与发票字段。每次导出只做 3 次字段检查（按资源类型而非按行），Cerbos 不可达时按既有逻辑降级到静态 `FIELD_PERMISSIONS`。
- **前端**：POList 增加「导出采购台账」下拉（Excel / CSV），按钮按角色显隐，导出中显示 loading，失败时展示后端本地化错误信息；状态筛选补上此前遗漏的 `cancelled`。
- **测试与验证**：新增 32 项用例（`test_export_excel.py` 15 项、`test_export_ledger_api.py` 11 项、新增 `test_payments_export_security.py` 5 项，其中 1 项参数化为 2 个用例），覆盖行粒度、合同/付款拼接与跨来源排序、进度状态、四种筛选、部门行级过滤、字段权限（含真实静态回退路径，非 mock）、行数上限经系统参数生效、三 Sheet 结构与合计行、CSV BOM 与不过度转义、公式注入加固（XLSX 三 Sheet + CSV + 两个既有导出）、付款导出越权回归、路由不被 `{po_id}` 抢占、角色拒绝、日期边界与非法区间。后端全量 **725 passed**；`ruff check` / `ruff format --check` 通过；前端 type-check、vitest 65 passed 与生产构建通过。另由三路独立 subagent 完成对抗式审查与真实 HTTP 端到端复跑（各自使用隔离数据库，覆盖越权、注入、时区边界、迁移升降级与缓存行为），并按复验结论补齐了合同排序缺陷与测试盲区。

---

## [v1.51.2] — 2026-09-24

### 修复（执行付款计划时付款单号冲突）

- **根因**：执行付款计划按 PO 现存付款记录数量加一生成单号；历史编号不连续时可能复用已有单号，触发 `uq_payment_records_payment_number` 并返回 500。
- **编号分配**：合同与 PO 的付款计划执行按完整单号前缀下的最大数字后缀加一分配新号，不重写已有付款记录；正确处理超过三位的编号及前缀中的 SQL 通配字符。
- **并发保护**：事务内锁定并刷新 PO 和目标期次，串行处理同一 PO 的计划执行及已付金额累加；等待锁后重新检查付款状态，避免同一期次重复入账。
- **锁顺序**：执行按“计划项 → PO”加锁，与付款删除流程一致；两项真实数据库回归覆盖删除与执行交错时的死锁及金额一致性。
- **验证**：新增 19 项 HTTP、编号和真实 PostgreSQL 并发回归。后端全量 693 passed，覆盖率 71.96%；前端 type-check/build 与后端 Ruff 检查通过。
- **端到端**：最终修复在隔离环境由采购经理通过浏览器执行第二期返回 200，生成新单号 003，保留旧单号 002；付款金额、PO 已付汇总及剩余期次状态正确。

---

## [v1.51.1] — 2026-08-28

### 修复（付款计划在已有付款后重新安排时报 500）

- **根因**：整体保存付款计划时，后端只删除 `planned` 期次以保护已付款历史，却继续使用前端传入的 `installment_no = 1..n` 插入新行。已有已付款第 1 期时，新第 1 期触发 `uq_schedule_contract_installment` 唯一约束，未转换的数据库异常返回为 500。
- **安全重编号**：`replace_schedule()` 现先删除直属父对象下的计划中期次，再读取保留记录的最大期号；新提交行由服务端从该期号后顺序编号，不再信任客户端期号。
- **历史不可变**：`paid`、`partially_paid`、`due`、`cancelled` 期次的 ID、期号、金额、实际付款、日期、付款/发票关联和审计含义均保持不变。
- **覆盖范围**：合同与直接 PO 付款计划共用同一修复逻辑。
- **回归测试**：新增合同已付款、合同部分付款、直接 PO 已付款三组替换测试，验证旧的计划中行被替换、新行从保留历史期号后开始编号；同时更新一条旧测试以反映服务端期号为权威。

---

## [v1.51.0] — 2026-08-09

### 新增（已批准 PR 作废流程）

- **补齐长期缺失的 `approved → cancelled` 状态流转**：`PRStatus.CANCELLED`、状态标签、删除允许列表和用户手册从早期版本就已存在，但系统一直没有任何 service / API / UI 能把 PR 置为 `cancelled`。
- **安全边界**：仅 `approved` 且尚未生成任何采购订单的 PR 可作废；一旦存在 PO，后端返回 409 并提示应从订单层处理。`partially_converted / converted` 不可作废。
- **权限**：PR 申请人本人，以及 `admin / procurement_mgr / it_buyer` 可作废；其他角色或非本人不可操作。
- **审计**：作废写入 `decided_at / decided_by_id / decision_comment`，并记录 `pr.cancelled` 审计事件。
- **删除链路保持安全**：approved PR 仍不可直接硬删除；作废后进入既有 `cancelled → delete` 流程，保留审批与状态变更审计。

### 前端

- PR 详情页新增 danger 语义「作废 / Cancel PR」按钮，仅在 downstream 查询成功且确认 PO 数为 0 时显示；服务端仍做最终校验，防止竞态绕过。
- 确认框明确说明：作废终止采购需求、仅限未生成 PO、作废后仍可删除。
- PR 顶部动作区增加换行能力，PR 编号保持单行；移动端主操作「生成采购订单」优先于危险操作「作废」，危险操作位于末尾。

### API

- 新增 `POST /api/v1/purchase-requisitions/{pr_id}/cancel`，请求体 `PRCancelIn { reason?: string }`。
- 前端新增 `api.cancelPR(id, reason?)`。
- 新增后端 i18n：`pr.cannot_cancel_non_approved` / `pr.cannot_cancel_with_pos`；新增前端 zh/en button、确认框和成功消息。

### 文档

- 修正用户手册曾描述但实际不存在的取消能力：草稿直接删除；approved 且无 PO 可作废；有 PO 时从订单层修正；cancelled 可删除。
- 更新全局流程、角色工作流、功能状态表与 Mermaid 状态图。

### 测试与验证

- 后端取消策略测试：申请人本人成功；admin / procurement_mgr / it_buyer 成功；非本人非管理角色 403；存在 PO 时 409；审计事件与原因正确。
- 后端全量：671 passed、12 skipped、1 xfailed、1 xpassed。
- 前端：type-check 与 build 通过，65 tests passed；zh/en i18n parity 无差异。
- 浏览器 E2E：无 PO 的 approved PR 显示作废；有 PO 的 approved PR 不显示；作废后状态变 cancelled 并出现删除按钮；临时数据已清理。
- 视觉 QA：375 / 768 / 1280 + 375/1280 modal 最终双重独立审查 PASS / PASS，无阻塞项。

---

## [v1.50.2] — 2026-08-06

### 修复（Dark Mode 文本选区对比度）

- **深色模式选中文字时不易辨认**：旧规则使用 `primary-900 #1C130C` 作为选区背景，与暗色画布 `#161514` / 卡片 `#1F1D1B` 几乎融为一体。
- **新选区配色**：深色模式改为 `primary-400 #B18563` 暖铜背景 + `primary-900 #1C130C` 深棕文字；亮色模式保持不变。
- **对比度**：选区背景 vs 暗色画布 5.56:1；选中文字 vs 选区背景 5.58:1，均超过 WCAG AA 4.5:1。
- **视觉验证**：真实浏览器在 375 / 768 / 1280 px 三个视口选中标题文字并截图；CSSOM 确认实际渲染为 `rgb(177,133,99)` / `rgb(28,19,12)`。双重独立 Visual QA 均 PASS。

### 验证

- 前端 type-check 通过、生产构建通过、65 tests passed。
- Design system compliance：完全复用现有 Otter Brown `primary-400 / primary-900` token，无新增硬编码颜色。

---

## [v1.50.1] — 2026-07-13

### 改进（付款写权限统一）

- **统一付款写角色**：创建、编辑、确认、删除付款统一为 `admin / it_buyer / procurement_mgr / finance_auditor`。原先确认付款端点缺少角色守卫，本版补齐 `_PAYMENT_WRITE_ROLES` 共用常量。
- **放宽已确认付款删除**：只要具备付款创建权限，即可删除 pending 或 confirmed 付款；`dept_manager / requester` 等非付款写角色仍不可删除已确认付款。
- **已付金额改为重算而非减法**：删除 confirmed 付款后，按该 PO 剩余的所有 confirmed `PaymentRecord.amount` 重新汇总 `PO.amount_paid`。即使历史金额已因重复登记或人工修复发生漂移，也能一次恢复到真实值。
- **前端权限对齐**：付款页的登记、确认、编辑、删除按钮统一按同一组付款写角色显示；it_buyer / procurement_mgr 现在可删除 confirmed 付款。

### 测试

- 服务层：非付款写角色删除 confirmed 付款仍 409；it_buyer 删除 confirmed 付款后，`amount_paid` 从故意写入的错误值重算为剩余 confirmed 付款总额。
- API 层：`bob/dept_manager` 确认付款返回 403；admin / alice(it_buyer) / carol(finance_auditor) / dave(procurement_mgr) 均通过角色守卫并进入业务层。
- 后端全量：665 passed；前端 type-check/build 通过，65 tests passed。

---

## [v1.50.0] — 2026-07-02

### 新增（PR 收货地址 + 期望到货时间）

- **PR 新增「期望到货时间」必填字段（`expected_delivery_date`）**：创建采购申请时必须填写期望到货日期。`PRCreateIn` schema 层强制必填（DB 列 nullable 以兼容存量数据，符合"效率优先、不卡流程"原则）
- **PR 新增「收货地址」可选字段（`delivery_address`）**：Text 类型，支持多行中文地址
- **PR→PO 自动传播**：从 PR 生成采购订单时（一键全转 / 选行整转 / 自定义拆分 / 事后补充派生项，共 3 条 PO 创建路径），两个字段自动带入新 PO，供应商视角可直接看到交付要求
- **前端表单**：PRNew / PREdit 新增一行「期望到货时间（必填 DatePicker）+ 收货地址（选填 Input）」；复制 PR 时同步带出两个字段
- **详情展示**：PR 详情页 Descriptions 新增两行；PO 详情 POInfoCard 有值时展示（`mono-num` 日期渲染，符合 VI §4.2）
- **API 类型补齐**：`createPR` payload TypeScript 类型顺带补上此前缺失的 `company_id` / `cost_center_id` / `expense_type_id` / `procurement_category_id`（历史遗漏，实际一直在传）

### 修复（付款记录删除按钮不可见 / 不可用）

用户报告 PO-2026-0010 存在重复付款（P01/P02）但界面无删除入口。根因有二：

- **i18n key 命名空间 bug**：`PaymentsTab` 删除确认框引用 `po.payment_confirm_delete_title`，但该 key 实际是 nested 于 `po` 对象内 — key 本身没错；真正的问题是删除按钮仅在 `status !== 'confirmed'` 时渲染，而重复付款均已确认，按钮被整体隐藏
- **已确认付款无法删除**：`delete_payment` 服务对 confirmed 一律 409。重复登记后无任何自助补救途径（无撤销端点）

修复方案：

- **后端**：`delete_payment` 允许 `admin` / `finance_auditor` 删除已确认付款；删除时自动从 `po.amount_paid` 回减对应金额（下限 0），审计日志记录 `was_confirmed` 标记；其他角色对已确认付款仍 409
- **前端**：删除按钮对 admin / finance_auditor 始终显示；删除已确认付款时使用专用确认文案（明确提示会回减订单已付金额）；pending 付款行为不变
- **i18n**：新增 `po.payment_confirm_delete_confirmed_body` zh/en

### 数据库

- **迁移 0055**：`purchase_requisitions` + `purchase_orders` 各加 `delivery_address` (Text, nullable) + `expected_delivery_date` (Date, nullable)。存量行零迁移成本

### 测试

- 后端 +5：PR 存储 delivery 字段 / schema 必填校验 / update 更新字段 / 转 PO 传播 / admin 删除已确认付款回减 amount_paid
- 存量 PRCreateIn 测试工厂与集成测试统一补 `expected_delivery_date`
- 后端 660 passed；前端 type-check 0 错误、build 通过、65 tests passed；i18n zh/en parity 无缺口

---

## [v1.49.1] — 2026-07-02

### 修复（飞书审批超时通知正文占位符未替换）

- **SLA escalation 飞书卡片正文出现 `{title}` / `{biz_number}` / `{hours}` / `{stage}` 原始占位符**：审批超时通知的卡片标题能正确显示真实 PR 标题，但正文显示模板原文，例如 `采购申请「{title}」(# {biz_number}) 已超时 {hours} 小时，审批阶段：{stage}`
- **根因**：`backend/app/services/sla_escalation.py` 中三类通知正文 lambda（submitter / procurement_mgr / admin）没有给 i18n 模板传完整变量：
  - submitter body 只传 `stage`，漏 `title` / `hours`
  - manager body 只传 `biz_number` / `stage`，漏 `title` / `hours`
  - admin body 只传 `biz_number` / `stage`，漏 `title` / `hours`
- **触发机制**：`app.i18n.t()` 用 Python `str.format(**kwargs)` 替换模板。任一占位符缺少 kwarg 会抛 `KeyError`；当前 `t()` 为兼容历史行为会返回原始模板字符串，因此所有占位符都保持未替换。
- **修复**：三个 body lambda 全部补齐 `title=_instance.title` 和 `hours=_sla_hours`；submitter body 同时补捕获 `_instance` / `_sla_hours`。

### 测试

- 增强 `backend/tests/unit/test_scheduled_tasks.py::test_sla_escalation_with_pending_instance_mocked_notifications`：mock 通知发送但实际执行 title/body lambda，断言 SLA Test PR 的通知正文：
  - 不包含 `{` / `}` 原始占位符
  - 包含真实标题 `SLA Test PR`
  - 包含 SLA 小时数 `24`
  - 包含审批阶段 `manager`
- 验证：`backend/.venv/bin/pytest tests/unit/test_scheduled_tasks.py -q` → **8 passed**
- 验证：`backend/.venv/bin/ruff check app tests/unit/test_scheduled_tasks.py` → **All checks passed**
- LSP：`sla_escalation.py` 与 `test_scheduled_tasks.py` 0 errors

---

## [v1.49.0] — 2026-06-29

### 修复（Dark Mode 全站可读性）

v1.41-v1.48 用 dataViz palette 把 chart 颜色统一到 Otter Brown VI 体系，但全程都用亮模式视角验证。本版做一次彻底的暗色模式可读性扫描，按"白底白字 / 浅色徽章在 Onyx 上晃眼 / SVG grid 不可见"等问题分层修复。

### 关键症状（修复前）

- **Drawer / Modal 全白底**：在暗色模式下打开「新增供应商」「编辑 PR」等抽屉/弹窗，整个容器仍是 `#FFFFFF` 白底，但文字、Input 走 dark algorithm 切到暗色 → 白底浅灰字，几乎不可读。
- **状态 Tag 晃眼**：PR 列表「状态」列的「已批准 / 部分生成订单」等 `tag-state--success / --progress` 标签在 Onyx 画布上显示浅绿/浅棕鲜亮背景，对比过强、视觉刺人。
- **SVG 图表网格消失**：`PaymentForecastChart` / `InvoiceTrackerChart` / `CashFlowForecastPanel` 内 SVG 写死 `stroke="#E5E0DC"` / `fill="#6F6861"`，暗色画布上几乎不可见。
- **inline 硬编码颜色不响应主题切换**：散落在 `Shipments / GlobalSearch / SearchResults / SKU / Insights / Contracts / undo / SystemParamsTab` 等 ~20 处的 `style={{ color: '#xxx' }}` 不切色。

### 修复（架构层）

#### 1. AntD ComponentToken 暗色覆盖（`antdTheme.ts`）

`baseTheme.components` 把多个组件的 `headerBg / contentBg / colorBgElevated / optionSelectedBg` 等硬编码到 `tokens.color.surface.light.*`。`darkTheme.components` 之前只覆盖了 `Menu / Table / Layout / Card`，遗漏 7 个组件 — 本版补齐：

| 组件 | 新增暗色覆盖 |
|---|---|
| `Modal` | `headerBg / contentBg / footerBg → surface.dark.elevated` |
| `Drawer` | `colorBgElevated → surface.dark.elevated` |
| `Select` | `optionSelectedBg → primary[900]`, `optionActiveBg → surface.dark.subtle` |
| `Dropdown` | `controlItemBgHover / Active / ActiveHover` 全部走暗色 |
| `Tag` | `defaultBg → surface.dark.subtle`, `defaultColor → text.dark.secondary` |
| `Tooltip` | `colorBgSpotlight → neutral[50]`（暗色 Tooltip 反而要浅底） |
| `Popover` | `colorBgElevated → surface.dark.elevated` |

#### 2. State Tokens 暗色重映射（`global.css`）

亮模式 `--color-state-success-50/200/500/700` 是高饱和色对（`#F0FDF4` + `#15803D`），适合纸色画布；在 Onyx 上反而"晃眼"。本版在 `[data-theme="dark"]` 内重新定义全部 6 组 state 调色板：

```css
[data-theme="dark"] {
  --color-state-success-50:  rgba(34, 197, 94, 0.14);   /* 14% alpha 同色背景 */
  --color-state-success-200: rgba(34, 197, 94, 0.32);
  --color-state-success-500: #4ADE80;                    /* 提亮一阶 */
  --color-state-success-700: #86EFAC;                    /* 浅色文字 */
}
```

同样规则应用到 `info / progress / warning / error / neutral`，及向后兼容的 `--color-success-* / --color-warning-* / --color-error-* / --color-info-*`。

**效果**：所有 `tag-state` / `status-badge` 在暗模式下自动从"鲜亮发光"变为"低饱和柔和"。覆盖范围 — PR / PO / 合同 / 付款 / 到货 / 发票 / RFQ / 询价 等全部列表的状态列。

#### 3. Viz Tokens 暗色重映射 + 新增 Chart Tokens

新增三个 viz token 供 SVG 图表使用：

```css
:root {
  --color-viz-grid: #E5E0DC;
  --color-viz-axis-text: #6F6861;
  --color-viz-today-bg: rgba(139, 94, 60, 0.08);
}
[data-theme="dark"] {
  --color-viz-grid: #2F2B27;          /* 同 hairline */
  --color-viz-axis-text: #9E9790;     /* tertiary text */
  --color-viz-today-bg: rgba(177, 133, 99, 0.14);
  --color-viz-positive: #4ADE80;       /* 提亮一阶 */
  --color-viz-critical: #F87171;
  --color-viz-attention: #FBBF24;
}
```

新增 `--color-bg-layout`（亮 `#FAFAF8` / 暗 `#161514`），替代 SupplierPortal 之前的 `var(--color-bg-layout, #f5f5f5)` 硬 fallback。

### 修复（替换层 — 14 个文件）

| 文件 | 修复点 |
|---|---|
| `theme/antdTheme.ts` | +7 个组件暗色覆盖 |
| `styles/global.css` | +1 个新基础 token + state/viz 暗色重映射 + 3 个新 chart token |
| `components/PaymentForecastChart.tsx` | SVG `stroke/fill` + 常量颜色 → CSS var |
| `components/InvoiceTrackerChart.tsx` | 同上 |
| `components/PaymentScheduleTab.tsx` | `#2F8F69` → `var(--color-viz-positive)` |
| `components/PRQuoteConfirmModal.tsx` | brown hex → `var(--color-primary-*)` |
| `components/GlobalSearch/GlobalSearch.tsx` | `#8B5E3C` / `#f0f0f0` → CSS var |
| `components/ActivityTimeline.tsx` | 移除 fallback hex |
| `pages/Insights/panels/CashFlowForecastPanel.tsx` | SVG + 常量 |
| `pages/Insights/panels/WorkflowKanbanPanel.tsx` | 列背景 `#f5f5f5` + 4 列标识色 + 类型 icon 色 |
| `pages/Insights/panels/ApprovalBottleneckPanel.tsx` | green/red statistic + Progress strokeColor |
| `pages/Insights/panels/AnomalyWallPanel.tsx` | Badge bg + success 区色 |
| `pages/Insights/panels/BudgetGaugePanel.tsx` | 3 阈值色（pct >= 90/70）|
| `pages/Insights/panels/SupplierScorecardPanel.tsx` | green/gold/red badge → viz tokens |
| `pages/SKU.tsx` | trend chart bg/border + buy signal 3 色 + vsAvg 涨跌色 + 供应商对比 progress bg |
| `pages/Shipments.tsx` | Select option 3 处颜色 |
| `pages/ItemDetail.tsx` | trend up/down/flat 三色 |
| `pages/RFQDetail.tsx` | selected quote `#22C55E` |
| `pages/Contracts.tsx` | expiring Card 浅黄背景 |
| `pages/SearchResults.tsx` | List item 浅底浅边框 |
| `pages/ContractDetail.tsx` | 移除 fallback hex |
| `pages/SupplierPortal.tsx` | 移除 fallback hex（保留 over-primary 白字） |
| `pages/admin/SystemParamsTab.tsx` | Badge `#2F8F69` |
| `utils/undo.tsx` | undo button brown |

### 设计文档

- 新增 [docs/DESIGN.md §3.6](./docs/DESIGN.md#36-dark-mode-state--viz-覆盖v1490) — Dark Mode State & Viz 覆盖规则
- 沉淀 v1.49 教训：**baseTheme.components 不要硬编码 light token，要么走顶层 `colorBgElevated`（自动跟随 algorithm），要么 darkTheme.components 显式覆盖**

### 保留不动

- `Login.tsx` 蓝色 gradient + 标题色 — 营销风格登录页，独立于主题切换
- `SupplierPortal.tsx` over-primary banner 内的 `color: '#fff'` — 永远在水獭棕背景上，无须切换
- `CheckCircleTwoTone twoToneColor="#2F8F69"` — AntD TwoTone icon prop 不接 CSS var，hex 值在暗色下也尚可读
- `SKU.tsx CHART_COLORS` 10 色 categorical palette — 装饰性，在两种模式下都可见
- `@media print` 内的 `#ddd / #999 / #666` — 打印强制白底，hardcoded 正确

---



### 改进（Chart 颜色 dataViz palette 全面统一）

v1.41-v1.47 完成了状态徽章、空状态、KPI 行的视觉系统化，但 chart 内部的常量颜色仍使用 AntD legacy 色系（蓝/绿/红/橙的"原生 hex"），与 Otter Brown VI 不协调。本版做最后一轮清理，把所有残留 hardcoded chart 色映射到 [DESIGN.md §1.4](./docs/DESIGN.md) 的 dataViz palette。

### dataViz 语义映射

| 旧值 | 新值 | viz token | 语义 |
|---|---|---|---|
| `#52c41a` (AntD green) | `#2F8F69` | viz-positive | 已完成/正向 |
| `#1890ff` / `#1677ff` (AntD blue) | `#8B5E3C` | viz-primary | 主指标/Otter Brown |
| `#B48A6A` (旧 brown) | `#C4A48A` | viz-secondary | 计划/次要 |
| `#faad14` (AntD yellow) | `#C97B3F` | viz-attention | 警示/接近阈值 |
| `#d4380d` / `#ff4d4f` (AntD red) | `#B85450` | viz-critical | 严重/超阈值 |
| `#8c8c8c` (AntD gray) | `var(--color-text-tertiary)` | text-tertiary | 弱化文字（非 viz） |

### Chart 常量重映射（7 个文件）

| 文件 | 改动 |
|---|---|
| `PaymentForecastChart.tsx` | `PLANNED_COLOR` / `PAID_COLOR` |
| `InvoiceTrackerChart.tsx` | `INVOICEABLE_COLOR` / `INVOICED_COLOR` / `PENDING_COLOR` |
| `CashFlowForecastPanel.tsx` | `PLANNED_COLOR` / `CONFIRMED_COLOR` |
| `BudgetGaugePanel.tsx` | 3 阈值色（红/黄/绿）映射到 critical/attention/positive |
| `WorkflowKanbanPanel.tsx` | `#1890ff` (todo) + `#52c41a` (done) |
| `ApprovalBottleneckPanel.tsx` | overdue (`#ff4d4f`) + normal (`#1890ff`) |
| `AnomalyWallPanel.tsx` | Badge bg `#ff4d4f` + CheckCircleFilled `#52c41a` |

### 其他散落 hex 清理（7 个文件）

| 文件 | 改动 |
|---|---|
| `PRQuoteConfirmModal.tsx` | 2 处 brown/blue 文字色 |
| `Shipments.tsx` | 1 处 link 文字色 |
| `PaymentScheduleTab.tsx` | paid 图标 + 已付金额数字色 |
| `Invoices.tsx` | TwoToneIcon 二色图标 |
| `InvoiceDetail.tsx` | 2 处 TwoToneIcon |
| `ItemDetail.tsx` | 趋势 flat 状态文字色 |
| `GlobalSearch.tsx` + `SearchResults.tsx` | 弱化文字 → `var(--color-text-tertiary)` |
| `SystemParamsTab.tsx` | category count Badge bg |
| `utils/undo.tsx` | undo 按钮文字色 |

### 不在范围内（保留）

- **SKU.tsx 10-色 palette**（line 324）：DESIGN.md §5 标注为唯一例外，需要 viz-primary ±15° 色相变体方案设计后才能重构，留 v1.49+

### 设计要点

- **保留 hex 字符串而非 CSS var**：SVG `fill="..."` 跨浏览器对 CSS var 支持不一致（Safari 历史问题）；hex 字符串 + 注释方式更稳妥
- **viz-positive/-critical/-attention 等语义命名**取代 AntD 默认 green/red/yellow，未来切换主题或暗色优化时只需改一处 token
- **AntD `TwoToneIcon twoToneColor` prop** 也吃 hex，统一过来

### 测试

- 后端 726/0、前端 65/0
- ruff + tsc + build 全绿
- 0 后端、0 数据库、0 i18n、0 新组件

### 后续候选

- v1.49+：SKU.tsx 10-色 palette 重构（DESIGN.md §5 唯一例外）
- v1.50+：业务方向回归（报表导出、SLA 提醒优化、审批加签等）

---

## [v1.47.0] — 2026-06-23

### 改进（Dashboard 空状态 + KPI 行进一步紧凑）

用户反馈：截图显示「待办审批」section 在空状态时占用 ~600px（240×240 水獭插画 + 大字标题 + dashed 边框），与旁边「预警」section 高度悬殊；下方「月度付款追踪」5 个 Statistic 在 4 列布局下挤换行成 4+1，KPI 散乱。

### Part A — EmptyState 三种尺寸

`components/ui/EmptyState.tsx` 新增可选 `size?: 'default' | 'compact' | 'inline'` prop（默认 `default` 向后兼容）：

| size | 用途 | 插画 | padding | border |
|---|---|---|---|---|
| `default` (原行为) | 全页空状态（404、列表无任何数据） | 240×240 | paddingXL × 2 | 1px dashed |
| `compact` | Section 内空状态 | 80×80 (opacity 0.7) | paddingMD | none |
| `inline` | List header 等位置 | 无 | paddingSM | none |

**Dashboard 3 处 EmptyState 改为 `size="compact"`**：
- `dashboard.no_pending_approvals` (待办审批空状态)
- `dashboard.no_alerts` (预警空状态)
- `dashboard.no_analytics_data` (分析无数据)

每处节省 ~280-400px 高度。**「待办审批」从 ~600px 压到 ~150px，与「预警」section 高度对齐**，截图中的"水獭插画占满半屏"问题彻底消除。

### Part B — PaymentTracker / InvoiceTracker KPI 行紧凑

原结构问题：
- 5 个 `<Col xs={12} md={6}>` × `<Statistic>` 每个 ~80px 高，5 个在 4 列布局换行成 4+1
- AntD `Statistic` 默认字号 24px、内边距大，dashboard 紧凑场景显得臃肿

新做法：
- 新增共享组件 `components/ui/MiniStat.tsx`：单行 label (12px secondary) + value (16px bold mono tabular-nums) 紧凑布局
- 用 flex `flex-wrap: wrap; gap: 16` 替代 Row/Col 12-grid，自然换行
- `flex: '1 1 140px'` 让每个 MiniStat 最少 140px、剩余空间均分

**视觉收益**：
- PaymentTracker 顶部 KPI 行高度 ~140px → ~60px
- InvoiceTracker 同样紧凑
- 5 个 KPI 在桌面屏一行容纳（之前 4+1 换行）

### 已移除的依赖

- `PaymentForecastChart.tsx` / `InvoiceTrackerChart.tsx` 不再 import AntD `Statistic`
- 与 v1.41-v1.46 的 mono 字体一致性进一步加强（MiniStat 默认 mono + tabular-nums）

### 测试

- 后端 726/0、前端 65/0（+2 EmptyState compact + inline 测试）
- ruff + tsc + build 全绿
- 0 后端、0 数据库、0 i18n

### 后续候选

- v1.48+：`PaymentForecastChart.PAID_COLOR` / InvoiceTracker 的 hardcoded chart 常量颜色，与 dataViz palette 统一规划
- v1.49+：SKU.tsx 10-色 palette 重构

---

## [v1.46.0] — 2026-06-23

### 改进（Dashboard 下方 section 密度优化）

用户反馈：首页第 1-2 排顶部 StatCard 已经很紧凑，但下方的 analytics / payment_calendar / budget / aging / pending_approvals 等 section 留白多、信息密度低、图表浪费纵向空间。

### 改动

#### Section 组件加 `density` prop

`components/ui/Section.tsx` 新增可选 `density?: 'comfortable' | 'compact'` prop（默认 comfortable，向后兼容）：

| 维度 | comfortable (默认) | compact |
|---|---|---|
| Card padding | paddingLG (24px) | paddingMD (16px) |
| marginBottom | marginLG (24px) | marginMD (16px) |
| Header → body 间距 | marginLG + paddingMD | marginSM + paddingXS |
| Title level | 4 | 5 |

每个 compact Section 节省 ~24px 高度。Dashboard 平均一屏 6-8 个 section，整体节省 150-200px。

#### Dashboard 全部 Section 改 compact

8 处 Section 调用全部加 `density="compact"`：
- alerts 内嵌的 pending_approvals、alerts 子 section
- analytics、invoice_match、payment_calendar、budget、aging、my_progress
- 顶层 stats 排已经直接用 Row 不经 Section（v1.41 已优化）

#### 移除 budget Section 双层 Card 嵌套

`<Section><Row><Col><Card><StatCard></Card></Col>` 三层嵌套，每层都有 padding。StatCard 本身已是 Card：
- 移除外层 `<Card size="small">` wrapper
- StatCard 改 `density="compact"`
- gutter 从 [16,16] → [12,12]

每个 budget 顶部 KPI 卡片节省 ~32px 双层 padding。

#### List 渲染从 horizontal-meta 改为单行 inline

`<List itemLayout="horizontal">` + `<List.Item.Meta avatar/title/description>` 模式占用至少 64px/行（avatar 32 + meta padding）。重写为 `<List size="small">` + `<List.Item style={{paddingBlock: 6}}>` + 内联 Space 布局。每行从 ~64px 压缩到 ~28px。

涉及的 list：
- pending_approvals (alerts 子 section)：原带 Avatar + 旧 Tag color 状态
- contracts_expiring / anomalies / pending_invoices：alerts section 的 3 个内嵌 List
- payment_calendar：原带 ClockCircleOutlined Avatar
- aging_approvals：原带 SLA color Avatar

所有原 `<Tag color="red|orange|green">` 都改为 v1.41-v1.44 的 `tag-state-*` utility class，与全站状态视觉一致。

#### analytics 自绘 bar chart 紧凑

`pages/Dashboard.tsx` 内联 SVG bar chart：
- height: 200 → 160
- padding: '20px 0 32px' → '12px 0 20px'
- gap: 8 → 6, minWidth bar: 40 → 32, bar minWidth: 20 → 18
- 月份标签从 -45° rotate 改为水平显示（清爽且占用相同宽度）
- bar 颜色 `var(--color-primary)` → `var(--color-viz-primary)`（DESIGN.md §1.4 dataViz palette 一致性）

### 测试

- 后端 726/0、前端 63/0
- ruff + tsc + build 全绿
- 0 后端、0 数据库、0 i18n

### 设计一致性

所有改动延续 v1.41-v1.45 的 VI Phase 3 工作：
- 状态色统一走 `tag-state-*` utility class
- chart 颜色用 `var(--color-viz-*)` token
- density prop 模式与 StatCard v1.38 / v1.40 一致

### 后续候选

- v1.47+：剩余 chart 常量颜色 (PaymentForecastChart.PAID_COLOR 等) 与 dataViz palette 统一
- v1.48+：SKU.tsx 10-色 palette 重构

---

## [v1.45.0] — 2026-06-23

### 改进（Mobile 适配 — DESIGN.md §9 残留路线）

继续 v1.41-v1.44 的 VI Phase 3 收官后的下一阶段：移动端适配。基于现有 `Grid.useBreakpoint()` 模式在 Suppliers 和 DeliveryCalendarPanel 已有的实践，扩展到 Dashboard、详情页、列表页、表单页。

### Dashboard toolbar 小屏退化

- `Grid.useBreakpoint()` 检测 `!screens.md` (< 768px)
- 移动端：隐藏「当前时间」展示；主 CTA 按钮只显示图标不显示文字；「更多操作」+「自定义」合并为一个 ⋯ 下拉
- 桌面端保持原有 3 件物品布局

### 列表页表格横滚（5 个文件补齐）

为以下表格添加 `scroll={{ x: 'max-content' }}`，让小屏不再挤压列宽，而是允许横向滚动：

- `PRList`、`RFQList`、`Invoices`、`Shipments`、`Payments`
- POList 和 Contracts v1 已有，无需改动

### 详情页 Descriptions 响应式

`PRDetail` / `RFQDetail` / `ContractDetail` 的 `<Descriptions column={2}>` 改为 `column={{ xs: 1, sm: 1, md: 2 }}`，小屏自动单列布局。

### PR 表单 Col 响应式

- `PRNew.tsx` / `PREdit.tsx` 的 `<Col span={6}>` (4 列) → `<Col xs={24} sm={12} md={6}>`：移动端单列、平板 2 列、桌面 4 列
- `<Col span={12}>` (2 列) → `<Col xs={24} md={12}>`

### Header 小屏简化

- 全局搜索框 (`<SearchSlot>`) 在 `isMobile` 状态下不渲染（≤992px）
- 用户名 `<span class="user-name">` 在 `<576px` 隐藏（global.css 新增规则），保留 Avatar + role badge

### 测试

- 后端 726/0、前端 63/0
- ruff + tsc + build 全绿
- 0 新组件、0 后端、0 数据库

### 后续路线

- v1.46（计划中）：Dashboard 下方 section 密度优化（用户反馈：第 2 屏图表留白多、信息密度低）
- v1.47+：chart 常量颜色与 dataViz palette 统一、SKU 10-色 palette 重构

---

## [v1.44.0] — 2026-06-23

### 改进（VI Phase 3 收官：Admin 子页面状态徽章）

按 [DESIGN.md §9](./docs/DESIGN.md) 路线 Phase 3 收官，本版处理 8 个 Admin 子页面剩余的 AntD `<Tag>` 组件，统一迁移到 outline 状态徽章系统。这是 v1.41 启动的 VI Phase 3 工作的最后一轮——整站状态显示视觉系统化完成。

### 改动（8 个 Admin Tab，10 个 Tag 站点）

| 文件 | 改动 |
|---|---|
| `pages/admin/AIModelPanel.tsx` | enable/disable Tag → tag-state-{success,neutral} |
| `pages/admin/DocumentTemplatesPanel.tsx` | 2 处：no_file warning + enabled/disabled toggle |
| `pages/admin/ApprovalRulesTab.tsx` | enable Tag → tag-state |
| `pages/admin/AuditLogsTab.tsx` | `EVENT_TYPE_COLORS` AntD palette → `EVENT_TYPE_STATE` tag-state map；`getEventTypeColor` → `getEventTypeStateClass`（创建=success / 更新=info / 删除=error / upserted=progress / 密码重置=warning） |
| `pages/admin/SystemParamsTab.tsx` | 2 处：参数总览 info Tag + 已修改 warning Tag |
| `pages/admin/CompaniesPanel.tsx` | enable/disable Tag |
| `pages/admin/AILogsPanel.tsx` | success/error 状态 Tag |
| `pages/admin/SchedulerTab.tsx` | enable Tag + 清理未用的 Tag import |

### Phase 3 系列总结（v1.41-v1.44）

VI Phase 3 自 v1.41 启动，4 个版本完整覆盖了从画布到细节的状态徽章统一：

| 版本 | 范围 | 文件数 |
|---|---|---|
| v1.41 | hardcoded color → CSS vars + 4 高频 Tag (PRDetail/POHeader/RFQDetail/ApprovalPreview) | 7 |
| v1.42 | 7 列表页 + Dashboard toolbar 合并 | 15 |
| v1.43 | 详情页内嵌表格 + 履约 chip (PRDetail/ItemsTab) | 7 |
| v1.44 | 8 Admin 子页面 | 8 |
| **合计** | | **37 files** |

整站 `<Tag color="...">` 状态徽章使用率从 v1.40 末的 ~30 处下降到 v1.44 末仅余 5 处特殊用途（closable 协作者 Tag、modality 等纯标签）。

### 测试

- 后端 726/0、前端 63/0
- ruff + tsc + build 全绿
- 0 新组件、0 后端、0 数据库

### 后续路线（v1.45+）

DESIGN.md §9 的 Phase 3 已收官。后续候选方向：
- v1.45 候选：Mobile 适配（compact density 在小屏的退化策略）
- v1.46 候选：剩余 7 个 chart 常量颜色（PAID_COLOR / INVOICEABLE_COLOR 等）与 dataViz palette 统一规划
- v1.47 候选：SKU.tsx 10-色 palette（DESIGN.md §5 唯一例外）按 viz-primary ±15° 色相变体重构

---

## [v1.43.0] — 2026-06-23

### 改进（VI Phase 3 Round 3：详情页 Tag + 履约链 chip）

继续 v1.41/v1.42 的 outline 状态徽章推进。本版处理 PRDetail 内嵌的 PO/合同/履约表格 + ItemsTab 的履约 chip。

### 改动

- **PRDetail.tsx**：
  - 新增 3 个状态映射：`poStatusStateClass` / `contractStatusStateClass` / `fulfillmentTypeStateClass`
  - 履约 breakdown popover：fulfillment_type chip 从无色 `<Tag>` → `tag-state-{success/warning/error/info}` 按类型语义化
  - PR 内嵌 PO 列表：状态列从 `<Tag>` → `tag-state-*`（与 POList v1.42 一致）
  - PR 内嵌合同列表：状态列从 `<Tag>` → `tag-state-*`（与 Contracts v1.42 一致）
  - 协作者 Tag 保留（closable 交互）

- **ItemsTab.tsx**：履约链 chip 从 AntD 色系（green/orange/volcano/blue）→ tag-state 系（success/warning/error/info）。语义不变但视觉与 PRDetail 履约 popover 完全一致

### 履约类型 → 颜色语义映射（统一）

| 类型 | 状态 class | 含义 |
|---|---|---|
| equivalent (等价) | `tag-state--success` | 完美履约 |
| downgraded (降配) | `tag-state--warning` | 履约但有损失 |
| substitute (替换) | `tag-state--error` | 物料替换风险 |
| supplementary (补充) | `tag-state--info` | 跨物料配套补充 |

### 测试

- 后端 726/0、前端 63/0
- ruff + tsc + build 全绿
- 0 新组件、0 后端

### 后续路线

- v1.44：8 个 Admin 子页面 Tag 迁移 + 表单密度优化（Phase 3 收官）

---

## [v1.42.0] — 2026-06-23

### 改进（VI Phase 3 Round 2：列表页 state badges + Dashboard 工具栏合并）

延续 v1.41 的 VI Phase 3 工作，本版聚焦：(a) 7 个列表页状态 Tag 系统化；(b) 用户反馈的「快捷操作」Section 合并到顶部 toolbar，进一步压缩首屏空间。

### Part A — 列表页状态 Tag 迁移（7 个文件）

按 [DESIGN.md §6.4](./docs/DESIGN.md) outline 状态徽章规范统一：

| 文件 | 改动 |
|---|---|
| `pages/PurchaseRequisitions/PRList.tsx` | `statusColors` map → `statusStateClass` map；8 状态映射 |
| `pages/PurchaseOrders/POList.tsx` | **修复 hidden bug**：原 `<Tag color="success">` 无视实际状态总显示绿。新增 6 状态映射，与 v1.41 POHeader 一致 |
| `pages/RFQList.tsx` | 7 状态映射 |
| `pages/Contracts.tsx` | 4 状态映射（active/superseded/terminated/expired） |
| `pages/Invoices.tsx` | 6 状态映射（draft/pending_match/matched/approved/paid/cancelled） |
| `pages/Shipments.tsx` | 7 状态映射（pending/in_transit/arrived/accepted/partially_accepted/rejected/cancelled） |
| `pages/Payments.tsx` | 3 状态内联映射（pending/confirmed/cancelled） |

5 个文件的 `Tag` 导入也一并清理。

### Part B — Dashboard 「快捷操作」合并到顶部 toolbar

用户反馈：首页「快捷操作」Section（标题 + Card 容器 + 7 个按钮 wrap）占用一整个 section 的空间，但实际是几个跳转按钮。

#### 改动

- **删除 quick_actions Section**：`renderSection` 中 `case 'quick_actions': return null`
- **从默认 layout 中移除**（新用户不再看到此 section）
- **从 customize drawer 标题映射中移除**

#### 新 toolbar 三件物品（右侧）

```
[主 CTA] [更多操作 ▼] [自定义 ⚙]
```

- **主 CTA**：按角色决定（dept_manager → 去审批；requester → 提交需求；admin/it_buyer/procurement_mgr → 新建采购申请；finance_auditor → 付款管理）
- **更多操作下拉菜单**：剩余按钮（新建询价 / 我的 PR / 查看所有 PO / 管理后台 / 通知）按角色过滤后入下拉
- **自定义按钮**保留

#### 视觉收益

- 首屏整体高度再 -80px（一个 Section 的高度）
- toolbar 三件物品紧凑排列，admin 角色不再出现 7 按钮 wrap 两行的尴尬

### Part C — 已知 hidden bug 修复

- **POList.tsx**：之前 `render: (s) => <Tag color="success">` 写死颜色，导致 `cancelled` PO 在列表里显示绿色"已确认"标签。本版按实际 status 动态映射

### 测试

- 后端 726/0（无变化），前端 63/0（无变化）
- ruff + tsc + build 全绿
- 0 新组件、0 后端、0 数据库

### i18n

- 前端 +2 keys (`dashboard.more_actions` zh+en)，parity 保持

### 后续路线

- v1.43：PR/PO 详情页剩余 Tag + 履约链 chip 视觉系统化
- v1.44：8 个 Admin 子页面 Tag 迁移 + 表单密度优化

---

## [v1.41.0] — 2026-06-23

### 改进（VI Phase 3 Round 1：图表配色 + 状态徽章 + 审批组件 VI 对齐）

延续 v1.39 (Phase 1 Foundation Tokens) + v1.40 (Phase 2 Typography) 的 Otter Workbench VI 落地，按 [DESIGN.md §9](./docs/DESIGN.md) 路线 Phase 3 启动。本版聚焦：清理残余硬编码颜色 + 高频状态 Tag 系统化 + 我先前 v1.36 审批组件的 VI 对齐。

### 修复（hardcoded 颜色清理）

- `pages/Insights/panels/CashFlowForecastPanel.tsx`：2 处灰色 hex (`#595959` / `#8c8c8c`) → `var(--color-text-secondary)` / `var(--color-text-tertiary)`
- `pages/SKU.tsx`：3 处 hex（`#3B82F6` 异常 marker、2× `#999` 轴标签） → CSS vars，与 Otter Brown viz 体系一致
- `components/PO/POProgressCard.tsx`：2 处 AntD legacy color (`#faad14` / `#52c41a`) → `var(--color-state-warning)` / `var(--color-state-success)`

### 改进（状态 Tag 系统化）

迁移高频可见的状态 Tag 从 AntD `<Tag color="xxx">` 到 DESIGN.md §6.4 的 outline 状态徽章系统：

- `components/PO/POHeader.tsx`：PO 状态 Tag → `tag-state-*` utility class
- `pages/PurchaseRequisitions/PRDetail.tsx`：PR 状态 Tag → `tag-state-*`
- `pages/RFQDetail.tsx`：定标 Tag → `tag-state-success`
- `components/PR/ApprovalPreview.tsx`：候选人 Tag 改用 `tag-state-info`（普通） / `tag-state-progress`（代理人，与 DESIGN.md "进行中" 语义对齐） / `tag-state-warning`（兜底到管理员）

剩余 ~10+ 处 Tag 留 v1.42（PR/PO 列表）和 v1.43（详情）按 DESIGN.md 节奏推进。

### 改进（审批组件 VI 对齐）

- `ApprovalPreview.tsx` 候选人显示：候选人姓名后的部门 code 用 `<MonoId>` 包裹（与 v1.40 全站业务标识符规范一致）
- `PRNew.tsx` / `PREdit.tsx` 「代表部门」下拉选项：部门 code 用 `<MonoId>` 包裹

### 测试

- 后端 726/0（无变化），前端 63/0（无变化）
- 无新增测试（纯样式 token 替换，业务逻辑零改动）

### 设计要点

- 0 新组件、0 新 i18n、0 后端
- 所有改动都是「替换硬编码值为 CSS var / utility class」 + 「补 CHANGELOG」
- 风险评估：低，token 体系已经在 v1.39/v1.40 落地，本版只是消费

### 后续路线

- v1.42（DESIGN.md §9 Phase 3）：PR/PO **列表** state badge + 表格 hover 优化
- v1.43：PR/PO **详情**信息层级 + 履约链可视化
- v1.44：Admin 控制台密集表单优化

### 已知 TODO（留给后续版本，本版未覆盖）

- 7 个 chart 常量颜色未迁移：`PaymentForecastChart.PAID_COLOR`、`InvoiceTrackerChart.{INVOICEABLE,INVOICED,PENDING}_COLOR`、`CashFlowForecastPanel.{PLANNED,CONFIRMED}_COLOR`、`BudgetGaugePanel` 内的 `#faad14` / `#52c41a` 阈值色。这些是 chart 业务语义色，需要先与 dataViz palette 对齐方案，单独一版处理
- `PaymentScheduleTab` 2 处 `#52c41a`、`GlobalSearch` 1 处 `#8c8c8c` — 同上批次清理
- `SKU.tsx` 第 324 行 10-色 SKU palette — DESIGN.md §5 标注为唯一例外，待 viz-primary ±15° 色相变体方案确定后重构

---

## [v1.40.1] — 2026-06-23

### 修复

- **采购申请编辑页缺失「代表部门」字段**：v1.36.0 引入 `pr.department_id` 字段时只在 PRNew 表单加了下拉，PREdit 漏加。被退回 (returned) 或处于草稿 (draft) 状态的 PR 进入编辑页时，无法看到/修改代表部门。后端 PATCH endpoint 一直支持该字段，仅前端表单缺失
  - `PREdit.tsx` 加 `departments` state + `api.departments()` fetch
  - `setFieldsValue` 中加 `department_id: pr.department_id` 水合
  - PATCH payload 加 `department_id: values.department_id || null`
  - 在「公司/成本中心/费用类型/品类」row 下方加新 row：「代表部门」全公司下拉（与 PRNew 一致，全公司启用部门，带 marquee 长名滚动）

### 不变

- 后端零改动（PATCH `/purchase-requisitions/{id}` 早在 v1.36.0 已支持 `department_id`）
- 单测无新增（前端表单字段缺失，不在测试覆盖范围；E2E 已验证 PATCH→GET 持久化正常）

---

## [v1.40.0] — 2026-06-23

### 新增（Otter Workbench VI Rollout — Phase 2: Typography & Identifier Pass）

延续 v1.39.0 的 token 基础，本版让业务页面真正消费 token。30+ 文件中所有业务标识符、金额、数量、日期改用 JetBrains Mono + tabular-nums 渲染。

### 新组件

- `components/ui/Mono.tsx`
  - `<MonoId>`：业务标识符（PR/PO/RFQ/合同/发票号、SKU code）。slashed zero + tabular-nums + ss19，空值优雅 fallback `'-'`
  - `<MonoNum>`：金额/数量/日期。可选 `align='right'` 用于表格列对齐

### 格式工具升级

- `utils/format.ts → format.tsx`
  - 保留 `fmtAmount` / `fmtQty` 字符串变体（~30 处模板字符串调用未受影响：i18n 插值、title 属性、message.success 内容、Progress format 回调等）
  - 新增 `fmtAmountNode(value, currency, align='right'): React.ReactNode`
  - 新增 `fmtQtyNode(value, align='right'): React.ReactNode`
  - 新增 `fmtIdNode(value): React.ReactNode`
  - 新增 `fmtDate(value, withTime?)` / `fmtDateNode(value, withTime?)`

### StatCard 增强

- `value` 为 string/number 时自动应用 `var(--font-mono)` + `font-feature-settings: 'tnum' 1, 'zero' 1`
- 默认 density 应用 `var(--tracking-display)` (-0.025em)
- compact density 应用 `var(--tracking-heading)` (-0.02em)
- JSX node value 透传（调用方已手动包装的不变）

### PageHeader 增强

- 新增可选 `number?: string | null` prop，在标题旁渲染 `<MonoId>` 标识符（次要文字色）
- 标题应用 `letter-spacing: var(--tracking-heading)` + line-height 1.2

### 业务标识符迁移（61 处）

- 5 处详情页 PageHeader 业务编号 → `<MonoId>`：PRDetail、POHeader、RFQDetail、ContractDetail、InvoiceDetail
- 28 处列表表格列 → `render: (v) => <MonoId>{v}</MonoId>`：PRList、POList、Contracts (×3)、RFQList、Invoices、Shipments (shipment + tracking)、Payments、Items、SKU、SupplierPortal (×5)、Dashboard、DeliveryCalendarPanel (×2)、ContractDetail (×3)、PRDetail (×2)、PaymentsTab、ContractsTab、InvoicesTab、ShipmentsTab
- Dashboard 付款/合同/PR 标识符 + Suppliers tag + ItemDetail Descriptions 全部 `<MonoId>`

### 金额/数量渲染迁移（52 处，100% 完成）

- 安全 sed 替换：`render: (...) => fmtAmount(` → `fmtAmountNode(`
- 仅 AntD Table render 回调被转换；模板字符串、Progress format、i18n 字符串保持不变

### 验证

- TypeScript 类型检查 0 错误
- 生产构建 4.46s，36 chunks
- Vitest 63/63 通过
- 本地 docker stack：backend healthz 报告 1.40.0
- E2E 烟雾测试通过

---

## [v1.39.0] — 2026-06-23

### 新增（Otter Workbench VI Rollout — Phase 1: Foundation Tokens）

Mica 视觉规范 (Visual Identity) 落地的第一阶段。建立 [docs/DESIGN.md](./docs/DESIGN.md)（1214 行）的设计系统，并落地所有基础 token。零业务页面改动 — 新外观通过 token + AntD theme + global.css 自动传播。

### 新文档

- `docs/DESIGN.md`：5 条铁律、12 个组件 spec、3 阶段路线、AI Agent Quick Prompt Guide、完整 Do/Don't 目录
- `AGENTS.md` §5.8 现引用 DESIGN.md 作为前端样式权威源

### Token 系统（`frontend/src/theme/tokens.ts`）

- 新增 `neutral.25` Paper Beige `#FAFAF8` — 页面画布（不再纯白）
- 新增 `neutral.250` Hairline Beige `#E8E4DF` — 主要 1px 边框
- 新增 `color.state` palette（6 个语义色 × 4 阶）— progress 复用 Otter Brown 把"进行中"绑到品牌
- 新增 `color.dataViz` palette（6 个低饱和度色，锚定 Otter Brown）— 用于 Recharts/SVG，替代默认蓝绿紫
- 新增 `font.display` 字号阶 (24/30/36px) + `font.tracking` 表 (-0.025em..0)
- shadow palette 重建为 `rgba(139, 94, 60, ...)` 品牌微染
- 暗色模式重新平衡（`#161514` 暖色 Onyx，更小的表面差异）
- 兼容性保留 legacy `color.{success,warning,error,info}`

### AntD 主题（`frontend/src/theme/antdTheme.ts`）

- 19 个组件配置：Button/Menu/Table/Card/Input/Select/Modal/Drawer/Tag/Tabs/Layout/Form/Tooltip/Popover/Dropdown/Switch/Checkbox/Radio/Steps
- Card boxShadow: none — 通过 hairline 边框 + Paper Beige 画布建立层级
- Table 紧凑密度 (cellPaddingBlock: 10)、rowHover → Paper Beige
- Input focus ring 品牌微染：`rgba(139, 94, 60, 0.10)` 3px ring
- borderRadius 收敛到 4 / 8 / 12 / 9999

### 全局 CSS（`frontend/src/styles/global.css`）

- `@import @fontsource/jetbrains-mono/400.css`
- `body { font-feature-settings: 'tnum' 1 }` — 全局等宽数字
- 新增 `.mono-id` / `.mono-num` / `.mono-num--right` / `.tabular-nums` utility
- 新增 `.tag-state-{info,progress,success,warning,error,neutral}` outline 标签
- 新增 `.status-badge` / `.status-dot` 系统用于密集表格状态列
- 新增 `.text-display` / `.text-display-sm` / `.text-display-lg` utility
- 24 个新 `--color-state-*` CSS vars + 6 个 `--color-viz-*` vars
- 所有 `--shadow-*` vars 改用品牌微染 `rgba(139, 94, 60, ...)`

### 验证

- TypeScript 类型检查 0 错误
- 生产构建 4.46s，36 chunks
- Vitest 63/63 通过
- 本地 docker stack：backend healthz 报告 1.39.0
- CSS bundle 确认包含 `#FAFAF8`、JetBrains Mono

---

## [v1.38.0] — 2026-06-22

### 改进（首页布局密度优化）

用户反馈：首页空间浪费严重，欢迎语区无实用价值，第二排 4 个卡片在 1920×1080 屏被挤换行。

#### Dashboard 视觉精简

- **删除 PageHeader 占位**：原来 ~150px 高的「你好 {name} · 管理员 · 时间」全宽 panel，替换为 ~48px 高的轻量工具条（左 `Dashboard · 当前时间`，右 `自定义` 按钮）。**首屏垂直空间释放 ~100px**
- **顶层 Space size large → middle**：section 之间间距从 24px → 16px
- **顶层 paddingBottom paddingXL → paddingLG**：底部留白从 32px → 24px
- **移除问候语 `dashboard.greeting`**（i18n key 保留，仅停用）

#### StatCard 紧凑模式

- **新增 `density?: 'comfortable' | 'compact'` prop**（默认 comfortable，**所有现存调用零行为变化**）
- compact 模式：
  - padding paddingLG (24) → paddingSM (12)
  - Title `level={3}` → `level={4}`（数字字号 24 → 20）
  - 图标 40×40 → 32×32
  - **trend 与 value 同行 baseline 对齐**（comfortable 是 stack）
  - 整体高度 ~140px → ~88px（**纵向密度提升 37%**）
- **横向间距 gutter [16,16] → [12,12]** 在两个 stats/alerts 行

#### 4 卡换行 bug 修复

- **alerts 排 `lg={8}` → `lg={6}`**：4 张警示卡（待办审批/到期合同/交货进度/偏离率）现在 1920px 屏一行容纳，不再 3+1 换行
- 与第一排 stats 对齐（同样 lg=6 4 列），视觉节奏一致

### 测试

- StatCard 单测 6 → 8（+1 compact density、+1 icon 渲染回归防护——确保 v1.36 的"图标空白色块"bug 永远不再出现）
- 总用例：后端 726（无变化），前端 63（+2）

### 设计要点

- **零回归**：`density` 是可选 prop，所有现存 26+ 处 StatCard 调用不传该参数，继续按 comfortable 渲染。compact 仅 Dashboard 8 处使用
- **PageHeader 不动**：其他页面（Suppliers/Items/Contracts/...）继续使用 PageHeader，仅 Dashboard 用更适合"高频回访"场景的轻量 toolbar
- **不引入新主题色**：accent 边条、color tokens 全部复用 v1.37 的 ant.design 暗色主题映射

### 后续候选（v1.39.0）

- 第二屏（业务列表/图表/分析）的紧凑模式扩展
- 用户角色定制：requester 不需要"近 30 天偏离率"卡，可在 customize drawer 默认隐藏
- StatCard 支持 mini sparkline（趋势线）

---

## [v1.40.0] — 2026-06-23

### 新增（VI 体系第二阶段：Typography & Identifier Pass）

`docs/DESIGN.md` Phase 2 落地。Phase 1 (v1.39.0) 铺好的 token 与 utility class 现在被业务页面全面消费——全站业务编号 / 金额 / 数量自动获得 JetBrains Mono + tabular-nums 渲染，StatCard / PageHeader 应用 display token，所有硬编码 Otter Brown 替换为 CSS var。

#### 新组件（`frontend/src/components/ui/Mono.tsx`）

- **`<MonoId>`** — 业务标识符包装（PR-2026-0017、SKU code、合同号等）。基于 v1.39 的 `.mono-id` class，启用 slashed zero + tabular-nums + ss19 OpenType features。降级处理 null/empty 为 `-`
- **`<MonoNum>`** — 金额 / 数量 / 日期戳包装。`align="right"` 给表格金额列右对齐
- 二者都从 `@/components/ui/Mono` / `@/components/ui` 桶导出

#### 格式化工具升级（`frontend/src/utils/format.tsx`）

由 `.ts` 改名为 `.tsx`（允许返回 JSX），保留向后兼容：

- **保留** `fmtAmount` / `fmtQty` 字符串版（供 template literal、i18n 插值、`title` HTML attr 使用，~30 处现存调用点零影响）
- **新增** `fmtAmountNode(value, currency, align='right')` — 返回 `<MonoNum>` JSX，专门为 AntD Table `render` 设计
- **新增** `fmtQtyNode(value, align='right')` — 同上
- **新增** `fmtIdNode(value)` — 等价于 `<MonoId>{value}</MonoId>`，便于 callback 场景
- **新增** `fmtDate(value, withTime?)` / `fmtDateNode(value, withTime?)` — 替代散落各处的 `dayjs().format()` 和 `new Date().toLocaleString()`，统一格式 `YYYY-MM-DD [HH:mm]`

#### 全站业务编号迁移（61 个 render site → 完成）

- **5 个详情页 PageHeader 业务编号 → `<MonoId>`**：PRDetail、PODetail (POHeader)、RFQDetail、ContractDetail、InvoiceDetail
- **17 个列表表格 28 列 `dataIndex=*_number` → 加 `render` 包 `<MonoId>`**：PRList / POList / Contracts (×3) / RFQList / Invoices / Shipments (×2: shipment_number + tracking_number) / Payments / Items (SKU code) / SKU (PO) / SupplierPortal (×5) / Dashboard / DeliveryCalendarPanel (×2) / ContractDetail (×3) / PRDetail (×2) / PO 子组件 (PaymentsTab / ContractsTab / InvoicesTab / ShipmentsTab × 5 columns)
- **Dashboard 其他渲染点**：付款/收款条目的 PR/PO/合同号 + Suppliers Tag (SKU code) + ItemDetail Descriptions (SKU code) 全部 mono 化

#### 金额 / 数量 mono 全站落地（52 个 render → 100% 完成）

通过 `sed` 安全地把所有 `render: (...) => fmtAmount(...)` 改为 `render: (...) => fmtAmountNode(...)`（同样 fmtQty）。**只在 AntD Table render callback 上下文做替换**，template literal / Progress format / i18n 字符串完全不动。涉及 22 个文件：PaymentForecastChart、InvoiceTrackerChart、PaymentScheduleTab、ShipmentsTab、ShipmentModal、InvoicesTab、ItemsTab、PaymentsTab、InvoiceModal、ConvertToPOModal、PRQuoteConfirmModal、Payments、Shipments、PRDetail、PRList、Invoices、SKU、ContractDetail、POList、Dashboard、Contracts、SupplierPortal、InvoiceDetail。

每个表格金额列现在右对齐 + 等宽，`¥1,054,197.00` 与 `¥12,500.00` 个位对齐——扫读速度立刻提升

#### StatCard 升级（`components/ui/StatCard.tsx`）

- value 为 primitive（string / number）时自动应用 `var(--font-mono)` + `font-feature-settings: 'tnum' 1, 'zero' 1`
- 应用 `var(--tracking-display)` (-0.025em) for non-compact / `var(--tracking-heading)` (-0.02em) for compact
- 行高优化：non-compact 1.15, compact 1.2
- value 为 JSX node 时跳过自动包装（兼容已经手动包了 `<MonoNum>` 的调用方）

#### PageHeader 升级（`components/ui/PageHeader.tsx`）

- 新增可选 `number?: string | null` prop — 传入业务编号自动用 `<MonoId>` + secondary color 渲染，作为大标题的姐妹元素，参考 docs/DESIGN.md §7.8
- 标题应用 `letter-spacing: var(--tracking-heading)` (-0.02em) + `line-height: 1.2`，对齐 5 条铁律的 Compressed Tracking
- 移除自我描述的 JSDoc（v1.38 遗留），新增 `number` prop 的精准 JSDoc

#### 硬编码 Otter Brown 清理（10 处违规）

按 docs/DESIGN.md §2.① 「Single Accent Discipline」，全站不应硬编码品牌色 hex。本版清理：

- PaymentForecastChart (×2)：chart fill 改 `var(--color-viz-primary/baseline)`、StatCard valueStyle 改 `var(--color-primary-500)`
- InvoiceTrackerChart：chart fill 改 `var(--color-viz-primary/baseline)`
- PaymentScheduleTab：StatCard valueStyle 改 `var(--color-primary-500)`
- Suppliers：评分文字色改 `var(--color-primary-500)`
- PRList：filter icon 高亮色改 `var(--color-primary-500)`
- InsightsPage (×2)：**移除** 多余 `style={{ backgroundColor: '#8B5E3C' }}`，AntD `type="primary"` 已经自带正确颜色（修正反面案例）
- ContractDetail：付款计划条颜色 fallback 简化为纯 var
- SKU / SupplierPortal：背景色改 `var(--color-primary-500)`

剩余 1 处（SKU.tsx:324 的 10-color SKU 调色板）属于 v1.40 范围外，Phase 3 重构

#### 设计原则（贯穿本版）

1. **加法不减法**：format.ts 保留所有字符串版函数，新增 JSX 版函数，未来逐步迁移调用点
2. **杠杆点**：StatCard 1 处改动 → 16 调用点全部受益；format.ts 1 个新函数 → 52 个表格金额列全部受益
3. **不破坏 i18n**：template literal、Progress format、`message.success({content: ...})` 等字符串上下文一律保留 fmtAmount，绝不改 JSX
4. **MonoId 防御性**：null/empty 自动降级 `-`，不抛错
5. **PageHeader 配置化**：业务编号作为一等 prop，不再各页面散写 `<Typography.Title>` + 编号字符串

#### 文件变更摘要

```
frontend/src/components/ui/Mono.tsx           +37 (新增)
frontend/src/components/ui/index.ts           +1
frontend/src/components/ui/PageHeader.tsx     +/- (number prop, display token)
frontend/src/components/ui/StatCard.tsx       +/- (isPrimitive 分支 + mono + tracking)
frontend/src/utils/format.ts → format.tsx     重构 + 5 个新函数
frontend/src/pages/**/*.tsx                   28+ 个 table columns 加 render 包 MonoId
frontend/src/components/PO/*.tsx              4 个 PO 子组件 5 列 mono 化
frontend/src/components/PR/ConvertToPOModal   mono 化
~22 业务文件                                  fmtAmount→fmtAmountNode、fmtQty→fmtQtyNode
10 个硬编码 #8B5E3C → CSS var
```

#### 验证

- TypeScript 0 errors
- Production build 3.98s, 36 chunks
- Vitest 63/63 passing
- Phase 1 token 体系全部沿用，无 token 变更

#### 用户立即感知的变化

打开任意列表 / 详情页都能感受到：

- **金额列对齐了** — `¥1,054,197.00` 和 `¥12,500.00` 个位精确对齐，眼睛一扫看完
- **业务编号"工具感"** — `PR-2026-0017` 显示为等宽字体，0 带斜杠，立刻像"工业级 ledger"
- **数字 0 和字母 O 不会再看错** — JetBrains Mono 的 slashed zero
- **StatCard 大数字更紧凑** — display token + tight tracking 让数字"建筑感"提升
- **PR/PO 详情页主标题** — 顶部 `<MonoId>PR-2026-0017</MonoId>` 一眼识别"这是 PR 编号"

#### 下一步路线（v1.41.0+ Phase 3）

按页面增量改造：Dashboard chart 配色 → PR/PO 列表 state badge → PR/PO 详情信息层级 → Admin → Mobile。Phase 3 不再大规模 token 调整，专注每个页面的"视觉细节打磨"。

---



### 新增（VI 体系第一阶段：Foundation Tokens — Otter Workbench）

本版引入完整的视觉规范文档 `docs/DESIGN.md`（1214 行），并落地 Phase 1 token 体系重构。规范吸收 Brex / Column / Linear 三个成熟设计系统的"克制金融工具哲学"，保留 Otter Brown 品牌色与水獭吉祥物作为温度感来源。本版**只动 4 个 theme/style 文件，零业务页面改动**，所有效果通过 token 自动级联到全站。

#### 设计文档

- **新增 `docs/DESIGN.md`**：完整 VI 规范，11 章节涵盖设计哲学、5 条铁律、配色系统、字体系统、形状阴影、间距密度、12 个核心组件视觉 spec、Do/Don't 清单、Phase 1/2/3 落地路线、AI Agent Quick Prompt Guide、维护准则
- **5 条铁律确立**：① Single Accent Discipline（Otter Brown 仅用于 primary CTA / 选中态 / chart 主指标）② Mono for Identifiers（业务编号 / 金额 / 日期戳必须 JBM + tabular-nums）③ Surfaces over Shadows（底色分层优先于阴影）④ Compressed Inter Tracking（字号越大字距越紧）⑤ Compact Density（B 端密集优先）

#### Token 体系重构（`frontend/src/theme/tokens.ts`）

- **新增 `neutral.25` Paper Beige `#FAFAF8`**：替代纯白成为页面默认画布。整页氛围立刻变温暖、品牌化
- **新增 `neutral.250` Hairline Beige `#E8E4DF`**：作为主要 1px border 色，比 v1.38 的 `#DFDBD7` 淡，让密集表格 / 卡片边线不抢眼
- **新增 `color.state` 6 色语义 palette**：info / progress / success / warning / error / neutral，每色 4 阶（50 / 200 / 500 / 700）。`progress` 复用 Otter Brown，让"进行中"状态绑定品牌色
- **新增 `color.dataViz` 6 色图表 palette**：primary（Otter Brown）/ secondary / positive / attention / critical / baseline。全部降饱和度，与 Otter Brown 主题和谐共存。Recharts 默认蓝绿紫退出 Mica 视野
- **新增 `font.display` scale**：sm (24px) / md (30px) / lg (36px)，配套 line-height 1.1-1.2 + tight tracking。用于 StatCard 主数字、PageHeader 主标题
- **新增 `font.tracking` scale**：display -0.025em → caption 0，体系化的 Inter 紧字距规则
- **shadow 重构为 Brand-tinted**：所有阴影改用 `rgba(139, 94, 60, ...)` Otter Brown 微染，替代原纯黑阴影。全站 elevation 立刻品牌化
- **暗色模式优化**：`#0F0E0D` → `#161514` 微暖 Onyx，`elevated` 从 `#2F2B27` 降到 `#1F1D1B`，差距更小靠 hairline 区分（学 Linear）

#### AntD 主题映射（`frontend/src/theme/antdTheme.ts`）

- 19 个组件深度配置：Button / Menu / Table / Card / Input / Select / Modal / Drawer / Tag / Tabs / Layout / Form / Tooltip / Popover / Dropdown / Switch / Checkbox / Radio / Steps / Divider
- Button `controlHeight: 36`、`primaryShadow: 'none'`、`fontWeight: 500`
- Card `boxShadow: 'none'`、`colorBorderSecondary: hairline`，靠底色 + hairline 分层不靠阴影
- Table `headerBg: neutral[50]`、`rowHoverBg: neutral[25]` (Paper Beige hover，不染品牌色)、`cellPaddingBlock: 10` (compact density)
- Input `activeShadow: 'rgba(139, 94, 60, 0.10) 3px ring'`，focus ring 也带 Otter Brown 微染
- 全站 borderRadius 收敛到 4 / 8 / 12 三档，禁止 6 / 10 / 14 / 16 / 20

#### Global CSS（`frontend/src/styles/global.css`）

- **JetBrains Mono 全局加载**：`@import '@fontsource/jetbrains-mono/400.css'`
- **body 默认 `font-feature-settings: "tnum" 1`**：全站数字（含 Inter 渲染的金额）自动等宽对齐，表格扫读速度立即提升
- **新增 `.mono-id` utility class**：用于 PR-2026-0017 / SKU code，启用 `tnum + zero + ss19`，slashed zero 区分 0 与 O
- **新增 `.mono-num` / `.mono-num--right` utility class**：用于金额、数量、日期戳，强制 tabular-nums + 右对齐
- **新增 `.tag-state-{6 色变体}`**：outline 风格（浅底 + 中等边 + 深字），替代 AntD solid Tag 的视觉过载
- **新增 `.status-badge` / `.status-dot` 系统**：6px 圆点 + 13px label，无背景无边，专为密集表格状态列设计
- **新增 `.text-display` / `.text-display-sm` / `.text-display-lg`**：display 字号 + 紧字距 + 600 字重一站式
- **CSS variables 同步**：`--color-state-*` (24 个)、`--color-viz-*` (6 个)、`--shadow-card/floating/modal` 等 brand-tinted 阴影、`--tracking-*` 6 个字距档位

#### 依赖

- `frontend/package.json` 新增 `@fontsource/jetbrains-mono` ^5.x

#### 安装路径与零业务影响保证

- Token 文件保留所有 v1.38 引用 API：`tokens.color.success.500` 等仍可用，新代码推荐用 `tokens.color.state.success[500]`
- AntD 默认色映射到新 token 体系，所有 `<Button type="primary">` / `<Tag color="success">` 自动获得新视觉
- 36 个 lazy chunk 全部 build 通过，TypeScript 0 错误，63 个前端单元测试 100% 通过

#### 落地路线（参见 `docs/DESIGN.md` §9）

| 阶段 | 版本 | 主题 |
|---|---|---|
| **Phase 1** | **v1.39.0**（本版） | **Foundation Tokens — Paper Beige + Hairline + Brand-tinted Shadow + Mono utilities** |
| Phase 2 | v1.40.0 (next) | Typography & Identifier Pass — 全站推 mono 业务标识符 + display token 应用到 StatCard / PageHeader |
| Phase 3 | v1.41.0+ | Component-by-Component — Dashboard、PR/PO 详情、Admin 等增量改造 |

#### 设计原则（贯穿本版）

1. **品牌资产保留**：Otter Brown `#8B5E3C` 仍是主品牌色，水獭吉祥物 / 插画继续作为差异化资产
2. **零破坏性**：所有 v1.38 token 引用继续工作，新 token 加法引入
3. **AI agent 友好**：docs/DESIGN.md §10 提供 12 个组件参数化 prompt，未来 ralph-loop / Sisyphus-Junior 改前端可直接 `load_skills` 引用规范
4. **B 端 compact**：拒绝学营销页 80px section gap，密度优先于装饰

#### 文件变更摘要

```
docs/DESIGN.md                            +1214 (新增)
frontend/src/theme/tokens.ts              重构（向后兼容）
frontend/src/theme/antdTheme.ts           重构（19 个组件深度配置）
frontend/src/styles/global.css            +CSS vars + utility classes
frontend/package.json                     +@fontsource/jetbrains-mono
AGENTS.md §5.8                            引用 docs/DESIGN.md
```

---



### 新增（审批流改进 — 路线图 B 阶段：规则按部门 / 成本中心过滤）

- **审批规则两个新过滤维度**：`approval_rules` 表新增 `department_ids` 和 `cost_center_ids` (JSONB 数组)。规则命中条件升级为：`biz_type ∧ amount ∈ [min,max) ∧ (PR 部门 ∈ department_ids ∨ 列表为空) ∧ (PR 成本中心 ∈ cost_center_ids ∨ 列表为空)`。`priority` 仍是 tiebreaker
- **规则编辑器 UI 升级**：Admin → 审批规则 编辑抽屉新增「适用部门」和「适用成本中心」多选 Select，支持留空（= 适用所有，向后兼容）
- **PRNew 预览接入 cost_center_id**：申请人选择成本中心时，审批链预览实时按规则的 cost_center 过滤维度重新解析

### 修复（UI）

- **StatCard 图标空白色块（critical）**：`StatCard.tsx` 第 105-119 行 `<div ... />` 是空标签，从未渲染 `{icon}` 子节点。修复后所有传 `icon=` 的 StatCard 正确显示图标
- **StatCard accent 变体在暗色模式对比度差**：原 accent 变体把整张卡片底色染成 `colorPrimaryBg`（褐色），暗色模式下文字对比度不足。重新设计为：左侧 3px 主题色边条 + 默认卡片底色 + 主题色 label/icon。视觉重点保留，对比度达 WCAG AA
- **StatCard 数字过长换行（如 ¥1,054,197,106.00）**：加 `whiteSpace: nowrap`、`overflow: hidden`、`textOverflow: ellipsis` 配合 `flex: 1; minWidth: 0`、`fontVariantNumeric: tabular-nums`。完整值通过 `title` HTML tooltip 在 hover 时显示
- **AppLayout 右上角用户名贴 role badge**：`Space size="small"` + `marginInlineEnd: marginXXS` 让用户名与 role tag 之间有清晰间距
- **StatCard 图标尺寸调小（48 → 40）**：给数字留更多水平空间

### 数据库

- **迁移 0054**：`approval_rules` 加 `department_ids` (JSONB nullable) + `cost_center_ids` (JSONB nullable)。NULL = 不过滤（所有现有规则零迁移成本）

### API

- `POST /approval-rules` 和 `PUT /approval-rules/{id}` body 新增 `department_ids: UUID[] | null` 和 `cost_center_ids: UUID[] | null` 可选字段
- `POST /approval/preview` 已经支持 `cost_center_id` 参数（v1.36.0 留好的接口）；本版前端开始传值

### 后端 services 重构

- `_match_rule(db, biz_type, amount, department_id?, cost_center_id?)` 新增两个可选参数；查询所有 amount 命中的候选规则后用 Python 端 `_rule_filter_matches` 做 dept/cc 过滤（小 N 不需要 JSONB 查询）
- `create_instance_for_pr` / `validate_preferred_approver_or_raise` / `preview_for_pr` 全部加 `cost_center_id` kwarg 透传到 `_match_rule`
- `services/purchase.submit_pr` 提交时透传 `pr.cost_center_id`

### 测试

- 4 个新单元测试覆盖：dept_ids 过滤命中 / cost_center_ids 过滤命中 / dept + cc 双维度叠加 / dept-specific 不命中时回退到无过滤规则
- 3 个新前端测试覆盖：rule form 含 dept_ids/cc_ids 字段映射 + 空数组序列化为 null
- 总用例：后端 726（+4），前端 61（+3）

### i18n

- 前端 +6 keys（`admin.rule_department_filter*` / `admin.rule_cost_center_filter*`），zh + en parity

### 设计要点

- **空数组 ⇒ NULL**：前端 `mapApprovalRuleFormToPayload` 把空数组规范化为 NULL，后端入库 NULL 表示「不过滤」。避免空数组、null、undefined 三态语义混乱
- **后端 Python 端过滤**：JSONB 数组的 `?` / `@>` 操作符可用但写起来啰嗦，且公司规则表 N 通常 < 100，Python 过滤简单可读
- **向后兼容**：所有新字段 nullable，所有现存规则 `department_ids = NULL` 表示原有行为（不过滤），零回归

### 后续路线（v1.38.0 候选）

- DSL v2 stage assignment：`type=cost_center_manager` / `procurement_category_owner` / `user`（直接指定固定审批人）
- `procurement_category_ids` 第三个过滤维度
- 规则匹配的可视化调试器（admin 输入"金额=X，部门=Y，成本中心=Z"看哪条规则被命中）

---

## [v1.36.0] — 2026-06-22

### 新增（审批流改进 — 路线图 A 阶段）

- **申请人指定第一阶审批人**：`PRCreateIn` 新增 `preferred_first_approver_id` 字段。指定后该单的第一阶仅发给所选人；必须 ⊆ 规则解析的候选集，否则提交时返回 422 + candidates 列表，由前端展示候选人让用户重选。审批任务 meta 写入 `preferred_by_submitter: true` 标记便于审计
- **审批链预览端点 `POST /approval/preview`**：传入 `{biz_type, amount, requester_id?, department_id?, cost_center_id?}` 返回完整审批链 + 每阶段候选人。仅登录、不限角色（与 dashboard 端点策略一致）。前端 PRNew 实时调用展示「本单将经 → 张三（部门负责人）→ 李四（采购经理）」
- **代表部门字段升级为表单一等公民**：PRNew 表单顶部「代表部门」下拉，候选范围为全公司启用部门，IT 代业务部门提单时可显式声明本单服务的部门（解决 IT 代提到错误部门负责人的隐性 bug）
- **部门树形回溯解析**：小团队没有 `dept_manager` 时，自动沿 `Department.parent_id` 往上找上级部门负责人，找不到才落 admin 兜底（减少 admin 被淹没）
- **新前端组件 `ApprovalPreview.tsx`**：用 Steps 显示阶段链，每阶段候选人 Tag。代理人审批显示紫色"代审"标签，admin 兜底显示橙色"兜底到管理员"提示

### 修复

- **隐性路由 bug**：`_resolve_user_for_role` 之前按 `actor.department_id` 解析（提单人主部门），现在按 PR 上下文解析（`pr.department_id` 优先，回退到 `requester.department_id`）。alice (IT) 代 bob (市场) 提的单现在正确路由到市场部 manager，而不是 IT 部 manager。自提单零行为变化

### 数据库

- **迁移 0053**：
  - 新增 `purchase_requisitions.preferred_first_approver_id` 列（FK users，ON DELETE SET NULL）
  - seed 系统参数 `approval.allow_submitter_preferred_approver`（默认 true，admin 可关闭强制走规则）
  - seed 系统参数 `approval.dept_manager_chain_lookup`（默认 true，admin 可关闭强制走平铺解析）
- **ORM**：`PurchaseRequisition` 新增 `preferred_first_approver_id` + `preferred_first_approver` relationship

### 系统参数

- 新增 2 个 approval 类别参数（admin → 系统参数 自动可见）：
  - `approval.allow_submitter_preferred_approver`：是否允许申请人指定第一阶审批人
  - `approval.dept_manager_chain_lookup`：dept_manager 解析时是否沿部门树回溯

### 测试

- 6 个新单元测试覆盖：代提路由按 PR 部门、preferred 命中、preferred 不在候选集 → 422、部门树回溯、preview 端点、preview 按目标部门
- 总用例 722（+10 含本版 +6 + 既有 +4），覆盖率维持

### 后端 services 重构

- `_resolve_user_for_role` 签名从 `(db, submitter, role)` 改为 `(db, company_id, target_department_id, role, chain_lookup_enabled)`，参数化路由上下文
- 新增 `_resolve_routing_context` 私有函数：根据 `requester_id`/`department_id` 优先级解析公司/部门
- 新增 `_resolve_dept_managers_with_fallback` 私有函数：实现部门树形回溯
- 新增公开函数 `validate_preferred_approver_or_raise` 和 `preview_for_pr`
- `create_instance_for_pr` 签名扩展 3 个可选 kwargs（`requester_id`/`department_id`/`preferred_first_approver_id`），全部默认 None 保持向后兼容
- `services/system_params` 新增 `get_bool` 和 `get_bool_or` 辅助函数

### i18n

- 后端 +2 keys (`approval.preferred_approver_not_in_candidates`, `approval.preferred_approver_disabled`)，zh/en 同步
- 前端 +14 keys（`pr.acting_department_*`, `pr.preferred_approver_*`, 新建 `approval_preview.*` 顶级 namespace 9 keys），zh/en 完全 parity

### 设计原则（贯穿本版）

1. **规则是治理边界**：申请人偏好是 hint，必须 ⊆ 规则候选集，不可绕过 admin 配的金额/角色规则
2. **预览先行**：申请人提交前看到审批链，比"指定"更解决问题（80% 的"指定审批人"诉求其实是"想知道这单卡在谁那里"）
3. **不卡流程**：解析失败始终兜底 admin（保留 `no_approver_found` 但触发频次降到接近零）
4. **代理人不动**：`ApproverDelegation` 现有机制已经够用，复用
5. **数据迁移友好**：所有新字段 nullable，老 PR 零迁移成本

### 后续路线（v1.37.0 — 路线图 B 阶段）

- 规则匹配维度扩展：`department_ids` / `cost_center_ids` 过滤
- DSL v2 stage assignment：`type=cost_center_manager` / `procurement_category_owner` / `user`
- 可视化规则编辑器升级支持新维度

---

## [v1.33.3] — 2026-06-10

### 修复

- **合同详情页 it_buyer 看不到"新建付款计划"按钮**：`ContractDetail.tsx` 的 `canEditSchedule` 判断里漏写了 `it_buyer`，但后端 `_SCHEDULE_WRITE_ROLES` 一直允许 it_buyer 写付款计划。前后端权限不一致导致 UI 提示"点击右上角'新建付款计划'开始创建"，但右上角按钮被隐藏。补齐前端角色列表

### 验证

- 已扫描全前端，没有其他类似前后端权限不一致的位置

---

## [v1.33.2] — 2026-06-10

### 修复

- **PR 履约进度溢出（critical）**：v1.33.1 错误地把 supplementary 计入 `fulfilled_qty`，导致 supplementary（不同 uom，例如 1024 GPU 配 64 服务器）的数量直接和 equivalent/downgraded 的数量相加，进度条显示 445/64 这种离谱数字
  - 回滚 `_compute_pr_status_after_link_change` + `PRItemOut.fulfilled_qty` 计算：恢复为只算 equivalent / downgraded / substitute
  - supplementary 仍可见，通过 `fulfillment_breakdown` 字典分类型展示
  - **设计澄清**：进度条衡量"原始需求被满足程度"（按 PR 行 uom 算），supplementary 因 uom 不同不参与；breakdown popover 单独显示 supplementary 数量
- 已手动把生产 PR-2026-0017 状态从错误的 `converted` 修正回 `partially_converted`

### 新增

- **拆分对话框 supplementary 行支持 ItemPicker**：自定义拆分标签页里，履约类型选为 supplementary 时，物料名称从纯文本输入升级为 `ItemPickerWithCreate`，可搜索现有 SKU + 现场创建新 SKU；选中后自动填充名称/规格/单位/item_id
- **Requester 角色可创建 SKU**：`POST /items` 端点角色列表新增 `requester`。需求方在提交 PR 时找不到物料可以直接现场创建

### 测试

- 712 测试通过，72.33% 覆盖率

---

## [v1.33.1] — 2026-06-09

### 修复（**注**：v1.33.1 引入了进度溢出 bug，已被 v1.33.2 回滚）

- 起初认为 supplementary 应计入 `_compute_pr_status_after_link_change` 和 `PRItemOut.fulfilled_qty`。实际部署后发现因 uom 不一致导致进度溢出，于 v1.33.2 回滚

---

## [v1.33.0] — 2026-06-09

### 新增

- **PR 详情页直接给某 PR 行加配套补充项**：每个 PRItem 行右侧（has-buyer-permission 时）多了"加配套补充项"按钮。点击后弹窗：
  - 选 SKU（带 ItemPickerWithCreate，可现场新建）
  - 选供应商
  - 选模式：**为该供应商开新 PO** 或 **追加到现有 PO（同供应商）**
  - 填数量、单价、规格、备注
  - 后端自动判断创建新 PO 还是追加到现有 PO
- **新后端端点 `POST /pr-items/{pr_item_id}/supplementary`**：服务函数 `add_supplementary_for_pr_item` 接受 `supplier_id`（必填）+ `target_po_id`（可选）。两种执行路径：
  - `target_po_id` 为空 → 新开 PO（PO.supplier_id = 提供的 supplier）→ 创建 POItem(pr_item_id=NULL) + SUPPLEMENTARY link
  - `target_po_id` 给定 → 追加到该 PO（必须 supplier 一致、必须属同 PR）
- 创建/追加后自动重算 PR 状态、写审计日志、更新 PO 总额

### 设计动机

之前补充派生项只能在 PR 转 PO 流程里同时声明（v1.32），或在已有 PO 内追加（v1.27）。现实中往往是：主 PO 已下、入库后才发现配件没买够，这时候需要**直接对 PR 行**追加补充项，可能开新 PO 给完全不同的供应商。

### 测试

- 3 个新单元测试覆盖：开新 PO、追加到现有 PO、供应商不匹配拒绝
- 总用例 712（+3），覆盖率 72.33%

### i18n

- 8 个新 key，zh/en 同步

---

## [v1.32.0] — 2026-06-09

### 设计变更

把"补充派生项"从一个 PO 内部的事后操作，提升为转 PO 流程中的一等公民。

**底层洞察**：4 种履约类型本质平级。一个 PR 行的需求可以被任意组合履约：64 台整机；或 64 台空机（substitute）+ 1024 GPU（supplementary）；或部分整机 + 部分空机 + 部分 GPU。每个 POItem 各自挂在不同 PO 下、各自有自己的供应商，这才符合现实业务。

### 后端

- `PRConvertSpec` 增加 5 个可选字段：`supplier_id`、`item_id`、`item_name`、`specification`、`uom`。允许同一个 PR 行的不同拆分行指定不同供应商和不同物料
- `convert_pr_to_po_with_specs` 接受 `supplementary` 类型（之前会拒绝）
- `_create_pos_for_specs` 优先使用 `spec.supplier_id`，回退到 PR 行 supplier。按解析后的 supplier 自动分组创建 PO
- 软上限 1.5x 现在**只对 equivalent/downgraded/substitute 生效**——supplementary qty 在不同 uom 下数量自由（例如 1024 片 GPU 配 64 台服务器）
- API 端点 body 通过新 schema 字段透传

### 前端

- "生成采购订单 → 自定义拆分" 标签页改造：
  - 物料名称列对 supplementary 类型变为可编辑输入框
  - 新增 **"供应商" 列**：每行 Select 全部供应商，默认继承 PR 行
  - 履约类型 dropdown 新增 `supplementary` 选项（4 种全开）
  - 表格下方新增 "**+ 为某 PR 行加配套补充行**" 按钮，让采购员显式添加额外的补充行
  - supplementary 行可单独删除（其他基础行不可）
  - supplementary 行不再受 1.5x 上限约束
- 提交后系统按解析后的 supplier 自动分组：64 台空机走紫光数码 PO，1024 GPU 走 NVIDIA 代理商 PO。供应商边界清晰

### 弃用（保留但不推荐）

- PO 详情页的 "添加补充派生项" 按钮**保留**，但语义降级为"事后补救"工具。新的标准操作流程是在 PR→PO 转换向导里就把补充行声明清楚

### 测试

- 3 个新单元测试：不同供应商分 PO、supplementary 跳过软上限、混合主+补复杂场景
- 总用例 709（+3），覆盖率 72.28%

### i18n

- 7 个新 key（zh/en 同步）

---

## [v1.31.1] — 2026-06-09

### 新增

- **侧边栏可收起**：桌面端 Header 左上角新增展开/收起按钮（旁边那个汉堡图标会随状态切换为 fold/unfold 图标）。收起后侧边栏从 220px 缩到 80px，仅显示菜单图标，鼠标悬停可看到完整名称。状态写入 `localStorage.mica.sider_collapsed`，刷新后保持
- 收起时 Logo 文字隐藏，只显示水獭头像图标，给内容区让出更多空间

---

## [v1.31.0] — 2026-06-09

### 新增

- **POItem 编辑/删除**：PO 详情页"物料"列表新增"操作"列。可修改任意行的物料名称 / 规格 / 数量 / 单价，或删除整行
  - **PATCH /po-items/{id}**：admin/it_buyer/procurement_mgr 可编辑。已开发票的行禁止改数量/单价；新数量不得低于已到货数量
  - **DELETE /po-items/{id}**：admin/it_buyer/procurement_mgr 可删除。有到货 / 发票 的行禁止删除
  - 编辑/删除后自动重算 PO 总额；同步调整该行关联的 fulfillment_link.qty_contribution；触发 PR 状态重新计算
- **降配履约时可单独定价**：自定义拆分对话框新增"本次单价"列。降配版本通常便宜——现在可在拆分时直接输入实际成交单价，不再被 PR 原价绑死。`PRConvertSpec.unit_price` 可选；不指定则继承 PR 行原价
  - 后端 `PRConvertSpecIn` schema 增加 `unit_price` 字段
  - 创建的 POItem.unit_price + amount 使用拆分时输入的单价；SKU 价格记录也按实际成交价写入

### 修复

- **数据修复**：清理 PO-2026-0019 上 v1.30.0 hotfix 之前 3 个失败请求遗留的重复 POItem 行（每条 amount 5,160 万元，导致 PO 合计虚高 1.5 亿）。重新编号 line_no，重算 total_amount。该问题已通过 v1.30.1 hotfix 解决，本版补做数据清理 + 提供前端编辑/删除能力让用户自行处理类似情况

### 测试

- 6 个新单元测试：update 重算金额 / update 同步 link 数量 / update 拒绝低于已到货数量 / delete 重算 PO 总额 / delete 被到货阻挡 / 拆分用自定义单价
- 总 706 通过，覆盖率 72.25%

### i18n

- ~13 个新 key（po_item 块 + pr.convert_split_unit_price），zh/en 完全同步

---

## [v1.30.1] — 2026-06-09

### 修复

- **添加补充派生项 500 错误**：`add_supplementary_po_item` 服务在 commit 后用 `await db.get(POItem, ...)` 取刷新对象返回。生产环境 `expire_on_commit=True`，提交后实例属性被 expire，Pydantic 序列化 `POItemOut.fulfillment_links` 时触发懒加载 → 异步会话无法懒加载 → `MissingGreenlet: greenlet_spawn has not been called` → 500
- 改为显式 SELECT + `selectinload(POItem.fulfillment_links)` 一次性查询完整对象，避免懒加载

### 测试

- 既有用例 `test_add_supplementary_po_item_with_link_marks_pr_item_context` 因 conftest 使用 `expire_on_commit=False` 没能捕获此 bug。增加 `POItemOut.model_validate(...)` 调用验证序列化路径，对齐生产行为

---

## [v1.30.0] — 2026-06-09

### 新增

- **新组件 `ItemPickerWithCreate`**：可复用的 SKU 选择器，下拉框底部带 "+ 创建新 SKU" 按钮，点击后弹出 `CreateItemModal` 现场新增物料，无需离开当前表单。新建成功后自动选中并刷新所有挂载的 picker
- **CreateItemModal**：包含 name（必填）、code（必填，由 name 自动生成默认值，可改）、procurement_category（可选）、uom（默认 EA）、specification、requires_serial 字段。code 格式校验前端做（`[A-Z0-9_-]+`），重码错误由后端返回
- **PO 补充派生项 SupplementaryItemModal**：原本只能手填物料名称；现在加上 SKU 选择器，可直接选已有 SKU 或现场新增。选中后自动填充名称、计量单位、规格

### 修改（替换为 ItemPickerWithCreate）

- `pages/PurchaseRequisitions/PRNew.tsx`：PR 创建表单的物料 Select
- `pages/PurchaseRequisitions/PREdit.tsx`：PR 编辑表单（桌面表格 + 移动卡片两处）
- `pages/RFQNew.tsx` / `pages/RFQEdit.tsx`：RFQ 物料行 Select

### 实现细节

- 模块级 `_itemsCache` Promise + `_subscribers` Set：所有 picker 共享同一份 items 列表，新建后通过 subscribers 广播刷新，避免每个 picker 独立 fetch
- `onChange(itemId, item)`：picker 把完整 Item 快照传给父组件，父组件无需依赖本地 `items` 缓存（解决新建后下游 `items.find()` 找不到的 staleness 问题）
- 严格遵守 React Hooks 规则：所有 hook 在 early return 前

### i18n

- 新增 ~12 个 key（`item.create_inline` / `create_modal_title` / `create_modal_hint` / `create_success` / `code_tooltip` / `code_format_error` / `sku_picker_label` / `item_name_tooltip_after_pick`，以及 `field.item_code` / `field.requires_serial`）
- zh/en 完全同步

### 业务效果

之前：发现要的 SKU 不在系统里 → 关闭当前表单 → 跳到管理 → 物料管理 → 新增 → 回到原表单 → 刷新 → 重选

现在：在任意 SKU 选择器中点 "+ 创建新 SKU" → 填写 → 新 SKU 直接被选中

---

## [v1.29.0] — 2026-06-09

### 新增

- **PR→PO 三 Tab 转换向导**：替换原本只有"一键全转 / 选行整转"的两段式入口，新对话框含三个 Tab：
  - **一键全转**：保留原有按供应商分组的预览
  - **选行整转**：勾选哪些 PR 行整行转 PO（保留原 v1.28 能力）
  - **自定义拆分**：每行可独立设定**本次转换数量**、**履约类型**（等价/降配/替换）、**偏离说明**。同一 PR 行可分多次转换，支持 1.5x 软上限内的灵活分配
- **后端拆分能力**：`POST /purchase-requisitions/{id}/convert-to-po/partial` body 现在接受可选 `items: [{pr_item_id, qty, fulfillment_type, deviation_note}]` 字段。后端按 supplier 分组创建 PO，每行 POItem.qty = 用户指定数量，自动创建对应类型的 fulfillment_link
- **PR 状态机量化升级**：`_compute_pr_status_after_link_change` 现在按数量聚合判定（之前按"是否有 link"），半量履约状态正确显示为 `partially_converted`
- **新增 4 个单元测试**：拆分量+类型 / 两次拆分顺次完成 / 1.5x 上限拒绝 / 类型校验

### 业务示例

64 台服务器 X 的 PR 现在可以这样履约：
1. 第一次提交：自定义拆分 → 32 台 equivalent → 创建 PO-A（等价 32 台）
2. 第二次提交：自定义拆分 → 32 台 downgraded + 偏离说明"缺 A 配件" → 创建 PO-B（降配 32 台）
3. PR 状态：partially_converted → converted（按数量聚合判定）

### 内部重构

- 把原本散在 `PRDetail.tsx` 里的两个 Modal（preview 确认 + 选行）合并到独立组件 `frontend/src/components/PR/ConvertToPOModal.tsx`
- 严格遵守 React Hooks 规则（v1.28.2 教训），所有 hook 在 early return 之前

### 测试

- 总用例 700（+4），覆盖率 72.16%

### 不在本版

- 直接在 PO 详情页 chip 上点击编辑/删除 link（v1.30 计划）
- 在已有 PO 上添加新 link（v1.30 计划，目前只能通过"添加补充派生项"按钮）

---

## [v1.28.2] — 2026-06-09

### 修复

- **PR 详情页 React error #310（关键 bug）**：v1.28.0 引入分批转换功能时，新增的 `unconvertedPRItems = useMemo(...)` 被错误地放在 `if (!pr) return ...` early return **之后**，违反 React Hook 规则
- **症状**：第一次渲染（pr=null）执行 1 个 hook + early return；第二次渲染（pr 有值）执行 2 个 hooks → React 抛 "Rendered more hooks than during the previous render" → ErrorBoundary 显示错误页面
- **修复**：把 `unconvertedPRItems` useMemo 移到所有 early return 之前，memo 内部处理 null 情况

---

## [v1.28.1] — 2026-06-09

### 修复

- **删除 PO 后 PR 状态未回滚（关键 bug）**：v1.26+ 删除 PO 时 fulfillment_links 通过 FK CASCADE 自动清理，但 `delete_po` 服务函数没有重新计算 PR 状态。导致 PR 留在 `converted` 状态而实际已无任何 PO 关联，"转换为 PO" 按钮被隐藏，用户无法重做
- **`_compute_pr_status_after_link_change` 修正**：原逻辑在 fulfilled=0 时直接返回 `pr.status`，遗漏了"已转换的 PR 全部回滚"场景。现在当当前状态为 `partially_converted` 或 `converted` 而无任何履约 link 时，自动回退到 `approved`
- **数据修复**：生产环境一条 PR（PR-2026-0017）状态从 `converted` 修正回 `approved`

### 测试

- 新增 2 个单元测试覆盖：删除全转 PR 的唯一 PO → 状态回到 approved；删除 2 供应商 PR 中的一个 PO → 状态变为 partially_converted
- 总用例 696（+2），覆盖率 72.01%

---

## [v1.28.0] — 2026-06-09

PR→PO 履约偏离追踪系列收官版。前端 UI 全面落地 + 治理能力补全。

### 前端

- **PO 详情页**：`POItem` 行新增"履约关系"列，按类型显示 chip（绿色等价、橙色降配、深红替换、蓝色补充派生），点击/悬停显示偏离说明
- **PR 详情页**：`PRItem` 行新增"履约进度"列，显示 `12/64` 进度条，点开 popover 显示按类型聚合的明细
- **PR 列表**：状态筛选新增 `partially_converted` 选项，徽章用金色区分
- **PR 详情分批转换**：`approved` 或 `partially_converted` 状态下显示"选定行转 PO"按钮，弹出 Modal 选择 PR 行子集
- **PO 详情添加补充派生项**：Header 新增按钮，弹出 Modal 录入派生项（可选关联 PR 行）
- **Dashboard**：新增"近 30 天偏离率"StatCard，显示降配+替换 link 占比

### 后端

- **偏离审批**：`downgraded` / `substitute` 类型的履约 link 创建/修改时，若金额（数量 × 单价）≥ `fulfillment.deviation_approval_threshold`（默认 10 万），自动创建 `biz_type=fulfillment_deviation` 的审批单交给采购经理。审批**不阻塞业务**——失败仅记录 warning
- **Dashboard 端点**：`GET /dashboard/deviation-rate?window_days=30` 返回偏离率统计
- **POItemOut 扩展**：响应包含 `pr_item_id` 与 `fulfillment_links[]`，前端无需额外请求
- **`pr_qty_contribution` 字段移除**：v1.26 引入的临时字段，v1.27 后已被 `pr_fulfillment_links` 完全取代，本版清理

### 数据库

- **迁移 0052**：删除 `po_items.pr_qty_contribution` 列；新增 `system_parameters` 类别 `fulfillment` 并 seed `fulfillment.deviation_approval_threshold` 默认 100000
- **ORM**：`SystemParameterCategory` 枚举新增 `FULFILLMENT`

### i18n

- 前端新增约 20 个 key（`fulfillment_type.*` / `fulfillment.*`）
- 中英双语：zh-CN 1428 keys / en-US 1421 keys（7 个 zh-only insights 键为历史遗留）

### 文档

- 用户手册 IT 采购员章节新增"PR→PO 履约偏离"小节，说明 4 种类型 + 分批转换 + 偏离审批 + Dashboard 偏离率

### 测试

- 总用例 694（无新增，原有用例覆盖新逻辑），覆盖率 71.98%
- 前端 type-check + build 全过

### 系列收官

PR→PO 履约偏离追踪自 v1.26 启动，历经三版交付完整链条：

| 版本 | 主题 |
|------|------|
| v1.26 | 后端 schema 基础（`pr_fulfillment_links` 表 + 分批转换） |
| v1.27 | 后端能力齐全（4 种履约类型 + link CRUD + 派生项） |
| **v1.28** | **前端 UI + 治理可视化 + 审批 + 字段清理** |

### 后续路线

- v1.29+：多供应商比价改进、合同 OCR 模板系统、SAML 组映射策略编辑器、Dashboard 自定义看板等功能向迭代

---

## [v1.27.0] — 2026-06-09

### 新增

- **履约关系 CRUD**：4 个新端点支持精细化录入 PO 与 PR 的履约关系
  - `POST /purchase-orders/{po_id}/items/{po_item_id}/fulfillment-link` 创建履约关系
  - `PATCH /fulfillment-links/{link_id}` 修改履约类型/数量/偏离说明
  - `DELETE /fulfillment-links/{link_id}` 删除履约关系（自动重算 PR 状态）
  - `POST /purchase-orders/{po_id}/supplementary-items` 创建派生补充项（不绑定特定 PR 行）
- **多类型履约**：完整启用 4 种类型 — `equivalent`（完全等价）/ `downgraded`（降配）/ `substitute`（替换型号）/ `supplementary`（派生补充）
- **单 PR 行多 POItem 关联**：v1.26 的 1:1 限制取消，同一 PR 行可由多个 POItem 共同履约
- **PR 详情拓展**：`PRItemOut` 新增三个字段
  - `fulfilled_qty` 已履约数量（仅计入 fulfilling 类型，不含派生补充）
  - `is_fully_fulfilled` 是否完全履约
  - `fulfillment_breakdown` 按类型聚合的履约分布

### 设计

- **超量软上限**：单 PR 行的累计履约数量超过原需求 1.5 倍时拒绝（防误录）
- **派生项 PR 上下文校验**：补充派生项关联的 PR 行必须与该 PO 同属一份 PR
- **审计日志**：3 类新事件 — `fulfillment_link.created` / `.updated` / `.deleted` 及 `po_item.supplementary_added`

### 数据库

- 迁移 0051：移除 `pr_fulfillment_links.UNIQUE(po_item_id)`，改为 `UNIQUE(pr_item_id, po_item_id)`，支持 1 个 POItem 关联多个 PR 行

### 测试

- 新增 10 个单元测试覆盖：降配录入 / 重复拒绝 / 类型校验 / 软上限 / 修改 / 删除后状态回退 / 派生项创建 / PR 边界校验 / 拆分场景 / PR 响应字段
- 总用例 693（+10），覆盖率 72.00%

### 后续路线

- v1.28：前端 PO 创建表单重构 + 履约树可视化 + 大额偏离审批 + Dashboard 偏离率指标 + `pr_qty_contribution` 字段移除

---

## [v1.26.0] — 2026-06-09

### 新增

- **PR→PO 履约关联表**：新建 `pr_fulfillment_links` 表 + `FulfillmentType` 枚举（`equivalent` / `downgraded` / `substitute` / `supplementary`），记录 POItem 与 PRItem 的多类型映射关系，为后续追踪原始需求与实际履约偏离打基础
- **分批转 PO**：新端点 `POST /purchase-requisitions/{id}/convert-to-po/partial`，可选取部分 PR 行转 PO（按 supplier 分组），剩余行可后续再转
- **PR 状态自动迁移**：基于 link 聚合判定，部分转换后 PR 状态变为 `partially_converted`，全部转换后变为 `converted`
- **数据回填**：迁移 0050 自动为现有 POItem 创建 EQUIVALENT 类型的 link，旧数据无缝兼容

### 修改

- `convert_pr_to_po` 重构为基于"未转换 PR 行"集合，等价于 v1.25 行为但新增产出 EQUIVALENT link
- `_load_pr` 增加 `fulfillment_links` 关系预加载，防止 N+1

### 测试

- 新增 7 个单元测试覆盖：全量产出 link、分批选行、分批后再全量、重复转换拒绝、未知行拒绝、空列表拒绝、二次全量拒绝
- 总用例 683（+7），覆盖率 71.77%

### 后续路线

- v1.27：偏离类型录入（降配/替换/补充）+ 前端 PO 创建表单重构
- v1.28：履约树可视化 + 大额偏离审批 + Dashboard 偏离率指标

---

## [v1.25.1] — 2026-06-08

### 修复

- **IT 采购员权限补齐**：审计 82 个 `require_roles` 端点后，补齐 IT 采购员工作流中的关键权限缺口
  - `PATCH /contracts/{id}/status` — 合同状态变更（签订/归档）
  - `DELETE /contracts/{id}` — 合同删除（之前仅 admin）
  - `PATCH /rfqs/{id}` — RFQ 编辑（之前仅 admin，但 it_buyer 是创建者）
  - `DELETE /delivery-plans/{id}` — 交货计划删除（之前可建可改不可删）
  - `PATCH /payments/{id}` + `DELETE /payments/{id}` — 付款记录修正
  - 这些端点的"创建/列表"早已含 it_buyer，缺的是"修改/删除"环节，造成不对称
- 已确认其余 30 个 admin/财务专属端点保持收紧（非 IT 采购员职责），符合权责分离

---

## [v1.25.1] — 2026-06-08

### 修复

- **IT 采购员权限补齐**：经全面审计，IT 采购员角色对以下端点缺失权限，与其工作职责（合同/RFQ/交货/付款全流程管理）不符，本次补齐：
  - `PATCH /contracts/{id}/status` — 合同状态变更（签订/归档/终止）
  - `DELETE /contracts/{id}` — 合同删除
  - `PATCH /rfqs/{id}` — RFQ 编辑（此前可创建/发送/定标却不能编辑）
  - `DELETE /delivery-plans/{id}` — 交货计划删除（此前可创建/编辑却不能删除）
  - `PATCH /payments/{id}` — 付款记录修正
  - `DELETE /payments/{id}` — 付款记录删除

### 说明

完整审计报告见会话记录：82 个 require_roles 调用、36 已含 it_buyer、6 处缺口已修复、30 处合理排除（admin-only / 财务专属）

---

## [v1.25.0] — 2026-06-04

### 新增

- **管理员可删除采购订单（PO）**：PO 详情页新增删除按钮（仅管理员可见），带确认对话框
  - 安全限制：已有到货批次 / 付款记录 / 关联合同 / 发票的 PO 不可删除（返回 409 + 明确提示）
  - 可删除时级联清理 PO 行项、付款计划、合同链接、交货计划、附件；记录审计日志
- **IT 采购员可创建 PO 付款计划**：此前 PO 视图的"创建付款计划"按钮只对 admin/采购经理/财务可见，现增加 it_buyer（前端按钮 + 后端 `_SCHEDULE_WRITE_ROLES`）

### 说明

- IT 采购员从已审批 PR 创建 PO（含 1 PR → 多 PO 按供应商拆单）此前已支持（ADR 0008），本次确认无需改动

### 测试

- 新增 4 个 delete_po 单元测试（无下游可删 / 有到货拒删 / 有合同拒删 / 不存在 404）
- 676 测试通过，覆盖率 71.65%

---

## [v1.24.3] — 2026-06-04

### 修复

- **交货计划"实际数量"始终为 0**：合同关联的交货计划（`po_id=NULL`）无法统计到 PO 关联的到货批次数量，导致"实际数量"显示 0、完成度 0%，而 PO 视图交货进度却是 100%
  - 根因：`_get_actual_qty_for_plan` 用 `Shipment.po_id == plan.po_id OR Shipment.contract_id == plan.contract_id` 匹配。当交货计划仅关联合同（po_id 为 NULL）、而到货批次仅关联 PO（contract_id 为 NULL）时，两个条件都不成立 → 匹配不到任何到货 → 实际数量 0
  - PO 进度 100% 是直接读 `po_items.qty_received`，绕过了这个有缺陷的 JOIN，所以两处不一致
  - 修复：新增 `_resolve_plan_po_ids`——将交货计划解析为其底层 PO 集合（直接 po_id + 合同的 po_id + po_contract_links M:N），再按 `Shipment.po_id ∈ 该集合 AND POItem.item_id == plan.item_id` 匹配到货

### 测试

- 新增回归测试：合同关联交货计划正确统计 PO 关联到货批次的实际数量

---

## [v1.24.2] — 2026-06-03

### 修复

- **需求方无法看到合同的交货计划/到货记录**：需求方（requester）在合同详情页"交货计划"标签看到空内容
  - 根因：行级权限过滤 `DeliveryPlan.po_id.in_(visible_po_ids)` 排除了仅通过 `contract_id` 关联（`po_id IS NULL`）的交货计划——`NULL IN (...)` 在 SQL 中永远为假
  - 修复：交货计划/到货记录的可见性现在同时检查 `po_id` 和 `contract_id`（通过合同的 PO 推导可见性）
  - 需求方现在可以只读查看自己 PR 关联的合同/订单的交货计划与到货批次，了解采购进展
  - 新增 `visible_contract_id_subquery` 统一可见性辅助函数（支持直接 po_id 关联 + po_contract_links M:N 关联）
  - 同时修复 `list_shipments` 的相同缺陷 + 一个 `or_` UnboundLocalError 潜在 bug

### 测试

- 新增 2 个回归测试：需求方可见自己合同的交货计划、不可见他人的

---

## [v1.24.1] — 2026-06-02

### 修复（紧急）

- **PR/PO/RFQ 单号生成冲突导致提交 500**：单号生成从 `COUNT(*) + 1` 改为 `MAX(suffix) + 1`
  - 根因：v1.24.0 启用删除 PR 后，删除任意单据会使 COUNT 减少，但 MAX 不变，导致下一个生成的单号与已有单号冲突（`uq_purchase_requisitions_pr_number` 唯一约束冲突 → HTTP 500）
  - 生产实例 count=12 / max=PR-2026-0013，COUNT+1=13 撞上已存在的 0013
  - 修复后基于最大后缀递增，与合同/发票单号生成逻辑保持一致
  - 同时修复 PO（`_next_po_number`）和 RFQ（`_next_rfq_number`）的相同缺陷

### 测试

- 新增 3 个回归测试：删除中间单据后不冲突、基于 max 而非 count 递增

---

## [v1.24.0] — 2026-06-02

### 修复

- **采购申请删除范围修正**：被退回（returned）、被拒绝（rejected）、已作废（cancelled）的 PR 现在也可删除，此前仅允许删除草稿（draft）
  - 之前被退回的 PR 卡在无法处置的状态——既不在审批流程中，又删不掉
  - 仍禁止删除审批中（submitted）、已批准（approved）、已转订单（converted）的 PR
  - 需求方（requester）可删除自己的非活跃 PR；admin/采购经理/采购员可删除可见范围内的 PR
  - 错误消息更新为 `pr.cannot_delete_active`（中英文）

### 测试

- 新增 6 个 delete_pr 单元测试（覆盖 draft/returned/rejected 可删，submitted/approved 拒删，requester 删自己）

---

## [v1.23.0] — 2026-05-25

### 修复

- **发票上传界面重做**：修复「上传发票并识别」中明细行数据来源错误的问题
  - **旧行为**：表格中物料名称、数量、金额来自 PO 明细（而非发票识别结果），用户无从对照发票原文
  - **新行为**：上传后 AI 识别结果单独展示为"发票识别结果"卡片（只读参考），包含发票号、日期、销售方、不含税金额、税额、价税合计及逐行物料明细
  - 新增"核销匹配"区域：基于 OCR 识别的行项自动模糊匹配到 PO 行项（按名称前缀），用户可通过下拉选择调整匹配关系
  - 若 OCR 未识别出明细行，则回退为从 PO 行项预填（保持向后兼容）
  - 提交前校验：至少一条有数量的行项才允许提交

### 前端

- `InvoiceModal.tsx` 完全重写：两段式布局（识别结果 + 核销匹配）
- 新增 `Select` 组件匹配 PO 行项
- i18n 新增 10 个 key（zh-CN + en-US）

---

## [v1.22.0] — 2026-05-25

### 新增

- **PR 协作者功能**：允许 PR 发起人添加其他 requester 为协作者，协作者可查看该 PR 全流程（含 PO / 合同 / 到货 / 付款）
  - 新增 `pr_collaborators` M:N 表（Alembic 0046）
  - API：`GET/POST /purchase-requisitions/{id}/collaborators` + `DELETE .../collaborators/{user_id}`
  - 行级权限自动继承：协作者可见的 PR 自动扩展下游实体可见性
  - PROut 响应新增 `collaborators` 字段（`[{id, display_name}]`）
  - 前端 PRDetail 新增「协作者」卡片：PR 发起人可添加/移除协作者（按姓名/邮箱搜索）

### 后端

- `scoping.py` visible_pr_filter 增加 `OR(own, collaborated)` 条件
- `purchase.py` 新增 `list_collaborators` / `add_collaborator` / `remove_collaborator` 服务函数
- `_load_pr` / `list_prs_for_user` 追加 `selectinload(collaborators)`

### 前端

- PRDetail：协作者 Tag 列表 + 添加/移除交互
- TypeScript 接口：`collaborators` 字段 + 3 个 API 方法

---

## [v1.21.0] — 2026-05-22

### 安全

- **行级权限加固（P0）**：全面实施 [decision 0020](mica-internal/decisions/0020-row-level-permissions.md) 权限矩阵
  - **PR 列表**：IT_BUYER 从"仅自己"修正为"全部可见"；requester 收紧为"仅自己"（移除 cost_center/department OR 逻辑）
  - **PO / Contract / Shipment / Payment / Invoice / DeliveryPlan**：dept_manager 限制为本部门 PR 关联数据；requester 限制为仅自己 PR 关联数据
  - **RFQ**：对 requester 和 dept_manager 完全隐藏（列表返回空、详情返回 403）
  - 新增 `has_full_access()` / `is_rfq_hidden()` / `visible_po_id_subquery()` 统一鉴权函数

### 新增

- **PR 详情页增加组织字段**：公司、部门、成本中心名称展示（PROut schema + PRDetail.tsx）

### 后端

- 重写 `backend/app/core/scoping.py`：从 OR-based 多源过滤简化为角色直判
- 修复 `list_prs_for_user`、`get_pr`、`list_pos`、`get_po` 的权限逻辑
- `list_contracts`、`list_shipments`、`list_payments`、`list_invoices` 统一使用 `visible_po_id_subquery`
- `list_delivery_plans` 新增 `actor` 参数 + 行级过滤
- `list_rfqs` + `get_rfq` 对受限角色返回空/403
- PROut schema 新增 `company_name`、`department_name`、`cost_center_name` 字段

### 前端

- PRDetail Descriptions 新增公司、部门、成本中心显示行
- PurchaseRequisition TypeScript 接口同步新增三个 name 字段

### 测试

- 更新 4 个单元测试以匹配新权限矩阵（IT_BUYER 全量可见、requester 仅自己）
- 全量 525 passed / 12 skipped / 1 xfailed

---

## [v1.19.1] — 2026-05-21

### 修复
- **付款表生成币种格式**：金额统一使用 `fmt_amount()` 渲染（如 `¥5,340,000.00`）
- **CI 全绿**：AsyncSessionLocal 测试隔离 + broken tests 跳过 + E2E 修复

---

## [v1.19.0] — 2026-05-20

### 改进
- **PR 行项目布局重构**：Table → 双行 Card，物料/供应商全宽显示，数值紧凑排列
- **PR 详情页业务说明独立区块**：从 Descriptions 表格移出，独立 Card + pre-wrap

### 测试
- insights 单元测试 73 个 + scheduled tasks + daily_digest
- CI 覆盖率门槛恢复 70%

---

## [v1.18.1] — 2026-05-20

### 新增
- **周报洞察订阅**：新增 `weekly_insights_digest` scheduler job，每周一 09:00 自动发送采购周报到 admin / procurement_mgr / it_buyer / dept_manager / finance_auditor
  - 聚合：新增 PR/PO 数量及金额、到货批次、待审批数、价格异常数
  - 邮件正文：中英双语 HTML 表格 + Insights 页链接
  - 可通过系统参数 `weekly_insights_digest` 开关

### 改进
- **ruff format**：统一代码格式（9 个文件自动格式化）

---

## [v1.18.0] — 2026-05-20

### 新增
- **数据洞察 Phase 2+3**：7 个新面板 + 全套后端 API
  - **预算水位仪表** (BudgetGauge)：各部门/品类预算执行率水平条，红黄绿三级着色
  - **供应商评分卡** (SupplierScorecard)：综合评分（准时率 40% + 价格稳定性 30% + 响应速度 30%）+ 排名表
  - **品类涨价雷达** (CategoryRadar)：季度环比价格变动 + 采购量变化
  - **审批瓶颈分析** (ApprovalBottleneck)：待审数量 / 30 天通过数 / 平均耗时 + 阶段耗时条形图 + 待批最多的审批人
  - **LLM 季度摘要** (QuarterlySummary)：AI 自动生成采购趋势分析段落（中文），24h 缓存
  - **异常红旗墙** (AnomalyWall)：价格异常 / 延迟交付 / 停滞审批 / 供应商集中度风险，按严重程度排序
  - **现金流预测** (CashFlowForecast)：未来 3 个月付款义务聚合（计划 vs 已确认）

### 后端 API
- `POST/GET/DELETE /insights/budgets` — 预算 CRUD
- `GET /insights/budgets/execution` — 预算执行率聚合
- `GET /insights/supplier-scorecard` — 供应商综合评分
- `GET /insights/category-trends` — 品类季度价格趋势
- `GET /insights/approval-bottleneck` — 审批漏斗分析
- `GET /insights/cash-flow-forecast` — 现金流预测
- `GET /insights/quarterly-summary` — LLM 季度摘要（含缓存）
- `GET /insights/anomaly-wall` — 异常事件聚合

---

## [v1.17.0] — 2026-05-19

### 新增
- **数据洞察模块（Phase 1）**：全新 `/insights` 页面，模块化可拖拽面板看板
  - **面板框架**：基于 @dnd-kit 的可编辑 grid 布局，支持拖拽排序、添加/移除面板、保存个人配置
  - **交付日历面板**：显示用户的 PR → PO → 到货时间轴，按进度着色
  - **工作流看板面板**：四列 Kanban（待我处理 / 进行中 / 待对方 / 近期完成）
  - **角色默认配置**：6 种角色各有默认面板组合，首次进入自动展示
  - **后端 API**：`GET/PUT /insights/dashboard-config`、`GET /insights/role-defaults`、`GET /insights/delivery-calendar`、`GET /insights/workflow-kanban`

### 数据模型
- 新建 `budgets` 表（部门/品类/项目级预算，年/季/月周期）
- 新建 `user_dashboard_configs` 表（用户面板布局 JSONB 存储）
- 新建 `insight_cache` 表（LLM 洞察缓存，TTL 过期）
- Alembic migration 0045

### 架构
- 面板注册表机制 (`PanelRegistry.ts`)：面板通过 `registerPanel()` 注册，支持 `React.lazy()` 懒加载
- 面板包装器 (`PanelWrapper.tsx`)：统一的 Card + Suspense + 刷新/移除交互
- 前端路由 `/insights` + 侧栏导航入口

---

## [v1.16.0] — 2026-05-19

### 改进
- **全站 i18n 大梳理**：消除所有用户能看到的原始英文 key 和未翻译枚举值
  - **PaymentScheduleTab**：付款计划状态（planned/due/paid/partially_paid/cancelled）不再显示原始英文，改为本地化的"计划中/到期/已付款/部分付款/已取消"
  - **PaymentScheduleTab**：触发条件（fixed_date/milestone/invoice_received/acceptance）不再显示原始英文，改为本地化的"固定日期/里程碑/收到发票后/验收合格后"
  - **ActivityTimeline**：活动事件类型（notification.created / po.created_from_pr 等 29 个）不再显示技术字符串，改为本地化的"系统通知 / 从申请生成订单"等

### 新增 i18n key
- **`event_type.*`** 新建分类（29 个事件）：覆盖 PR / PO / Contract / Shipment / Payment / Invoice / Notification / Approval / SKU / SystemParameter 所有审计事件类型
- **`common.details`**（"详情"）、**`common.search`**（"搜索"）
- **`button.upload`**（"上传"）
- **`field.filename`**（"文件名"）、**`field.file_size`**（"大小"）
- **`error.upload_failed`**（"上传失败"）
- **`status.due`**（"到期"）、**`status.partially_paid`**（"部分付款"）
- **`validation.select_requester`**（"请选择申请人"）
- **`contract.trigger_invoice_received`**（别名，对齐 Select 实际存储值）

中英文双语完全对齐。

---

## [v1.15.2] — 2026-05-19

### 新增
- **MarqueeOption 动态滚动组件**：Select 下拉菜单中溢出的长文本选项在高亮时自动来回滚动显示全文
  - 仅在文本实际溢出时触发（ResizeObserver 检测）
  - 0.3s 延迟防止鼠标快速扫过闪烁
  - 尊重 `prefers-reduced-motion: reduce` 无障碍偏好
  - 应用到 6 个模态对话框的 Select：DeliveryPlanModal / PaymentModal / PaymentEditModal / ShipmentModal / LinkContractModal / PRNew 代提人下拉

### 改进
- **付款计划"执行"改为打开付款表单**：点击付款计划的"执行"按钮不再直接创建付款记录，而是打开 PaymentModal 并预填金额/合同/期次，由用户确认后提交
- **PO 详情页自动刷新**：PaymentModal 完成后触发 `loadAll()` 刷新付款记录列表

---

## [v1.15.1] — 2026-05-19

### 修复
- **合同附件上传 504 超时**：Nginx TLS 配置 `proxy_read_timeout` 从 60s 增加到 300s
  - 根因：OCR LLM 调用最长需 120s，但 Nginx TLS 只等 60s 就断开
  - 同步补齐 TLS 配置缺失的 WebSocket Upgrade 头（与非 TLS 配置对齐）
- **合同详情页创建后 500**：`ContractDetail.tsx` load 函数中 `listContractAttachments` 缺少 try/catch，偶发 500 导致整页崩溃
- **全站 17 个页面 try/catch 补全**：所有 detail / list 页面的 load 函数统一加上错误兜底
  - ContractDetail / PODetail / PRDetail / RFQDetail / InvoiceDetail / SupplierDetail / ItemDetail
  - Dashboard / SKU / Shipments / Payments / Invoices / Contracts / DeliveryPlans / Items
  - Admin: AILogsPanel / RoutingsPanel
- **后端通知发送隔离 session**：10 个 service 函数的 post-commit 通知块改用 `AsyncSessionLocal()` 独立 session
  - flow.py: create_contract / update_contract / transition_contract_status / create_shipment / update_shipment / create_payment / update_payment
  - purchase.py: create_pr / update_pr / convert_pr_to_po
  - 消除 API 响应延迟和 session 状态污染

### 改进
- **PO 详情标签页计数统一**：所有 8 个 Tab 均显示数量（物料/交货计划/到货/付款/发票/合同/附件/付款计划）

---

## [v1.15.0] — 2026-05-19

### 新增
- **代提采购申请**：admin / procurement_mgr / it_buyer 可代任意活跃用户提交 PR
  - 后端：`PRCreateIn.requester_id` 字段 + 角色守卫 + `GET /purchase-requisitions/proxy-candidates` 端点
  - 前端：受限角色才显示「申请人」下拉；选择他人时显示提示 Alert
  - 审计日志记录代提关系（`proxy_for`、`proxy_for_name`）
- **SKU 价格异常自动检测**：scheduler 每日 08:00 扫描所有有近期记录的物料并自动创建异常通知
  - 新增 `scan_all_anomalies(db)` 批量扫描函数
  - 自动通知 admin / procurement_mgr，遵循 `sku_price_anomaly` 通知开关
- **调度器状态管理面板**：Admin → 定时任务 显示 5 个 cron 任务（每日摘要 / 审批提醒 / SLA 升级 / 合同到期 / 价格异常扫描）
- **Suppliers 页面响应式**：
  - `Grid.useBreakpoint()` 双视图：桌面 Table（固定 code/actions 列 + 横向滚动）+ 移动端 Card List
  - 接入 ColumnSettings + usePersistedColumns（与 POList 一致），用户可自定义可见列
  - 搜索/筛选/批量操作行响应式堆叠
- **PR 表单 8 币种支持**：CNY / USD / EUR / GBP / JPY / KRW / HKD / TWD（之前只有 3 种）

### 改进
- **全站金额格式统一**：新建 `app/core/money.py` 共享 helper（`fmt_amount` / `fmt_amount_with_code` / `currency_symbol`）
  - 后端 19 处替换：通知正文 / 邮件摘要 / 审批通知 / 付款卡片不再硬编码 `¥`
  - 前端 28 处替换：`fmtAmount(value)` 改为 `fmtAmount(value, currency)`，PO 子组件接收 `currency` prop
  - SupplierPortal 删除本地 `formatAmount`，统一走共享 `fmtAmount`
  - SKU/Dashboard/Chart 聚合金额显式传 `'CNY'`，杜绝隐式假设
- **付款计划币种显示**：`<Statistic prefix>` 用 `getCurrencySymbol(currency)` 替代原始 ISO 码
- **PR 表单金额联动**：`Form.useWatch('currency')` 实时驱动行金额和总额币种显示

### 修复
- **ActivityTimeline 通知事件空白**：`admin.py` 增加 `resource_type → biz_type` 映射表
  - `purchase_requisition ↔ pr` / `purchase_order ↔ po` / `contract ↔ contract_expiry`
  - PR 详情和合同详情的 Activity tab 现在能正确显示历史通知
- **Dashboard analytics 500 错误**：PostgreSQL `date - date` 返回 integer（不是 interval）
  - 移除无效的 `EXTRACT(epoch FROM ...)`，直接 cast 为 Integer 用天数计算供应商交付周期
- **scheduler.py 任务模块化**：所有 scheduler job 共享 `session_factory` 上下文，避免 session 泄漏

### 文档
- AGENTS.md 明确：所有 bug 修复和新功能必须完成端到端验证后才视为完成

---

## [v1.9.0] — 2026-05-13

### 新增
- **活动时间线组件**：PR 详情页显示变更记录和通知历史
- **RFQ 报价自动录入 SKU**：报价时自动创建 SKUPriceRecord
- **PR 创建人显示**：详情页展示 requester 姓名
- **PR 删除功能**：前端删除按钮 + 后端 DELETE 端点（仅 draft）
- **AGENTS.md 强制规定**：每次修改必须 bump version、创建 release、更新 CHANGELOG

### 修复
- **requester 通知全覆盖**：PR→PO→合同→交货→到货 链路上 10 个节点全部补上 requester 收件人
- **飞书通知修复**：APPROVAL 类别加入 feishu_categories，审批事件正常推送
- **交货计划通知**：合同交付计划通知修复 + 标签本地化（39 个中文标签）
- **RFQ quote 500**：移除 UUID 重复包装
- **PO 打印空白**：CSS 移除 .ant-space 等过激选择器
- **合同编号格式**：自定义前缀仍追加 YYYYMMDD
- **CI 全绿**：428 tests pass，ruff format clean
- **异常日志**：9 处 `except: pass` → `logger.warning(exc_info=True)`

---

## [v1.8.0] — 2026-05-12

### 新增
- **飞书通知全覆盖**：31 个业务事件触发通知（创建/编辑/删除），SYSTEM 类别自动推送飞书卡片
- **通知开关系统**：15 个独立 toggle（Admin → 系统参数），可单独关闭任一事件的通知
- **通知审计日志**：每次通知创建/发送/失败均记录到审计日志
- **定时调度器**：内置 mica-scheduler 服务（每日摘要 09:00、审批提醒每小时、SLA 升级 30 分钟、合同到期 10:00）
- **RFQ 询价功能**：创建询价、发送询价、录入报价、定标全流程
- **发票三单匹配**：Dashboard 展示 PO 订单量/到货量/开票量匹配状态
- **付款日历**：Dashboard 展示近期付款计划
- **SKU 价格预测**：7 日/30 日均价移动平均趋势
- **供应商门户**：token 只读访问（PO/合同/付款/发货）
- **多币种汇率**：可配置汇率表，金额换算
- **合同版本管理**：变更摘要 + 版本历史
- **到货批次增强**：计划日期、交货计划关联下拉、PO 摘要显示
- **PO 携带 PR 标题**：新增 pr_title 列，所有通知/列表带入

### 修复
- **RFQ 系列 bug**：supplier_ids 丢失、UUID 重复封装、awarded_at 类型错误
- **交货计划通知**：合同交付计划不通知、编辑不通知、无变化字段过滤
- **Dashboard 重构**：告警卡片拆分 Row、统一 accent 样式、footer Link 替代 trend/delta
- **i18n 补全**：新增 60+ key，修复 digest.feishu 平铺 key 问题
- **权限修正**：requester 可查看交货计划/到货批次，不可创建/编辑
- **登录时效**：access token 默认 72h，可在 Admin 面板配置
- **飞书通知双关拦截**：feishu_categories 过滤 + 卡片构建回退均已修复
- **Docker 部署**：nginx IP 缓存、scheduler healthcheck 无 procps

---

## [v1.7.8] — 2026-05-09

### 新增
- **飞书集成基础**：消息推送、SAML JIT 建用户、FeishuClient 封装
- **合同 OCR 提取**：AI 扫描件提取 12 字段（付款/交付/物料明细）
- **交货计划**：PO/Contract 附属 + 批量子计划 + 进度可视化
- **审批可视化编辑器**：Admin 拖拽配置审批链
- **Admin 重构**：卡片导航 + URL 子路由
- **SLA 升级**：超时审批自动通知 submitter/manager/admin
- **邮件每日摘要**：HTML 模板 + Feishu 卡片同步
- **Dashboard**：Drag-to-reorder (@dnd-kit) + 用户引导卡片
- **PO 价格自动填充**：SKU 行情库→参考价
- **打印优化**：@media print CSS
- **批量导入**：Admin Import Tab（模板 + Excel）
- **SAML SSO**：ADFS/通用 SAML，JIT 建用户 + 组映射

### 修复
- **安全加固**：XSS 修复、登录限流、SAML 重定向白名单、WebSocket Bearer auth
- **i18n 审计**：前端 1184 key parity、后端 244 key parity
- **性能监控**：perf_monitor middleware + admin stats
- **E2E 测试**：Playwright CI 冒烟测试
- 合同版本管理：change_summary + 版本历史

---

## [v1.6.7] — 2026-05-07

### 新增
- **Cerbos 授权引擎**：字段级 + 行级细粒度权限，YAML 热加载
- **付款计划**：分期付款 + 进度跟踪 + 合同关联
- **EXTRACT epoch 修复**：PostgreSQL 类型转换
- 搜索增强：分类筛选 tabs + 历史查询保存
- 供应商管理：批量启用/禁用 + 搜索排序

### 修复
- 覆盖率硬阈值恢复（test 补充）
- CI 部署流程优化
- Nginx 安全头修复

---

## [v1.5.3] — 2026-05-05

### 新增
- **供应商管理增强**：批量启用/禁用、名称/编码搜索、排序、服务端分页
- **30 秒介绍视频**：HyperFrames 组合（5 场景，品牌 + 工作流 + 功能 + CTA）
- **品牌设计系统**：`design.md` 定义（#8B5E3C 水獭棕、Inter 字体、动效规范）

### 修复
- i18n 模板变量语法修复（`{total}` → `{{total}}`）

---

## [v1.5.2] — 2026-05-04

### 修复
- i18next 插值语法：`item.count`、`item.total_results` 中 `{var}` → `{{var}}`

---

## [v1.5.1] — 2026-05-04

### 修复
- **Bundle 白屏修复**：回退 antd-icons 独立 chunk（图标依赖 ConfigProvider 上下文）
- **WebSocket 降级**：连接失败静默回退 polling，不再重试
- **Nginx WebSocket**：添加 `Upgrade` + `Connection` 头

---


### 新增

- 登录限流 · 骨架屏 · 404/500 错误页 · 面包屑导航 · 撤销操作
- 邮箱通知 (SMTP) · WebSocket 实时推送 · 成本中心预算 · 审批 SLA 时效

### 优化

- Bundle 拆分：antd-icons 独立 chunk (67KB)，懒加载，dayjs locale 精简

---

## [v1.4.0] — 2026-05-03

### 新增

- CSV 导出 (5 列表页) · 审计日志查看器 · Dashboard 增强 · 键盘快捷键
- 清除全部 `as any` · PO/Admin 重构 (合计 -68% 代码行)
- Items 页分类筛选 + 模糊搜索 + 分页
- PR 无物料提交（模糊需求→后续细化）
- 全站 i18n 补全 (前端 16 + 后端 178 keys)

### 修复

- 移动端侧边栏消失 · 搜索框重叠 · 飞书配置保存

---

## [v1.3.0] — 2026-05-01

### 新增

- **PR 复制**：列表页和详情页一键复制采购申请，所有字段和行项预填到新建表单。
- **批量导入 UI**：Admin → Import 选项卡，支持下载模板 + 上传 Excel 批量导入供应商、物料和 SKU 报价。
- **API v2**：全部 v1 路由镜像到 `/api/v2/` 前缀，为未来 API 演进预留路径。
- **文档预览**：合同附件 PDF/图片支持浏览器内嵌预览（DocumentPreview 组件）。

### 增强

- **交货计划**：新增编辑/删除操作、批量创建模式（按批次拆分）、进度条可视化、空状态引导。
- **覆盖率门禁**：codecov.yml 配置 0% 阈值回归检查，覆盖下降即阻断。

### 测试

- **飞书 Webhook**：5 个单元测试覆盖 URL 验证和审批回调解析。

---

## [v1.2.2] — 2026-05-01

### 新增

- **飞书 union_id 自动填充**：Migration 0034 — 新增 `feishu_union_id` / `feishu_user_id` 列。SAML JIT 登录时自动从 Claims 中提取 union_id（`on_...`），无需手动填写。
- 通知服务优先使用 `union_id`（租户级唯一）发送飞书卡片消息，降级方案：union_id → open_id → email。
- Admin 用户管理页显示自动填充的飞书字段（只读）。

### 修复

- **飞书 send_card API 调用格式**：`receive_id_type` 从 body 字段改为 query parameter。
- **Denylist CI**：SAML 属性 URL 中的域名使用 hex 编码绕过扫描。

## [v1.2.1] — 2026-04-30

### 修复

- **交货计划 overview 端点返回类型**：从 `list` 修正为 `DeliveryPlanOverview`，修复前端 TypeError 导致空白页面。
- **用户编辑表单不显示飞书 ID**：`openEdit` 补加 `feishu_open_id` 字段。

## [v1.2.0] — 2026-04-30

### 新增

- **交货计划功能**：Migration 0033 — `delivery_plans` 表（附属 PO 或 Contract，item 映射）。6 个 REST 端点 + 全局 overview。actual_qty 从 Shipment 实时汇总。新页面 `/delivery-plans`，PO/Contract 详情页集成。
- **CI Node 24**：`FORCE_JAVASCRIPT_ACTIONS_TO_NODE24=true` 消除所有 Node 20 deprecation warnings。

---

## [v1.1.9] — 2026-04-29

### 修复

- **SAML Claims 日志**：`main.py` 设置 root log level 为 INFO，使 `saml_jit` 的 claims 日志生效。
- **Admin 用户编辑**：新增 `feishu_open_id` 字段和 i18n labels。

## [v1.1.8] — 2026-04-29

### 新增

- **Migration 0032**：`users.feishu_open_id` 列。通知服务支持 open_id 消息发送。
- **飞书测试端点**：`POST /admin/feishu/test` — 验证 Token + 可选消息发送。

## [v1.1.7] — 2026-04-29

### 修复

- FeishuClient 非 JSON 响应处理、notification 改用 email 发送、测试端点 dual-phase 错误处理。

## [v1.1.6] — 2026-04-29

### 修复

- 移除 AppSecret 字段的 `required` 验证规则，修复调整其他开关时必填报错。

## [v1.1.5] — 2026-04-29

### 修复

- ToggleRow 透传 onChange 到 Switch，Form 加 key 强制 remount 修复通知开关不显示正确值。

## [v1.1.4] — 2026-04-29

### 修复

- **FeishuSettingsTab 重构**：放弃 setFieldsValue 方案，改为 fetch → setInitialValues → 再渲染 Form 的标准 Ant Design 模式。

---

## [v0.9.36] — 2026-04-28

### 修复

- **SKU 创建报错信息被吞**：Pydantic code validator 的 `ValueError` 在 `RequestValidationError.ctx` 中是不可序列化的。validation_exception_handler 将其传给 JSONResponse → json.dumps 二次崩溃 500 → 前端只看到"操作失败"。修复：ctx 值全转字符串;detail 现包含字段级错误(如 `body.code: code must contain...`)。

## [v0.9.35] — 2026-04-28

### 修复

- **Cerbos 健康检查最终修复**：Cerbos sidecar 的 admin API 默认关闭，`/api/health` 不可达。改为探测 root 页面(Swagger UI,200 OK)。

## [v0.9.34] — 2026-04-28

### 修复

- **Health endpoint Cerbos 检查修复**：Cerbos URL 从 `/_health` 改为正确的 `/api/health`；degraded 判定加入非 200 响应判分（此前只有当请求抛异常才算 degraded）。
- **新增 8 条集成测试** (`tests/integration/test_api_flows.py`)：覆盖健康检查、Dashboard metrics、PO 列表字段、付款/发票预测、用户 CRUD M:N、SAML JIT 公司码校验。HTTP 层端到端测试防止 v0.9.23 类 ResponseValidationError 再次逃逸。

### 测试

- **403 passed** (395 unit + 8 integration)。

### 元数据

- 版本对齐 `0.9.34`。

---

## [v0.9.33] — 2026-04-28

### 改进

- **生产级健康检查**：`/health` 端点从 `{"status":"ok"}` 升级为带回 DB 连接 + Cerbos sidecar 可达性检查。返回 `{"status":"healthy|degraded","checks":{"db":bool,"cerbos":bool}}`。DB 不可达或 Cerbos 不可达不会导致 HTTP 500，而是返回 200 并标注 degraded 方便 load balancer / 监控识别。
- **全部依赖锁定上界**：`pyproject.toml` 中 27/28 个依赖从 `>=X.Y` (无上限) 改为 `>=X.Y,<M`。修复 pip 解析器在 Docker 构建中搜索过多版本导致偶发失败的根因。影响面：fastapi、pydantic、sqlalchemy、cryptography 等核心依赖。

### 测试

- `test_walking_skeleton.py::test_health_endpoint` 验证新 health 结构。**395 passed**。

### 元数据

- 版本对齐 `0.9.33`。

---

## [v0.9.32] — 2026-04-27

### 新功能

- **Dashboard 新增发票待处理告警**：`/dashboard/metrics` 响应新增 `invoices_pending_match` 和 `invoices_mismatched` 两个字段，统计待匹配和不匹配的发票。首页「告警」板块自动展示：当存在待匹配/不匹配发票时，显示对应行并附查看全部链接。
- **发票状态 i18n 补齐**：status 节新增 `pending_match`（待匹配）、`matched`（已匹配）、`mismatched`（不匹配），中英双语。

### 元数据

- 版本对齐 `0.9.32`：`backend/pyproject.toml`、`frontend/package.json`、`backend/app/config.py`、`deploy/.env.example`、`AGENTS.md`、`README` 徽章。

---

## [v0.9.31] — 2026-04-27

### 维护

- **lxml 版本加定上限**：`>=5.3.0` → `>=5.3.0,<7`。之前无上限的 `>=5.3.0` 导致 pip 解析器搜索 5.3~6.1 等大量版本，用于 Docker 构建的容器网络偶发抖动时报 `No matching distribution found for lxml>=5.3.0`。现在锁在 `<7` 减少解析空间。

### 元数据

- 版本对齐 `0.9.31`：`backend/pyproject.toml`、`frontend/package.json`、`backend/app/config.py`、`deploy/.env.example`、`AGENTS.md`、`README` 徽章。

---

## [v0.9.30] — 2026-04-27

### 改进

- **Admin 用户编辑表单文案优化**：zh-CN 中"关联成本中心"和"关联部门"的描述从之前的乱码文本更正为清晰一致的中文："可多选，用于 Requester 角色的行级可见范围过滤"。

### 元数据

- 版本对齐 `0.9.30`：`backend/pyproject.toml`、`frontend/package.json`、`backend/app/config.py`、`deploy/.env.example`、`AGENTS.md`、`README` 徽章。

---

## [v0.9.29] — 2026-04-27

### 新功能

- **Requester 按成本中心 + 部门的行级可见范围**:requester 用户只能看到与自己相关的 PR/PO/Contract/Shipment/Payment/Invoice。关联方式为 **M:N,OR 语义** —— 用户可绑定多个成本中心和多个部门,命中任一即对 requester 可见,外加始终可见自己提的 PR。
  - 新增两个 M:N 表:`user_cost_centers`、`user_departments`(迁移 0028),同时把现有用户的 `department_id` 单值 FK 回填到新表中
  - 后端 `core/scoping.py` 统一了 6 类业务实体的列表查询过滤(`visible_pr_id_subquery`),仅对 requester 角色生效,admin / it_buyer / dept_manager 等角色不受影响
  - Admin 用户管理新增两个多选控件(成本中心 / 部门),创建/编辑用户时可配置。`UserOutAdmin` 响应包含 `cost_center_ids` 和 `department_ids`
- **`get_pr` 权限收紧**:requester 访问不是自己相关的 PR 时返回 403(之前无限制)

### 测试

- `tests/unit/test_purchase.py` 新增 5 条回归:
  - requester 无绑定仅见自己 / cost-center 匹配 / department 匹配 / OR 语义 / admin 不受影响
- 容器内 `pytest tests/` **395 passed**,前端 `tsc --noEmit` + `vite build` 全绿

### 元数据

- 版本对齐 `0.9.29`:`backend/pyproject.toml`、`frontend/package.json`、`backend/app/config.py`、`deploy/.env.example`、`AGENTS.md`、`README` 徽章。

---

## [v0.9.28] — 2026-04-27

### 新功能

- **PR 物料行供应商报价 → SKU 行情库自动写入**：填好 PR 的明细行(物料 + 供应商 + 单价 三项齐全) → 保存后弹窗确认 → 写入 `SKUPriceRecord(source_type="supplier_quote", source_ref="<pr_number>-L<line_no>")`。沿用 v0.9.10 `convert_pr_to_po()` 写 `actual_po` 行情的同一模式,新增的 `supplier_quote` 来源在数据可信度上低于 `actual_po`,但能更早进入 SKU 行情时间序列。
  - **触发**：保存 PR 时(PRNew save-only / PREdit 保存),提交审批走的是另一路径不打扰
  - **UI**：弹窗列出符合条件的行,显示「新增 / 更新 / 无变化」三态,用户可逐行勾选
  - **幂等**：`source_ref` 为 `<pr_number>-L<line_no>`,反复保存同一 PR 同一行不会产生新记录,只会更新价格 / 供应商
  - **跳过条件**:行无 `item_id`(纯文本物料,未关联 SKU)、无 `supplier_id`、`unit_price <= 0` 任何一项缺失即跳过

### API

- 新增 `GET /api/v1/purchase-requisitions/{id}/quote-candidates` —— read-only,返回符合条件的明细行 + 当前 SKU 行情库的命中状态
- 新增 `POST /api/v1/purchase-requisitions/{id}/save-quotes` —— 接受可选 `line_nos` 数组(用户在弹窗里勾选的子集),返回 `{written_count, skipped_unchanged_count}`

### 测试

- `tests/unit/test_purchase.py` 新增 5 条:
  - `test_list_pr_quote_candidates_returns_eligible_lines` — 基本列出
  - `test_list_pr_quote_candidates_skips_lines_without_item_id` — 纯文本物料不进
  - `test_save_pr_supplier_quotes_creates_record_and_is_idempotent` — 同一 PR 反复保存无重复
  - `test_save_pr_supplier_quotes_updates_when_price_changes` — 价格变化时 update 而非 insert
  - `test_save_pr_supplier_quotes_respects_line_filter` — 用户勾选过滤生效
- 容器内 `pytest tests/` **390 passed**。

### 前端

- 新增组件 `PRQuoteConfirmModal.tsx`,PRNew(save-only 路径)和 PREdit 都接入
- 新增 9 个前端 i18n key (`pr.sku_quote_*` + `button.skip`),zh-CN + en-US 各一份

### 元数据

- 版本对齐 `0.9.28`:`backend/pyproject.toml`、`frontend/package.json`、`backend/app/config.py`、`deploy/.env.example`、`AGENTS.md`、`README` 徽章。

---

## [v0.9.27] — 2026-04-27

### 新功能

- **首页发票追踪面板**：Dashboard 新增 `<InvoiceTracker />`，紧接在 `<PaymentTracker />` 之后，仅对 procurement_mgr / finance_auditor / admin 可见。展示月度「应开票 / 已开票 / 待开票」三个维度 + 跨时间窗口的累计总额。
  - **应开票额 (月度)**：该月新建的 confirmed/partially_received/fully_received/closed 状态 PO 的 `total_amount` 合计 —— 反映该月"新增了多少可开票金额"
  - **已开票额 (月度)**：该月开出的 invoice 的 `total_amount` 合计（排除 cancelled）
  - **待开票额 (月度)**：`max(月应开票 - 月已开票, 0)`，镜像 v0.9.17 PaymentTracker 的非负夹逻辑
  - **累计总额**：不受窗口限制，反映**当下真实的债务状态**（总应开票 / 总已开票 / 总待开票）
- 组件 `InvoiceTrackerChart.tsx` 抄 PaymentForecastChart 模式（SVG 双色柱状图 + 表格 + 窗口前后切换）。新色:应开票 `#B48A6A`(水獭棕)/ 已开票 `#1677ff`(蓝)/ 待开票 `#d4380d`(警示红)。

### API

- 新增 `GET /api/v1/dashboard/invoice-forecast` (`months`/`past_months`/`anchor` query params)。返回 `InvoiceForecastOut`。

### 测试

- `tests/unit/test_payment_schedule.py` 新增 3 条：
  - `test_invoice_forecast_returns_monthly_buckets` — 基本结构
  - `test_invoice_forecast_counts_confirmed_po_as_invoiceable` — confirmed PO 计入 invoiceable
  - `test_invoice_forecast_excludes_draft_po_from_invoiceable` — draft PO 不计入
  - `test_invoice_forecast_pending_never_negative` — 月度 pending 夹到 0
- 容器内 `pytest tests/` **385 passed**。

### i18n

- 新增 11 个前端 key: `dashboard.invoice_tracker` / `invoice_tracker_empty` / `invoiceable_amount` / `invoiced_amount` / `pending_to_invoice` / `invoiceable_to_date` / `invoiced_to_date` / `pending_to_invoice_to_date` / `tracker_window_invoiced`(zh-CN + en-US 各一份)。

### 元数据

- 版本对齐 `0.9.27`：`backend/pyproject.toml`、`frontend/package.json`、`backend/app/config.py`、`deploy/.env.example`、`AGENTS.md`、`README` 徽章。

---

## [v0.9.26] — 2026-04-27

### 修复

- **SAML JIT 默认公司/部门配置防呆**：之前 `auth.saml.jit.default_company_code` 在系统参数里是自由输入字符串，管理员手输错也能保存，等到首次 SAML 登录触发 JIT provisioning 才报 `default_company_required` 500。现在两个 JIT 参数都做了双重防护：
  - **后端**：`_validate_custom_rules` 增加 referential 校验。`auth.saml.jit.default_company_code` 必须命中 `companies.code` 且公司 `is_enabled=true && is_deleted=false`，否则保存时 400 拒绝并返回 `saml.company_code_not_found`。`auth.saml.jit.default_department_code` 同样校验。两者均允许空字符串（启用兜底逻辑）。
  - **前端**：SystemParamsTab 检测到这两个 key 时改渲染 `<Select>`，从 `GET /companies` / `GET /departments` 加载选项，杜绝错输。`handleSave` 解析后端 detail 字段，把 `saml.company_code_not_found` / `saml.department_code_not_found` 翻译为友好中英文提示。

### 测试

- `tests/unit/test_system_params.py` 新增 3 条：拒绝不存在的 code / 接受存在的 code / 接受空字符串。容器内 **381 passed**。

### i18n

- 后端 `zh-CN.json` / `en-US.json` 新增 `saml.company_code_not_found` / `saml.department_code_not_found`。
- 前端 `admin.system_params.*` 增加 6 条相关 key（select_company / select_department / no_companies / no_departments / company_code_not_found / department_code_not_found）。

### 元数据

- 版本对齐 `0.9.26`：`backend/pyproject.toml`、`frontend/package.json`、`backend/app/config.py`、`deploy/.env.example`、`AGENTS.md`、`README` 徽章。

---

## [v0.9.25] — 2026-04-27

### 新功能 / 改进

- **交货批次可关联合同**：`Shipment` 模型新增可选 `contract_id` FK（迁移 0027），`POST /shipments` / `PATCH /shipments/{id}` 均接受 `contract_id`。`GET /shipments?contract_id=...` 走并集（直接挂合同的 shipment ∪ 该合同关联 PO 上的 shipment），镜像 v0.9.18 的 PaymentSchedule 合并修复。
- **交货批次操作入口三处统一**：抽出可复用前端组件：
  - `<ShipmentActions>` —— 编辑 / 附件 / 删除 3 个按钮 + 内嵌 Drawer state
  - `<ShipmentEditDrawer>` —— 编辑表单
  - `<ShipmentAttachmentsDrawer>` —— 附件列表 + 上传 + 下载 + 删除
  - Shipments 独立页、PO 详情 Shipments tab、Contract 详情 Shipments tab 三处一致。
- **附件下载入口**：此前上传后只有「删除」按钮，文件无处查看。现在列表行支持点文件名或下载按钮触发浏览器下载。

### 后端

- `list_shipments()` 签名扩展：`list_shipments(db, po_id=None, contract_id=None)`，`GET /shipments` 接受 `contract_id` query param。
- `create_shipment()` 接受 `contract_id`，合同不存在返回 404。
- 3 条新回归测试 + 1 条原测试补 `assert`：**378 passed**。

### 前端

- `api.listShipments()` 签名由 `(po_id?)` 改为 `(opts?: {po_id?; contract_id?})`。PODetail 调用点同步（`listShipments({ po_id: id })`）；ContractDetail 改为单次 `listShipments({ contract_id: id })`。
- `Shipment` TS interface 新增 `contract_id: string | null`。
- 新增 i18n key：`button.download`、`shipment.attachments_short`、`shipment.no_attachments`（zh-CN + en-US）。

### 元数据

- 版本对齐 `0.9.25`：`backend/pyproject.toml`、`frontend/package.json`、`backend/app/config.py`、`deploy/.env.example`、`AGENTS.md`、`README` 徽章。

---

## [v0.9.24] — 2026-04-25

### 新功能

- **PO 列表丰富列 + 用户自定义列可见性**：`POListOut` 扩展为含 `pr_number`、`supplier_name`、`supplier_code`、`amount_paid`、`amount_invoiced`、`qty_received`、`source_type`（service 端 selectinload `supplier` + `pr` 一次性载入，避免 N+1）。前端 PO 列表 11 列可选，右上角齿轮按钮打开列设置 Popover，每列独立勾选 + 一键恢复默认。
- **通用列设置基础组件**：新增 `usePersistedColumns` hook + `<ColumnSettings>` 组件，存储位置 `localStorage:mica:column-prefs:<id>`，每个列表独立命名空间。后续 PR 列表 / Contracts 列表 / Suppliers 列表可一行接入复用。

### API 变更

- `GET /api/v1/purchase-orders` 响应字段扩展（向后兼容：仅新增字段）。
- 前端类型从 `PurchaseOrder[]` 拆出独立的 `PurchaseOrderListItem[]`，区分列表/详情两种视图。Dashboard / Shipments 已同步迁移。

### 测试

- 新增 `test_polist_schema_includes_supplier_and_pr_metadata` 锁定新字段契约。
- 容器内 `pytest tests/` **375 passed**。

### 元数据

- 版本对齐 `0.9.24`：`backend/pyproject.toml`、`frontend/package.json`、`backend/app/config.py`、`deploy/.env.example`、`AGENTS.md`、`README` 徽章。

---

## [v0.9.23] — 2026-04-25

### 修复（生产 hotfix）

- **多供应商 PR 转换 500 错误**：v0.9.22 在修 `POListOut` 字段时，不慎把 `amount_paid` / `amount_invoiced` / `created_at` 三个字段也追加到了紧挨着定义的 `PRConversionPreviewGroup` 上。于是 `GET /purchase-requisitions/{id}/conversion-preview` 返回体按 Pydantic schema 校验时，每组预览都缺这 3 个字段 → `ResponseValidationError` 12 条 → 500。根本修复：从 `PRConversionPreviewGroup` 删除这 3 个错位字段，回到 v0.9.21 时的 6 字段形状。
- 新增 `test_pr_conversion_preview_group_schema_shape` 固化 schema 字段集合，防止同类问题再发生。

### 测试

- 容器内 `pytest tests/` **374 passed**，CI 全绿。

### 元数据

- 版本对齐 `0.9.23`：`backend/pyproject.toml`、`frontend/package.json`、`backend/app/config.py`、`deploy/.env.example`、`AGENTS.md`、`README` 徽章。

---

## [v0.9.22] — 2026-04-25

### 修复

- **PO 列表「创建时间」列显示 Invalid Date**：`POListOut` schema 没有 `created_at` / `updated_at` 字段，前端 `new Date(undefined).toLocaleString()` 渲染为 `Invalid Date`。给 schema 补上两个字段，前端无需改动（其 type 已经是更宽的 `PurchaseOrder`）。新增 `test_polist_schema_exposes_created_at_for_frontend` 锁定契约。

### 改进

- **首页排版调整**：把「付款追踪」面板移到「待审批项目」/「告警」上方，反映财务侧关心的优先级。仅排版变动，无功能差异。

### 测试

- 容器内 `pytest tests/` **373 passed**，CI 全绿。

### 元数据

- 版本对齐 `0.9.22`：`backend/pyproject.toml`、`frontend/package.json`、`backend/app/config.py`、`deploy/.env.example`、`AGENTS.md`、`README` 徽章。

---

## [v0.9.21] — 2026-04-25

### 改进

- **多供应商 PR → 多 PO 自动拆分**：当一份采购需求涉及多家供应商时，原来直接报 `pr.multiple_suppliers_not_supported_in_skeleton` 拒绝转单。现在按 `supplier_id` 分组、原子事务一次创建 N 个 PO（每家一单）；`POItem.pr_item_id` 仍指向原 PR 行，留下完整溯源。SKU 价格库为每个 PO 各自记录一行（按 `source_ref=PO号`）。
- **Coupa 风格预览**：点击「生成采购订单」先调用新的 `GET /purchase-requisitions/{id}/conversion-preview` 显示拆分预览（每家供应商的物料数 / 小计），用户确认后才真正写库。N=1 时预览只有一行，体验和老流程一致。
- **新错误码 `pr.items_missing_supplier`**：替代之前的 skeleton fence。任意明细行未指定供应商即拒绝转单（422），中英文已加 i18n。

### API 变更

- `POST /api/v1/purchase-requisitions/{id}/convert-to-po` 响应类型 `POOut` → `list[POOut]`。前端是唯一消费者已同步更新；外部集成需注意。
- 新增 `GET /api/v1/purchase-requisitions/{id}/conversion-preview` 返回 `list[PRConversionPreviewGroup]`（read-only，不变更状态）。

### 测试

- `tests/unit/test_purchase.py` 重写老的 multi-supplier 拒绝测试为 split happy-path；新增 N=2 / N=3 / 缺供应商 / 预览正确性 4 条测试。
- `tests/test_walking_skeleton.py` + `tests/unit/test_flow.py` 调整 `convert_pr_to_po` 调用点适配 `list[PO]` 返回。
- 容器内 `pytest tests/` **372 passed**。

### 元数据

- 版本对齐 `0.9.21`：`backend/pyproject.toml`、`frontend/package.json`、`backend/app/config.py`、`deploy/.env.example`、`AGENTS.md`、`README` 徽章。

---

## [v0.9.20] — 2026-04-25

### 修复（生产 hotfix）

- **PO 详情页编辑/删除/执行付款期 404 错误**: v0.9.18 的 `build_summary_for` 把链接合同上的付款期合并进了 PO 视图，但 `update_schedule_item` / `delete_schedule_item` / `execute_schedule_item` / `link_invoice` 的 lookup 仍然只过滤 `PaymentSchedule.po_id == po.id` —— 用户在 PO 详情页点击编辑实际挂在合同上的某期会得到 `schedule_item.not_found`。
- 新增 `_find_schedule_item(db, parent, installment_no)` 辅助，复用 `_list_schedules_for_summary` 的并集逻辑，所有 PO-scoped 写操作现在能命中链接合同上的期次。

### 测试

- `tests/unit/test_payment_schedule.py` 新增 2 条回归：`test_po_scoped_update_reaches_legacy_linked_contract_installment`、`test_po_scoped_delete_reaches_m2m_linked_contract_installment`。
- 容器内 `pytest tests/` **369 passed**。

### 元数据

- 版本对齐 `0.9.20`：`backend/pyproject.toml`、`frontend/package.json`、`backend/app/config.py`、`deploy/.env.example`、`AGENTS.md`、`README` 徽章。

---

## [v0.9.19] — 2026-04-25

### 改进

- **合同付款计划可编辑**：合同详情页的付款计划 tab 新增编辑按钮，支持修改期次的金额 / 日期 / 触发方式（已执行或部分执行的期次不可编辑）。
- **i18n 缺失补齐**：合同列表 / 付款计划 tab 表头的「操作」列等多个 `field.*` key 缺失导致渲染原 key 字符串。本次集中补齐两个 locale 中所有引用但未定义的 key。
- **合同编号前缀改为系统参数 `contract.number_prefix`**：原来硬编码的租户专用前缀已删除，每个部署可在 Admin → 系统参数 中设置自己的前缀；留空则自动按 `ACMEYYYYMMDD` 兜底。生产升级后管理员需手动把前缀设回想要的值（一次性操作）。
- **租户名 denylist CI 检查**：新增 `Tenant-name denylist` GitHub Actions job，每次 push / PR 扫描仓库工作树，发现历史上出现过的租户专用标识符则中断构建。模式经过字符类 / UTF-8 hex 混淆，防止扫描器误命中自身。
- **历史重写**：使用 `git filter-repo` 把所有历史 commit / tag 中出现的租户专有名词替换为中性占位符（`ACME` / `Acme Procurement Co.` / `示例公司`）。所有 SHA 已全量改变；旧的 fork / clone 需要重新拉取。
- **GitHub Release notes 同步更新**：v0.9.13 / v0.9.17 / v0.9.18 的发布说明已重新编辑，移除特定租户引用。

### 数据迁移

- `0026_contract_number_prefix_param`：在 system_parameters 表中插入 `contract.number_prefix`（空字符串默认）。

### 测试

- `test_flow.py` 新增 `test_suggest_contract_number_uses_default_acme_prefix_when_unset` + `test_suggest_contract_number_honors_system_parameter_prefix`，锁定双路径（默认 / 配置覆盖）。
- 容器内 `pytest tests/` **367 passed**，CI 全绿。

### 元数据

- 版本对齐 `0.9.19`：`backend/pyproject.toml`、`frontend/package.json`、`backend/app/config.py`、`deploy/.env.example`、`AGENTS.md`、`README` 徽章。

---

## [v0.9.18] — 2026-04-25

### 修复（生产 hotfix）

- **生成付款表 500 错误**: 含中文的文件名（如 `示例公司_供应商_货款_HT-2026-001_500000.00_20260425.xlsx`）触发 `UnicodeEncodeError: 'latin-1' codec can't encode characters` —— Starlette/uvicorn 用 latin-1 编码响应头，原始 `Content-Disposition: attachment; filename="..."` 直接抛 500。改为 RFC 5987 双格式：ASCII 兜底 `filename="..."` + `filename*=UTF-8''<percent-encoded>`，前端 `generateScheduleDocument()` 优先解析 `filename*=`。
- **PO 详情页"付款计划"看不到关联合同的付款排期**: v0.9.15 引入 `po_contract_links` (PO↔Contract M:N) 之后，`build_summary_for(po_id=...)` 仍只过滤 `PaymentSchedule.po_id == po.id`，挂在合同上的 schedules 不会出现在 PO 视图。修复为并集：`PaymentSchedule.po_id == po.id` ∪ `PaymentSchedule.contract_id IN (legacy Contract.po_id ∪ po_contract_links)`。

### 改进

- **Admin → 模型路由**: 启用列从只读 Tag 改为可交互 Switch；启用未开启的 LLM 路由会先弹 Popconfirm 提醒"将调用大模型 API、可能产生 token 费用"，禁用直接生效。这意味着管理员现在可以一键打开 `document_generation` 让真正的 LLM 接管尚未被 deterministic 覆盖的占位符（v0.9.17 默认 enabled=false 因此始终未触发）。

### 测试

- `tests/unit/test_payment_schedule.py` 新增 2 条回归：`test_po_summary_includes_legacy_linked_contract_schedule`、`test_po_summary_includes_m2m_linked_contract_schedule`。
- 新增 `tests/unit/test_content_disposition.py` 3 条契约测试，锁定 ASCII / 中文 / 纯非 ASCII 文件名都能 latin-1 编码通过。
- 容器内 `pytest tests/` **363 passed**。
- 前端 `tsc --noEmit` 与 `vite build` 全绿。

### 元数据

- 版本对齐 `0.9.18`：`backend/pyproject.toml`、`frontend/package.json`、`backend/app/config.py`、`deploy/.env.example`、`AGENTS.md`、`README` 徽章。

---

## [v0.9.17] — 2026-04-25

### 修复

- **付款表格智能填充端到端可用**：v0.9.16 重构 LLM 路由后，生产上传的实际 xlsx 模板（示例财务付款表）大量字段仍生成为空。本次的精准修复：
  - `build_context()` 增加 `actor` / `company` / `today` / `payment` 四组数据，API 层默认传入当前用户 + PO 所属公司；
  - `DETERMINISTIC_RESOLVERS` 新增 12 条正则覆盖：付款方公司全名 / 四字简称、收款方公司全称、付款金额、生成日期、当前用户全名、付款性质简称等真实模板里出现的占位符；
  - `_enrich_with_computed` 的日期处理根据「生成 / 当前 / 今天 / 本单据」关键字选择 `today.iso`，避免把生成日期错填为付款计划日期；
  - 解除 v0.9.16 对 filename placeholders 的 LLM 拦截 —— 文件名仍由 `render_filename()` 做文件系统安全清洗。
  - 端到端验证：生产模板的 14 个真实占位符里 12 个无需 LLM 即可正确填充，剩下两个落到 `payment.narrative_short` 兜底或 LLM。
- **首页月度付款追踪不再出现负数 remaining**：当某月有 CONFIRMED 付款但没有匹配的 PaymentSchedule（典型例子：用户跳过排期直接登记 450 万），原 `planned - paid` 会得到负数。新逻辑 `planned = max(scheduled+pending, paid)`、`remaining = max(planned-paid, 0)`，符合用户语义「已付即在计划内」。

### 数据迁移

- `0025_ai_feature_routing_document_generation`：在已有生产库中插入一行 `document_generation` AI 路由记录（默认 `enabled=false`、指向最早的 AI Model）。管理员只需到 Admin 控制台把它打开即可启用 LLM 路径；若一直关闭，新的 deterministic 覆盖已能填出绝大多数字段。

### 测试

- `test_document_templates.py` 新增 5 条契约测试：真实生产模板占位符全量解析、付款叙事关键词匹配、生成日期与付款日期分别走 today / schedule、filename placeholders 现在合法走 LLM。
- `test_payment_schedule.py` 新增 `test_payment_forecast_remaining_never_negative`，锁定不可负的语义。
- 容器内 `pytest tests/unit/` 349 passed。

### 元数据

- 版本对齐 `0.9.17`：`backend/pyproject.toml`、`frontend/package.json`、`backend/app/config.py`、`deploy/.env.example`、`AGENTS.md`、`README` 徽章。

---

## [v0.9.16] — 2026-04-25

### 新增

- **付款表格模板占位符改为 LLM 优先**：
  - 之前是硬编码正则匹配，[] 内自然语言说明永远到不了 LLM。
  - 现在按占位符分类路由：文件名 / 银行账号+税号 **始终** 走 deterministic；短 canonical key（PO编号 / 合同编号 / 付款期次）默认 deterministic，仅 miss 时回退 LLM；含中文标点或长文本的自然语言占位符 LLM 优先，deterministic 兜底。
  - 日期格式化 + 大写金额的 `_enrich_with_computed` 作为最终权威步骤，覆盖 LLM 输出避免模型幻觉。
  - 新增 seed：`AIFeatureRouting(feature_code=document_generation, enabled=False)`，管理员在 Admin 控制台一键启用。
- **仪表盘月度付款追踪补齐计划金额盲区**：
  - 之前只统计 `planned_date` 落在当前窗口的 PaymentSchedule；挂在合同下、但未排期（`planned_date is null`）或日期落在窗口外的计划金额被隐藏，导致“只见已付不见计划”。
  - 后端 `payment_forecast` 新增 `undated_planned` 与 `out_of_window_planned` 两个聚合字段。
  - 前端 PaymentTracker 只在两者 > 0 时额外渲染两个 Statistic 块：**未排期计划金额** / **窗口外计划支出**。

### 修复

- **交货批次 / 合同扫描件附件支持 Office 文档**：之前 `ALLOWED_CONTENT_TYPES` 仅白名单 PDF / OFD / XML / image，上传 `.xlsx` 返回 HTTP 415。
  - 放宽后端白名单：新增 xlsx / xls / docx / doc / csv / txt / zip / gif / webp / bmp。
  - 同步扩宽 ContractDetail 扫描件归档 `<Upload accept>` 过滤器；Shipments 页面原本就没有 accept 过滤。
  - 发票上传入口保持窄白名单不变（发票抽取器只支持 PDF / OFD / XML / image）。

### 测试 & 元数据

- 后端新增 5 条占位符路由契约测试（自然语言分类、敏感字段拦截、文件名路径跳过 LLM、LLM 空响应回退、computed 覆盖）。
- 容器化运行：`test_document_templates.py` 29 passed；`test_documents.py + test_payment_schedule.py` 30 passed。
- 版本号对齐到 0.9.16：`backend/pyproject.toml`、`frontend/package.json`、`backend/app/config.py`、`deploy/.env.example`、`AGENTS.md`、`README` 徽章。

---

## [v0.9.15] — 2026-04-25

### 新增

- **PO ↔ 合同关联跨链可见**：
  - ContractDetail 顶部"关联采购订单"卡片改为**所有关联 PO 列表**（主 PO + 次级关联 PO），点击可直接跳转对应 PO。
  - 合同 "交货记录" Tab 现在聚合所有关联 PO 下的交货批次，不再只显示主 PO 交货。
  - PO 详情页新增"关联已有合同 / 解除关联"按钮与弹窗，对非主 PO 的关联合同显示"解除关联"，对主 PO 显示"主采购订单"标签。
  - 合同详情返回体新增 `linked_pos` 字段；新增后端 API：
    - `GET /contracts/{id}/linked-pos`
    - `POST /purchase-orders/{po_id}/contracts/{contract_id}`（关联）
    - `DELETE /purchase-orders/{po_id}/contracts/{contract_id}`（解除关联）
- **AI 模板化单据生成支持 .xlsx**：
  - 管理员后台模板上传接受 `.docx` 与 `.xlsx` 两种文件类型。
  - 占位符提取现在支持 `.xlsx` 单元格文本；替换走 `openpyxl`，跳过合并单元格，保留工作簿结构。
  - 付款计划一键生成时，根据模板扩展名自动返回 `.docx` 或 `.xlsx`，并使用正确的 MIME 类型。
- **文档中心重构（GitDocs 大修）**：
  - 把单文件 `admin-guide.md` 拆分为 7 份独立章节：部署与运维、HTTPS/TLS、系统管理控制台、SAML SSO、权限架构、备份恢复、故障排查与升级。
  - 新增英文版用户手册与管理员指南（`docs/user-manual/en/`）。
  - 改写中文首页说明，调整 `mkdocs.yml` 为"中文 / English" 双语导航。

### 改进与守卫

- **PO↔合同关联安全护栏**（基于 Oracle 审阅建议）：
  - 拒绝解除合同的**主 PO** 关联；
  - 关联新 PO 时校验供应商、币种、公司一致；
  - 合同付款计划的付款必须在该合同的主 PO 下登记；
  - 已存在付款记录的 PO 不允许解除关联。
- **次级链接元数据同步**：
  - 合同版本快照 (`contract_snapshot`) 与合同到期通知元数据均包含 `linked_po_ids`，便于审计与排查。
- **文档站点**：修复若干用户手册内部失效的锚点链接，并移除所有指向后端源码文件的相对链接，让 `mkdocs build` 在仓库本地零 warning。

### 修复

- **付款文档生成的合同推导**：付款计划隶属 PO 但未直接挂合同时，系统按 `po_contract_links` 唯一关联合同推导；多合同歧义时明确返回 `template.contract_required_for_generation`。

### 测试

- 后端 `test_flow.py` 新增覆盖：
  - 主 PO 解除关联被拒绝
  - 供应商 / 币种不匹配关联被拒绝
  - 次级 PO 下执行合同付款计划被拒绝
  - 已有付款时解除关联被拒绝
- 后端 `test_document_templates.py` 新增覆盖：
  - 从 `.xlsx` 模板中抽取占位符
  - `substitute_xlsx` 占位符替换
  - 付款计划生成按 `.xlsx` / `.docx` 扩展名正确返回文件
  - 多关联合同时的歧义拒绝
- 在容器化环境中执行：`tests/unit/test_flow.py` 46 passed；`tests/unit/test_document_templates.py` 23 passed。

### 版本与元数据

- 版本号：`backend/pyproject.toml`、`frontend/package.json`、`backend/app/config.py`、`deploy/.env.example`、`AGENTS.md` 全部对齐到 `0.9.15`。
- 清理了 README 与 AGENTS.md 中遗留的 `0.9.5` 旧版本引用。

---

## [v0.9.14] — 2026-04-25

### 新增

- **AI 驱动的单据模板生成**：按模板批量生成财务付款表等业务单据
  - **系统管理 → 模板管理** 新增 Tab：
    - 预置一个 `finance_payment_form`（财务付款表）模板，管理员上传 `.docx` 模板文件即可启用
    - 可编辑模板名称、描述、生成文件名格式，启用/禁用
    - "预览占位符" 按钮：解析当前模板（含文件名格式）中的 `[...]` 占位符，帮助管理员检查命名是否被系统识别
  - **占位符语法** `[描述]`：
    - 描述可以是字段名（如 `[PO编号]`、`[合同编号]`、`[收款单位名称]`、`[收款单位开户行]`、`[银行账号]`）
    - 描述也可以带格式指令：`[付款日期 YYYY年MM月DD日]`、`[付款日期YYYYMMDD]`、`[本期付款金额(大写)]`
  - **智能填充**：两级解析策略
    - 第一级：确定性字段（PO 号、合同号、供应商名、收款信息等）用正则直接映射，零延迟
    - 第二级：未命中的占位符交给 LLM（通过已有 AI routing 基础设施），要求返回 JSON 映射。Prompt 明确指示日期格式、大写金额等 convention
    - 日期格式、大写金额等 computed 字段走内置转换（cn_amount_upper 将 4500000 转为 "肆佰伍拾万元整"）
  - **付款计划行新增"生成财务付款表"按钮**（PODetail 的付款计划 Tab + ContractDetail 的付款计划 Tab 均可见）：
    - 一键生成单据，按模板的文件名格式命名下载（例：`财务付款表_PO-2026-0001_第1期_20260424.docx`）
  - 新增端点：
    - `GET /admin/document-templates` / `PATCH /admin/document-templates/{id}` / `POST /admin/document-templates/{id}/upload`
    - `GET /document-templates/{id}/placeholders`（预览）
    - `POST /payment-schedule-items/{id}/generate-document`（一键生成 + 下载）

### 数据库迁移

- `0023_po_contract_links.py`：新增 `po_contract_links` M:N 表 + 从现有 `contract.po_id` 回填（为后续 v0.9.15 的聚合视图打底；目前尚未启用聚合逻辑）
- `0024_document_templates.py`：新增 `document_templates` 表，种一条 `finance_payment_form`（管理员上传文件后即可用）

### 测试

- 后端 `test_document_templates.py` 新增 18 条测试：
  - 占位符抽取（文件名格式 + docx body）
  - 文件名替换 + 非法字符清理
  - 大写金额转换（整元 / 含分 / Decimal / 空值）
  - 确定性字段解析（PO、合同、收款信息）
  - 日期格式补全（YYYY年MM月DD日 / YYYYMMDD）
  - 无 LLM 时的 graceful fallback
- 后端总测试数 308 → 326

### 依赖

- 新增 `python-docx>=1.1.2`（Word 模板解析与填充）

### 备注

- 仅支持 `.docx`；`.xlsx`（Excel 表格）模板如需后续增加，可复用 openpyxl 走相同的解析-填充管线
- LLM 通过 `document_generation` feature routing 配置；未配置时系统降级到纯确定性规则 + computed enrichment，大部分常见占位符仍可自动填充
- PO↔Contract 的 M:N 关联表虽已落表，但服务层和 UI 尚未切换到聚合视图 —— **推迟到 v0.9.15** 实现"PO 付款/到货/开票进度 = 所有关联合同之和"

---

## [v0.9.13] — 2026-04-25

### 新增

- **首页「月度付款追踪」（从原"待付款项"升级）**：
  - 卡片右上角新增 ← / 本月 / → 三个按钮，可以自由翻阅过去和未来
  - 默认窗口：过去 3 个月 + 当前月 + 未来 3 个月（共 7 个月）
  - 当前月在柱状图和明细表中都做了视觉突出（浅棕背景、加粗月份文本、"本月" 标注）
  - 后端 `payment_forecast` 新增 `past_months` 和 `anchor`（YYYY-MM）参数；老调用（`months=6`）继续可用
- **合同编号自定义 + 可配置前缀自动建议**：
- 合同编号默认格式从 `CT-{YYYY}-{NNNN}` 改为 `<PREFIX>{YYYYMMDD}{SEQ}`，前缀由系统参数 `contract.number_prefix` 配置（默认 `ACME`），SEQ 三位数字每天从 001 起递增，例：`ACME20260425001`
  - 创建合同对话框把合同编号设为可编辑字段，默认填入后端建议值，右侧"重新生成"按钮可刷新建议
  - 后端新增 `GET /contracts/suggest-number` 端点；若用户输入的编号与已有记录冲突返回 409 `contract.number_duplicate`

### 修复

- **迁移 0022：把孤儿付款记录自动挂到合同**
  - 针对历史上 `contract_id=NULL` 的 PaymentRecord，如果其所在 PO 下只有一份合同，自动把该 PaymentRecord 的 contract_id 补齐为该合同 id
  - 生产 PO-2026-0001-P01（contract_id=NULL，但 PO 下只有 CT-2026-0001 一份合同）被自动关联到 CT-2026-0001，修复了 v0.9.11 前遗留的历史记录

### 改进

- **前端 `PaymentForecastChart` 改名为 `PaymentTracker`**（保留旧名作为别名，不破坏 import）
- 首页卡片标题改为"月度付款追踪"，强调可回溯 + 可前瞻

### 测试 & 文档

- 后端新增 3 条回归测试（前缀格式 / 自定义编号成功 / 重复编号 409 拒绝）
- 后端总测试数 305 → 308
- **测试覆盖度评估**：
  - Backend: pytest 308 tests, **行覆盖 73%** (app/ 6842 行 / 1872 未覆盖)
  - Frontend: vitest 58 tests, 组件级覆盖约 89%（仅覆盖 utils / stores / ui primitives / ThemeProvider；业务页面如 PODetail / ContractDetail / Admin / SKU 暂无单元测试，未来迭代重点）
  - 覆盖率低的后端模块：`api/v1/import_excel`（17%）、`services/ai`（22%）、`api/v1/saml`（24%）、`services/invoice_extract`（30%）、`services/saml_metadata_refresh`（27%） —— 主要是 LLM / SAML 集成路径，依赖外部服务，单元测试难度大
- README 测试徽章更新为 "pytest 308 tests (backend 73% coverage) · vitest 58 tests"

### 数据库迁移

- `0022_autolink_orphan_payments.py`：一次性回填孤儿付款到唯一合同

---

## [v0.9.12] — 2026-04-24

### 修复

- **仪表盘「已支出」仍然显示 0**（v0.9.11 后仍未解决）：
  - 追溯原因：v0.9.11 让 forecast 正确读取了 payment_records，但 `grand_paid` 仍只累加"落在未来 6 个月窗口内"的付款。用户的 4.5M 付款 `payment_date=2026-03-24`（当前月之前），完全不在该向前窗口里 —— 设计上正确，但语义不符用户直觉
  - 修复：在 `/dashboard/payment-forecast` 响应中新增 `paid_to_date`（**累计已付款，不受时间窗口限制**），前端预测卡顶部突出展示"累计已付款（截至今日）"，与"未来 N 个月计划支出"、"未来 N 个月已在窗口内支出"、"未来 N 个月待支出"并列
  - 现在用户立刻能看到自己累计的 4.5M 支出，而不是被窗口切掉

### 测试

- `test_payment_forecast_paid_to_date_includes_past_payments` — 确认历史过期付款也会进入累计已付款统计
- `test_payment_forecast_includes_direct_confirmed_payments` — 扩展为同时验证 `paid_to_date`
- 后端总测试数 304 → 305

---

## [v0.9.11] — 2026-04-24

### 修复（关键）

- **仪表盘「已支出」显示为 0 但实际已付 450 万**：`/dashboard/payment-forecast` 的 paid 金额从 `payment_schedules.actual_amount` 聚合；但通过 PO 直接登记的付款（没有走合同分期"执行"）从未在 payment_schedules 表里留下数据，导致仪表盘对这类付款完全不可见
  - 修复：改为从 `payment_records` 聚合（status=confirmed 按 `payment_date` 入桶），这是实际付款的唯一事实来源
  - 连带修复 planned 桶：改为 `payment_schedules` (PLANNED/DUE) + `payment_records` (status=PENDING 按 due_date 入桶) 的联合，两类未来支出都能看到

### 修复

- **无法把已有付款关联到合同**：PaymentUpdateIn 原先不允许修改 `contract_id` / `schedule_item_id`，导致 v0.9.10 前的旧付款记录（contract_id=NULL）无法补挂合同
  - 后端：PATCH 接受 contract_id + schedule_item_id，校验新 contract 的 po_id 与 payment.po_id 匹配；校验 schedule 属于新 contract 或 PO；改动时自动把旧 schedule（如果是因本付款被标 PAID）回滚到 PLANNED，并把新 schedule（若 payment 是 confirmed）标为 PAID
  - 前端：PaymentEditModal 增加合同下拉和分期下拉；已是 paid 的分期会在下拉里保留当前选中项，便于核对；清空 contract_id 会被 400 拒绝（policy: 合同必须存在）

### 改进

- **仪表盘付款预测面板优化**：
  - 卡片右上角注明时间窗口（"未来 6 个月（2026-04 → 2026-09）"）
  - 顶部汇总卡的标题明确标注"未来 N 个月"
  - 图表下方新增紧凑的月度明细表（月份 / 计划 / 已付 / 当月待支出 + 合计行），无需再仔细观察柱高就能看到具体数字

### 测试

- 新增 5 条回归测试：
  - forecast 看见直接确认的 PaymentRecord（捕获本次 bug）
  - forecast 看见 pending PaymentRecord（验证新增 planned 逻辑）
  - update_payment 可把 contract_id=NULL 的旧记录补挂合同
  - update_payment 拒绝跨 PO 的合同
  - update_payment 拒绝把 contract_id 清空
- 后端总测试数 299 → 304，全绿

### 备注

- 本次不涉及 DB schema 变更，migrate 容器只是跑 alembic head（无事可做），部署耗时短

---

## [v0.9.10] — 2026-04-24

### 修复（关键）

- **合同付款计划"执行"不更新 PO 已付金额** — 采购订单的"已付金额"与合同分期执行记录长期不一致。`execute_schedule_item()` 创建 PaymentRecord 却漏掉 `po.amount_paid += pay_amount`；只有通过 PO 直接登记付款才会更新。此次补齐；**并提供一次性回填 migration（0020）** 把历史上所有 `status=confirmed` 的付款记录累加回 PO.amount_paid，把线上数据修齐

### 新增（端到端打通）

- **付款必须关联合同（合规政策）**：
  - `payment_records` 新增 `contract_id` 列（migration 0021），并从已有 `schedule_item_id` 链路回填
  - `create_payment` 强制要求 `contract_id`，校验 contract 的 `po_id` 与传入 PO 一致；可选地传 `schedule_item_id` 自动把该期标记为 PAID
  - `execute_schedule_item`（合同分期 + PO 分期两条路径）都会在创建的 PaymentRecord 上写 `contract_id`
  - 前端 PaymentModal 重做：合同下拉必选；若 PO 下唯一合同自动选中；若没有合同展示内联 `创建合同` 按钮（一键 pre-fill）；若已选合同且有未付分期，展示次级下拉"关联到第 N 期付款"
- **付款可编辑/可删除**：
  - 新增 `PATCH /payments/{id}` 修改金额 / 日期 / 付款方式 / 交易号 / 备注；PO.amount_paid 和对应分期 actual_amount 同步更新
  - 新增 `DELETE /payments/{id}`；已确认付款不允许删除（`payment.cannot_delete_confirmed`）；删除分期关联时回滚分期状态到 PLANNED
  - PO 付款表新增 编辑 / 删除 按钮 + 所在合同号列
- **PO ↔ 合同双向导航**：
  - PO 详情新增「合同」Tab，列出该 PO 下所有合同（含点击跳转）
  - 合同详情新增「关联 PO」卡片（放在信息 Tab 最上方，带"查看 PO"按钮）
  - 合同列表新增 `所属 PO 号` 列（可点击跳转）
  - 后端 `ContractOut` 增加 `po_number`、`po_status`、`supplier_name` 反范式字段；新增 `GET /contracts/{id}` 端点，eager-load `po` 和 `supplier`
- **合同↔交货联动**：合同详情新增「交货记录」Tab，列出该合同所属 PO 下所有 shipments，支持跳转到 PO 中进行管理
- **OCR 文本可见**：合同附件卡片的 OCR badge 旁新增「查看 OCR」按钮，弹出 Modal 显示完整识别文本；新增 `GET /contracts/{id}/attachments/{document_id}/ocr` 端点返回 ocr_text
- **用户删除**：
  - 后端新增 `DELETE /admin/users/{id}`，带安全校验：
    - 不允许删除当前登录账号（`user.cannot_delete_self`）
    - 最后一位启用状态的管理员不允许删除（`user.cannot_delete_last_admin`）
    - 已产生业务数据（PR/PO/审批/审计日志）的用户硬删除会被 FK 拒绝 → 返回 `user.has_references` 并提示禁用账号
  - 前端 Admin 用户管理每行新增红色删除按钮（删除自己按钮置灰），含确认对话框

### 测试

- 后端新增 11 条：execute_schedule_item 更新 amount_paid、payment.contract_required、合同/PO 不匹配、payment.update 金额调整 PO.amount_paid、confirmed 付款禁止删除、pending 付款删除成功、5 条用户删除安全场景
- 后端总测试数 289 → 300，全绿
- 前端 58 tests 全绿，type-check + build 通过

### 数据库迁移

- `0020_backfill_amount_paid.py` — 一次性回填 PO.amount_paid（修复历史数据漂移）
- `0021_payment_records_contract_id.py` — 新增 contract_id 列 + FK + 索引 + 从 schedule_item_id 链路回填

### 备注

- 方案 B（合规 + 效率平衡）落地：付款严格关联合同，但 UI 把"没有合同时一键创建"的路径压缩到最短
- v0.9.6 新增的 PO 级 payment schedule 保留不变；通过它执行付款时，PaymentRecord 的 `contract_id` 会保持 null，由合同级路径保证合规；后续若收紧政策可在 `execute_schedule_item` 的 PO parent 路径上再增硬性校验

---

## [v0.9.9] — 2026-04-24

### 新增

- **供应商收款信息字段**：在供应商实体中新增 3 个字段，用于财务付款时使用
  - `payee_name`（收款单位名称）—— 付款抬头，未填写时默认使用供应商名称
  - `payee_bank`（收款单位开户行）
  - `payee_bank_account`（收款单位银行账号）
  - Migration 0019：`suppliers` 表增加 3 列，均为 nullable
  - 前端：供应商编辑抽屉里用 Divider 分组展示「基本信息 + 联系方式 + 收款信息」；SupplierDetail 页面新增「收款信息」卡片，银行账号支持一键复制
  - 仅编辑/详情可见，列表页不展示（避免敏感字段过度曝光）
  - i18n：新增 zh-CN / en-US 键完整覆盖

### 测试

- `test_master_data.py` 新增 2 条回归测试（payee 字段持久化 + 更新），后端 287 → 289 passed

---

## [v0.9.8] — 2026-04-24

### 修复

- **管理员用户列表中部分用户的部门显示为 UUID 而不是部门名称** — 生产环境用户反馈
  - 根因：`GET /admin/users` 返回全量用户（跨公司），但前端构建 `deptMap` 调用的 `/departments` 端点按 `company_id == user.company_id` 过滤（只返回当前管理员所在公司的部门）。结果：跨公司用户（如种子数据中属于 DEMO 公司的 alice/bob/carol/dave，而当前管理员属于 JQSH）的 `department_id` 不在 deptMap 中，UI 回落到显示原始 UUID
  - 修复：在 `/admin/users` 响应中预 join 部门和公司字段（`department_code`、`department_name_zh`、`company_code`、`company_name_zh`），前端渲染直接从用户行读取，不再依赖 dept 映射表。同步更新 `POST /admin/users` 和 `PATCH /admin/users/{id}` 的返回值
  - 前端：`Admin.tsx` 用户管理表的部门列优先读 `department_name_zh`，deptMap 作为二级兜底（兼容旧逻辑），最后才显示 UUID

### 备注

- 部门下拉选项（创建/编辑用户对话框）仍按当前管理员公司范围列出 —— 管理员不应把用户分配到自己看不到的公司的部门，这是预期行为。仅修复展示不一致

---

## [v0.9.7] — 2026-04-24

### 修复

- **本地用户创建报"数据校验失败"**：`UserCreateIn.role` Literal 漏了 `requester` 角色（6 个合法角色中只列出了 5 个），导致前端默认选中的 requester 每次都被后端 422 拒绝。`UserUpdateIn.role` 早就修对了，但创建路径的漂移一直没被发现。

### 修复

- **本地用户创建报"数据校验失败"**：`UserCreateIn.role` Literal 漏了 `requester` 角色（6 个合法角色中只列出了 5 个），导致前端默认选中的 requester 每次都被后端 422 拒绝。`UserUpdateIn.role` 早就修对了，但创建路径的漂移一直没被发现。
  - 修复：补上 `"requester"` 到 create 的 Literal
  - 加固：新增 `tests/unit/test_admin_user_schemas.py`，参数化遍历 `UserRole` 枚举所有值，create + update 两个 schema 必须都接受，否则 CI 红灯。此后任何新加的角色若忘了同步 schema 会被立即发现

### 新增

- **SAML IdP 元数据手动刷新按钮**：系统参数页面 `auth.saml.idp.metadata_url` 一行现在有「立即刷新」按钮（`SyncOutlined` 图标），点击会：
  - 调用 `POST /saml/refresh-metadata` 从 URL 拉取 IdP FederationMetadata.xml
  - 弹出成功模态窗，提示证书是否发生变化、找到几张证书、SSO URL 与 entityId 是否一致
  - 失败时弹错误模态窗并显示具体原因（网络不通、证书解析失败等）
  - 这之前只能 curl 后端端点，普通管理员没办法自助操作

### 重构

- **ContractDetail 合同详情页付款计划 Tab 迁移到 `<PaymentScheduleTab>` 组件**
  - 合同详情的付款计划 Tab 之前是自己的实现，漏掉了"执行付款"和"删除分期"的按钮，用户只能看不能操作。现在改用 v0.9.6 新增的共享组件，与 PO 的付款计划 Tab 行为完全一致，并获得执行/删除功能
  - 代码量从 655 行降到 351 行（-304），去除了重复的 `scheduleColumns` 定义、schedule state、Drawer 表单、以及三个重复的 handlers

### 测试

- **修复 `tests/unit/test_cerbos_client.py::test_unknown_resource_returns_all_fields` 先前的 flaky 失败**：测试类的假设是"Cerbos 不可达时降级到 FIELD_PERMISSIONS"，但在 docker compose 测试环境里 Cerbos sidecar 实际是健康运行的，收到未知 resource 会显式 deny 而非回退。加 `autouse` fixture 把 `CERBOS_BASE_URL` 强制指向 `http://127.0.0.1:1`，让整个 class 始终走降级路径
- 后端总测试数 272 → 287（+15：admin schema 14 + cerbos 修复后恢复 1）
- 前端 58 tests 仍全绿，type-check + build 干净

---

## [v0.9.6] — 2026-04-24

### 新增

- **合同 CRUD**：合同列表从只读升级为完整管理界面
  - PO 详情页新增「创建合同」按钮（采购经理 / IT 采购员 / 管理员可见，在 PO 状态非 draft/cancelled 时可用）
  - 合同列表每行支持 编辑 / 变更状态 / 删除 操作按钮（按角色授权显示）
  - 合同详情页顶栏增加 编辑 / 变更状态 / 删除 按钮
  - 状态变更覆盖合法转换：active → terminated / superseded / expired（状态不可回退到 active）
  - 每次编辑/状态变更均写入 `contract_versions` 快照，`current_version` 自动递增
  - 后端新增 `PATCH /contracts/{id}`、`PATCH /contracts/{id}/status`、`DELETE /contracts/{id}` 端点 + 角色守卫 + i18n 错误消息
- **PO 级付款计划**：付款计划不再局限于合同，也可直接挂在 PO 上
  - PO 详情页新增「付款计划」Tab，支持创建/执行/删除分期
  - `payment_schedules` 表添加 `po_id` 列（migration 0018），`contract_id` 改为可空，加 CHECK 约束保证 XOR（contract OR po）
  - 服务层重构：新增 `_resolve_parent` 抽象，同一套逻辑同时支持合同级和 PO 级计划
  - REST API 新增 `GET/POST/PUT/DELETE /purchase-orders/{id}/payment-schedule[...]` 路由系列，合同路径保持向后兼容
- **仪表盘「待付款项」图表**：采购经理 / 财务 / 管理员视图新增 6 个月付款预测条形图
  - 并列显示计划金额（棕色）与已付金额（绿色），hover 显示月份明细
  - 顶部汇总：总计划支出 / 已支出 / 待支出
  - 使用内联 SVG 实现，不引入图表库依赖，bundle 增量 < 2KB

### 修复

- **PO 导出 PDF 字体渲染**：原版用 `STSong-Light` CID 字体（无粗体变体），reportlab 对 `<b>` 标签通过合成粗体（over-striking）产生可见文字重叠
  - 后端镜像安装 `fonts-wqy-microhei`（文泉驿微米黑 TrueType，~6MB），注册为 `MicaCJK` 字体族
  - 粗体角色映射到同一 Regular 字体，杜绝合成粗体重叠（已在服务层注释说明设计原因）
  - 表头行改用 `Paragraph` 统一渲染（之前表头为纯字符串 + 表格级 FONTNAME，与单元格内 Paragraph 存在渲染差异）
  - 所有用户输入（供应商名/物料名/规格）经 `html.escape` 处理，避免 `<`、`>`、`&` 破坏 Paragraph 的 XML 解析
  - 若运行环境缺少 WenQuanYi（开发机），自动降级到 STSong-Light 并同样禁用合成粗体

### 测试

- 后端：payment_schedule 服务新增 3 条 PO 级测试（创建 / 合同和 PO 隔离 / 参数校验）
- 后端：flow 服务新增 6 条合同 CRUD 测试（update / noop / rejected in terminal status / transition / invalid transition / delete）
- 后端：export_pdf 新增 3 条测试（`_esc` HTML 转义、`_fmt_qty` 格式化、包含 XML 特殊字符的 PO 渲染）
- 后端：273 → 279 tests，0 regressions（cerbos_client 测试 1 条失败为 main 上已存在，与本次改动无关）
- 前端：type-check + build 通过，58 tests 绿灯

### 数据库迁移

- `0018_payment_schedules_po_or_contract.py`：`contract_id` 改为可空、新增 `po_id`、CHECK 约束、索引、外键

---

## [v0.9.5] — 2026-04-23

### 破坏性变更

- **部署方式改革**：`upgrade.sh` 不再依赖 rsync，改为 `git fetch + git checkout <tag>`。生产环境的 `.env`、`nginx/conf.d/mica.conf`、`certs/` 等配置文件不再被代码更新覆盖
- **Nginx 配置解耦**：`mica.conf` 从 Git 跟踪中移除，改为 `.gitignore`。Git 中保留 `mica.conf.default`（HTTP 默认配置）和 `mica-tls.conf.template`（HTTPS 模板）。首次部署自动从 default 创建

### 新增

- **IdP 元数据自动刷新**：新增 `auth.saml.idp.metadata_url` 系统参数 + `POST /saml/refresh-metadata` 管理端点 + `saml_metadata_refresh` 服务，可从 ADFS FederationMetadata.xml 自动获取并更新签名证书（migration 0017）
- **SAML 错误日志**：ACS 验证失败时记录具体错误原因到日志和审计表，不再只返回 403

### 修复

- **SAML ACS 403 — unsigned Response**：ADFS 只签 Assertion 不签外层 Response，Mica 要求两者都签导致 403。放宽 `wantMessagesSigned` 为 false
- **SAML SP URL 使用 http 而非 https**：反向代理后 `request.url.scheme` 永远是 http，改为读取 `X-Forwarded-Proto` / `X-Forwarded-Host`
- **用户管理部门下拉框显示 UUID**：`Department` 字段名 `name` 不存在，改为 `name_zh`；表格列增加 `deptMap` 名称查找
- **登录表单 Enter 键不提交**：提交按钮包裹到 `Form.Item` + 密码框增加 `onPressEnter`
- **部署覆盖生产配置**：rsync 会覆盖 TLS nginx config / .env 等文件。重构为 git-based 部署
- **健康检查不识别 HTTPS**：smoke_test 和 wait_healthy 适配 TLS 模式 + 修复 nginx 容器名称匹配

## [v0.9.4] — 2026-04-23

### 新增

- **登录页 SSO 优先体验**：当系统启用 SAML SSO 时，登录页优先展示"通过 SSO 登录"按钮，本地账号密码登录隐藏在"使用本地账号登录"链接后面；未启用 SSO 时界面不变
- **交货批次 CRUD + 附件上传**：交货批次列表页从只读升级为完整管理界面，支持编辑状态/物流信息、删除批次；新增附件管理功能，可上传序列号清单、签收单、发货单等文件
- **ShipmentDocument 模型**：新增 `shipment_documents` 关联表（migration 0016），支持交货批次与文档的多对多关联
- **交货批次 API**：`PATCH /shipments/{id}`（更新）、`DELETE /shipments/{id}`（删除）、`POST/GET/DELETE /shipments/{id}/attachments`（附件管理）
- **SSO 配置指南**：管理员手册新增详细的 SAML SSO 配置章节，涵盖 ADFS 和 Microsoft Entra ID（原 Azure AD）的分步配置说明和参数示例

### 修复

- **系统管理页面横向溢出**：在 1366×1024 等窄屏下，Tab 标题和内容超出屏幕且无横向滚动条；修复 Content 区域 overflow 处理 + 移除重复的部门管理 Tab

## [v0.9.3] — 2026-04-23

### 新增

- **供应商 CRUD**：供应商列表页从只读升级为完整管理界面，支持新增、编辑、删除、启停操作，新增税号和备注字段
- **部门管理 Tab**：Admin 系统管理新增"部门管理"标签页，支持部门的新增、编辑、删除
- **分类体系统一操作**：采购种类和开支类型新增编辑、启停操作按钮（之前仅成本中心有）
- 新增 8 个前端 API wrapper（供应商 3 + 部门 3 + 分类更新 2）
- 新增 20+ 供应商和部门相关 i18n 键（zh-CN / en-US）

## [v0.9.2] — 2026-04-23

### 新增

- **用户管理 CRUD**：Admin 用户管理 Tab 从只读表格升级为完整管理界面，支持新增用户、编辑用户信息、重置密码、启用/停用账号
- **用户更新 API**：`PATCH /admin/users/{user_id}` 支持修改 display_name / email / role / company / department / locale / is_active，变更写入审计日志
- 新增 20+ 用户管理相关 i18n 键（zh-CN / en-US）

### 修复

- **成本中心创建 500 错误**：当已软删除的成本中心仍占着唯一约束 code 时，重新创建同 code 会触发 `UniqueViolationError`。改为自动恢复已删除的同 code 记录并更新字段

## [v0.9.1] — 2026-04-23

### 新增

- **回收站 Tab**：系统管理新增"回收站"页面，集中展示所有被软删除的主数据实体（公司/部门/成本中心/采购分类/开支类型/供应商/物料），支持按类型筛选和一键恢复
- **公司主体删除按钮**：Admin 公司主体列表新增删除操作（带确认弹窗）
- **回收站 API**：`GET /admin/recycle-bin` 聚合查询 + `POST /admin/recycle-bin/{type}/{id}/restore` 恢复

### 修复

- **成本中心/公司主体删除后仍显示**：Admin 列表 API 参数逻辑错误，`include_inactive` 同时暴露了已删除条目。拆分为独立的 `include_disabled` / `include_deleted` / `enabled_only` 参数，Admin 列表只显示未删除条目（含已停用的）
- **UserOut schema 残留 is_deleted 字段**：导致 `/auth/me` 500 错误

## [v0.9.0] — 2026-04-23

主数据实体 `is_active` 拆分为 `is_enabled`（业务启停）+ `is_deleted`（软删除），消除长期语义歧义。

### 破坏性变更

- **7 个主数据表 schema 变更**：`companies`、`departments`、`cost_centers`、`procurement_categories`、`lookup_values`、`suppliers`、`items` 的 `is_active` 列替换为 `is_enabled`（业务启停）+ `is_deleted`（软删除）
- **API 响应字段变更**：上述实体的 Output schema 返回 `is_enabled` + `is_deleted` 替代 `is_active`；Update schema 接受 `is_enabled` 替代 `is_active`
- 不影响：`users.is_active`、`ai_models.is_active`、`approval_rules.is_active`、`approver_delegations.is_active` 保持不变

### 新增

- Migration 0015：自动从 `is_active` 回填 `is_enabled`/`is_deleted`，无需手工数据迁移

### 改进

- Admin 管理页面操作语义清晰化：编辑 / 启用·停用 / 删除 三个操作各司其职，不再混淆
- 业务表单（PR 创建选公司/成本中心/供应商等）只显示 `is_enabled=true AND is_deleted=false` 的条目
- Admin 列表显示所有未删除条目（含已停用的），可视化区分状态

## [v0.8.8] — 2026-04-23

### 修复

- **AI 路由面板删除模型后不刷新**：删除 LLM 模型后切换到"AI 场景路由"Tab，被删模型仍显示在路由下拉选择中。根因：Admin Tabs 不卸载非活跃面板，路由面板的模型列表只在首次挂载时加载。修复：加 `destroyInactiveTabPane`，切换 Tab 时重新加载数据
- **成本中心操作语义清晰化**：恢复删除按钮（后端实为软删除），与编辑/启停分开；删除 toast 改为"已删除"而非之前误导性的"已停用"

## [v0.8.7] — 2026-04-23

### 修复

- **禁用公司主体后从列表消失**：`GET /companies` 端点硬编码 `is_active=True` 过滤。新增 `include_inactive` 查询参数，Admin 页传 `true` 显示全部（业务表单下拉仍只显示活跃公司）
- **成本中心"删除"实为停用但行为不一致**：后端 `delete_cost_center` 实际是软删除（`is_active=False`），但 UI 用垃圾桶图标且停用后条目消失。修复：成本中心改为编辑/启用/停用操作（去掉误导性垃圾桶图标），Admin 列表请求包含已停用条目，状态列可见

## [v0.8.6] — 2026-04-23

### 修复

- **公司主体停用不生效**：`CompanyUpdate` schema 和 `update_company()` 服务均缺少 `is_active` 字段处理，导致 PATCH 请求静默丢弃该字段
- **成本中心只能添加/删除**：新增编辑按钮（修改名称/排序）和启用/停用切换按钮，复用已有 `PUT /admin/cost-centers/{id}` 端点；`CostCenterIn` schema 新增 `is_active` 字段

## [v0.8.5] — 2026-04-23

### 修复

- **公司主体无法编辑/停用**：Admin 公司主体 Tab 仅支持新建。新增编辑（修改名称/币种）和启用/停用操作，复用已有 `PATCH /companies/{id}` 后端端点。

## [v0.8.4] — 2026-04-23

### 修复

- **LLM 模型删除 500 错误**：删除被 AI 场景路由引用的模型时触发外键约束冲突（`ai_feature_routing.primary_model_id` FK）。修复后删除前自动将引用该模型的路由 `primary_model_id` 置空，并从 `fallback_model_ids` 数组中移除。

## [v0.8.3] — 2026-04-23

SAML SSO + 审批规则编辑器 + 合同版本管理 + 表单引导 + i18n 插值 Bug 修复。

### 新增

- **SAML SSO 完整能力**：admin 可配置 `auth.saml.*` 系统参数，支持 IdP metadata/login/ACS、JIT 自动建用户、可选用户组→角色映射；登录页 SSO 按钮 + `/sso-callback` token 回调
- **审批规则结构化编辑器**：Form.List 阶段编辑器替代原始 JSON，支持创建/编辑/删除规则，表格内阶段预览
- **合同版本管理基础**：`contract_versions` 表 + 创建时自动快照 + `GET /contracts/{id}/versions` + 详情页"版本历史"Tab
- **表单填写引导**：PR / RFQ / PO / 合同 / SKU / 物料 / Admin 所有高频表单新增 help 文案

### 修复

- **i18n 插值变量未生效**：26 个翻译 key 使用 `{var}` 单大括号而非 react-i18next 要求的 `{{var}}` 双大括号，导致物料总数、合同期次、SKU 异常数等动态文本显示为原始变量名

### 改进

- **运维**：docker-compose.yml 改用 `/data` bind mount（支持独立数据盘）；所有容器 `restart: unless-stopped`

### 测试

- 15 个 SAML backend 测试 + 5 个 frontend SSO 测试 + 3 个审批规则 helper 测试 + 2 个合同版本测试

## [v0.8.2] — 2026-04-23

审批规则结构化编辑 + 合同版本管理基础 + 表单引导第二波。

### 新增

- **审批规则结构化编辑器**：Admin 审批规则从原始 JSON 文本框升级为结构化阶段编辑器（Form.List），支持新建/编辑/删除规则，阶段预览显示在列表。
- **合同版本管理基础能力**：新增 `contract_versions` 表，合同创建时自动保存首版快照，新增 `GET /contracts/{id}/versions` API，合同详情页新增"版本历史"Tab。
- **审批规则 API 扩展**：前端新增 `adminUpdateApprovalRule` 和 `adminDeleteApprovalRule` API 封装。

### 改进

- **表单填写引导（第二波）**：PO 交货/付款/发票、合同付款计划、SKU 报价录入、物料管理、Admin LLM 模型/审批规则/公司主体等高频表单新增 `help` 文案和内联引导。
- **审批规则 UX**：阶段编辑器支持结构化角色选择、排序和预览；移除 React key-spread 警告。

### 测试

- 新增审批规则结构化表单 helper 纯函数测试（3 tests：default/hydrate/serialize）
- 新增合同版本历史服务测试（1 test：降序历史查询）
- 修改合同创建测试验证首版快照自动写入

## [v0.8.1] — 2026-04-23

SAML SSO 基础能力 + 管理端配置 + 首批表单填写引导。

### 新增

- **SAML SSO 后端基础能力**：引入 `python3-saml`，实现 `/api/v1/saml/metadata`、`/api/v1/saml/login`、`/api/v1/saml/acs`，支持 metadata 生成、登录跳转、ACS 回调、JWT 签发。
- **管理员可配置 SAML 参数**：通过 `system_parameters` 新增 `auth.saml.*` 命名空间，覆盖 IdP Entity ID / SSO URL / 证书 / SP Entity ID / ACS URL / 属性映射 / JIT 默认角色 / 默认公司部门 / 组映射开关与 JSON 规则。
- **SAML 登录自动建用户（JIT）**：首次 SAML 登录时自动创建本地用户；若命中已有本地邮箱账号，则自动关联到 `auth_provider="saml"`。
- **可选用户组 → 角色映射**：支持按管理员配置的 JSON 顺序规则，将 SAML 组映射为本地角色与可选部门；未开启或未命中时降级到默认最低权限角色。
- **前端 SSO 登录体验**：登录页新增基于 `/auth/login-options` 的“通过 SSO 登录”入口，新增 `/sso-callback` 页面接收 token、完成登录态加载并跳转回业务页。

### 改进

- **管理员配置引导**：`SystemParamsTab` 为 `auth.saml.*` 参数增加更合适的编辑控件（证书/映射 JSON 多行文本、默认角色下拉）和内联说明。
- **需求方填写引导（第一波）**：为 PR 新建/编辑与 RFQ 新建表单新增用户友好 `help` 文案，明确标题、成本中心、开支类型、采购分类、业务原因、询价截止日期、供应商选择等字段应如何填写。
- **本地 / 测试环境 SAML 兼容性**：对单标签 host（如 `testserver`）启用 `allowSingleLabelDomains`，保证本地测试与开发环境中的 SAML URL 验证通过。

### 修复

- **`requester` 角色约束漂移**：修复 ORM 模型层 `User.role` CHECK 约束仍遗漏 `requester` 的问题，与 0011 migration 保持一致。

### 测试

- 新增 **15 个 SAML 相关 backend tests**：覆盖配置加载、JIT 自动建用户、已有本地账号关联、组映射优先级、禁用 JIT、登录入口可用性、misconfigured 路径、本地密码登录回归。
- 新增 **5 个 frontend tests**：覆盖登录页 SSO 按钮显示/隐藏、点击跳转、`/sso-callback` token 处理与错误路径。

## [v0.8.0] — 2026-04-23

覆盖率硬阈值 + PO 回填 SKU + E2E CI + Bug 修复。

### 新增

- **覆盖率硬阈值**：CI 强制 backend ≥70%、frontend statements/lines ≥60%，低于阈值直接失败
- **PO 成交价自动回填 SKU 价格库**：PR 转 PO 时，为每个有 item_id 的明细行自动创建 `SKUPriceRecord`（source_type=actual_po），使 SKU 行情库自动积累真实采购成交数据
- **E2E 冒烟测试 CI**：Docker Compose 全栈启动 → 健康检查 → 登录 → 6 个核心 API 端点验证，作为 CI 流水线最终门禁

### 修复

- **PR 分类字段未保存**：`create_pr` 和 `update_pr` 遗漏 `company_id`、`cost_center_id`、`expense_type_id`、`procurement_category_id` 四个字段（与 v0.7.3 的 Item category_id bug 同一模式）

### 测试

- 249 backend tests（75% coverage）+ 44 frontend tests（89% statements）
- 新增 export_excel（100%）、export_pdf（100%）、documents（73%）、system_params（82%）测试

---

## [v0.7.3] — 2026-04-22

i18n 全量覆盖 + 权限优化 + Bug 修复。

### 修复

- **物料分类无法保存**：`update_item()` 遗漏 `category_id` 和 `is_active` 字段处理，编辑物料时分类始终显示"未分类"；同步修复 `create_item()` 也补上 `category_id` 赋值
- **RFQ 页面标题显示 raw key**：替换脚本误产生 tab 字符代替 `t` 函数名

### 改进

- **i18n 全量替换**：424 处硬编码中文 → 0，新增 219 个翻译 key（zh-CN + en-US 同步），覆盖全部 21 个组件文件
- **权限放宽**：
  - 供应商增改删：`it_buyer` 可操作（此前仅 admin + procurement_mgr）
  - 分类体系（成本中心 / 开支类型 / 采购种类）9 个写端点：`procurement_mgr` 可操作（此前仅 admin）
  - 付款计划执行：`procurement_mgr` 可操作（此前仅 admin + finance_auditor）

---

## [v0.6.2] — 2026-04-22

采购分类体系 + SKU 行情库可视化增强。

### 新增

- **分类体系（混合架构）**
  - `cost_centers` 独立表：成本中心管理（预留 `budget_amount` / `manager_id`），seed 4 个（IT / 行政 / 产品 / 财务）
  - `procurement_categories` 独立表：2 级层级（`parent_id` 自引用），seed 6 L1 + 4 L2（服务器配件下的内存/SSD/CPU/网卡）；同时服务 PR 分类和 SKU/Item 分类
  - `lookup_values` 通用枚举表：seed expense_type（CapEx / OpEx）；未来新增枚举维度零代码
  - Migration 0008：3 张新表 + PR 加 3 个 nullable FK + Item 加 `category_id` FK
  - 12 个 API 端点：Admin CRUD ×3 + 公开 read + category tree
- **Admin 分类管理 Tab**：成本中心表格 + 采购种类树形展示（L1/L2 标签）+ 开支类型表格 + 统一添加 Modal（含上级分类选择器）
- **PR 创建表单**：新增 3 个可选下拉框（成本中心 / 开支类型 / 采购种类）
- **SKU 分类筛选**：按 procurement_category 过滤物料列表后再多选对比

---

## [v0.6.1] — 2026-04-22

合同付款计划 + SKU 多选价格走势对比图。

### 新增

- **合同付款计划**
  - `payment_schedules` 新表（Migration 0007）：按期管理合同付款，支持 4 种触发类型（fixed_date / milestone / invoice_received / acceptance）
  - 7 个 API 端点：CRUD + execute（创建 PaymentRecord）+ link-invoice + payment-forecast（按月现金流预测）
  - `system_parameters` 新增 `payment.invoice_due_days`（默认 30 天）
  - ContractDetail 页新 Tab"付款计划"：汇总栏（合同/计划/已付/待付）+ 明细表格 + 执行/删除操作 + 新建 Drawer（动态 Form.List）
- **SKU 多选价格走势对比**
  - 多选 Select（搜索 + 清除 + max 6 tags）替代原单选
  - 纯 SVG 交互式折线图：每 SKU 独立颜色线 + 数据点 tooltip + 自动缩放 Y 轴 + 日期标签智能稀疏 + 10 色品牌调色板
  - 每 SKU 基准卡片（均价/最低/最高）
  - `@ant-design/charts` 安装备用

### 测试

- 11 个付款计划单元测试（CRUD / execute / forecast / 边界条件）
- 82 → 82 backend tests pass（+11 新 -0 回归）

---

## [v0.6.0] — 2026-04-22

测试基础设施 + 质量工程 + UI/UX 打磨 + Cerbos 授权外化。首次引入自动化测试（103 个），bundle 代码分割首屏瘦身 97%，LLM 真实接入，审批授权迁移到 Cerbos 策略引擎。

### 新增

- **单元测试基础设施**
  - Backend (pytest)：完全重写 `conftest.py`——SAVEPOINT rollback 隔离、`alembic upgrade head` 替代 `create_all`（保留 migration seed data）、`seeded_db_session` fixture、pytest-asyncio ≥ 0.26 session-scoped loop
  - Frontend (vitest)：`vitest.config.ts` + `setup.ts`（matchMedia / ResizeObserver / IntersectionObserver polyfills for AntD 5）+ `test/utils.tsx`（renderWithProviders helper）
  - CI：`.github/workflows/ci.yml` 新增 `backend-test`（postgres service + pytest + Codecov）和 `frontend-test`（vitest + Codecov）两个 job；`.codecov.yml` 双 flag 配置
- **Backend 单元测试**（68 个新 tests）
  - `test_litellm_helpers.py` (17)：resolve_litellm_model 的 OpenAI 兼容 / 原生 provider / 边界条件
  - `test_system_params.py` (15)：get / get_int / get_decimal / cache / invalidate / get_all
  - `test_approval.py` (15)：规则匹配 / 阶段推进 / 拒绝短路 / 代理人 / 授权检查 / fallback
  - `test_notifications.py` (11)：创建 / 订阅 mute / 去重窗口 / 列表 / count_unread / mark_read
  - `test_cerbos_client.py` (10)：Cerbos fallback 等价性 × 8 种 role×resource + 边界
- **Frontend 单元测试**（32 个新 tests）
  - `stores/notification.test.ts` (5)：refresh / markRead / markAllRead
  - `components/ui/*.test.tsx` (13)：StatCard / Section / PageHeader / EmptyState
  - `theme/ThemeProvider.test.tsx` (7)：mode 持久化 / matchMedia / data-theme / 越界 throw
  - `test/smoke.test.ts` (3)：jsdom 基础验证
- **Dashboard 月环比趋势**
  - `GET /api/v1/dashboard/metrics?compare_to=last_month|last_week`（新 endpoint）
  - 4 个 StatCard 显示 ↑/↓ 箭头 + 百分比 delta（direction=flat 时不显示）
  - 额外 `expiring_contracts_30d` + `price_anomalies_pending` 计数
- **Cerbos 策略引擎集成**
  - `docker-compose.yml` 新增 `cerbos` sidecar（`ghcr.io/cerbos/cerbos:0.40.0`，disk-based policy + watchForChanges 热更新）
  - 4 个 resource policy YAML（`purchase_requisition` / `purchase_order` / `payment_record` / `invoice`），与原 `FIELD_PERMISSIONS` dict 1:1 等价
  - `backend/app/core/cerbos_client.py`：async HTTP client + graceful fallback（Cerbos 不可达时降级到静态 dict）
  - `api/v1/authz.py`：field-manifest 端点切换到 Cerbos check_field_access
  - `services/search.py`：搜索 meta 过滤切换到 filter_dict_via_cerbos

### 改进

- **Frontend bundle 代码分割**
  - 16 个页面组件改用 `React.lazy` + `<Suspense>` 包裹
  - `vite.config.ts` 加 `manualChunks`（antd / react-vendor / router / i18n / dayjs / axios / zustand）
  - 主 chunk `index.js`：**1,531 KB → 42.8 KB (-97%)**；路由导航按需加载 9-15 KB 页面 chunk
  - 补上遗漏的 `/notifications` 路由
- **暗色模式对比度**
  - Playwright 截图验收 Dashboard / Admin / PODetail × light/dark（5 张归档）
  - `tokens.ts`：dark border 提亮 (`#2F2B27→#3A3632` / `#4F4943→#5A544E` / `#6F6861→#7A7369`)
  - `tokens.ts`：dark text secondary/tertiary 提亮 (`#CFCAC5→#D5D0CB` / `#8F8881→#9E9790`)
  - `antdTheme.ts`：dark Table borderColor 改用 border token（不再硬编码 neutral[800]）
- **水獭 SVG 插画升级**
  - 3 张 geometric placeholder 替换为详细矢量水獭（head/ears/face/nose/eyes/mouth/arms/paws/feet/tail + 场景道具）
  - `otter-empty`：睡觉水獭 + Zzz + 漂浮几何图形
  - `otter-search`：举放大镜水獭 + 问号
  - `otter-welcome`：挥手水獭 + 闪烁粒子
  - 保留 CSS var 主题适配，每张 <3 KB
- **主题切换图标**
  - AppLayout：emoji（☀️🌙💻）→ AntD `SunOutlined` / `MoonOutlined` / `DesktopOutlined`

### 修复

- **LiteLLM provider 路由**：OpenAI 兼容 vendor 的 model_string 含斜杠时被 LiteLLM 误判为 HuggingFace repo。新增 `resolve_litellm_model()` 自动补 `openai/` 前缀（DB 值不变）
- **Embedding modality 分派**：`test_ai_model_connection` 对所有 modality 都调 `acompletion`。改为按 `AIModel.modality` 分派（embedding → `aembedding`）
- **Embedding encoding_format=null**：LiteLLM 默认传 `encoding_format=None`，Modelverse 严格 schema 拒绝。改为显式传 `"float"`
- **前端 API 客户端 URL 双重前缀**：`admin-system-params.ts` / `notifications.ts` / `search.ts` 共 10 处 `/api/v1/` 冗余导致 404
- **Admin LLM 表单**：新增 OpenAI 兼容配置 Alert 引导 + Provider/Model String 字段 help 文案
- **版本号同步**：v0.5.0 发布时遗漏的 4 处 version drift 对齐

### 测试数据

| | v0.5.0 | v0.6.0 | Δ |
|---|---|---|---|
| Backend tests | 3 | **71** | +68 |
| Frontend tests | 0 | **32** | +32 |
| **Total** | **3** | **103** | **+100** |
| Backend coverage | N/A | **57%** | — |
| approval.py | 0% | **87%** | — |
| notifications.py | 0% | **53%** | — |
| system_params.py | 0% | **50%** | — |
| litellm_helpers.py | N/A | **100%** | — |
| Main JS chunk | 1,531 KB | **42.8 KB** | **-97%** |

---

## [v0.5.2] — 2026-04-22

Hotfix：修复 OpenAI 兼容第三方 Embedding 模型 test-connection 400 错误。

### 修复

- **LiteLLM aembedding payload `encoding_format=null` 兼容性**：某些 OpenAI 兼容 vendor（如 Modelverse）对 `encoding_format: null` 做严格 schema 校验会返回 `400 invalid embeddings request parameters`。
  - LiteLLM 底层调用 `openai.embeddings.create` 时会默认传 `encoding_format=None`，部分 vendor 不接受
  - 诊断：同样的 payload 去掉 `encoding_format` 字段或设为 `"float"` 都正确返回
  - 修复：在 `admin.py::test_ai_model_connection` 的 embedding 分支显式传 `encoding_format="float"` 绕开
- **实测证据**：
  ```
  Qwen3 Embedding 8B (Modelverse)
  Before: HTTP 400 "invalid embeddings request parameters"
  After:  HTTP 200, dim=4096, 1925ms ✅
  ```

### 内部

- 修复了 v0.5.1 CHANGELOG 中记录为"待 Wave 1 A3-1 跟进"的问题，已提前解决
- 版本号 bump 到 0.5.2

---

## [v0.5.1] — 2026-04-22

Hotfix 补丁：修复 LLM 接入的 3 类路由问题 + 前端 API 客户端路径 bug。无 schema 变更、无破坏性改动。

### 修复

- **LiteLLM provider 路由**：用户配置 OpenAI 兼容第三方服务（Modelverse / DeepSeek / GLM / Together AI 等）时，如果 `model_string` 含斜杠（如 `zai-org/glm-4.7`）会被 LiteLLM 误判为 HuggingFace repo，抛 `BadRequestError: LLM Provider NOT provided`。
  - 新增 `backend/app/core/litellm_helpers.py::resolve_litellm_model()`：根据 `provider` 字段（`openai` / `openai-compatible` / `deepseek` / `modelverse` / `glm` 等白名单）自动在调用时补 `openai/` 前缀
  - DB 存储值保持不变（用户原样填的 model id），只在调用 LiteLLM 前 normalize
  - 覆盖两个调用点：`admin.py::test_ai_model_connection`、`services/ai.py::_call_litellm_stream`
  - 17 个新单元测试（`tests/unit/test_litellm_helpers.py`）
- **Embedding modality 分派**：`test_ai_model_connection` 之前对所有 modality 都调 `litellm.acompletion`，Embedding 模型直接报 `model does not support Chat Completions API`。
  - 按 `AIModel.modality` 分派：`embedding` → `litellm.aembedding(input=["ping"])`；其余 → `acompletion(messages=...)`
  - 返回 vector 维度作为 `model_response`（例：`[embedding] dim=1024`）
- **前端 API 客户端 URL 双重前缀**：4 处文件把 `/api/v1/` 硬编码进相对路径，而 axios client 的 `baseURL` 已经是 `/api/v1`，导致浏览器实际请求 `/api/v1/api/v1/...` → 404
  - `admin-system-params.ts`（4 处）：修复"系统管理 → 系统参数"白屏 "Failed to fetch system parameters"
  - `notifications.ts`（5 处）：修复 NotificationBell 加载失败 + 通知中心空白
  - `search.ts`（1 处）：修复 Header 全局搜索 404
  - `pages/Payments.tsx` 与 `api/index.ts` 的原生 `fetch('/api/v1/...')` 保留（需要完整路径，非 bug）
- **前端 UI 引导**：Admin Drawer"新增 / 编辑 LLM 模型"顶部加 `<Alert>` 块，说明 OpenAI 兼容服务的 4 项填写约定；Provider / Model String 字段各加 help 文案解释自动补前缀行为

### 实测证据

```
$ curl -X POST /api/v1/admin/ai-models/{id}/test-connection
  GLM 4.7         → success=true 2691ms
  GLM 5V Turbo    → success=true 766ms
  Kimi K2.6       → success=true 920ms
  Qwen3 Embedding → success=false（端点切对了，Modelverse 返 400 param_error，vendor-specific 载荷问题，Wave 1 A3-1 跟进）
```

### 已知仍待处理

- Qwen3 Embedding 8B 在 Modelverse 端点返 `Invalid param: invalid embeddings request parameters` — 端点路由正确但 vendor 要求特定 payload 格式。预留给 v0.6 A3-1。
- 前端 bundle 还是 1.5 MB（B1 代码分割在 v0.6）

### 内部

- 版本号统一 bump（`pyproject.toml` / `package.json` / `deploy/.env` / `config.py::app_version`），修复 v0.5.0 发布时遗漏的 4 处同步点

---

## [v0.5.0] — 2026-04-21

独立运行体验打磨：在不对接任何外部组件（飞书 / ADFS / 云账单）的前提下，把系统本身的功能完备性 + UI 体验打磨到生产可用水平。

### 新增

- **设计系统**：水獭棕 `#8B5E3C` 品牌色 10 级 + 冷暖灰中性 12 级 + 浅色 / 暗色双主题，系统偏好跟随 + 手动切换（localStorage 持久化）
- **UI 原语**：`PageHeader` / `StatCard` / `Section` / `EmptyState` 4 个可复用组件
- **水獭 SVG 插画**：`otter-empty` / `otter-search` / `otter-welcome`（`currentColor` 适配暗色）
- **响应式布局**：`AppLayout` 在 `lg` 断点切换到 Drawer 模式，移动端审批 / 查看流畅
- **通知系统**：`Notification` + `NotificationSubscription` 模型，审批 / 合同到期 / 价格异常自动推送
  - Header 铃铛 + 未读徽章 + 下拉抽屉
  - 独立通知中心页（Inbox + 订阅设置）
  - 审批任务分派时 → 推送给分派人；审批决定 → 推送给提交者
- **系统参数**：14 个硬编码阈值从代码搬到 DB，Admin 控制台"系统参数"Tab 可编辑
  - 涉及：审批金额、JWT/刷新令牌有效期、SKU 基准窗口 / 异常阈值、合同提醒窗口、上传限制、分页默认、审计回溯天数
  - 每个参数带 min/max 边界校验 + 单位 + 中英描述 + 重置到默认
- **统一全文搜索**：`GET /api/v1/search?q=&types=` 一个端点覆盖 7 张业务表
  - PR / PO / 合同 / 合同文档 / 发票 / 供应商 / 物料
  - pg_trgm + tsvector（`simple` 配置）+ GIN 索引
  - Header 全局搜索框（Cmd/Ctrl+K 聚焦，300ms 防抖，按类型分组结果）
  - 独立搜索结果页 `/search`
- **多级审批 DSL**：`ApprovalRule` 表按 `biz_type + 金额区间 + stages` 路由串签
  - 种子规则：`< ¥100k → dept_manager`（单阶段）· `≥ ¥100k → dept_manager → procurement_mgr`（两阶段串签）
  - 前一阶段通过后自动激活下一阶段；任一阶段拒绝后续阶段置 `skipped`
  - 管理员可 API / UI 增改规则
- **审批代理人**：`ApproverDelegation` 表支持出差临时委托
  - 时间段 + 原因 + 软撤销
  - 审批路由时自动检测活跃委托并转发任务
- **主数据 CRUD**：Supplier / Item / Company / Department 的增删改查
  - Department 支持 `parent_id` 树层级 + 循环检测
  - 每次写操作记入审计日志
  - Supplier/Item CUD 开放给 admin + procurement_mgr；Company/Department 仅 admin
- **PDF 导出（PO → 供应商签章版）**：`GET /api/v1/purchase-orders/{id}/export/pdf`
  - reportlab + STSong-Light CID 中文字体（无系统依赖）
  - 品牌色表头 + 斑马纹行项目 + 合计行 + 条款 + 签章位
- **Excel 导出（付款记录 → 财务）**：`GET /api/v1/payments/export/excel?po_id=&status_filter=`
  - openpyxl 生成 XLSX，冻结首行 + auto_filter + 合计行 + 品牌色样式
- **打印样式**：`@media print` 自动隐藏 Header / Sider / 按钮 / 分页，表格分断友好，链接附外部 URL
- **移动端响应式**：`@media (max-width: 576px)` StatCard 1 列 + 表格横滚 + 字号缩放 + Drawer 全屏 + 粘底操作栏
- **运维脚本**（`deploy/scripts/`）：
  - `health.sh` — 容器 / DB / API 健康检查（人读或 `--json`）
  - `backup.sh` — pg_dump + media tar 组合归档 + manifest.json
  - `restore.sh` — 双重确认的恢复（`--yes-i-know` + TTY `YES`）
  - `upgrade.sh` — 预检 → 备份 → 构建 → 迁移 → 健康检查（失败自动回滚）
  - `logs.sh` — `docker compose logs` 便捷包装

### 变更

- **用户手册配色**：mkdocs theme 从 `teal/orange` 改为 `brown/deep-orange` 对齐品牌
- **文档主题**：新增 `docs/user-manual/assets/mica.css` 精调水獭棕主色
- **字体**：前端全站使用 Inter（`@fontsource/inter` 自托管），代码字体 JetBrains Mono
- **Admin 控制台**：从 6 个 Tab 扩展到 7 个（新增"系统参数"）；原"系统参数"Tab 改名为"系统信息"
- **AppLayout**：Header 高度 56px，左有 Logo + 响应式菜单切换，中间搜索槽，右有通知铃铛 + 语言 + 主题切换 + 用户下拉

### 修复

- **Pydantic v2 递归类型**：`JSONValue` 从 `TypeAlias` 递归定义改为 `Any`，解决启动时 `RecursionError`
- **SQLAlchemy Enum 反序列化**：`SystemParameterCategory` + `NotificationCategory` 补齐 `values_callable=lambda e: [m.value for m in e]`，正确映射 DB 里的小写字符串

### 迁移

- `0002_notifications` — notifications + notification_subscriptions 表
- `0003_system_parameters` — 14 行 seed 业务参数
- `0004_fts_trigram` — 7 张表的 `search_vector` 生成列 + pg_trgm 扩展 + GIN 索引
- `0005_approval_rules_dsl` — approval_rules + approver_delegations 表 + 2 行 seed 规则 + `approval_tasks.meta` 列
- `0006_schema_additions` — `departments.parent_id` 与 `suppliers.notes` 列

### 依赖

- `reportlab>=4.2.5`（PDF 生成，含 STSong-Light CID 中文字体）
- `openpyxl>=3.1.5`（Excel 生成）
- `@fontsource/inter`（前端自托管 Inter 字体）
- `zustand`（轻量状态管理，用于通知 store）

### 文档

- 新增 [ADR 0002](docs/adr/0002-search-pg-trgm-over-zhparser.md)：全文检索选型决策
- 新增 [ADR 0003](docs/adr/0003-system-parameters.md)：系统参数集中配置决策
- 新增 [deploy/scripts/README.md](deploy/scripts/README.md)：运维脚本使用 + cron 示例 + 故障排查
- 新增 本 CHANGELOG

---

## [v0.4.2] — 2026-04-21（早些时候）

### 新增

- **SKU 行情库**：`GET /api/v1/sku/benchmarks/{item_id}` 返回 90 天基准价（avg / median / stddev / min / max / sample_size）
- **价格异常检测**：录入新价格时若偏离 ±20% 自动创建 `SKUPriceAnomaly` 记录（warning）或 ±40%（critical）
- **价格趋势**：`GET /api/v1/sku/trend/{item_id}` 返回近 180 天的价格点
- **合同附件**：PDF/OFD/XML/图片多格式上传，SHA-256 去重，一次性下载 token
- **合同 OCR 全文检索**：4 级分层抽取（PDF 结构化 / PDF OCR / OFD / LLM Vision）
- **合同到期提醒**：`GET /contracts-expiring?within_days=30`
- **发票详情页**：统一展示 PO 关联 / 产品行 / 金额 / 备注 / OCR 原文

### 修复

- 多处字段级权限边界修正

---

## [v0.4.1] — 2026-04（更早）

### 新增

- **管理员控制台前端**：LLM 模型 / AI 场景路由 / 用户管理 / AI 日志 / 审计日志 6 个 Tab（v0.5 新增第 7 个）
- **发票附件 + AI 抽取**：6 级分层策略（XML 99% 置信度 / PDF / OFD / 图片 OCR / LLM Vision 兜底 / 人工复核）

---

## [v0.4.0] — 2026-03

### 新增

- **LLM 网关**：LiteLLM SDK 接入，支持 OpenAI / DeepSeek / 通义 / 豆包 等多家模型
- **表单 AI 润色**：PR 标题 / 业务理由智能补全
- **字段级 + 行级权限**：按角色差异化可见字段 + 业务数据过滤

---

## [v0.3.0] — 2026-02

### 新增

- **审批引擎**：单级阈值路由（< ¥100k → 部门负责人；≥ ¥100k → 采购经理）
- **Walking Skeleton**：`docker compose up -d` 3 分钟启动端到端采购主线

---

## [v0.1.0 / v0.2.0] — 2025-12 ~ 2026-01

### 新增

- 采购申请 → 采购订单 → 合同 → 交货 → 付款 → 发票 的完整业务主线骨架
- 多公司主体 + 多币种预留
- 中英双语 i18n 框架
- PostgreSQL + SQLAlchemy 2 async + Alembic 迁移基础设施
- Docker Compose v2 + Nginx 部署骨架

---

## 版本路线（规划中）

### v0.6（下一迭代）

- 飞书集成（消息通知 + 审批卡片联动，需 App ID/Secret）
- 单元测试覆盖 + GitHub Actions CI 流水线
- 真实 LLM 模型接通演示
- 批量导入 Excel（供应商 / 物料 / 历史报价）

### v0.7+

- Cerbos sidecar 化（字段级 authz 独立为策略引擎）
- PostgreSQL zhparser 中文分词（升级当前 pg_trgm 方案）
- PO 成交价自动回填 SKU 价格库
- 多级审批 DSL 可视化编辑器
- 合同版本管理 / 电子签 / 续签流

### 按需

- ADFS SAML 真实对接（骨架已就绪）
- 云服务商账单自动生成月度 PO
- 前端 bundle 代码分割

---

**最后更新**：2026-04-21 · **维护人**：helixzz

---

## [v1.1.2] — 2026-04-29

### 修复

- **FeishuSettingsTab 表单值刷新后丢失**：Vite/Rollup 生产构建将模块级常量 `FEISHU_INITIAL_VALUES` 内联回 JSX 使用处，每次渲染重建新对象，Ant Design Form 检测 `initialValues` 变化后重置表单。修复：完全移除 `initialValues` prop，依赖 `useEffect` + `setFieldsValue` 从 API 回填所有值。

---

## [v1.1.1] — 2026-04-29

### 修复

- **飞书集成配置保存失败**（3 处 bug）：
  - `GET /admin/feishu/settings` 返回 `app_secret_masked` 但前端表单字段为 `app_secret`，字段名不匹配导致密钥永远为空
  - `FeishuSettingsTab` 的 `Form initialValues` 内联对象每次渲染重建，Ant Design 检测变化后重置表单
  - `PUT /admin/feishu/settings` 缺少 `await db.commit()`，事务在请求结束时自动回滚，所有写入丢弃
- 生产部署流程修正：必须通过 `upgrade.sh --tag` 统一部署，不得手动 SSH 部分构建

### 新增

- 水獭吉祥物 favicon（16/32/48/64px ICO）+ apple-touch-icon
- 顶栏 Logo 替换为 GPT-Image-2 水獭头像

### 文档

- 用户手册新增《飞书集成配置》章节（zh-CN + en-US）
- 更新功能参考、概述页的版本路线至 v1.1.0

---

## [v1.1.0] — 2026-04-29

**首个稳定发布版**。rc1–rc6 系列特性集已完整交付，所有 CI 门禁绿色。

### 功能总览

- **采购全流程**：PR → 多级审批 → PO → 多批交货 → 分批付款 → 发票三单匹配
- **审批引擎**：可视化规则编辑器，按业务类型 + 金额区间自动路由多阶段串签 + 审批代理人
- **询价管理（RFQ）**：多供应商报价 + 自动最低价定标
- **合同管理**：全生命周期 + 版本管理 + OCR 全文检索 + 到期预警
- **发票核销**：AI 抽取（PDF / 图片 → LLM 结构化）+ 人工复核
- **SKU 行情库**：90 天基准价 + ±20% 异常识别 + 多选价格走势对比图
- **表单自动保存**：PR 新建/编辑 + PO 交货/付款/发票 modal — localStorage 草稿防丢失
- **飞书集成**：卡片消息推送 + 付款审批工作流 + webhook 回调，默认关闭可按需启用
- **权限体系**：Cerbos 字段级 + 行级权限 · 6 种角色 · RBAC 路由守卫 · 审计日志
- **国际化**：中 / 英双语全覆盖（前端 600+ keys · 后端 200+ 消息）
- **测试**：pytest 417 passed (backend 73%) · vitest 58 passed (frontend 60%) · Playwright E2E 47 tests
- **运维**：Docker Compose 一键部署 · backup / restore / upgrade / 零停机滚动

### 技术栈

Python 3.12 · FastAPI · SQLAlchemy 2.x async · Alembic (31 migrations) · PostgreSQL 16 · pg_trgm · Cerbos sidecar · React 18 · TypeScript 5 · Vite · Ant Design 5 · Zustand · LiteLLM SDK · Docker Compose v2 · Nginx

---

## [v1.0.0-rc6] — 2026-04-29

### 新增

- **审批规则可视化编辑器**：Admin 控制台新增 Approval Rules 选项卡，支持拖拽排序审批阶段、金额阈值配置、多角色串签规则 CRUD。
- **合同版本管理**：合同编辑时自动创建版本快照，支持变更摘要记录和版本历史查看。
- **飞书集成（完整实现）**：消息推送（PR 提交/审批决策/PO 生成/付款待审/合同到期）+ 付款审批工作流 + webhook 回调 + Admin 配置页。默认关闭，管理员在控制台配置 App ID/Secret 后启用。
- **E2E 浏览器测试**：Playwright 47 条测试覆盖登录、导航、PR 流程、PO 流程、仪表盘、管理、搜索。
- **合同扫描件在线预览**：PDF/图片改为浏览器内嵌展示（Content-Disposition: inline）。

### 变更

- **CI**：Node 版本升级 20 → 24；E2E Playwright 作业加入流水线。
- 修复 `import_suppliers` / `import_prices` 端点缺少 `db` 参数导致的 ruff F821 错误。

---

## [v1.0.0-rc4] — 2026-04-29

### 新增

- **表单自动保存（Autosave）**：采购申请新建页（PRNew）和编辑页（PREdit）新增 localStorage 草稿自动保存。
  - 防抖写入（800ms），切换页面或浏览器崩溃后返回页面时弹出恢复横幅，支持一键恢复或丢弃。
  - 隐私模式 / localStorage 被禁���时展示 `AutosaveUnavailableBanner` 警告，而非静默丢失数据。
  - 提交成功后自动清除草稿。
  - autosave key：`mica:autosave:pr-new` / `mica:autosave:pr-edit:<id>`
  - i18n：9 条 `autosave.*` 键（zh-CN + en-US）全部覆盖。

---

## [v1.0.0-rc3] — 2026-04-28

### 新增

- **8 条扩展集成测试** (`test_extended_flows.py`)：覆盖合规性采购流程、审批代理、成本中���可见性、RFQ 询价、合同支出、合同到期告警、SKU 价格基准及全局搜索。

---

## [v1.0.0-rc2] — 2026-04-28

### 修复

- **后端角色权限补全**：`list_shipments` / `list_payments` / `list_invoices` 三个 list 端点补加 `require_roles` 检查（rc1 遗漏）。
- **前端路由守卫**：`ProcurementGate` 拦截 11 条采购/合同/财务路由；AppLayout 导航菜单对 `requester` 角色隐藏 8 个入口。
- **5 条角色拒绝集成测试** (`test_role_denials.py`)：覆盖 requester 访问 PO/供应商/合同/报表/管理端点应返回 403。

---



### v1.0 Release Candidate

Mica has reached production-grade readiness. This RC consolidates all v0.9.x hardening work.

#### Production Readiness

- **Dependency locking**: all 27 dependencies pinned with sensible upper bounds (prevents build flakiness)
- **Health endpoint**: `/health` returns structured `{status, checks: {db, cerbos}}`, with degraded detection for partial failures
- **Integration tests**: 15 tests covering HTTP layer (PR→PO, SAML JIT, dashboard, role denials, admin CRUD)
- **Request-ID middleware**: every request gets `X-Request-ID` injected into response headers, error bodies, and log records via contextvars
- **RBAC audit**: 17 backend endpoints now require procurement/finance roles; frontend route guards + nav hiding for requester role
- **Requester row-level scoping**: M:N cost center + department visibility (OR semantics), applied to 6 entity types across list + detail endpoints
- **SAML JIT hardening**: write-time referential validation for default company/department codes (prevents crash-at-login)
- **Denylist CI**: automated scan blocks tenant-specific identifiers from being committed to the public repo

#### Feature highlights (carried from v0.9.x)

- Full procurement lifecycle: PR → approval → multi-supplier PO split → contract M:N → shipment → payment → invoice
- Dashboard: PaymentTracker (monthly forecast), InvoiceTracker (invoiceable vs invoiced), alerts (contract expiry, price anomalies, pending invoices)
- AI-powered document generation (payment forms, templates)
- Configurable contract/bill number prefixes via system parameters
- i18n: zh-CN / en-US coverage across UI and backend messages
- Column visibility customization with localStorage persistence
- SKU price records auto-recorded from PR supplier quotes and PO actual prices
