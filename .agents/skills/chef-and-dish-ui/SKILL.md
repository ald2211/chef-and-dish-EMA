---
name: chef-and-dish-ui
description: Build and review polished, accessible,
  mobile-first React interfaces for Chef & Dish.
  Use for dashboards, forms, tables, navigation,
  frontend features, and responsive UI improvements.
---

# Chef & Dish UI/UX Skill

## Stack
- React + TypeScript + Vite
- Tailwind CSS + shadcn/ui + Lucide React
- TanStack Router, TanStack Query, TanStack Table
- React Hook Form + Zod

## Reference Files (Inspect First)
Before creating or editing any screen, read these files and match their exact patterns, tokens, and spacing:
- `src/index.css` (CSS variables and semantic tokens)
- `src/components/layout/PageShell.tsx` (page header, breadcrumbs, action placement) <!-- update path -->
- `src/features/inventory/InventoryTable.tsx` (approved table and toolbar density) <!-- update path -->

## Visual System
- **Surface hierarchy:** Page canvas uses `bg-muted/30`. Elevated containers use `bg-card` with `1px solid border-border`. Never nest bordered cards inside other bordered cards.
- **Color discipline:** Use a neutral base (`zinc` or `stone`) with one primary brand accent for primary CTAs and active navigation states only. Reserve semantic colors strictly for status:
  - `emerald`: settled, loaded, in-stock
  - `amber`: pending, partial, low stock
  - `rose`: overdue, shortage, destructive
- **Typography:**
  - Page title: `text-xl font-semibold tracking-tight`
  - Section title: `text-sm font-semibold text-foreground`
  - Labels & metadata: `text-xs font-medium text-muted-foreground`
- **Numbers & INR:** Always apply `tabular-nums` and format currency with `Intl.NumberFormat('en-IN')` (e.g., `₹1,24,500`). Right-align all numeric and currency columns in tables.
- **Radius & elevation:** `rounded-lg` for cards and dialogs; `rounded-md` for inputs and buttons. Prefer subtle borders over drop shadows; reserve `shadow-sm` for popovers, dropdowns, and sticky action bars.
- **Spacing:** Use `gap-4` or `gap-6` for page sections, `p-4` or `p-5` for card interiors, and `gap-2` for tightly related controls.

## UI Anti-Patterns (Never Do These)
- Do not place 4 identical KPI stat cards at the top of every page; use a compact inline metric strip unless the page is an overview dashboard.
- Do not wrap the page header, filter bar, and table in separate bordered cards ("box-in-box" clutter).
- Do not put decorative icons next to every heading, form label, or table column.
- Do not use centered layouts for data-heavy admin screens; keep content left-aligned.
- Do not use gradient banners, glowing borders, or pastel icon circles on stat cards.
- Do not render raw database enums (e.g., `PENDING_RETURN`); always map to human-readable labels (`Pending return`).

## Admin Interface (High-Density, Scannable)
- **Navigation:** Collapsible desktop sidebar; slide-out drawer on mobile. Every page has a clear title, breadcrumbs, and at most one primary CTA aligned top-right.
- **Toolbars:** Keep search, 2–3 key filters, and the primary action on a single horizontal row on desktop. Stack cleanly on mobile.
- **Tables:** Compact row height (`h-11` / `py-2`), sticky header on long lists, subtle hover state, right-aligned numbers, and clean text truncation (`truncate`) for long names.
- **Quick edits & details:** Prefer a slide-over `Sheet` over full-page navigation for viewing details or quick edits.
- **Destructive actions:** Always require a confirmation dialog with a clear consequence statement and destructive button variant.

## Driver Interface (Thumb-Zone, High-Contrast)
- **One-handed mobile use:** Minimum `44px` touch targets (`48px` for primary actions and quantity steppers).
- **Primary actions:** Pin the primary submit/confirm button to a sticky bottom bar with safe-area padding (`pb-safe`). Max one primary action per screen.
- **Quantity entry:** Use large `- [ 12 ] +` steppers paired with `inputMode="numeric"` for direct typing.
- **Inventory selection:** Searchable item picker with minimal typing; clearly display loaded quantities and pending returns with high-contrast badges readable outdoors.
- **Form resilience:** Disable submit buttons while submitting to prevent duplicates. Preserve all entered data after recoverable network or validation errors.

## Mobile Table Pattern (< 768px)
- Replace wide tables with a single bordered container using `divide-y` (not separate floating cards).
- Show at most 4 data points per row:
  - Top-left: Primary title (`font-medium truncate`)
  - Top-right: Status badge
  - Bottom-left: 1–2 muted metadata values (`text-xs text-muted-foreground`)
  - Bottom-right: INR amount or quantity (`tabular-nums font-medium`)

## Required UI States
Every data-driven screen must implement:
- **Loading:** Layout-matched skeleton placeholders (avoid generic centered spinners for full pages).
- **Empty:** Concise message explaining why it is empty + a direct next action (e.g., "Add item" or "Clear filters").
- **Error & network failure:** Plain-language error message with a working retry button.
- **Submitting / disabled:** Clear pending state on buttons and locked inputs to prevent duplicate requests.
- **Success:** Brief toast feedback for mutations.
- **Permission denied:** Clear restricted-access state with a safe link back.

## Accessibility & Responsive Rules
- Target **WCAG 2.2 AA**: semantic HTML, explicit `<label>` associations, keyboard navigation, visible focus rings, and sufficient contrast.
- Never communicate status with color alone; pair color with text labels or icons.
- Respect `prefers-reduced-motion`.
- Verify zero horizontal overflow and usable dialogs/forms at: `360px`, `390px`, `768px`, `1024px`, and `1440px`.

## Visual Review Checklist (Before Finishing)
Verify rendered screens at `390px` and `1440px`:
1. The primary action is immediately obvious within 2 seconds.
2. Zero "box-in-box" double borders or awkward empty whitespace gaps.
3. All INR amounts and quantities are right-aligned with `tabular-nums`.
4. Long product, chef, or customer names truncate cleanly without breaking layout.
5. On `390px`, driver controls sit comfortably in the bottom thumb zone with zero horizontal overflow.