from __future__ import annotations

# pyright: reportUnannotatedClassAttribute=false, reportAny=false, reportExplicitAny=false, reportUnknownLambdaType=false, reportUnknownMemberType=false, reportUnknownVariableType=false, reportUnknownArgumentType=false, reportDeprecated=false
from datetime import UTC, date, datetime
from decimal import Decimal
from enum import StrEnum
from typing import Any
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Column,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Table,
    Text,
    UniqueConstraint,
    desc,
    text,
)
from sqlalchemy import (
    Enum as SQLEnum,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.dialects.postgresql import UUID as PGUUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base, TimestampMixin, new_uuid

JSONValue = Any


class UserRole(StrEnum):
    ADMIN = "admin"
    REQUESTER = "requester"
    IT_SPECIALIST = "it_specialist"
    # DB enum value retained for backwards compatibility (ADR 0006); UI renders as Buyer / 采购专员.
    IT_BUYER = "it_buyer"
    DEPT_MANAGER = "dept_manager"
    FINANCE_AUDITOR = "finance_auditor"
    PROCUREMENT_MGR = "procurement_mgr"


class PRStatus(StrEnum):
    DRAFT = "draft"
    PENDING_IT_REVIEW = "pending_it_review"
    PENDING_PROCUREMENT_REVIEW = "pending_procurement_review"
    SUBMITTED = "submitted"
    APPROVED = "approved"
    REJECTED = "rejected"
    RETURNED = "returned"
    CANCELLED = "cancelled"
    FULFILLED_INTERNALLY = "fulfilled_internally"
    PARTIALLY_CONVERTED = "partially_converted"
    CONVERTED = "converted"


class PRRequestCategory(StrEnum):
    IT_HARDWARE = "it_hardware"
    SOFTWARE = "software"
    GENERAL = "general"


class PRIntakeTrack(StrEnum):
    STANDARD = "standard"
    EMPLOYEE = "employee"


class CatalogVisibility(StrEnum):
    PUBLIC = "public"
    INTERNAL = "internal"


class AddressSharedScope(StrEnum):
    PUBLIC = "public"
    RESTRICTED = "restricted"


class ApprovalBizType(StrEnum):
    PURCHASE_REQUISITION = "purchase_requisition"
    RECURRING_BILL = "recurring_bill"


class ContractType(StrEnum):
    PO_LINKED = "po_linked"
    RECURRING_SERVICE = "recurring_service"


class ServiceCategory(StrEnum):
    IDC = "idc"
    NETWORK = "network"
    CLOUD = "cloud"
    SAAS = "saas"
    OTHER_SERVICE = "other_service"


class BillingMode(StrEnum):
    FIXED = "fixed"
    USAGE_BASED = "usage_based"


class BillingCycle(StrEnum):
    MONTHLY = "monthly"
    BIMONTHLY = "bimonthly"
    QUARTERLY = "quarterly"
    ANNUAL = "annual"


class ExceptionApprovalMode(StrEnum):
    AUTO_THRESHOLD = "auto_threshold"
    ALWAYS = "always"
    NEVER = "never"


class BillExceptionStatus(StrEnum):
    NONE = "none"
    WARN_ONLY = "warn_only"
    PENDING_APPROVAL = "pending_approval"
    APPROVED = "approved"
    REJECTED = "rejected"
    RETURNED = "returned"


class POStatus(StrEnum):
    DRAFT = "draft"
    CONFIRMED = "confirmed"
    # A shipment exists but nothing has been received against it yet. Receiving
    # is a separate act from shipping, so the order needs a state that says
    # "on its way" rather than claiming goods arrived.
    SHIPPED = "shipped"
    PARTIALLY_RECEIVED = "partially_received"
    FULLY_RECEIVED = "fully_received"
    CLOSED = "closed"
    CANCELLED = "cancelled"


class ContractStatus(StrEnum):
    ACTIVE = "active"
    SUPERSEDED = "superseded"
    TERMINATED = "terminated"
    EXPIRED = "expired"


class ShipmentStatus(StrEnum):
    PENDING = "pending"
    IN_TRANSIT = "in_transit"
    ARRIVED = "arrived"
    ACCEPTED = "accepted"
    PARTIALLY_ACCEPTED = "partially_accepted"
    REJECTED = "rejected"
    CANCELLED = "cancelled"


class PaymentStatus(StrEnum):
    PENDING = "pending"
    CONFIRMED = "confirmed"
    CANCELLED = "cancelled"


class InvoiceStatus(StrEnum):
    DRAFT = "draft"
    PENDING_MATCH = "pending_match"
    MATCHED = "matched"
    MISMATCHED = "mismatched"
    APPROVED = "approved"
    PAID = "paid"
    CANCELLED = "cancelled"


class PaymentTriggerType(StrEnum):
    FIXED_DATE = "fixed_date"
    MILESTONE = "milestone"
    INVOICE_RECEIVED = "invoice_received"
    ACCEPTANCE = "acceptance"


class ScheduleItemStatus(StrEnum):
    PLANNED = "planned"
    DUE = "due"
    PARTIALLY_PAID = "partially_paid"
    PAID = "paid"
    CANCELLED = "cancelled"


class DeliveryPlanStatus(StrEnum):
    PLANNED = "planned"
    IN_TRANSIT = "in_transit"
    PARTIAL = "partial"
    COMPLETE = "complete"


class InvoiceLineType(StrEnum):
    PRODUCT = "product"
    SERVICE = "service"
    FREIGHT = "freight"
    ADJUSTMENT = "adjustment"
    TAX_SURCHARGE = "tax_surcharge"
    NOTE = "note"


class FulfillmentType(StrEnum):
    EQUIVALENT = "equivalent"
    DOWNGRADED = "downgraded"
    SUBSTITUTE = "substitute"
    SUPPLEMENTARY = "supplementary"


class ApprovalAction(StrEnum):
    APPROVE = "approve"
    REJECT = "reject"
    RETURN = "return"


class Company(Base, TimestampMixin):
    __tablename__ = "companies"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    name_zh: Mapped[str] = mapped_column(String(255), nullable=False)
    # Deliberately maintained abbreviation. Never derive one by slicing ``name_zh``:
    # the first four characters of "上海佳期私募基金管理有限公司" and
    # "上海佳期数据科技有限公司" are both "上海佳期", which made generated payment-form
    # filenames indistinguishable. Consumers fall back to the full name when this is
    # empty, so an unset abbreviation is verbose rather than ambiguous.
    short_name: Mapped[str | None] = mapped_column(String(64))
    name_en: Mapped[str | None] = mapped_column(String(255))
    default_locale: Mapped[str] = mapped_column(String(10), default="zh-CN", nullable=False)
    default_currency: Mapped[str] = mapped_column(String(3), default="CNY", nullable=False)
    is_enabled: Mapped[bool] = mapped_column(default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(default=False, nullable=False)

    departments: Mapped[list[Department]] = relationship(back_populates="company")
    users: Mapped[list[User]] = relationship(back_populates="company")


class Department(Base, TimestampMixin):
    __tablename__ = "departments"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    company_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("companies.id"), nullable=False
    )
    code: Mapped[str] = mapped_column(String(32), nullable=False)
    name_zh: Mapped[str] = mapped_column(String(128), nullable=False)
    name_en: Mapped[str | None] = mapped_column(String(128))
    parent_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("departments.id")
    )
    is_enabled: Mapped[bool] = mapped_column(default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(default=False, nullable=False)

    company: Mapped[Company] = relationship(back_populates="departments")

    __table_args__ = (UniqueConstraint("company_id", "code"),)


class CostCenter(Base, TimestampMixin):
    __tablename__ = "cost_centers"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    label_zh: Mapped[str] = mapped_column(String(128), nullable=False)
    label_en: Mapped[str] = mapped_column(String(128), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_enabled: Mapped[bool] = mapped_column(default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(default=False, nullable=False)
    budget_amount: Mapped[Decimal | None] = mapped_column(Numeric(18, 4))
    annual_budget: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)
    budget_start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    budget_end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    manager_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL", use_alter=True),
    )
    meta: Mapped[dict | None] = mapped_column(JSONB)


class ProcurementCategory(Base, TimestampMixin):
    __tablename__ = "procurement_categories"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    code: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    label_zh: Mapped[str] = mapped_column(String(128), nullable=False)
    label_en: Mapped[str] = mapped_column(String(128), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_enabled: Mapped[bool] = mapped_column(default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(default=False, nullable=False)
    parent_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("procurement_categories.id", ondelete="SET NULL"),
    )
    level: Mapped[int] = mapped_column(Integer, default=1, nullable=False)

    parent: Mapped[ProcurementCategory | None] = relationship(
        remote_side="ProcurementCategory.id",
    )
    children: Mapped[list[ProcurementCategory]] = relationship(
        back_populates="parent",
        order_by="ProcurementCategory.sort_order",
    )


class LookupValue(Base, TimestampMixin):
    __tablename__ = "lookup_values"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    type: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    code: Mapped[str] = mapped_column(String(64), nullable=False)
    label_zh: Mapped[str] = mapped_column(String(128), nullable=False)
    label_en: Mapped[str] = mapped_column(String(128), nullable=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    is_enabled: Mapped[bool] = mapped_column(default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(default=False, nullable=False)
    meta: Mapped[dict | None] = mapped_column(JSONB)

    __table_args__ = (UniqueConstraint("type", "code"),)


class User(Base, TimestampMixin):
    __tablename__ = "users"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    username: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    display_name: Mapped[str] = mapped_column(String(128), nullable=False)
    password_hash: Mapped[str | None] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(32), nullable=False)
    company_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("companies.id"), nullable=False
    )
    department_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("departments.id")
    )
    preferred_locale: Mapped[str] = mapped_column(String(10), default="zh-CN", nullable=False)
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False)
    is_local_admin: Mapped[bool] = mapped_column(default=False, nullable=False)
    auth_provider: Mapped[str] = mapped_column(String(32), default="local", nullable=False)
    sso_external_id: Mapped[str | None] = mapped_column(String(255), unique=True)
    feishu_open_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    feishu_union_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    feishu_user_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    company: Mapped[Company] = relationship(back_populates="users")
    department: Mapped[Department | None] = relationship()
    cost_centers: Mapped[list[CostCenter]] = relationship(
        secondary="user_cost_centers",
    )
    departments: Mapped[list[Department]] = relationship(
        secondary="user_departments",
    )

    __table_args__ = (
        CheckConstraint(
            (
                "role IN "
                "('admin','requester','it_specialist','it_buyer',"
                "'dept_manager','finance_auditor','procurement_mgr')"
            ),
            name="valid_role",
        ),
    )


