"""
>₱50,000 7-Day Zero-Peso Darwinian Extinction Engine (`mirofish-sim/darwin_50k_engine.py`)
1. Ingests `gen_1.json` .. `gen_5.json` into SQLite (`darwin_50k_generations` and `darwin_50k_daily_logs`).
2. Runs a 1,000-trial x 168-hour Stochastic Deal-Flow & Same-Week Cash Settlement Simulation (`seed=20261202`)
   across Gen-1..Gen-5 calibrated to each generation's empirical outreach, pickup/ban filter, 2h pre-gate,
   manual-vs-automated throughput capacity, Tranche-B spillover leakage, Form-2307 blocks, and add-on rates.
3. Persists `mirofish-sim/darwin_50k/darwin_50k_summary.json` and SQLite `simulation_summary` (`darwin_50k_summary`).
"""

import json
import os
import random
import sqlite3
import statistics
from typing import Any, Dict, List

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "oasis_palod.db")
DARWIN_50K_DIR = os.path.join(BASE_DIR, "darwin_50k")
ANCESTRAL_PATH = os.path.join(DARWIN_50K_DIR, "ancestral_memory_50k.json")
OUT_SUMMARY = os.path.join(DARWIN_50K_DIR, "darwin_50k_summary.json")


def ingest_generations() -> List[Dict[str, Any]]:
    conn = sqlite3.connect(DB_PATH)
    conn.execute("DELETE FROM darwin_50k_daily_logs")
    conn.execute("DELETE FROM darwin_50k_generations")

    loaded = []
    for g in range(1, 6):
        path = os.path.join(DARWIN_50K_DIR, f"gen_{g}.json")
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        loaded.append(data)

        conn.execute(
            """
            INSERT INTO darwin_50k_generations (
                gen_num, codename, mandate, inherited_rules_count, avg_ticket_target_php,
                strategy_summary, survived, status, death_hour, first_sale_hour,
                total_outreach, total_replies, demos_or_audits, paid_deals, revenue_php,
                shortfall_or_surplus_php, autopsy_cause, what_worked_json,
                what_failed_json, inherited_genome_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                data["gen_num"],
                data["codename"],
                data["mandate"],
                int(data["inherited_rules_count"]),
                int(data["avg_ticket_target_php"]),
                data["strategy_summary"],
                1 if data["survived"] else 0,
                data["status"],
                data["death_hour"],
                data["first_sale_hour"],
                int(data["total_outreach"]),
                int(data["total_replies"]),
                int(data["demos_or_audits"]),
                int(data["paid_deals"]),
                int(data["revenue_php"]),
                int(data["shortfall_or_surplus_php"]),
                data["autopsy_cause"],
                json.dumps(data["what_worked"], ensure_ascii=False),
                json.dumps(data["what_failed"], ensure_ascii=False),
                json.dumps(data["survival_laws_for_next_gen"], ensure_ascii=False),
            ),
        )

        for log in data["daily_logs"]:
            conn.execute(
                """
                INSERT INTO darwin_50k_daily_logs (
                    gen_num, day_num, hour_mark, free_tool, target_persona,
                    offer_ticket_php, action_taken, exact_copy, market_reaction,
                    outcome_code, cash_delta_php, cumulative_cash_php
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    data["gen_num"],
                    int(log["day_num"]),
                    int(log["hour_mark"]),
                    log["free_tool"],
                    log["target_persona"],
                    int(log["offer_ticket_php"]),
                    log["action_taken"],
                    log["exact_copy"],
                    log["market_reaction"],
                    log["outcome_code"],
                    int(log["cash_delta_php"]),
                    int(log["cumulative_cash_php"]),
                ),
            )

    conn.commit()
    conn.close()
    return loaded


