"""
Darwinian 7-Day Zero-Peso Extinction Engine (`mirofish-sim/darwin_engine.py`)
1. Ingests `gen_1.json` .. `gen_4.json` and `ancestral_memory.json` into `oasis_palod.db`.
2. Runs a 1,000-trial x 168-hour Stochastic Funnel Simulation (`seed=20261202`) across all 4 generations
   to quantify exact survival probability (`P(Rev >= ₱1)`), repeatability probability (`P(Rev >= ₱1,000)`),
   hourly survival curve (`Hour 1..168`), and P10/Median/Mean/P90 7-day PHP distributions.
3. Saves `mirofish-sim/darwin/darwin_summary.json` and stores `darwin_summary` in SQLite `simulation_summary`.
"""

import json
import os
import random
import sqlite3
import statistics
from typing import Any, Dict, List

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "oasis_palod.db")
DARWIN_DIR = os.path.join(BASE_DIR, "darwin")
ANCESTRAL_PATH = os.path.join(DARWIN_DIR, "ancestral_memory.json")
OUT_SUMMARY = os.path.join(DARWIN_DIR, "darwin_summary.json")


def ingest_generations() -> List[Dict[str, Any]]:
    conn = sqlite3.connect(DB_PATH)
    conn.execute("DELETE FROM darwin_daily_logs")
    conn.execute("DELETE FROM darwin_generations")

    loaded = []
    for g in range(1, 5):
        path = os.path.join(DARWIN_DIR, f"gen_{g}.json")
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        loaded.append(data)

        conn.execute(
            """
            INSERT INTO darwin_generations (
                gen_num, codename, mandate, inherited_rules_count, strategy_summary,
                survived, status, death_hour, first_sale_hour, total_outreach,
                total_replies, free_samples_given, paid_conversions, revenue_php,
                autopsy_cause, what_worked_json, what_failed_json, inherited_genome_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                data["gen_num"],
                data["codename"],
                data["mandate"],
                int(data["inherited_rules_count"]),
                data["strategy_summary"],
                1 if data["survived"] else 0,
                data["status"],
                data["death_hour"],
                data["first_sale_hour"],
                int(data["total_outreach"]),
                int(data["total_replies"]),
                int(data["free_samples_given"]),
                int(data["paid_conversions"]),
                int(data["revenue_php"]),
                data["autopsy_cause"],
                json.dumps(data["what_worked"], ensure_ascii=False),
                json.dumps(data["what_failed"], ensure_ascii=False),
                json.dumps(data["survival_laws_for_next_gen"], ensure_ascii=False),
            ),
        )

        for log in data["daily_logs"]:
            conn.execute(
                """
                INSERT INTO darwin_daily_logs (
                    gen_num, day_num, hour_mark, free_tool, target_persona,
                    action_taken, exact_copy, market_reaction, outcome_code,
                    cash_delta_php, cumulative_cash_php
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    data["gen_num"],
                    int(log["day_num"]),
                    int(log["hour_mark"]),
                    log["free_tool"],
                    log["target_persona"],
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


def simulate_generation_mc(gen_num: int, codename: str, n_trials: int = 1000, seed: int = 20261202) -> Dict[str, Any]:
    """
    Stochastic 168-hour funnel calibrated from each generation's empirical mechanics:
    Outreach -> Seen/Delivered (post-ban/Message-Req) -> Reply -> Qualified Preview -> Paid Initial -> Land-and-Expand Upsell.
    """
    params = {
        1: {
            "codename": codename,
            "hourly_outreach": 124.0 / 168.0,
            "seen_rate": 0.42,          # FB spam bans + clinic Message Requests
            "reply_given_seen": 0.32,
            "sample_given_reply": 0.35,
            "close_given_sample": 0.04, # Google Form + blind QR Ph + freeloader leak + ₱25 downsell
            "ticket_choices": [25, 50, 50, 99],
            "upsell_prob": 0.05,
            "upsell_choices": [50],
            "warmup_hours": 18,
        },
        2: {
            "codename": codename,
            "hourly_outreach": 86.0 / 168.0,
            "seen_rate": 0.78,          # Zero-PII Loom + r/phclassifieds + public comments
            "reply_given_seen": 0.41,
            "sample_given_reply": 0.28, # Capped by Meet call anxiety & mobile CSV confusion
            "close_given_sample": 0.26,
            "ticket_choices": [99, 99, 149],
            "upsell_prob": 0.12,
            "upsell_choices": [149],
            "warmup_hours": 24,
        },
        3: {
            "codename": codename,
            "hourly_outreach": 116.0 / 168.0,
            "seen_rate": 0.76,          # Minor hit from Day-6 r/phclassifieds cooldown removal
            "reply_given_seen": 0.42,
            "sample_given_reply": 0.43, # Async Kaliwaan + Mobile CSV PNG unlocked previews
            "close_given_sample": 0.31, # Less tire-kickers if >30 orders, still un-filtered
            "ticket_choices": [99, 99, 149, 149, 149],
            "upsell_prob": 0.14,
            "upsell_choices": [149, 150],
            "warmup_hours": 12,
        },
        4: {
            "codename": codename,
            "hourly_outreach": 150.0 / 168.0,
            "seen_rate": 0.84,          # Strict subreddit cooldown compliance + <24h threads
            "reply_given_seen": 0.40,
            "sample_given_reply": 0.56, # 10s automated PNG + >=30 orders filter
            "close_given_sample": 0.286,# Template Loom skepticism (~15%) vs bespoke
            "ticket_choices": [99, 149, 149, 149, 149],
            "upsell_prob": 0.38,        # Land-and-Expand (+₱150 / +₱350 Multi-TIN)
            "upsell_choices": [150, 150, 350],
            "warmup_hours": 10,
        },
    }[gen_num]

    rng = random.Random(seed + gen_num * 997)
    revenues: List[int] = []
    paid_counts: List[int] = []
    first_sale_hours: List[int] = []
    survived_by_hour = [0] * 168
    cum_rev_by_hour_sum = [0.0] * 168

    for _ in range(n_trials):
        rev = 0
        paid = 0
        first_hr = None
        pending_upsells: Dict[int, int] = {}

        for hr in range(1, 169):
            # Trigger delayed post-delivery upsell if scheduled for this hour
            if hr in pending_upsells:
                rev += pending_upsells[hr]
                paid += 1

            # Daily Philippine active business/seller clock multiplier (quiet 1AM–7AM PH time)
            hod = hr % 24
            tod_mult = 0.25 if 1 <= hod <= 7 else (1.35 if 18 <= hod <= 23 else 1.05)
            # Weekend Saturday/Sunday boost for Shopee/TikTok sellers
            day_idx = (hr - 1) // 24 + 1
            wknd_mult = 1.25 if day_idx >= 5 else 1.0

            if hr >= params["warmup_hours"]:
                p_attempt = min(0.95, params["hourly_outreach"] * tod_mult * wknd_mult)
                n_attempts = 1 if rng.random() < p_attempt else 0
                if rng.random() < max(0.0, params["hourly_outreach"] * tod_mult * wknd_mult - 1.0):
                    n_attempts += 1

                for _a in range(n_attempts):
                    if rng.random() < params["seen_rate"]:
                        if rng.random() < params["reply_given_seen"]:
                            if rng.random() < params["sample_given_reply"]:
                                if rng.random() < params["close_given_sample"]:
                                    ticket = rng.choice(params["ticket_choices"])
                                    rev += ticket
                                    paid += 1
                                    if first_hr is None:
                                        first_hr = hr
                                    # Schedule post-delivery Land-and-Expand upsell (18-60h later)
                                    if rng.random() < params["upsell_prob"]:
                                        delay = rng.randint(18, 60)
                                        u_hr = hr + delay
                                        if u_hr <= 168:
                                            u_val = rng.choice(params["upsell_choices"])
                                            pending_upsells[u_hr] = pending_upsells.get(u_hr, 0) + u_val

            if rev >= 1:
                survived_by_hour[hr - 1] += 1
            cum_rev_by_hour_sum[hr - 1] += rev

        revenues.append(rev)
        paid_counts.append(paid)
        if first_hr is not None:
            first_sale_hours.append(first_hr)

    revs_sorted = sorted(revenues)
    p10 = revs_sorted[int(0.10 * (n_trials - 1))]
    p50 = revs_sorted[int(0.50 * (n_trials - 1))]
    p90 = revs_sorted[int(0.90 * (n_trials - 1))]

    surv_7d = round(sum(1 for r in revenues if r >= 1) / n_trials * 100.0, 1)
    prob_600 = round(sum(1 for r in revenues if r >= 600) / n_trials * 100.0, 1)
    prob_1500 = round(sum(1 for r in revenues if r >= 1500) / n_trials * 100.0, 1)

    return {
        "gen_num": gen_num,
        "codename": codename,
        "n_trials": n_trials,
        "survival_prob_7d_pct": surv_7d,
        "prob_clear_600_pct": prob_600,
        "prob_clear_1500_pct": prob_1500,
        "median_first_sale_hour": round(statistics.median(first_sale_hours), 1) if first_sale_hours else None,
        "rev_p10_php": p10,
        "rev_median_php": p50,
        "rev_mean_php": round(statistics.mean(revenues), 1),
        "rev_p90_php": p90,
        "mean_paid_txns": round(statistics.mean(paid_counts), 1),
        "hourly_survival_pct": [round(c / n_trials * 100.0, 1) for c in survived_by_hour],
        "hourly_mean_cash_php": [round(s / n_trials, 1) for s in cum_rev_by_hour_sum],
    }


def main() -> None:
    gens = ingest_generations()
    mc_results = {}
    for g in gens:
        res = simulate_generation_mc(g["gen_num"], g["codename"], n_trials=1000)
        mc_results[f"gen_{g['gen_num']}"] = res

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
        ("darwin_summary", json.dumps(summary, ensure_ascii=False)),
    )
    conn.commit()
    conn.close()

    print("=== DARWINIAN 7-DAY ZERO-PESO EXTINCTION RESULTS (SQLITE + 1,000 TRIALS EACH) ===")
    for g in gens:
        mc = mc_results[f"gen_{g['gen_num']}"]
        print(
            f"Gen-{g['gen_num']} ({g['codename']:18s}) | Verdict={g['status']:8s} | "
            f"Actual=₱{g['revenue_php']:4d} ({g['paid_conversions']:2d} paid, 1st@H{g['first_sale_hour'] or '--'}) | "
            f"1k-MC Survival={mc['survival_prob_7d_pct']:5.1f}% | P(>=₱600)={mc['prob_clear_600_pct']:5.1f}% | "
            f"P(>=₱1.5k)={mc['prob_clear_1500_pct']:5.1f}% | Mean=₱{mc['rev_mean_php']:7.1f} (P10=₱{mc['rev_p10_php']}, P90=₱{mc['rev_p90_php']})"
        )


if __name__ == "__main__":
    main()
