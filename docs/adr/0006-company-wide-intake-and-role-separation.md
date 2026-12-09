# ADR 0006 — 面向全公司的需求入口、角色分离与前置初审流程

## 状态

已定稿（经独立第三方双评审修订并拍板）· 待按 M1–M4 分期实施 · 2026-12-09

## 背景

Mica 最初面向“单公司 < 100 人、IT 部门内部使用”的场景设计，默认提单人是懂业务、懂财务口径的高信任度协作者。现计划将 Mica 推广至公司全员范围（面向有采购需求的普通员工），组织画像发生变化：

- **有采购需求的普通员工**：预计 < 100 人，需求以 **IT 设备居多**，其次为软件订阅与日常杂项；
- **IT 团队**：约 10 人，承担基础设施/机房专业采购提单，以及全员 IT 设备/软件的库存核查与技术选型把关；
- **专职采购团队**：2–3 人，负责合规把关、财务编码补全、市场核价、询价下单与履约跟进；
- **办公协同**：公司使用飞书。

对照当前代码库全路径审计，现有 `requester` 角色与“新建 PR”表单直接开放给全员存在五类阻断级问题：

1. **填单门槛过高且流程断链**：`PRFormFields.tsx:184-223` 将公司主体、成本中心、费用类型（CapEx/OpEx）全部设为必填且未自动预填；提交后无撤回能力（`cancel_pr` 仅限 `approved`），且若隐藏 PO/Shipment 后员工将失去收货确认入口（`flow.py:44-47` 的收货接口强依赖 `po_id`）。
2. **敏感主数据大面积旁路泄露**：除 `GET /cost-centers` 返回全公司预算、`GET /suppliers` 无 guard、`GET /sku/reference-prices` 暴露底价外，第三方全仓审计发现 `dashboard/*`（含 `budget-summary`）、`insights/*`（含 `quarterly-summary` 跨角色缓存投毒）、`search.py`（含 `authz.py` 无策略文件 fail-open 搜全库发票）、`sku.py` 另外 4 个底价端点、`ai/stream`、`items/{id}`、`pr/{id}/downstream|quote-candidates|conversion-preview|export/rfq-sheet`、`activity_logs.py`（`rfq` 绕过 `is_rfq_hidden`）、`approval/preview` 及若干 `shipments/contracts/invoices` 端点均存在越权读/写风险。
3. **主数据治理失守**：`POST /items` 允许 `requester` 直接写入全局 SKU 表；`update_pr` 与 `PREdit` / 复制 PR 未锁定或剥离敏感字段；`delete_pr` 缺少归属校验。
4. **职责未分离与行级派生击穿**：`it_buyer` 同时承担“IT 专业提单”与“全公司采购执行”；`core/scoping.py` 中 PO/合同可见性直接由 PR 可见性级联派生，直接放开 IT 预审会连带暴露全公司 PO 与合同。
5. **审批引擎与状态机耦合**：现有 `create_instance_for_pr` 强取 `submitter.company_id` 且发通知给 `instance.submitter_id`，同时存在 `decide_pr`、`/approval/tasks/{id}/action`、飞书回调三处审批入口不一致，以及状态迁移缺行锁防并发的问题。

同时，底层数据模型已具备良好基础：`users` 已有 `company_id`、`department_id` 及 `user_cost_centers` / `user_departments` 多对多关联（`models/__init__.py:262-285`）；`purchase_requisitions` 的 `cost_center_id`、`expense_type_id`、`procurement_category_id` 与 `pr_items.item_id` 在数据库和 `PRCreateIn` 中本来就允许为 `NULL`；`items` 已有 `category_id`。

---

## 核心设计原则