user_cost_centers = Table(
    "user_cost_centers",
    Base.metadata,
    Column(
        "user_id",
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "cost_center_id",
        PGUUID(as_uuid=True),
        ForeignKey("cost_centers.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "created_at",
        DateTime(timezone=True),
        nullable=False,
        server_default=text("now()"),
    ),
)

user_departments = Table(
    "user_departments",
    Base.metadata,
    Column(
        "user_id",
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "department_id",
        PGUUID(as_uuid=True),
        ForeignKey("departments.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "created_at",
        DateTime(timezone=True),
        nullable=False,
        server_default=text("now()"),
    ),
)

pr_collaborators = Table(
    "pr_collaborators",
    Base.metadata,
    Column(
        "pr_id",
        PGUUID(as_uuid=True),
        ForeignKey("purchase_requisitions.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "user_id",
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column(
        "added_by_id",
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    ),
    Column(
        "created_at",
        DateTime(timezone=True),
        nullable=False,
        server_default=text("now()"),
    ),
)


class Supplier(Base, TimestampMixin):
    __tablename__ = "suppliers"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    code: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    contact_name: Mapped[str | None] = mapped_column(String(128))
    contact_phone: Mapped[str | None] = mapped_column(String(32))
    contact_email: Mapped[str | None] = mapped_column(String(255))
    tax_number: Mapped[str | None] = mapped_column(String(64))
    payee_name: Mapped[str | None] = mapped_column(String(255))
    payee_bank: Mapped[str | None] = mapped_column(String(255))
    payee_bank_account: Mapped[str | None] = mapped_column(String(64))
    # "先票" (invoice before payment) or "后票". A default per supplier, overridable
    # per payment execution.
    default_invoice_timing: Mapped[str] = mapped_column(
        String(16), default="postpaid", nullable=False
    )
    notes: Mapped[str | None] = mapped_column(Text)
    access_token: Mapped[str | None] = mapped_column(String(64), unique=True)
    token_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    is_enabled: Mapped[bool] = mapped_column(default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(default=False, nullable=False)


class Item(Base, TimestampMixin):
    __tablename__ = "items"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    code: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    category: Mapped[str | None] = mapped_column(String(64))
    category_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("procurement_categories.id", ondelete="SET NULL"),
    )
    uom: Mapped[str] = mapped_column(String(16), default="EA", nullable=False)
    specification: Mapped[str | None] = mapped_column(Text)
    requires_serial: Mapped[bool] = mapped_column(default=False, nullable=False)
    is_enabled: Mapped[bool] = mapped_column(default=True, nullable=False)
    is_deleted: Mapped[bool] = mapped_column(default=False, nullable=False)
    catalog_visibility: Mapped[str] = mapped_column(
        String(16), default=CatalogVisibility.INTERNAL.value, nullable=False
    )
    catalog_guide_price: Mapped[Decimal | None] = mapped_column(Numeric(18, 4))
    skip_it_review: Mapped[bool] = mapped_column(default=False, nullable=False)
    default_expense_type_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("lookup_values.id", ondelete="SET NULL"),
    )
    allow_auto_procurement_pass: Mapped[bool] = mapped_column(default=False, nullable=False)

    procurement_category: Mapped[ProcurementCategory | None] = relationship()
    default_expense_type: Mapped[LookupValue | None] = relationship()


class DeliveryAddress(Base, TimestampMixin):
    """A reusable delivery address book entry.

    ``owner_id IS NULL`` marks a company-wide address maintained by admins and
    procurement managers; a non-null ``owner_id`` is a private entry. Both are
    scoped to the reader's company. Requisitions and orders keep a *snapshot* of
    the chosen address, so editing or deleting an entry never rewrites history.
    """

    __tablename__ = "delivery_addresses"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    label: Mapped[str | None] = mapped_column(String(64))
    contact_name: Mapped[str] = mapped_column(String(64), nullable=False)
    contact_phone: Mapped[str] = mapped_column(String(32), nullable=False)
    detail: Mapped[str] = mapped_column(Text, nullable=False)
    owner_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE")
    )
    company_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("companies.id", ondelete="CASCADE")
    )
    usage_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False)
    shared_scope: Mapped[str] = mapped_column(
        String(16), default=AddressSharedScope.RESTRICTED.value, nullable=False
    )

    owner: Mapped[User | None] = relationship(foreign_keys=[owner_id])
    company: Mapped[Company | None] = relationship()

    @property
    def is_shared(self) -> bool:
        """A null owner marks a company-wide entry; see the class docstring."""
        return self.owner_id is None

    __table_args__ = (
        Index("ix_delivery_addresses_owner_id", "owner_id"),
        Index("ix_delivery_addresses_company_id", "company_id"),
        Index("ix_delivery_addresses_last_used_at", desc("last_used_at")),
    )


class PurchaseRequisition(Base, TimestampMixin):
    __tablename__ = "purchase_requisitions"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    pr_number: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    business_reason: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(32), default=PRStatus.DRAFT.value, nullable=False)
    requester_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    company_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("companies.id"), nullable=False
    )
    department_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("departments.id")
    )
    currency: Mapped[str] = mapped_column(String(3), default="CNY", nullable=False)
    total_amount: Mapped[Decimal] = mapped_column(
        Numeric(18, 4), default=Decimal("0"), nullable=False
    )
    required_date: Mapped[date | None] = mapped_column(Date)
    delivery_address: Mapped[str | None] = mapped_column(Text)
    delivery_contact_name: Mapped[str | None] = mapped_column(String(64))
    delivery_contact_phone: Mapped[str | None] = mapped_column(String(32))
    delivery_address_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("delivery_addresses.id", ondelete="SET NULL")
    )
    expected_delivery_date: Mapped[date | None] = mapped_column(Date)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    decided_by_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True), ForeignKey("users.id"))
    decision_comment: Mapped[str | None] = mapped_column(Text)
    cost_center_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("cost_centers.id", ondelete="SET NULL"),
    )
    expense_type_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("lookup_values.id", ondelete="SET NULL"),
    )
    procurement_category_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("procurement_categories.id", ondelete="SET NULL"),
    )
    preferred_first_approver_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
    )
    request_category: Mapped[str] = mapped_column(
        String(32), default=PRRequestCategory.GENERAL.value, nullable=False
    )
    intake_track: Mapped[str] = mapped_column(
        String(16), default=PRIntakeTrack.STANDARD.value, nullable=False
    )
    requester_estimated_total: Mapped[Decimal | None] = mapped_column(Numeric(18, 4))
    returned_from_stage: Mapped[str | None] = mapped_column(String(32))
    it_review_items_fingerprint: Mapped[str | None] = mapped_column(String(64))
    triage_assignee_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    triage_entered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    it_reviewed_by_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    it_reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    it_review_comment: Mapped[str | None] = mapped_column(Text)
    procurement_reviewed_by_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    procurement_reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    procurement_review_comment: Mapped[str | None] = mapped_column(Text)
    internal_fulfillment_note: Mapped[str | None] = mapped_column(Text)

    requester: Mapped[User] = relationship(foreign_keys=[requester_id])
    decided_by: Mapped[User | None] = relationship(foreign_keys=[decided_by_id])
    preferred_first_approver: Mapped[User | None] = relationship(
        foreign_keys=[preferred_first_approver_id]
    )
    triage_assignee: Mapped[User | None] = relationship(foreign_keys=[triage_assignee_id])
    it_reviewed_by: Mapped[User | None] = relationship(foreign_keys=[it_reviewed_by_id])
    procurement_reviewed_by: Mapped[User | None] = relationship(
        foreign_keys=[procurement_reviewed_by_id]
    )
    company: Mapped[Company] = relationship()
    department: Mapped[Department | None] = relationship()
    cost_center: Mapped[CostCenter | None] = relationship()
    expense_type: Mapped[LookupValue | None] = relationship()
    procurement_category: Mapped[ProcurementCategory | None] = relationship()
    items: Mapped[list[PRItem]] = relationship(
        back_populates="pr", cascade="all, delete-orphan", order_by="PRItem.line_no"
    )
    collaborators: Mapped[list[User]] = relationship(
        secondary="pr_collaborators",
        primaryjoin="PurchaseRequisition.id == pr_collaborators.c.pr_id",
        secondaryjoin="User.id == pr_collaborators.c.user_id",
        viewonly=True,
    )


