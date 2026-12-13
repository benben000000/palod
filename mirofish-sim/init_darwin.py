"""
Initializes Darwinian 7-Day Zero-Peso Extinction tables in `oasis_palod.db`
and creates `mirofish-sim/darwin/ancestral_memory.json`.
Zero `.ts`/`.tsx` files are touched.
"""

import json
import os
import sqlite3

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "oasis_palod.db")
DARWIN_DIR = os.path.join(BASE_DIR, "darwin")
ANCESTRAL_PATH = os.path.join(DARWIN_DIR, "ancestral_memory.json")


def main() -> None:
    os.makedirs(DARWIN_DIR, exist_ok=True)
    with open(ANCESTRAL_PATH, "w", encoding="utf-8") as f:
        json.dump([], f, indent=2)

    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()

    cur.execute("DROP TABLE IF EXISTS darwin_daily_logs")
    cur.execute("DROP TABLE IF EXISTS darwin_generations")

    cur.execute(
        """
        CREATE TABLE darwin_generations (
            gen_num INTEGER PRIMARY KEY,
            codename TEXT NOT NULL,
            mandate TEXT NOT NULL,
            inherited_rules_count INTEGER NOT NULL,
            strategy_summary TEXT NOT NULL,
            survived INTEGER NOT NULL,
            status TEXT NOT NULL,
            death_hour INTEGER,
            first_sale_hour INTEGER,
            total_outreach INTEGER NOT NULL,
            total_replies INTEGER NOT NULL,
            free_samples_given INTEGER NOT NULL,
            paid_conversions INTEGER NOT NULL,
            revenue_php INTEGER NOT NULL,
            autopsy_cause TEXT NOT NULL,
            what_worked_json TEXT NOT NULL,
            what_failed_json TEXT NOT NULL,
            inherited_genome_json TEXT NOT NULL
        )
        """
    )

    cur.execute(
        """
        CREATE TABLE darwin_daily_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            gen_num INTEGER NOT NULL,
            day_num INTEGER NOT NULL,
            hour_mark INTEGER NOT NULL,
            free_tool TEXT NOT NULL,
            target_persona TEXT NOT NULL,
            action_taken TEXT NOT NULL,
            exact_copy TEXT NOT NULL,
            market_reaction TEXT NOT NULL,
            outcome_code TEXT NOT NULL,
            cash_delta_php INTEGER NOT NULL,
            cumulative_cash_php INTEGER NOT NULL,
            FOREIGN KEY (gen_num) REFERENCES darwin_generations(gen_num)
        )
        """
    )

    conn.commit()
    conn.close()
    print(f"Darwinian schema ready in {DB_PATH} | Genome reset at {ANCESTRAL_PATH}")


if __name__ == "__main__":
    main()
