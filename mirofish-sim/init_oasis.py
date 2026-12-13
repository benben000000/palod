import os
import sqlite3

SIM_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(SIM_DIR, "oasis_palod.db")
ROUNDS_DIR = os.path.join(SIM_DIR, "rounds")

KG_NODES = [
    # Palod Product Nodes
    ("palod_platform", "Palod Platform", "product", 10, "Prepaid pa-load AI back-office for PH MSMEs (₱50/24h · 60 credits, GCash/Maya/QR Ph)."),
    ("palod_resibo", "Resibo Bookkeeping Agent", "product", 10, "11-category doc checklist -> 1-click OCR/CSV -> balanced double-entry + 8-sheet XLSX + 3-page PDF."),
    ("palod_sweldo", "Sweldo Payroll Agent", "product", 9, "Handwritten DTR logbook -> overnight shifts, SSS/PhilHealth/Pag-IBIG, MWE tax exemption, 2-up A4 payslips."),
    ("palod_benta", "Benta Marketing Agent", "product", 7, "Product photo -> 7-day Taglish/EN posts, hooks & 30-day Akinse/Katapusan payday promo calendar."),
    ("palod_sachet_24h", "24h Expiry Sachet", "pricing", 8, "Telco-style ₱50 for 24h validity; zero auto-debit but unused credits expire at 24:00:00."),
    ("palod_0credit_export", "0-Credit Edit & Free Export", "moat", 9, "Inline edits and .CSV/.XLSX/.PDF downloads remain free forever even after 24h expiry."),
    ("palod_rollforward", "Profile Rollforward", "moat", 9, "Persists cumulative YTD sales, Cash/Bank/E-Wallet, AR/AP & opening balances across periods."),
    ("palod_ra11976", "RA 11976 Invoice Checker", "compliance", 8, "Flags old Official Receipts disallowed for Input VAT under Ease of Paying Taxes Act."),
    ("palod_3m_cliff", "₱3M VAT Cliff Tracker", "compliance", 8, "Alerts 8% / 3% Non-VAT sellers nearing ₱3,000,000 gross sales mandatory VAT threshold."),
    ("palod_csv_cap", "1,000-Row CSV / 30-File Cap", "friction", 7, "Current batch limit blocks high-volume Shopee Mall / Lazada distributors (>1,000 rows)."),
    ("palod_auto_refund", "Auto Partial Credit Refund", "trust", 8, "Unreadable/blurry receipts automatically trigger complete_partial_job refund."),

    # PH Competitors & Incumbents
    ("comp_peddlr", "Peddlr PH (Free POS)", "competitor", 9, "100% free mobile POS, offline inventory & utang/lista app monetizing e-load commissions."),
    ("comp_lista", "Lista PH (Free Ledger)", "competitor", 9, "Free cash-in/cash-out ledger & CIBI credit score app favored by micro sari-sari stores."),
    ("comp_taxumo", "Taxumo (₱2,499-₱6,995/yr)", "competitor", 8, "Established PH web app that actually files & pays BIR 1701Q/2551Q/2550Q returns online."),
    ("comp_juantax", "JuanTax / Juan Accounting", "competitor", 7, "Full CAS-aligned cloud accounting & tax filing platform (Free tier + ~₱2,000/mo growth)."),
    ("comp_chatgpt", "Free ChatGPT / Gemini Chat", "competitor", 8, "Free DIY OCR & copywriting alternative; hallucinates centavo math & debit-credit Trial Balances."),
    ("comp_sidewalk_bk", "Munisipyo Sidewalk Bookkeeper", "competitor", 8, "Neighborhood RDO bookkeeper charging ₱500-₱1,500/quarter for manual BIR 1701Q/2551Q prep."),
    ("comp_excel", "Manual Excel / Logbook", "competitor", 7, "Notebook / Google Sheets DIY tracking; zero cash cost but breaks on overnight shifts & VAT."),
    ("comp_magic_data", "Smart Magic Data Benchmark", "benchmark", 8, "No-expiry prepaid telco benchmark shaping Filipino expectation against 24h expiry waste."),

    # Regulations & Market Reality
    ("reg_ra11976", "RA 11976 (EOPT Act)", "regulation", 9, "Eliminated ORs as primary VAT proof; unified Invoice required + Micro (<₱3M) concessions."),
    ("reg_rr15_2024", "BIR RR 15-2024", "regulation", 9, "Mandatory online seller BIR registration + 1% CWT withheld by Shopee/TikTok/Lazada."),
    ("reg_ra11967", "RA 11967 (Internet Transactions Act)", "regulation", 7, "Co-accountability on marketplaces forcing strict seller credential checks."),
    ("reg_gcash_2303", "GCash Business / TikTok COR", "regulation", 8, "Gatekeeps merchant QR & Seller Center behind BIR Form 2303 Certificate of Registration."),
    ("reg_train_vat", "TRAIN ₱3M VAT Cliff & 8% Option", "regulation", 8, "Breaching ₱3M gross forces 12% VAT registration; 8% flat applies on gross over ₱250k."),
    ("reg_bir_cas", "BIR Non-CAS Disclaimer Risk", "risk", 7, "Palod is not a BIR-accredited Computerized Accounting System (CAS) or Tax Agent signatory."),

    # Cultural & Operational Frictions / Catalysts
    ("fric_bir_paranoia", "BIR Tax-Mapping Paranoia", "friction", 9, "Deep MSME fear that uploading TIN/sales exposes them to BIR audit or RDO penalties."),
    ("fric_expiry_rage", "24h Unused Credit 'Sayang' Rage", "friction", 9, "Evening buyers losing leftover credits next night feel burned compared to no-expiry load."),
    ("fric_palengke_cash", "Palengke No-Receipt Cash", "friction", 8, "Wet-market, tricycle, & cash stall expenses have zero printed BIR Sales Invoices."),
    ("fric_thermal_fade", "Crumpled / Faded Thermal Ink", "friction", 7, "Puregold/Dali/courier thermal paper blurs inside shoeboxes."),
    ("fric_paymongo_floor", "PayMongo ₱10-₱15 Fee Floor Risk", "economics", 8, "Fixed gateway floor on ₱50 GCash compresses unit margins unless routed to QR Ph / bundle."),
    ("cat_akinse_katapusan", "Akinse & Katapusan Payday Rhythm", "catalyst", 9, "Bi-monthly 15th & 30th cash/payroll spikes create natural repeat pa-load cadence."),
    ("cat_sellertok", "Manila SellerTok / 180k FB Groups", "catalyst", 9, "'Sulit o Budol?' viral stress tests spread fast among Shopee/TikTok sellers."),
    ("cat_cpa_shoebox", "CPA Clean-Shoebox Referral Loop", "catalyst", 9, "CPAs & Munisipyo bookkeepers compress 4h receipt encoding into 20min using 8-sheet XLSX."),
    ("cat_rbl_underwriting", "RBL / Micro-Loan Creditworthiness", "catalyst", 7, "3+ periods of reconciled Profile Rollforward unlocks bank/fintech working capital."),

    # PH MSME Segments (DTI/PSA weighted)
    ("seg_sari_sari", "Sari-Sari & Micro-Retail (44%)", "segment", 9, "Price-sensitive cash micro-shops; heavy Peddlr/Lista & neighborhood bookkeeper users."),
    ("seg_online_sellers", "TikTok Shop / Shopee Sellers (24%)", "segment", 10, "Fastest adopters; squeezed by marketplace CSVs, RR 15-2024 1% CWT & ₱3M cliff."),
    ("seg_food_kitchen", "Carinderias & Cloud Kitchens (15%)", "segment", 8, "GrabFood/Foodpanda recon + overnight kitchen DTR payroll + wet-market cash gaps."),
    ("seg_hardware_trades", "Hardware, Auto & Trades (9%)", "segment", 7, "Carbon DRs, delivery helper DTRs, Percentage/CWT checks."),
    ("seg_clinics_salons", "VAT Clinics & Multi-Branch Salons (5%)", "segment", 8, "High ticket Input VAT risk (RA 11976) + multi-staff commission/OT payroll."),
    ("seg_cpa_bookkeepers", "CPAs & Munisipyo Bookkeepers (3%)", "segment", 9, "High-leverage hubs serving 15-80 MSME clients each."),
    ("seg_freelancers", "Upwork / Agency Freelancers", "segment", 6, "Already served cleanly by Taxumo 8% Plan unless handling team payroll."),
    ("seg_mall_distributors", "High-Volume Mall Distributors", "segment", 6, "Exceed 1,000 CSV rows/month; demand bulk SKU & multi-user access."),
]