class PRItem(Base, TimestampMixin):
    __tablename__ = "pr_items"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    pr_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("purchase_requisitions.id", ondelete="CASCADE"),
        nullable=False,
    )
    line_no: Mapped[int] = mapped_column(nullable=False)
    item_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True), ForeignKey("items.id"))
    item_name: Mapped[str] = mapped_column(String(255), nullable=False)
    specification: Mapped[str | None] = mapped_column(Text)
    supplier_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("suppliers.id")
    )
    qty: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    uom: Mapped[str] = mapped_column(String(16), default="EA", nullable=False)
    unit_price: Mapped[Decimal | None] = mapped_column(
        Numeric(18, 4), default=Decimal("0"), nullable=True
    )
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 4), default=Decimal("0"), nullable=False)
    fulfilled_internally: Mapped[bool] = mapped_column(default=False, nullable=False)
    internal_fulfillment_note: Mapped[str | None] = mapped_column(Text)

    pr: Mapped[PurchaseRequisition] = relationship(back_populates="items")
    item: Mapped[Item | None] = relationship()
    supplier: Mapped[Supplier | None] = relationship()
    fulfillment_links: Mapped[list[PRFulfillmentLink]] = relationship(
        back_populates="pr_item", cascade="all, delete-orphan"
    )

    __table_args__ = (UniqueConstraint("pr_id", "line_no"),)


class PurchaseOrder(Base, TimestampMixin):
    __tablename__ = "purchase_orders"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    po_number: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    pr_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("purchase_requisitions.id"), nullable=False
    )
    supplier_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("suppliers.id"), nullable=False
    )
    company_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("companies.id"), nullable=False
    )
    status: Mapped[str] = mapped_column(
        String(32), default=POStatus.CONFIRMED.value, nullable=False
    )
    currency: Mapped[str] = mapped_column(String(3), default="CNY", nullable=False)
    total_amount: Mapped[Decimal] = mapped_column(
        Numeric(18, 4), default=Decimal("0"), nullable=False
    )
    qty_received: Mapped[Decimal] = mapped_column(
        Numeric(18, 4), default=Decimal("0"), nullable=False
    )
    amount_paid: Mapped[Decimal] = mapped_column(
        Numeric(18, 4), default=Decimal("0"), nullable=False
    )
    amount_invoiced: Mapped[Decimal] = mapped_column(
        Numeric(18, 4), default=Decimal("0"), nullable=False
    )
    source_type: Mapped[str] = mapped_column(String(32), default="manual", nullable=False)
    source_ref: Mapped[str | None] = mapped_column(String(128))
    pr_title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    delivery_address: Mapped[str | None] = mapped_column(Text)
    delivery_contact_name: Mapped[str | None] = mapped_column(String(64))
    delivery_contact_phone: Mapped[str | None] = mapped_column(String(32))
    delivery_address_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("delivery_addresses.id", ondelete="SET NULL")
    )
    expected_delivery_date: Mapped[date | None] = mapped_column(Date)
    created_by_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    close_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    closed_by_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    pr: Mapped[PurchaseRequisition] = relationship()
    supplier: Mapped[Supplier] = relationship()
    company: Mapped[Company] = relationship()
    created_by: Mapped[User] = relationship(foreign_keys=[created_by_id])
    closed_by: Mapped[User | None] = relationship(foreign_keys=[closed_by_id])
    items: Mapped[list[POItem]] = relationship(
        back_populates="po", cascade="all, delete-orphan", order_by="POItem.line_no"
    )
    payment_schedules: Mapped[list[PaymentSchedule]] = relationship(
        back_populates="po",
        cascade="all, delete-orphan",
        order_by="PaymentSchedule.installment_no",
    )
    contract_links: Mapped[list[POContractLink]] = relationship(
        back_populates="po",
        cascade="all, delete-orphan",
    )
    delivery_plans: Mapped[list[DeliveryPlan]] = relationship(
        back_populates="po", cascade="all, delete-orphan"
    )
    documents: Mapped[list[PODocument]] = relationship(
        back_populates="po", cascade="all, delete-orphan"
    )


class POItem(Base, TimestampMixin):
    __tablename__ = "po_items"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    po_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("purchase_orders.id", ondelete="CASCADE"),
        nullable=False,
    )
    pr_item_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True), ForeignKey("pr_items.id"))
    line_no: Mapped[int] = mapped_column(nullable=False)
    item_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True), ForeignKey("items.id"))
    item_name: Mapped[str] = mapped_column(String(255), nullable=False)
    specification: Mapped[str | None] = mapped_column(Text)
    qty: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    qty_received: Mapped[Decimal] = mapped_column(
        Numeric(18, 4), default=Decimal("0"), nullable=False
    )
    qty_invoiced: Mapped[Decimal] = mapped_column(
        Numeric(18, 4), default=Decimal("0"), nullable=False
    )
    uom: Mapped[str] = mapped_column(String(16), default="EA", nullable=False)
    unit_price: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)

    po: Mapped[PurchaseOrder] = relationship(back_populates="items")
    fulfillment_links: Mapped[list[PRFulfillmentLink]] = relationship(
        back_populates="po_item",
        cascade="all, delete-orphan",
    )

    __table_args__ = (UniqueConstraint("po_id", "line_no"),)


class PRFulfillmentLink(Base, TimestampMixin):
    __tablename__ = "pr_fulfillment_links"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    pr_item_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("pr_items.id", ondelete="CASCADE"),
        nullable=False,
    )
    po_item_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("po_items.id", ondelete="CASCADE"),
        nullable=False,
    )
    qty_contribution: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    fulfillment_type: Mapped[str] = mapped_column(
        String(32), default=FulfillmentType.EQUIVALENT.value, nullable=False
    )
    deviation_note: Mapped[str | None] = mapped_column(Text)
    created_by_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )

    pr_item: Mapped[PRItem] = relationship(back_populates="fulfillment_links")
    po_item: Mapped[POItem] = relationship(back_populates="fulfillment_links")
    created_by: Mapped[User] = relationship()

    __table_args__ = (
        UniqueConstraint("pr_item_id", "po_item_id", name="uq_pr_fulfillment_pr_item_po_item"),
    )


