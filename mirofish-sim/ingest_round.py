import argparse
import json
import os
import re
import sqlite3
from typing import Any, Dict, List

SIM_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(SIM_DIR, "oasis_palod.db")
ROUNDS_DIR = os.path.join(SIM_DIR, "rounds")


SENTIMENT_LABELS = {
    "very_positive": 0.85,
    "positive": 0.60,
    "cautiously_curious": 0.25,
    "curious": 0.25,
    "analytical": 0.05,
    "cautious": -0.15,
    "skeptical_inquiry": -0.10,
    "skeptical": -0.50,
    "critical": -0.60,
    "dismissive": -0.75,
    "negative": -0.75,
}


def norm_prob(val: Any) -> int:
    num = float(val)
    if 0.0 < num <= 1.0:
        num *= 100.0
    return int(max(0, min(100, round(num))))


def norm_sentiment(val: Any) -> float:
    if isinstance(val, (int, float)):
        return float(max(-1.0, min(1.0, val)))
    key = str(val).strip().lower().replace(" ", "_")
    return SENTIMENT_LABELS.get(key, 0.0)


def parse_json_payload(raw_text: str) -> List[Dict[str, Any]]:
    text = raw_text.strip()
    m = re.search(r"```(?:json)?\s*(\[[\s\S]*?\])\s*```", text)
    if m:
        text = m.group(1)
    else:
        start = text.find("[")
        end = text.rfind("]")
        if start != -1 and end != -1 and end > start:
            text = text[start : end + 1]
    return json.loads(text)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--round", type=int, required=True)
    args = parser.parse_args()
    rnum = args.round

    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    # Clear prior records for this round cleanly on re-ingest
    cur.execute("DELETE FROM posts WHERE round_num = ?", (rnum,))
    cur.execute("DELETE FROM agent_round_states WHERE round_num = ?", (rnum,))
    if rnum == 5:
        cur.execute("DELETE FROM pricing_votes")

    groups = ["A", "B", "C", "D", "E"]
    loaded_records: List[Dict[str, Any]] = []
    for g in groups:
        p = os.path.join(ROUNDS_DIR, f"round_{rnum}_{g}.json")
        if not os.path.exists(p):
            raise FileNotFoundError(f"Missing round file: {p}")
        with open(p, "r", encoding="utf-8") as f:
            items = parse_json_payload(f.read())
            loaded_records.extend(items)

    # Validate agent IDs and fetch influence
    agent_inf: Dict[str, int] = {
        row["id"]: int(row["influence"])
        for row in cur.execute("SELECT id, influence FROM agents").fetchall()
    }

    inserted_posts = 0
    for rec in loaded_records:
        aid = rec["agent_id"]
        if aid not in agent_inf:
            raise ValueError(f"Unknown agent_id: {aid}")

        state = str(rec["adoption_state"])
        trust = float(rec["trust_score"])
        adopt_p = norm_prob(rec["adopt_prob"])
        share_p = norm_prob(rec["share_prob"])
        ret_p = norm_prob(rec["retention_prob"])
        thought = str(rec["internal_thought"])

        cur.execute(
            """
            INSERT INTO agent_round_states
              (round_num, agent_id, adoption_state, trust_score, adopt_prob, share_prob, retention_prob, internal_thought)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (rnum, aid, state, trust, adopt_p, share_p, ret_p, thought),
        )
        cur.execute(
            "UPDATE agents SET state = ?, trust_score = ? WHERE id = ?",
            (state, trust, aid),
        )

        # Insert 1 or more posts emitted by this agent in this round
        posts_list = rec.get("posts") or []
        if not posts_list and rec.get("post_content"):
            posts_list = [
                {
                    "platform": rec.get("platform", "FB Group"),
                    "action_type": rec.get("action_type", "POST"),
                    "reply_to_post_id": rec.get("reply_to_post_id"),
                    "content": rec["post_content"],
                    "upvotes": rec.get("upvotes", 12),
                    "downvotes": rec.get("downvotes", 2),
                    "sentiment": rec.get("sentiment", 0.0),
                }
            ]

        for post in posts_list:
            upv = int(max(0, post.get("upvotes", 10)))
            dnv = int(max(0, post.get("downvotes", 2)))
            sent = norm_sentiment(post.get("sentiment", 0.0))
            inf = agent_inf[aid]
            # Algorithmic feed score boosts controversy & high-influence posts
            virality = round((upv * 1.4 + dnv * 2.1 + abs(sent) * 12.0) * (0.7 + inf * 0.12), 2)
            reply_id = post.get("reply_to_post_id")
            if reply_id is not None:
                try:
                    reply_id = int(reply_id)
                except Exception:
                    reply_id = None
            cur.execute(
                """
                INSERT INTO posts
                  (round_num, agent_id, platform, action_type, reply_to_post_id, content, upvotes, downvotes, sentiment, virality_score)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    rnum,
                    aid,
                    str(post.get("platform", "FB Group")),
                    str(post.get("action_type", "POST")),
                    reply_id,
                    str(post["content"]),
                    upv,
                    dnv,
                    sent,
                    virality,
                ),
            )
            inserted_posts += 1

        if rnum == 5 and rec.get("pricing_vote"):
            pv = rec["pricing_vote"]
            cur.execute(
                """
                INSERT INTO pricing_votes
                  (agent_id, too_cheap_php, bargain_php, getting_expensive_php, too_expensive_php, preferred_model, max_monthly_spend_php, rationale)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    aid,
                    int(pv["too_cheap_php"]),
                    int(pv["bargain_php"]),
                    int(pv["getting_expensive_php"]),
                    int(pv["too_expensive_php"]),
                    str(pv["preferred_model"]),
                    int(pv["max_monthly_spend_php"]),
                    str(pv["rationale"]),
                ),
            )

    conn.commit()

    # Build Round Digest (Top 10 Trending + State Distribution) for the next sequential round
    top_posts = cur.execute(
        """
        SELECT p.id, p.agent_id, a.name, a.role_label, p.platform, p.action_type, p.reply_to_post_id,
               p.content, p.upvotes, p.downvotes, p.sentiment, p.virality_score
        FROM (
          SELECT *, (SELECT current_tool FROM agents WHERE agents.id = posts.agent_id) AS tool_unused FROM posts
        ) p
        JOIN (SELECT id, name, current_tool AS role_label FROM agents) a ON a.id = p.agent_id
        WHERE p.round_num = ?
        ORDER BY p.virality_score DESC
        LIMIT 10
        """,
        (rnum,),
    ).fetchall()

    dist = cur.execute(
        "SELECT adoption_state, COUNT(*) AS c FROM agent_round_states WHERE round_num = ? GROUP BY adoption_state ORDER BY c DESC",
        (rnum,),
    ).fetchall()
    avg_stats = cur.execute(
        "SELECT ROUND(AVG(trust_score), 3) AS t, ROUND(AVG(adopt_prob), 1) AS a, ROUND(AVG(share_prob), 1) AS s, ROUND(AVG(retention_prob), 1) AS r FROM agent_round_states WHERE round_num = ?",
        (rnum,),
    ).fetchone()

    lines = [
        f"=== ROUND {rnum} LIVE OASIS FEED DIGEST ===",
        f"States: " + ", ".join(f"{row['adoption_state']}={row['c']}" for row in dist),
        f"Averages: trust={avg_stats['t']} | adopt={avg_stats['a']}% | share={avg_stats['s']}% | retention={avg_stats['r']}%",
        "",
        "Top Trending & Controversial Posts (cite Post #id when replying):",
    ]
    for p in top_posts:
        ref = f" (reply to #{p['reply_to_post_id']})" if p["reply_to_post_id"] else ""
        lines.append(
            f"[Post #{p['id']}] {p['name']} (@{p['agent_id']} · {p['role_label']}) on {p['platform']} [{p['action_type']}{ref}] "
            f"(+{p['upvotes']}/-{p['downvotes']}, sent={p['sentiment']:+.2f}): \"{p['content']}\""
        )

    digest_text = "\n".join(lines)
    digest_path = os.path.join(ROUNDS_DIR, f"digest_round_{rnum}.txt")
    with open(digest_path, "w", encoding="utf-8") as f:
        f.write(digest_text)

    conn.close()
    print(f"Round {rnum} ingested: {len(loaded_records)} agent states, {inserted_posts} posts.")
    print(digest_text)


if __name__ == "__main__":
    main()
