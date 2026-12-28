from __future__ import annotations

import re

# pyright: reportUnannotatedClassAttribute=false, reportAny=false, reportExplicitAny=false, reportUnknownMemberType=false, reportUnknownVariableType=false
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models import JSONValue

_MASTER_DATA_CODE_RE = re.compile(r"^[A-Z0-9_-]+$")


def _normalize_optional_text(value: str | None) -> str | None:
    """Trim optional free text and collapse a blank value to ``None``."""
    if value is None:
        return None
    stripped = value.strip()
    return stripped or None


def _normalize_master_data_code(value: str) -> str:
    normalized = value.strip().upper()
    if not normalized:
        raise ValueError("code is required")
    if not _MASTER_DATA_CODE_RE.fullmatch(normalized):
        raise ValueError(
            "code must contain only uppercase letters, numbers, hyphens, or underscores"
        )
    return normalized


class LoginRequest(BaseModel):
    username: str
    password: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    username: str
    email: str
    display_name: str
    role: str
    company_id: UUID
    department_id: UUID | None = None
    preferred_locale: str
    is_active: bool
    feishu_open_id: str | None = None
    feishu_union_id: str | None = None
    feishu_user_id: str | None = None


class CompanyCreate(BaseModel):
    code: str = Field(..., min_length=1, max_length=32)
    name_zh: str = Field(..., min_length=1, max_length=255)
    short_name: str | None = Field(default=None, max_length=64)
    name_en: str | None = Field(default=None, max_length=255)
    default_locale: str = Field(default="zh-CN", min_length=2, max_length=10)
    default_currency: str = Field(default="CNY", min_length=3, max_length=3)

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str) -> str:
        return _normalize_master_data_code(value)

    @field_validator("short_name")
    @classmethod
    def normalize_short_name(cls, value: str | None) -> str | None:
        # A blank abbreviation must be stored as NULL, not "" — consumers treat only
        # NULL/empty as "fall back to the full name".
        return _normalize_optional_text(value)


class CompanyUpdate(BaseModel):
    code: str | None = Field(default=None, min_length=1, max_length=32)
    name_zh: str | None = Field(default=None, min_length=1, max_length=255)
    short_name: str | None = Field(default=None, max_length=64)
    name_en: str | None = Field(default=None, max_length=255)
    default_locale: str | None = Field(default=None, min_length=2, max_length=10)
    default_currency: str | None = Field(default=None, min_length=3, max_length=3)
    is_enabled: bool | None = None

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str | None) -> str | None:
        if value is None:
            return value
        return _normalize_master_data_code(value)

    @field_validator("short_name")
    @classmethod
    def normalize_short_name(cls, value: str | None) -> str | None:
        return _normalize_optional_text(value)


class CompanyOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    name_zh: str
    short_name: str | None = None
    name_en: str | None = None
    default_locale: str
    default_currency: str
    is_enabled: bool
    is_deleted: bool
    created_at: datetime
    updated_at: datetime


class DepartmentCreate(BaseModel):
    company_id: UUID
    code: str = Field(..., min_length=1, max_length=32)
    name_zh: str = Field(..., min_length=1, max_length=128)
    name_en: str | None = Field(default=None, max_length=128)
    parent_id: UUID | None = None

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str) -> str:
        return _normalize_master_data_code(value)


class DepartmentUpdate(BaseModel):
    code: str | None = Field(default=None, min_length=1, max_length=32)
    name_zh: str | None = Field(default=None, min_length=1, max_length=128)
    name_en: str | None = Field(default=None, max_length=128)
    parent_id: UUID | None = None

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str | None) -> str | None:
        if value is None:
            return value
        return _normalize_master_data_code(value)


class DepartmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    company_id: UUID
    code: str
    name_zh: str
    name_en: str | None = None
    parent_id: UUID | None = None
    is_enabled: bool
    is_deleted: bool
    created_at: datetime
    updated_at: datetime


class SupplierCreate(BaseModel):
    # Optional: leaving it out generates the next JQSUP sequence number, so the
    # code stops depending on whoever types it (and never becomes a name prefix).
    code: str | None = Field(default=None, max_length=32)
    name: str = Field(..., min_length=1, max_length=255)
    tax_number: str | None = Field(default=None, max_length=64)
    contact_name: str | None = Field(default=None, max_length=128)
    contact_phone: str | None = Field(default=None, max_length=32)
    contact_email: str | None = Field(default=None, max_length=255)
    payee_name: str | None = Field(default=None, max_length=255)
    payee_bank: str | None = Field(default=None, max_length=255)
    payee_bank_account: str | None = Field(default=None, max_length=64)
    # 先票 (prepaid) or 后票 (postpaid): the usual arrangement, prefilled
    # when a payment is executed and overridable there.
    default_invoice_timing: str | None = Field(default=None, pattern="^(prepaid|postpaid)$")
    notes: str | None = None

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        return _normalize_master_data_code(value)


class SupplierUpdate(BaseModel):
    code: str | None = Field(default=None, min_length=1, max_length=32)
    name: str | None = Field(default=None, min_length=1, max_length=255)
    tax_number: str | None = Field(default=None, max_length=64)
    contact_name: str | None = Field(default=None, max_length=128)
    contact_phone: str | None = Field(default=None, max_length=32)
    contact_email: str | None = Field(default=None, max_length=255)
    payee_name: str | None = Field(default=None, max_length=255)
    payee_bank: str | None = Field(default=None, max_length=255)
    payee_bank_account: str | None = Field(default=None, max_length=64)
    notes: str | None = None
    is_enabled: bool | None = None

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str | None) -> str | None:
        if value is None:
            return value
        return _normalize_master_data_code(value)


class SupplierBatchUpdate(BaseModel):
    ids: list[UUID]
    is_enabled: bool


class SupplierOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    name: str
    tax_number: str | None = None
    contact_name: str | None = None
    contact_phone: str | None = None
    contact_email: str | None = None
    payee_name: str | None = None
    payee_bank: str | None = None
    payee_bank_account: str | None = None
    default_invoice_timing: str = "postpaid"
    notes: str | None = None
    is_enabled: bool
    is_deleted: bool
    created_at: datetime
    updated_at: datetime


class ItemCreate(BaseModel):
    code: str = Field(..., min_length=1, max_length=64)
    name: str = Field(..., min_length=1, max_length=255)
    category: str | None = Field(default=None, max_length=64)
    category_id: UUID | None = None
    uom: str = Field(default="EA", min_length=1, max_length=16)
    specification: str | None = None
    requires_serial: bool = False
    catalog_visibility: Literal["public", "internal"] = "internal"
    catalog_guide_price: Decimal | None = Field(default=None, ge=0)
    skip_it_review: bool = False
    default_expense_type_id: UUID | None = None
    allow_auto_procurement_pass: bool = False

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str) -> str:
        return _normalize_master_data_code(value)