class Contract(Base, TimestampMixin):
    __tablename__ = "contracts"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    contract_number: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    po_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("purchase_orders.id"), nullable=True
    )
    supplier_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("suppliers.id"), nullable=False
    )
    # The contracting entity. A contract is a legal document, so exactly one of
    # our companies signs it; the check that every linked order belongs to that
    # company lives in link_po_contract.
    company_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("companies.id"), nullable=True, index=True
    )
    contract_type: Mapped[str] = mapped_column(
        String(32), default=ContractType.PO_LINKED.value, nullable=False
    )
    service_category: Mapped[str | None] = mapped_column(String(32))
    billing_mode: Mapped[str | None] = mapped_column(String(16))
    billing_cycle: Mapped[str | None] = mapped_column(String(16))
    billing_day: Mapped[int | None] = mapped_column(Integer)
    estimated_period_amount: Mapped[Decimal | None] = mapped_column(Numeric(18, 4))
    monthly_budget_cap: Mapped[Decimal | None] = mapped_column(Numeric(18, 4))
    mom_increase_pct_threshold: Mapped[Decimal | None] = mapped_column(Numeric(8, 2))
    mom_increase_min_abs_cny: Mapped[Decimal | None] = mapped_column(Numeric(18, 4))
    exception_approval_mode: Mapped[str] = mapped_column(
        String(24), default=ExceptionApprovalMode.AUTO_THRESHOLD.value, nullable=False
    )
    auto_confirm_fixed: Mapped[bool] = mapped_column(default=False, nullable=False)
    is_uncapped: Mapped[bool] = mapped_column(default=False, nullable=False)
    cost_center_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("cost_centers.id", ondelete="SET NULL"), index=True
    )
    department_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("departments.id", ondelete="SET NULL"), index=True
    )
    expense_type_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("lookup_values.id", ondelete="SET NULL")
    )
    procurement_category_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("procurement_categories.id", ondelete="SET NULL")
    )
    owner_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), index=True
    )
    collaborator_ids: Mapped[list[str] | None] = mapped_column(JSONB, nullable=True)
    parent_contract_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("contracts.id", ondelete="SET NULL"), index=True
    )
    renewal_reminder_days: Mapped[int] = mapped_column(Integer, default=60, nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    current_version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    status: Mapped[str] = mapped_column(
        String(32), default=ContractStatus.ACTIVE.value, nullable=False
    )
    currency: Mapped[str] = mapped_column(String(3), default="CNY", nullable=False)
    total_amount: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    signed_date: Mapped[date | None] = mapped_column(Date)
    effective_date: Mapped[date | None] = mapped_column(Date)
    expiry_date: Mapped[date | None] = mapped_column(Date)
    notes: Mapped[str | None] = mapped_column(Text)

    po: Mapped[PurchaseOrder | None] = relationship()
    supplier: Mapped[Supplier] = relationship()
    company: Mapped[Company | None] = relationship()
    cost_center: Mapped[CostCenter | None] = relationship()
    department: Mapped[Department | None] = relationship()
    expense_type: Mapped[LookupValue | None] = relationship()
    procurement_category: Mapped[ProcurementCategory | None] = relationship()
    owner: Mapped[User | None] = relationship(foreign_keys=[owner_id])
    parent_contract: Mapped[Contract | None] = relationship(
        remote_side=[id], foreign_keys=[parent_contract_id]
    )
    schedules: Mapped[list[PaymentSchedule]] = relationship(
        back_populates="contract",
        cascade="all, delete-orphan",
        order_by="PaymentSchedule.installment_no",
    )
    versions: Mapped[list[ContractVersion]] = relationship(
        back_populates="contract",
        cascade="all, delete-orphan",
        order_by="ContractVersion.version_number",
    )
    po_links: Mapped[list[POContractLink]] = relationship(
        back_populates="contract",
        cascade="all, delete-orphan",
    )
    delivery_plans: Mapped[list[DeliveryPlan]] = relationship(
        back_populates="contract", cascade="all, delete-orphan"
    )


class POContractLink(Base, TimestampMixin):
    __tablename__ = "po_contract_links"

    po_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("purchase_orders.id", ondelete="CASCADE"),
        primary_key=True,
    )
    contract_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("contracts.id", ondelete="CASCADE"),
        primary_key=True,
    )

    po: Mapped[PurchaseOrder] = relationship(back_populates="contract_links")
    contract: Mapped[Contract] = relationship(back_populates="po_links")


class ContractVersion(Base, TimestampMixin):
    __tablename__ = "contract_versions"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    contract_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("contracts.id", ondelete="CASCADE"),
        nullable=False,
    )
    version_number: Mapped[int] = mapped_column(Integer, nullable=False)
    change_type: Mapped[str] = mapped_column(String(32), default="created", nullable=False)
    change_reason: Mapped[str | None] = mapped_column(Text)
    change_summary: Mapped[str | None] = mapped_column(String(500))
    snapshot_json: Mapped[dict[str, JSONValue]] = mapped_column(JSONB, nullable=False)
    changed_by_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True), ForeignKey("users.id"))

    contract: Mapped[Contract] = relationship(back_populates="versions")
    changed_by: Mapped[User | None] = relationship()

    __table_args__ = (
        UniqueConstraint("contract_id", "version_number"),
        Index("ix_contract_versions_contract_id", "contract_id"),
    )


class PaymentSchedule(Base, TimestampMixin):
    __tablename__ = "payment_schedules"
    # A schedule item belongs to exactly one parent: a Contract OR a PurchaseOrder.
    # The CHECK constraint is enforced in migration 0018.

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    contract_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("contracts.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    po_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("purchase_orders.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    installment_no: Mapped[int] = mapped_column(Integer, nullable=False)
    label: Mapped[str] = mapped_column(String(128), nullable=False)
    planned_amount: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    planned_date: Mapped[date | None] = mapped_column(Date)
    trigger_type: Mapped[str] = mapped_column(
        String(32),
        default=PaymentTriggerType.FIXED_DATE.value,
        nullable=False,
    )
    trigger_description: Mapped[str | None] = mapped_column(String(255))
    status: Mapped[str] = mapped_column(
        String(32),
        default=ScheduleItemStatus.PLANNED.value,
        nullable=False,
    )
    actual_amount: Mapped[Decimal | None] = mapped_column(Numeric(18, 4))
    actual_date: Mapped[date | None] = mapped_column(Date)
    # Recurring service bill fields (ADR 0007):
    # - planned_amount = monthly fixed rent / estimated baseline
    # - confirmed_amount = IT-confirmed billable amount (NEVER overwrite actual_amount before payment)
    # - actual_amount = actual paid amount (set only on payment execution/confirmation)
    billing_period: Mapped[str | None] = mapped_column(String(16), index=True)
    bill_number: Mapped[str | None] = mapped_column(String(64), unique=True, index=True)
    confirmed_amount: Mapped[Decimal | None] = mapped_column(Numeric(18, 4))
    service_confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    service_confirmed_by_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    service_confirm_note: Mapped[str | None] = mapped_column(Text)
    bill_document_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("documents.id", ondelete="SET NULL")
    )
    exception_status: Mapped[str] = mapped_column(
        String(24), default=BillExceptionStatus.NONE.value, nullable=False
    )
    exception_reasons_json: Mapped[list[dict[str, JSONValue]] | None] = mapped_column(JSONB)
    active_approval_instance_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("approval_instances.id", ondelete="SET NULL")
    )
    confirmation_version: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    payment_record_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("payment_records.id", ondelete="SET NULL"),
    )
    invoice_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("invoices.id", ondelete="SET NULL"),
    )
    notes: Mapped[str | None] = mapped_column(Text)

    contract: Mapped[Contract | None] = relationship(back_populates="schedules")
    po: Mapped[PurchaseOrder | None] = relationship(
        "PurchaseOrder", back_populates="payment_schedules"
    )
    payment_record: Mapped[PaymentRecord | None] = relationship(
        foreign_keys=[payment_record_id],
    )
    invoice: Mapped[Invoice | None] = relationship()
    service_confirmed_by: Mapped[User | None] = relationship(foreign_keys=[service_confirmed_by_id])
    bill_document: Mapped[Document | None] = relationship(foreign_keys=[bill_document_id])


class Shipment(Base, TimestampMixin):
    __tablename__ = "shipments"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    shipment_number: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    po_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("purchase_orders.id"), nullable=False
    )
    contract_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("contracts.id", ondelete="SET NULL"), nullable=True
    )
    batch_no: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    is_default: Mapped[bool] = mapped_column(default=False, nullable=False)
    status: Mapped[str] = mapped_column(
        String(32), default=ShipmentStatus.PENDING.value, nullable=False
    )
    carrier: Mapped[str | None] = mapped_column(String(128))
    tracking_number: Mapped[str | None] = mapped_column(String(128))
    expected_date: Mapped[date | None] = mapped_column(Date)
    actual_date: Mapped[date | None] = mapped_column(Date)
    received_by_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id")
    )
    notes: Mapped[str | None] = mapped_column(Text)

    po: Mapped[PurchaseOrder] = relationship()
    contract: Mapped[Contract | None] = relationship()
    received_by: Mapped[User | None] = relationship()
    items: Mapped[list[ShipmentItem]] = relationship(
        back_populates="shipment", cascade="all, delete-orphan", order_by="ShipmentItem.line_no"
    )
    documents: Mapped[list[ShipmentDocument]] = relationship(
        back_populates="shipment",
        cascade="all, delete-orphan",
        order_by="ShipmentDocument.display_order",
    )

    __table_args__ = (UniqueConstraint("po_id", "batch_no"),)