1. **提需求（Intake）与采购编码（Coding）解耦，且高频标准品直通（Fast-Track）**：普通员工只用白话提需求；公开目录低值标准品自动补全财务编码跳过采购初审，消除 2–3 名采购的机械填表瓶颈；非标/大额/缺编码单据由采购在**部门负责人审批之前**前置补齐并核价。
2. **职责分离与最小权限（SoD & Fail-Closed）**：IT 专业提单/技术把关与采购寻源/合同下单彻底分离；所有敏感主数据与业务端点采用后端强约束 + 默认收紧（fail-closed）+ 独立脱敏响应模型，绝不依赖“前端藏按钮”或未接线的 Cerbos 策略。
3. **Mica 为真相源，飞书为触达层**：全员通过飞书 SSO 免登进 Mica 极简 Web 端提单与追踪；飞书负责待办审批卡片、收货提醒与状态流转通知。
4. **UX 宪法（高效、精炼、有温度，拒绝“AI 味”）**：
   - 严格遵循 `docs/DESIGN.md` 五条铁律（Single Accent / Mono for Identifiers / Surfaces over Shadows / Compressed Tracking / Compact Density）；
   - **反啰嗦、反显摆、反“AI 味”**：砍掉提单页顶部大流程条、大蓝色填写指南、普通员工 AI 润色按钮、闪烁动效、无意义的身份徽章与空荡荡的左侧栏；把温度做在**帮人省事**（自动预填、标准品直通、可撤回、一键收货、退回不甩锅、列表直接看“需我处理”）上。

---

## 决策 1：角色模型、职责分离与行级解耦

### 1.1 7 角色定义

| 角色码 | UI 中文名 | 对应人群 | 定位与核心权限 | 明确边界（不可做） |
|---|---|---|---|---|
| `requester` | 普通员工 | 全公司 <100 人 | 极简提单、公开标准目录 + 自由文本、撤回/取消未决单、PR 维度脱敏确认收货、仅看本人/协作 PR 及简化进度 | 不可看内部 SKU/历史底价/预算/供应商/RFQ/PO/合同/Dashboard/Insights；不可建 SKU；不可代提；默认不可签发 PAT |
| `it_specialist`（新增） | IT 专员 | IT 团队 ~10 人 | 专业 PR 表单（含内部 SKU、机房地址、财务编码）、可跳过初审直达审批；**处理全员 IT/软件类 PR 的「IT 预审」**（认领、校规格、按行/整单内部调拨满足）；本人/本部门订单收货 | 不可看/发 RFQ、不可维护供应商报价、不可转 PO、不可管理合同、**不可建全局 SKU**（自由文本写精确型号由采购统一入库）、不可看非本部门无关商业单据 |
| `it_buyer`（DB 枚举保留，UI 改为「采购专员 / Buyer」） | 采购专员 | 专职采购 2–3 人 | **处理全员 PR 的「采购初审与补全」**；全量采购执行（RFQ、报价、转 PO、合同、供应商、SKU 目录维护、代提） | 不可做最终审批（与现行一致） |
| `procurement_mgr` | 采购经理 | 采购负责人 | `it_buyer` 全部能力 + 审批 + 主数据/规则管理 + 共享地址管理 | — |
| `dept_manager` | 部门负责人 | 各部门主管 | 本部门行级可见 + 审批（退回时显式二选一退给申请人或采购） | 不可看 RFQ（与现行一致） |
| `finance_auditor` | 财务审核 | 财务 | 全量行级可见 + 发票/付款/付款计划 + 审批（补齐 `decide_pr` 白名单） | 不可转 PO/发 RFQ |
| `admin` | 管理员 | 系统管理员 | 全通 | — |

### 1.2 关键工程约束

1. **保留 DB 枚举值 `it_buyer`**：全仓 150+ 处引用且涉及 `approval_rules` JSONB、SAML 组映射与历史审计快照，第一阶段仅改 i18n 文案为「采购专员 / Buyer」；同步新增集中角色常量模块 `backend/app/core/roles.py` 收敛散落的角色元组。
2. **新增角色全链路同步**：同步更新 `models/__init__.py`（`UserRole` + `valid_role` CheckConstraint）、`api/v1/admin.py`（`UserCreateIn`/`UserUpdateIn` 改用 `UserRole` 枚举而非硬编码 `Literal`）、`api/v1/flow.py`（`_RECEIPT_WRITE_ROLES` 加入 `it_specialist`）、`services/saml_jit.py`（增加本地手工角色保护开关，防止 SAML 组映射覆盖手工指派的 `it_specialist`/`it_buyer`/`dept_manager`，并在解析未知角色时降级告警而非 500 阻断登录）。
3. **彻底解耦 `core/scoping.py` 的 PR 与 PO/合同派生链（防击穿）**：
   - `visible_pr_filter`：
     - `requester`：仅本人 `requester_id == user.id` 或协作者；
     - `it_specialist`：本人 + 协作者 + 本部门 PR + **当前处于 `pending_it_review` 的待审池 PR** + **本人经手过（`it_reviewed_by_id == user.id`）的跨部门 PR**（审毕后不对其他 9 名未经手 IT 永久暴露跨部门事由）。
   - `visible_po_id_subquery` / `visible_contract_id_subquery`：**不再无条件继承 `visible_pr_id_subquery`**！
     - `requester`：对 `/purchase-orders*`、`/contracts*`、`/purchase-requisitions/{id}/downstream` 路由层直接返回 403（改由独立脱敏端点返回不含 PO 号/供应商/单价的简化履约进度与待收货清单）；
     - `it_specialist`：PO 与合同仅限 `PR.requester_id == user.id OR collaborator OR PR.department_id == user.department_id`，**绝对排除跨部门 IT 预审 PR 的下游 PO/合同**。