class ItemUpdate(BaseModel):
    code: str | None = Field(default=None, min_length=1, max_length=64)
    name: str | None = Field(default=None, min_length=1, max_length=255)
    category: str | None = Field(default=None, max_length=64)
    category_id: UUID | None = None
    uom: str | None = Field(default=None, min_length=1, max_length=16)
    specification: str | None = None
    requires_serial: bool | None = None
    is_enabled: bool | None = None
    catalog_visibility: Literal["public", "internal"] | None = None
    catalog_guide_price: Decimal | None = Field(default=None, ge=0)
    skip_it_review: bool | None = None
    default_expense_type_id: UUID | None = None
    allow_auto_procurement_pass: bool | None = None

    @field_validator("code")
    @classmethod
    def validate_code(cls, value: str | None) -> str | None:
        if value is None:
            return value
        return _normalize_master_data_code(value)


class ItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    code: str
    name: str
    category: str | None = None
    category_id: UUID | None = None
    uom: str
    specification: str | None = None
    requires_serial: bool = False
    is_enabled: bool
    is_deleted: bool
    catalog_visibility: str = "internal"
    catalog_guide_price: Decimal | None = None
    skip_it_review: bool = False
    default_expense_type_id: UUID | None = None
    allow_auto_procurement_pass: bool = False
    created_at: datetime
    updated_at: datetime


class DeliveryAddressIn(BaseModel):
    label: str | None = Field(default=None, max_length=64)
    contact_name: str = Field(..., min_length=1, max_length=64)
    contact_phone: str = Field(..., min_length=1, max_length=32)
    detail: str = Field(..., min_length=1)
    is_shared: bool = False
    shared_scope: Literal["public", "restricted"] = "restricted"


class DeliveryAddressUpdateIn(BaseModel):
    label: str | None = Field(default=None, max_length=64)
    contact_name: str | None = Field(default=None, min_length=1, max_length=64)
    contact_phone: str | None = Field(default=None, min_length=1, max_length=32)
    detail: str | None = Field(default=None, min_length=1)
    is_active: bool | None = None
    shared_scope: Literal["public", "restricted"] | None = None


class DeliveryAddressOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    label: str | None = None
    contact_name: str
    contact_phone: str
    detail: str
    owner_id: UUID | None = None
    company_id: UUID | None = None
    is_shared: bool = False
    shared_scope: str = "restricted"
    usage_count: int = 0
    last_used_at: datetime | None = None
    is_active: bool = True
    created_at: datetime
    updated_at: datetime


class PRItemIn(BaseModel):
    line_no: int = Field(..., ge=1)
    item_id: UUID | None = None
    item_name: str = Field(..., min_length=1, max_length=255)
    specification: str | None = None
    supplier_id: UUID | None = None
    qty: Decimal = Field(..., gt=0)
    uom: str = "EA"
    unit_price: Decimal | None = Field(default=None, ge=0)


class PRItemOut(PRItemIn):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    amount: Decimal
    fulfilled_internally: bool = False
    internal_fulfillment_note: str | None = None
    fulfilled_qty: Decimal | None = None
    is_fully_fulfilled: bool | None = None
    fulfillment_breakdown: dict[str, Decimal] | None = None


class PRCreateIn(BaseModel):
    title: str = Field(..., min_length=1, max_length=255)
    business_reason: str | None = None
    request_category: Literal["it_hardware", "software", "general"] = "general"
    department_id: UUID | None = None
    company_id: UUID | None = None
    cost_center_id: UUID | None = None
    expense_type_id: UUID | None = None
    procurement_category_id: UUID | None = None
    currency: str = "CNY"
    required_date: date | None = None
    delivery_address: str | None = None
    delivery_contact_name: str | None = Field(default=None, max_length=64)
    delivery_contact_phone: str | None = Field(default=None, max_length=32)
    delivery_address_id: UUID | None = None
    expected_delivery_date: date = Field(...)
    requester_id: UUID | None = None
    preferred_first_approver_id: UUID | None = None
    items: list[PRItemIn] = Field(default_factory=list)


class PRItemUpdateIn(PRItemIn):
    id: UUID | None = None


class PRUpdateIn(BaseModel):
    title: str | None = None
    business_reason: str | None = None
    request_category: Literal["it_hardware", "software", "general"] | None = None
    department_id: UUID | None = None
    company_id: UUID | None = None
    cost_center_id: UUID | None = None
    expense_type_id: UUID | None = None
    procurement_category_id: UUID | None = None
    currency: str | None = None
    required_date: date | None = None
    delivery_address: str | None = None
    delivery_contact_name: str | None = Field(default=None, max_length=64)
    delivery_contact_phone: str | None = Field(default=None, max_length=32)
    delivery_address_id: UUID | None = None
    expected_delivery_date: date | None = None
    preferred_first_approver_id: UUID | None = None
    items: list[PRItemUpdateIn | PRItemIn] | None = None


class PRDecisionIn(BaseModel):
    action: Literal["approve", "reject", "return"]
    comment: str | None = None
    return_target: Literal["requester", "procurement"] = "requester"


class PRCancelIn(BaseModel):
    reason: str | None = Field(default=None, max_length=2000)


class PRITReviewItemUpdate(BaseModel):
    line_id: UUID
    item_id: UUID | None = None
    item_name: str | None = Field(default=None, min_length=1, max_length=255)
    specification: str | None = None
    qty: Decimal | None = Field(default=None, gt=0)
    uom: str | None = Field(default=None, min_length=1, max_length=16)
    fulfilled_internally: bool | None = None
    internal_fulfillment_note: str | None = None


class PRITReviewIn(BaseModel):
    action: Literal["approve_external", "fulfill_internally", "return"]
    comment: str | None = Field(default=None, max_length=2000)
    internal_fulfillment_note: str | None = Field(default=None, max_length=2000)
    item_updates: list[PRITReviewItemUpdate] = Field(default_factory=list)


class PRProcurementItemUpdate(BaseModel):
    line_id: UUID
    item_id: UUID | None = None
    item_name: str | None = Field(default=None, min_length=1, max_length=255)
    specification: str | None = None
    qty: Decimal | None = Field(default=None, gt=0)
    uom: str | None = Field(default=None, min_length=1, max_length=16)
    unit_price: Decimal | None = Field(default=None, ge=0)


class PRProcurementReviewIn(BaseModel):
    action: Literal["push_approval", "return"]
    comment: str | None = Field(default=None, max_length=2000)
    company_id: UUID | None = None
    cost_center_id: UUID | None = None
    expense_type_id: UUID | None = None
    procurement_category_id: UUID | None = None
    currency: str | None = None
    item_updates: list[PRProcurementItemUpdate] = Field(default_factory=list)


class POCloseIn(BaseModel):
    reason: str = Field(..., min_length=1, max_length=2000)
    require_reapproval: bool = False


class PREmployeeReceiptItemOut(BaseModel):
    pr_item_id: UUID
    line_no: int
    item_name: str
    specification: str | None = None
    uom: str
    qty_ordered: Decimal
    qty_shipped: Decimal
    qty_received: Decimal
    qty_pending_receipt: Decimal
    fulfilled_internally: bool = False
    internal_fulfillment_note: str | None = None


class PREmployeeFulfillmentOut(BaseModel):
    pr_id: UUID
    stage: Literal[
        "not_started",
        "sourcing",
        "ordered",
        "in_transit",
        "partially_received",
        "received",
        "fulfilled_internally",
    ]
    can_confirm_receipt: bool = False
    pending_receipt_count: int = 0
    items: list[PREmployeeReceiptItemOut] = Field(default_factory=list)