KG_EDGES = [
    ("palod_platform", "palod_resibo", "contains", 1),
    ("palod_platform", "palod_sweldo", "contains", 1),
    ("palod_platform", "palod_benta", "contains", 1),
    ("palod_platform", "palod_sachet_24h", "monetizes_via", -1),
    ("palod_platform", "palod_0credit_export", "builds_trust_via", 1),
    ("palod_platform", "palod_rollforward", "retains_via", 1),
    ("palod_resibo", "palod_ra11976", "enforces", 1),
    ("palod_resibo", "palod_3m_cliff", "monitors", 1),
    ("palod_resibo", "palod_auto_refund", "mitigates_loss", 1),
    ("palod_resibo", "palod_csv_cap", "blocked_by", -1),
    ("palod_resibo", "comp_peddlr", "loses_cash_sari_sari_to", -1),
    ("palod_resibo", "comp_lista", "loses_simple_ledger_to", -1),
    ("palod_resibo", "comp_taxumo", "complements_filing_with", 0),
    ("palod_resibo", "comp_juantax", "lighter_than", 1),
    ("palod_resibo", "comp_chatgpt", "beats_math_accuracy_of", 1),
    ("palod_resibo", "comp_sidewalk_bk", "turns_into_channel", 1),
    ("palod_sachet_24h", "comp_magic_data", "suffers_comparison_to", -1),
    ("palod_sachet_24h", "fric_expiry_rage", "causes", -1),
    ("palod_sachet_24h", "fric_paymongo_floor", "compressed_by", -1),
    ("palod_sachet_24h", "cat_akinse_katapusan", "matches_cadence_of", 1),
    ("reg_ra11976", "palod_ra11976", "drives_demand_for", 1),
    ("reg_rr15_2024", "seg_online_sellers", "pressures", 1),
    ("reg_rr15_2024", "fric_bir_paranoia", "amplifies", -1),
    ("reg_train_vat", "palod_3m_cliff", "triggers_urgency_for", 1),
    ("reg_bir_cas", "palod_resibo", "limits_legal_claim_of", -1),
    ("fric_bir_paranoia", "seg_sari_sari", "blocks_signup_in", -1),
    ("fric_palengke_cash", "seg_food_kitchen", "creates_workarounds_in", -1),
    ("fric_thermal_fade", "palod_auto_refund", "resolved_by", 1),
    ("cat_sellertok", "seg_online_sellers", "accelerates", 1),
    ("cat_cpa_shoebox", "seg_cpa_bookkeepers", "activates", 1),
    ("seg_cpa_bookkeepers", "seg_clinics_salons", "refers", 1),
    ("seg_cpa_bookkeepers", "seg_hardware_trades", "refers", 1),
    ("palod_rollforward", "cat_rbl_underwriting", "unlocks_future_lending", 1),
    ("palod_sweldo", "seg_food_kitchen", "anchors_payday_in", 1),
    ("palod_sweldo", "seg_clinics_salons", "automates_payroll_for", 1),
    ("palod_sweldo", "cat_akinse_katapusan", "drives_repeat_on", 1),
    ("seg_freelancers", "comp_taxumo", "retained_by", -1),
    ("seg_mall_distributors", "palod_csv_cap", "churns_at", -1),
    ("comp_excel", "palod_sweldo", "breaks_overnight_vs", 1),
    ("reg_gcash_2303", "seg_online_sellers", "forces_formalization_of", 1),
]

