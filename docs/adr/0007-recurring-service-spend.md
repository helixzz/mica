# ADR 0007 — 周期性服务支出（IDC / 网络线路 / 云服务 / SaaS 年框）与月度账单台账

## 状态

已定稿（经独立第三方双评审修订并拍板）· 开始按 P2-M1–P2-M3 实施 · 2026-12-09

## 背景

第一阶段（[ADR 0006](./0006-company-wide-intake-and-role-separation.md)，已于 v1.84.0 上线）完成了面向全公司的实物/软件采购入口、角色分离与安全防线。第二阶段旨在将公司持续性 IT 基础设施支出纳入同一套财务台账体系：

- **IDC 机柜与托管服务费**（固定月/季租 + 偶发电费/扩容）；
- **网络专线与带宽服务费**（固定月租或保底+弹性带宽）；
- **公有云服务费**（按量后付费，每月账单浮动，含外币美元结算）；
- **企业级 SaaS / 域名证书等年框续费**（周期性续约）。

对照当前仓库源码逐行审计，阻碍周期服务合同落地的核心矛盾在于全仓对 `po_id NOT NULL` 的深度假设，以及现有付款/发票/报表链路的多处隐蔽耦合：
1. `Contract.po_id`（`models/__init__.py:781`）与 `PaymentRecord.po_id`（`models/__init__.py`）非空，`ContractOut` / `PaymentOut` / `ContractCreateIn` / `PaymentCreateIn` 均为强非空 `UUID`；
2. 飞书付款审批（`services/feishu/payment_approval.py` 7 处）与付款申请单 Excel 模板（`services/document_templates.py:157-235, 774-824`）、定时到期提醒（`services/notifications.py:1101-1121`）、`services/flow.py`（9 处）均直接解引用 `po`；
3. `PaymentSchedule.actual_amount` 被 `build_summary` 直接当作「已付总额」汇总（`payment_schedule.py:201, 422`），绝不可复用于存放未付款的 IT 服务确认金额；
4. 发票模型（`Invoice` / `InvoiceLine`）无 `contract_id`、无 `service` 行类型且无 PO 时强制落 `CNY` 并永久卡在 `pending_match`；
5. 全仓 8 处合同/付款查询硬写 `Contract.po_id.in_(visible_po_ids)` 或 `get_contract` 对 `po is None` fail-open；
6. `dashboard.py:299` 存在预算已花费双算 Bug（`po_spend + pmt_spend`），且 `invoice_forecast` 与 `insights.py` 五大核心报表未统计无 PO 周期服务支出。

已确认的组织与业务边界：
- **单成本中心现实**：当前单笔合同与单笔付款均挂单一 `cost_center_id`，不做多比例拆单 UI；
- **线下已签约**：周期服务合同在线下完成法务签约，Mica 直接建档生效（免签约审批），专注**月度核账确认 + 异常预算例外审批 + 发票与飞书付款闭环 + 年中调价与续约提醒**；
- **异常规则灵活可扩展**：支持系统参数默认值 + 合同级覆写 + 可插拔规则函数列表。

---

## 核心设计原则

1. **产品铁律（绝不蔓延成 FinOps / CMDB）**：Mica 只做**「合约履约与月度账单财务台账」**，不做多云实例/Tag 分账或 IDC 机柜 U 位资产管理。
2. **复用 `PaymentSchedule` 作为唯一应付款原子，并严守三金额解耦**：不另建 `recurring_bills` 平行表，保证同一供应商的「PO 尾款 + 周期月租」可继续合并提交飞书付款审批；同时彻底解耦 `planned_amount`（预估/月租）、`confirmed_amount`（IT 服务确认实账）、`actual_amount`（实付完成金额）。
3. **严守职责分离（SoD）与全链路防绕过**：IT 责任人（`it_specialist`）仅负责名下/本部门周期合同的**月度服务/用量确认**，不可删改合同或发起付款；付款执行、飞书审批提交、飞书单关联三处入口统一强制拦截未确认或异常未批账单并锁定付款金额。
4. **UX 宪法（高效、精炼、有温度，拒绝“AI 味”）**：
   - 严格遵守 `docs/DESIGN.md` 五条铁律；不造套娃菜单、不做满屏横杠的「全部」宽表、不放 4 张大 KPI 卡、禁用任何“AI 智能核验/预警”话术；
   - `it_specialist` 侧边栏直达 **「周期账单」**（默认落地 6 列极简月度账单表），固定月租支持**零弹窗单点确认 + 5 秒 Undo 撤销 + 批量确认**，真正做到 3 分钟核完 5–10 张账单。

