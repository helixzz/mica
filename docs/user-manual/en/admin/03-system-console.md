# System Console

Administrators can open **System Administration** from the application navigation menu.

## System parameters

Runtime settings can be changed online, including:

- approval amount thresholds
- JWT lifetime
- SKU benchmark window length
- contract expiry reminder days
- upload size limits
- default payment due-day settings

## Classifications and master data

Core maintained dimensions include:

- cost centers
- expense types
- procurement categories

## LLM model configuration

Mica supports OpenAI-compatible model providers such as DeepSeek, GLM, Kimi, and Tongyi. Administrators can register models and route AI features to the correct backend model.

## User management

Administrators can create users, disable them, manage roles, and adjust sign-in options.

### Impersonating a user

Choose an active non-administrator account in the user list, select **Impersonate**, and confirm. Verify the name and username in the banner. This tab uses the selected user's resource and field permissions across refreshes. A separate tab may still use your administrator identity.

**Submissions, edits and approvals take effect immediately.** You cannot manage personal API tokens or start another impersonation while acting as a user. Choose **Stop impersonating** to revoke the temporary credential immediately. Closing the tab leaves it valid until expiry. The `auth.impersonation_minutes` setting defaults to 15 minutes, capped by the remaining lifetime of your original login.

Filter audit logs by `admin.impersonation.start`, `admin.impersonation.request` and `admin.impersonation.stop`. Expand entries to correlate the administrator, target user and requests by `session_id`. The `expires_at` field gives the automatic expiry time.

## Audit logs

Critical business and administrative actions are captured for traceability and compliance review.