---

## 决策 2：双轨流程、标准品直通与 PR 状态机闭环

### 2.1 三条清晰流转路径

- **路径 A1：普通员工（`requester`）— 标准目录低值直通（Fast-Track Auto-Coding）**
  - 当员工提交（或 IT 预审通过后）同时满足 5 条件：
    1. 全部外采行项均来自 `catalog_visibility == "public"` 且 `allow_auto_procurement_pass == True`；
    2. 服务端强制锁定行单价为 `Item.catalog_guide_price`（防止改低金额绕过审批阈值）；
    3. 所有外采行项的 `Item.category_id` 与 `Item.default_expense_type_id` 均非空且整单一致（避免 CapEx/OpEx 混单）；
    4. 员工成本中心已确定（单成本中心自动继承，或多成本中心已选）；
    5. 外采总额 `≤ system_parameters["pr.fast_track_max_amount_cny"]`（默认 `5000`，设 `0` 可随时关闭直通）。
  - 动作：后端自动写入 `procurement_category_id` 与 `expense_type_id`，**直接跳过 `pending_procurement_review` 进入 `submitted` 并创建 `ApprovalInstance`**（消灭 60%–70% 机械初审负担）。

- **路径 A2：普通员工（`requester`）— Triage 前置初审轨（非标 / 大额 / 缺编码）**
  1. 提交后路由：
     - 若为 `it_hardware` / `software`，且非全部行项命中 `skip_it_review=True` → 进入 `pending_it_review`；
     - 否则进入 `pending_procurement_review`（若满足 A1 条件则直通 `submitted`）。
  2. **IT 预审（`it_specialist` / `admin`，独立服务函数 `review_pr_by_it` + 行锁 + 认领人）**：
     - 可修改行项规格或替换为标准 SKU（禁止走 `PREdit` 接触财务字段），可勾选**单行「库房现货内部满足」**（`PRItem.fulfilled_internally = True` + 领取说明）；
     - 动作三选一：
       - **全部行内部满足** → PR 进入终态 `fulfilled_internally`，展示领取方式与联系人，不走采购；
       - **通过需外采**（含部分现货 + 部分外采）→ 剩余外采行若满足 A1 直通条件则直达 `submitted`，否则进入 `pending_procurement_review`；
       - **退回补充** → 状态 `returned`，记录 `returned_from_stage = "it_review"`。
  3. **采购初审与补全（`it_buyer` / `procurement_mgr` / `admin`，独立服务函数 `complete_pr_by_procurement` + 行锁 + 认领人）**：
     - 补齐/核对 `cost_center_id`、`expense_type_id`、`procurement_category_id`（推送前强校验必填）、按需关联正式 SKU、校准外采行单价（强校验外采行 `unit_price > 0`，防 0 元单绕过审批档位），写入结构化 diff 审计日志；
     - 金额上浮处理（基于首次离开 `draft` 时冻结的 `requester_estimated_total`）：采用**零新状态的双阈值策略**——当员工填写了 `> 0` 估算价，且同时满足上浮比例 `≥ pr.price_calibration_notify_pct`（默认 `30%`）**且**绝对差额 `≥ pr.price_calibration_min_abs_cny`（默认 `¥2,000`）时，采购推送审批前必填核价说明；系统同步向员工发飞书强提醒（员工在审批人落定前随时可一键撤回/取消），并在审批弹窗与飞书审批卡片顶部醒目对比原估与核价；
     - 点击「推送审批」→ 状态置为 `submitted`，**此刻按 `pr.company_id` + `pr.requester` + 校准后完整 PR 创建 `ApprovalInstance`**；
     - 或选择退回补充 → 状态 `returned`，记录 `returned_from_stage = "procurement_review"`。
  4. **正式审批（`submitted`）**：
     - `decide_pr`、`/approval/tasks/{id}/action` 与飞书回调统一底层逻辑，补齐 `finance_auditor` 白名单；
     - 审批人退回时须显式选择 `return_target`（`requester` → `returned`；`procurement` → `pending_procurement_review`），**下沉到 `approval_svc.act_on_task` 与 `_sync_business_status`**，确保退回采购时仅通知采购、绝不误发“您的申请被退回”给普通员工。

