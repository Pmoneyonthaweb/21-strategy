"""CAPACITY / LABEL-NOISE DIAGNOSTIC on exported rows (maze/scripts/exportRows.ts).
Question: is the leaf model's remaining error limited by the model (features / linear form) or by the labels?
 * noise-corrected error: E[(y − f)²] − E[varQ]   (varQ = sampling variance of the label mean; exact labels have 0)
 * within-decision (centred) version: what decides moves – each sample's actions are centred on their mean, label
   noise of a centred value is approximated by varQ·(1 − 1/k) (CRN correlations make this an upper bound on noise)
 * residual fits of v1c's error on TRAIN games, judged on VAL games: (a) linear in the 103 features + 48 lane inputs
   per phase (ridge), (b) a small MLP (numpy, 1 hidden layer) on the same inputs + phase one-hot.
If (b) removes much more held-out centred error than (a) and both remove a real share of the noise-corrected error,
model capacity is a bottleneck; if neither removes much, the labels (or their quantity) are.
  python3 maze/scripts/diagCapacity.py <rows prefix>
"""
import json, sys
import numpy as np
pre = sys.argv[1]
meta = json.load(open(pre + '.json'))
X = np.fromfile(pre + '.f32', dtype=np.float32).reshape(-1, meta['width']).astype(np.float64)
C = {c: i for i, c in enumerate(meta['columns'])}
sample, split, kind, phase, n, y, varQ = (X[:, C[k]] for k in ('sample', 'split', 'kind', 'phase', 'n', 'y', 'varQ'))
preds = {c[5:]: X[:, i] for c, i in C.items() if c.startswith('pred:')}
feat = X[:, C['lane0']:]
sid = sample.astype(int)
def centred(v):
    s = np.bincount(sid, v); k = np.bincount(sid); return v - (s / np.maximum(k, 1))[sid]
kcnt = np.bincount(sid)[sid]
yc = centred(y); noise_c = varQ * (1 - 1 / kcnt)
stage = np.select([n >= 36, n >= 24, n >= 12], ['early', 'mid', 'late'], 'end')
def report(mask, label):
    out = [f"{label:<16} rows {mask.sum():6d}"]
    for m, f in preds.items():
        e = y[mask] - f[mask]; ec = yc[mask] - centred(f)[mask]
        out.append(f"{m}: level rmse {np.sqrt(np.mean(e**2)):6.0f} noise-corr {np.sqrt(max(0, np.mean(e**2 - varQ[mask]))):5.0f} bias {np.mean(e):+6.0f} | centred rmse {np.sqrt(np.mean(ec**2)):5.0f} noise-corr {np.sqrt(max(0, np.mean(ec**2 - noise_c[mask]))):5.0f}")
    print(' · '.join(out))
val = split == 1
print('== VALIDATION (source game % 10 == 7) – error of each model against the labels')
report(val, 'all')
for st in ('early', 'mid', 'late', 'end'): report(val & (stage == st), st)
for kk, nm in ((0, 'exact'), (1, 'rollout'), (2, 'trunc')): report(val & (kind == kk), nm)
print('label noise (mean varQ, val): level', f"{np.mean(varQ[val]):.0f} (sd {np.sqrt(np.mean(varQ[val])):.0f})", '· centred', f"{np.mean(noise_c[val]):.0f} (sd {np.sqrt(np.mean(noise_c[val])):.0f})")

# ---- residual fits of the v1c error -------------------------------------------------------------------------------
base = preds['maze-lin-v1c']
r_c = yc - centred(base)                               # centred residual: what v1c gets wrong BETWEEN actions
w = 1 / (noise_c + 60.0 ** 2)
tr = split == 0
Z = np.hstack([feat, np.eye(6)[phase.astype(int)]])
mu = Z[tr].mean(0); sd = Z[tr].std(0) + 1e-9
Zs = (Z - mu) / sd
def centred_mat(M):
    S = np.zeros((sid.max() + 1, M.shape[1])); np.add.at(S, sid, M); return M - (S / np.maximum(np.bincount(sid), 1)[:, None])[sid]
Zc = centred_mat(Zs)
def heldout(pred, label):
    e0 = r_c[val]; e1 = r_c[val] - pred[val]
    gain = np.mean(w[val] * e0**2) - np.mean(w[val] * e1**2)
    print(f"{label:<44} held-out centred MSE {np.mean(e0**2):9.0f} → {np.mean(e1**2):9.0f} (noise floor ≈ {np.mean(noise_c[val]):.0f}); weighted gain {gain/np.mean(w[val]*e0**2)*100:+.2f} %")
# (a) per-phase ridge on centred inputs
for lam in (10.0, 100.0, 1000.0):
    pa = np.zeros_like(y)
    for p in range(6):
        m = tr & (phase == p)
        if m.sum() < 50: continue
        A = Zc[m].T @ (Zc[m] * w[m, None]) + lam * np.eye(Z.shape[1]) * np.mean(w[m]); b = Zc[m].T @ (w[m] * r_c[m])
        beta = np.linalg.solve(A, b); mp = phase == p; pa[mp] = Zc[mp] @ beta
    heldout(pa, f'(a) linear residual fit, ridge {lam:g}')
# (b) one-hidden-layer MLP fitted to centred residuals (difference-preserving: predict per action, centre per sample)
rng = np.random.default_rng(1)
for H, wd in ((32, 1e-3), (64, 1e-2)):
    W1 = rng.normal(0, 1 / np.sqrt(Z.shape[1]), (Z.shape[1], H)); b1 = np.zeros(H); W2 = np.zeros(H)
    lr = 3e-3; m1 = [np.zeros_like(W1), np.zeros_like(b1), np.zeros_like(W2)]; v1 = [np.zeros_like(W1), np.zeros_like(b1), np.zeros_like(W2)]
    idx_tr = np.where(tr)[0]; scale = np.std(r_c[tr])
    best = (np.inf, None)
    for ep in range(60):
        h = np.maximum(0, Zs @ W1 + b1); out = h @ W2
        oc = centred(out)
        # gradient of weighted centred MSE on train rows (centering is linear: grad passes through centring)
        g = np.zeros_like(y); g[tr] = 2 * w[tr] * (oc[tr] - r_c[tr] / scale) / tr.sum()
        g = centred(g)
        gW2 = h.T @ g + wd * W2; gh = np.outer(g, W2) * (h > 0); gW1 = Zs.T @ gh + wd * W1; gb1 = gh.sum(0)
        for k, (P, G) in enumerate(((W1, gW1), (b1, gb1), (W2, gW2))):
            m1[k] = .9 * m1[k] + .1 * G; v1[k] = .999 * v1[k] + .001 * G * G
            P -= lr * (m1[k] / (1 - .9 ** (ep + 1))) / (np.sqrt(v1[k] / (1 - .999 ** (ep + 1))) + 1e-8)
        vl = np.mean(w[val] * (r_c[val] - oc[val] * scale) ** 2)
        if vl < best[0]: best = (vl, oc * scale)
    heldout(best[1], f'(b) MLP {H} hidden, wd {wd:g} (best epoch on val = optimistic)')
