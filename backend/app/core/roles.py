"""Centralized role groupings for Mica RBAC (see ADR 0006)."""

from __future__ import annotations

from app.models import UserRole

ALL_ROLES: frozenset[str] = frozenset(r.value for r in UserRole)

# Full company-wide commercial & financial visibility
FULL_ACCESS_ROLES: frozenset[str] = frozenset(
    {
        UserRole.ADMIN.value,
        UserRole.PROCUREMENT_MGR.value,
        UserRole.IT_BUYER.value,
        UserRole.FINANCE_AUDITOR.value,
    }
)

# Dedicated procurement execution (RFQ, quotes, PO conversion, contracts, suppliers, SKU master data)
PROCUREMENT_EXEC_ROLES: frozenset[str] = frozenset(
    {
        UserRole.ADMIN.value,
        UserRole.PROCUREMENT_MGR.value,
        UserRole.IT_BUYER.value,
    }
)

# Roles allowed to submit PRs on behalf of another user
PROXY_ROLES: frozenset[str] = PROCUREMENT_EXEC_ROLES

# Roles using the full professional PR form and bypassing employee triage
PROFESSIONAL_INTAKE_ROLES: frozenset[str] = frozenset(
    {
        UserRole.ADMIN.value,
        UserRole.PROCUREMENT_MGR.value,
        UserRole.IT_BUYER.value,
        UserRole.IT_SPECIALIST.value,
    }
)

# Roles allowed to perform IT pre-review triage
IT_TRIAGE_ROLES: frozenset[str] = frozenset(
    {
        UserRole.ADMIN.value,
        UserRole.IT_SPECIALIST.value,
    }
)

# Roles allowed to perform procurement pre-review & coding triage
PROCUREMENT_TRIAGE_ROLES: frozenset[str] = PROCUREMENT_EXEC_ROLES

# Roles allowed to act on formal approval tasks
APPROVER_ROLES: frozenset[str] = frozenset(
    {
        UserRole.ADMIN.value,
        UserRole.DEPT_MANAGER.value,
        UserRole.PROCUREMENT_MGR.value,
        UserRole.FINANCE_AUDITOR.value,
    }
)

# Roles allowed to see cost center budgets
BUDGET_VIEW_ROLES: frozenset[str] = frozenset(
    {
        UserRole.ADMIN.value,
        UserRole.PROCUREMENT_MGR.value,
        UserRole.FINANCE_AUDITOR.value,
    }
)

# Roles allowed to view historical SKU PO prices, benchmarks, forecasts, and anomalies
SKU_PRICE_VIEW_ROLES: frozenset[str] = FULL_ACCESS_ROLES

# Roles allowed to view suppliers list
SUPPLIER_VIEW_ROLES: frozenset[str] = FULL_ACCESS_ROLES

# Roles excluded from RFQ visibility
RFQ_HIDDEN_ROLES: frozenset[str] = frozenset(
    {
        UserRole.DEPT_MANAGER.value,
        UserRole.REQUESTER.value,
        UserRole.IT_SPECIALIST.value,
    }
)

# Roles allowed to record goods receipts on visible POs
RECEIPT_WRITE_ROLES: tuple[str, ...] = (
    UserRole.REQUESTER.value,
    UserRole.IT_SPECIALIST.value,
    UserRole.ADMIN.value,
    UserRole.IT_BUYER.value,
    UserRole.PROCUREMENT_MGR.value,
)

# Roles allowed to access company-wide Dashboard & Insights endpoints
ANALYTICS_VIEW_ROLES: frozenset[str] = frozenset(
    {
        UserRole.ADMIN.value,
        UserRole.PROCUREMENT_MGR.value,
        UserRole.IT_BUYER.value,
        UserRole.FINANCE_AUDITOR.value,
        UserRole.DEPT_MANAGER.value,
    }
)

# Roles allowed to see restricted company delivery addresses (data centers, warehouses)
RESTRICTED_ADDRESS_VIEW_ROLES: frozenset[str] = frozenset(
    {
        UserRole.ADMIN.value,
        UserRole.PROCUREMENT_MGR.value,
        UserRole.IT_BUYER.value,
        UserRole.IT_SPECIALIST.value,
        UserRole.FINANCE_AUDITOR.value,
        UserRole.DEPT_MANAGER.value,
    }
)
