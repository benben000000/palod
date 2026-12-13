"""
MiroFish OASIS Quantitative Engine for Palod (PH MSME Sachet AI Platform)
Computes:
  1. 5-Round SQLite Trajectory Summary (R1-R5)
  2. Empirical Van Westendorp Price Sensitivity Meter (PSM: PMC, OPP, IPP, PME)
  3. GCash Fee-Floor vs QR Ph + Gemini Flash COGS Unit-Economics Price Sweep (₱29..₱299)
  4. 5,000-Node x 90-Day Network Monte Carlo (30 seeded trials) across 4 business models
  5. Live Counterfactual `compute_whatif()` function for `/api/whatif`
Persists results to `oasis_palod.db` (`simulation_summary`) and `analytics_summary.json`.
"""

import json
import math
import os
import random
import sqlite3
import statistics
from typing import Any, Dict, List, Tuple

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "oasis_palod.db")
OUT_JSON = os.path.join(BASE_DIR, "analytics_summary.json")


def load_db_data() -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]], List[Dict[str, Any]], List[Dict[str, Any]]]:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    agents = [dict(r) for r in conn.execute("SELECT * FROM agents ORDER BY rowid").fetchall()]
    states = [dict(r) for r in conn.execute("SELECT * FROM agent_round_states ORDER BY round_num, agent_id").fetchall()]
    votes = [dict(r) for r in conn.execute("SELECT * FROM pricing_votes ORDER BY rowid").fetchall()]
    posts = [dict(r) for r in conn.execute("SELECT * FROM posts ORDER BY round_num, id").fetchall()]
    conn.close()
    return agents, states, votes, posts