---

## 决策 1：数据模型增量与强制契约（迁移 `0073`）

### 1.1 `Contract` 独立化（`contracts` 表）

- `po_id` 改为 **`nullable=True`**；
- 新增字段：
  - `contract_type: String(32)`，默认 `'po_linked'`（`'po_linked'` | `'recurring_service'`）
  - `service_category: String(32) | None`（`'idc'` | `'network'` | `'cloud'` | `'saas'` | `'other_service'`）
  - `billing_mode: String(16) | None`（`'fixed'` | `'usage_based'`）
  - `billing_cycle: String(16) | None`（`'monthly'` | `'quarterly'` | `'annual'`）
  - `billing_day: Integer | None`（1–28，默认 1）
  - `estimated_period_amount: Numeric(18, 4) | None`（每期标准月租或按量月均预估基准，用于现金流预测，与预算红线分离）
  - `monthly_budget_cap: Numeric(18, 4) | None`（单期预算绝对上限红线，可空）
  - `mom_increase_pct_threshold: Numeric(8, 2) | None`（较上期环比涨幅阈值 %，空回退全局参数）
  - `mom_increase_min_abs_cny: Numeric(18, 4) | None`（环比涨幅最低绝对差额门槛，空回退全局参数，外币自动按汇率折算）
  - `exception_approval_mode: String(24)`，默认 `'auto_threshold'`（`'auto_threshold'` | `'always'` | `'never'`）
  - `auto_confirm_fixed: Boolean`，默认 `false`（仅 `fixed` 合同可选开启：到期前自动确认进入待付池，消除零价值点击）
  - `is_uncapped: Boolean`，默认 `false`（按量无封顶合同设为 `true`，跳过累计总额超额规则）
  - `cost_center_id: UUID FK -> cost_centers.id`、`department_id: UUID FK -> departments.id`、`expense_type_id: UUID FK -> lookup_values.id`、`procurement_category_id: UUID FK -> procurement_categories.id`、`owner_id: UUID FK -> users.id`
  - `parent_contract_id: UUID FK -> contracts.id`（续约链）、`renewal_reminder_days: Integer`（默认 60）
- 表级 CHECK 约束：
  - `contract_type = 'po_linked'`: `po_id IS NOT NULL`；
  - `contract_type = 'recurring_service'`: `company_id IS NOT NULL AND department_id IS NOT NULL AND cost_center_id IS NOT NULL AND owner_id IS NOT NULL AND service_category IS NOT NULL AND billing_mode IS NOT NULL AND billing_cycle IS NOT NULL`。

### 1.2 `PaymentSchedule` 三金额解耦与周期防重（`payment_schedules` 表）

- 新增字段：
  - `billing_period: String(16) | None`（规范格式 `YYYY-MM` / `YYYY-Q#` / `YYYY`，建立 partial unique index `uq_schedule_contract_billing_period` WHERE `contract_id IS NOT NULL AND billing_period IS NOT NULL`）
  - **`bill_number: String(64) | None`（唯一索引）**：单期月度账单财务追踪编号（供财务付款审批流使用，避免为 1–3 年框架合同每期人肉编“假合同号”）。默认在服务确认/自动确认时按 `system_parameters["bill.number_prefix"]`（未配则取 `{company.short_name or company.code}IV`）+ `YYYYMMDD` + 3 位当日自增号（如 `ACMEIV20261209001`，跨 `payment_schedules.bill_number` 与 `invoices.internal_number` 去重）自动生成，亦支持人工覆写；飞书付款审批优先传递 `bill_number` 并附框架合同号溯源。
  - **`confirmed_amount: Numeric(18, 4) | None`**（IT 服务确认后的本期应付实账；严禁写入 `actual_amount`！）
  - `service_confirmed_at: DateTime(timezone=True) | None`、`service_confirmed_by_id: UUID FK -> users.id | None`、`service_confirm_note: Text | None`、`bill_document_id: UUID FK -> documents.id | None`
  - `exception_status: String(24)`，默认 `'none'`（`'none'` | `'warn_only'` | `'pending_approval'` | `'approved'` | `'rejected'` | `'returned'`）
  - `exception_reasons_json: JSONB | None`
  - `active_approval_instance_id: UUID FK -> approval_instances.id (ON DELETE SET NULL) | None`（防并发审批 TOCTOU 越权）
  - `confirmation_version: Integer`，默认 `0`（每次确认/修正重提 +1）
