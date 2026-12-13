"""
Initializes the >₱50,000 7-Day Zero-Peso Extinction Arena tables in `oasis_palod.db`
and resets `mirofish-sim/darwin_50k/ancestral_memory_50k.json`.
"""

import json
import os
import sqlite3

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "oasis_palod.db")
DARWIN_50K_DIR = os.path.join(BASE_DIR, "darwin_50k")
ANCESTRAL_PATH = os.path.join(DARWIN_50K_DIR, "ancestral_memory_50k.json")


def main() -> None:
    os.makedirs(DARWIN_50K_DIR, exist_ok=True)
    with open(ANCESTRAL_PATH, "w", encoding="utf-8") as f:
        json.dump([], f, indent=2)

    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()

    cur.execute("DROP TABLE IF EXISTS darwin_50k_daily_logs")
    cur.execute("DROP TABLE IF EXISTS darwin_50k_generations")

    cur.execute(
        """
        CREATE TABLE darwin_50k_generations (
            gen_num INTEGER PRIMARY KEY,
            codename TEXT NOT NULL,
            mandate TEXT NOT NULL,
            inherited_rules_count INTEGER NOT NULL,
            avg_ticket_target_php INTEGER NOT NULL,
            strategy_summary TEXT NOT NULL,
            survived INTEGER NOT NULL,
            status TEXT NOT NULL,
            death_hour INTEGER,
            first_sale_hour INTEGER,
            total_outreach INTEGER NOT NULL,
            total_replies INTEGER NOT NULL,
            demos_or_audits INTEGER NOT NULL,
            paid_deals INTEGER NOT NULL,
            revenue_php INTEGER NOT NULL,
            shortfall_or_surplus_php INTEGER NOT NULL,
            autopsy_cause TEXT NOT NULL,
            what_worked_json TEXT NOT NULL,
            what_failed_json TEXT NOT NULL,
            inherited_genome_json TEXT NOT NULL
        )
        """
    )

    cur.execute(
        """
        CREATE TABLE darwin_50k_daily_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            gen_num INTEGER NOT NULL,
            day_num INTEGER NOT NULL,
            hour_mark INTEGER NOT NULL,
            free_tool TEXT NOT NULL,
            target_persona TEXT NOT NULL,
            offer_ticket_php INTEGER NOT NULL,
            action_taken TEXT NOT NULL,
            exact_copy TEXT NOT NULL,
            market_reaction TEXT NOT NULL,
            outcome_code TEXT NOT NULL,
            cash_delta_php INTEGER NOT NULL,
            cumulative_cash_php INTEGER NOT NULL,
            FOREIGN KEY (gen_num) REFERENCES darwin_50k_generations(gen_num)
        )
        """
    )

    conn.commit()
    conn.close()
    print(f">₱50,000 Extinction Arena ready in {DB_PATH} | Genome reset at {ANCESTRAL_PATH}")


if __name__ == "__main__":
    main()