- **路径 B：专业角色（`it_specialist` / `it_buyer` / `procurement_mgr` / `admin`）**
  - `create_pr` 按创建者角色固化 `intake_track = "standard"`（不可由请求体篡改），填齐字段后直接 `draft → submitted` 创建审批实例，跳过 Triage；允许 `it_buyer` / `procurement_mgr` 提交自己代理创建的 PR。

### 2.2 撤回、取消与重提闭环

1. **撤回（`POST /purchase-requisitions/{id}/withdraw`）**：申请人在 `pending_it_review`、`pending_procurement_review`，以及尚无任何已决审批任务的 `submitted` 状态下，可一键撤回至 `draft`（自动作废未决 `ApprovalInstance` 并写审计日志）。
2. **取消（`cancel_pr` 扩展）**：允许申请人在 `pending_it_review`、`pending_procurement_review`、`submitted`、`approved`（无下游 PO）状态下取消申请（`cancelled`）。
3. **物理删除（`delete_pr` 加固）**：仅允许 `pr.requester_id == actor.id` 或 `admin` 在 `draft / returned / rejected / cancelled` 下删除，补写 `pr.deleted` 审计，封堵协作者/部门主管/预审员越权删单漏洞。
4. **确定性重提规则（从 `returned` 重提）**：
   - 借助持久化字段 `returned_from_stage` 与 `it_review_items_fingerprint`（对 `request_category + [(item_id, item_name, specification, qty)]` 做 SHA-256）：
     - 若 `returned_from_stage == "it_review"`，或当前指纹与上次 IT 预审指纹不一致（且属 IT/软件非免审）→ 重回 `pending_it_review`；
     - 否则若满足 A1 直通条件 → 直达 `submitted`；否则回 `pending_procurement_review`。
5. **并发安全与审批路由修复**：
   - 所有状态迁移统一先对 `PurchaseRequisition` 行加 `SELECT ... FOR UPDATE` 悲观锁；
   - `approval_svc.create_instance_for_pr` / `validate_preferred_approver_or_raise` / `preview_for_pr` 显式增加 `company_id: UUID` 参数并始终传 `pr.company_id`，`submitter` 始终传 `pr.requester`；
   - 封堵 `approval.py:125-143` 两处既有漏洞（`department_id IS NULL` 扩散全公司主管、无人可批时跨公司兜底任意 admin）；统一 `ApprovalBizType` 枚举（修复 `api/v1/approval.py:32,85` 查 `"PR"` 死代码）。

### 2.3 数据模型增量清单

- `PRStatus` 新增：`pending_it_review`、`pending_procurement_review`、`fulfilled_internally`。
- `PurchaseRequisition` 新增：
  - `request_category: str = "general"`（`it_hardware | software | general`）
  - `intake_track: str = "standard"`（`standard | employee`）
  - `requester_estimated_total: Decimal | None`（首次提交冻结）
  - `returned_from_stage: str | None`、`it_review_items_fingerprint: str | None`
  - `triage_assignee_id: UUID | None`（认领人）、`triage_entered_at: datetime | None`（独立 Triage SLA 扫描基准）
  - `it_reviewed_by_id / it_reviewed_at / it_review_comment`
  - `procurement_reviewed_by_id / procurement_reviewed_at / procurement_review_comment`
  - `internal_fulfillment_note: str | None`