- **三金额硬契约**：
  - `planned_amount` = 固定月租或按量预估基准；
  - `confirmed_amount` = 服务确认后的本期应付实账；
  - `actual_amount` = **仅付款完成后写入实付金额**（修复 `payment_schedule.py:201, 422` 仅汇总 `status in ('paid', 'partially_paid')`）；
  - 下游所有未付金额读取统一使用 `effective_amount = COALESCE(confirmed_amount, planned_amount)`。
- **操作禁令**：对 `recurring_service` 合同硬禁用覆盖式 `replace_schedule`（改用增量生成账期接口，按 `Contract` 行锁生成缺失 `billing_period`）；对已服务确认、异常审批中或关联活跃飞书审批的行硬禁止 `delete_schedule_item`（409）；所有周期账单操作按 `schedule.id`（UUID）寻址；关闭周期合同的 `total_mismatch` 告警。

### 1.3 `PaymentRecord` 与 `Invoice` 解耦

1. **`payment_records.po_id` 改为 `nullable=True`**，新增 CHECK：`po_id IS NOT NULL OR contract_id IS NOT NULL`。
   - 统一加锁序（`PaymentSchedule -> Contract`）串行化无 PO 付款编号分配（覆盖 `execute_schedule_item`、`submit_payment_approval`、`delete_payment`），防止并发撞 `payment_number` 唯一键；
   - 修复 `flow.py::confirm_payment` 回写 `schedule_item.status = 'paid'` 与 `actual_amount`；修复 `flow.py::update_payment` 跨合同 `None != None` 串账漏洞（改为严格比较 `(contract_id, po_id)` 对）。
2. **`invoices` 增加 `contract_id: UUID FK -> contracts.id (ON DELETE SET NULL) | None`**，**`InvoiceLineType` 新增 `SERVICE = "service"`**：
   - `create_invoice` 接受显式 `currency`（无 `po_item_id` 时优先继承 `contract.currency` 或请求体 `currency`，绝不强塞 `CNY`）；
   - 当所有行项均为非 `product`（如 `service`）且关联 `contract_id` 时，免三单 PO 行匹配直接落为 `InvoiceStatus.MATCHED`，彻底消除周期服务发票永久卡 `pending_match` 的问题；
   - `GET /invoices?contract_id=...` 同时匹配 `Invoice.contract_id == contract_id` 与 PO 关联发票；飞书自动入票对无 PO 合同写入 `contract_id` 与 `line_type="service"`；前端 `Payments.tsx` 补挂发票按 `payment.po_id ? getPO : getContract` 解析供应商。

---

## 决策 2：可插拔异常引擎、五重并发闭环与年中调价/续签

### 2.1 可插拔异常规则引擎（`services/recurring_spend.py`）

规则注册表 `BILL_EXCEPTION_RULES`（每条为独立纯函数）：
1. **`over_budget_cap`**：`contract.monthly_budget_cap is not None and confirmed_amount > contract.monthly_budget_cap`；
2. **`mom_spike`**：按 `billing_period` 降序查找上一期已确认/已付账单（跳过 `0` 元抵扣月不除零），同时满足涨幅 `≥ pct_threshold` 且**折算 CNY 后的绝对差额** `≥ min_abs_cny`（按系统汇率参数换算，防美元账单漏报）；
3. **`over_contract_total`**：当 `recurring.check_cumulative_total` 开启且 `not contract.is_uncapped` 且 `contract.total_amount > 0` 时，校验「已付 + 已确认未付（含审批中/待打款）+ 本期确认额 > `contract.total_amount`」。