AGENTS = [
    # Group A: Grassroots Retail & Informal Micro
    ("aling_nena", "Aling Nena", "A", "sari_sari_retail", "Bacoor, Cavite", "NON_VAT_8", 95000, "Peddlr Free POS + Notebook", 0.55, 7, "UNAWARE", 0.45),
    ("mang_boyet", "Mang Boyet", "A", "sari_sari_retail", "Divisoria, Manila", "UNREGISTERED_CASH", 140000, "Pocket Cash + Lista Free", 0.88, 6, "UNAWARE", 0.20),
    ("ate_marites", "Ate Marites", "A", "sari_sari_retail", "Pavia, Iloilo", "NON_VAT_8", 68000, "Paper Ledger + Magic Data", 0.65, 5, "UNAWARE", 0.40),
    ("kuya_toto", "Kuya Toto", "A", "services_contractors", "Matina, Davao", "NON_VAT_8", 115000, "Manual Cash Log (3 Mechanics)", 0.60, 6, "UNAWARE", 0.42),
    ("nanay_lorna", "Nanay Lorna", "A", "food_carinderia", "San Fernando, Pampanga", "NON_VAT_8", 82000, "Messenger Orders + GSheet", 0.50, 6, "UNAWARE", 0.48),

    # Group B: E-Commerce, Freelancers & Creators
    ("ate_bea", "Ate Bea", "B", "online_sellers", "Pasig, Metro Manila", "NON_VAT_8", 270000, "Shopee CSV + Messy Excel", 0.35, 8, "AWARE", 0.60),
    ("jomar", "Jomar", "B", "online_sellers", "Sampaloc, Manila", "NON_VAT_8", 85000, "Free ChatGPT + Canva", 0.72, 6, "UNAWARE", 0.35),
    ("clarisse", "Clarisse", "B", "online_sellers", "Binondo / QC", "VAT_12", 1450000, "JuanTax + External Acct", 0.68, 8, "UNAWARE", 0.38),
    ("coach_renz", "Coach Renz", "B", "services_contractors", "Baguio City", "NON_VAT_8", 190000, "Taxumo 8% Plan (₱2,499/yr)", 0.78, 7, "UNAWARE", 0.32),
    ("kuya_migs", "Migs", "B", "bookkeepers_kols", "Manila (180k FB Group)", "NON_VAT_8", 110000, "Creator Tool Reviewer", 0.58, 10, "AWARE", 0.52),

    # Group C: Payroll Employers & Brick-and-Mortar
    ("chef_marco", "Chef Marco", "C", "food_carinderia", "Quezon City", "NON_VAT_8", 320000, "Handwritten DTR + Excel", 0.42, 7, "AWARE", 0.55),
    ("dra_camille", "Dra. Camille", "C", "clinics_salons", "Makati City", "VAT_12", 680000, "₱5,000/mo Bookkeeper + Excel", 0.52, 8, "UNAWARE", 0.48),
    ("kuya_rodel", "Kuya Rodel", "C", "services_contractors", "Malolos, Bulacan", "NON_VAT_PERCENTAGE", 420000, "Carbon DRs + External Acct", 0.70, 8, "UNAWARE", 0.34),
    ("ms_tanya", "Ms. Tanya", "C", "clinics_salons", "Ortigas & Alabang", "VAT_12", 1100000, "Sprout / Payroll Spreadsheet", 0.64, 7, "UNAWARE", 0.40),
    ("engr_dennis", "Engr. Dennis", "C", "services_contractors", "Calamba, Laguna", "VAT_12", 790000, "Project Payroll + BIR 2307", 0.56, 7, "UNAWARE", 0.44),

    # Group D: Adversaries, Competitors & Churn Voices
    ("carlo_pos", "Carlo Reyes", "D", "bookkeepers_kols", "BGC, Taguig (Free POS PM)", "CORP_25", 0, "Peddlr / Lista Free POS Ecosystem", 0.92, 8, "SKEPTIC", 0.18),
    ("atty_taxwatch", "Atty. TaxWatch", "D", "bookkeepers_kols", "Makati (Tax/Privacy Blogger)", "VAT_12", 350000, "Strict BIR CAS & NPC Privacy", 0.86, 9, "SKEPTIC", 0.22),
    ("tito_bong", "Tito Bong", "D", "sari_sari_retail", "Caloocan (Vocal FB Commenter)", "NON_VAT_PERCENTAGE", 130000, "Notebook + Deep BIR Distrust", 0.94, 7, "SKEPTIC", 0.12),
    ("gem_diy", "Gem DIY", "D", "online_sellers", "Quezon City (AI Tutorial Creator)", "NON_VAT_8", 95000, "Free ChatGPT + GSheets Prompts", 0.84, 8, "SKEPTIC", 0.24),
    ("aling_rosa", "Aling Rosa", "D", "sari_sari_retail", "Pasay City (Churned Tester)", "NON_VAT_8", 105000, "GCash + Heavy Promo Hunter", 0.74, 7, "TRIAL_PENDING", 0.36),

    # Group E: Gatekeepers, Sidewalk CPAs & Fintech Capital
    ("kuya_jun_cpa", "Kuya Jun, CPA", "E", "bookkeepers_kols", "Cebu City (35 Clients)", "VAT_12", 140000, "Freelance CPA Practice (Excel + eBIR)", 0.66, 9, "UNAWARE", 0.36),
    ("ate_mildred", "Ate Mildred", "E", "bookkeepers_kols", "Caloocan RDO (58 Micro Clients)", "NON_VAT_8", 88000, "Munisipyo Bookkeeper (₱1,000/qtr)", 0.48, 8, "UNAWARE", 0.50),
    ("marco_fintech", "Marco Fintech", "E", "bookkeepers_kols", "Makati (PH Gateway PM)", "CORP_25", 0, "PayMongo / QR Ph Economics Analyst", 0.75, 7, "UNAWARE", 0.40),
    ("vc_patricia", "Patricia Lim", "E", "bookkeepers_kols", "Manila / Singapore VC", "CORP_25", 0, "Seed Fintech Portfolio Benchmark", 0.72, 10, "AWARE", 0.42),
    ("boom_lending", "Boom Lending", "E", "bookkeepers_kols", "BGC (MSME Working Capital)", "CORP_25", 0, "GScore / Cashflow Underwriting", 0.60, 8, "UNAWARE", 0.45),
]