class PRConfirmReceiptLineIn(BaseModel):
    pr_item_id: UUID
    qty_received: Decimal = Field(..., gt=0)


class PRConfirmReceiptIn(BaseModel):
    lines: list[PRConfirmReceiptLineIn] = Field(default_factory=list)
    notes: str | None = Field(default=None, max_length=2000)


class PROut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    pr_number: str
    title: str
    business_reason: str | None
    status: str
    requester_id: UUID
    requester_name: str = ""
    company_id: UUID
    company_name: str = ""
    department_id: UUID | None
    department_name: str = ""
    cost_center_id: UUID | None = None
    cost_center_name: str = ""
    expense_type_id: UUID | None = None
    expense_type_name: str = ""
    procurement_category_id: UUID | None = None
    procurement_category_name: str = ""
    request_category: str = "general"
    intake_track: str = "standard"
    requester_estimated_total: Decimal | None = None
    returned_from_stage: str | None = None
    triage_assignee_id: UUID | None = None
    triage_assignee_name: str = ""
    triage_entered_at: datetime | None = None
    it_reviewed_by_id: UUID | None = None
    it_reviewed_by_name: str = ""
    it_reviewed_at: datetime | None = None
    it_review_comment: str | None = None
    procurement_reviewed_by_id: UUID | None = None
    procurement_reviewed_by_name: str = ""
    procurement_reviewed_at: datetime | None = None
    procurement_review_comment: str | None = None
    internal_fulfillment_note: str | None = None
    currency: str
    total_amount: Decimal
    required_date: date | None
    delivery_address: str | None = None
    delivery_contact_name: str | None = None
    delivery_contact_phone: str | None = None
    delivery_address_id: UUID | None = None
    expected_delivery_date: date | None = None
    submitted_at: datetime | None
    decided_at: datetime | None
    decided_by_id: UUID | None
    decision_comment: str | None
    current_approver_names: list[str] = Field(default_factory=list)
    current_approval_stage: str | None = None
    can_it_triage: bool = False
    created_at: datetime
    updated_at: datetime
    items: list[PRItemOut]
    collaborators: list[dict[str, Any]] = Field(default_factory=list)

    @model_validator(mode="before")
    @classmethod
    def _populate_relation_names(cls, data: Any) -> Any:
        if not isinstance(data, dict) and hasattr(data, "requester"):
            result: dict[str, Any] = {}
            for field_name in cls.model_fields:
                if field_name == "requester_name":
                    result["requester_name"] = data.requester.display_name if data.requester else ""
                elif field_name == "company_name":
                    result["company_name"] = (
                        data.company.name_zh if hasattr(data, "company") and data.company else ""
                    )
                elif field_name == "department_name":
                    result["department_name"] = (
                        data.department.name_zh
                        if hasattr(data, "department") and data.department
                        else ""
                    )
                elif field_name == "cost_center_name":
                    result["cost_center_name"] = (
                        data.cost_center.label_zh
                        if hasattr(data, "cost_center") and data.cost_center
                        else ""
                    )
                elif field_name == "expense_type_name":
                    result["expense_type_name"] = (
                        data.expense_type.label_zh
                        if hasattr(data, "expense_type") and data.expense_type
                        else ""
                    )
                elif field_name == "procurement_category_name":
                    result["procurement_category_name"] = (
                        data.procurement_category.label_zh
                        if hasattr(data, "procurement_category") and data.procurement_category
                        else ""
                    )
                elif field_name == "triage_assignee_name":
                    result["triage_assignee_name"] = (
                        data.triage_assignee.display_name
                        if hasattr(data, "triage_assignee") and data.triage_assignee
                        else ""
                    )
                elif field_name == "it_reviewed_by_name":
                    result["it_reviewed_by_name"] = (
                        data.it_reviewed_by.display_name
                        if hasattr(data, "it_reviewed_by") and data.it_reviewed_by
                        else ""
                    )
                elif field_name == "procurement_reviewed_by_name":
                    result["procurement_reviewed_by_name"] = (
                        data.procurement_reviewed_by.display_name
                        if hasattr(data, "procurement_reviewed_by") and data.procurement_reviewed_by
                        else ""
                    )
                elif field_name == "collaborators":
                    result["collaborators"] = [
                        {"id": str(u.id), "display_name": u.display_name}
                        for u in (data.collaborators if hasattr(data, "collaborators") else [])
                    ]
                elif field_name == "items":
                    items_out: list[Any] = []
                    for it in getattr(data, "items", []) or []:
                        fulfilling_qty = Decimal("0")
                        breakdown: dict[str, Decimal] = {}
                        for link in getattr(it, "fulfillment_links", []) or []:
                            qty = Decimal(str(link.qty_contribution or 0))
                            breakdown[link.fulfillment_type] = (
                                breakdown.get(link.fulfillment_type, Decimal("0")) + qty
                            )
                            if link.fulfillment_type in (
                                "equivalent",
                                "downgraded",
                                "substitute",
                            ):
                                fulfilling_qty += qty
                        item_dict = {
                            "id": it.id,
                            "line_no": it.line_no,
                            "item_id": it.item_id,
                            "item_name": it.item_name,
                            "specification": it.specification,
                            "supplier_id": it.supplier_id,
                            "qty": it.qty,
                            "uom": it.uom,
                            "unit_price": it.unit_price,
                            "amount": it.amount,
                            "fulfilled_internally": bool(
                                getattr(it, "fulfilled_internally", False)
                            ),
                            "internal_fulfillment_note": getattr(
                                it, "internal_fulfillment_note", None
                            ),
                            "fulfilled_qty": fulfilling_qty,
                            "is_fully_fulfilled": fulfilling_qty >= Decimal(str(it.qty)),
                            "fulfillment_breakdown": breakdown,
                        }
                        items_out.append(item_dict)
                    result["items"] = items_out
                elif hasattr(data, field_name):
                    result[field_name] = getattr(data, field_name)
            return result
        return data


class PRListOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    pr_number: str
    title: str
    status: str
    requester_id: UUID
    request_category: str = "general"
    intake_track: str = "standard"
    triage_assignee_id: UUID | None = None
    triage_entered_at: datetime | None = None
    currency: str
    total_amount: Decimal
    expected_delivery_date: date | None = None
    submitted_at: datetime | None
    created_at: datetime


class POItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    line_no: int
    item_id: UUID | None
    item_name: str
    specification: str | None
    pr_item_id: UUID | None = None
    qty: Decimal
    qty_received: Decimal
    qty_invoiced: Decimal
    uom: str
    unit_price: Decimal
    amount: Decimal
    fulfillment_links: list[FulfillmentLinkOut] = Field(default_factory=list)


class POOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    po_number: str
    pr_id: UUID
    pr_number: str | None = None
    pr_title: str | None = None
    supplier_id: UUID
    supplier_name: str | None = None
    company_id: UUID
    # "Our purchasing entity" — inherited from the requisition at creation time.
    company_name: str | None = None
    status: str
    currency: str
    total_amount: Decimal
    qty_received: Decimal
    amount_paid: Decimal
    amount_invoiced: Decimal
    source_type: str
    source_ref: str | None
    delivery_address: str | None = None
    delivery_contact_name: str | None = None
    delivery_contact_phone: str | None = None
    delivery_address_id: UUID | None = None
    expected_delivery_date: date | None = None
    created_by_id: UUID
    close_reason: str | None = None
    closed_by_id: UUID | None = None
    closed_by_name: str | None = None
    closed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime
    items: list[POItemOut]

    @model_validator(mode="before")
    @classmethod
    def _fill_company_name(cls, value):
        """Pull company_name, pr_number, supplier_name, and closed_by_name from already-loaded relations
        without triggering async lazy loads.
        """
        if isinstance(value, dict):
            return value
        from sqlalchemy import inspect as sa_inspect

        try:
            unloaded = sa_inspect(value).unloaded
        except Exception:
            unloaded = set()

        company_name = (
            getattr(getattr(value, "company", None), "name_zh", None)
            if "company" not in unloaded
            else None
        )
        pr_number = (
            getattr(getattr(value, "pr", None), "pr_number", None) if "pr" not in unloaded else None
        )
        supplier_name = (
            getattr(getattr(value, "supplier", None), "name", None)
            if "supplier" not in unloaded
            else None
        )
        closed_by_name = (
            getattr(getattr(value, "closed_by", None), "display_name", None)
            if "closed_by" not in unloaded
            else None
        )
        if (
            company_name is None
            and pr_number is None
            and supplier_name is None
            and closed_by_name is None
        ):
            return value
        data = {
            field: getattr(value, field, None)
            for field in cls.model_fields
            if field not in ("company_name", "pr_number", "supplier_name", "closed_by_name")
        }
        data["company_name"] = company_name
        data["pr_number"] = pr_number
        data["supplier_name"] = supplier_name
        data["closed_by_name"] = closed_by_name
        return data


class POListOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    po_number: str
    pr_id: UUID
    pr_number: str | None = None
    pr_title: str | None = None
    supplier_id: UUID
    supplier_name: str | None = None
    supplier_code: str | None = None
    status: str
    currency: str
    total_amount: Decimal
    amount_paid: Decimal
    amount_invoiced: Decimal
    qty_received: Decimal
    source_type: str
    created_at: datetime
    updated_at: datetime

    @model_validator(mode="before")
    @classmethod
    def _flatten_relationships(cls, value):
        if isinstance(value, dict):
            return value
        return {
            "id": value.id,
            "po_number": value.po_number,
            "pr_id": value.pr_id,
            "pr_number": getattr(getattr(value, "pr", None), "pr_number", None),
            "pr_title": getattr(getattr(value, "pr", None), "title", None)
            or getattr(value, "pr_title", None),
            "supplier_id": value.supplier_id,
            "supplier_name": getattr(getattr(value, "supplier", None), "name", None),
            "supplier_code": getattr(getattr(value, "supplier", None), "code", None),
            "company_name": getattr(getattr(value, "company", None), "name_zh", None),
            "status": value.status,
            "currency": value.currency,
            "total_amount": value.total_amount,
            "amount_paid": value.amount_paid,
            "amount_invoiced": value.amount_invoiced,
            "qty_received": value.qty_received,
            "source_type": value.source_type,
            "created_at": value.created_at,
            "updated_at": value.updated_at,
        }


class PRConversionPreviewItem(BaseModel):
    pr_item_id: UUID
    line_no: int
    item_name: str
    qty: Decimal
    uom: str
    unit_price: Decimal | None
    amount: Decimal


class PRConversionPreviewGroup(BaseModel):
    supplier_id: UUID
    supplier_name: str | None
    supplier_code: str | None
    item_count: int
    subtotal: Decimal
    items: list[PRConversionPreviewItem]


class PRQuoteCandidate(BaseModel):
    pr_item_id: UUID
    line_no: int
    item_id: UUID
    item_name: str
    supplier_id: UUID
    supplier_name: str | None
    supplier_code: str | None
    unit_price: Decimal
    currency: str
    source_ref: str
    already_exists: bool
    already_up_to_date: bool


class PRSaveQuotesIn(BaseModel):
    line_nos: list[int] | None = None


class PRSaveQuotesOut(BaseModel):
    written_count: int
    skipped_unchanged_count: int


class PRConvertIn(BaseModel):
    company_id: UUID | None = None


class PRPartialConvertIn(BaseModel):
    pr_item_ids: list[UUID] | None = None
    items: list[PRConvertSpecIn] | None = None
    company_id: UUID | None = None

    @model_validator(mode="after")
    def _exactly_one_payload(self):
        if not self.pr_item_ids and not self.items:
            raise ValueError("pr.partial_no_items")
        return self


class PRConvertSpecIn(BaseModel):
    pr_item_id: UUID
    qty: Decimal = Field(..., gt=0)
    fulfillment_type: str
    deviation_note: str | None = None
    unit_price: Decimal | None = Field(default=None, ge=0)
    supplier_id: UUID | None = None
    item_id: UUID | None = None
    item_name: str | None = Field(default=None, max_length=255)
    specification: str | None = None
    uom: str | None = Field(default=None, max_length=16)


class POItemUpdateIn(BaseModel):
    qty: Decimal | None = Field(default=None, gt=0)
    unit_price: Decimal | None = Field(default=None, ge=0)
    item_name: str | None = Field(default=None, min_length=1, max_length=255)
    specification: str | None = None


class FulfillmentLinkCreateIn(BaseModel):
    pr_item_id: UUID
    fulfillment_type: str
    qty_contribution: Decimal = Field(..., gt=0)
    deviation_note: str | None = None


class FulfillmentLinkUpdateIn(BaseModel):
    fulfillment_type: str | None = None
    qty_contribution: Decimal | None = Field(default=None, gt=0)
    deviation_note: str | None = None


class FulfillmentLinkOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    pr_item_id: UUID
    po_item_id: UUID
    fulfillment_type: str
    qty_contribution: Decimal
    deviation_note: str | None
    created_by_id: UUID
    created_at: datetime
    updated_at: datetime


class SupplementaryPOItemIn(BaseModel):
    item_name: str = Field(..., min_length=1, max_length=255)
    specification: str | None = None
    item_id: UUID | None = None
    qty: Decimal = Field(..., gt=0)
    uom: str = "EA"
    unit_price: Decimal = Field(..., ge=0)
    supplementary_for_pr_item_id: UUID | None = None
    deviation_note: str | None = None


class SupplementaryForPRItemIn(BaseModel):
    item_name: str = Field(..., min_length=1, max_length=255)
    specification: str | None = None
    item_id: UUID | None = None
    qty: Decimal = Field(..., gt=0)
    uom: str = "EA"
    unit_price: Decimal = Field(..., ge=0)
    supplier_id: UUID
    target_po_id: UUID | None = None
    deviation_note: str | None = None