def simulate_50k_mc(gen_num: int, codename: str, n_trials: int = 1000, seed: int = 20261202) -> Dict[str, Any]:
    """
    Stochastic 168-hour deal-flow & cash-settlement model calibrated to each generation's empirical physics:
    Accounts for channel bans/unknown-call misses, 2h pre-gate filter, manual build ceiling (16 max in Gen-4),
    Tranche-B spillover past H168, Form-2307 dead ends, and post-unlock add-ons/bundles.
    """
    configs = {
        1: {
            "hourly_attempts": 292.0 / 168.0,
            "connect_rate": 0.13,          # FB group bans + message requests + clinic receptionists
            "qualify_demo_rate": 0.315,    # High Form-2307 / privacy rejection
            "max_audits": 20,
            "close_given_audit": 0.45,
            "same_week_settle": 1.0,
            "tickets": [149, 149, 499, 499, 1499],
            "addon_prob": 0.05,
            "addon_tickets": [499],
            "warmup_h": 14,
        },
        2: {
            "hourly_attempts": 176.0 / 168.0,
            "connect_rate": 0.295,         # Masked PNG + Reddit, hurt by LinkedIn cold DMs & 3PL Form 2307
            "qualify_demo_rate": 0.40,
            "max_audits": 26,
            "close_given_audit": 0.48,
            "same_week_settle": 0.65,      # 35% of Tranche B spills past Hour 168!
            "tickets": [1500, 1500, 1500, 2250, 4500],
            "addon_prob": 0.20,
            "addon_tickets": [1500, 3000],
            "warmup_h": 10,
        },
        3: {
            "hourly_attempts": 205.0 / 168.0,
            "connect_rate": 0.312,         # Google Maps bookkeepers + sole-prop e-com, hurt by Day-5 MCN 2307s
            "qualify_demo_rate": 0.39,
            "max_audits": 30,
            "close_given_audit": 0.33,     # Hurt by 100%-before-build wire fear + PayMongo KYC bail
            "same_week_settle": 1.0,
            "tickets": [4500, 4500, 5500, 6500, 8500],
            "addon_prob": 0.08,
            "addon_tickets": [3500],
            "warmup_h": 8,
        },
        4: {
            "hourly_attempts": 202.0 / 168.0,
            "connect_rate": 0.371,         # 65% unknown call rejection, zero MCNs/clinics
            "qualify_demo_rate": 0.28,
            "max_audits": 16,              # Hard manual 45-60 min `.XLSX` watermarked build cap!
            "close_given_audit": 0.61,     # 30-Min Watermarked Kaliwaan lifts live close rate!
            "same_week_settle": 1.0,
            "tickets": [4500, 4500, 6500, 6500, 8500],
            "addon_prob": 0.22,
            "addon_tickets": [3500],
            "warmup_h": 6,
        },
        5: {
            "hourly_attempts": 191.0 / 168.0,
            "connect_rate": 0.476,         # 30-min Pre-Dial Viber/SMS + DTI Badge lifts pickup to ~53%
            "qualify_demo_rate": 0.28,     # 2-Hour Decision-Maker Pre-Gate filters tire-kickers upfront
            "max_audits": 36,              # 90-second automated Palod sandbox shatters manual cap!
            "close_given_audit": 0.54,
            "same_week_settle": 1.0,
            "tickets": [4500, 6500, 6500, 6500, 8500],
            "addon_prob": 0.36,            # +₱3,500 add-on or ₱14,500 3-Client Desktop Bundle!
            "addon_tickets": [3500, 3500, 14500],
            "warmup_h": 5,
        },
    }[gen_num]

    rng = random.Random(seed + gen_num * 1307)
    revenues: List[int] = []
    deals_list: List[int] = []
    first_hours: List[int] = []
    cross_50k_hours: List[int] = []
    prob_over_50k_hourly = [0] * 168
    mean_cash_hourly_sum = [0.0] * 168

    for _ in range(n_trials):
        rev = 0
        deals = 0
        audits_done = 0
        first_hr = None
        cross_hr = None
        pending_addons: Dict[int, int] = {}

        for hr in range(1, 169):
            if hr in pending_addons:
                rev += pending_addons[hr]
                deals += 1
                if cross_hr is None and rev > 50000:
                    cross_hr = hr

            hod = hr % 24
            tod_mult = 0.20 if 1 <= hod <= 7 else (1.30 if 10 <= hod <= 18 else 1.05)

            if hr >= configs["warmup_h"]:
                rate = configs["hourly_attempts"] * tod_mult
                n_att = int(rate) + (1 if rng.random() < (rate - int(rate)) else 0)
                for _a in range(n_att):
                    if audits_done >= configs["max_audits"]:
                        break
                    if rng.random() < configs["connect_rate"]:
                        if rng.random() < configs["qualify_demo_rate"]:
                            audits_done += 1
                            if rng.random() < configs["close_given_audit"]:
                                t = rng.choice(configs["tickets"])
                                if rng.random() <= configs["same_week_settle"]:
                                    rev += t
                                    deals += 1
                                    if first_hr is None:
                                        first_hr = hr
                                    if cross_hr is None and rev > 50000:
                                        cross_hr = hr
                                    if rng.random() < configs["addon_prob"]:
                                        delay = rng.randint(14, 56)
                                        if hr + delay <= 168:
                                            val = rng.choice(configs["addon_tickets"])
                                            pending_addons[hr + delay] = pending_addons.get(hr + delay, 0) + val

            if rev > 50000:
                prob_over_50k_hourly[hr - 1] += 1
            mean_cash_hourly_sum[hr - 1] += rev

        revenues.append(rev)
        deals_list.append(deals)
        if first_hr is not None:
            first_hours.append(first_hr)
        if cross_hr is not None:
            cross_50k_hours.append(cross_hr)

    revs_s = sorted(revenues)
    p10 = revs_s[int(0.10 * (n_trials - 1))]
    p50 = revs_s[int(0.50 * (n_trials - 1))]
    p90 = revs_s[int(0.90 * (n_trials - 1))]

    return {
        "gen_num": gen_num,
        "codename": codename,
        "n_trials": n_trials,
        "survival_50k_prob_pct": round(sum(1 for r in revenues if r > 50000) / n_trials * 100.0, 1),
        "prob_25k_pct": round(sum(1 for r in revenues if r >= 25000) / n_trials * 100.0, 1),
        "prob_75k_pct": round(sum(1 for r in revenues if r >= 75000) / n_trials * 100.0, 1),
        "rev_p10_php": p10,
        "rev_median_php": p50,
        "rev_mean_php": round(statistics.mean(revenues), 1),
        "rev_p90_php": p90,
        "mean_deals": round(statistics.mean(deals_list), 1),
        "median_cross_50k_hour": round(statistics.median(cross_50k_hours), 1) if cross_50k_hours else None,
        "hourly_prob_over_50k": [round(c / n_trials * 100.0, 1) for c in prob_over_50k_hourly],
        "hourly_mean_cash_php": [round(s / n_trials, 1) for s in mean_cash_hourly_sum],
    }


