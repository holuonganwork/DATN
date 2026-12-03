# T-038 - Ponytail product audit

GRILL: Scope is the complete current product tree, including existing uncommitted changes. No open business decision.

PLAN: Trace API permissions, issuance, verification, shared crypto, Solidity, and Web flows. No product writes (allowed_paths: []). Only the T-038 task, runtime, state and evidence records may be written. Preserve existing T-037 work and active-state bytes.

Acceptance: Every numbered finding has a concrete case, source location, smallest fix and consequence. Record actual checks and limitations.

Gates: API format/lint/typecheck/unit/build; Web build/validator; Foundry format/build/tests; git diff --check. Isolate database checks if available. Harness doctor, scope, secret and event validation must pass before finalize.

Assumptions: Local thesis demo, several concurrent staff users, 1,000 certificates per batch. No deployment or code fixes.