class ShipmentDocument(Base):
    __tablename__ = "shipment_documents"

    shipment_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("shipments.id", ondelete="CASCADE"), primary_key=True
    )
    document_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("documents.id", ondelete="RESTRICT"), primary_key=True
    )
    role: Mapped[str] = mapped_column(String(32), default="attachment", nullable=False)
    display_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC), nullable=False
    )

    shipment: Mapped[Shipment] = relationship(back_populates="documents")
    document: Mapped[Document] = relationship()


class ShipmentItem(Base, TimestampMixin):
    __tablename__ = "shipment_items"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    shipment_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("shipments.id", ondelete="CASCADE"),
        nullable=False,
    )
    po_item_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("po_items.id"), nullable=False
    )
    line_no: Mapped[int] = mapped_column(Integer, nullable=False)
    item_name: Mapped[str] = mapped_column(String(255), nullable=False)
    qty_shipped: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    qty_received: Mapped[Decimal] = mapped_column(
        Numeric(18, 4), default=Decimal("0"), nullable=False
    )
    unit_price: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)

    shipment: Mapped[Shipment] = relationship(back_populates="items")
    po_item: Mapped[POItem] = relationship()


class SerialNumberEntry(Base, TimestampMixin):
    __tablename__ = "serial_number_entries"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    shipment_item_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("shipment_items.id", ondelete="CASCADE"),
        nullable=False,
    )
    serial_number: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    manufacturer: Mapped[str | None] = mapped_column(String(128))
    model_number: Mapped[str | None] = mapped_column(String(128))
    warranty_expiry: Mapped[date | None] = mapped_column(Date)
    asset_id: Mapped[str | None] = mapped_column(String(64))
    asset_system: Mapped[str | None] = mapped_column(String(32))


class Receipt(Base, TimestampMixin):
    """One act of receiving goods against a purchase order line.

    Receiving used to be folded into the shipment record (``ShipmentItem``
    carried both ``qty_shipped`` and ``qty_received``), which made "the supplier
    shipped it" and "we accepted it" the same event and left no room for several
    partial receipts. Receipts are their own rows so a line can be received in
    as many steps as reality needs, each one attributable to a person and a
    moment.
    """

    __tablename__ = "receipts"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    po_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("purchase_orders.id", ondelete="CASCADE"), nullable=False
    )
    po_item_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("po_items.id", ondelete="CASCADE"), nullable=False
    )
    # Which batch this receipt belongs to, when the receiver can tell. Nullable
    # and SET NULL on delete: removing a batch must not erase the fact that the
    # goods were received.
    shipment_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("shipments.id", ondelete="SET NULL")
    )
    qty: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    received_by_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL")
    )
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)

    po: Mapped[PurchaseOrder] = relationship()
    po_item: Mapped[POItem] = relationship()
    shipment: Mapped[Shipment | None] = relationship()
    received_by: Mapped[User | None] = relationship()


class PaymentRecord(Base, TimestampMixin):
    __tablename__ = "payment_records"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    payment_number: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    po_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("purchase_orders.id"), nullable=True
    )
    installment_no: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="CNY", nullable=False)
    due_date: Mapped[date | None] = mapped_column(Date)
    payment_date: Mapped[date | None] = mapped_column(Date)
    payment_method: Mapped[str] = mapped_column(String(32), default="bank_transfer", nullable=False)
    transaction_ref: Mapped[str | None] = mapped_column(String(128))
    status: Mapped[str] = mapped_column(
        String(32), default=PaymentStatus.PENDING.value, nullable=False
    )
    notes: Mapped[str | None] = mapped_column(Text)
    # 先票 / 后票, plus the invoice that backs a 先票 payment and the deadline
    # for a 后票 one to catch up.
    invoice_timing: Mapped[str | None] = mapped_column(String(16))
    invoice_due_date: Mapped[date | None] = mapped_column(Date)
    invoice_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("invoices.id", ondelete="SET NULL")
    )
    schedule_item_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("payment_schedules.id", ondelete="SET NULL"),
    )
    contract_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("contracts.id", ondelete="SET NULL"),
        index=True,
    )

    po: Mapped[PurchaseOrder | None] = relationship()
    contract: Mapped[Contract | None] = relationship(foreign_keys=[contract_id])


class Invoice(Base, TimestampMixin):
    __tablename__ = "invoices"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    internal_number: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    invoice_number: Mapped[str] = mapped_column(String(64), nullable=False)
    supplier_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("suppliers.id"), nullable=False
    )
    contract_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("contracts.id", ondelete="SET NULL"), index=True
    )
    invoice_date: Mapped[date] = mapped_column(Date, nullable=False)
    received_date: Mapped[date | None] = mapped_column(Date)
    due_date: Mapped[date | None] = mapped_column(Date)
    subtotal: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    tax_amount: Mapped[Decimal] = mapped_column(
        Numeric(18, 4), default=Decimal("0"), nullable=False
    )
    total_amount: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="CNY", nullable=False)
    tax_number: Mapped[str | None] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(
        String(32), default=InvoiceStatus.DRAFT.value, nullable=False
    )
    is_fully_matched: Mapped[bool] = mapped_column(default=False, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)

    supplier: Mapped[Supplier] = relationship()
    contract: Mapped[Contract | None] = relationship(foreign_keys=[contract_id])
    lines: Mapped[list[InvoiceLine]] = relationship(
        back_populates="invoice", cascade="all, delete-orphan", order_by="InvoiceLine.line_no"
    )
    attachments: Mapped[list[InvoiceDocument]] = relationship(
        back_populates="invoice", cascade="all, delete-orphan"
    )

    __table_args__ = (
        UniqueConstraint("supplier_id", "invoice_number", name="uq_invoices_supplier_number"),
    )


class Document(Base):
    __tablename__ = "documents"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    storage_key: Mapped[str] = mapped_column(Text, unique=True, nullable=False)
    storage_backend: Mapped[str] = mapped_column(String(20), default="local", nullable=False)
    original_filename: Mapped[str] = mapped_column(Text, nullable=False)
    content_type: Mapped[str] = mapped_column(String(128), nullable=False)
    file_size: Mapped[int] = mapped_column(Integer, nullable=False)
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    doc_category: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    is_private: Mapped[bool] = mapped_column(default=True, nullable=False)
    uploaded_by_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.utcnow(), nullable=False
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (UniqueConstraint("content_hash", "storage_backend"),)


class InvoiceDocument(Base):
    __tablename__ = "invoice_documents"

    invoice_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("invoices.id", ondelete="CASCADE"), primary_key=True
    )
    document_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("documents.id", ondelete="RESTRICT"), primary_key=True
    )
    role: Mapped[str] = mapped_column(String(32), default="attachment", nullable=False)
    display_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.utcnow(), nullable=False
    )

    invoice: Mapped[Invoice] = relationship(back_populates="attachments")
    document: Mapped[Document] = relationship()


class DocumentDownloadToken(Base):
    __tablename__ = "document_download_tokens"

    token: Mapped[str] = mapped_column(String(64), primary_key=True)
    document_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("documents.id", ondelete="CASCADE"), nullable=False
    )
    created_by_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.utcnow(), nullable=False
    )


class ApiToken(Base, TimestampMixin):
    """Personal access token (PAT) — long-lived user credential for API access.

    Used by scripts, other systems and AI agents. Only ``sha256(secret)`` is
    stored: the plaintext is returned exactly once, at creation time.
    ``token_prefix`` is not a secret by itself — it is shown in the UI and used
    to locate the row before the constant-time hash comparison.
    """

    __tablename__ = "api_tokens"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    user_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    token_prefix: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    scopes: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_used_ip: Mapped[str | None] = mapped_column(String(64))
    created_by_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True), ForeignKey("users.id"))

    __table_args__ = (
        UniqueConstraint("token_hash"),
        Index("ix_api_tokens_user_revoked", "user_id", "revoked_at"),
    )


class SKUPriceRecord(Base, TimestampMixin):
    __tablename__ = "sku_price_records"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    item_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("items.id", ondelete="CASCADE"), nullable=False, index=True
    )
    supplier_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("suppliers.id")
    )
    price: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="CNY", nullable=False)
    quotation_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    source_type: Mapped[str] = mapped_column(String(32), default="manual", nullable=False)
    source_ref: Mapped[str | None] = mapped_column(String(128))
    entered_by_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True), ForeignKey("users.id"))
    notes: Mapped[str | None] = mapped_column(Text)

    item: Mapped[Item] = relationship()
    supplier: Mapped[Supplier | None] = relationship()