def main() -> None:
    os.makedirs(ROUNDS_DIR, exist_ok=True)
    if os.path.exists(DB_PATH):
        os.remove(DB_PATH)

    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()

    cur.executescript(
        """
        PRAGMA journal_mode=WAL;

        CREATE TABLE kg_nodes (
          id TEXT PRIMARY KEY,
          label TEXT NOT NULL,
          category TEXT NOT NULL,
          weight INTEGER NOT NULL,
          summary TEXT NOT NULL
        );

        CREATE TABLE kg_edges (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          source TEXT NOT NULL REFERENCES kg_nodes(id),
          target TEXT NOT NULL REFERENCES kg_nodes(id),
          relation TEXT NOT NULL,
          polarity INTEGER NOT NULL
        );

        CREATE TABLE agents (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          group_code TEXT NOT NULL,
          segment TEXT NOT NULL,
          location TEXT NOT NULL,
          tax_regime TEXT NOT NULL,
          monthly_rev_php INTEGER NOT NULL,
          current_tool TEXT NOT NULL,
          skepticism_prior REAL NOT NULL,
          influence INTEGER NOT NULL,
          state TEXT NOT NULL,
          trust_score REAL NOT NULL
        );

        CREATE TABLE posts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          round_num INTEGER NOT NULL,
          agent_id TEXT NOT NULL REFERENCES agents(id),
          platform TEXT NOT NULL,
          action_type TEXT NOT NULL,
          reply_to_post_id INTEGER,
          content TEXT NOT NULL,
          upvotes INTEGER NOT NULL DEFAULT 0,
          downvotes INTEGER NOT NULL DEFAULT 0,
          sentiment REAL NOT NULL,
          virality_score REAL NOT NULL DEFAULT 0
        );

        CREATE TABLE agent_round_states (
          round_num INTEGER NOT NULL,
          agent_id TEXT NOT NULL REFERENCES agents(id),
          adoption_state TEXT NOT NULL,
          trust_score REAL NOT NULL,
          adopt_prob INTEGER NOT NULL,
          share_prob INTEGER NOT NULL,
          retention_prob INTEGER NOT NULL,
          internal_thought TEXT NOT NULL,
          PRIMARY KEY (round_num, agent_id)
        );

        CREATE TABLE pricing_votes (
          agent_id TEXT PRIMARY KEY REFERENCES agents(id),
          too_cheap_php INTEGER NOT NULL,
          bargain_php INTEGER NOT NULL,
          getting_expensive_php INTEGER NOT NULL,
          too_expensive_php INTEGER NOT NULL,
          preferred_model TEXT NOT NULL,
          max_monthly_spend_php INTEGER NOT NULL,
          rationale TEXT NOT NULL
        );

        CREATE TABLE simulation_summary (
          key TEXT PRIMARY KEY,
          json_value TEXT NOT NULL
        );
        """
    )

    cur.executemany(
        "INSERT INTO kg_nodes (id, label, category, weight, summary) VALUES (?, ?, ?, ?, ?)",
        KG_NODES,
    )
    cur.executemany(
        "INSERT INTO kg_edges (source, target, relation, polarity) VALUES (?, ?, ?, ?)",
        KG_EDGES,
    )
    cur.executemany(
        "INSERT INTO agents (id, name, group_code, segment, location, tax_regime, monthly_rev_php, current_tool, skepticism_prior, influence, state, trust_score) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        AGENTS,
    )

    conn.commit()
    n_nodes = cur.execute("SELECT COUNT(*) FROM kg_nodes").fetchone()[0]
    n_edges = cur.execute("SELECT COUNT(*) FROM kg_edges").fetchone()[0]
    n_agents = cur.execute("SELECT COUNT(*) FROM agents").fetchone()[0]
    conn.close()
    print(f"OASIS DB initialized: {DB_PATH} | KG: {n_nodes} nodes, {n_edges} edges | Agents: {n_agents}")


if __name__ == "__main__":
    main()