class ContractCreateIn(BaseModel):
    po_id: UUID | None = None
    title: str
    total_amount: Decimal = Field(default=Decimal("0"), ge=0)
    # A contract's money follows its order for po_linked contracts; explicit currency for recurring.
    currency: str | None = Field(default=None, max_length=3)
    signed_date: date | None = None
    effective_date: date | None = None
    expiry_date: date | None = None
    notes: str | None = None
    contract_number: str | None = Field(default=None, max_length=64)
    # Recurring service contract fields (ADR 0007)
    contract_type: Literal["po_linked", "recurring_service"] = "po_linked"
    supplier_id: UUID | None = None
    company_id: UUID | None = None
    service_category: Literal["idc", "network", "cloud", "saas", "other_service"] | None = None
    billing_mode: Literal["fixed", "usage_based"] | None = None
    billing_cycle: Literal["monthly", "bimonthly", "quarterly", "annual"] | None = None
    billing_day: int | None = Field(default=None, ge=1, le=28)
    estimated_period_amount: Decimal | None = Field(default=None, ge=0)
    monthly_budget_cap: Decimal | None = Field(default=None, ge=0)
    mom_increase_pct_threshold: Decimal | None = Field(default=None, ge=0)
    mom_increase_min_abs_cny: Decimal | None = Field(default=None, ge=0)
    exception_approval_mode: Literal["auto_threshold", "always", "never"] = "auto_threshold"
    auto_confirm_fixed: bool = False
    is_uncapped: bool = False
    cost_center_id: UUID | None = None
    department_id: UUID | None = None
    expense_type_id: UUID | None = None
    procurement_category_id: UUID | None = None
    owner_id: UUID | None = None
    collaborator_ids: list[UUID] | None = None
    parent_contract_id: UUID | None = None
    renewal_reminder_days: int = Field(default=60, ge=0, le=365)
    auto_generate_schedules: bool = True


class ContractUpdateIn(BaseModel):
    title: str | None = None
    total_amount: Decimal | None = None
    signed_date: date | None = None
    effective_date: date | None = None
    expiry_date: date | None = None
    notes: str | None = None
    change_reason: str | None = None
    change_summary: str | None = None
    service_category: Literal["idc", "network", "cloud", "saas", "other_service"] | None = None
    billing_mode: Literal["fixed", "usage_based"] | None = None
    billing_cycle: Literal["monthly", "bimonthly", "quarterly", "annual"] | None = None
    billing_day: int | None = Field(default=None, ge=1, le=28)
    estimated_period_amount: Decimal | None = Field(default=None, ge=0)
    monthly_budget_cap: Decimal | None = Field(default=None, ge=0)
    mom_increase_pct_threshold: Decimal | None = Field(default=None, ge=0)
    mom_increase_min_abs_cny: Decimal | None = Field(default=None, ge=0)
    exception_approval_mode: Literal["auto_threshold", "always", "never"] | None = None
    auto_confirm_fixed: bool | None = None
    is_uncapped: bool | None = None
    cost_center_id: UUID | None = None
    department_id: UUID | None = None
    expense_type_id: UUID | None = None
    procurement_category_id: UUID | None = None
    owner_id: UUID | None = None
    collaborator_ids: list[UUID] | None = None
    renewal_reminder_days: int | None = Field(default=None, ge=0, le=365)


class ContractStatusIn(BaseModel):
    status: str
    reason: str | None = None


class ContractOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    contract_number: str
    po_id: UUID | None = None
    po_number: str | None = None
    po_status: str | None = None
    supplier_id: UUID
    supplier_name: str | None = None
    company_id: UUID | None = None
    # "Our entity" — inherited from the order or set directly for recurring service contracts.
    company_name: str | None = None
    contract_type: str = "po_linked"
    service_category: str | None = None
    billing_mode: str | None = None
    billing_cycle: str | None = None
    billing_day: int | None = None
    estimated_period_amount: Decimal | None = None
    monthly_budget_cap: Decimal | None = None
    mom_increase_pct_threshold: Decimal | None = None
    mom_increase_min_abs_cny: Decimal | None = None
    exception_approval_mode: str = "auto_threshold"
    auto_confirm_fixed: bool = False
    is_uncapped: bool = False
    cost_center_id: UUID | None = None
    cost_center_name: str | None = None
    department_id: UUID | None = None
    department_name: str | None = None
    expense_type_id: UUID | None = None
    procurement_category_id: UUID | None = None
    owner_id: UUID | None = None
    owner_name: str | None = None
    collaborator_ids: list[str] | None = None
    parent_contract_id: UUID | None = None
    renewal_reminder_days: int = 60
    title: str
    current_version: int
    status: str
    currency: str
    total_amount: Decimal
    signed_date: date | None
    effective_date: date | None
    expiry_date: date | None
    notes: str | None
    created_at: datetime
    linked_pos: list[dict[str, JSONValue]] = Field(default_factory=list)


class RecurringContractAmendIn(BaseModel):
    effective_period: str = Field(..., pattern=r"^\d{4}(-\d{2}|-Q[1-4])?$")
    estimated_period_amount: Decimal | None = Field(default=None, ge=0)
    monthly_budget_cap: Decimal | None = Field(default=None, ge=0)
    total_amount: Decimal | None = Field(default=None, ge=0)
    update_unconfirmed_schedules: bool = True
    change_reason: str = Field(..., min_length=1, max_length=2000)


class RecurringContractRenewIn(BaseModel):
    contract_number: str | None = Field(default=None, max_length=64)
    title: str | None = None
    effective_date: date | None = None
    expiry_date: date | None = None
    total_amount: Decimal | None = Field(default=None, ge=0)
    estimated_period_amount: Decimal | None = Field(default=None, ge=0)
    monthly_budget_cap: Decimal | None = Field(default=None, ge=0)
    notes: str | None = None
    auto_generate_schedules: bool = True


class GenerateRecurringBillsIn(BaseModel):
    start_date: date | None = None
    end_date: date | None = None


class ConfirmServiceBillIn(BaseModel):
    confirmed_amount: Decimal | None = Field(default=None, ge=0)
    billing_period: str | None = Field(default=None, pattern=r"^\d{4}(-\d{2}|-Q[1-4])?$")
    bill_number: str | None = Field(default=None, max_length=64)
    bill_document_id: UUID | None = None
    note: str | None = Field(default=None, max_length=2000)


class BatchUpdateBillingPeriodIn(BaseModel):
    schedule_ids: list[UUID] = Field(..., min_length=1, max_length=200)
    month_offset: int | None = Field(default=None, ge=-24, le=24)
    billing_period: str | None = Field(default=None, pattern=r"^\d{4}(-\d{2}|-Q[1-4])?$")


class UpdateBillingPeriodIn(BaseModel):
    billing_period: str = Field(..., pattern=r"^\d{4}(-\d{2}|-Q[1-4])?$")


class BatchConfirmServiceBillsIn(BaseModel):
    schedule_ids: list[UUID] = Field(..., min_length=1)
    note: str | None = Field(default=None, max_length=2000)


class MonthlyBillOut(BaseModel):
    schedule_id: UUID
    contract_id: UUID
    contract_number: str
    contract_title: str
    service_category: str | None = None
    billing_mode: str | None = None
    billing_cycle: str | None = None
    supplier_id: UUID
    supplier_name: str
    company_id: UUID | None = None
    company_name: str | None = None
    cost_center_id: UUID | None = None
    cost_center_name: str | None = None
    owner_id: UUID | None = None
    owner_name: str | None = None
    collaborator_ids: list[str] = Field(default_factory=list)
    currency: str
    installment_no: int
    billing_period: str | None = None
    bill_number: str | None = None
    label: str
    planned_amount: Decimal
    confirmed_amount: Decimal | None = None
    effective_amount: Decimal
    actual_amount: Decimal | None = None
    monthly_budget_cap: Decimal | None = None
    prev_period_amount: Decimal | None = None
    planned_date: date | None = None
    status: str
    service_confirmed_at: datetime | None = None
    service_confirmed_by_name: str | None = None
    service_confirm_note: str | None = None
    bill_document_id: UUID | None = None
    invoice_id: UUID | None = None
    payment_record_id: UUID | None = None
    exception_status: str = "none"
    exception_reasons_json: list[dict[str, JSONValue]] | None = None
    active_approval_instance_id: UUID | None = None
    confirmation_version: int = 0
    feishu_approval_serial: str | None = None
    feishu_approval_stage: str | None = None
    auto_confirm_fixed: bool = False


class ContractVersionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    contract_id: UUID
    version_number: int
    change_type: str
    change_reason: str | None
    change_summary: str | None
    snapshot_json: dict[str, JSONValue]
    changed_by_id: UUID | None
    created_at: datetime


class ShipmentItemIn(BaseModel):
    po_item_id: UUID
    qty_shipped: Decimal = Field(..., gt=0)
    qty_received: Decimal | None = None


class ShipmentCreateIn(BaseModel):
    po_id: UUID
    contract_id: UUID | None = None
    items: list[ShipmentItemIn] = Field(..., min_length=1)
    carrier: str | None = None
    tracking_number: str | None = None
    expected_date: date | None = None
    actual_date: date | None = None
    notes: str | None = None


class ShipmentItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    po_item_id: UUID
    line_no: int
    item_name: str
    qty_shipped: Decimal
    qty_received: Decimal
    unit_price: Decimal


class ShipmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    shipment_number: str
    po_id: UUID
    po_number: str | None = None
    contract_id: UUID | None = None
    contract_number: str | None = None
    batch_no: int
    is_default: bool
    status: str
    carrier: str | None
    tracking_number: str | None
    expected_date: date | None
    actual_date: date | None
    notes: str | None
    created_at: datetime
    items: list[ShipmentItemOut]


class ShipmentItemQtyIn(BaseModel):
    """A corrected shipped quantity for an existing shipment item.

    Only the shipped side is editable: received quantities are ``receipts``,
    which have their own endpoints, so correcting a batch can no longer move the
    received total as a side effect.
    """

    shipment_item_id: UUID
    qty_shipped: Decimal | None = Field(default=None, ge=0)


class ShipmentUpdate(BaseModel):
    status: str | None = None
    carrier: str | None = None
    tracking_number: str | None = None
    expected_date: date | None = None
    actual_date: date | None = None
    notes: str | None = None
    contract_id: UUID | None = None
    items: list[ShipmentItemQtyIn] | None = None


class ReceiptLineIn(BaseModel):
    """One PO line's quantity in a single act of receiving."""

    po_item_id: UUID
    qty: Decimal = Field(gt=0)
    shipment_id: UUID | None = None


class ReceiptCreateIn(BaseModel):
    """Goods arriving: one or more lines, optionally pinned to a batch."""

    items: list[ReceiptLineIn] = Field(min_length=1)
    received_at: datetime | None = None
    notes: str | None = None


class ReceiptOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    po_id: UUID
    po_item_id: UUID
    shipment_id: UUID | None = None
    qty: Decimal
    received_by_id: UUID | None = None
    received_by_name: str | None = None
    received_at: datetime
    notes: str | None = None
    created_at: datetime


class ShipmentAttachIn(BaseModel):
    document_id: UUID
    role: str = "attachment"


class POAttachIn(BaseModel):
    document_id: UUID
    role: str = "attachment"


class SerialNumberIn(BaseModel):
    serial_number: str = Field(..., min_length=1, max_length=128)
    manufacturer: str | None = None
    model_number: str | None = None
    warranty_expiry: date | None = None


class PaymentCreateIn(BaseModel):
    po_id: UUID | None = None
    contract_id: UUID
    schedule_item_id: UUID | None = None
    amount: Decimal = Field(..., gt=0)
    due_date: date | None = None
    payment_date: date | None = None
    payment_method: str = "bank_transfer"
    transaction_ref: str | None = None
    notes: str | None = None


class PaymentUpdateIn(BaseModel):
    amount: Decimal | None = Field(default=None, gt=0)
    due_date: date | None = None
    payment_date: date | None = None
    payment_method: str | None = None
    transaction_ref: str | None = None
    notes: str | None = None
    contract_id: UUID | None = None
    schedule_item_id: UUID | None = None


class PaymentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    payment_number: str
    po_id: UUID | None = None
    contract_id: UUID | None = None
    schedule_item_id: UUID | None = None
    installment_no: int
    amount: Decimal
    currency: str
    due_date: date | None
    payment_date: date | None
    payment_method: str
    transaction_ref: str | None
    status: str
    notes: str | None
    invoice_timing: str | None = None
    invoice_due_date: date | None = None
    invoice_id: UUID | None = None
    created_at: datetime


class PaymentListOut(PaymentOut):
    po_number: str | None = None
    contract_number: str | None = None


class PaymentInvoiceIn(BaseModel):
    invoice_id: UUID


class PaymentConfirmIn(BaseModel):
    payment_date: date | None = None
    transaction_ref: str | None = None


class InvoiceLineIn(BaseModel):
    po_item_id: UUID | None = None
    line_type: Literal["product", "service", "freight", "adjustment", "tax_surcharge", "note"] = (
        "product"
    )
    item_name: str = Field(..., min_length=1)
    qty: Decimal = Field(..., gt=0)
    unit_price: Decimal = Field(..., ge=0)
    tax_amount: Decimal = Decimal("0")


class InvoiceCreateIn(BaseModel):
    invoice_number: str = Field(..., min_length=1, max_length=64)
    supplier_id: UUID
    contract_id: UUID | None = None
    currency: str | None = Field(default=None, min_length=3, max_length=3)
    invoice_date: date
    tax_number: str | None = None
    due_date: date | None = None
    notes: str | None = None
    lines: list[InvoiceLineIn] = Field(..., min_length=1)
    attachment_document_ids: list[UUID] = Field(..., min_length=1)


class InvoiceUpdateIn(BaseModel):
    """Fields a person may correct after the invoice is recorded.

    Deliberately excludes amounts and lines: those drive the matching against purchase
    order items, and changing them here would quietly break the reconciliation a payment
    already relied on. Dates and identifying fields are the ones people get wrong.
    """

    # Forbid unknown keys: Pydantic would otherwise drop "total_amount" silently and the
    # request would look like it succeeded while changing nothing.
    model_config = ConfigDict(extra="forbid")

    invoice_date: date | None = None
    invoice_number: str | None = Field(default=None, min_length=1, max_length=64)
    tax_number: str | None = Field(default=None, max_length=32)
    due_date: date | None = None
    notes: str | None = None


class InvoiceLineOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    po_item_id: UUID | None
    line_type: str
    line_no: int
    item_name: str
    qty: Decimal
    unit_price: Decimal
    subtotal: Decimal
    tax_amount: Decimal


class InvoiceAttachmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    document_id: UUID
    role: str
    display_order: int
    original_filename: str
    content_type: str
    file_size: int


class InvoiceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    internal_number: str
    invoice_number: str
    supplier_id: UUID
    contract_id: UUID | None = None
    invoice_date: date
    due_date: date | None
    subtotal: Decimal
    tax_amount: Decimal
    total_amount: Decimal
    currency: str
    tax_number: str | None
    status: str
    is_fully_matched: bool
    notes: str | None
    created_at: datetime
    lines: list[InvoiceLineOut]


class InvoiceListOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    internal_number: str
    invoice_number: str
    supplier_id: UUID
    supplier_name: str | None = None
    po_numbers: list[str] = Field(default_factory=list)
    invoice_date: date
    subtotal: Decimal
    tax_amount: Decimal
    total_amount: Decimal
    currency: str
    status: str
    is_fully_matched: bool
    created_at: datetime


class InvoiceLineValidation(BaseModel):
    line_no: int
    po_item_id: UUID | None
    invoiced_subtotal: Decimal
    po_remaining: Decimal | None
    overage: Decimal
    severity: Literal["ok", "warn", "error"]
    message: str | None = None


class POProgressOut(BaseModel):
    po_id: str
    po_number: str
    total_amount: str
    amount_paid: str
    amount_invoiced: str
    total_qty: str
    qty_received: str
    qty_invoiced: str
    pct_received: float
    pct_invoiced: float
    pct_paid: float


class ApprovalTaskOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    instance_id: UUID
    stage_order: int
    stage_name: str
    assignee_id: UUID
    assignee_name: str | None = None
    assignee_role: str | None
    status: str
    action: str | None
    comment: str | None
    meta: dict[str, JSONValue] = Field(default_factory=dict)
    assigned_at: datetime
    acted_at: datetime | None
    # Flattened from instance relationship
    biz_id: UUID | None = None
    biz_number: str | None = None
    biz_title: str | None = None
    biz_amount: Decimal | None = None
    biz_currency: str | None = None
    submitter_name: str | None = None

    @model_validator(mode="before")
    @classmethod
    def _fill_assignee_name(cls, value: Any) -> Any:
        if isinstance(value, dict):
            return value
        from sqlalchemy import inspect as sa_inspect

        try:
            unloaded = sa_inspect(value).unloaded
        except Exception:
            unloaded = set()

        assignee_name = (
            getattr(getattr(value, "assignee", None), "display_name", None)
            if "assignee" not in unloaded
            else None
        )
        if assignee_name is None:
            return value
        data = {
            field: getattr(value, field, None)
            for field in cls.model_fields
            if field != "assignee_name"
        }
        data["assignee_name"] = assignee_name
        return data


class ApprovalInstanceOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    biz_type: str
    biz_id: UUID
    biz_number: str | None
    title: str
    status: str
    current_stage: int
    total_stages: int
    submitter_id: UUID
    amount: Decimal | None
    submitted_at: datetime | None
    completed_at: datetime | None
    tasks: list[ApprovalTaskOut]


class ApprovalRuleStageIn(BaseModel):
    stage_name: str = Field(..., min_length=1, max_length=100)
    approver_role: Literal[
        "admin", "dept_manager", "procurement_mgr", "finance_auditor", "it_buyer"
    ]
    approver_user_id: UUID | None = None
    order: int = Field(..., ge=1)


