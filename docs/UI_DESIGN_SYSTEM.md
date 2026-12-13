# UI Design System & Component Contracts (`docs/UI_DESIGN_SYSTEM.md`)

> **Mandatory Companions:** Read [COLOR_DICTIONARY.md](./COLOR_DICTIONARY.md) for exact tokens and [UI_DICTIONARY.md](./UI_DICTIONARY.md) for typography (`Bricolage Grotesque` + `DM Sans` + `IBM Plex Mono`), folder-tab/passbook metaphors, and hard UI bans.

---

## 1. Design Philosophy & Mobile-First Baseline
**Palod** (*"Pa-load!"*) pairs a **Philippine Tindahan Passbook** with a **Cattleya Columnar Workbook** across `375x812` mobile and `1280px+` desktop viewports:
- **Component Rule:** Strictly compose **`shadcn/ui`** primitives (`Button`, `Card`, `Badge`, `Dialog`, `Tabs`, `Table`, `Input`, `FileInput`, `Select`, `Progress`, `Alert`, `Switch`, `Label`) + **`@tanstack/react-table`** + **`<PalodLogo />`**. Never render raw unstyled HTML `<input>`, `<select>`, `<textarea>`, `<button>`, or `<table>` outside `src/components/ui/**`.
- **Touch & Overflow Rules:** Minimum **`44x44px`** hit target on all interactive controls. **Zero horizontal page overflow** (`overflow-x-hidden` at root). On `< 768px` mobile viewports, render **Stacked Cattleya Mobile Ledger Slips** (`100%`-width inputs, zero snipped columns); on `>= 768px`, render sticky-column `@tanstack/react-table` sheets.
- **Mobile Bottom-Sheet & Bounded Modals (`DialogContent`):** Anchor modals cleanly at the bottom on `< 640px` with `max-h-[calc(100dvh-1rem)] overflow-y-auto overscroll-contain` and safe-area bottom padding; center on `sm:` with `max-h-[calc(100dvh-2rem)]`.

---

## 2. Visual Tokens (Sari-Sari Ballpen & Signboard)
- **Surfaces:** Cool Paper Canvas (`#F4F6F9`), Bond Ledger Sheet (`#FFFFFF`), Soft Notebook Wash (`#EBF0F7`), Columnar Blue Rule (`#D5DFEC`), Cattleya Left Margin (`#EBC2C8`).
- **Inks:** Midnight Ink (`#0F1D30`), Panda Ballpen Cobalt (`#1D3557`), Muted Graphite (`#52627A`).
- **Load Stamp:** Sunny Mango (`#E5A00D`) with Dark Cobalt Ink (`#111E32` — never white text on yellow).
- **Semantic Marks:** Quiet unboxed slate ink (`✓ Tallied`, `✓ Complete`), Stabilo Yellow Highlighter Strip (`#FFF3B0` + `#E5A00D` bottom rule), Red Ballpen Audit Stamp (`#A61E2A`).

---

## 3. Core Components & The 6 Interactive States
1. **Sticky Passbook Header (`SachetHeaderBar`):** Title-Case `<PalodLogo />`, Folder-Divider Desk Tabs (`Resibo`, `Benta`, `Sweldo`), `DM Sans tabular-nums` Passbook Balance Stub (`LOAD 57 cr | 23:59:58`), and Sunny Mango `+ Pa-Load ₱50` button.
2. **Tindahan Passbook & Workbook Home (`/`):** Asymmetric 12-column desk (`7` cols open Cattleya workbook with `Resibo` / `Benta` / `Sweldo` folder tabs + `5` cols scalloped tear-off Prepaid Load Stubs).
3. **Mobile Batch Dropzone & Preview Strip:** Client JPEG compression (`<=2048px`, `0.82`), `.heic` rejection, `pdf-lib` encryption & page check, and `DM Sans tabular-nums` credit preview strip.
4. **6 Action Card States:** `Empty`, `Uploading/Compressing`, `Credit Preview Ready`, `Insufficient/Expired Gate` (PayMongo Load Slip modal keeping queued files), `Processing Progress` (clean cobalt bar), and `Dual-Mode Mobile Ledger Slips / Desktop Columnar Table + Action Dock (0 Credits)`.
5. **Stamped Passbook Margin Entries:** Left-bordered callouts (`PASSBOOK ENTRY`, `HOLD`, `CORRECTION`) with zero `●` dots and zero circle-check/warning SVG icons.
