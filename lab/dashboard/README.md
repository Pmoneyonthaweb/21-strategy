# 52 Research Observatory

Watch an existing decision-lab discovery campaign in your browser. The dashboard reads the current campaign, heartbeat and completed-pair checkpoint files. The research runner owns all campaign writes.

## Open the live dashboard

From the repository directory on the same computer as the discovery runner, run the following command with Node.js 22 or newer.

```sh
node lab/dashboard/server.mjs --campaign lab/runtime/discovery-trial-24h
```

Open http://127.0.0.1:52153. Leave the command running while using the dashboard. Closing it stops the dashboard server. The research runner has its own lifecycle. Use `--port 52154` if another process occupies the default port. An absolute campaign directory works too.

The dashboard refreshes every three seconds while its tab is visible. Each completed deck pair advances the observed shard progress, even between campaign-level writes. After two minutes without a new write, a running campaign receives a quiet-checkpoint warning. This warning alone cannot establish whether the runner has stalled.

## Views

- Mission control shows generation winners, the best screening candidate, resource limits and current shard progress.
- Candidate explorer supports search, filtering, sorting and pages of results. Open a candidate for its hypothesis, parameters, lineage and performance.
- Each candidate's screening, validation and completed confirmation results have separate tabs. Confidence intervals come from saved campaign results at the recorded alpha. In-progress means are descriptive and have no dashboard-generated acceptance decision.
- Performance compares the same deck pairs across baseline and candidate, including scores, lower-tail outcomes, busts, Holds, five-card 21s and recorded decision latency.
- Evolution shows parents, mutations and measured generation winners. Activity displays the saved campaign log in browser-local time.
- Export saves a campaign snapshot plus details already opened in this browser. Import opens that export as a fixed snapshot.

Confirmation outcomes stay hidden until the campaign commits its completed confirmation result. A screening lead that fails validation is labeled as failed validation. The dashboard's observation status never promotes an engine.

The campaign checkpoints contain completed deck summaries. Card-by-card board states and in-progress card placements are unavailable in this schema. Charts and tables update as real checkpoint records arrive.

## Recorded preview

The hosted preview contains the saved verification campaign at commit `7249fdf`. Its source banner identifies it as recorded. Use the local address for the active Mac campaign. The hosted preview does not receive files from your Mac automatically.

## Verify

```sh
node --test lab/dashboard/dashboard.test.mjs
```

Coverage includes an in-progress append, confirmation visibility, duplicate and conflicting checkpoints, aggregate scores, and local HTTP access.
