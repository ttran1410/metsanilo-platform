---
status: future
area: design
code:
  - src/app/[locale]
  - src/app/admin
  - src/lib/permissions.ts
last_verified: 2026-12-31
---

# Picker team

The agreed design for people who pick berries with the shop: they sign up in the shop, come on trips, and the shop checks and buys their berries. Approved by the owner on 30 December 2026. The list of pickers in the admin (#1185), the usual prices in Settings (#1188) and the page "Become a picker" with its form (#1186) are built: [pickers](../../product/pickers.md) says how they work. The rest is not built yet. The work is in #1182.

| File | Holds |
|---|---|
| [plan.md](plan.md) | What it does and why: decisions, who sees what, the form, quality and prices, side effects, rules to check, personal data, building order |
| [technical.md](technical.md) | Tables, page setting, permissions, API, safety |
| [screens.md](screens.md) | Every screen as a picture, phone and computer |
| [source.tar.xz](source.tar.xz) | The clickable prototype: unpack outside the repository with `tar -xf source.tar.xz -C <folder>` and open `picker-team/index.html`. "Go to a moment" jumps to any screen. `src.html` and `build.mjs` make it again, `runtest.mjs` tests it, `shots.mjs` takes the pictures |

## How to use it

1. Start from the GitHub issue.
2. Read [plan.md](plan.md), then the pictures of the screens you build.
3. Shop screens follow the look that is published. The pictures show Sato. Build the page, the private page and the link in every look, and in the shop before the redesign.
4. Admin screens follow [the admin rules](../admin-redesign/rules.md) and reuse the parts the admin already has.
5. If the picture and the code's rules disagree, the code wins.
6. If you build something differently on purpose, change the plan in the same pull request.

## The most important rules

- Litres cannot be saved before the quality check is ticked. The server refuses them too.
- A purchase keeps the price it was made with, whatever changes later.
- After somebody said yes, a lower price or another day, time or place asks them again and keeps their place.
- Pickers never see other pickers, customers or orders.
- Turning the page off hides only the page and the form. The team's private pages keep working.
- The page must not be turned on before the privacy notice has its part about pickers.

The people, phone numbers, places and prices are examples. The repository is public: never add a real picker, customer, order or price here.
