# Decisions requiring real owner authorization (not approved by this audit)

Work must consolidate questions into a single decision sheet, provide recommended default and implications, keep other tasks moving. Store genuine approval with UTC, owner identity, chosen policy version, related case IDs and candidate hash. Never sign on owner's behalf. Decisions may be given by the user through Work; do not expose actual credentials or bank details in public logs.

| ID | Decision | Proposed default (not authorization) | Consequence / gate |
|---|---|---|---|
| D01 / POL-01 | Offline subscription semantics A/B/C | A: 370 days of authorized network delivery/updates/services; installed local cache may keep working after expiry/logout; no fresh download without entitlement | Preserves RC15 offline; disclose plainly. B online-only or C local grace requires separate core/design approval; cannot guarantee offline revocation. Q09/Q14 |
| D02 | Production worker change + legacy origin | Approve only two known worker derivations and tested migration/new-origin strategy, no other core change | Preserve 184 immutable files and original 9020-member source; migration not deletion. Q01/Q09/Q14 |
| D03 | Product prices & destination accounts | Preserve configured Rp200,000 (two BCA options) and NZD20 (ANZ) incl recipient and zeroes; verify each with owner, do not infer from external sources | Manual transfer only; 370 days starts on approval; active renewal extends expiry, no auto-debit. Q04/Q12/Q14 |
| D04 | Terms, corrections/refunds, verification SLA, support hours | Publish versioned terms after actual owner decision; correction via compensating ledger, never edit/delete original grant invisibly | Late transfer reporting, mismatch/over/underpayment, refund approval and review kill-switch; legal review as applicable. Q05/Q14 |
| D05 | Privacy/local projects/account closure | Explicit browser profile/origin storage contract; separate browser profiles unless authorized per-account isolation is designed; billing retention + support-assisted closure | No manuscript to server; data retention, account recovery, deletion request process and audit retention approved. Q03/Q06/Q08/Q09/Q14 |
| D06 | Domain/provider and budget | Existing authorized staging environment on two same-site HTTPS origins; real DNS/TLS and credentials only via secret store | Confirm deployment permission, avoid surprise spending; no public launch without explicit approval. Q07/Q13/Q14 |
| D07 | SLO, supported browsers, capacity, RPO/RTO | Proposed targets in nonfunctional.md; confirm expected traffic and supported browsers/OS | Benchmark/load, backup and monitoring need measurable signed thresholds. Q10/Q11/Q13/Q14 |
| D08 | Release authority | Named owner + independent reviewer approve exact final SHA-256, then separate authorized public deployment | A test template or checkbox is not authorization. Q14 |

For each decision record status OPEN/APPROVED, choice, rationale, consequences, related case IDs, explicit owner evidence. Pending D01/D02/D04/D05/D06/D07/D08 block GO. Actual pricing/recipient verification is required even if code values unchanged.