### 2.2 五重并发与退回重提闭环

1. **服务确认 / 修正重提（`POST /payment-schedules/{schedule_id}/confirm-service`）**：
   - `SELECT ... FOR UPDATE` 锁 `PaymentSchedule`；拒绝已付/部分付、或已有关联活跃飞书审批/未取消付款记录的行（409）；
   - 调用 `approval_svc.cancel_pending_instances_for_biz(db, 'recurring_bill', schedule.id, reason='resubmitted')` 清理任何残余 `pending` 实例；
   - `confirmation_version += 1`，写入 `confirmed_amount`、`bill_document_id`、`service_confirm_note`；
   - 若先前为 `rejected` / `returned`，允许改金额重提，也允许**不改金额仅补必填业务说明**重提；
   - 运行异常规则引擎：命中且 `mode != 'never'`（或 `mode == 'always'` 且金额变动/首次提交）→ 创建 `ApprovalInstance(biz_type='recurring_bill', biz_id=schedule.id, company_id=contract.company_id, amount=confirmed_amount)`，写入 `schedule.active_approval_instance_id = inst.id`、`exception_status = 'pending_approval'`；否则置 `active_approval_instance_id = None`、`exception_status = 'warn_only' | 'none'`；
   - 写 `AuditLog(resource_type="contract", resource_id=str(contract.id), event_type="recurring_bill.confirmed" | "recurring_bill.resubmitted")`，完整记录轮次、金额 diff、命中规则与实例 ID。
2. **审批引擎升级（`services/approval.py`）**：
   - `ApprovalBizType` 新增 `RECURRING_BILL = "recurring_bill"`；
   - `act_on_task` 对 `recurring_bill` 禁止 `return_target="procurement"`；审批分配/决策通知与 `api/v1/approval.py` 待办列表正确使用 `contract.currency`、`contract.contract_number` + `billing_period` 与直达链接 `/contracts/{contract_id}`（修复 PR 硬编码 404 与 CNY 误显）；
   - `_sync_business_status` 改写为按 `biz_type` 分发，对 `recurring_bill` 先加 `FOR UPDATE` 锁并**校验 `schedule.active_approval_instance_id == instance.id and schedule.exception_status == 'pending_approval'`**（彻底封死 TOCTOU 竞态），映射完整三态：`approved → 'approved'`、`rejected → 'rejected'`、`returned → 'returned'`！
3. **付款门禁与金额锁定（4 处统一强制校验）**：
   - `execute_schedule_item`、`submit_payment_approval`、`link_existing_feishu_approval`、`list_pending_schedules_for_feishu` 统一要求周期账单满足：
     `(service_confirmed_at IS NOT NULL OR auto_confirm_ready)` AND `exception_status IN ('none', 'approved', 'warn_only')` AND `effective_amount > 0`；
   - 付款金额严格锁定等于 `confirmed_amount`（超容差必须打回重新服务确认并重跑异常引擎，禁止在付款端静默改大金额绕过审批）。
4. **年中变更月租/预算 vs 到期续签（两个独立动作）**：
   - **年中变更（`POST /contracts/{id}/amend-recurring`）**：写 `ContractVersion(change_type='amendment')`，更新 `estimated_period_amount` / `monthly_budget_cap` / 异常规则，并可选同步刷新自指定 `effective_period` 起所有未确认账期（`status='planned' AND service_confirmed_at IS NULL`）的 `planned_amount`，历史已确认/已付账期绝不动；
   - **到期续签（`POST /contracts/{id}/renew`）**：创建新合同写 `parent_contract_id`，自动推算新起止日期并继承主体/供应商/成本中心/责任人/规则；原合同保持 `active` 直至最后一期结清或到期，但续签提醒查询自动排除已有 `active` 子合同的旧合同。

---

## 决策 3：全仓 `po_id` 兼容、权限收口与报表口径统一

