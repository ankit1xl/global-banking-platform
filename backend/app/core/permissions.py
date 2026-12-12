"""Permission catalogue and system role definitions (least privilege).

The catalogue is the single source of truth shared by the database seed, the API (`/users/permissions`,
`/users/roles`) and therefore the frontend. Codes are `<module>:<action>`; the module/action split is what the
Roles & Permissions screen groups by.
"""
from __future__ import annotations

PERMISSIONS: dict[str, str] = {
    "dashboard:read": "View dashboard and analytics",
    "accounts:read": "View bank accounts, balances and institutions",
    "accounts:write": "Create, edit and connect bank accounts",
    "connections:manage": "Connect/disconnect providers and manage credentials",
    "statements:read": "View and download statements",
    "statements:write": "Upload and reprocess statements",
    "transactions:read": "View transactions",
    "transactions:write": "Categorise transactions and import book entries",
    "reconciliation:read": "View reconciliation results",
    "reconciliation:write": "Run reconciliation and record manual decisions",
    "automation:read": "View automation jobs and logs",
    "automation:manage": "Control automation, schedules and job retries",
    "reports:read": "View and download reports",
    "reports:write": "Generate reports",
    "notifications:read": "View notifications",
    "audit:read": "View audit logs",
    "settings:read": "View settings",
    "settings:manage": "Change organisation settings",
    "users:manage": "Manage users and roles",
}

MODULES: dict[str, str] = {
    "dashboard": "Dashboard & analytics",
    "accounts": "Bank accounts & balances",
    "connections": "Bank connections",
    "statements": "Statements",
    "transactions": "Transactions & expenses",
    "reconciliation": "Reconciliation",
    "automation": "Automation & schedules",
    "reports": "Reports & exports",
    "notifications": "Notifications",
    "audit": "Audit logs",
    "settings": "Organisation settings",
    "users": "Users & roles",
}

ACTIONS: dict[str, str] = {"read": "View", "write": "Create & edit", "manage": "Manage"}


def catalogue() -> list[dict]:
    """Permission catalogue with module/action metadata, in display order."""
    return [{"code": code, "description": desc, "module": code.split(":")[0],
             "module_name": MODULES.get(code.split(":")[0], code.split(":")[0].title()),
             "action": code.split(":")[1], "action_name": ACTIONS.get(code.split(":")[1], code.split(":")[1].title())}
            for code, desc in PERMISSIONS.items()]


_ALL = list(PERMISSIONS)
_READ = [p for p in _ALL if p.endswith(":read")]

# Permission sets are deliberately unchanged from the original release: existing users keep exactly the access they
# had. The owner and administrator hold the same permission codes; what separates them is enforced in code: only an
# owner can create, invite, edit or demote another owner, and the last active owner can never be removed.
SYSTEM_ROLES: dict[str, dict] = {
    "owner": {
        "name": "Owner",
        "description": "Full access to the organisation, including every setting, user and role. Only owners can "
                       "manage other owners.",
        "permissions": _ALL,
    },
    "admin": {
        "name": "Administrator",
        "description": "Full operational and user management within the organisation, except managing owners.",
        "permissions": _ALL,
    },
    "analyst": {
        "name": "Finance Analyst",
        "description": "Works the data: uploads statements, categorises transactions, runs reconciliation and "
                       "automation, generates reports. Cannot change settings, connections or users.",
        "permissions": _READ + ["statements:write", "transactions:write", "reconciliation:write", "reports:write",
                                "automation:manage"],
    },
    "viewer": {
        "name": "Viewer",
        "description": "Read-only access to dashboards, accounts, transactions, statements, reports and "
                       "notifications. No audit logs.",
        "permissions": [p for p in _READ if p != "audit:read"],
    },
}

# Permissions that only make sense organisation-wide; a user limited to selected accounts never holds them.
ORG_WIDE_ONLY: frozenset[str] = frozenset({"settings:manage", "users:manage", "connections:manage", "audit:read"})