- `PRItem` 新增：`fulfilled_internally: bool = False`、`internal_fulfillment_note: str | None`；`PRItemIn.unit_price` 改为 `Decimal | None = None`（员工自由文本允许暂不填估价，后端按 0 聚合估算并标记“待核价”）。
- `Item` 新增：`catalog_visibility: str = "internal"`、`catalog_guide_price: Decimal | None`、`skip_it_review: bool = False`、`default_expense_type_id: UUID | None`、`allow_auto_procurement_pass: bool = False`（复用已有 `Item.category_id`）。
- `DeliveryAddress` 新增：`shared_scope: str = "restricted"`（迁移脚本同步回填历史共享地址 `company_id` 并在运维检查清单中标记首批公开办公点）。

---

## 决策 3：主数据分级与全仓安全防线（M1 不可妥协门禁）

### 3.1 `create_pr` / `update_pr` 双向共享校验
抽出 `_sanitize_and_validate_pr_payload(db, actor, payload, pr=None)` 在新建与编辑（含复制 PR）双向执行：
- 对 `requester` 强制锁定 `company_id = actor.company_id`、`department_id = actor.department_id`、`preferred_first_approver_id = None`、`expense_type_id = None`、`procurement_category_id = None`、所有行项 `supplier_id = None`；
- 校验 `cost_center_id` 必须属于 `actor.cost_centers`（仅 1 个时自动预填）；
- 校验 `item_id` 必须满足 `catalog_visibility == "public"`；校验 `delivery_address_id` 必须满足 `_visible_to(actor)`。

### 3.2 全仓端点收口清单（针对第三方审计发现的全部 7 类旁路）

1. **物料与历史底价**：
   - `GET /items` & `GET /items/{item_id}`：`requester` 强制过滤 `catalog_visibility == "public"`（读 `internal` ID 返回 404/403）；
   - `POST /items`：限定 `("admin", "procurement_mgr", "it_buyer")`（移除 `requester`，且不对 `it_specialist` 开放）；
   - `POST /ai/stream`：`sku_suggest` 分支按调用者角色过滤 `catalog_visibility`；
   - `sku.py` **全部 8 个历史价格/预测/异常端点**（`/sku/prices`、`/sku/reference-prices`、`/sku/reference-price/{item_id}`、`/sku/benchmarks/{item_id}`、`/sku/trend/{item_id}`、`/sku/anomalies`、`/sku/insights/{item_id}`、`/sku/{item_id}/forecast`）：对 `requester` 与 `it_specialist` 返回 403。
2. **成本中心、供应商与地址簿**：
   - `GET /cost-centers`：`requester` 仅返回授权集合；非 `("admin", "procurement_mgr", "finance_auditor")` 剥离 `budget_amount / annual_budget / budget_start_date / budget_end_date`；
   - `GET /suppliers`：限定 `("admin", "procurement_mgr", "it_buyer", "finance_auditor")`；
   - `DeliveryAddress._visible_to`：`requester` 仅见私人地址 + 同公司 `shared_scope == "public"` 地址（绝不因 `company_id IS NULL` 放宽到全集团）。
3. **PR 商业子端点与脱敏收货端点**：
   - `GET /purchase-requisitions/{id}/quote-candidates`、`conversion-preview`、`export/rfq-sheet`：限定 `("admin", "procurement_mgr", "it_buyer")`（其中 `conversion-preview` / `quote-candidates` 补齐资源存在性与角色校验）；
   - `GET /purchase-requisitions/{id}/downstream`：对 `requester` 返回 403；
   - **新增员工脱敏履约 & 收货端点**：`GET /purchase-requisitions/{id}/employee-fulfillment`（返回脱敏履约阶段、待收件清单，不含 `po_id`/供应商/成交价）与 `POST /purchase-requisitions/{id}/confirm-receipt`（服务端内部映射关联的未签收 `ShipmentItem` / `POItem` 完成签收）。
4. **Dashboard / Insights / Forecast**：
   - `dashboard.py` 全部 8 个端点、`payment_schedule.py` 的 `payment-forecast`/`invoice-forecast`、`insights.py` 全部端点：对 `requester` 与 `it_specialist` 返回 403（普通员工与 IT 专员无需全公司经营大盘）；
   - **立即修复 `insights/quarterly-summary` 跨角色缓存投毒**（缓存键必须包含角色/作用域维度）与 `dashboard/budget-summary` 重复计费 Bug（`dashboard.py:295` 记录至独立修复项）。
