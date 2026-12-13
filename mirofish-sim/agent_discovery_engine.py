"""
MiroFish PH MSME Urgent-Agent Discovery Engine (`mirofish-sim/agent_discovery_engine.py`)
1. Reads `agent_discovery/cohort_votes.json` (25 OASIS personas x 12 candidates = 300 scores,
   25 debates + organic wildcards, and 5 UPL/RA 10173/BIR CAS guardrails).
2. Populates non-destructive SQLite tables in `oasis_palod.db`:
   - `agent_discovery_candidates`
   - `agent_discovery_votes`
   - `agent_discovery_debates`
3. Computes DTI/PSA segment-weighted composite indices, ChatGPT-defensibility vs speed/cost
   multipliers, and per-segment winner heatmaps.
4. Runs a 10,000-MSME x 90-Day Stochastic Impulse-Buy & Portfolio Monte Carlo Simulation
   (`seed=20261203`) comparing 4 Palod Desk Lineups (A, B, C, D) on Day-1 Impulse Conversion,
   `NegosyoAllDesks` Bundle Attach Rate, 90-Day Active Payers, and Net Contribution Margin (₱).
5. Persists `agent_discovery/agent_discovery_summary.json` and SQLite `simulation_summary`.
"""

import json
import os
import random
import sqlite3
import statistics
from typing import Any, Dict, List

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "oasis_palod.db")
DISCOVERY_DIR = os.path.join(BASE_DIR, "agent_discovery")
VOTES_PATH = os.path.join(DISCOVERY_DIR, "cohort_votes.json")
OUT_SUMMARY_PATH = os.path.join(DISCOVERY_DIR, "agent_discovery_summary.json")

# DTI/PSA Philippine MSME & Ecosystem segment shares
SEGMENT_WEIGHTS: Dict[str, float] = {
    "sari_sari_retail": 0.44,
    "online_sellers": 0.24,
    "food_carinderia": 0.15,
    "services_contractors": 0.09,
    "clinics_salons": 0.05,
    "bookkeepers_kols": 0.03,
}

DEFAULT_WEIGHTS: Dict[str, float] = {
    "urgency_score": 0.25,
    "hire_cost_score": 0.20,
    "complexity_moat_score": 0.20,
    "universal_need_score": 0.20,
    "impulse_speed_score": 0.15,
}


def percentile(sorted_vals: List[float], p: float) -> float:
    if not sorted_vals:
        return 0.0
    idx = (len(sorted_vals) - 1) * p
    lo = int(idx)
    hi = min(lo + 1, len(sorted_vals) - 1)
    frac = idx - lo
    return sorted_vals[lo] * (1.0 - frac) + sorted_vals[hi] * frac


def compute_vote_composite(v: Dict[str, Any], weights: Dict[str, float]) -> float:
    return (
        v["urgency_score"] * weights["urgency_score"]
        + v["hire_cost_score"] * weights["hire_cost_score"]
        + v["complexity_moat_score"] * weights["complexity_moat_score"]
        + v["universal_need_score"] * weights["universal_need_score"]
        + v["impulse_speed_score"] * weights["impulse_speed_score"]
    )


