/**
 * What's new — the human-readable version history.
 *
 * Kept as data rather than i18n keys: this list grows with every release and
 * would bloat common.json. Each entry carries its own zh/en text, chosen at
 * render time from the active language.
 *
 * Write these from the *user's* point of view — what they can now do, in words
 * they would use. Migrations, tests and refactors belong in CHANGELOG.md.
 */
export type ReleaseKind = 'new' | 'fix' | 'improvement'

export interface ReleaseItem {
  kind: ReleaseKind
  zh: string
  en: string
}

export interface Release {
  version: string
  date: string
  items: ReleaseItem[]
}

export const RELEASES: Release[] = [
  {
    version: '1.93.1',
    date: '2027-01-03',
    items: [
      {
        kind: 'fix',
        zh: '修改采购订单行的数量、单价、名称或规格后，现在能正确保存。此前修改会丢失，订单总额却会变化。',
        en: 'Changes to the quantity, price, name or specification of a PO line are now saved. Previously they were lost while the order total still changed.',
      },
      {
        kind: 'fix',
        zh: '采购申请全部生成订单后，状态会变为「已生成订单」，不再停在「部分生成订单」。已有的申请不会自动更正。',
        en: 'A requisition now becomes "Converted to PO" once everything on it has been ordered, instead of staying "Partially converted". Existing requisitions are not corrected automatically.',
      },
      {
        kind: 'fix',
        zh: '到货批次的每一行只显示本行的收货数量，快速收货不再漏掉未收的行。',
        en: 'Each line of a delivery batch now shows only its own received quantity, and quick receive no longer skips outstanding lines.',
      },
      {
        kind: 'fix',
        zh: '删除发票后，订单的已开票数量和金额会同步减少，重新录入时不再误报超额开票。',
        en: 'Deleting an invoice now reduces the invoiced quantity and amount on its order, so entering it again no longer triggers an over-invoicing warning.',
      },
      {
        kind: 'fix',
        zh: '月度账单可以把连续几个账期一起平移，不再误报账期重复。',
        en: 'Consecutive monthly billing periods can now be shifted together without a false "duplicate" error.',
      },
    ],
  },
  {
    version: '1.93.0',
    date: '2026-12-28',
    items: [
      {
        kind: 'fix',
        zh: '修复关闭采购订单后在采购申请编辑页变更「我司采购主体」或修改报价时触发 500 报错的问题：保存明细现在原地更新并保留行关联，同时防止已作废订单影响收货进度展示。',
        en: 'Fixed a 500 error when changing the purchasing entity or modifying quotes on a requisition after closing a PO: line items are now updated in place to preserve links, and cancelled POs are excluded from fulfillment and receipt tracking.',
      },
      {
        kind: 'new',
        zh: '采购申请详情页新增「变更采购主体」快捷按钮，无需进入完整编辑表单即可单独切换主体；「生成采购订单」弹窗也支持为本次新订单临时指定采购主体。',
        en: 'Added a quick "Change entity" action on PR details to switch the purchasing entity without touching line items, and an optional entity override selector in the Convert to PO modal.',
      },
    ],
  },
  {
    version: '1.92.2',
    date: '2026-12-25',
    items: [
      {
        kind: 'improvement',
        zh: '恢复「生成财务付款表」直达按钮：合同/PO 付款计划行不再将其藏在「更多」菜单中，付款管理「待发起付款」与月度账单工作台也已补齐入口，方便线下流程导出 Excel 付款表，并对齐角色权限。',
        en: 'Restored the direct "Generate Finance Payment Form" button on contract/PO payment schedules (no longer tucked into the overflow menu), added entries to the Payments eligible-schedules tab and Monthly Bills row menu for offline workflows, and aligned button visibility with backend permissions.',
      },
    ],
  },
  {
    version: '1.92.1',
    date: '2026-12-24',
    items: [
      {
        kind: 'fix',
        zh: '全面排查并补全普通员工「发起采购申请」按钮显示 `button.add_item` 及全站前后端 100+ 处遗漏的中英文 i18n 翻译键，并新增静态键覆盖测试防止再漏。',
        en: 'Fixed missing translation keys including `button.add_item` in Employee PR Form and over 100 frontend/backend static & dynamic i18n keys, with automated CI coverage guards.',
      },
    ],
  },
  {
    version: '1.92.0',
    date: '2026-12-24',
    items: [
      {
        kind: 'new',
        zh: '管理员现可在「后台管理 → 用户管理」临时切换为非管理员用户视角排查权限与数据可见性问题，配备顶部警示横幅、一键退出、单标签页隔离与完整的双身份审计追溯。',
        en: 'Administrators can now temporarily act as an active non-admin user from User Management to troubleshoot visibility and permissions, with tab-scoped isolation, a sticky exit banner, and dual-identity audit trails.',
      },
    ],
  },
  {
    version: '1.91.0',
    date: '2026-12-24',
    items: [
      {
        kind: 'fix',
        zh: '修复长合同号发起飞书付款审批时可能触发 500 并导致重复提交的问题：新增提交前防重、客户端幂等键及飞书在途孤儿单据自动检测，避免偶发失败引发重复扣款或重复审批。',
        en: 'Fixed a 500 error on long contract numbers during Feishu payment submission and added idempotency keys plus pending remote-instance duplicate guards to prevent duplicate submissions.',
      },
      {
        kind: 'new',
        zh: '月度账单工作台现支持单条修改与一键「批量账期回退 1 月」（并在核对填报金额时可顺手修改所属账期），方便将 12 月底支付的 11 月账单准确归属到 2026-11 账期。',
        en: 'Added inline and batch (-1 month) billing period editing on the Monthly Bills workbench (and during bill confirmation) so arrears bills paid at month-end map cleanly to their true service month.',
      },
    ],
  },
  {
    version: '1.90.1',
    date: '2026-12-23',
    items: [
      {
        kind: 'fix',
        zh: '修复在 PAM Gateway 模式下发起飞书付款审批时，未列入模板可见人列表的审批候选人（如 Felix Hao、Anna Liu、Zhiyi Ren）仍显示 `ou_...` 原始 ID 的问题，现所有候选人均可正确显示姓名。',
        en: 'Fixed remaining raw `ou_...` IDs in the Feishu payment approval approver picker for candidates not listed in template viewers by recovering their tenant user IDs from recent instances.',
      },
    ],
  },
  {
    version: '1.90.0',
    date: '2026-12-22',
    items: [
      {
        kind: 'new',
        zh: 'IT 预审正式解耦为「一级 Helpdesk 预审 + 二级主管兜底」分级处理池：管理员可在「审批规则」页面自由指定 L1/L2 预审人员及提醒阈值；不在名单内的 IT 专员不再收到无关的员工预审单或提醒，即使 L1 成员持有普通员工账号也能直接完成库存预审而不越权查看商业订单。',
        en: 'Decoupled IT pre-review into a configurable L1/L2 reviewer pool (in Approval Rules): non-pool IT specialists no longer see or get alerted for unrelated pre-reviews, while designated L1/L2 reviewers can triage IT/software requests regardless of base role without exposing commercial POs/contracts.',
      },
      {
        kind: 'fix',
        zh: '修复预审超时提醒每 2 小时重复刷屏的问题，升级为去重的「L1 温和催办 → L2 超期升级兜底」两级通知节奏。',
        en: 'Fixed duplicate 2-hour triage reminder spam by introducing deduplicated L1 reminders and L2 escalation alerts.',
      },
    ],
  },
  {
    version: '1.89.2',
    date: '2026-12-22',
    items: [
      {
        kind: 'fix',
        zh: '修复切换 PAM Gateway 后「发起飞书付款审批」弹窗中默认审批人残留旧应用 ID 导致提交报错、以及部分候选人仅显示原始 ID 的问题；同时修复网关事件回调中嵌套单号的解析与后台定时同步配置同步延迟。',
        en: 'Fixed stale cross-app approver open_ids and unresolved approver names in the Feishu payment approval modal under PAM Gateway, plus nested webhook instance_code extraction and scheduler config cache TTL.',
      },
    ],
  },
  {
    version: '1.89.1',
    date: '2026-12-18',
    items: [
      {
        kind: 'fix',
        zh: '修复采购申请编辑/发起界面填写收货地址后点击「收起」导致摘要消失且保存不生效的问题：收起地址栏后即可实时预览已填写的收货信息并正常保存，未展开地址栏直接保存时也会完整保留原有地址。',
        en: 'Fixed an issue where collapsing the delivery address panel in employee purchase requisitions cleared the summary and dropped the address on save; collapsed edits and existing addresses are now preserved reliably.',
      },
    ],
  },
  {
    version: '1.89.0',
    date: '2026-12-18',
    items: [
      {
        kind: 'new',
        zh: '飞书集成新增「IT Feishu PAM Gateway」审批通道：系统管理 → 飞书集成支持在直连飞书应用与 PAM Gateway 之间无缝切换，内置 OAuth 轮换凭证加密存储、附件上传、事件回调接收及一键连通性/订阅自检；IM 通知与飞书卡片审批保持独立运行。',
        en: 'Added IT Feishu PAM Gateway transport for approval workflows in Admin → Feishu Integration, with AEAD-encrypted OAuth token rotation, attachment upload, idempotent webhook ingestion, and live diagnostics while keeping IM notifications and interactive card approvals independent.',
      },
    ],
  },
  {
    version: '1.88.0',
    date: '2026-12-14',
    items: [
      {
        kind: 'new',
        zh: '系统管理新增「消息投递日志（发件箱）」：支持按状态（已送达 / 投递失败 / 待投递）和关键词搜索每条审批与业务通知的飞书投递状态、message_id 回执、失败报错原文及未绑飞书标识，并支持管理员一键手动重试补发。',
        en: 'Added Notification Outbox in Admin console: inspect Feishu delivery status, message_id receipts, failure diagnostics, and unbound-account badges with status/keyword filters and one-click manual retry.',
      },
    ],
  },
  {
    version: '1.87.1',
    date: '2026-12-14',
    items: [
      {
        kind: 'improvement',
        zh: '采购申请详情页的进度条与基本信息栏现已实时展示当前审批节点与待审批人姓名（如「审批 · IT 办公室负责人审批」「待 Kenway Xiao · 7h」），方便申请人与同事快速了解进度与催办。',
        en: 'PR detail info table and journey bar now display the live approval stage name and current pending approver(s) so requesters always know who holds the approval.',
      },
    ],
  },
  {
    version: '1.87.0',
    date: '2026-12-14',
    items: [
      {
        kind: 'new',
        zh: '采购订单详情页新增「关闭订单」功能：支持采购专员填写关闭原因后安全关闭未履约订单，自动释放需求数量并将原采购申请退回至「补充/修改报价」状态（可选是否重走审批），方便修改采购主体、供应商或单价后重新转单。',
        en: 'Added "Close Order" on PO detail: buyers can close unfulfilled POs with a mandatory reason, releasing fulfillment links and reopening the source PR to quote editing (with optional re-approval) to update the purchasing entity, supplier, or pricing.',
      },
      {
        kind: 'improvement',
        zh: '采购初审与核价面板（PRTriagePanel）同步开放「采购主体（company_id）」选择，采购专员初审阶段即可一并调整下单主体。',
        en: 'Enabled editing the purchasing entity (company) directly inside the Procurement Triage panel.',
      },
    ],
  },
  {
    version: '1.86.1',
    date: '2026-12-11',
    items: [
      {
        kind: 'fix',
        zh: '修复审批规则指定「特定审批人（approver_user_id）」在跨主体提交采购单时被标准化流程丢弃、进而触发 no_approver_found 500 报错的问题。',
        en: 'Fixed specific stage approvers (approver_user_id) being stripped during stage normalization and added cross-company admin fallback to prevent no_approver_found errors.',
      },
    ],
  },
  {
    version: '1.86.0',
    date: '2026-12-10',
    items: [
      {
        kind: 'new',
        zh: '周期服务合同权限全面收紧并新增「备份确认人 / 协作者」：IT 专员及业务线责任人仅能查看和确认本人负责或受邀协作的周期合同与账单（不再按部门全量放开），普通未挂合同员工保持默认不可见。',
        en: 'Hardened recurring contract permissions with backup collaborators: IT specialists and designated business owners see and confirm only contracts they own or collaborate on, while unassigned employees remain strictly denied.',
      },
      {
        kind: 'improvement',
        zh: '强化周期账单异常审批职责分离（SoD）：禁止账单确认人自审本人提交的超预算/环比异常申请（冲突时自动升级至其他审批人），并同步收紧飞书付款审批记录的跨部门读取与同步权限。',
        en: 'Enforced separation of duties on recurring bill exception approvals (preventing self-approval with automatic escalation) and added row-level scoping to Feishu payment approval reads.',
      },
    ],
  },
  {
    version: '1.85.2',
    date: '2026-12-09',
    items: [
      {
        kind: 'improvement',
        zh: '合同管理页面扁平化重构为单层 Tab（订单合同 · 周期服务 · 月度账单），去除两层嵌套筛选；周期服务列表换用专属列（服务与供应商 / 结算周期 / 单期金额与上限 / 到期日不折行），视觉更清爽直达。',
        en: 'Flattened the Contracts page into a single-level tab bar (PO Contracts · Recurring Services · Monthly Bills) with tailored columns for recurring contracts and non-wrapping date cells.',
      },
    ],
  },
  {
    version: '1.85.1',
    date: '2026-12-09',
    items: [
      {
        kind: 'new',
        zh: '周期服务合同新增「按双月（bimonthly）」结算周期支持，覆盖双月一付的网络线路与托管服务账单。',
        en: 'Added bi-monthly (every 2 months) billing cycle support for recurring service contracts.',
      },
    ],
  },
  {
    version: '1.85.0',
    date: '2026-12-09',
    items: [
      {
        kind: 'new',
        zh: '周期性服务支出与月度账单台账上线：支持将 IDC 机柜、网络专线、公有云与 SaaS 年框作为独立周期服务合同统一管理（无需再每月虚构 PR/PO），按月自动生成账单并自动分配独立财务账单追踪号。',
        en: 'Recurring service spend & monthly bills workbench: manage IDC racks, network lines, cloud services, and SaaS agreements as PO-free recurring contracts with automatic monthly schedules and per-period financial bill tracking numbers.',
      },
      {
        kind: 'new',
        zh: '高效的月度核账与灵活异常审批：IT 专员侧边栏直达「周期账单」，固定月租支持零弹窗单点确认（5 秒可撤销）与勾选批量确认，按量浮动账单输入金额即时预判是否超上限；超预算或环比异常自动送审，合规账单直接衔接发票与飞书付款审批，并支持年中变更月租与一键续签。',
        en: 'Streamlined monthly verification & exception approvals: IT specialists jump straight to Recurring Bills with one-click fixed-rent confirmation (5s undo) and batch confirm; over-cap or MoM-spike bills route to exception approval while compliant bills flow straight into invoicing and Feishu payments, plus mid-term amendments and one-click renewal.',
      },
      {
        kind: 'fix',
        zh: '修复仪表盘预算统计中 PO 实付金额被重复计算的问题，并将周期服务支出纳入预算执行、现金流预测、待开票预测与数据洞察报表。',
        en: 'Fixed budget actual-spend double counting on the Dashboard and unified recurring service spend across budget execution, cash-flow/invoice forecasts, and Insights.',
      },
    ],
  },
  {
    version: '1.84.0',
    date: '2026-12-09',
    items: [
      {
        kind: 'new',
        zh: '全员采购体验上线：普通员工拥有清爽的居中门户与极简提单页，支持从公开标准目录选品或直接自由文本描述需求，自动带出收货与归属信息，并在详情页提供清晰的全流程进度条与一键「确认已收到」。',
        en: 'Company-wide employee portal: ordinary employees now get a focused intake portal supporting both public catalog picks and free-text requests, auto-filled delivery/ownership, a transparent journey bar, and one-click delivery confirmation.',
      },
      {
        kind: 'new',
        zh: '新增「IT 专员」角色与 IT/采购前置预审流：支持 IT 预审核库存（按行或整单内部调拨满足）、高频低值标准品自动补全编码直通审批、申请撤回，以及部门负责人审批时的决策上下文与定向退回（退申请人或退采购）。',
        en: 'Added IT Specialist role and pre-approval triage: IT can verify stock and fulfill lines internally, standard catalog items fast-track straight to approval, requesters can withdraw pending requests, and approvers get richer context plus directed returns.',
      },
      {
        kind: 'improvement',
        zh: '全面加固面向全员的数据隔离防线：预算、供应商名录、历史成交底价、机房受限地址、内部 SKU 与商业单据均实现后端严格按角色隔离。',
        en: 'Hardened company-wide data isolation: budgets, supplier directories, historical PO prices, restricted facility addresses, internal SKUs, and commercial orders/contracts are strictly role-scoped on the backend.',
      },
    ],
  },
  {
    version: '1.83.0',
    date: '2026-12-08',
    items: [
      {
        kind: 'improvement',
        zh: '全站表单版式与暗色视觉层次大幅升级：PR 创建/编辑重构为 5 组清晰分区与紧凑账册明细表，全站 52 处冗长字段说明收入标题旁 `?` 悬浮提示，必填校验报错完整恢复，暗色输入框层次更清晰。',
        en: 'Major form design overhaul: rebuilt PR create/edit into 5 crisp sections with a compact line-item ledger and sticky action bar, migrated 52 inline help walls into `?` tooltips, and refined dark-mode input wells.',
      },
      {
        kind: 'fix',
        zh: '彻底修复长期存在的「检测到 刚刚 的未保存草稿」误报：自动暂存现在仅在底栏安静显示“草稿已自动暂存 HH:mm”，仅当存在上次遗留的真实草稿时才以暖色横幅提示恢复。',
        en: 'Fixed the false "unsaved draft from just now" banner: current-session saves now show quietly in the sticky footer while restore prompts appear only for real prior-session drafts.',
      },
    ],
  },
  {
    version: '1.82.1',
    date: '2026-12-07',
    items: [
      {
        kind: 'fix',
        zh: '修复数据洞察页在供应商尚无交货天数记录时报错 500 的问题，并为所有洞察面板补齐空数值保护与独立错误边界隔离。',
        en: 'Fixed an Insights page crash when suppliers have null delivery metrics, and added null-safe formatting plus per-panel error boundaries.',
      },
    ],
  },
  {
    version: '1.82.0',
    date: '2026-12-07',
    items: [
      {
        kind: 'new',
        zh: '全站升级页内 PDF/图片在线预览抽屉：发票原件、合同、PO 附件、发货签收单与飞书回单均可免下载直接对照查看；全站悬浮预览现已覆盖供应商、搜索、通知、SKU、审计日志等全部盲区，并新增一键复制单号与“钉住浮窗”对照模式。',
        en: 'Added an in-page PDF/image preview drawer across Invoices, Contracts, POs, Shipments, and Feishu receipts; expanded hover previews site-wide with one-click copy ID and Pin-to-compare mode.',
      },
      {
        kind: 'improvement',
        zh: 'PO / 发票 / 付款 / PR 四大台账全面上线顶部即时搜索、快捷状态胶囊与返回记忆；审批中心支持批量批准、「通过并审下一条」与已处理历史；发货批次支持一键签收，PO 进度条直显未付/未开票差额。',
        en: 'Added instant search, quick filters, and URL state persistence across PO/Invoices/Payments/PR lists; upgraded Approvals with batch approve, Approve & Next, and History; added one-click shipment receiving and real balance readouts on PO progress.',
      },
      {
        kind: 'improvement',
        zh: '补传发票与先票付款接入 AI 自动识别；发票详情新增关联订单/付款核销卡片与一键智能匹配；合同详情新增「付款与发票」Tab；⌘K 全局搜索支持键盘上下回车跳转，通知铃铛点击后自动收起。',
        en: 'Wired AI invoice OCR into payment attach flows; added linked PO/payments cards and auto-match on Invoice Detail, Payments & Invoices tab on Contract Detail, full keyboard nav in ⌘K search, and auto-closing notification popover.',
      },
    ],
  },
  {
    version: '1.81.0',
    date: '2026-12-07',
    items: [
      {
        kind: 'new',
        zh: '发票详情页新增「补传附件」「替换原件」与「删除多余附件」功能，支持一键把错传或受损的发票 PDF 替换为清晰原件，全程留痕审计。',
        en: 'Added Add Attachment, Replace File, and Remove Attachment controls on the Invoice Detail page for one-click replacement of invoice PDFs with full audit logging.',
      },
    ],
  },
  {
    version: '1.80.2',
    date: '2026-12-07',
    items: [
      {
        kind: 'improvement',
        zh: 'PDF 上传压缩升级为“基于内容实质检测”：仅对大于 1 MB 且无文字层的纯图像扫描件执行压缩，所有含文字层的电子 PDF（发票、合同、报价单、签收单）与数字签章文件一律原字节无损保存。',
        en: 'Upgraded PDF compression to content-based detection: only heavy (>= 1 MiB) image-only scans are compressed; all text-bearing digital PDFs and signed documents are preserved bit-for-bit.',
      },
    ],
  },
  {
    version: '1.80.1',
    date: '2026-12-07',
    items: [
      {
        kind: 'fix',
        zh: '紧急修复：彻底禁止对电子发票、回单、带数字签章/内嵌 XML 及小于 1 MB 的 PDF 进行压缩重编码，根治数电发票导出中文乱码、字距错位与签章破坏问题；同时优化单行 PO 发票自动带入数量并完成三单匹配。',
        en: 'Critical fix: disabled PDF re-encoding for invoices, receipts, digitally signed/embedded-XML/CJK-CID PDFs, and PDFs under 1 MiB to prevent garbled Chinese fonts and broken layouts; added automatic PO line 3-way matching for single-line POs.',
      },
    ],
  },
  {
    version: '1.80.0',
    date: '2026-12-07',
    items: [
      {
        kind: 'new',
        zh: '发起飞书付款审批时现场上传的新发票文件，现已自动识别税额与 20 位发票号并同步入库到 Mica「发票」台账，同时自动关联到对应付款记录。',
        en: 'New invoice files uploaded during Feishu payment submission are now automatically extracted, added to Mica Invoices with tax breakdown, and linked back to the payment record.',
      },
      {
        kind: 'fix',
        zh: '修复「付款记录」列表「票据时点」列未展示已核销/待补票状态的问题，现在可直接悬停预览已关联发票或一键补传发票。',
        en: 'Fixed missing invoice timing status on the Payments list so settled invoices (with hover preview) and pending invoice countdowns display properly.',
      },
    ],
  },
  {
    version: '1.79.1',
    date: '2026-12-07',
    items: [
      {
        kind: 'improvement',
        zh: '由 Mica 自动发起的飞书付款审批单现会在申请事由末尾自动标注「（由 Mica 采购管理系统为用户 XXX 自动发起）」，方便审批人识别来源；同时加固审批候选人名称解析，避免内置 admin 遮蔽实名同事。',
        en: 'Feishu payment approvals initiated from Mica now automatically append an origin footnote identifying the submitting user, and approver labels prioritize named colleagues over the built-in admin account.',
      },
    ],
  },
  {
    version: '1.79.0',
    date: '2026-12-07',
    items: [
      {
        kind: 'improvement',
        zh: '数据洞察页大规模重构：彻底消除全部 9 个面板的双层卡片嵌套与重复标题，空间利用率大幅提升；新增视角快切（执行与交付 / 财务与风控 / 供应商与品类）、半宽/全宽切换、真实刷新与「恢复推荐布局」。',
        en: 'Major Insights workbench overhaul: eliminated double-nested cards across all 9 panels, added category view tabs, 50%/100% panel width toggle, real refresh controls, and one-click Reset to Recommended Layout.',
      },
      {
        kind: 'fix',
        zh: '修复工作流看板审批任务死链与在途 PO 遗漏、交付日历逾期红字失效、审批瓶颈积压榜姓名空白以及现金流预测表格硬编码 CNY 等历史问题，并全面接入单据悬浮预览。',
        en: 'Fixed broken approval links and missing shipped POs in Workflow Kanban, overdue styling in Delivery Calendar, blank approver names in Bottleneck ranking, hardcoded CNY in Cash Flow table, and wired hover previews throughout.',
      },
    ],
  },
  {
    version: '1.78.2',
    date: '2026-12-07',
    items: [
      {
        kind: 'improvement',
        zh: '订单「待发货」状态颜色由绿色调整为醒目的琥珀黄，更准确表达“尚有下一步发货动作待跟进”；付款已确认状态仍保持绿色。',
        en: 'Changed PO "Awaiting Shipment" status from green to amber warning to reflect pending follow-up action while keeping confirmed payments green.',
      },
      {
        kind: 'new',
        zh: 'PR、PO、合同、询价、发票、交货批次与物料主列表现已全部支持鼠标悬停预览浮窗（含交货批次物流单号与物料已收/已发明细），同时保持点击页内流畅打开不炸标签页。',
        en: 'Enabled hover preview cards across all main list pages (PR, PO, Contract, RFQ, Invoice, Shipments, and Items) including shipment batch items & tracking info while keeping clean in-tab navigation.',
      },
    ],
  },
  {
    version: '1.78.1',
    date: '2026-12-05',
    items: [
      {
        kind: 'fix',
        zh: '补全询价流转状态（已发送/报价中/比价评标中/已定标）与加载失败双语翻译，询价详情页头部直接展示真实 PR 单号。',
        en: 'Completed bilingual translations for RFQ statuses and load errors, and added real PR numbers to the RFQ detail header.',
      },
    ],
  },
  {
    version: '1.78.0',
    date: '2026-12-05',
    items: [
      {
        kind: 'improvement',
        zh: '全站主列表与详情页全面统一为圆点 6 态状态标签并消除全部小于 12px 字号，视觉更清爽统一；交付计划筛选改为本地瞬时过滤，响应更流畅。',
        en: 'Unified all main lists and detail pages onto quiet 6-state dot status badges with zero sub-12px font sizes, and made delivery-plan filtering instant client-side.',
      },
      {
        kind: 'improvement',
        zh: '全站 6 大详情页补齐权限/异常加载错误态，审批弹窗增加加载骨架防跳动，询价详情头部补回关联采购申请预览链接，飞书待补票横幅新增直达付款记录入口。',
        en: 'Added clear error states across all 6 detail pages, loading skeletons in the approval modal, linked PR preview on RFQ detail, and a quick link to Payments on awaiting-invoice banners.',
      },
    ],
  },
  {
    version: '1.77.2',
    date: '2026-12-05',
    items: [
      {
        kind: 'fix',
        zh: '锁定后端依赖 opentelemetry-api<1.46.0，修复上游版本与 FastAPI 内置遥测的兼容性问题。',
        en: 'Pinned opentelemetry-api<1.46.0 to prevent an upstream FastAPI ASGI telemetry compatibility break.',
      },
    ],
  },
  {
    version: '1.77.1',
    date: '2026-12-05',
    items: [
      {
        kind: 'fix',
        zh: '修复交付计划拆分提交失败、通知中心筛选标签文案、财务审计补传发票权限与同供应商发票过滤，以及发票详情真实供应商名称展示。',
        en: 'Fixed delivery-plan split submission, notification filter labels, finance auditor invoice-attach access with supplier filtering, and real supplier names on invoice detail.',
      },
    ],
  },
  {
    version: '1.77.0',
    date: '2026-12-04',
    items: [
      {
        kind: 'improvement',
        zh: '全站视觉与交互大幅升级：主列表单号回归页内秒开且去除多余虚线噪音，跨实体引用保留悬浮预览与新窗口直达；全站统一 6 态状态标签并区分侧边栏重复图标。',
        en: 'Site-wide UX & design polish: primary list links now use quiet in-tab SPA navigation while cross-entity references keep hover/focus preview cards; unified 6-state status badges and deduplicated sidebar icons.',
      },
      {
        kind: 'improvement',
        zh: '飞书付款审批闭环加固：合并提单支持折叠卡片与按币种汇总、全面拦截不支持外币与缺失银行信息、审批在途锁定编辑与线下直付；付款记录支持关联已有发票补票。',
        en: 'Hardened Feishu payment workflow: collapsible multi-row cards with live totals, blocking guards for unsupported currencies or missing bank details, active-approval edit locks, and linking existing invoices.',
      },
      {
        kind: 'fix',
        zh: '修复新用户关闭欢迎卡崩溃、审批与首页外币显示误标为人民币、部分列表裸露 UUID 编号，并在审批弹窗直接展示 PR 采购事由与物料明细。',
        en: 'Fixed welcome-card crash, hardcoded CNY currency labels in approvals/dashboard, raw UUIDs in lists, and embedded PR reason & line items directly in the approval review modal.',
      },
    ],
  },
  {
    version: '1.76.1',
    date: '2026-12-04',
    items: [
      {
        kind: 'fix',
        zh: '修复采购申请与物料悬浮预览卡片读取明细金额及采购分类时的字段偏差。',
        en: 'Fixed field lookups in PR and item hover preview cards when line items or procurement categories are present.',
      },
    ],
  },
  {
    version: '1.76.0',
    date: '2026-12-04',
    items: [
      {
        kind: 'new',
        zh: '全站升级「悬浮预览 + 新窗口直达」：在合同、订单、采购申请、询价、审批、发票、发货、交付计划、付款记录、工作台及物料库中，将鼠标移至编号或供应商名称上即可弹出摘要浮窗，点击即可在新标签页打开详情且不丢失当前筛选与勾选状态。',
        en: 'Rolled out site-wide hover preview cards and new-tab links across PRs, POs, contracts, RFQs, approvals, invoices, shipments, delivery plans, payments, dashboard, and items without losing filters or selections.',
      },
    ],
  },
  {
    version: '1.75.1',
    date: '2026-12-03',
    items: [
      {
        kind: 'improvement',
        zh: '「待付计划（合并提单）」与飞书付款审批详情里的合同/订单编号现在支持鼠标悬浮预览（展示标题、总额与已付进度、收货进度及供应商），点击编号或浮窗按钮可直接在新窗口打开详情页，不再打断多选状态。',
        en: 'Contract and PO numbers in Unpaid Schedules and Feishu approval drawers now show a hover preview card (title, paid progress, receipt progress, supplier) with one-click new-tab links.',
      },
    ],
  },
  {
    version: '1.75.0',
    date: '2026-12-03',
    items: [
      {
        kind: 'new',
        zh: '正式打通飞书付款审批流：在合同/订单付款计划页或付款总览页可单期或跨合同合并一键发起飞书付款审批，自动生成并上传财务付款申请表与合同/发票附件。',
        en: 'Integrated native Feishu payment approvals: launch single or consolidated multi-contract approvals directly from payment schedules with auto-generated Excel forms and attachments.',
      },
      {
        kind: 'new',
        zh: '支持节点级打款同步与回单自动归档：财务在飞书完成打款并上传回单后自动确认付款、更新订单已付金额并归档银行回单，同时支持反向关联已有飞书审批单。',
        en: 'Added node-level payment confirmation and automatic bank-receipt archiving upon finance payout (including postpaid awaiting-invoice tracking), plus reverse-linking of existing Feishu approvals.',
      },
    ],
  },
  {
    version: '1.74.0',
    date: '2026-11-30',
    items: [
      {
        kind: 'new',
        zh: '审批规则的每个节点现在支持直接指定具体审批人（无需仅依赖角色），若该用户停用则自动回退到审批角色。',
        en: 'Approval rule stages can now route directly to a specific user instead of only by role, with automatic role fallback if inactive.',
      },
    ],
  },
  {
    version: '1.73.9',
    date: '2026-11-30',
    items: [
      {
        kind: 'fix',
        zh: '飞书卡片审批回调现在支持按邮箱自动关联并回填用户飞书账号，无需预先手动绑定。',
        en: 'Feishu card approval callbacks now automatically resolve and bind users by email when feishu_open_id is not yet stored.',
      },
    ],
  },
  {
    version: '1.73.8',
    date: '2026-11-30',
    items: [
      {
        kind: 'fix',
        zh: '修复提交采购申请时因时区时间相减异常导致飞书审批卡片未即时发出的问题。',
        en: 'Fixed a timezone subtraction error that silently prevented immediate Feishu approval cards from being sent on PR submission.',
      },
    ],
  },
  {
    version: '1.73.7',
    date: '2026-11-27',
    items: [
      {
        kind: 'fix',
        zh: '修复飞书长连接消费器在调度器进程中的事件循环冲突，确保卡片交互回调稳定在线。',
        en: 'Fixed an event-loop conflict in the Feishu WebSocket consumer so interactive card callbacks stay online.',
      },
    ],
  },
  {
    version: '1.73.6',
    date: '2026-11-27',
    items: [
      {
        kind: 'new',
        zh: '飞书审批提醒卡片现在会直接展示审批阶段、成本中心、申请事由与前 5 行采购明细，并支持在卡片内填写意见后直接同意、退回或拒绝。',
        en: 'Feishu approval cards now display stage progress, cost center, justification, and top-5 line items, and let approvers approve, return, or reject directly inside the card.',
      },
    ],
  },
  {
    version: '1.73.5',
    date: '2026-11-11',
    items: [
      {
        kind: 'fix',
        zh: '审批详情会显示真实的等待小时数，不再露出 {hours} 模板占位符',
        en: 'Approval details now show the actual waiting hours instead of the raw {hours} placeholder',
      },
      {
        kind: 'fix',
        zh: '物料列表重新显示条目总数；同时清理了会被同名键遮蔽的重复翻译',
        en: 'The item list shows its total count again, and duplicate translations shadowed by identical paths have been removed',
      },
    ],
  },
  {
    version: '1.73.4',
    date: '2026-11-04',
    items: [
      {
        kind: 'fix',
        zh: '采购申请的「添加协作者」又能选人了：以前普通申请人打开这个框，下拉列表是空的，看上去像「找不到这个人」',
        en: 'Adding a collaborator to a purchase request lists people again — requesters used to get an empty dropdown that looked like "user not found"',
      },
      {
        kind: 'fix',
        zh: '采购经理和 IT 采购员现在也能看到「添加协作者」入口（系统本来就允许他们添加，只是一直没显示按钮）',
        en: 'Procurement managers and IT buyers can now see the "add collaborator" control too — the system already allowed them to add people, but the button never appeared',
      },
      {
        kind: 'improvement',
        zh: '可添加的名单只显示同公司、在职、且还不是协作者的同事，并去掉了申请人自己',
        en: 'The candidate list now shows only active colleagues in the same company who are not collaborators yet, and never the requester themselves',
      },
    ],
  },
  {
    version: '1.73.3',
    date: '2026-10-23',
    items: [
      {
        kind: 'improvement',
        zh: '发票和到货通知改成「一个主数字 + 一行摘要」：先看金额或收货进度，细节压成一行，不再把九项字段平铺成一屏',
        en: 'Invoice and receipt notifications now lead with one number — the amount or the received/ordered progress — and keep the rest in a single summary line instead of a nine-field grid',
      },
      {
        kind: 'fix',
        zh: '同一张发票不再发两张卡（创建 + 三单匹配合并）；同一飞书账号也不会重复收到同一个事件',
        en: 'One invoice no longer sends two cards (creation and 3-way match are merged), and one Feishu account no longer receives the same event twice',
      },
    ],
  },
  {
    version: '1.73.2',
    date: '2026-10-23',
    items: [
      {
        kind: 'fix',
        zh: '发票日期等字段填错后可以修改了（金额与明细仍锁定，避免破坏订单匹配）',
        en: 'Invoice dates and identifying fields can be corrected after saving; amounts and lines stay locked',
      },
      {
        kind: 'improvement',
        zh: 'AI 未识别出发票日期时会明确提示，不再让默认的今天看起来像识别结果',
        en: 'A clear warning when the AI could not read the invoice date, instead of today\'s date looking like a result',
      },
    ],
  },
  {
    version: '1.73.1',
    date: '2026-10-23',
    items: [
      {
        kind: 'fix',
        zh: '修复飞书卡片发不出去：2.0 版不再支持旧的 action 容器与 note 组件，按钮和脚注改成了新写法',
        en: 'Fixed Feishu cards failing to send: card 2.0 no longer accepts the old action wrapper or note component, so buttons and footnotes use the new shape',
      },
    ],
  },
  {
    version: '1.73.0',
    date: '2026-10-23',
    items: [
      {
        kind: 'improvement',
        zh: '飞书通知重做：结论在前、金额和日期按本地格式显示，变更会写明「从什么改成什么」',
        en: 'Feishu notifications rebuilt: the headline comes first, money and dates are localised, and changes show the before and after',
      },
      {
        kind: 'new',
        zh: '审批卡片可以直接点进具体任务，在弹窗里批准、驳回或退回并留下意见',
        en: 'Approval cards now open the exact task, with approve / reject / return and a comment box in one dialog',
      },
      {
        kind: 'improvement',
        zh: '每日摘要改成「今天有几件事需要你」，只列与你相关的待办；没有待办时只发一行「一切正常」',
        en: 'The daily digest now lists what needs you specifically, and sends a single all-clear line on quiet days',
      },
      {
        kind: 'fix',
        zh: '管理员里的飞书事件开关以前不起作用，现在真的会控制推送',
        en: 'The Feishu event switches in admin were stored but never read; they now actually control delivery',
      },
      {
        kind: 'fix',
        zh: '同一对象重复保存不再重复推送同一张卡片；推送失败可以查记录并自动重试',
        en: 'Saving the same object twice no longer sends the same card twice, and failed deliveries are recorded and retried',
      },
    ],
  },
  {
    version: '1.72.4',
    date: '2026-10-22',
    items: [
      {
        kind: 'improvement',
        zh: '新增端到端验证记录文档，记下这一夜发现的缺陷与根因',
        en: 'Added a verification log recording the defects found this session and why they happened',
      },
    ],
  },
  {
    version: '1.72.3',
    date: '2026-10-22',
    items: [
      {
        kind: 'fix',
        zh: '创建合同时传入与订单不同的币种，现在会明确报错，而不是悄悄用订单的币种',
        en: 'Creating a contract with a currency different from its order now says so instead of silently using the order\'s',
      },
    ],
  },
  {
    version: '1.72.2',
    date: '2026-10-22',
    items: [
      {
        kind: 'improvement',
        zh: '收货边界（部分收货、全部收货、超收拒绝）新增自动检查',
        en: 'Receipt edges now have automated checks: partial, complete and over-receipt',
      },
    ],
  },
  {
    version: '1.72.1',
    date: '2026-10-22',
    items: [
      {
        kind: 'fix',
        zh: '修复部署重启会让当天的价格异常扫描与合同到期提醒静默跳过的问题',
        en: 'Fixed a deploy restart silently skipping that day\'s price anomaly scan and contract expiry check',
      },
    ],
  },
  {
    version: '1.72.0',
    date: '2026-10-22',
    items: [
      {
        kind: 'fix',
        zh: '修复在审批中心批准后采购申请仍停留在「已提交」、无法转采购订单的问题',
        en: 'Fixed requisitions staying "submitted" after approval from the approval centre, which blocked conversion to a purchase order',
      },
    ],
  },
  {
    version: '1.71.4',
    date: '2026-10-22',
    items: [
      {
        kind: 'improvement',
        zh: '搜索、导出与通知新增自动冒烟检查（这三个功能此前没有验证）',
        en: 'Search, export and notifications now have automated smoke checks',
      },
    ],
  },
  {
    version: '1.71.3',
    date: '2026-10-22',
    items: [
      {
        kind: 'fix',
        zh: '补齐洞察面板缺失的英文文案（此前英文界面会显示中文）',
        en: 'Filled in the English strings for the insights panels that were showing Chinese',
      },
    ],
  },
  {
    version: '1.71.2',
    date: '2026-10-22',
    items: [
      {
        kind: 'improvement',
        zh: '新增权限矩阵检查脚本：一次确认各角色对关键接口的访问权限是否符合预期',
        en: 'Added a permission matrix script that verifies each role against the key endpoints in one run',
      },
    ],
  },
  {
    version: '1.71.1',
    date: '2026-10-22',
    items: [
      {
        kind: 'improvement',
        zh: '对话框改用新版组件属性（旧的写法已被 Ant Design 弃用，未来会失效）',
        en: 'Dialogs use the current component prop (the old one is deprecated and will stop working)',
      },
    ],
  },
  {
    version: '1.71.0',
    date: '2026-10-22',
    items: [
      {
        kind: 'fix',
        zh: '修复在订单页操作合同期次编号时会落到错误记录上（例如执行「计划」中的期次却提示已支付）',
        en: 'Fixed order-page actions on contract instalment numbers hitting the wrong record',
      },
    ],
  },
  {
    version: '1.70.1',
    date: '2026-10-21',
    items: [
      {
        kind: 'fix',
        zh: '修复下载的询价单文件名显示成变量名（如 {{number}}-询价单.xlsx）',
        en: 'Fixed downloaded quotation filenames showing the raw placeholder instead of the RFQ number',
      },
    ],
  },
  {
    version: '1.70.0',
    date: '2026-10-21',
    items: [
      {
        kind: 'improvement',
        zh: '发布前的一键验证脚本：一条命令跑完 lint、测试、类型检查与构建',
        en: 'One command checks everything before a release: lint, tests, types and build',
      },
    ],
  },
  {
    version: '1.69.9',
    date: '2026-10-21',
    items: [
      {
        kind: 'fix',
        zh: '补齐最近六个版本的更新记录（此前它们没进「最近更新」）',
        en: 'Filled in the six missing release entries',
      },
    ],
  },
  {
    version: '1.69.8',
    date: '2026-10-21',
    items: [
      {
        kind: 'improvement',
        zh: '确认历史报价记录已经被计入价格基准，无需重算；价格页的来源显示也已改为中文',
        en: 'Confirmed legacy price records were already part of the benchmark; the source column now reads in plain language',
      },
    ],
  },
  {
    version: '1.69.7',
    date: '2026-10-21',
    items: [
      {
        kind: 'improvement',
        zh: '上传按钮的权限显示现在有自动验证：不同角色登录后实际打开页面对照',
        en: 'Upload button visibility is now verified automatically by signing in as different roles',
      },
    ],
  },
  {
    version: '1.69.6',
    date: '2026-10-21',
    items: [
      {
        kind: 'fix',
        zh: '无采购权限的角色不再看到上传附件的按钮（此前看得到但点击会被拒绝）',
        en: 'Roles without procurement rights no longer see attachment upload buttons that would reject them',
      },
    ],
  },
  {
    version: '1.69.5',
    date: '2026-10-21',
    items: [
      {
        kind: 'fix',
        zh: '给合同/订单/发货挂附件需要采购权限，此前只要登录即可',
        en: 'Attaching files to contracts, orders and shipments now requires a procurement role',
      },
    ],
  },
  {
    version: '1.69.4',
    date: '2026-10-21',
    items: [
      {
        kind: 'improvement',
        zh: '扫描报价识别已在生产真实模型上验证：5 行价格、税率、交期全部识别正确',
        en: 'The scanned-quotation reader was verified against the real model: all five lines read correctly',
      },
    ],
  },
  {
    version: '1.69.3',
    date: '2026-10-21',
    items: [
      {
        kind: 'improvement',
        zh: '推出现场待决策清单文档，需要业务判断的事项集中一处',
        en: 'An open-decisions document lists everything that needs a business call',
      },
    ],
  },
  {
    version: '1.69.2',
    date: '2026-10-21',
    items: [
      {
        kind: 'fix',
        zh: '在后台修改 AI 提示词现在会真正生效（此前保存了但运行时仍用内置提示词）',
        en: 'Prompt overrides saved in the admin console now take effect instead of being ignored',
      },
    ],
  },
  {
    version: '1.69.0',
    date: '2026-10-21',
    items: [
      {
        kind: 'fix',
        zh: '修复在采购订单页执行「合同名下的付款期次」时会失败：现在按该期次的归属执行',
        en: 'Fixed executing a contract-owned instalment from the purchase order page — it now follows the instalment\'s owner',
      },
    ],
  },
  {
    version: '1.68.5',
    date: '2026-10-21',
    items: [
      {
        kind: 'fix',
        zh: 'AI 识别增加超时上限（此前模型卡住会把请求一直挂着）',
        en: 'AI calls now time out instead of hanging when a model stalls',
      },
      {
        kind: 'improvement',
        zh: '识别类功能只会调用支持图片的模型，配置错了会明确提示而不是给出看不懂的报错',
        en: 'Vision features now only use models that accept images, and say so plainly when none is configured',
      },
    ],
  },
  {
    version: '1.68.4',
    date: '2026-10-21',
    items: [
      {
        kind: 'fix',
        zh: '价格记录页的「来源」列改为中文显示（此前供应商报价等会直接显示英文标识符）',
        en: 'The source column on the price page now shows readable labels instead of raw identifiers',
      },
    ],
  },
  {
    version: '1.68.3',
    date: '2026-10-21',
    items: [
      {
        kind: 'fix',
        zh: '附件与发票识别改为校验访问权限：此前任何登录用户只要知道文件编号就能读取或下载',
        en: 'Attachments and invoice extraction now check access: previously any signed-in user who knew a file id could read or download it',
      },
    ],
  },
  {
    version: '1.68.2',
    date: '2026-10-21',
    items: [
      {
        kind: 'improvement',
        zh: '收货、付款执行、询价单生成、待取回都纳入自动化回归测试，每次发版真跑一遍（不再靠人点）',
        en: 'Receipts, payment execution, quotation generation and awaiting quotes are now covered by automated regression',
      },
    ],
  },
  {
    version: '1.68.1',
    date: '2026-10-21',
    items: [
      {
        kind: 'fix',
        zh: '录入询价报价时会正常更新价格基准与异常检测，并留下审计记录（此前这一步被静默跳过）',
        en: 'Recording a quoted price now updates the benchmark, runs anomaly checks and leaves an audit trail',
      },
    ],
  },
  {
    version: '1.68.0',
    date: '2026-10-21',
    items: [
      {
        kind: 'new',
        zh: '询价单可以导入供应商回传的扫描报价：自动读出每行价格并显示识别把握度，供你核对',
        en: 'Quotation pages can read a supplier\'s scanned quote: prices are pulled out with a confidence score for you to check',
      },
      {
        kind: 'improvement',
        zh: '这一版只做预览、不写入任何数据——价格库一旦被错价污染很难回溯，确认后再手动录入',
        en: 'Preview only in this release — nothing is saved, so a misread price cannot reach price history',
      },
    ],
  },
  {
    version: '1.67.1',
    date: '2026-10-21',
    items: [
      {
        kind: 'fix',
        zh: 'AI 功能（发票识别等）在首选模型停用时改为自动使用备用模型，此前会直接失败',
        en: 'AI features (invoice extraction and others) now fall back to the backup model when the primary is disabled',
      },
    ],
  },
  {
    version: '1.67.0',
    date: '2026-10-21',
    items: [
      {
        kind: 'fix',
        zh: '采购订单的付款计划现在也能选先票/后票（此前只有合同的付款计划有这个选项）',
        en: 'Payment schedules on purchase orders now offer invoice-first / invoice-later too, not just contracts',
      },
      {
        kind: 'improvement',
        zh: '新增付款执行回归测试，先票上传发票并归档的流程每次发版都会自动跑一遍',
        en: 'A regression test now covers invoice-first payment execution on every release',
      },
    ],
  },
  {
    version: '1.66.1',
    date: '2026-10-21',
    items: [
      {
        kind: 'improvement',
        zh: '回归测试更可靠：全量 56 项端到端用例串行执行，登录竞态不再造成假失败',
        en: 'More reliable regression: all 56 end-to-end cases run serially, so login races no longer cause false failures',
      },
    ],
  },
  {
    version: '1.66.0',
    date: '2026-10-21',
    items: [
      {
        kind: 'new',
        zh: '仪表盘新增「待取回询价单」卡片：哪些已发出、还有几家没回、哪些已逾期',
        en: 'New dashboard card for quotations awaiting collection — who has not replied, what is overdue',
      },
    ],
  },
  {
    version: '1.65.2',
    date: '2026-10-21',
    items: [
      {
        kind: 'new',
        zh: '询价单列表顶部显示「待取回」提醒：哪些已发出、还有几家没回、哪些已过截止日',
        en: 'The RFQ list flags quotations awaiting collection — who has not replied, and what is past deadline',
      },
    ],
  },
  {
    version: '1.65.1',
    date: '2026-10-21',
    items: [
      {
        kind: 'fix',
        zh: '补齐更新日志：此前只显示到 v1.63.0，后面六个版本的变更都漏了',
        en: 'The release history now covers v1.63.1 through v1.65.0, which had been missing',
      },
    ],
  },
  {
    version: '1.65.0',
    date: '2026-10-21',
    items: [
      {
        kind: 'new',
        zh: '询价单改按采购的模板生成：表头与明细自动填好，单价/税率/交期/质保留空给供应商',
        en: 'Quotation sheets now follow the procurement template — header and lines filled, prices left for the supplier',
      },
      {
        kind: 'improvement',
        zh: '明细行按实际物料数生成，合计公式自动覆盖所有行；物料少时保留空行供供应商多报',
        en: 'Line rows match the actual item count, totals cover every row, and short RFQs keep blank rows to spare',
      },
    ],
  },
  {
    version: '1.64.1',
    date: '2026-10-21',
    items: [
      {
        kind: 'improvement',
        zh: '付款预测图也能切换币种，图表和金额符号一起变',
        en: 'The payment forecast chart can switch currency too, chart and symbols together',
      },
    ],
  },
  {
    version: '1.64.0',
    date: '2026-10-21',
    items: [
      {
        kind: 'fix',
        zh: '现金流预测与付款预测不再把不同币种的钱加在一起（此前港币被当成人民币算）',
        en: 'Cash-flow and payment forecasts no longer add different currencies together',
      },
      {
        kind: 'new',
        zh: '两个预测面板支持按币种查看',
        en: 'Both forecast panels can be viewed per currency',
      },
      {
        kind: 'improvement',
        zh: '注意：预测合计会变小——它不再包含其他币种的金额，此前那个数字是虚高的',
        en: 'Note: forecast totals get smaller — they no longer include other currencies',
      },
    ],
  },
  {
    version: '1.63.3',
    date: '2026-10-20',
    items: [
      {
        kind: 'fix',
        zh: '新建合同时金额前缀不再固定显示人民币，港币合同会正确显示 HK$',
        en: 'The contract amount field no longer always shows ¥, so HKD contracts read correctly',
      },
    ],
  },
  {
    version: '1.63.2',
    date: '2026-10-20',
    items: [
      {
        kind: 'fix',
        zh: '修复在合同付款计划上执行"先票"时报「缺少供应商信息」、无法归档发票的问题',
        en: 'Fixed invoice-first payments on contract schedules failing with a missing-supplier error',
      },
    ],
  },
  {
    version: '1.63.1',
    date: '2026-10-20',
    items: [
      {
        kind: 'fix',
        zh: '飞书回调改为强制校验签名（此前不携带签名头即可绕过）',
        en: 'Feishu callbacks now always verify the signature',
      },
    ],
  },
  {
    version: '1.63.0',
    date: '2026-10-20',
    items: [
      {
        kind: 'new',
        zh: '执行付款时可选「先票」或「后票」，默认沿用该供应商的常见做法，单笔可改',
        en: 'Choose invoice-first or invoice-later when executing a payment — prefilled from the supplier, changeable per payment',
      },
      {
        kind: 'new',
        zh: '选「先票」必须当场上传发票，发票自动归档到发票页面',
        en: 'Invoice-first requires uploading the invoice right there; it is filed on the invoice page automatically',
      },
      {
        kind: 'new',
        zh: '「后票」会在付款记录里标出待补票和剩余天数，超期标红，可就地补传',
        en: 'Invoice-later shows as owed in the payment list with days remaining, turns red when overdue, and can be completed there',
      },
    ],
  },
  {
    version: '1.62.1',
    date: '2026-10-20',
    items: [
      {
        kind: 'improvement',
        zh: '合同扫描件压缩默认提高到 200 dpi，文字更清楚（仍省约 87%）',
        en: 'Contract scans now compress at 200 dpi — crisper text, still ~87% smaller',
      },
      {
        kind: 'fix',
        zh: '压缩绝不把合同转成灰度（红章会丢色）',
        en: 'Compression never turns a contract grayscale (red seals would lose their colour)',
      },
    ],
  },
  {
    version: '1.62.0',
    date: '2026-10-20',
    items: [
      {
        kind: 'new',
        zh: '上传上限提到 50 MB，扫描件自动压缩后再存',
        en: 'Uploads up to 50 MB; scans are compressed before being stored',
      },
    ],
  },
  {
    version: '1.61.0',
    date: '2026-10-20',
    items: [
      {
        kind: 'new',
        zh: '合同详情显示我司采购主体，签约方一眼可辨',
        en: 'The contract page now shows which of our companies signs it',
      },
      {
        kind: 'new',
        zh: '顶栏新增「更新」按钮，可以随时回看每次版本变化',
        en: 'A What\'s new button in the header keeps the release history at hand',
      },
    ],
  },
  {
    version: '1.60.1',
    date: '2026-10-20',
    items: [
      {
        kind: 'fix',
        zh: '修复确认收货时必定报错的问题（此前收货功能实际不可用）',
        en: 'Fixed receiving always failing with an error (the feature was unusable)',
      },
      {
        kind: 'new',
        zh: '订单页显示我司采购主体',
        en: 'The order page shows our purchasing entity',
      },
    ],
  },
  {
    version: '1.60.0',
    date: '2026-10-20',
    items: [
      {
        kind: 'new',
        zh: '付款计划支持常用模板：预付 100%、验收尾款 100%、预付 30% + 尾款 70%、预付 50% + 尾款 50%，一键填好期次',
        en: 'Payment schedule templates: advance 100%, acceptance 100%, 30% + 70%, 50% + 50% — installments filled in one click',
      },
      {
        kind: 'new',
        zh: '付款计划旁显示订单收货进度，付款前先看货到没到',
        en: 'The payment schedule shows how much of the order has been received',
      },
      {
        kind: 'improvement',
        zh: '新建供应商时编码留空即可自动生成，不必再手工排队',
        en: 'Supplier codes are generated automatically when left empty',
      },
    ],
  },
  {
    version: '1.59.0',
    date: '2026-10-20',
    items: [
      {
        kind: 'new',
        zh: '发货与收货拆成两步：订单状态变为 待发货 → 已发货 → 部分收货 → 已完成',
        en: 'Shipping and receiving are separate now: awaiting shipment → shipped → partially received → completed',
      },
      {
        kind: 'new',
        zh: '订单详情新增「收货」页签，申请人可登记实收数量，支持分批多次收货与撤销',
        en: 'New Receipts tab on the order: record what actually arrived, in as many passes as needed, and revoke a mistake',
      },
      {
        kind: 'new',
        zh: '登记或撤销收货会通知订单相关人',
        en: 'Recording or revoking a receipt notifies the people on the order',
      },
    ],
  },
  {
    version: '1.58.3',
    date: '2026-10-20',
    items: [
      {
        kind: 'fix',
        zh: '修复交货批次的到货数量改不了、删掉重建会算出 200% 到货的问题',
        en: 'Fixed batch quantities that could not be corrected and recomputed to 200% received',
      },
      {
        kind: 'fix',
        zh: '采购申请详情页的审批按钮恢复可用',
        en: 'Approval actions on the requisition page work again',
      },
    ],
  },
]