1. **全仓 `po_id=None` 安全审计清单（P2-M1 必改项）**：
   - `schemas/__init__.py`：`ContractOut.po_id`、`PaymentOut.po_id`、`ContractCreateIn.po_id`、`PaymentCreateIn.po_id` 改为 `UUID | None`；
   - `services/feishu/payment_approval.py`（7 处）与 `services/document_templates.py::generate_payment_document / build_context`：全面支持 `po is None` 时从 `contract` 读取 `company_id`、`supplier_id`、`currency`、`contract_number`、`cost_center`（含 `is_rd` 判定）；
   - `services/flow.py`（9 处）：`create_contract`、`link_po_contract`（禁止关联周期合同）、`update_contract`、`transition_contract_status`、`create_payment`、`update_payment`、`delete_payment`、`confirm_payment`、`delete_contract`（拦截在途付款/飞书审批/异常审批）；
   - 外围模块修复：`services/notifications.py:1101-1121`（修复无 PO 合同导致到期提醒任务雪崩，并同步通知 `owner_id`）、`services/contracts.py:363`、`api/v1/delivery_plans.py:42`（禁止对周期合同建交付计划）、`services/export_excel.py:138`、`services/export_datasets.py:1421`、`api/v1/supplier_portal.py:137`、`api/v1/flow.py:888`。
2. **全仓行级权限统一收口**：
   - `core/scoping.py::visible_contract_id_subquery` 合并两支：`po_linked` 走商业 PO 可见性；`recurring_service` 对 `FULL_ACCESS_ROLES` 全见，`dept_manager` 见本部门，`it_specialist` 仅见 `owner_id == user.id OR department_id == user.department_id`，`requester` 不可见；
   - 全仓替换裸 `Contract.po_id.in_(visible_po_ids)`：`flow.py::list_contracts` & `get_contract`（修复 fail-open 与误用 `visible_pr_filter`）、`contracts.py::search_contracts`、`preview.py::_preview_contract`、`export_datasets.py`、`export_excel.py`；
   - 封堵：`GET /contracts/{id}/linked-pos` 补合同可见性校验、`GET /invoices/{id}` 补行级校验、`GET /approval/instances/by-biz` 支持 `recurring_bill` 按合同可见性放行、`GET /feishu/payment-approvals*` 补 `dept_manager` 行级校验与禁止越权 sync、`dashboard.py::payment_calendar` 纳入 `Contract.department_id`、`activity_logs.py` 合同/发票/付款无 PO 记录走合同可见性。
3. **修复 `dashboard.py:299` 双算 Bug & 统一报表口径**：
   - `dashboard.py::budget_summary` 改用已确认 `PaymentRecord` 按 `COALESCE(payment_date, created_at::date)` 归期并按汇率折算为 CNY，同时聚合 PO 付款（经 `PR.cost_center_id`）与无 PO 周期合同付款（经 `Contract.cost_center_id`）；`expiring_contracts_30d` 过滤 `status == 'active'` 且无活跃续签子合同；
   - `payment_schedule.py::invoice_forecast` 将周期服务已确认/计划账单并入 `invoiceable`；
   - `insights.py` 五大核心接口（`budgets/execution`、`supplier-scorecard`、`category-trends`、`quarterly-summary`、`anomaly-wall` 含修复硬编码 `/purchase-requisitions` 链接）及 `cash-flow-forecast`（使用 `COALESCE(confirmed_amount, planned_amount)` + 补全外币与行级过滤）全面纳入周期服务合同支出！

---

## 决策 4：克制直达的 UX 方案（吸纳反 AI 味评审）

1. **导航与角色落点**：
   - 采购/财务/管理员：**侧边栏零新增**；`/contracts` 顶部 2 个平级主 Tab：`合同台账`（工具栏二段 `Segmented`：`订单合同 | 周期服务`，砍掉满屏横杠的「全部」与占半屏的黄色临期大卡，改为 1 行轻提示 `N 份即将到期 [筛选]`）+ `月度账单`（角标仅显本月待处理/异常数）。
   - `it_specialist`：侧边栏新增 **`周期账单`**，直落 `/contracts?tab=bills`（0 次二次点击），另一 Tab 仅见自己负责/本部门的 `服务合同`（彻底隐藏订单合同、AI 扫描建档、导出与删除）。