def compute_round_metrics(states: List[Dict[str, Any]], posts: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    by_round: Dict[int, List[Dict[str, Any]]] = {}
    for s in states:
        by_round.setdefault(int(s["round_num"]), []).append(s)

    posts_by_round: Dict[int, List[Dict[str, Any]]] = {}
    for p in posts:
        posts_by_round.setdefault(int(p["round_num"]), []).append(p)

    round_labels = {
        1: "Launch Day (₱50/24h Sachet)",
        2: "BIR FUD & ChatGPT Stress Test",
        3: "Q-End Crunch vs 24h Expiry Revolt",
        4: "Counter-Fixes (7d Rollover + QR Ph + Delete)",
        5: "Day-60 Equilibrium & Van Westendorp",
    }

    summary = []
    for r in sorted(by_round.keys()):
        rows = by_round[r]
        r_posts = posts_by_round.get(r, [])
        dist: Dict[str, int] = {}
        for x in rows:
            st = x["adoption_state"]
            dist[st] = dist.get(st, 0) + 1
        avg_trust = round(statistics.mean(float(x["trust_score"]) for x in rows), 3)
        avg_adopt = round(statistics.mean(float(x["adopt_prob"]) for x in rows), 1)
        avg_share = round(statistics.mean(float(x["share_prob"]) for x in rows), 1)
        avg_ret = round(statistics.mean(float(x["retention_prob"]) for x in rows), 1)
        avg_sent = round(statistics.mean(float(p["sentiment"]) for p in r_posts), 3) if r_posts else 0.0
        paying_ready = sum(1 for x in rows if x["adoption_state"] in ("ACTIVE", "HABITUAL"))
        summary.append(
            {
                "round": r,
                "label": round_labels.get(r, f"Round {r}"),
                "avg_trust": avg_trust,
                "avg_adopt_prob": avg_adopt,
                "avg_share_prob": avg_share,
                "avg_retention_prob": avg_ret,
                "avg_sentiment": avg_sent,
                "active_or_habitual_count": paying_ready,
                "post_count": len(r_posts),
                "state_counts": dist,
            }
        )
    return summary


def linear_crossing(xs: List[float], y1s: List[float], y2s: List[float]) -> float:
    """Find first crossing price where y1 crosses from >= y2 to <= y2 (or vice versa)."""
    for i in range(len(xs) - 1):
        d1 = y1s[i] - y2s[i]
        d2 = y1s[i + 1] - y2s[i + 1]
        if d1 == 0:
            return float(xs[i])
        if (d1 > 0 and d2 <= 0) or (d1 < 0 and d2 >= 0):
            denom = abs(d1) + abs(d2)
            frac = abs(d1) / denom if denom > 0 else 0.5
            return round(xs[i] + frac * (xs[i + 1] - xs[i]), 1)
    best_i = min(range(len(xs)), key=lambda idx: abs(y1s[idx] - y2s[idx]))
    return float(xs[best_i])


def compute_van_westendorp(votes: List[Dict[str, Any]]) -> Dict[str, Any]:
    non_zero = [v for v in votes if int(v["too_expensive_php"]) > 0]
    zero_rejectors = [v for v in votes if int(v["too_expensive_php"]) == 0]
    n = len(non_zero)

    prices = list(range(10, 560, 5))
    curves = []
    tc_vals = []
    nb_vals = []
    b_vals = []
    ge_vals = []
    ne_vals = []
    te_vals = []

    for p in prices:
        too_cheap = sum(1 for v in non_zero if p <= v["too_cheap_php"]) / n
        bargain = sum(1 for v in non_zero if p <= v["bargain_php"]) / n
        not_bargain = 1.0 - bargain
        getting_exp = sum(1 for v in non_zero if p >= v["getting_expensive_php"]) / n
        not_exp = 1.0 - getting_exp
        too_exp = sum(1 for v in non_zero if p >= v["too_expensive_php"]) / n

        tc_vals.append(too_cheap)
        nb_vals.append(not_bargain)
        b_vals.append(bargain)
        ge_vals.append(getting_exp)
        ne_vals.append(not_exp)
        te_vals.append(too_exp)

        curves.append(
            {
                "price_php": p,
                "too_cheap_pct": round(too_cheap * 100, 1),
                "not_bargain_pct": round(not_bargain * 100, 1),
                "bargain_pct": round(bargain * 100, 1),
                "getting_expensive_pct": round(getting_exp * 100, 1),
                "not_expensive_pct": round(not_exp * 100, 1),
                "too_expensive_pct": round(too_exp * 100, 1),
            }
        )

    pmc = linear_crossing(prices, tc_vals, nb_vals)
    ipp = linear_crossing(prices, b_vals, ge_vals)
    pme = linear_crossing(prices, ne_vals, te_vals)

    # Zero-rejection corridor where both too_cheap and too_expensive are 0%
    zero_rej_prices = [
        c["price_php"]
        for c in curves
        if c["too_cheap_pct"] == 0.0 and c["too_expensive_pct"] == 0.0
    ]
    if zero_rej_prices:
        opp = round((min(zero_rej_prices) + max(zero_rej_prices)) / 2.0, 1)
    else:
        opp = linear_crossing(prices, tc_vals, te_vals)

    model_counts: Dict[str, int] = {}
    for v in votes:
        m = v["preferred_model"]
        model_counts[m] = model_counts.get(m, 0) + 1

    spend_non_zero = [v["max_monthly_spend_php"] for v in non_zero if v["max_monthly_spend_php"] > 0]
    b2c_spends = [x for x in spend_non_zero if x <= 500]
    b2b_spends = [x for x in spend_non_zero if x > 500]

    return {
        "total_respondents": len(votes),
        "paying_evaluators_n": n,
        "structural_zero_wtp_n": len(zero_rejectors),
        "structural_zero_wtp_pct": round(len(zero_rejectors) / len(votes) * 100, 1),
        "structural_zero_agents": [v["agent_id"] for v in zero_rejectors],
        "pmc_php": pmc,
        "opp_php": opp,
        "opp_zero_rejection_band_php": [min(zero_rej_prices), max(zero_rej_prices)] if zero_rej_prices else [opp, opp],
        "ipp_php": ipp,
        "pme_php": pme,
        "acceptable_range_php": [pmc, pme],
        "preferred_model_votes": model_counts,
        "median_b2c_max_monthly_php": statistics.median(b2c_spends) if b2c_spends else 0,
        "median_b2b_max_monthly_php": statistics.median(b2b_spends) if b2b_spends else 0,
        "curves": curves,
    }


def gateway_fee_php(price: float, rail: str) -> float:
    if rail == "gcash_floor":
        return max(15.0, 0.025 * price)
    if rail == "qrph_only":
        return max(1.0, 0.010 * price)
    # Realistic PH checkout mix: 80% QR Ph + 20% GCash/Maya fallback
    return 0.80 * max(1.0, 0.010 * price) + 0.20 * max(15.0, 0.025 * price)


def compute_price_sweep(votes: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Evaluate conversion, gross revenue, payment fee drag, AI COGS, and net contribution across candidate sachet prices."""
    non_zero = [v for v in votes if int(v["too_expensive_php"]) > 0]
    total_agents = len(votes)
    ai_cogs_per_batch = 4.80  # ~35 Gemini Flash scans + PDF/XLSX storage + infra overhead

    candidate_prices = [29, 39, 49, 50, 59, 69, 75, 79, 89, 99, 119, 129, 149, 179, 199, 249, 299]
    sweep = []
    for p in candidate_prices:
        wtp_scores = []
        for v in non_zero:
            tc, b, ge, te = v["too_cheap_php"], v["bargain_php"], v["getting_expensive_php"], v["too_expensive_php"]
            if p < tc:
                # Suspicion discount when way too cheap
                conv = 0.48
            elif p <= b:
                conv = 0.94
            elif p <= ge:
                # Mild resistance slope between bargain and getting_expensive
                span = max(1, ge - b)
                conv = 0.94 - 0.30 * ((p - b) / span)
            elif p < te:
                span = max(1, te - ge)
                conv = 0.64 - 0.56 * ((p - ge) / span)
            else:
                conv = 0.04
            wtp_scores.append(conv)

        addressable_conv = sum(wtp_scores) / total_agents  # Includes 7/25 structural zero-WTP rejectors!
        # Cohort purchases per active user per month (~1.35 passes/mo at 7d rollover price points)
        freq_per_mo = 1.45 if p <= 79 else (1.30 if p <= 129 else 1.05)

        gcash_fee = gateway_fee_php(p, "gcash_floor")
        blended_qrph_fee = gateway_fee_php(p, "qrph_blended")

        unit_margin_gcash = p - gcash_fee - ai_cogs_per_batch
        unit_margin_qrph = p - blended_qrph_fee - ai_cogs_per_batch

        payers_per_1k = round(1000 * addressable_conv, 1)
        monthly_checkouts_per_1k = round(payers_per_1k * freq_per_mo, 1)
        gross_rev_1k = round(monthly_checkouts_per_1k * p, 2)
        net_profit_qrph_1k = round(monthly_checkouts_per_1k * unit_margin_qrph, 2)
        net_profit_gcash_1k = round(monthly_checkouts_per_1k * unit_margin_gcash, 2)

        sweep.append(
            {
                "price_php": p,
                "addressable_conversion_pct": round(addressable_conv * 100, 1),
                "payers_per_1000_msme": payers_per_1k,
                "est_monthly_checkouts_per_1000": monthly_checkouts_per_1k,
                "gross_monthly_rev_1k_php": gross_rev_1k,
                "gcash_fee_php": round(gcash_fee, 2),
                "qrph_blended_fee_php": round(blended_qrph_fee, 2),
                "ai_cogs_php": ai_cogs_per_batch,
                "unit_net_gcash_php": round(unit_margin_gcash, 2),
                "unit_net_qrph_php": round(unit_margin_qrph, 2),
                "net_margin_gcash_pct": round((unit_margin_gcash / p) * 100, 1),
                "net_margin_qrph_pct": round((unit_margin_qrph / p) * 100, 1),
                "net_monthly_contribution_qrph_1k_php": net_profit_qrph_1k,
                "net_monthly_contribution_gcash_1k_php": net_profit_gcash_1k,
            }
        )
    return sweep


def build_agent_archetypes(agents: List[Dict[str, Any]], states: List[Dict[str, Any]], votes: List[Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
    r3 = {s["agent_id"]: s for s in states if s["round_num"] == 3}
    r5 = {s["agent_id"]: s for s in states if s["round_num"] == 5}
    vote_map = {v["agent_id"]: v for v in votes}
    res: Dict[str, Dict[str, Any]] = {}
    for a in agents:
        aid = a["id"]
        res[aid] = {
            "id": aid,
            "name": a["name"],
            "group_code": a["group_code"],
            "segment": a["segment"],
            "tax_regime": a["tax_regime"],
            "monthly_rev_php": a["monthly_rev_php"],
            "skepticism_prior": a["skepticism_prior"],
            "r3_adopt": float(r3[aid]["adopt_prob"]) / 100.0,
            "r3_ret": float(r3[aid]["retention_prob"]) / 100.0,
            "r3_trust": float(r3[aid]["trust_score"]),
            "r5_adopt": float(r5[aid]["adopt_prob"]) / 100.0,
            "r5_ret": float(r5[aid]["retention_prob"]) / 100.0,
            "r5_trust": float(r5[aid]["trust_score"]),
            "r5_share": float(r5[aid]["share_prob"]) / 100.0,
            "r5_state": r5[aid]["adoption_state"],
            "vote": vote_map[aid],
        }
    return res


def simulate_monte_carlo_scenario(
    archetypes: Dict[str, Dict[str, Any]],
    scenario_key: str,
    n_nodes: int = 5000,
    n_days: int = 90,
    n_trials: int = 30,
    seed_base: int = 20261202,
    custom_params: Dict[str, Any] = None,
) -> Dict[str, Any]:
    """
    Simulate 30 trials x 90 days x 5,000 PH MSMEs (calibrated to OASIS R1-R5 empirical parameters).
    """
    # Segment archetype pool matching realistic PH MSME market mix
    weighted_pool = [
        ("aling_nena", 0.14),
        ("mang_boyet", 0.10),
        ("ate_marites", 0.08),
        ("kuya_toto", 0.04),
        ("nanay_lorna", 0.04),
        ("aling_rosa", 0.04),
        ("ate_bea", 0.10),
        ("jomar", 0.06),
        ("clarisse", 0.03),
        ("coach_renz", 0.05),
        ("gem_diy", 0.02),
        ("chef_marco", 0.06),
        ("dra_camille", 0.04),
        ("kuya_rodel", 0.04),
        ("ms_tanya", 0.04),
        ("engr_dennis", 0.04),
        ("kuya_jun_cpa", 0.03),
        ("ate_mildred", 0.05),
    ]
    pool_ids = [x[0] for x in weighted_pool]
    pool_weights = [x[1] for x in weighted_pool]

    # Scenario configuration
    if custom_params is not None:
        cfg = custom_params
    elif scenario_key == "baseline_24h":
        cfg = {
            "label": "Original Launch (₱50 / 24h Strict + GCash ₱15 Floor)",
            "price_php": 50.0,
            "validity_days": 1,
            "rollover": False,
            "qrph_enabled": False,
            "delete_shield": False,
            "b2b_wallet": False,
            "b2b_price_php": 0.0,
            "is_flat_saas": False,
        }
    elif scenario_key == "postfix_7d_rollover":
        cfg = {
            "label": "Post-Fix Sachet (₱79 / 7-Day Rollover + QR Ph + Privacy Shield)",
            "price_php": 79.0,
            "validity_days": 7,
            "rollover": True,
            "qrph_enabled": True,
            "delete_shield": True,
            "b2b_wallet": False,
            "b2b_price_php": 0.0,
            "is_flat_saas": False,
        }
    elif scenario_key == "hybrid_b2b2c_bundle":
        cfg = {
            "label": "Hybrid B2B2C (₱79 / 7d SMB + ₱499/mo Shared Multi-TIN CPA Wallet)",
            "price_php": 79.0,
            "validity_days": 7,
            "rollover": True,
            "qrph_enabled": True,
            "delete_shield": True,
            "b2b_wallet": True,
            "b2b_price_php": 499.0,
            "is_flat_saas": False,
        }
    else:  # flat_saas_1499
        cfg = {
            "label": "Traditional ₱1,499/mo Auto-Renew SaaS",
            "price_php": 1499.0,
            "validity_days": 30,
            "rollover": False,
            "qrph_enabled": True,
            "delete_shield": True,
            "b2b_wallet": False,
            "b2b_price_php": 0.0,
            "is_flat_saas": True,
        }

    price = float(cfg["price_php"])
    ai_cogs = 4.80
    gw_fee = gateway_fee_php(price, "qrph_blended" if cfg["qrph_enabled"] else "gcash_floor")
    unit_net_b2c = price - gw_fee - ai_cogs
    b2b_gw_fee = gateway_fee_php(cfg["b2b_price_php"], "qrph_blended") if cfg["b2b_wallet"] else 0.0
    # Shared Multi-TIN practitioner wallet consumes ~10x avg receipt volume => ~₱42 COGS
    unit_net_b2b = (cfg["b2b_price_php"] - b2b_gw_fee - 42.0) if cfg["b2b_wallet"] else 0.0

    # Precompute segment multipliers from scenario physics
    seg_adopt_p: Dict[str, float] = {}
    seg_ret_30: Dict[str, float] = {}
    seg_share_p: Dict[str, float] = {}

    for aid in pool_ids:
        arc = archetypes[aid]
        v = arc["vote"]
        te = int(v["too_expensive_php"])
        ge = int(v["getting_expensive_php"])
        b = int(v["bargain_php"])

        if te == 0:
            # Structural non-adopter unless price isn't the blocker (tiny leakage < 3%)
            base_a = min(0.04, arc["r5_adopt"] * 0.15)
            base_r = 0.08
        else:
            if cfg["is_flat_saas"]:
                # Traditional ₱1,499/mo auto-renew faces strong PH subscription aversion
                if aid in ("kuya_jun_cpa", "dra_camille", "ate_bea"):
                    base_a = arc["r5_adopt"] * 0.28
                    base_r = 0.55
                else:
                    base_a = arc["r5_adopt"] * 0.05
                    base_r = 0.22
            elif not cfg["rollover"] and cfg["validity_days"] <= 1:
                # Pre-fix R3 baseline physics: high 24h expiry friction & missing privacy shield
                base_a = arc["r3_adopt"] * (50.0 / max(25.0, price))
                base_r = arc["r3_ret"]
            else:
                # Counterfactual physics (rollover, validity_days, delete_shield, price sensitivity)
                val_factor = 1.0 if cfg["validity_days"] >= 7 else (0.86 if cfg["validity_days"] >= 3 else 0.68)
                roll_factor = 1.0 if cfg["rollover"] else 0.72
                priv_factor = 1.0 if cfg["delete_shield"] else 0.74

                if price <= b:
                    p_factor = 1.03 if price >= int(v["too_cheap_php"]) else 0.88
                elif price <= ge:
                    p_factor = 1.0 - 0.30 * ((price - b) / max(1, ge - b))
                elif price < te:
                    p_factor = 0.70 - 0.58 * ((price - ge) / max(1, te - ge))
                else:
                    p_factor = 0.05

                base_a = arc["r5_adopt"] * val_factor * roll_factor * priv_factor * p_factor
                base_r = arc["r5_ret"] * (0.98 if cfg["rollover"] else 0.65) * (0.98 if cfg["delete_shield"] else 0.80)

                if cfg["b2b_wallet"] and aid in ("kuya_jun_cpa", "ate_mildred"):
                    base_a = min(0.95, base_a * 1.06)
                    base_r = min(0.94, base_r * 1.08)

        seg_adopt_p[aid] = max(0.005, min(0.96, base_a))
        seg_ret_30[aid] = max(0.05, min(0.95, base_r))
        seg_share_p[aid] = arc["r5_share"]

    # Daily retention decay parameter matched to 30-day retention prob
    # Note: 30-day survival with ~2 active billing check-ins per 30d or monthly decay
    daily_active_by_trial_day = [[0] * n_days for _ in range(n_trials)]
    cum_gross_trials: List[float] = []
    cum_net_trials: List[float] = []
    d30_ret_trials: List[float] = []
    d90_ret_trials: List[float] = []
    b2b_firms_d90_trials: List[int] = []
    b2b_client_tins_trials: List[int] = []

    for t in range(n_trials):
        rng = random.Random(seed_base + t * 131 + len(scenario_key) * 17)
        # Sample N=5,000 nodes across the archetype distribution
        node_types = rng.choices(pool_ids, weights=pool_weights, k=n_nodes)

        # Agent states: 0=unaware/never, 1=active payer, 2=churned
        states = [0] * n_nodes
        ever_paid = [False] * n_nodes
        days_since_pay = [999] * n_nodes
        # Initial social word-of-mouth seed (KOL launch awareness ~6% Day 1)
        cum_gross = 0.0
        cum_net = 0.0
        active_share_momentum = 0.045

        for d in range(n_days):
            dom = (d % 30) + 1
            is_payday = dom in (14, 15, 29, 30)
            is_q_crunch = (25 <= dom <= 30) or (d >= 75)
            pulse = 1.0 + (0.38 if is_payday else 0.0) + (0.45 if is_q_crunch else 0.0)

            # Contagion & FUD balance
            fud_drag = 0.0 if cfg["delete_shield"] else 0.28
            if not cfg["rollover"] and cfg["validity_days"] <= 1:
                fud_drag += 0.24  # 24h expiry backlash viral drag

            new_active_today = 0
            b2c_purchases_today = 0
            b2b_purchases_today = 0
            active_count_today = 0

            # Compute day adoption multiplier: KOL awareness builds over Days 1-30
            campaign_reach = min(1.0, 0.14 + 0.028 * d)
            wom_boost = max(0.35, min(1.75, 0.72 + active_share_momentum * 3.8 - fud_drag))

            for idx in range(n_nodes):
                aid = node_types[idx]
                st = states[idx]

                if st == 0:
                    # Probability to discover and pay on day d
                    # Spread annualized/60-day adoption probability over active opportunity windows
                    target_cum = seg_adopt_p[aid]
                    p_try_today = (target_cum / 42.0) * pulse * campaign_reach * wom_boost
                    if rng.random() < p_try_today:
                        states[idx] = 1
                        ever_paid[idx] = True
                        days_since_pay[idx] = 0
                        new_active_today += 1
                        active_count_today += 1
                        if cfg["b2b_wallet"] and aid in ("kuya_jun_cpa", "ate_mildred"):
                            b2b_purchases_today += 1
                        else:
                            b2c_purchases_today += 1
                elif st == 1:
                    days_since_pay[idx] += 1
                    # Periodically renew or lapse based on cycle length & retention
                    cycle_days = 30 if (cfg["is_flat_saas"] or (cfg["b2b_wallet"] and aid in ("kuya_jun_cpa", "ate_mildred"))) else (
                        24 if price <= 99 else 28
                    )
                    if days_since_pay[idx] >= cycle_days:
                        # Renewal check
                        ret_p = seg_ret_30[aid] * (1.08 if is_q_crunch else 0.96)
                        if rng.random() < ret_p:
                            days_since_pay[idx] = 0
                            active_count_today += 1
                            if cfg["b2b_wallet"] and aid in ("kuya_jun_cpa", "ate_mildred"):
                                b2b_purchases_today += 1
                            else:
                                b2c_purchases_today += 1
                        else:
                            states[idx] = 2  # Churned / dormant
                    else:
                        active_count_today += 1
                else:
                    # Churned reactivation chance during quarter crunch if product fits
                    if is_q_crunch and cfg["rollover"] and rng.random() < (seg_ret_30[aid] * 0.012):
                        states[idx] = 1
                        days_since_pay[idx] = 0
                        active_count_today += 1
                        if cfg["b2b_wallet"] and aid in ("kuya_jun_cpa", "ate_mildred"):
                            b2b_purchases_today += 1
                        else:
                            b2c_purchases_today += 1

            cum_gross += b2c_purchases_today * price + b2b_purchases_today * cfg["b2b_price_php"]
            cum_net += b2c_purchases_today * unit_net_b2c + b2b_purchases_today * unit_net_b2b

            daily_active_by_trial_day[t][d] = active_count_today
            # Update social momentum smoothed across network
            active_frac = active_count_today / n_nodes
            churned_count = sum(1 for s in states if s == 2)
            churn_frac = churned_count / n_nodes
            active_share_momentum = 0.85 * active_share_momentum + 0.15 * (active_frac * 0.9 - churn_frac * 0.35)

            if d == 29:
                ever_n = max(1, sum(1 for e in ever_paid if e))
                d30_ret_trials.append((active_count_today / ever_n) * 100.0)

        ever_n = max(1, sum(1 for e in ever_paid if e))
        d90_active = daily_active_by_trial_day[t][-1]
        d90_ret_trials.append((d90_active / ever_n) * 100.0)
        cum_gross_trials.append(cum_gross)
        cum_net_trials.append(cum_net)

        b2b_firms = sum(
            1
            for idx in range(n_nodes)
            if states[idx] == 1 and node_types[idx] in ("kuya_jun_cpa", "ate_mildred")
        )
        b2b_firms_d90_trials.append(b2b_firms)
        # Avg client TINs per active practitioner: 12 client folders enabled via B2B2C
        b2b_client_tins_trials.append(b2b_firms * 12)

    def pct_stats(vals: List[float]) -> Dict[str, float]:
        s = sorted(vals)
        p10_i = max(0, min(len(s) - 1, int(0.10 * (len(s) - 1))))
        p90_i = max(0, min(len(s) - 1, int(0.90 * (len(s) - 1))))
        return {
            "mean": round(statistics.mean(s), 1),
            "p10": round(s[p10_i], 1),
            "p90": round(s[p90_i], 1),
        }

    daily_series = []
    for d in range(n_days):
        col = sorted(daily_active_by_trial_day[t][d] for t in range(n_trials))
        p10_i = max(0, min(n_trials - 1, int(0.10 * (n_trials - 1))))
        p90_i = max(0, min(n_trials - 1, int(0.90 * (n_trials - 1))))
        daily_series.append(
            {
                "day": d + 1,
                "p10": col[p10_i],
                "mean": round(statistics.mean(col), 1),
                "p90": col[p90_i],
            }
        )

    d90_payers = pct_stats([daily_active_by_trial_day[t][-1] for t in range(n_trials)])
    gross_stats = pct_stats(cum_gross_trials)
    net_stats = pct_stats(cum_net_trials)
    margin_pct = round((net_stats["mean"] / gross_stats["mean"]) * 100, 1) if gross_stats["mean"] > 0 else 0.0

    return {
        "scenario": scenario_key,
        "label": cfg["label"],
        "config": cfg,
        "n_nodes": n_nodes,
        "n_days": n_days,
        "n_trials": n_trials,
        "d90_active_payers": d90_payers,
        "cum_90d_gross_php": gross_stats,
        "cum_90d_net_php": net_stats,
        "blended_net_margin_pct": margin_pct,
        "gateway_fee_per_b2c_php": round(gw_fee, 2),
        "d30_survival_pct": round(statistics.mean(d30_ret_trials), 1),
        "d90_survival_pct": round(statistics.mean(d90_ret_trials), 1),
        "b2b2c_active_practitioners_d90": round(statistics.mean(b2b_firms_d90_trials), 1),
        "b2b2c_indirect_client_tins_d90": round(statistics.mean(b2b_client_tins_trials), 1),
        "daily_series": daily_series,
    }


def compute_whatif(
    price_php: float = 79.0,
    validity_days: int = 7,
    rollover: bool = True,
    qrph_enabled: bool = True,
    delete_shield: bool = True,
    b2b_wallet: bool = True,
    b2b_price_php: float = 499.0,
) -> Dict[str, Any]:
    """Fast live counterfactual solver used by dashboard `/api/whatif`."""
    agents, states, votes, _ = load_db_data()
    archetypes = build_agent_archetypes(agents, states, votes)
    custom = {
        "label": f"Custom What-If (₱{int(price_php)} / {validity_days}d)",
        "price_php": float(price_php),
        "validity_days": int(validity_days),
        "rollover": bool(rollover),
        "qrph_enabled": bool(qrph_enabled),
        "delete_shield": bool(delete_shield),
        "b2b_wallet": bool(b2b_wallet),
        "b2b_price_php": float(b2b_price_php),
        "is_flat_saas": False,
    }
    res = simulate_monte_carlo_scenario(
        archetypes,
        scenario_key="custom_whatif",
        n_nodes=2500,
        n_days=90,
        n_trials=12,
        seed_base=9001,
        custom_params=custom,
    )
    # Scale N=2500 -> N=5000 linearly for direct comparison
    res["d90_active_payers"] = {k: round(v * 2, 1) for k, v in res["d90_active_payers"].items()}
    res["cum_90d_gross_php"] = {k: round(v * 2, 1) for k, v in res["cum_90d_gross_php"].items()}
    res["cum_90d_net_php"] = {k: round(v * 2, 1) for k, v in res["cum_90d_net_php"].items()}
    res["b2b2c_active_practitioners_d90"] = round(res["b2b2c_active_practitioners_d90"] * 2, 1)
    res["b2b2c_indirect_client_tins_d90"] = round(res["b2b2c_indirect_client_tins_d90"] * 2, 1)
    res["n_nodes"] = 5000
    res.pop("daily_series", None)
    return res


def main() -> None:
    agents, states, votes, posts = load_db_data()
    round_metrics = compute_round_metrics(states, posts)
    van_westendorp = compute_van_westendorp(votes)
    price_sweep = compute_price_sweep(votes)
    archetypes = build_agent_archetypes(agents, states, votes)

    scenarios = {}
    for key in ("baseline_24h", "postfix_7d_rollover", "hybrid_b2b2c_bundle", "flat_saas_1499"):
        scenarios[key] = simulate_monte_carlo_scenario(archetypes, key, n_nodes=5000, n_days=90, n_trials=30)

    # Identify profit-maximizing QR Ph price point
    best_qrph_point = max(price_sweep, key=lambda x: x["net_monthly_contribution_qrph_1k_php"])

    analytics = {
        "round_metrics": round_metrics,
        "van_westendorp": van_westendorp,
        "price_sweep": price_sweep,
        "optimal_qrph_price_point": best_qrph_point,
        "monte_carlo_scenarios": scenarios,
    }

    with open(OUT_JSON, "w", encoding="utf-8") as f:
        json.dump(analytics, f, ensure_ascii=False, indent=2)

    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        "INSERT OR REPLACE INTO simulation_summary (key, json_value) VALUES (?, ?)",
        ("analytics_summary", json.dumps(analytics, ensure_ascii=False)),
    )
    conn.commit()
    conn.close()

    print("=== VAN WESTENDORP PRICE SENSITIVITY METER (N=18 Paying/Eval, 7 Structural Zero-WTP) ===")
    print(f"PMC={van_westendorp['pmc_php']} | OPP={van_westendorp['opp_php']} (0%-rej band {van_westendorp['opp_zero_rejection_band_php']}) | IPP={van_westendorp['ipp_php']} | PME={van_westendorp['pme_php']}")
    print(f"Preferred Model Votes: {van_westendorp['preferred_model_votes']}")
    print(f"Best Profit-Maximizing QR Ph Sachet Point (1k MSME/mo): ₱{best_qrph_point['price_php']} -> {best_qrph_point['payers_per_1000_msme']} payers, Net ₱{best_qrph_point['net_monthly_contribution_qrph_1k_php']}/mo (Margin {best_qrph_point['net_margin_qrph_pct']}%) vs GCash ₱50 Margin {next(x['net_margin_gcash_pct'] for x in price_sweep if x['price_php']==50)}%")
    print("\n=== 5,000-NODE x 90-DAY MONTE CARLO (30 TRIALS) ===")
    for k, sc in scenarios.items():
        print(
            f"{k:22s} | D90 Active Mean={sc['d90_active_payers']['mean']:6.1f} (P10={sc['d90_active_payers']['p10']:.0f}, P90={sc['d90_active_payers']['p90']:.0f}) "
            f"| 90d Gross=₱{sc['cum_90d_gross_php']['mean']:,.0f} | 90d Net=₱{sc['cum_90d_net_php']['mean']:,.0f} ({sc['blended_net_margin_pct']}%) "
            f"| D90 Survival={sc['d90_survival_pct']}% | B2B Client TINs={sc['b2b2c_indirect_client_tins_d90']:.0f}"
        )


if __name__ == "__main__":
    main()