class SKUPriceBenchmark(Base, TimestampMixin):
    __tablename__ = "sku_price_benchmarks"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    item_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("items.id", ondelete="CASCADE"), nullable=False
    )
    window_days: Mapped[int] = mapped_column(Integer, nullable=False)
    avg_price: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    median_price: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    stddev: Mapped[Decimal] = mapped_column(Numeric(18, 4), default=Decimal("0"), nullable=False)
    min_price: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    max_price: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    sample_size: Mapped[int] = mapped_column(Integer, nullable=False)
    last_refreshed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.utcnow(), nullable=False
    )

    __table_args__ = (UniqueConstraint("item_id", "window_days"),)


class SKUPriceAnomaly(Base, TimestampMixin):
    __tablename__ = "sku_price_anomalies"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    item_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("items.id", ondelete="CASCADE"), nullable=False, index=True
    )
    price_record_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("sku_price_records.id", ondelete="SET NULL")
    )
    baseline_avg_price: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    observed_price: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    deviation_pct: Mapped[Decimal] = mapped_column(Numeric(9, 4), nullable=False)
    severity: Mapped[str] = mapped_column(String(16), default="warning", nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="new", nullable=False)
    notes: Mapped[str | None] = mapped_column(Text)
    acknowledged_by_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id")
    )
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ContractDocument(Base):
    __tablename__ = "contract_documents"

    contract_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("contracts.id", ondelete="CASCADE"), primary_key=True
    )
    document_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("documents.id", ondelete="RESTRICT"), primary_key=True
    )
    role: Mapped[str] = mapped_column(String(32), default="scan", nullable=False)
    ocr_text: Mapped[str | None] = mapped_column(Text)
    display_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.utcnow(), nullable=False
    )


class PODocument(Base):
    __tablename__ = "po_documents"

    po_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("purchase_orders.id", ondelete="CASCADE"), primary_key=True
    )
    document_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("documents.id", ondelete="RESTRICT"), primary_key=True
    )
    role: Mapped[str] = mapped_column(String(32), default="attachment", nullable=False)
    display_order: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC), nullable=False
    )

    po: Mapped[PurchaseOrder] = relationship(back_populates="documents")
    document: Mapped[Document] = relationship()


class InvoiceLine(Base, TimestampMixin):
    __tablename__ = "invoice_lines"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    invoice_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("invoices.id", ondelete="CASCADE"), nullable=False
    )
    po_item_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("po_items.id", ondelete="SET NULL")
    )
    line_type: Mapped[str] = mapped_column(
        String(32), default=InvoiceLineType.PRODUCT.value, nullable=False
    )
    line_no: Mapped[int] = mapped_column(Integer, nullable=False)
    item_name: Mapped[str] = mapped_column(String(255), nullable=False)
    qty: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    unit_price: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    subtotal: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    tax_amount: Mapped[Decimal] = mapped_column(
        Numeric(18, 4), default=Decimal("0"), nullable=False
    )

    invoice: Mapped[Invoice] = relationship(back_populates="lines")


class ApprovalInstance(Base, TimestampMixin):
    __tablename__ = "approval_instances"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    biz_type: Mapped[str] = mapped_column(String(50), nullable=False)
    biz_id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), nullable=False)
    biz_number: Mapped[str | None] = mapped_column(String(100))
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="pending", nullable=False)
    current_stage: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    total_stages: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    submitter_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    company_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("companies.id"), nullable=False
    )
    amount: Mapped[Decimal | None] = mapped_column(Numeric(18, 4))
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    submitter: Mapped[User] = relationship()
    tasks: Mapped[list[ApprovalTask]] = relationship(
        back_populates="instance", cascade="all, delete-orphan", order_by="ApprovalTask.stage_order"
    )

    __table_args__ = (
        Index("ix_approval_instances_biz", "biz_type", "biz_id"),
        Index("ix_approval_instances_status", "status"),
    )


class ApprovalTask(Base, TimestampMixin):
    __tablename__ = "approval_tasks"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    instance_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("approval_instances.id", ondelete="CASCADE"),
        nullable=False,
    )
    stage_order: Mapped[int] = mapped_column(Integer, nullable=False)
    stage_name: Mapped[str] = mapped_column(String(100), nullable=False)
    assignee_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    assignee_role: Mapped[str | None] = mapped_column(String(100))
    status: Mapped[str] = mapped_column(String(20), default="pending", nullable=False)
    action: Mapped[str | None] = mapped_column(String(20))
    comment: Mapped[str | None] = mapped_column(Text)
    meta: Mapped[dict[str, JSONValue]] = mapped_column(JSONB, default=dict, nullable=False)
    assigned_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.utcnow(), nullable=False
    )
    acted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    instance: Mapped[ApprovalInstance] = relationship(back_populates="tasks")
    assignee: Mapped[User] = relationship()


class AIModel(Base, TimestampMixin):
    __tablename__ = "ai_models"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    name: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    provider: Mapped[str] = mapped_column(String(32), nullable=False)
    model_string: Mapped[str] = mapped_column(String(128), nullable=False)
    modality: Mapped[str] = mapped_column(String(16), default="text", nullable=False)
    api_key_encrypted: Mapped[str | None] = mapped_column(Text)
    api_base: Mapped[str | None] = mapped_column(String(255))
    timeout_s: Mapped[int] = mapped_column(Integer, default=60, nullable=False)
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False)
    priority: Mapped[int] = mapped_column(Integer, default=100, nullable=False)
    capabilities: Mapped[dict[str, JSONValue] | None] = mapped_column(JSONB)


class AIFeatureRouting(Base, TimestampMixin):
    __tablename__ = "ai_feature_routing"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    feature_code: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    primary_model_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("ai_models.id")
    )
    fallback_model_ids: Mapped[list[str] | None] = mapped_column(JSONB)
    prompt_template: Mapped[str | None] = mapped_column(Text)
    temperature: Mapped[Decimal] = mapped_column(
        Numeric(3, 2), default=Decimal("0.3"), nullable=False
    )
    max_tokens: Mapped[int] = mapped_column(Integer, default=1024, nullable=False)
    enabled: Mapped[bool] = mapped_column(default=True, nullable=False)


class AICallLog(Base):
    __tablename__ = "ai_call_logs"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.utcnow(), nullable=False
    )
    feature_code: Mapped[str] = mapped_column(String(64), nullable=False)
    user_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True), ForeignKey("users.id"))
    model_name: Mapped[str | None] = mapped_column(String(64))
    provider: Mapped[str | None] = mapped_column(String(32))
    prompt_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    completion_tokens: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="success", nullable=False)
    error: Mapped[str | None] = mapped_column(Text)

    __table_args__ = (Index("ix_ai_call_logs_feature_time", "feature_code", "occurred_at"),)


class ImpersonationSession(Base):
    __tablename__ = "impersonation_sessions"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    admin_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    target_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.utcnow(), nullable=False
    )
    actor_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True), ForeignKey("users.id"))
    actor_name: Mapped[str | None] = mapped_column(String(128))
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    resource_type: Mapped[str | None] = mapped_column(String(64))
    resource_id: Mapped[str | None] = mapped_column(String(64))
    metadata_json: Mapped[dict[str, JSONValue] | None] = mapped_column(JSONB)
    comment: Mapped[str | None] = mapped_column(Text)


# === System parameters ===


class SystemParameterCategory(StrEnum):
    APPROVAL = "approval"
    AUTH = "auth"
    SKU = "sku"
    CONTRACT = "contract"
    UPLOAD = "upload"
    PAGINATION = "pagination"
    AUDIT = "audit"
    PAYMENT = "payment"
    FEISHU = "feishu"
    EMAIL = "email"
    CURRENCY = "currency"
    NOTIFICATION = "notification"
    SYSTEM = "system"
    FULFILLMENT = "fulfillment"
    EXPORT = "export"
    API = "api"


class SystemParameter(Base, TimestampMixin):
    __tablename__ = "system_parameters"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    key: Mapped[str] = mapped_column(String(128), nullable=False)
    category: Mapped[SystemParameterCategory] = mapped_column(
        SQLEnum(
            SystemParameterCategory,
            native_enum=False,
            length=32,
            values_callable=lambda e: [m.value for m in e],
        ),
        nullable=False,
    )
    value: Mapped[JSONValue] = mapped_column(JSONB, nullable=False)
    data_type: Mapped[str] = mapped_column(String(16), nullable=False)
    default_value: Mapped[JSONValue] = mapped_column(JSONB, nullable=False)
    min_value: Mapped[JSONValue | None] = mapped_column(JSONB)
    max_value: Mapped[JSONValue | None] = mapped_column(JSONB)
    unit: Mapped[str | None] = mapped_column(String(32))
    description_zh: Mapped[str] = mapped_column(Text, nullable=False)
    description_en: Mapped[str] = mapped_column(Text, nullable=False)
    is_sensitive: Mapped[bool] = mapped_column(default=False, nullable=False)
    updated_by_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True), ForeignKey("users.id"))

    __table_args__ = (
        UniqueConstraint("key"),
        Index("ix_system_parameters_category", "category"),
    )