5. **全局搜索与活动日志**：
   - `services/search.py`：全 7 类实体统一接入 `scoping.py` 与角色门禁——`requester` 仅可搜本人/协作 PR 与公开目录 Item；`it_specialist` 不可搜供应商、全公司合同/发票/非本部门 PO；
   - `api/v1/activity_logs.py`：`rfq` 鉴权先校验 `is_rfq_hidden(user)`；对 `requester` 拒绝 PO/合同/发票/付款/RFQ 资源类型，并过滤 `purchase_requisition` 下暴露供应商报价与内部转 PO 的事件。
6. **既有高危写/读端点封堵 + Fail-Closed 改造**：
   - 补齐 `PATCH/DELETE /shipments/{id}`、`POST /shipments/items/{id}/serials`、`DELETE /shipments|purchase-orders/{id}/attachments/{doc_id}` 的采购写角色 guard；
   - 补齐 `GET /invoices/{id}`、`invoices/{id}/available-po-items`、`contracts/{id}/attachments|ocr|versions`、`contracts-expiring`、`payment-schedule`、`approval/instances/by-biz`、`shipments|purchase-orders/{id}/attachments` 的角色与行级 scoping；
   - `POST /approval/preview`：对 `requester` 强制锁定 `requester_id = user.id`、`department_id = user.department_id` 并校验 `cost_center_id`；
   - `cerbos_client.py`、`field_authz.py`、`authz.py` 全部改为 **fail-closed**，同时在 `PROut` / `CostCenterOut` / `ItemOut` 序列化层显式做角色裁剪；
   - **文档权限改造**：解决 `documents.py` 中 `it_specialist` 与 `dept_manager` 读取 PR 附件被 403 拦死的问题（按关联 PR 可见性鉴权），并修复同 `content_hash` 多人上传归属覆盖问题；
   - **PAT 策略**：后端 `POST /me/tokens` 默认拒绝 `requester`（可由系统参数控制是否放开）。

---

## 决策 4：克制、精炼、有温度的 UX 方案（彻底去“AI 味”）

严格吸纳 UX 第三方评审意见，全面瘦身：

### 4.1 普通员工极简门户（`requester`）
- **去掉空荡荡的左侧 `<Sider>`**：主体居中 `max-width: 960px`，56px 精炼顶栏（左：水獭 Logo 回 `/purchase-requisitions`；右：克制的 `What's New` 更新入口、通知铃铛、头像菜单含个人设置/主题/语言/退出）。移除蓝色角色 Tag、`Ctrl+N` 快捷键劫持、全局搜索框；同步修正根路由 `/` 与 Logo 跳转逻辑避免 403 循环。
- **保留并打磨 `What's New`（祛“AI 味” ≠ 冰冷极简主义）**：不直接砍掉更新日志，而是优化其形式与受众相关性——采用更安静、克制的顶栏/菜单轻量入口（仅在有未读更新时亮轻提示点），并支持按受众筛选，面向普通员工展示与其切身相关的体贴改进，而非后台运维/采购技术细节。
- **「我的申请」列表（`PRList` — `requester` 视图）**：
  - 4 段精简筛选：`全部 | 处理中 | 需我处理 (N) | 已完成`（「需我处理」聚合草稿 + 被退回 + 已发货待确认收货）；
  - 仅 5 列：申请标题与单号（`MonoId` 副行）| 当前进度（`待采购核价 · 2h` / `运输中 · 去签收`）| 金额（`MonoNum`，未核价显示“待核价”）| 提交时间（`MonoNum`）| 单一主动作。

