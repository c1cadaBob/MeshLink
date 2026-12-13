# Dependency vulnerability remediation

Reviewed on 2026-12-13. The repository owner reported 220 Dependabot alerts. GitHub's alert API returned 401 during this review, so individual alert records could not be matched one to one with the local dependency graph.

Local audits before upgrades reported 53 vulnerable package instances in `www` and 25 in `docs`. Go `govulncheck` reported 1,760 source finding records; these repeat code paths. Grouping by OSV ID and affected module produced 75 unique Go findings.

The affected pnpm dependencies were updated within their existing package ranges where possible. Workspace overrides bring transitive `dompurify`, `linkify-it`, `lodash-es`, Vite, and esbuild dependencies to fixed releases. The final pnpm audits for both workspaces report zero advisories.

Go dependencies were updated to fixed releases. FRP is pinned to v0.70.1, which fixes the affected FRP advisories and removes `github.com/pion/dtls/v2` from the selected dependency graph. The local `internal/frpserver` fork retains custom listener cleanup, while proxy and HTTP routing implementation comes from the upgraded module. The final `govulncheck -scan=module` report contains zero findings.

Validation completed: frontend unit tests (362 passed), ESLint, i18n check (4 languages and 1,510 keys), frontend production build, VitePress documentation build, targeted Go regressions, and the serial Go package suite. The package suite skipped tests that require WireGuard kernel capabilities and four network integration tests: `TestWorkerAgentTwoAgentLifecycle`, `TestServicePublishingAgentEndToEnd`, `TestWireGuardAgentEndToEnd`, and `TestUpdatePeer_DoesNotReplaceSiblingOnSameAgent`. The listener rollback regression `TestWireGuardStartFailureClosesWSServerAndClearsTransports` passed after fixing a startup race by closing the underlying HTTP listener directly.

These results cover the dependency metadata and source paths scanned by pnpm audit and govulncheck. They do not establish a one-to-one closure count for GitHub's 220 alerts because the alert records were unavailable.
