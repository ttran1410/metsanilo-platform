---
status: future
area: design
code:
  - src/app/admin/theme
  - src/app/api/admin/storefront-theme
last_verified: 2026-12-30
---

# Choosing the look in the admin

Storefront has the tabs Look and theme, Brand and texts, Photos and History. Colours, buttons and messages follow the [admin rules](../../admin-redesign/rules.md); Photos stays as it is today (`/admin/media`).

| Screen | Phone | Computer |
|---|---|---|
| Today: what customers see now | [phone](screens/look-phone.webp) | [computer](screens/look-laptop.webp) |
| Trying another look; customers still see the old one | [phone](screens/look-not-published-phone.webp) | [computer](screens/look-not-published-laptop.webp) |
| A look with two themes | [phone](screens/look-two-themes-phone.webp) | [computer](screens/look-two-themes-laptop.webp) |
| Publish: one short question | [phone](screens/publish-phone.webp) | [computer](screens/publish-laptop.webp) |
| History: go back | [phone](screens/history-phone.webp) | [computer](screens/history-laptop.webp) |
| Brand and texts | [phone](screens/brand-phone.webp) | [computer](screens/brand-laptop.webp) |
| A text is missing | [phone](screens/brand-missing-phone.webp) | [computer](screens/brand-missing-laptop.webp) |
| Another area, not saved yet | [phone](screens/brand-area-phone.webp) | [computer](screens/brand-area-laptop.webp) |
| A form of the area is missing | [phone](screens/brand-area-missing-phone.webp) | [computer](screens/brand-area-missing-laptop.webp) |
| Own slogan, with the preview in English | [phone](screens/brand-slogan-phone.webp) | [computer](screens/brand-slogan-laptop.webp) |

- Choosing a look shows its default theme, or the last one tried. Only the look's own themes are offered; with one theme there is nothing to choose, so that part is not shown.
- A choice is a draft. The preview changes, and a line says what customers still see. Discard removes it.
- Publish asks once, then says what is live with Undo.
- A version in History is a look and a theme together. "The shop before the redesign" is always the last line, with Go back.
- Only looks that are finished are offered.
- Photos and History keep their addresses and permissions.
- Brand and texts is built like Settings: what it is on the left, its fields on the right, one save button in the header, on a phone at the bottom. Its pictures show the admin as it is built, with the menu; the other pictures leave the menu out.
- Under the area stand finished sentences in both languages, and they change while somebody types. The preview follows too. The season is only shown, with a link to Seasons.
- "Use the original text" is there only when a text was changed. An original text follows the area.
