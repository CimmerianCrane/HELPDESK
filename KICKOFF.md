# KICKOFF.md — where the build stands, and what is left

**Start here.** Point a fresh session at this file first.

| File | Holds |
|---|---|
| `README.md` | How to run it, the Supabase setup, deployment, the tablet app, the Play Store runbook |
| `CLAUDE.md` | Conventions, stack, commands, the rules that must never be violated |
| `docs/BRIEF.md` | The client brief verbatim — the product spec of record |
| `docs/UI-REVIEW.md` | The Harbour Blue direction and its contrast rules — **read before touching any screen** |

## Canonical state

**`main` is the 5 Nov 2026 tree, by the owner's decision (25 Nov 2026).** Everything built after
5 Nov — the 22 Nov release (slice 47 graded breakdown checklists, Next 16.4.6) and the reverted
Cloudflare Workers port — is scrapped. `main` carries `496b2d5`'s tree; `feature/cloudflare-workers`
is deleted. **Production still serves the 22 Nov build until the next deploy from `main` rolls it
back — that is intended.**

**On `feature/feature-removal` (26 Nov 2026), not yet promoted.** It sits on `docs/cleanup`, which is
`fix/smtp-email` plus the docs cleanup, with the Harbour Blue restyle committed. This branch removes
four features and four redundant surfaces; each is its own commit, so any one reverts on its own:

- **Tickets** — the intake board, triage and ticket → job conversion. The office raises work at
  `/jobs/new` and `planVisit` schedules it. The technician's phone keeps My jobs, Inbox and Parts.
- **Profitability** — `/reports/profitability` only. `/reports/utilisation` is unchanged.
- **Compliance admin** — the rules screen and its writes. `ComplianceRule` rows are seeded
  configuration; the crane page's rule picker and schedule adoption still read them.
- **Service levels** — `/admin/sla`, SLA deadlines, badges, filters, CSV columns and contract
  overrides. Contracts keep their term, covered cranes and renewal date.
- **Redundancies** — six capabilities no code checked, the unbuilt SMS/WhatsApp channel, the Xero
  invoice push, and stale files (`document-service/`, `docs/familiarisation.html`, `docs/assets/`,
  `/admin/system`).

**No schema change and no migration.** `Ticket`, `SlaPolicy`, `ComplianceRule`,
`CraneSchedule.ruleId`, `Job.ticketId`, `Job.slaResponseDue` / `slaResolveDue`,
`Contract.slaOverrides`, `Invoice.externalRef` / `externalPushedAt` and `File.ticketId` all stay;
existing rows are untouched and nothing new writes the removed columns.

The Harbour Blue restyle (25 Nov 2026) replaced Hi-Vis Industrial app-wide — palette and rules in
`docs/UI-REVIEW.md`. The dashboard is only a day board; the exception figures live on `/jobs`,
`/schedules` and `/certificates`.

## What is left

Nothing in the app is waiting on code. What remains is operational, plus a short tail of polish.

1. **Email** — set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `EMAIL_DRIVER=smtp` in
   Vercel, then confirm one real staff alert. It carries P1 alerts and technician dispatches only;
   there is no customer-facing path (removed 25 Nov 2026).
2. **Push** — set the three VAPID vars (`npx web-push generate-vapid-keys`) and do one real device
   check. Push is silently off until all three are set.
3. **Play Store wrapper** — deferred by the owner until the app has field use. README "Play Store".
   The app-side half returns 404 until `ANDROID_PACKAGE_NAME` / `ANDROID_SHA256_FINGERPRINTS` are set.
4. **Slice 46 checklist** — manual 390px/offline check on a real device.
5. **The other four paper sheets** — later data entries in the Crane and Monorail shape. Chain Block,
   Dock Leveler and Cargo Hoist need new `CraneType` values first.
6. **Polish, no owner decision needed** — an "ended" view on `/schedules` (archived schedules are
   currently only in the audit log); a browser test for `/parts/reorder` and `/suppliers` (the
   integration suites prove them).

**Before the first deploy:** `AUTH_SECRET`, `CRON_SECRET` and a non-localhost `APP_BASE_URL` must be
set in Vercel or the app refuses to start. Generate a secret with
`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
Deploy order: `db:deploy` → `seed` → `admin:create` (README "Deployment").

## Deferred dependency upgrades

One task, not four surprises. All need a major and none is reachable at runtime today: `zod` 3 → 4
(the only runtime-reachable advisory; fixed in 4.6.6+), `vitest` 2 → 5 (criticals live in the Vitest
UI server, which `npm run test` never starts), `@serwist/next` 9 (npm's offered fix is a downgrade to
8.4.4) and `prisma` 6 → 7.10.1+ (build-time CLI only). **Do not run `npm audit fix`** — it downgrades
Prisma 6.19.3 → 6.12.0 to dodge an advisory covering 6.13.0–7.10.0, trading seven minor releases for
a build-time-only issue.

## Known platform constraints

- **Plain HTTP is not a supported way to run the field app.** No secure context means no service
  worker, no `getUserMedia`, no offline mode. Test against the deployed HTTPS URL or
  `npm run build && npm start` on localhost; `npm run dev:lan` gives layout only.
- `md:` is exactly tablet-portrait width — check 768, 1024 and 1280 by eye, not only in the emulator.
- Never edit `tests/e2e/happy-path.spec.ts` to make a change fit; it is the Phase 1 regression guard.