class NotificationCategory(StrEnum):
    APPROVAL = "approval"
    TRIAGE = "triage"
    PO_CREATED = "po_created"
    PAYMENT_PENDING = "payment_pending"
    CONTRACT_EXPIRING = "contract_expiring"
    PRICE_ANOMALY = "price_anomaly"
    SYSTEM = "system"
    # Goods arriving is the requester's news to the procurement side, and the
    # reverse: it is its own category so it can be muted independently.
    RECEIPT_RECORDED = "receipt_recorded"
    FEISHU_PR_SUBMITTED = "feishu_pr_submitted"
    FEISHU_APPROVAL_DECIDED = "feishu_approval_decided"
    FEISHU_PO_CREATED = "feishu_po_created"
    FEISHU_PAYMENT_PENDING = "feishu_payment_pending"
    FEISHU_CONTRACT_EXPIRING = "feishu_contract_expiring"


class NotificationChannel(StrEnum):
    IN_APP = "in_app"
    EMAIL = "email"
    WEBHOOK = "webhook"
    FEISHU = "feishu"


class NotificationDeliveryStatus(StrEnum):
    PENDING = "pending"
    SENT = "sent"
    FAILED = "failed"
    SKIPPED = "skipped"


class Notification(Base, TimestampMixin):
    __tablename__ = "notifications"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    user_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    category: Mapped[NotificationCategory] = mapped_column(
        SQLEnum(
            NotificationCategory,
            native_enum=False,
            length=32,
            values_callable=lambda e: [m.value for m in e],
        ),
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    body: Mapped[str | None] = mapped_column(Text)
    link_url: Mapped[str | None] = mapped_column(String(255))
    biz_type: Mapped[str | None] = mapped_column(String(64))
    biz_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True))
    meta: Mapped[dict[str, JSONValue]] = mapped_column(JSONB, default=dict, nullable=False)
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sent_via: Mapped[list[str]] = mapped_column(JSONB, default=list, nullable=False)
    # Identifies an event announcement so the same object+change is not announced
    # twice inside the dedupe window. NULL for notifications that are not events.
    dedupe_key: Mapped[str | None] = mapped_column(String(160))

    user: Mapped[User] = relationship()

    __table_args__ = (
        Index("ix_notifications_user_read", "user_id", "read_at"),
        Index("ix_notifications_user_created", "user_id", desc("created_at")),
        Index("ix_notifications_user_dedupe", "user_id", "dedupe_key"),
    )


class NotificationSubscription(Base, TimestampMixin):
    __tablename__ = "notification_subscriptions"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    user_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    category: Mapped[NotificationCategory] = mapped_column(
        SQLEnum(
            NotificationCategory,
            native_enum=False,
            length=32,
            values_callable=lambda e: [m.value for m in e],
        ),
        nullable=False,
    )
    in_app_enabled: Mapped[bool] = mapped_column(default=True, nullable=False)
    email_enabled: Mapped[bool] = mapped_column(default=False, nullable=False)
    feishu_enabled: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=text("true"), nullable=False
    )

    user: Mapped[User] = relationship()

    __table_args__ = (UniqueConstraint("user_id", "category"),)


class NotificationDelivery(Base, TimestampMixin):
    """One outbound attempt per (notification, channel).

    The row is created before the provider call and updated afterwards, so a
    failed or duplicated send is inspectable instead of only living in logs. The
    Feishu ``message_id`` is kept so a later release can update a card in place
    rather than pushing a new one.
    """

    __tablename__ = "notification_deliveries"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    notification_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("notifications.id", ondelete="CASCADE"),
        nullable=False,
    )
    channel: Mapped[str] = mapped_column(String(16), nullable=False)
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default=NotificationDeliveryStatus.PENDING.value
    )
    attempts: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    last_error: Mapped[str | None] = mapped_column(Text)
    message_id: Mapped[str | None] = mapped_column(String(128))
    next_retry_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    notification: Mapped[Notification] = relationship()

    __table_args__ = (
        Index("ix_notification_deliveries_notification", "notification_id"),
        Index("ix_notification_deliveries_retry", "status", "next_retry_at"),
    )


# === Approval DSL (rules + delegations) ===


class ApprovalRule(Base, TimestampMixin):
    __tablename__ = "approval_rules"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    biz_type: Mapped[str] = mapped_column(String(64), nullable=False)
    amount_min: Mapped[Decimal | None] = mapped_column(Numeric(18, 4))
    amount_max: Mapped[Decimal | None] = mapped_column(Numeric(18, 4))
    department_ids: Mapped[list[str] | None] = mapped_column(JSONB, nullable=True)
    cost_center_ids: Mapped[list[str] | None] = mapped_column(JSONB, nullable=True)
    stages: Mapped[list[dict[str, JSONValue]]] = mapped_column(JSONB, default=list, nullable=False)
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False)
    priority: Mapped[int] = mapped_column(Integer, default=100, nullable=False)

    __table_args__ = (
        Index("ix_approval_rules_biz_type", "biz_type"),
        Index("ix_approval_rules_active_priority", "is_active", "priority"),
    )


class ApproverDelegation(Base, TimestampMixin):
    __tablename__ = "approver_delegations"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    from_user_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    to_user_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    reason: Mapped[str | None] = mapped_column(String(255))
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    from_user: Mapped[User] = relationship(foreign_keys=[from_user_id])
    to_user: Mapped[User] = relationship(foreign_keys=[to_user_id])

    __table_args__ = (
        CheckConstraint("from_user_id <> to_user_id", name="distinct_users"),
        CheckConstraint("ends_at > starts_at", name="valid_window"),
        Index("ix_approver_delegations_from_user", "from_user_id"),
        Index("ix_approver_delegations_to_user", "to_user_id"),
    )


class RFQStatus(StrEnum):
    DRAFT = "draft"
    SENT = "sent"
    QUOTING = "quoting"
    EVALUATION = "evaluation"
    AWARDED = "awarded"
    CLOSED = "closed"
    CANCELLED = "cancelled"


class RFQ(Base, TimestampMixin):
    __tablename__ = "rfqs"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    rfq_number: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    status: Mapped[str] = mapped_column(String(32), default=RFQStatus.DRAFT.value, nullable=False)
    pr_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("purchase_requisitions.id", ondelete="SET NULL")
    )
    deadline: Mapped[date | None] = mapped_column(Date)
    notes: Mapped[str | None] = mapped_column(Text)
    created_by_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )
    company_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("companies.id"), nullable=False
    )
    awarded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    items: Mapped[list[RFQItem]] = relationship(back_populates="rfq", cascade="all, delete-orphan")
    suppliers: Mapped[list[RFQSupplier]] = relationship(
        back_populates="rfq", cascade="all, delete-orphan"
    )
    quotes: Mapped[list[RFQQuote]] = relationship(
        back_populates="rfq", cascade="all, delete-orphan"
    )
    created_by: Mapped[User] = relationship()


class RFQItem(Base, TimestampMixin):
    __tablename__ = "rfq_items"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    rfq_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("rfqs.id", ondelete="CASCADE"), nullable=False
    )
    item_id: Mapped[UUID | None] = mapped_column(PGUUID(as_uuid=True), ForeignKey("items.id"))
    item_name: Mapped[str] = mapped_column(String(255), nullable=False)
    specification: Mapped[str | None] = mapped_column(Text)
    qty: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    uom: Mapped[str] = mapped_column(String(16), default="EA", nullable=False)

    rfq: Mapped[RFQ] = relationship(back_populates="items")


class RFQSupplier(Base, TimestampMixin):
    __tablename__ = "rfq_suppliers"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    rfq_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("rfqs.id", ondelete="CASCADE"), nullable=False
    )
    supplier_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("suppliers.id"), nullable=False
    )
    status: Mapped[str] = mapped_column(String(32), default="invited", nullable=False)
    invited_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    rfq: Mapped[RFQ] = relationship(back_populates="suppliers")
    supplier: Mapped[Supplier] = relationship()


