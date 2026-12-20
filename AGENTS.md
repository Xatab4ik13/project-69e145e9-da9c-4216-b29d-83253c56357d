<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Project rules
- CRM creation accepts an empty phone only through the explicit noPhone flag and normalizes it to empty server-side; public booking phone validation remains unchanged, preventing fabricated shared client identities.
- ClientCarsEditor manages the saved garage through phone-scoped CRM endpoints and the shared catalog picker; client list cars come from client_cars, never booking history, so deletion persists without rewriting orders.
- Finished washes retain their actual occupied duration when services are edited; day/week availability uses exact free intervals and smartSlots includes today's current minute, so early completion frees the box regardless of payment.
- CRM (/admin) keeps types, mock data and pure state logic in src/lib/crm/, separate from UI in src/components/crm/ — so a real API can replace mocks without rewriting the screen.
- The backend lives in server/ (Bun + Hono + PostgreSQL, own package.json, SQL migrations in server/migrations) and reuses pure rules from src/lib/crm/; the frontend calls it only through src/lib/crm/api.ts at same-origin /api/v1 — the app is self-hosted on a VPS where Caddy routes /api/* to it, and Lovable Cloud is not used.
- CRM roles (owner, admin) and sessions are checked by the server on every /crm endpoint; the UI never decides access from local storage.
- The owner demo month in src/lib/crm/mock.ts is generated from a fixed seed: keep it deterministic, because finance tests and the owner dashboard read its totals.
- Production host routing serves the public site on aquariuswash.ru and the CRM at the root of crm.aquariuswash.ru; /admin remains the preview fallback so the future installed PWA opens only the CRM.
- Cars Base uses a 24h memory cache in server/src/carsbase.ts; token stays in server env, logos in CARSBASE_LOGO_DIR. Shared class rules live in src/lib/crm/car-class.ts; new bookings use manual override, then catalog, then request. Background refresh handles one model per 10min with paced calls; 429 respects Retry-After so refresh does not flood the provider.
- CRM new bookings use CarPickerDialog for brand/model selection; /cars/marks and /cars/models reuse the existing Cars Base cache without the search endpoint's suggestion limit, so every model remains selectable.
- Car corrections in any CRM order state use the shared picker and a server-validated catalog model; the /car endpoint changes only car identity/class and client-car history, never services, duration or payment, so settled orders remain financially stable.
- CRM PWA is manifest + push-only service worker (public/push-sw.js, no caching), linked only in CRM route heads and registered only on crm.aquariuswash.ru; push uses self-hosted Web Push (VAPID env on server), reminder rules pure in src/lib/crm/crm-push.ts — so the site favicon and preview stay untouched.
- App Store and RuStore links and buttons live in src/components/StoreButtons.tsx; use the same HTTPS store links everywhere so phones can open the store and other devices retain a web fallback.
- Daily recurring expenses accrue by calendar date in src/lib/crm/finance.ts; payments use the existing finance_ops article and settle accrual without double-counting, while breakeven uses the full month's plan.
- New public and CRM orders explicitly initialize parking compensation through defaultParkingCompensation; existing rows and explicit opt-outs are never reinitialized, so old bills and paid history remain unchanged.
- Yandex Metrika and Webmaster tag live in src/lib/metrika.ts, injected from __root head and skipped on the CRM host and /admin — so CRM staff traffic stays out of site stats.
- Box blocks have their own box_blocks table and enter availability only via withBlocks() (src/lib/crm/box-blocks.ts), never as bookings — reports stay order-only.
- Cash drawer balance is computed server-side (cashState) from cash_counts + bookings.paid_at + finance_ops.cash; cash takes are ordinary finance_ops — so finance and washer debt never diverge from the drawer.
