# ShiftPay design system

The dark, lime-accented dashboard style is the **foundation of the product**.
Every screen, including Phase 2 (organization and employee management), is
built from these rules and components. Do not introduce a second visual
language.

## Principles

- **Dark-first.** Near-black canvas, slightly lifted cards, hairline borders.
- **One accent.** Lime (`--primary`) marks the primary action and the active
  item. Do not add other accent colours for decoration.
- **Semantic colour only for status.** Green (success), amber (warning), blue
  (info) and red (destructive) carry meaning, never decoration.
- **Numbers first.** Summaries use large tabular figures (`StatCard`).
- **Rounded, calm surfaces.** Cards `rounded-2xl`, pills `rounded-full`,
  controls `rounded-lg`.

## Tokens

Colours, radius and sidebar colours are defined once in
`src/app/globals.css` (`:root` block) and consumed through Tailwind utilities
such as `bg-card`, `text-muted-foreground`, `border`, `bg-success/12`.
**Never hard-code colours in components.**

## Shared components (`src/components/shared`)

| Component                                                  | Use for                                                                  |
| ---------------------------------------------------------- | ------------------------------------------------------------------------ |
| `StatCard`                                                 | Summary tiles: a caption, a large figure and an optional hint or action. |
| `StatusBadge`                                              | Lifecycle status pills with icons (ACTIVE, INVITED, SUSPENDED, ...).     |
| `SegmentedControl`                                         | Pill filter tabs (e.g. All / Active / Archived). Options are links.      |
| `EmptyState`, `ErrorState`, `LoadingState`, `AccessDenied` | Standard empty, error, loading and permission screens.                   |

## Layout

- Sidebar (`components/navigation/sidebar.tsx`): brand, search with `/`
  shortcut, grouped navigation, optional footer.
- Top bar (`components/navigation/top-nav.tsx`): workspace context on the
  left, actions and user menu on the right.
- Pages use `PageContainer` and `PageHeader` (breadcrumbs, title, actions).
- Tables sit in an `overflow-hidden rounded-2xl border bg-card` panel.

## Rules for new screens

1. Start from `PageHeader` and place summary `StatCard`s above the table.
2. Filters use `SegmentedControl` for status and a search field in the
   sidebar-style input for free text.
3. Every status shown uses `StatusBadge`; do not write ad-hoc status colours.
4. Money and counts use `tabular-nums`.
5. Check light and dark rendering only if the screen must be printable; the
   product is dark.

## Reference

The look is modelled on a modern fintech transactions dashboard (dark canvas,
lime accent, pill statuses, segmented filters). No third-party branding or
assets are used.
