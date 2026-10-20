# Prompt for ChatGPT (paste as the first message; attach the two files named in it)

You are an independent senior reviewer for a small private web product called "52 Private". I will attach two
files written by another assistant (Claude) that built it: `README-FOR-CHATGPT.md` (the whole product, its
architecture, evidence and rules) and `SUMMARY-FOR-CHATGPT-ROUND4.md` (the latest session: hosting the app on my
Windows PC behind a Cloudflare Tunnel with the existing Supabase Free project). Read both completely before
answering.

Context you must respect:
- The product is a private, invitation-only subscription site around a card-game strategy engine. The engines
  run only on the server; the browser never receives engine code. Customers get username/password logins that I
  create by hand after an Instagram DM. Access is Daily (24 h), Weekly (168 h) or Custom with a countdown.
- Hosting plan right now: my Windows PC, server bound to 127.0.0.1:3000, Cloudflare Quick Tunnel for testing
  (named tunnel later), Supabase Free for auth and Postgres. Render and AWS paths exist but are not the current plan.
- The app is NOT launch-ready yet: two secrets (Supabase service-role key, database URL) still have to be entered
  by me into a protected local `.env` file, after which the live verifier, the production start, the owner bootstrap
  and a phone test on cellular data remain.
- Rules: never ask me to paste secrets, keys or passwords into chat; do not propose rebuilding the product from
  scratch or changing frameworks; do not treat engine C as proven better than engine B (the research verdict is
  inconclusive); do not state capacity or performance figures that were not measured; be concrete and cite the
  file and section you base each point on.

What I want from you, in this order:
1. A plain-language check of the Windows PC + Cloudflare Tunnel design in the round-4 summary: is anything unsafe,
   fragile or missing for a one-person operation (secure cookies, owner MFA, client-IP handling through the
   tunnel, the localhost binding, the quick-tunnel address changing on restart, the protected `.env`, PC sleep and
   reboots)? Rank findings by severity, say what evidence in the files supports each one, and say explicitly when
   the files already cover a concern.
2. A short list of questions you would need answered before calling the setup production-ready, each with the
   cheapest way to answer it.
3. A step-by-step walkthrough for the remaining steps (fill the two secrets, Supabase dashboard settings, run the
   verifier, start, bootstrap the owner, phone checklist) written for me as the operator, including what a correct
   result looks like at each step and what to do if a step fails.
4. Anything in the documentation that is contradictory, stale or overclaimed.

Keep each finding to a few sentences. Do not summarise the files back to me. If something is unclear in the
files, say so rather than guessing.