### 4.2 极简提单与退回重编页（`PRNew` & `PREdit` 共用一套组件）
- **砍掉**：顶部大流程条、大蓝色 5 条 `Alert` 填写指南、`<AIStreamButton>`（AI 润色）、保存草稿后弹出的 `<PRQuoteConfirmModal>`、收货区 `mica-field-flash` 闪烁动画、顶部卡与底部条重复显示的两遍总额、双日期框（只留单个可选的“期望到位日期”）、英文 `EA` 默认单位（面向员工提供中文单位或随目录只读）。
- **单张白卡，1px hairline 分隔 3 个扁平区**：
  1. **需求与明细**：3 段式类别切换 `IT 设备 | 软件 | 其他杂项`（选 IT 类时目录自动筛 IT 品防止混单，底部单行提示非 IT 杂项另提一单；搜到目录品时可自动联动类别）+ 期望到位日期；明细支持**原地组合输入**（搜公开标准目录品带出规格/参考价/单位；搜不到直接回车作为自由文本并展开一行轻量“型号/购买链接”，绝不弹建 SKU 窗）；申请标题在用户未手改时按第一行品名自动预填。
  2. **用途与收货**：2 行纯文本采购用途（无 AI 按钮）+ **默认 1 行折叠的收货与归属条**（`送到：北京总部 5F · 张三 138****0000 [修改]`；0 成本中心静默留空不报错，1 个成本中心静默展示，多个成本中心同行露一个紧凑单选）。
  3. **底部 `<StickyFormBar />`**：左 = 唯一一处汇总总额 + **1 行 12px 真实走向静默预告**（如 `提交后：IT 预审 → 采购核价 → 部门审批` 或 `标准品直通 · 送 李明 审批`）+ 自动保存微字；右 = `取消` | `存草稿` | `提交申请`。
- **复制历史 PR 与退回编辑**：后端与前端剥离 `supplier_id / expense_type_id / procurement_category_id` 及非公开 SKU；退回编辑页顶部单行展示退回人 + 退回原因。

### 4.3 申请详情页与两层极简进度条（`PRJourneyBar`）
- **头部 `<PageHeader>`**：主标题为人类可读的 `pr.title`，副标题为 `<MonoId>{pr.pr_number}</MonoId>` + `<StatusTag>`；右上角最多 2–3 个动作（如 `撤回` / `编辑` / `复制`）。
- **两层极简进度区**：
  - **第一层（横向进度条，高度 ≤ 52px）**：严格精简为实际经过的步骤（跳过的节点**直接不渲染**，不画灰色“跳过”占空位）；最后一步直接显示当前子状态词（如 `运输中`）；每节点下方**最多 1 行 12px 元信息**（已完成 `张伟 · 12-09`，进行中 Otter Brown `待李明 · 2h`，未开始留空）。
  - **第二层（紧贴其下的按需上下文条，1px hairline + 左侧 3px 语义边条）**：正常流转时不渲染；仅在有实质行动项或异常时出现（退回原因 + 去修改按钮 / IT 内部调拨领取方式与联系人 / 已发货的**「确认已收到」**主按钮 / 采购调价说明）。
- **主体内容**：申请明细卡（员工视角无供应商/内部履约黑话，所有金额与日期严格 Mono）+ 无边框紧凑 2 列基本信息卡（替代 16 格 `Descriptions bordered`）。

### 4.4 预审与审批体验闭环
- **IT 预审 & 采购初审操作区**：直接内嵌在 `PRDetail` 顶部卡片（含轻量「认领」按钮防 10 人/3 人撞单），**禁止 IT 跳 `PREdit`**；采购初审提供近 30 天该部门高频编码一键推荐。
- **部门负责人审批弹窗 & 飞书卡片**：补齐 2 行决策上下文（`成本中心 · CapEx/OpEx`、`IT 预审结论`、及核价变动对比 `员工估 ¥5,000 → 采购核价 ¥8,200`）；单一「退回」按钮点开后显式二选一（无静默默认）：`退回给申请人（修改需求）` / `退回给采购（调整编码/核价）`；补齐移动端底部审批栏的「退回」按钮。

---

## 决策 5：第二阶段预留——周期性服务支出（IDC / 网络线路 / 云服务）

**不在第一阶段实现**，但经第三方评审提前记录以下边界与架构债务，避免第一阶段埋雷：

1. **产品铁律**：只做**「合约履约与月度账单财务台账」**（合同有效期与续约提醒、月度服务/账单确认、超预算例外审批、发票与飞书付款闭环），**绝不做 FinOps 多云分账或 CMDB 机柜资产管理**。
2. **第一阶段需顺手避免的 5 颗结构性暗雷**：
   - `PaymentRecord.po_id` 当前 `NOT NULL`（`models/__init__.py:993`），第二阶段需改为可空 + CHECK（`po_id IS NOT NULL OR contract_id IS NOT NULL`）；
   - `Contract` 缺乏 `cost_center_id / department_id / expense_type_id / procurement_category_id / owner_id`，且未来需预留 `contract_cost_allocations`（多成本中心按比例分摊）与 `parent_contract_id`（续约/变更链）；第一阶段改 `scoping.py` 与 `activity_logs.py` 时绝不再强化 `Contract → PO` fail-open 假设；
   - `Invoice` / `InvoiceLine` 需在第二阶段解耦 `po_item_id` 强绑定；
   - IT 运维在第二阶段仅做“月度用量/服务验收确认（Service Acceptance）”，不越权触发付款执行，守住 SoD；
   - 第一阶段改动 `approval.py` 时顺手引入 `ApprovalBizType` 枚举并重构状态回写分发器，为第二阶段独立 `contract` / `recurring_bill` 审批铺路。