2. **「月度账单」6 列极简工作台（一屏 5–10 行无横向滚动，无 4 张 KPI 大卡）**：
   - 顶部单行：月份切换 `< 2026-12 >` + `全部 | 待处理 | 异常` + 1 行紧凑汇总 + 仅勾选后出现的主 CTA（IT `批量确认 (N)` / 采购 `合并发起付款 (N)`）；默认按 `已退回 > 待确认 > 异常审批中 > 待付款 > 付款中 > 已付款` 排序；
   - 6 列：`服务与供应商` | `账期 / 到期日 (Mono)` | `金额（预估 / 本期，Mono + 客观偏差副文）` | `状态（单一线性 StatusTag dot）` | `单据（账单/发票快捷预览）` | `操作（每行 1 主按钮 + ...）`；
   - **体贴交互**：固定月租行内**单点「确认」零弹窗 + 5 秒 Undo Toast**；按量浮动弹窗输入金额瞬间在框下实时提示是否超上限并自动将说明切为必填；退回态行内直接展示 1 行驳回摘要，允许不改金额仅补说明重提；采购侧提供「催办责任人」。
3. **周期合同详情页 & 录入表单**：
   - 详情页砍掉「交付计划」「发货与签收」「关联采购单」3 个实物空壳 Tab，默认第 1 Tab 为 **`月度账单`**，共 4 Tab（`月度账单 | 合同与计费规则 | 付款与发票 | 版本与活动`）；页头 1 行次级文字展示 `公有云 · 按量月结 · 负责人 张三`，不贴一排彩标；
   - 录入表单分 3 组 `<FormSection>`，第 3 组「异常与续约规则」**默认折叠为 1 行默认策略摘要**，常规合同 30 秒录完；年中扩缩容走专属「变更月租/预算」弹窗，到期走「一键续签」。

---

## 实施里程碑（3 个清晰阶段）

| 阶段 | 范围 | 核心交付与不可妥协验收门禁 |
|---|---|---|
| **P2-M1：底座解耦、规则引擎、飞书付款与报表口径** | 迁移 `0073` + `recurring_spend.py` + `po_id` 全仓可空 + 审批分发 + 飞书模板 + 权限收口 + Dashboard/Insights 统一 | 无 PO 周期合同端到端走通：建档 → 批量生成账期 → IT 确认（正常/异常/退回重提/并发竞态）→ 异常审批 → 发票入账（含外币与 `service` 行）→ 付款执行 & 飞书付款审批（含 Excel 付款单生成）→ 年中调价与续签 → 预算/Insights/到期提醒全绿 |
| **P2-M2：周期服务与月度账单前端** | `/contracts` 两 Tab + 6 列月度账单工作台（固定月租零弹窗+Undo / 浮动实时预判 / 批量确认 / 合并付款）+ 周期合同详情/录入/调价/续签 + `it_specialist` 直达导航 + `Payments.tsx` 无 PO 补票修复 | 严守 `docs/DESIGN.md` 与双语 i18n parity、前端单测（含月度账单确认与异常预判测试）+ `tsc` + `vite build` 全绿 |
| **P2-M3：定时提醒、全量回归与上线实测** | 调度器月度出账前提醒与到期续约提醒（排除已续签旧合同）+ 扩展 `perm-matrix.py` + 发版部署与线上 E2E | `health.sh` Alembic `0073` 验证、OpenAPI 端点验证、线上功能与权限实测 |

---

## 待主人确认的 2 个小细节（确认后即定稿开工）

1. **固定月租「自动确认」可选开关（`auto_confirm_fixed`，默认关闭）**：除了固定月租支持「单点零弹窗确认 + 5 秒撤销 + 勾选批量确认」之外，是否顺手保留合同级可选开关 `auto_confirm_fixed`（仅对财务认可按合同直付的纯固定月租由采购显式勾选，到期自动进入待付池）？
2. **报表统一节奏**：是否随 P2-M1/M2 同步把 `dashboard.py`（修双算 Bug + 汇率折算）+ `invoice_forecast` + `insights.py` 五大报表全部纳入周期服务支出，一次性做到大盘数据真实无漏算？（推荐：同步做完，避免出现“系统里录了云和 IDC，大盘却看不见”的割裂感！）
