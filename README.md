# 🌲 METSÄNILO PLATFORM

> **Metsänilo** is a single-shop commerce, reservation, and fulfillment application for seasonal berry harvests in Satakunta, Finland. It combines a capacity-aware storefront with an operations-focused admin portal.

---

## 🌟 Key Features & Core Modules

### 🛒 1. Customer Storefront (Bilingual FI / EN)
- **Frictionless Pre-Order System**: Pay on pickup/delivery (no prepayment required), auto-matched date selection, volume-based packages (e.g. 10L containers).
- **Dynamic Availability Engine**: Calculated harvest availability badges (`upcoming`, `available`, `batches_updating`, `season_ended`) based on daily capacity allocations (ml) and seasonal windows (`availableFrom` / `availableThrough`).
- **Social Proof & Reviews**: Public review submission modal, trust ribbons on homepage & reserve pages, dedicated Reviews Hub (`/[locale]/reviews`) with star rating histograms and verified buyer badges.
- **Information Pages**: Localized *How It Works* and *About Us* pages with Admin visibility controls, plus explicit Finnish/English privacy routes. A general CMS/revision system is not implemented.

### 🛡️ 2. Admin Management Portal (`/admin`)
- **📊 Operational Dashboard**: Request-time metrics for daily intake, reserved capacity (litres), revenue, pending triage counts, and status breakdowns.
- **📦 Orders Management Hub**:
  - Full order lifecycle triage (`NEW`, `CONFIRMED`, `PICKING`, `READY`, `OUT_FOR_DELIVERY`, `PICKED_UP`, `DELIVERED`, plus documented terminal outcomes).
  - Pricing overrides, delivery fee adjustments, delivery exceptions, refund processing, and note attachments.
  - Manual & External order creation (WhatsApp, Facebook, Phone, Market Stall) with historical entry support.
  - Batch operations (archive, delete) and CSV data export.
- **📅 Availability & Capacity Planner**:
  - Daily capacity planning (ml) per product.
  - Manual capacity locks, sold-out toggles, and automated recurrence planning.
- **🎨 Storefront Themes** (`/admin/theme`): Draft, publish, history, discard, and rollback for five controlled themes.
- **🍓 Product Catalog Manager**:
  - Products & package management, drag-and-drop sort order, product archive, and a media gallery backed by local storage in development or Vercel Blob in production.
- **👤 Customer records & Facebook metadata**:
  - Normalized customer directory by phone/email, marketing consent tracking, optional Facebook profile metadata, and historical order attribution. No Facebook connector or synchronization service is implemented.
- **⭐ Review Engine & Moderation Inbox**:
  - 3-tier customer verification (`✓ Vahvistettu tilaus` [digital order match], `✓ Vahvistettu asiakas` [staff/historical customer link], `Julkinen arvostelu` [unverified]).
  - Dual-text audit trail (`originalText` for legal/GDPR audit vs `displayText` for public display).
  - Moderation, featured review scheduling, staff replies, and manual import for reviews received through offline channels. No WhatsApp/SMS connector is implemented.
- **⚙️ Categorized Administration Settings**:
  - **🏢 Shop Identity**: Brand names (FI/EN), Y-Tunnus, legal business details, customer care lines, Logo & Favicon uploaders.
  - **📍 Fulfillment Hubs**: Pickup/delivery-origin locations with operating details, Finnish/English directions, and default-location controls. No Google Routes integration is implemented.
  - **💳 Payment Methods**: Method toggles and custom customer guidance notes (MobilePay #, cash notes, card reader, B2B IBAN).
  - **📥 Order Channels**: Drag-and-drop reorderable intake sources (`WEBSITE`, `PHONE`, `WHATSAPP`, `SMS`, `FACEBOOK`, `MARKET`) with custom channel creation.
  - **🌐 Storefront & CMS Media**: Page visibility switches (**How It Works**, **Reviews**, **About Us**) and CMS image uploaders (Hero, Process, Story).
  - **🛡️ System & Safety**: 1-Click Emergency Storefront Intake Pause switch and shop deactivation locks.
  - **⚠️ Floating Dirty Bar**: Unsaved changes indicator sliding up to prevent accidental data loss.
- **🔑 User & RBAC Management**: Better Auth integration, granular role-based access control (`settings.read`, `settings.operational`, `orders.write`, `media.write`, etc.), session management, and password updates.

---

## 🏗️ Technology

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS v4 · Drizzle ORM on Turso/libSQL · Better Auth · Vercel + Vercel Blob · Vitest. Node version: see `.nvmrc` (24).

## 🛠️ Local development

```bash
git clone https://github.com/ttran1410/metsanilo-platform.git
cd metsanilo-platform
npm ci
cp .env.example .env.local      # fill in BETTER_AUTH_SECRET, BOOTSTRAP_ADMIN_*, PICKUP_*, CONTACT_* and SEED_* (see docs/engineering/environment.md)
set -a; source .env.local; set +a
npm run db:migrate              # applies drizzle/ to file:local.db
npm run db:seed                 # creates the shop, catalog and the bootstrap admin
npm run dev
```

- Storefront: http://localhost:3000/fi and http://localhost:3000/en
- Admin: http://localhost:3000/admin

For a persistent local Turso dev server instead of `file:local.db`, run `./scripts/setup-local-turso-dev.sh`.

## ✅ Checks

```bash
npm run verify:quick                    # typecheck, lint, policy, tests
npm run verify                          # + production build
npm run verify:release -- origin/main   # + migration rules and full migration chain
```

## 📚 Documentation

| Start here | |
|---|---|
| [AGENTS.md](AGENTS.md) | Rules for every change (people and AI agents) |
| [docs/README.md](docs/README.md) | Documentation index |
| [docs/engineering/workflow.md](docs/engineering/workflow.md) | Git flow, PRs, verification, agent team |
| [docs/engineering/release.md](docs/engineering/release.md) | Production release runbook (owner only) |
| [docs/roadmap/backlog.md](docs/roadmap/backlog.md) | What is not built yet |

Production: https://metsanilo.vercel.app/