---

## 第一阶段实施里程碑与强制验收门禁

| 阶段 | 范围 | 核心交付与不可妥协验收门禁 |
|---|---|---|
| **M1：安全底线、主数据分级与冷启动准备** | 全仓 API 封堵 + 数据模型分级 + Fail-Closed | 修复全仓 7 类泄露旁路（`scoping.py` 解耦、`sku/*` 8 端点、`dashboard/*` 8 端点、`insights/*` 含季报缓存键、`search.py` 7 类实体、`ai/stream`、`items/{id}`、`pr/{id}/*`、`activity_logs.py`、`approval/preview`、既有无 guard 端点、Cerbos/authz fail-closed、文档权限、PAT 策略）；扩展 `perm-matrix.py` 覆盖全量端点并全绿；补齐历史共享地址回填与首批公开目录初始化脚本 |
| **M2：角色分离、标准品直通与 Triage 状态机** | `it_specialist` + Fast-Track + Triage + 撤回/收货 | Alembic 迁移、`core/roles.py`、`admin.py`/`flow.py`/`saml_jit.py` 7 角色对齐、IT 预审（含按行/整单内部调拨与认领）与采购补全（独立服务函数 + 行锁 + 冻结估算基线）、Fast-Track 自动直通、撤回/取消/删除加固、PR 脱敏收货端点、审批引擎多主体修复与定向退回下沉、并发与集成测试全绿 |
| **M3：极简员工门户与克制进度条** | 前端 `requester` 无 Sider 门户 + 极简提单/编辑 + `PRJourneyBar` + Triage/审批上下文 | 去 AI 味与去冗余改造、双轨行项组合编辑器、两层极简进度条、审批弹窗决策上下文与显式定向退回、PR 详情页一键确认收货、双语 i18n parity、前端单测全绿 |
| **M4：飞书卡片联动与全链路 E2E** | 飞书事件扩展 + Triage SLA 调度 + 端到端回归 | IT 预审/采购初审/内部满足/定向退回/发货待签收飞书卡片、基于 `triage_entered_at` 的独立 SLA 提醒、全角色 Playwright E2E 回归、更新用户手册 |

---

## 已拍板结论记录（Decision Log）

| 议题 | 最终拍板 |
|---|---|
| `it_buyer` 枚举兼容性 | 保留 DB 枚举值 `it_buyer`，仅改 UI 文案为「采购专员 / Buyer」；后端抽出 `core/roles.py` 集中管理角色集合 |
| `it_specialist` 建 SKU 与可见性 | 不开放 `POST /items`（由采购统一维护全局 SKU）；待审池全体 IT 可见+认领，审毕后仅经手人 + 本人/本部门可见；彻底断开 PR → PO/合同级联派生 |
| 采购初审负担优化 | 在 M2 落地「公开标准目录低值直通（Fast-Track Auto-Coding）」，满足条件免人工初审直接送审 |
| 采购核价大幅上浮策略 | **零新状态双阈值方案**：上浮 `≥ 30%` 且差额 `≥ ¥2,000` 时采购必填说明，飞书强提醒员工（审批前随时可撤回）+ 审批侧醒目对比原估与核价 |
| IT 预审部分现货 + 部分外采 | 在 `PRItem` 增加轻量 `fulfilled_internally: bool`，支持按行勾选库房现货内部满足，剩余外采行自然流转采购，全行内部满足则整单终态 `fulfilled_internally` |
| 普通员工 PAT 权限 | 后端 `POST /me/tokens` 默认禁止 `requester`（留系统参数开关） |
| `What's New` 保留与形式打磨 | **保留**（祛“AI 味”不等于冰冷极简），改用更安静克制的轻量入口并按受众展示对员工真正有用的更新 |
