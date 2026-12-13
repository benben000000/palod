"""
Local MiroFish OASIS Simulation Server for Palod (http://localhost:3005)
Serves `dashboard.html` + live SQLite & Monte Carlo JSON APIs.
"""

import json
import os
import sqlite3
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from monte_carlo_engine import compute_whatif

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "oasis_palod.db")
ANALYTICS_PATH = os.path.join(BASE_DIR, "analytics_summary.json")
DASHBOARD_PATH = os.path.join(BASE_DIR, "dashboard.html")
PORT = 3005


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def load_analytics() -> dict:
    with open(ANALYTICS_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def query_graph() -> dict:
    conn = get_conn()
    kg_nodes = [dict(r) for r in conn.execute("SELECT * FROM kg_nodes").fetchall()]
    kg_edges = [dict(r) for r in conn.execute("SELECT * FROM kg_edges").fetchall()]
    agents = [dict(r) for r in conn.execute("SELECT * FROM agents").fetchall()]
    r5 = {
        r["agent_id"]: dict(r)
        for r in conn.execute("SELECT * FROM agent_round_states WHERE round_num = 5").fetchall()
    }
    conn.close()
    for a in agents:
        st = r5.get(a["id"], {})
        a["r5_state"] = st.get("adoption_state", a.get("state"))
        a["r5_trust"] = st.get("trust_score", a.get("trust_score"))
        a["r5_adopt_prob"] = st.get("adopt_prob", 0)
        a["r5_ret_prob"] = st.get("retention_prob", 0)
    return {"kg_nodes": kg_nodes, "kg_edges": kg_edges, "agents": agents}


def query_rounds() -> dict:
    conn = get_conn()
    posts = [
        dict(r)
        for r in conn.execute(
            """
            SELECT p.*, a.name AS agent_name, a.segment, a.group_code, a.tax_regime, a.monthly_rev_php
            FROM posts p
            JOIN agents a ON a.id = p.agent_id
            ORDER BY p.round_num ASC, (p.upvotes - p.downvotes) DESC, p.id ASC
            """
        ).fetchall()
    ]
    states = [
        dict(r)
        for r in conn.execute(
            """
            SELECT s.*, a.name AS agent_name, a.segment, a.group_code
            FROM agent_round_states s
            JOIN agents a ON a.id = s.agent_id
            ORDER BY s.round_num ASC, a.rowid ASC
            """
        ).fetchall()
    ]
    conn.close()
    return {"posts": posts, "agent_round_states": states}


def query_agents() -> dict:
    conn = get_conn()
    agents = [dict(r) for r in conn.execute("SELECT * FROM agents ORDER BY rowid").fetchall()]
    states = [dict(r) for r in conn.execute("SELECT * FROM agent_round_states ORDER BY round_num").fetchall()]
    votes = {r["agent_id"]: dict(r) for r in conn.execute("SELECT * FROM pricing_votes").fetchall()}
    posts = [dict(r) for r in conn.execute("SELECT * FROM posts ORDER BY round_num, id").fetchall()]
    conn.close()

    by_agent_states = {}
    for s in states:
        by_agent_states.setdefault(s["agent_id"], []).append(s)
    by_agent_posts = {}
    for p in posts:
        by_agent_posts.setdefault(p["agent_id"], []).append(p)

    for a in agents:
        aid = a["id"]
        a["history"] = by_agent_states.get(aid, [])
        a["pricing_vote"] = votes.get(aid)
        a["posts"] = by_agent_posts.get(aid, [])
    return {"agents": agents}


def query_darwin() -> dict:
    conn = get_conn()
    gens = [dict(r) for r in conn.execute("SELECT * FROM darwin_generations ORDER BY gen_num ASC").fetchall()]
    logs = [dict(r) for r in conn.execute("SELECT * FROM darwin_daily_logs ORDER BY gen_num ASC, day_num ASC").fetchall()]
    row = conn.execute("SELECT json_value FROM simulation_summary WHERE key = 'darwin_summary'").fetchone()
    conn.close()
    summary = json.loads(row["json_value"]) if row else {}
    for g in gens:
        g["what_worked"] = json.loads(g.pop("what_worked_json", "[]"))
        g["what_failed"] = json.loads(g.pop("what_failed_json", "[]"))
        g["inherited_genome"] = json.loads(g.pop("inherited_genome_json", "[]"))
    return {
        "generations": gens,
        "daily_logs": logs,
        "ancestral_memory": summary.get("ancestral_memory", []),
        "survival_monte_carlo": summary.get("survival_monte_carlo", {}),
    }


def query_agent_discovery() -> dict:
    conn = get_conn()
    candidates = [dict(r) for r in conn.execute("SELECT * FROM agent_discovery_candidates ORDER BY rank_order ASC").fetchall()]
    votes = [
        dict(r)
        for r in conn.execute(
            """
            SELECT v.*, a.name AS agent_name, a.group_code, a.segment, a.tax_regime, a.monthly_rev_php
            FROM agent_discovery_votes v
            JOIN agents a ON a.id = v.agent_id
            ORDER BY v.candidate_code ASC, a.rowid ASC
            """
        ).fetchall()
    ]
    debates = [
        dict(r)
        for r in conn.execute(
            """
            SELECT d.*, a.name AS agent_name, a.group_code, a.segment, a.location, a.current_tool
            FROM agent_discovery_debates d
            JOIN agents a ON a.id = d.agent_id
            ORDER BY d.id ASC
            """
        ).fetchall()
    ]
    row = conn.execute("SELECT json_value FROM simulation_summary WHERE key = 'agent_discovery_summary'").fetchone()
    conn.close()
    summary = json.loads(row["json_value"]) if row else {}
    for c in candidates:
        c["three_action_cards"] = json.loads(c.pop("three_action_cards_json", "[]"))
    for d in debates:
        d["top3_impulse"] = json.loads(d.pop("top3_impulse_json", "[]"))
    return {
        "candidates": candidates,
        "votes": votes,
        "debates": debates,
        "summary": summary,
    }


def query_darwin_50k() -> dict:
    conn = get_conn()
    gens = [dict(r) for r in conn.execute("SELECT * FROM darwin_50k_generations ORDER BY gen_num ASC").fetchall()]
    logs = [dict(r) for r in conn.execute("SELECT * FROM darwin_50k_daily_logs ORDER BY gen_num ASC, day_num ASC").fetchall()]
    row = conn.execute("SELECT json_value FROM simulation_summary WHERE key = 'darwin_50k_summary'").fetchone()
    conn.close()
    summary = json.loads(row["json_value"]) if row else {}
    for g in gens:
        g["what_worked"] = json.loads(g.pop("what_worked_json", "[]"))
        g["what_failed"] = json.loads(g.pop("what_failed_json", "[]"))
        g["inherited_genome"] = json.loads(g.pop("inherited_genome_json", "[]"))
    return {
        "generations": gens,
        "daily_logs": logs,
        "ancestral_memory": summary.get("ancestral_memory", []),
        "survival_monte_carlo": summary.get("survival_monte_carlo", {}),
    }


def query_agent_discovery() -> dict:
    conn = get_conn()
    candidates = [dict(r) for r in conn.execute("SELECT * FROM agent_discovery_candidates ORDER BY rank_order ASC").fetchall()]
    votes = [
        dict(r)
        for r in conn.execute(
            """
            SELECT v.*, a.name AS agent_name, a.group_code, a.segment, a.tax_regime, a.monthly_rev_php
            FROM agent_discovery_votes v
            JOIN agents a ON a.id = v.agent_id
            ORDER BY v.candidate_code ASC, a.rowid ASC
            """
        ).fetchall()
    ]
    debates = [
        dict(r)
        for r in conn.execute(
            """
            SELECT d.*, a.name AS agent_name, a.group_code, a.segment, a.location, a.current_tool
            FROM agent_discovery_debates d
            JOIN agents a ON a.id = d.agent_id
            ORDER BY d.id ASC
            """
        ).fetchall()
    ]
    row = conn.execute("SELECT json_value FROM simulation_summary WHERE key = 'agent_discovery_summary'").fetchone()
    conn.close()
    summary = json.loads(row["json_value"]) if row else {}
    for c in candidates:
        c["three_action_cards"] = json.loads(c.pop("three_action_cards_json", "[]"))
    for d in debates:
        d["top3_impulse"] = json.loads(d.pop("top3_impulse_json", "[]"))
    return {
        "candidates": candidates,
        "votes": votes,
        "debates": debates,
        "summary": summary,
    }


class MiroFishHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:
        return  # Keep console clean when running as daemon

    def send_json(self, payload: dict, status: int = HTTPStatus.OK) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_html(self, path: str) -> None:
        with open(path, "rb") as f:
            body = f.read()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        route = parsed.path

        try:
            if route == "/" or route == "/index.html":
                self.send_html(DASHBOARD_PATH)
            elif route == "/api/health":
                self.send_json({"ok": True, "service": "mirofish-oasis-palod", "port": PORT})
            elif route == "/api/summary":
                self.send_json(load_analytics())
            elif route == "/api/graph":
                self.send_json(query_graph())
            elif route == "/api/rounds":
                self.send_json(query_rounds())
            elif route == "/api/agents":
                self.send_json(query_agents())
            elif route == "/api/darwin":
                self.send_json(query_darwin())
            elif route == "/api/darwin50k":
                self.send_json(query_darwin_50k())
            elif route == "/api/agent-discovery":
                self.send_json(query_agent_discovery())
            elif route == "/api/whatif":
                qs = parse_qs(parsed.query)
                price = float(qs.get("price", ["79"])[0])
                validity = int(qs.get("validity_days", ["7"])[0])
                rollover = qs.get("rollover", ["1"])[0] in ("1", "true", "yes")
                qrph = qs.get("qrph", ["1"])[0] in ("1", "true", "yes")
                delete_btn = qs.get("delete_btn", ["1"])[0] in ("1", "true", "yes")
                b2b_pack = qs.get("b2b_pack", ["1"])[0] in ("1", "true", "yes")
                b2b_price = float(qs.get("b2b_price", ["499"])[0])
                price = max(15.0, min(599.0, price))
                validity = max(1, min(30, validity))
                b2b_price = max(199.0, min(2500.0, b2b_price))
                res = compute_whatif(
                    price_php=price,
                    validity_days=validity,
                    rollover=rollover,
                    qrph_enabled=qrph,
                    delete_shield=delete_btn,
                    b2b_wallet=b2b_pack,
                    b2b_price_php=b2b_price,
                )
                self.send_json(res)
            else:
                self.send_json({"error": "Not found"}, status=HTTPStatus.NOT_FOUND)
        except Exception as exc:
            self.send_json({"error": str(exc)}, status=HTTPStatus.INTERNAL_SERVER_ERROR)


def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", PORT), MiroFishHandler)
    print(f"MiroFish OASIS Simulation Server listening on http://127.0.0.1:{PORT}")
    server.serve_forever()


if __name__ == "__main__":
    main()
