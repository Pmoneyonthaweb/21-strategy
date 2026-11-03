//! maze-solve: exact maze values for positions given as JSON lines on stdin (contract `maze-state/1`).
//!
//!   maze-solve --rules maze/config/rules-r130489e2.json [--unsafe] [--max-expanded N] < requests.jsonl > results.jsonl
//!
//! request : {"id":"…","kind":"chance"|"decision","card":r,"state":{…maze-state/1…}}
//! response: {"id":"…","status":"exact"|"incomplete"|"error","value":v | "actions":[{"hold":h|null,"target":t,"value":v}],
//!            "expanded":k,"ms":t,"label":"exact-expectimax/1"}
//! Values are expected ADDITIONAL points (a decision value includes the action's own reward). `incomplete` carries no
//! number: an unfinished solve is never reported as exact.
use maze_core::{Rules, SolveLimits, SolveStatus, Solver, State};
use maze_core::state::StateJson;
use serde_json::{json, Value};
use std::io::{BufRead, Write};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let get = |k: &str| args.iter().position(|a| a == k).and_then(|i| args.get(i + 1)).cloned();
    let rules_path = get("--rules").unwrap_or_else(|| "maze/config/rules-r130489e2.json".into());
    let rules = Rules::from_file(&rules_path).unwrap_or_else(|e| {
        eprintln!("maze-solve: {e}");
        std::process::exit(2)
    });
    let mut limits = SolveLimits::default();
    if let Some(m) = get("--max-expanded") {
        limits.max_expanded = m.parse().expect("--max-expanded");
    }
    let safe_only = !args.iter().any(|a| a == "--unsafe");
    let mut solver = Solver::new(rules.clone(), safe_only, limits);
    let stdin = std::io::stdin();
    let mut out = std::io::BufWriter::new(std::io::stdout());
    for line in stdin.lock().lines() {
        let line = line.expect("stdin");
        if line.trim().is_empty() {
            continue;
        }
        let req: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(e) => {
                writeln!(out, "{}", json!({"status":"error","error":format!("bad JSON: {e}")})).unwrap();
                continue;
            }
        };
        let id = req.get("id").cloned().unwrap_or(Value::Null);
        let resp = (|| -> Result<Value, String> {
            let sj: StateJson = serde_json::from_value(req.get("state").cloned().ok_or("missing state")?).map_err(|e| e.to_string())?;
            let s = State::from_json(&sj, &rules)?;
            let kind = req.get("kind").and_then(|k| k.as_str()).unwrap_or("chance");
            let t0 = std::time::Instant::now();
            if kind == "decision" {
                let r = req.get("card").and_then(|c| c.as_u64()).ok_or("decision needs card")? as usize;
                if r > 9 {
                    return Err("card must be a rank index 0..9".into());
                }
                let (st, acts) = solver.decision(&s, r);
                let actions: Vec<Value> = acts.iter().map(|(a, v)| json!({"hold": a.hold, "target": a.target, "value": v})).collect();
                Ok(json!({"id":id,"status": if st == SolveStatus::Exact {"exact"} else {"incomplete"},
                    "actions": actions, "expanded": solver.expanded, "memo": solver.memo_len(),
                    "ms": t0.elapsed().as_secs_f64()*1000.0, "label":"exact-expectimax/1", "safeOnly": safe_only}))
            } else {
                let (st, v) = solver.chance(&s);
                Ok(json!({"id":id,"status": if st == SolveStatus::Exact {"exact"} else {"incomplete"},
                    "value": v, "expanded": solver.expanded, "memo": solver.memo_len(),
                    "ms": t0.elapsed().as_secs_f64()*1000.0, "label":"exact-expectimax/1", "safeOnly": safe_only}))
            }
        })();
        let resp = resp.unwrap_or_else(|e| json!({"id":id,"status":"error","error":e}));
        writeln!(out, "{resp}").unwrap();
        out.flush().unwrap();
    }
}
