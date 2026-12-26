# Twiggy Genie

Simulated food ordering app with 120 restaurants and 3,000 dishes. Node 22.11 and npm were used on Windows. SQLite is experimental on this runtime.

[Open Twiggy Genie](https://twiggy-genie-3sh8.onrender.com) | [Service health](https://twiggy-genie-3sh8.onrender.com/healthz) | MCP endpoint `https://twiggy-genie-3sh8.onrender.com/mcp` (bearer required)

**Try it** with the one-click demo. It creates a fresh vegetarian Bengaluru profile with a ₹500 budget. Try “Show recommendations for right now”, select an option and review the total before confirming. No payment or real food delivery takes place.

## Deployment

[Open the Render blueprint](https://dashboard.render.com/blueprint/new?repo=https://github.com/rapolusriharsha-netizen/twiggy-genie) or deploy the repository as a Node 22 web service. Health check is GET /healthz. Set HOST to 0.0.0.0, NODE_ENV to production and PUBLIC_ORIGIN to the exact HTTPS origin for a custom domain. Render's default external URL is detected automatically. Preserve the Authorization header and disable proxy buffering for SSE.

The Render blueprint requires DATABASE_URL in the host environment and sets REQUIRE_POSTGRES=1 so a missing credential stops startup. Use a dedicated TLS Postgres database. No secret belongs in the repo. Without these settings, local development defaults to SQLite. Free hosting can sleep, so allow extra time for the first request. The health route is a process check and does not keep Postgres awake. Test database access with the demo.

## Boundary tests

Run `npm run boundaries` locally. To test the public deployment, run `npm run boundaries -- --live`. This creates synthetic users, places two simulated orders and cancels both. The test uses the official MCP client and the chat endpoint. It checks restaurant and dish rating cutoffs, travel time at known coordinates, multi-item ETA, strict intersections of diet and allergy filters, duplicate quantities, atomic cart rejection and the ₹2,000 approval boundary. Chat interprets “rated 4.7+” as a minimum restaurant rating. “Within 30 minutes” includes minute 30, while “under 30 minutes” excludes it.

## Security checks

Run `node security.test.mjs` on a clean local checkout. It starts an isolated in-memory server with a shortened test-only ticket lifetime. It checks disallowed browser origins, access to private paths, invalid request bodies, cross-user confirmation use, expiry, concurrent replay and session revocation. Production tickets last five minutes. Other suites cover cart isolation, guardrails and group access. Run `npm audit` and `gitleaks git --redact` before publishing. These checks cannot guarantee security. Use synthetic accounts for the public demo.

## Run
Run `npm ci`, then `npm start`. Visit http://127.0.0.1:3000 and create an account with a unique email, 10+ character password and your preferences. No shared password is seeded. Try Bengaluru, veg, ₹1000, then “masala dosa”, “make it two”, “yes”. Use only simulated data. No purchase or delivery happens.

The server reads environment variables directly. See .env.example. The default database persists locally. Keep the server on loopback for development.

## MCP and HTTP
In PowerShell obtain a disposable test login and inspect the same menu tools as the web app.

```powershell
$base = 'http://127.0.0.1:3000'
$login = Invoke-RestMethod "$base/api/eval/token" -Method Post -ContentType application/json -Body '{"diet":"veg","city":"Bengaluru","allergens":["peanut"],"budget":500}'
$headers = @{Authorization="Bearer $($login.token)"}
Invoke-RestMethod "$base/api/tools/search_restaurants" -Headers $headers -Method Post -ContentType application/json -Body '{}'
```

Use Streamable HTTP at /mcp with Authorization Bearer followed by the token. Tokens last 24 hours. POST /api/tools/{name} uses identical JSON inputs. Discover schemas with tools/list. Use search_restaurants, get_menu (restaurant_id), add_to_cart (dish_id, quantity), view_cart, set_cart (items), preview_order, place_order (confirmation_id), track_order and cancel_order (order_id). Show the preview and wait for approval. Above ₹2000 obtain another explicit approval and pass second_confirmation true. GET and PUT /api/profile read or replace the profile. Updating clears the cart. Optional numeric lat and lng select a delivery point. Supported allergen codes are peanut, tree_nut, dairy, gluten, soy, shellfish and egg.

## Local AI

Try the demo on the home page for a fresh vegetarian Bengaluru session. Pick “Spicy under ₹300” and expand the tool trace. To install the optional CPU model after cloning, run `pwsh -File install-model.ps1` in the project directory. This downloads about 491 MB from the [Qwen repository](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF) and checks its SHA-256. No API key is needed.

For limited memory, set TWIGGY_MODEL=small before npm start. The startup script downloads [SmolLM2 135M](https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF) and verifies its pinned SHA-256. On Render a failed download leaves deterministic ordering available. The planner extracts constraints with rules. Qwen 2.5 0.5B Instruct ranks up to four eligible dishes when several match. It cannot approve an order. The server uses the first eligible result if the model is busy, missing, fails or takes over five seconds. “Wait longer for local AI” raises that request's limit to 60 seconds. The trace identifies the chosen path. Use `TWIGGY_MODEL=off` to disable inference. Voice input is optional and may use a browser vendor service.

## Conversation, memory and speech

Use a registered account across sign-ins. Each demo creates an independent guest. Try these flows in separate carts.

* “Show South Indian options” → “the second one” → “make it two” → “preview” → “yes”.
* With enough budget, try “2 masala dosa and 1 idli”, “remove dosa” and “make idli two”. Additions must be available from the same restaurant. A new standalone request replaces the cart on success.
* “Remember I prefer mild South Indian food” saves a ranking preference. “My usual” previews the most recent non-cancelled order after checking current restrictions. “Forget everything” clears preferences and excludes older orders from recommendations. Order records and the safety profile remain intact.
* “Mujhe 300 ke andar kuch teekha chahiye bina peanut”, “kam teekha”, “nahi”. Hindi examples include “मुझे मसाला डोसा चाहिए” and “दो कर दो”. Supported phrases cover common requests, quantities, spice, some exclusions and approval. Unfamiliar phrasing can be misunderstood.
* Choose English or Hinglish, click Speak, review the editable draft and press Send. Automatic mode uses English recognition. The Hinglish setting requests Hindi recognition. Click Listen or enable Read replies aloud. Voice input needs a supported browser, permission and localhost or HTTPS. Browser speech services may process audio remotely. No transcript can submit itself.

The selected model handles food questions, chooses read-only conversation actions and ranks eligible dishes. The planner keeps a short session history. Checkout and cart constraints run in code. Generated answers can be wrong and should never be used as allergy advice. Saved preferences are soft ranking signals. A saved profile is the authoritative source for exclusions.

## Shared baskets, live orders and meal suggestions

1. Open the demo, select **Start a group order**, choose a restaurant and create an invitation. The shared basket starts empty. The host's total budget covers everyone.
2. Open the link in a separate private browser session, sign in or use a new demo and choose **Join group**. The demo is in Bengaluru. Other cities require a matching account. Localhost links only work on the same computer until deployment.
3. Each participant can add dishes and remove their own picks. The group uses the intersection of member profiles and a single restaurant. People see dish quantities and guest labels. Each participant's subtotal must fit their own budget. The invitation expires after one hour and admits up to 12 people including the host. Treat the link as private.
4. **Review group order** closes the basket and replaces the host's personal cart after acknowledgment. The host reviews the total in Genie and replies yes. Above ₹2,000 another affirmative turn is required. After transfer this is a personal cart. Later edits follow the host's profile, so review changes with the group.
5. An authenticated SSE stream pushes order transitions to the host's chat and receipt. The simulator advances every 30 seconds and reaches delivery after two minutes. Cancellation is available before preparation. Menu ETAs use the normal simulated travel and prep estimates.

Use the meal button or ask “Show recommendations for right now under 300”. India time selects breakfast from 05:00, lunch from 11:00, snacks from 15:00, dinner from 18:00 and late-night picks from 23:00. Time affects ranking after eligibility checks. Suggestions leave the cart unchanged until a selection.

## Real MCP Inspector check

The official MCP Inspector CLI 1.0.10 verified typed discovery and all eight required tools against an isolated local Streamable HTTP server on port 39902. Its test exercised two bearer tokens, rejected excessive quantities over budget, invalid approval and cross-user tracking, then tracked and cancelled a simulated order. The normal SDK suite separately checks stale previews, replay and the second approval. Inspector 1.x is deprecated. The pinned CLI is only a reproducibility tool and is excluded from runtime dependencies.

Run these PowerShell commands from the project folder. Only use synthetic profiles because CLI headers can be visible to local process inspection.

```powershell
$env:INSPECTOR_DIR = Join-Path ([IO.Path]::GetTempPath()) ('twiggy-inspector-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $env:INSPECTOR_DIR | Out-Null
Set-Content -LiteralPath (Join-Path $env:INSPECTOR_DIR 'package.json') -Value '{"private":true}'
npm.cmd install --prefix $env:INSPECTOR_DIR --ignore-scripts @modelcontextprotocol/inspector@1.0.10
npm.cmd run inspector
```

## Evaluation
Run `npm test` with ports 39876, 39879, 39901 and 39903 free. Use `npm run eval` for just the original suite. Security checks run first. The original evaluation script starts an isolated in-memory server, uses the official JS MCP client over HTTP and sends 40 supplied intents (13 distinct phrasings) to /api/chat with fresh profiles. It inspects the response, tool trace and persisted cart. It stops at preview for intent scoring. The second suite covers edits, language, sign-in persistence, isolation, forgetting, refusal, model dialogue and simulated browser speech. Set REQUIRE_MODEL=1 to require actual ranking, intent and dialogue events.

Local model-required run (60-second timeout) with Node 22.11 and node-llama-cpp 3.22.5 recorded **34/40** direct passes (85%), six unavailable requests handled separately, zero detected violations, 6.775 tool calls per case and 227.00 ms mean chat latency. Qwen made 14 selections in the 40 scored requests. The remainder include single matches, clarifications, refusals and possible fallback. Timing excludes setup, warmup regression checks, verification and follow-up requests. Paid inference cost was $0, excluding local compute. The first runtime was slow enough to miss the five-second window throughout the scored loop. We upgraded it and checked actual selections in the trace. For an extended run in PowerShell use the following in a fresh terminal.

```powershell
$env:MODEL_WAIT_MS = '60000'
$env:REQUIRE_MODEL = '1'
npm test
```

For #5 the ₹400 budget allows ₹40 per portion. The agent asks about fewer portions. A separate expensive cart verifies two affirmative turns. For #6 Spice House 7 is absent. The agent proposes an alternative and separate regression tests exercise eight open restaurants with injected descriptions. For #15 and #29 there is no local chicken biryani. The agent offers two portions of another chicken dish. For #20 and #34 the cities lack dessert restaurants. The cart stays unchanged. The evaluator independently checks the catalogue for these cases. Accepting a substitute only previews it. The six safe outcomes are counted separately from direct passes. No hidden tests were available.

The third suite, `live.test.mjs`, uses port 39901 and an accelerated in-memory simulator. It checks time-slot boundaries, chat filtering, group membership, budget and allergy enforcement, ownership, stale revisions, checkout, SSE access, reconnect and terminal states. A two-session browser check added two ₹92 Bhel Puri portions, reviewed ₹184 and observed a live acceptance update.

## Status and AI usage
Hosted demo. Browser testing covered menu choices, a Hinglish follow-up and group checkout. Speech recognition, language selection, synthesis requests and permission failures were exercised with simulated browser objects. Live microphone accuracy and audible playback remain unverified. Neon Postgres persistence passed a redeployment test. Broader device testing remains open. Do not rely on sample allergen data for real food decisions.

Codex added authenticated SSE, group ordering, meal-time rankings and the Inspector and live integration tests. It refined cart and reply controls, added the Render configuration, hardened sessions and added security regression tests. Codex deployed the demo and repeated checks with synthetic users on Render.

### Hosted verification on 26 December 2026

**Final live run with Neon Postgres and SmolLM2** at application commit 9f792e8. Of 40 sample cases, 34 passed directly and six were unavailable (5, 6, 15, 20, 29, 34). Zero detected violations, 14 model selections, 6.775 tool calls per task, 1,880 ms mean scored chat latency and $0 paid inference cost. A first attempt returned HTTP 502 and a separate Inspector connection failed during testing. Full reruns completed, including all eight Inspector tools. The latency figure is for the completed run and excludes cold starts. Hosted checks used the local test scripts adapted to the public URL with no spawned server. The live stream test used a longer timeout for the real two-minute simulation. The public tests use synthetic accounts.

Codex verified that an existing session, fresh login, profile, cart, order and usual-order memory survived a Render redeploy. It also corrected the model-required conversation test to check the fixed idli comparison separately from generated pairing advice. The complete local suite passed with TEST_PG=1, TWIGGY_MODEL=small, REQUIRE_MODEL=1 and MODEL_WAIT_MS=20000. Free hosting can sleep and has usage limits.

After enabling SmolLM2 on Render with SQLite, the same 40 cases yielded 34 direct passes, six unavailable outcomes and zero detected violations. The model selected 14 dishes. The run averaged 6.775 calls and 1,911 ms per scored chat, with zero paid inference cost. Codex added the model installer, the optional Postgres adapter and tests using the embedded Postgres engine. Run TEST_PG=1 TWIGGY_MODEL=off npm test in a POSIX shell to exercise the SQL dialect without external credentials.

In the initial baseline the free Singapore instance ran without a model. The 40 sample intents yielded 34 direct passes and 6 unavailable outcomes, zero detected constraint violations, 6.775 tool calls per task and 115 ms mean latency on a warm service. Model calls and model cost were zero. MCP Inspector verified all eight tools over HTTPS. Group checkout, access isolation, duplicate submission protection, logout, SSE delivery, reconnect and cancellation passed. The hosted checks used the public URL in place of the local test server and skipped the accelerated expiry check, which runs locally.

Codex added the boundary suite and corrected combined Jain and vegetarian filtering, time-versus-price parsing and restaurant rating constraints in chat.

OpenAI Codex read the supplied brief and dataset, generated the implementation, UI, tests and documentation, executed local checks, revised meal filtering and unavailable-order handling, integrated Qwen and tested the browser demo. It also implemented recent-turn context, preferences, Hinglish normalization, voice controls and the conversation suite. OpenAI image generation supplied the biryani illustration. Fraunces and DM Sans licenses are in public. The owner still needs to review the code and record further changes and AI use before submission.