def ensure_tables(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS agent_discovery_candidates (
            candidate_code TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            tagline TEXT NOT NULL,
            category TEXT NOT NULL,
            replaces_role TEXT NOT NULL,
            human_cost_php_min INTEGER NOT NULL,
            human_cost_php_max INTEGER NOT NULL,
            human_turnaround_hours REAL NOT NULL,
            palod_turnaround_sec INTEGER NOT NULL,
            recommended_sachet_php INTEGER NOT NULL,
            recommended_bundle_php INTEGER NOT NULL,
            chatgpt_defensibility_pct INTEGER NOT NULL,
            upl_risk_level TEXT NOT NULL,
            upl_compliance_guardrail TEXT NOT NULL,
            three_action_cards_json TEXT NOT NULL,
            unweighted_index REAL NOT NULL,
            dti_weighted_index REAL NOT NULL,
            impulse_buy_rate_pct REAL NOT NULL,
            mean_wtp_php REAL NOT NULL,
            speed_multiplier REAL NOT NULL,
            human_cost_savings_x REAL NOT NULL,
            rank_order INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS agent_discovery_votes (
            agent_id TEXT NOT NULL REFERENCES agents(id),
            candidate_code TEXT NOT NULL REFERENCES agent_discovery_candidates(candidate_code),
            urgency_score INTEGER NOT NULL,
            hire_cost_score INTEGER NOT NULL,
            complexity_moat_score INTEGER NOT NULL,
            universal_need_score INTEGER NOT NULL,
            impulse_speed_score INTEGER NOT NULL,
            composite_score REAL NOT NULL,
            instant_wtp_php INTEGER NOT NULL,
            would_impulse_buy INTEGER NOT NULL,
            rationale TEXT NOT NULL,
            PRIMARY KEY (agent_id, candidate_code)
        );

        CREATE TABLE IF NOT EXISTS agent_discovery_debates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            agent_id TEXT NOT NULL REFERENCES agents(id),
            stance TEXT NOT NULL,
            target_candidate TEXT NOT NULL,
            quote TEXT NOT NULL,
            wildcard_suggestion TEXT NOT NULL,
            top3_impulse_json TEXT NOT NULL,
            bundle_wtp_php INTEGER NOT NULL,
            chatgpt_kill_note TEXT NOT NULL
        );
        """
    )


def run_lineup_monte_carlo(
    candidate_map: Dict[str, Dict[str, Any]],
    votes_by_agent_cand: Dict[tuple, Dict[str, Any]],
    agents_meta: Dict[str, Dict[str, Any]],
    n_msmes: int = 10000,
) -> Dict[str, Any]:
    """
    Simulate 10,000 PH MSMEs over 90 days across 4 Lineup Architectures:
    - Lineup A: Current Baseline (Resibo + Sweldo v1 + Benta v1)
    - Lineup B: Cosmetic Upgrade (Resibo + Sweldo Pro + Benta 2.0 Ad Copy)
    - Lineup C: 3-Desk Compliance & Cash Fortress (Resibo/BIR Shield + Sweldo Pro + Singil & Kontrata)
    - Lineup D: 4-Desk PH Negosyo OS (Resibo/BIR + Sweldo/DOLE HR Pro + Singil & Kontrata + Presyo Margin Guard)
    """
    rng = random.Random(20261203)

    # Group personas by DTI segment for empirical calibration
    personas_by_seg: Dict[str, List[str]] = {seg: [] for seg in SEGMENT_WEIGHTS}
    for aid, meta in agents_meta.items():
        seg = meta["segment"]
        if seg in personas_by_seg:
            personas_by_seg[seg].append(aid)

    lineup_defs = [
        {
            "code": "LINEUP_A_BASELINE",
            "name": "Lineup A · Current Baseline (Resibo + Sweldo v1 + Benta v1)",
            "desks": ["Resibo", "CTRL_SWELDO_V1", "CTRL_BENTA_V1"],
            "eval_codes": ["CTRL_SWELDO_V1", "CTRL_BENTA_V1"],
            "ticket_php": 79.0,
            "bundle_code": "NegosyoAllDesks199_7d",
            "base_impulse_mult": 0.62,
            "all_desks_attach_base": 0.14,
            "b2b_multiplier_base": 0.18,
            "cogs_pct": 0.17,
            "mdr_pct": 0.032,  # mixed GCash floor + QR Ph
        },
        {
            "code": "LINEUP_B_COSMETIC",
            "name": "Lineup B · Cosmetic Upgrade (Resibo + Sweldo Pro + Benta 2.0 Ads)",
            "desks": ["Resibo", "AGT_TAO_DOLE_HR", "AGT_BENTA_ADS_V2"],
            "eval_codes": ["AGT_TAO_DOLE_HR", "AGT_BENTA_ADS_V2"],
            "ticket_php": 99.0,
            "bundle_code": "NegosyoAllDesks199_7d",
            "base_impulse_mult": 0.80,
            "all_desks_attach_base": 0.24,
            "b2b_multiplier_base": 0.28,
            "cogs_pct": 0.15,
            "mdr_pct": 0.022,
        },
        {
            "code": "LINEUP_C_FORTRESS_3DESK",
            "name": "Lineup C · 3-Desk Compliance Fortress (Resibo/BIR + Sweldo HR Pro + Singil & Kontrata)",
            "desks": ["Resibo + AGT_BIR_LOA_SHIELD", "AGT_TAO_DOLE_HR", "AGT_SINGIL_UTANG + AGT_KONTRATA_LEGAL"],
            "eval_codes": ["AGT_BIR_LOA_SHIELD", "AGT_TAO_DOLE_HR", "AGT_SINGIL_UTANG", "AGT_KONTRATA_LEGAL"],
            "ticket_php": 149.0,
            "bundle_code": "NegosyoAllDesks199_7d",
            "base_impulse_mult": 1.04,
            "all_desks_attach_base": 0.44,
            "b2b_multiplier_base": 0.52,
            "cogs_pct": 0.14,
            "mdr_pct": 0.012,  # QR Ph dominant
        },
        {
            "code": "LINEUP_D_NEGOSYO_OS_4DESK",
            "name": "Lineup D · 4-Desk PH Negosyo OS (+ Presyo Margin Guard replacing Benta v1)",
            "desks": [
                "Resibo & BIR Shield",
                "Sweldo & DOLE HR Pro",
                "Singil & Kontrata Legal",
                "Presyo True-Margin Guard (+ Permiso Q1)",
            ],
            "eval_codes": ["AGT_BIR_LOA_SHIELD", "AGT_TAO_DOLE_HR", "AGT_SINGIL_UTANG", "AGT_KONTRATA_LEGAL", "AGT_PRESYO_COSTING"],
            "ticket_php": 149.0,
            "bundle_code": "NegosyoAllDesks199_7d",
            "base_impulse_mult": 1.16,
            "all_desks_attach_base": 0.56,
            "b2b_multiplier_base": 0.62,
            "cogs_pct": 0.135,
            "mdr_pct": 0.011,
        },
    ]

    # Sample synthetic MSME cohort once so all 4 lineups face the exact same 10,000 PH MSMEs (paired comparison)
    seg_names = list(SEGMENT_WEIGHTS.keys())
    seg_probs = list(SEGMENT_WEIGHTS.values())
    sampled_msmes = []
    for _ in range(n_msmes):
        seg = rng.choices(seg_names, weights=seg_probs, k=1)[0]
        template_aid = rng.choice(personas_by_seg[seg])
        agent_meta = agents_meta[template_aid]
        noise = rng.gauss(1.0, 0.14)
        noise = max(0.55, min(1.55, noise))
        sampled_msmes.append((seg, template_aid, agent_meta, noise))

    results: List[Dict[str, Any]] = []
    # Run 250 batch resamples of 400-store tranches? Even better: bootstrap 200 simulated launches OR run all 10,000 stores directly
    # and report exact 10,000-MSME per-store revenue distribution + 200 bootstrap campaign totals of 5,000-MSME scale!
    for ldef in lineup_defs:
        store_revs_90d: List[float] = []
        store_nets_90d: List[float] = []
        impulse_conversions = 0
        all_desks_buyers = 0
        b2b_pack_buyers = 0
        repeat_events_total = 0

        for seg, template_aid, agent_meta, noise in sampled_msmes:
            # Best candidate score among lineup desks for this persona (excluding already-built Resibo baseline)
            cand_scores = []
            max_wtp = 0.0
            for ccode in ldef["eval_codes"]:
                v = votes_by_agent_cand[(template_aid, ccode)]
                cand_scores.append(v["composite_score"])
                if v["instant_wtp_php"] > max_wtp:
                    max_wtp = float(v["instant_wtp_php"])

            best_score = max(cand_scores)
            mean_score = sum(cand_scores) / len(cand_scores)
            # Resibo gives a strong floor (baseline), additional desks lift conversion & frequency
            skepticism = agent_meta["skepticism_prior"]

            # Day-1 impulse probability (when landing on dashboard & seeing the desk solve acute pain in 60s)
            raw_impulse_p = (
                (0.28 + 0.52 * (best_score / 100.0))
                * ldef["base_impulse_mult"]
                * (1.0 - 0.38 * skepticism)
                * noise
            )
            # Informal unregistered stall dampener on pure tax/HR lineups unless Singil/Presyo present
            if agent_meta["tax_regime"] == "UNREGISTERED_CASH" and "AGT_PRESYO_COSTING" not in ldef["eval_codes"]:
                raw_impulse_p *= 0.65

            impulse_p = max(0.06, min(0.92, raw_impulse_p))
            converted_d1 = rng.random() < impulse_p
            if converted_d1:
                impulse_conversions += 1

            # Active over 90 days (Resibo organic entry + desk impulse pulls in broader base)
            d90_active_p = min(0.94, impulse_p * 1.18 + (0.12 if seg != "sari_sari_retail" else 0.08))
            is_active = converted_d1 or (rng.random() < d90_active_p)
            if not is_active:
                store_revs_90d.append(0.0)
                store_nets_90d.append(0.0)
                continue

            # Does user upgrade to NegosyoAllDesks199_7d bundle or Practitioner 399/1499 pack?
            is_b2b_hub = seg == "bookkeepers_kols"
            attach_p = ldef["all_desks_attach_base"] * (0.65 + 0.6 * (mean_score / 100.0)) * noise
            attach_p = max(0.05, min(0.88, attach_p))
            bought_all_desks = rng.random() < attach_p
            if bought_all_desks:
                all_desks_buyers += 1

            bought_b2b_pack = False
            if is_b2b_hub or (seg in ("clinics_salons", "online_sellers", "services_contractors") and agent_meta["monthly_rev_php"] >= 500000):
                b2b_p = ldef["b2b_multiplier_base"] * (best_score / 100.0)
                bought_b2b_pack = rng.random() < b2b_p
                if bought_b2b_pack:
                    b2b_pack_buyers += 1

            # 90-day purchase cycles (payslips 2x/mo, collections ad-hoc, margin checks monthly, Resibo monthly/qtr)
            if bought_b2b_pack:
                cycle_ticket = 1499.0 if is_b2b_hub else 399.0
                cycles = rng.choice([2, 3, 3])
            elif bought_all_desks:
                cycle_ticket = 199.0
                cycles = 2 + (1 if rng.random() < 0.72 else 0) + (1 if rng.random() < 0.48 else 0) + (1 if ldef["code"] == "LINEUP_D_NEGOSYO_OS_4DESK" and rng.random() < 0.45 else 0)
            else:
                # Single-desk sachet user
                eff_wtp = max(49.0, min(149.0, max_wtp if max_wtp > 0 else ldef["ticket_php"]))
                cycle_ticket = eff_wtp
                cycles = 1 + (1 if rng.random() < (0.35 + 0.25 * ldef["base_impulse_mult"]) else 0) + (1 if rng.random() < 0.25 else 0)

            repeat_events_total += cycles
            gross_90d = cycle_ticket * cycles
            net_90d = gross_90d * (1.0 - ldef["cogs_pct"] - ldef["mdr_pct"])
            store_revs_90d.append(gross_90d)
            store_nets_90d.append(net_90d)

        # Bootstrap 200 x 10,000-MSME cohort campaigns for confidence intervals (P10/Mean/P90)
        cohort_totals = []
        cohort_nets = []
        for _ in range(250):
            sample_idx = [rng.randrange(n_msmes) for _ in range(2000)]
            scale = n_msmes / 2000.0
            cohort_totals.append(sum(store_revs_90d[i] for i in sample_idx) * scale)
            cohort_nets.append(sum(store_nets_90d[i] for i in sample_idx) * scale)
        cohort_totals.sort()
        cohort_nets.sort()

        active_count = sum(1 for r in store_revs_90d if r > 0)
        arpu_active = sum(store_revs_90d) / max(1, active_count)

        results.append(
            {
                "lineup_code": ldef["code"],
                "name": ldef["name"],
                "desks": ldef["desks"],
                "day1_impulse_conv_pct": round((impulse_conversions / n_msmes) * 100, 1),
                "d90_active_buyers": active_count,
                "d90_active_pct": round((active_count / n_msmes) * 100, 1),
                "all_desks_attach_pct": round((all_desks_buyers / max(1, active_count)) * 100, 1),
                "b2b_pack_buyers": b2b_pack_buyers,
                "avg_cycles_per_active_90d": round(repeat_events_total / max(1, active_count), 2),
                "arpu_90d_active_php": round(arpu_active, 2),
                "gross_rev_90d_php": {
                    "mean": round(statistics.mean(cohort_totals), 0),
                    "p10": round(percentile(cohort_totals, 0.10), 0),
                    "p90": round(percentile(cohort_totals, 0.90), 0),
                },
                "net_margin_90d_php": {
                    "mean": round(statistics.mean(cohort_nets), 0),
                    "p10": round(percentile(cohort_nets, 0.10), 0),
                    "p90": round(percentile(cohort_nets, 0.90), 0),
                },
                "net_margin_pct": round((sum(store_nets_90d) / max(1.0, sum(store_revs_90d))) * 100, 1),
            }
        )

    base_net = results[0]["net_margin_90d_php"]["mean"]
    for item in results:
        item["net_lift_vs_baseline_x"] = round(item["net_margin_90d_php"]["mean"] / max(1.0, base_net), 2)

    return {
        "n_msmes_simulated": n_msmes,
        "horizon_days": 90,
        "segment_weights_pct": {k: round(v * 100, 1) for k, v in SEGMENT_WEIGHTS.items()},
        "lineups": results,
    }


def main() -> None:
    os.makedirs(DISCOVERY_DIR, exist_ok=True)
    with open(VOTES_PATH, "r", encoding="utf-8") as f:
        raw = json.load(f)

    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    ensure_tables(conn)

    # Load existing OASIS agents metadata
    agents_meta: Dict[str, Dict[str, Any]] = {}
    for row in conn.execute("SELECT * FROM agents").fetchall():
        agents_meta[row["id"]] = dict(row)

    # Verify persona coverage
    assert len(agents_meta) == 25, f"Expected 25 agents in DB, got {len(agents_meta)}"

    # Build segment weight per persona (splitting DTI segment weight evenly across personas in that segment)
    seg_counts: Dict[str, int] = {}
    for meta in agents_meta.values():
        seg_counts[meta["segment"]] = seg_counts.get(meta["segment"], 0) + 1
    persona_weight: Dict[str, float] = {}
    for aid, meta in agents_meta.items():
        seg = meta["segment"]
        persona_weight[aid] = SEGMENT_WEIGHTS[seg] / seg_counts[seg]

    assert abs(sum(persona_weight.values()) - 1.0) < 1e-6, "Persona DTI weights must sum to 1.0"

    candidates = raw["candidates"]
    votes = raw["votes"]
    debates = raw["debates"]
    guardrails = raw.get("legal_guardrails", {})

    votes_by_cand: Dict[str, List[Dict[str, Any]]] = {c["candidate_code"]: [] for c in candidates}
    votes_by_agent_cand: Dict[tuple, Dict[str, Any]] = {}
    for v in votes:
        comp = compute_vote_composite(v, DEFAULT_WEIGHTS)
        v["composite_score"] = round(comp, 2)
        votes_by_cand[v["candidate_code"]].append(v)
        votes_by_agent_cand[(v["agent_id"], v["candidate_code"])] = v

    for ccode, vlist in votes_by_cand.items():
        assert len(vlist) == 25, f"Candidate {ccode} expected 25 votes, got {len(vlist)}"

    # Compute candidate summaries
    enriched_candidates: List[Dict[str, Any]] = []
    for cand in candidates:
        ccode = cand["candidate_code"]
        vlist = votes_by_cand[ccode]

        unweighted = statistics.mean(v["composite_score"] for v in vlist)
        dti_weighted = sum(v["composite_score"] * persona_weight[v["agent_id"]] for v in vlist)

        axis_means = {
            axis: round(statistics.mean(v[axis] for v in vlist), 1)
            for axis in DEFAULT_WEIGHTS.keys()
        }
        axis_dti = {
            axis: round(sum(v[axis] * persona_weight[v["agent_id"]] for v in vlist), 1)
            for axis in DEFAULT_WEIGHTS.keys()
        }

        seg_scores: Dict[str, float] = {}
        for seg in SEGMENT_WEIGHTS.keys():
            seg_votes = [v["composite_score"] for v in vlist if agents_meta[v["agent_id"]]["segment"] == seg]
            seg_scores[seg] = round(statistics.mean(seg_votes), 1) if seg_votes else 0.0

        impulse_cnt = sum(1 for v in vlist if v["would_impulse_buy"])
        impulse_pct = round((impulse_cnt / len(vlist)) * 100, 1)
        wtp_nonzero = [v["instant_wtp_php"] for v in vlist if v["instant_wtp_php"] > 0]
        mean_wtp = round(statistics.mean(wtp_nonzero), 1) if wtp_nonzero else 0.0

        speed_mult = round((cand["human_turnaround_hours"] * 3600.0) / cand["palod_turnaround_sec"], 0)
        human_mid = (cand["human_cost_php_min"] + cand["human_cost_php_max"]) / 2.0
        cost_savings_x = round(human_mid / max(1, cand["recommended_sachet_php"]), 1)

        # Blended priority score balances universal DTI market breadth + B2B/employer high-WTP depth
        blended_rank_score = round(0.55 * dti_weighted + 0.45 * unweighted, 2)

        g_info = guardrails.get(ccode, {})
        upl_text = g_info.get(
            "safe_positioning",
            "Deterministic calculator + structured schema working paper (no licensed signatory claim).",
        )

        enriched_candidates.append(
            {
                **cand,
                "upl_compliance_guardrail": upl_text,
                "guardrail_detail": g_info,
                "unweighted_index": round(unweighted, 2),
                "dti_weighted_index": round(dti_weighted, 2),
                "blended_priority_index": blended_rank_score,
                "axis_means": axis_means,
                "axis_dti": axis_dti,
                "segment_scores": seg_scores,
                "impulse_buy_rate_pct": impulse_pct,
                "impulse_buyers_count": impulse_cnt,
                "mean_wtp_php": mean_wtp,
                "speed_multiplier": speed_mult,
                "human_cost_savings_x": cost_savings_x,
            }
        )

    # Sort descending by blended_priority_index
    enriched_candidates.sort(key=lambda x: x["blended_priority_index"], reverse=True)
    for idx, c in enumerate(enriched_candidates, start=1):
        c["rank_order"] = idx

    # Persist into SQLite cleanly
    conn.execute("DELETE FROM agent_discovery_votes")
    conn.execute("DELETE FROM agent_discovery_debates")
    conn.execute("DELETE FROM agent_discovery_candidates")

    for c in enriched_candidates:
        conn.execute(
            """
            INSERT INTO agent_discovery_candidates (
                candidate_code, name, tagline, category, replaces_role,
                human_cost_php_min, human_cost_php_max, human_turnaround_hours,
                palod_turnaround_sec, recommended_sachet_php, recommended_bundle_php,
                chatgpt_defensibility_pct, upl_risk_level, upl_compliance_guardrail,
                three_action_cards_json, unweighted_index, dti_weighted_index,
                impulse_buy_rate_pct, mean_wtp_php, speed_multiplier,
                human_cost_savings_x, rank_order
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                c["candidate_code"],
                c["name"],
                c["tagline"],
                c["category"],
                c["replaces_role"],
                int(c["human_cost_php_min"]),
                int(c["human_cost_php_max"]),
                float(c["human_turnaround_hours"]),
                int(c["palod_turnaround_sec"]),
                int(c["recommended_sachet_php"]),
                int(c["recommended_bundle_php"]),
                int(c["chatgpt_defensibility_pct"]),
                c["upl_risk_level"],
                c["upl_compliance_guardrail"],
                json.dumps(c["three_action_cards"], ensure_ascii=False),
                c["unweighted_index"],
                c["dti_weighted_index"],
                c["impulse_buy_rate_pct"],
                c["mean_wtp_php"],
                c["speed_multiplier"],
                c["human_cost_savings_x"],
                c["rank_order"],
            ),
        )

    for v in votes:
        conn.execute(
            """
            INSERT INTO agent_discovery_votes (
                agent_id, candidate_code, urgency_score, hire_cost_score,
                complexity_moat_score, universal_need_score, impulse_speed_score,
                composite_score, instant_wtp_php, would_impulse_buy, rationale
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                v["agent_id"],
                v["candidate_code"],
                int(v["urgency_score"]),
                int(v["hire_cost_score"]),
                int(v["complexity_moat_score"]),
                int(v["universal_need_score"]),
                int(v["impulse_speed_score"]),
                float(v["composite_score"]),
                int(v["instant_wtp_php"]),
                1 if v["would_impulse_buy"] else 0,
                v["rationale"],
            ),
        )

    for d in debates:
        conn.execute(
            """
            INSERT INTO agent_discovery_debates (
                agent_id, stance, target_candidate, quote, wildcard_suggestion,
                top3_impulse_json, bundle_wtp_php, chatgpt_kill_note
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                d["agent_id"],
                d["stance"],
                d["target_candidate"],
                d["quote"],
                d["wildcard_suggestion"],
                json.dumps(d["top3_impulse"], ensure_ascii=False),
                int(d["bundle_wtp_php"]),
                d["chatgpt_kill_note"],
            ),
        )

    # Run 10,000-MSME Portfolio Lineup Monte Carlo
    monte_carlo = run_lineup_monte_carlo(
        {c["candidate_code"]: c for c in enriched_candidates},
        votes_by_agent_cand,
        agents_meta,
        n_msmes=10000,
    )

    summary_payload = {
        "meta": raw["tournament_meta"],
        "candidates": enriched_candidates,
        "monte_carlo_lineups": monte_carlo,
        "legal_guardrails": guardrails,
        "organic_wildcards": [
            {
                "agent_id": d["agent_id"],
                "agent_name": agents_meta[d["agent_id"]]["name"],
                "segment": agents_meta[d["agent_id"]]["segment"],
                "wildcard_suggestion": d["wildcard_suggestion"],
            }
            for d in debates
        ],
    }

    conn.execute(
        """
        INSERT INTO simulation_summary (key, json_value)
        VALUES ('agent_discovery_summary', ?)
        ON CONFLICT(key) DO UPDATE SET json_value = excluded.json_value
        """,
        (json.dumps(summary_payload, ensure_ascii=False),),
    )

    conn.commit()
    conn.close()

    with open(OUT_SUMMARY_PATH, "w", encoding="utf-8") as f:
        json.dump(summary_payload, f, indent=2, ensure_ascii=False)

    print("=== MIROFISH AGENT DISCOVERY LEADERBOARD (N=25 PERSONAS x 12 CANDIDATES) ===")
    for c in enriched_candidates:
        print(
            f"#{c['rank_order']:02d} {c['candidate_code']:<20} | Blend={c['blended_priority_index']:5.1f} "
            f"| DTI={c['dti_weighted_index']:5.1f} | Unwt={c['unweighted_index']:5.1f} "
            f"| Impulse={c['impulse_buy_rate_pct']:5.1f}% | ChatGPT_Moat={c['chatgpt_defensibility_pct']:2d}% "
            f"| Save={c['human_cost_savings_x']:5.1f}x | Speed={int(c['speed_multiplier'])}x"
        )
    print("\n=== 10,000-MSME x 90-DAY LINEUP MONTE CARLO ===")
    for lu in monte_carlo["lineups"]:
        print(
            f"{lu['lineup_code']:<26} | D1_Impulse={lu['day1_impulse_conv_pct']:4.1f}% "
            f"| D90_Active={lu['d90_active_buyers']:4d} | BundleAttach={lu['all_desks_attach_pct']:4.1f}% "
            f"| Net90d=₱{lu['net_margin_90d_php']['mean']:,.0f} ({lu['net_lift_vs_baseline_x']}x)"
        )


if __name__ == "__main__":
    main()
