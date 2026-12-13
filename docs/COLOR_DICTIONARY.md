# Palod Color Dictionary (`docs/COLOR_DICTIONARY.md`)

**Theme Origin:** *Sari-Sari Ballpen & Signboard* — inspired by **Panda ballpen cobalt ink**, **Cattleya columnar ledger paper** (cool bond sheets with soft blue horizontal ruling and a crisp pink-red left margin rule), and **sunny mango-yellow "PA-LOAD" store signboards**.

> [!IMPORTANT]
> **Anti-Clone Rule:** Warm beige/cream paper (`#F6F4EF`) + terracotta (`#C84B31`) is explicitly banned as a Claude AI palette clone. Generic neon SaaS (`teal-*`, `cyan-*`, `emerald-*`, `indigo-*`, `violet-*`, `purple-*`) is also banned.

---

## 1. Canonical Color Palette Tokens

| Token Name | Hex | RGB | Role & Surface Pairing | Contrast Rule (WCAG) |
| :--- | :--- | :--- | :--- | :--- |
| **`paper-canvas`** | `#F4F6F9` | `244, 246, 249` | App shell background (cool crisp paper) | Base surface |
| **`paper-sheet`** | `#FFFFFF` | `255, 255, 255` | Active ledger workbook, modals, folder tabs | Clean contrast vs `#F4F6F9` |
| **`paper-wash`** | `#EBF0F7` | `235, 240, 247` | Soft notebook header tint, secondary buttons | Paired with `#1D3557` |
| **`rule-blue`** | `#D5DFEC` | `213, 223, 236` | Card borders, columnar horizontal rules | Structural hairline |
| **`rule-input`** | `#C5D2E3` | `197, 210, 227` | Interactive input/outline button borders | Interactive signifier |
| **`rule-margin`** | `#EBC2C8` | `235, 194, 200` | Cattleya columnar left vertical margin accent | Subtle notebook cue only |
| **`ink-midnight`** | `#0F1D30` | `15, 29, 48` | Primary headings, body text, table numbers | `16.4:1` on `#FFFFFF` (AAA) |
| **`ink-cobalt`** | `#1D3557` | `29, 53, 87` | Primary buttons, logo body, active folder ink | `11.8:1` on `#FFFFFF` (AAA) |
| **`ink-cobalt-hover`** | `#152843` | `21, 40, 67` | Primary button hover state | `14.1:1` on hover |
| **`ink-muted`** | `#52627A` | `82, 98, 122` | Secondary copy, timestamps, inactive tab ink | `5.8:1` on `#FFFFFF` (AA+) |
| **`stamp-mango`** | `#E5A00D` | `229, 160, 13` | `"Pa-Load ₱50"` triggers & logo load bar | **Always** pair with `#111E32` ink |
| **`stamp-mango-hover`** | `#CF8F08` | `207, 143, 8` | Mango button hover state | Paired with `#111E32` ink |
| **`stamp-mango-ink`** | `#111E32` | `17, 30, 50` | Text on `#E5A00D` (never white text on yellow!) | `9.8:1` on `#E5A00D` (AAA) |

---

## 2. Bookkeeper Ink, Highlighter & Audit Semantic Tokens

| Semantic State | Ink Hex | Surface / Rule Treatment | Usage |
| :--- | :--- | :--- | :--- |
| **`status-recorded`** | `#1D3557` | Transparent (unboxed) or `border-l-[3px] border-l-[#1D3557]` | Active load, `✓ Tallied`, `✓ Complete`, `Saved (0 Credits)`, Passbook Entries |
| **`status-highlighter`** | `#5C3D00` | `#FFF3B0` Stabilo highlight + `#E5A00D` bottom rule | `Check entry`, `Possible duplicate`, `60 credits · 24 hrs` promo stamp, `<2h` timer |
| **`status-correction`** | `#A61E2A` | `#FFF5F5` faint tint + `#A61E2A` border/underline | `VAT math off`, `Missing time-out`, expired load, `402/403/422` errors |
| **`status-neutral`** | `#52627A` | `#EBF0F7` wash or plain slate ink | Quiet ledger notes, zero-emphasis dates, neutral tags |

---

## 3. Strictly Banned Colors & Visual Anti-Patterns
1. **Never use warm beige + terracotta** (`#F6F4EF`, `#C84B31`, `#F1EDE4`) — reads as a generic AI chat clone.
2. **Never use white text on `#E5A00D` / `#FFF3B0`** — yellow requires `#111E32` / `#5C3D00` dark ink for readable contrast.
3. **Never use pastel green traffic-light fills or green coder monospace** (`#1B6547`, `#144D36`, `#E5F2EC`) — money (`₱`), credit balances (`60 cr`), and status checks use Midnight Ink (`#0F1D30`), Ballpen Cobalt (`#1D3557`), or quiet slate ink (`#52627A`).
4. **Never use neon SaaS hues** (`teal-*`, `cyan-*`, `emerald-*`, `indigo-*`, `violet-*`, `purple-*`) or glowing shadows (`shadow-md`, `shadow-lg`).
5. **Never use `[■ OK]` / `[■ Verified]` pip badges, `●` status dots, or boxed icon alert callouts** — use quiet unboxed ink for normal rows, Highlighter/Red-Pen marks for exceptions, and Stamped Passbook Margin Entries (`PASSBOOK ENTRY`, `HOLD`, `CORRECTION`) for notices.
