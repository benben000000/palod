# Palod UI Dictionary & Design Theory Glossary (`docs/UI_DICTIONARY.md`)

**Palod** (*"Pa-load!"* — Filipino street-smart prepaid sachet load) has its own grounded personality: a **Philippine Tindahan Passbook & Columnar Workbook**. Every visual decision draws from physical **Cattleya columnar ledger sheets**, **Panda ballpen cobalt ink**, **yellow sari-sari PA-LOAD signboards**, and **tear-off prepaid load stubs**.

> **Color Reference:** All exact hex codes and contrast rules live in [COLOR_DICTIONARY.md](./COLOR_DICTIONARY.md).

---

## 1. Typography Personality Law (Bundled Local `.woff2` Fonts)
Never rely on fallback OS fonts (`Segoe UI`, `Arial`, `Consolas`). Palod bundles three distinct local font families via `@fontsource`:
1. **Display (`Bricolage Grotesque` — `font-display`):** Expressive, witty, human curves for Title-Case **`Palod`** branding, greetings (*"Kumusta..."*), and main section titles.
2. **UI & Prose (`DM Sans` — `font-sans`):** Clean, legible, friendly human proportions for form labels (always **Sentence case**, never shouting all-caps monospace), buttons, table headers, and Taglish helpers.
3. **Numeric Ledger & Serials (`DM Sans tabular-nums` vs `IBM Plex Mono`):**
   - **Money, Credits, Timers & Dates:** Set in `Bricolage Grotesque` or `DM Sans` with `tabular-nums` (clean open human zeros, never dotted programmer zeros) in Midnight Ink (`#0F1D30`) or Ballpen Cobalt (`#1D3557`). Never set prices or credit counts in green monospace.
   - **Serials Only (`.font-serial`):** Reserve `IBM Plex Mono` strictly for BIR TINs (`000-123-456-000`), OR/SI serial numbers, and short reference hashes (`#6ae628f4`).
4. **Human Dates & Categories (Zero Raw `snake_case`):** Never expose raw database enums (`needs_review`, `math_mismatch`, `duplicate_suspect`, `TRANSPORT_FUEL`) or bare ISO dates (`2026-11-30`) in UI tables. Always map enums to natural Philippine bookkeeper terms (`Check entry`, `VAT math off`, `Possible duplicate`, `Fuel & Delivery`) and format dates via `formatManilaShortDate()` (`Nov 30, 2026`).

---

## 2. Design Theories Governing Palod

1. **Cultural Specificity Over Generic Templates:** Reject generic 3-column SaaS pricing cards, fake brutalist `01 //` double-slash labels, `[■ OK]` / `[■ Verified]` pastel pip stickers, and `●` bullet status lines. Group the 3 desks (`Resibo`, `Benta`, `Sweldo`) as **physical folder-divider tabs** paired with a **tear-off Passbook Load Stub**.
2. **Tufte Data-Ink Ratio & Bookkeeper Marks:** Normal verified rows should be quiet — plain ballpen slate (`✓ Tallied`, `✓ Complete`) with **zero background box**. Reserve visual weight strictly for exceptions: a **Stabilo Yellow Highlighter Strip** (`bg-[#FFF3B0] border-b-2 border-[#E5A00D] text-[#5C3D00]`) for items to check, or a **Red Ballpen Audit Stamp** (`border border-[#A61E2A]/60 bg-[#FFF5F5] text-[#A61E2A]`) for math/punch errors.
3. **Gibson Affordances vs. Signifiers:** Only clickable controls (`Button`, `Input`, `Select`, folder tabs) carry enclosed interactive borders or solid fills. Read-only metadata uses plain typography.
4. **Fitts's Law (`375px` Mobile Thumb Ergonomics):** Every button, input, and switch maintains `min-h-[44px]`, crisp `5px` corners, and tactile `active:translate-y-[1px]` press feel.

---

## 3. Palod Component Dictionary

| Term | Exact Definition & Implementation |
| :--- | :--- |
| **Folder-Divider Tab** | Physical notebook tab (`rounded-t-[6px] border-x border-t border-[#D5DFEC]`) connecting into the active Cattleya workbook sheet (`Resibo`, `Benta`, `Sweldo`). |
| **Cattleya Workbook Sheet** | White ledger container (`bg-white border border-[#D5DFEC]`) accented by a crisp `#EBC2C8` left margin line (`border-l-[3px] border-l-[#EBC2C8]`) and soft `#EBF0F7` ruling. |
| **Tear-Off Load Stub** | Prepaid passbook card with dashed perforation (`border-dashed border-[#B7C6DA]`) displaying balances in Cobalt `tabular-nums` and `#E5A00D` **`Pa-Load ₱50`** triggers. |
| **Stamped Passbook Margin Entry** | Left-bordered ledger callout (`border border-[#D5DFEC] border-l-[3px] bg-white`) carrying a crisp uppercase margin stamp (`PASSBOOK ENTRY`, `HOLD`, `CORRECTION`) and natural `DM Sans` copy. Zero `●` dots, zero `#144D36` green text, zero circle icons. |
| **Highlighter Strip & Red-Pen Stamp** | Status marks for ledger exceptions only: Stabilo Yellow (`#FFF3B0` + `#E5A00D` underline) for warnings, Red Ballpen (`#A61E2A`) for math/punch blocks. Normal rows show quiet unboxed ink (`✓ Tallied` / `✓ Complete`). |
| **Double-Ruled Ledger Total** | Net take-home pay and final P&L sums underlined with `.ledger-double-rule` (`border-b-[3px] border-double border-[#1D3557]`) in Midnight Ink (`#0F1D30`). |
| **Passbook Balance Stub** | Single header button showing `LOAD 57 cr | 23:59:58` in `Bricolage Grotesque` + `DM Sans tabular-nums` (zero colored dot) opening the FIFO bucket ledger. |
| **Action Dock** | Sticky bottom export bar (`border border-[#1D3557] bg-white`) holding the `0-Credit Forever` guarantee and `.CSV`/`.XLSX`/`.PDF` downloads. |

---

## 4. Hard Bans (Automated Static Gate)
- **Zero** colored pip badges (`[■ OK]`, `[■ Verified]`) or `●` status dots (`rounded-full` pips).
- **Zero** green dotted-zero coding monospace (`#1B6547` / `#144D36` / `#E5F2EC` or `IBM Plex Mono`) on prices, credit balances, or dates.
- **Zero** raw database `snake_case` enums (`needs_review`, `math_mismatch`, `duplicate_suspect`) or robotic `"Completed cleanly"` messages in UI.
- **Zero** `//` double-slash prefixes (`01 //`, `DESK //`) or fake brutalist `01 / 02 / 03` card indices.
- **Zero** boxed icon alerts (`<CheckCircle2 />` / `<AlertTriangle />` inside status banners).
- **Zero** Claude beige/terracotta (`#F6F4EF`, `#C84B31`) or neon SaaS colors (`teal-*`, `cyan-*`, `emerald-*`, `indigo-*`, `violet-*`, `purple-*`).
- **Zero** `<Sparkles />` icons, emojis, glowing drop-shadows, or `rounded-full border` outlined pill badges.