class RFQQuote(Base, TimestampMixin):
    __tablename__ = "rfq_quotes"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    rfq_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("rfqs.id", ondelete="CASCADE"), nullable=False
    )
    rfq_item_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("rfq_items.id", ondelete="CASCADE"), nullable=False
    )
    supplier_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("suppliers.id"), nullable=False
    )
    unit_price: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="CNY", nullable=False)
    delivery_days: Mapped[int | None] = mapped_column(Integer)
    valid_until: Mapped[date | None] = mapped_column(Date)
    notes: Mapped[str | None] = mapped_column(Text)
    is_selected: Mapped[bool] = mapped_column(default=False, nullable=False)

    rfq: Mapped[RFQ] = relationship(back_populates="quotes")
    rfq_item: Mapped[RFQItem] = relationship()
    supplier: Mapped[Supplier] = relationship()


class DocumentTemplate(Base, TimestampMixin):
    __tablename__ = "document_templates"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    code: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    template_document_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("documents.id", ondelete="SET NULL"),
    )
    filename_template: Mapped[str] = mapped_column(Text, nullable=False)
    is_enabled: Mapped[bool] = mapped_column(default=True, nullable=False)

    template_document: Mapped[Document | None] = relationship(foreign_keys=[template_document_id])


class DeliveryPlan(Base, TimestampMixin):
    __tablename__ = "delivery_plans"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    po_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("purchase_orders.id", ondelete="SET NULL"), nullable=True
    )
    contract_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("contracts.id", ondelete="SET NULL"), nullable=True
    )
    item_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("items.id"), nullable=False
    )
    plan_name: Mapped[str] = mapped_column(String(200), nullable=False)
    planned_qty: Mapped[int] = mapped_column(Integer, nullable=False)
    planned_date: Mapped[date] = mapped_column(Date, nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(
        String(32), default=DeliveryPlanStatus.PLANNED.value, nullable=False
    )
    created_by_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id"), nullable=False
    )

    po: Mapped[PurchaseOrder | None] = relationship(back_populates="delivery_plans")
    contract: Mapped[Contract | None] = relationship(back_populates="delivery_plans")
    item: Mapped[Item] = relationship()
    created_by: Mapped[User] = relationship()

    __table_args__ = (
        CheckConstraint(
            "po_id IS NOT NULL OR contract_id IS NOT NULL",
            name="ck_delivery_plans_po_or_contract",
        ),
        Index("ix_delivery_plans_po_date", "po_id", "planned_date"),
        Index("ix_delivery_plans_contract_date", "contract_id", "planned_date"),
        Index("ix_delivery_plans_status", "status"),
    )


# ── Reporting & Insights ──────────────────────────────────────────────


class BudgetScopeType(StrEnum):
    DEPARTMENT = "department"
    CATEGORY = "category"
    PROJECT = "project"
    COMPANY = "company"


class BudgetPeriodType(StrEnum):
    ANNUAL = "annual"
    QUARTERLY = "quarterly"
    MONTHLY = "monthly"


class Budget(Base, TimestampMixin):
    __tablename__ = "budgets"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_uuid)
    scope_type: Mapped[str] = mapped_column(String(20), nullable=False)
    scope_id: Mapped[UUID] = mapped_column(nullable=False)
    period_type: Mapped[str] = mapped_column(String(20), nullable=False)
    period_start: Mapped[date] = mapped_column(Date, nullable=False)
    period_end: Mapped[date] = mapped_column(Date, nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="CNY")
    notes: Mapped[str | None] = mapped_column(Text)
    created_by_id: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))

    __table_args__ = (
        Index("ix_budgets_scope", "scope_type", "scope_id"),
        Index("ix_budgets_period", "period_start", "period_end"),
    )


class UserDashboardConfig(Base, TimestampMixin):
    __tablename__ = "user_dashboard_configs"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_uuid)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), unique=True, nullable=False)
    panels: Mapped[dict] = mapped_column(JSONB, default=list)


class InsightCache(Base, TimestampMixin):
    __tablename__ = "insight_cache"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=new_uuid)
    cache_key: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    content: Mapped[dict] = mapped_column(JSONB, nullable=False)
    generated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (Index("ix_insight_cache_expires", "expires_at"),)


# ── Feishu Payment Approval Integration ───────────────────────────────


class FeishuPaymentStage(StrEnum):
    IN_REVIEW = "in_review"
    WAITING_PAPER = "waiting_paper"
    FINANCE_REVIEW = "finance_review"
    PAYING = "paying"
    PAID_PENDING_INVOICE = "paid_pending_invoice"
    COMPLETED = "completed"
    REJECTED = "rejected"
    CANCELED = "canceled"


class FeishuPaymentApproval(Base, TimestampMixin):
    """Tracks a Feishu native payment approval instance linked to one or more schedules."""

    __tablename__ = "feishu_payment_approvals"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    instance_code: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    serial_number: Mapped[str | None] = mapped_column(String(64), index=True)
    approval_code: Mapped[str] = mapped_column(String(64), nullable=False)
    idempotency_uuid: Mapped[str | None] = mapped_column(String(64), unique=True)
    initiator_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), index=True
    )
    initiator_feishu_user_id: Mapped[str | None] = mapped_column(String(64))
    reason: Mapped[str | None] = mapped_column(Text)
    payment_deadline: Mapped[date | None] = mapped_column(Date)
    feishu_status: Mapped[str] = mapped_column(String(32), default="PENDING", nullable=False)
    business_stage: Mapped[str] = mapped_column(
        String(32), default=FeishuPaymentStage.IN_REVIEW.value, nullable=False, index=True
    )
    current_node_name: Mapped[str | None] = mapped_column(String(128))
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    source: Mapped[str] = mapped_column(String(16), default="mica", nullable=False)
    approvers_json: Mapped[dict[str, JSONValue]] = mapped_column(
        JSONB, default=dict, nullable=False
    )
    receipt_document_ids: Mapped[list[str]] = mapped_column(JSONB, default=list, nullable=False)
    supplement_invoice_document_ids: Mapped[list[str]] = mapped_column(
        JSONB, default=list, nullable=False
    )
    timeline_snapshot: Mapped[list[dict[str, JSONValue]]] = mapped_column(
        JSONB, default=list, nullable=False
    )
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sync_error: Mapped[str | None] = mapped_column(Text)

    initiator: Mapped[User | None] = relationship()
    items: Mapped[list[FeishuPaymentApprovalItem]] = relationship(
        back_populates="approval",
        cascade="all, delete-orphan",
        order_by="FeishuPaymentApprovalItem.row_index",
    )


class FeishuPaymentApprovalItem(Base):
    """One detail row inside a Feishu payment approval instance."""

    __tablename__ = "feishu_payment_approval_items"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    approval_id: Mapped[UUID] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("feishu_payment_approvals.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    row_index: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    payment_schedule_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("payment_schedules.id", ondelete="SET NULL"),
        index=True,
    )
    payment_record_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True),
        ForeignKey("payment_records.id", ondelete="SET NULL"),
        index=True,
    )
    contract_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("contracts.id", ondelete="SET NULL"), index=True
    )
    po_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("purchase_orders.id", ondelete="SET NULL"), index=True
    )
    invoice_id: Mapped[UUID | None] = mapped_column(
        PGUUID(as_uuid=True), ForeignKey("invoices.id", ondelete="SET NULL")
    )
    project_name: Mapped[str | None] = mapped_column(String(255))
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), default="CNY", nullable=False)
    is_foreign: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    fee_attribution: Mapped[str] = mapped_column(String(32), default="non_rd", nullable=False)
    contract_entity: Mapped[str | None] = mapped_column(String(128))
    has_invoice: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC), nullable=False
    )

    approval: Mapped[FeishuPaymentApproval] = relationship(back_populates="items")
    schedule: Mapped[PaymentSchedule | None] = relationship()
    payment_record: Mapped[PaymentRecord | None] = relationship()
    contract: Mapped[Contract | None] = relationship()
    po: Mapped[PurchaseOrder | None] = relationship()
    invoice: Mapped[Invoice | None] = relationship()


class FeishuGatewayEvent(Base, TimestampMixin):
    """Idempotency ledger for inbound Feishu PAM Gateway webhook events."""

    __tablename__ = "feishu_gateway_events"

    id: Mapped[UUID] = mapped_column(PGUUID(as_uuid=True), primary_key=True, default=new_uuid)
    event_id: Mapped[str] = mapped_column(String(256), unique=True, nullable=False, index=True)
    event_type: Mapped[str] = mapped_column(String(64), default="approval_instance", nullable=False)
    approval_code: Mapped[str | None] = mapped_column(String(64))
    instance_code: Mapped[str | None] = mapped_column(String(64), index=True)
    status: Mapped[str] = mapped_column(String(20), default="processing", nullable=False)
    last_error: Mapped[str | None] = mapped_column(Text)
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