def main() -> None:
    gens = ingest_generations()
    mc_results = {}
    for g in gens:
        mc_results[f"gen_{g['gen_num']}"] = simulate_50k_mc(g["gen_num"], g["codename"], n_trials=1000)

    with open(ANCESTRAL_PATH, "r", encoding="utf-8") as f:
        ancestral_memory = json.load(f)

    summary = {
        "generations": gens,
        "ancestral_memory": ancestral_memory,
        "survival_monte_carlo": mc_results,
    }

    with open(OUT_SUMMARY, "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)

    conn = sqlite3.connect(DB_PATH)
    conn.execute(
        "INSERT OR REPLACE INTO simulation_summary (key, json_value) VALUES (?, ?)",
        ("darwin_50k_summary", json.dumps(summary, ensure_ascii=False)),
    )
    conn.commit()
    conn.close()

    print("=== >₱50,000 IN 7 DAYS DARWINIAN EXTINCTION RESULTS (SQLITE + 1,000 TRIALS EACH) ===")
    for g in gens:
        mc = mc_results[f"gen_{g['gen_num']}"]
        diff_str = f"{g['shortfall_or_surplus_php']:+d}"
        print(
            f"Gen-{g['gen_num']} ({g['codename']:15s}) | {g['status']:8s} | Obs=₱{g['revenue_php']:6,d} ({diff_str:>7s}) "
            f"| 1k-MC P(>₱50k)={mc['survival_50k_prob_pct']:5.1f}% | P(>=₱75k)={mc['prob_75k_pct']:5.1f}% "
            f"| Mean=₱{mc['rev_mean_php']:8,.1f} (P10=₱{mc['rev_p10_php']:,d}, P90=₱{mc['rev_p90_php']:,d})"
        )


if __name__ == "__main__":
    main()
