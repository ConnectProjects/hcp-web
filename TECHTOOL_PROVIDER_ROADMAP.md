# TechTool provider foundation

TechTool is the shared field and office application, delivered by Audiometrics Canada. Keep existing URLs, workflows and storage compatible. Do not publish worker data or provider-specific settings to GitHub.

## Phase 1
- Shared navy, white and red application identity; preserve clinical status colors and existing printed branding until provider configuration is ready.
- Replace temporary wordmark with approved artwork when available.
- Store provider profile (name, logo, contact details) within the selected provider-controlled storage, not global browser settings or application code.
- Design versioned, additive migration with backup, rollback and synthetic-data tests. Never silently rename or replace an existing database.
- First-run setup must distinguish an existing provider folder from a new empty folder. Do not seed Connect Hearing details for new providers.
- Existing user roles are not proof of authentication. Verify identity, tenant permissions, role enforcement and revocation before external provider use.
- Audit shared SQLite writer locking, OneDrive sync conflict handling and offline recovery before claiming safe multi-user operation.
- Keep printed referral/report identity provider-specific. Existing Connect Hearing documents remain unchanged until migration verified.

## Subsequent phases
- Review existing counselling code; validate provincial classification and explanations against controlling sources.
- Generate printable medical referrals from completed audiograms, with technician review and relevant information only.
- Brief, dismissible, source-linked technician refreshers between tests.
- Offline quick resources panel and public worker education links.

## Release gates
Synthetic field and office workflow, existing database compatibility, offline reload, concurrent writer/conflict tests, role/access checks, report branding, visual regression. No production database testing without authorization.