class ApprovalRuleIn(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    biz_type: str = Field(..., min_length=1, max_length=64)
    amount_min: Decimal | None = None
    amount_max: Decimal | None = None
    department_ids: list[UUID] | None = None
    cost_center_ids: list[UUID] | None = None
    stages: list[ApprovalRuleStageIn] = Field(..., min_length=1)
    is_active: bool = True
    priority: int = 100


class ApprovalRuleOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    name: str
    biz_type: str
    amount_min: Decimal | None
    amount_max: Decimal | None
    department_ids: list[UUID] | None
    cost_center_ids: list[UUID] | None
    stages: list[ApprovalRuleStageIn]
    is_active: bool
    priority: int
    created_at: datetime
    updated_at: datetime


class ApproverDelegationIn(BaseModel):
    to_user_id: UUID
    starts_at: datetime
    ends_at: datetime
    reason: str | None = Field(default=None, max_length=255)


class ApproverDelegationAdminIn(ApproverDelegationIn):
    from_user_id: UUID
    is_active: bool = True


class ApproverDelegationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    from_user_id: UUID
    to_user_id: UUID
    reason: str | None
    starts_at: datetime
    ends_at: datetime
    is_active: bool
    revoked_at: datetime | None
    created_at: datetime
    updated_at: datetime


class ApprovalPreviewIn(BaseModel):
    biz_type: str = Field(default="purchase_requisition", min_length=1, max_length=64)
    amount: Decimal = Field(..., ge=0)
    requester_id: UUID | None = None
    department_id: UUID | None = None
    cost_center_id: UUID | None = None


class ApprovalPreviewCandidate(BaseModel):
    user_id: UUID
    display_name: str
    role: str
    via_delegation_from: UUID | None = None
    department_id: UUID | None = None


class ApprovalPreviewStage(BaseModel):
    order: int
    stage_name: str
    approver_role: str
    candidates: list[ApprovalPreviewCandidate]
    fallback_to_admin: bool = False


class ApprovalPreviewOut(BaseModel):
    biz_type: str
    amount: Decimal
    matched_rule_id: UUID | None
    matched_rule_name: str | None
    is_legacy_fallback: bool
    stages: list[ApprovalPreviewStage]


class AIFeaturePromptIn(BaseModel):
    feature_code: Literal["pr_description_polish", "sku_suggest"]
    draft: str | None = None
    query: str | None = None


class AIModelOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    name: str
    provider: str
    model_string: str
    modality: str
    api_base: str | None
    is_active: bool
    priority: int


class AIFeatureRoutingOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    feature_code: str
    primary_model_id: UUID | None
    temperature: Decimal
    max_tokens: int
    enabled: bool


class FieldManifestOut(BaseModel):
    resource: str
    role: str
    fields: dict[str, bool]


class DocumentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    original_filename: str
    content_type: str
    file_size: int
    content_hash: str
    doc_category: str
    created_at: datetime


class DownloadTokenOut(BaseModel):
    download_url: str
    expires_in: int


class InvoiceExtractLine(BaseModel):
    item_name: str | None = None
    spec: str | None = None
    unit: str | None = None
    qty: str | None = None
    unit_price: str | None = None
    tax_rate: str | None = None
    tax_amount: str | None = None
    subtotal: str | None = None


class InvoiceExtractOut(BaseModel):
    invoice_number: str | None = None
    invoice_code: str | None = None
    invoice_date: str | None = None
    seller_name: str | None = None
    seller_tax_id: str | None = None
    buyer_name: str | None = None
    buyer_tax_id: str | None = None
    subtotal: str | None = None
    tax_amount: str | None = None
    total_amount: str | None = None
    currency: str = "CNY"
    lines: list[InvoiceExtractLine] = []
    raw_extract_source: str
    confidence: float
    error: str | None = None
    # Set when the PDF had more pages than were read, so "the numbers look short"
    # can be explained instead of puzzled over.
    pages_read: int = 0
    pages_total: int = 0


class NotificationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    category: str
    title: str
    body: str | None
    link_url: str | None
    biz_type: str | None
    biz_id: UUID | None
    meta: dict[str, object]
    read_at: datetime | None
    sent_via: list[str]
    created_at: datetime


class NotificationListResponse(BaseModel):
    items: list[NotificationOut]
    has_more: bool


class UnreadCountResponse(BaseModel):
    total: int
    by_category: dict[str, int]


class MarkReadRequest(BaseModel):
    ids: list[UUID] | None = None
    all: bool = False


class SubscriptionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    category: str
    in_app_enabled: bool
    email_enabled: bool
    feishu_enabled: bool = True


class SubscriptionUpdate(BaseModel):
    in_app_enabled: bool
    email_enabled: bool
    feishu_enabled: bool = True


class SystemParameterOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    key: str
    category: str
    value: JSONValue
    data_type: str
    default_value: JSONValue
    min_value: JSONValue | None = None
    max_value: JSONValue | None = None
    unit: str | None = None
    description_zh: str
    description_en: str
    is_sensitive: bool
    updated_by_id: UUID | None = None
    created_at: datetime
    updated_at: datetime


class SystemParameterUpdate(BaseModel):
    value: JSONValue


class LoginOptionsResponse(BaseModel):
    saml_enabled: bool
    saml_login_url: str | None = None


class SearchHit(BaseModel):
    entity_type: Literal["pr", "po", "contract", "contract_doc", "invoice", "supplier", "item"]
    entity_id: str
    title: str
    snippet: str | None = None
    score: float
    link_url: str
    meta: dict[str, JSONValue] = Field(default_factory=dict)


class SearchResponse(BaseModel):
    total: int
    by_type: dict[str, list[SearchHit]]
    top_hits: list[SearchHit]


class PaymentScheduleItemIn(BaseModel):
    installment_no: int
    label: str = Field(max_length=128)
    planned_amount: Decimal
    planned_date: date | None = None
    trigger_type: str = "fixed_date"
    trigger_description: str | None = None
    notes: str | None = None


class PaymentScheduleIn(BaseModel):
    items: list[PaymentScheduleItemIn]


class PaymentScheduleItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    contract_id: UUID | None = None
    po_id: UUID | None = None
    installment_no: int
    label: str
    planned_amount: Decimal
    planned_date: date | None
    trigger_type: str
    trigger_description: str | None
    status: str
    actual_amount: Decimal | None
    actual_date: date | None
    billing_period: str | None = None
    bill_number: str | None = None
    confirmed_amount: Decimal | None = None
    service_confirmed_at: datetime | None = None
    service_confirmed_by_id: UUID | None = None
    service_confirm_note: str | None = None
    bill_document_id: UUID | None = None
    exception_status: str = "none"
    exception_reasons_json: list[dict[str, JSONValue]] | None = None
    active_approval_instance_id: UUID | None = None
    confirmation_version: int = 0
    payment_record_id: UUID | None
    invoice_id: UUID | None
    notes: str | None
    created_at: datetime
    updated_at: datetime


class PaymentScheduleItemUpdate(BaseModel):
    label: str | None = None
    planned_amount: Decimal | None = None
    planned_date: date | None = None
    billing_period: str | None = Field(default=None, pattern=r"^\d{4}(-\d{2}|-Q[1-4])?$")
    trigger_type: str | None = None
    trigger_description: str | None = None
    notes: str | None = None


class PaymentScheduleExecuteIn(BaseModel):
    payment_method: str = "bank_transfer"
    transaction_ref: str | None = None
    invoice_id: UUID | None = None
    amount: Decimal | None = None
    # "prepaid" (invoice first) or "postpaid"; omitted means "use the supplier's
    # default". A prepaid execution without an invoice is refused by the service.
    invoice_timing: str | None = Field(default=None, pattern="^(prepaid|postpaid)$")


class PaymentScheduleLinkInvoiceIn(BaseModel):
    invoice_id: UUID


class PaymentScheduleSummaryOut(BaseModel):
    contract_total: Decimal
    planned_total: Decimal
    paid_total: Decimal
    remaining: Decimal
    total_mismatch: bool
    items: list[PaymentScheduleItemOut]


class PaymentForecastMonth(BaseModel):
    month: str
    planned: Decimal
    paid: Decimal
    remaining: Decimal


class PaymentForecastOut(BaseModel):
    # Every figure in this payload is in `currency`; mixing them was the bug.
    currency: str = "CNY"
    available_currencies: list[str] = Field(default_factory=list)
    months: list[PaymentForecastMonth]
    grand_planned: Decimal
    grand_paid: Decimal
    paid_to_date: Decimal = Decimal(0)
    undated_planned: Decimal = Decimal(0)
    out_of_window_planned: Decimal = Decimal(0)
    grand_contract_remaining: Decimal = Decimal(0)


class RfqQuoteLineOut(BaseModel):
    line_no: int | None = None
    item_name: str | None = None
    specification: str | None = None
    qty: Decimal | None = None
    unit_price: Decimal | None = None
    tax_rate: Decimal | None = None
    delivery_days: int | None = None
    confidence: float = 0.0


class RfqQuoteExtractOut(BaseModel):
    """A preview only: nothing here is persisted until a person confirms it."""

    supplier_name: str | None = None
    currency: str | None = None
    valid_until: str | None = None
    lines: list[RfqQuoteLineOut] = Field(default_factory=list)
    confidence: float = 0.0
    warnings: list[str] = Field(default_factory=list)
    pages_read: int = 0
    pages_total: int = 0
    error: str | None = None


class InvoiceForecastMonth(BaseModel):
    month: str
    invoiceable: Decimal
    invoiced: Decimal
    pending: Decimal


class InvoiceForecastOut(BaseModel):
    months: list[InvoiceForecastMonth]
    window_invoiceable: Decimal
    window_invoiced: Decimal
    grand_invoiceable_to_date: Decimal = Decimal(0)
    grand_invoiced_to_date: Decimal = Decimal(0)
    grand_pending_to_date: Decimal = Decimal(0)


class DeliveryPlanCreate(BaseModel):
    po_id: UUID | None = None
    contract_id: UUID | None = None
    item_id: UUID
    plan_name: str = Field(..., min_length=1, max_length=200)
    planned_qty: int = Field(..., gt=0)
    planned_date: date
    notes: str | None = None

    @model_validator(mode="after")
    def check_po_or_contract(self) -> DeliveryPlanCreate:
        if self.po_id is None and self.contract_id is None:
            raise ValueError("delivery_plan.missing_po_or_contract")
        return self


class DeliveryPlanUpdate(BaseModel):
    po_id: UUID | None = None
    contract_id: UUID | None = None
    item_id: UUID | None = None
    plan_name: str | None = Field(default=None, min_length=1, max_length=200)
    planned_qty: int | None = Field(default=None, gt=0)
    planned_date: date | None = None
    notes: str | None = None
    status: str | None = None


class DeliveryPlanOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    po_id: UUID | None = None
    contract_id: UUID | None = None
    item_id: UUID
    item_name: str | None = None
    plan_name: str
    planned_qty: int
    planned_date: date
    actual_qty: int = 0
    actual_date: date | None = None
    status: str
    notes: str | None = None
    created_at: datetime
    updated_at: datetime


class DeliveryPlanOverview(BaseModel):
    total_planned: int = 0
    total_actual: int = 0
    completion_pct: float = 0.0
    plans: list[DeliveryPlanOut] = Field(default_factory=list)
