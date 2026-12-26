# Twiggy Genie

Local ordering prototype with 120 restaurants and 3,000 dishes. Node 22.11 and npm were used on Windows. SQLite is experimental on this runtime.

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

The planner extracts constraints with rules. Qwen 2.5 0.5B Instruct ranks up to four eligible dishes when several match. It cannot approve an order. The server uses the first eligible result if the model is busy, missing, fails or takes over five seconds. “Wait longer for local AI” raises that request's limit to 60 seconds. The trace identifies the chosen path. Use `TWIGGY_MODEL=off` to disable inference. Voice input is optional and may use a browser vendor service.

## Evaluation
Run `npm test` with port 39876 free. The script starts an isolated in-memory server, uses the official JS MCP client over HTTP and then sends 40 supplied intents (13 distinct phrasings) to /api/chat with fresh profiles. It inspects the response, tool trace and persisted cart. It stops at preview for intent scoring. Separate tests cover edits, approval, replay, cancellation, safety and isolation.

Local default run with Node 22.11 and node-llama-cpp 3.22.5 recorded **34/40** direct passes (85%), six unavailable requests handled separately, zero detected violations, 6.35 tool calls per case and 549.45 ms mean chat latency. Qwen made 14 selections in the 40 scored requests. The remainder include single matches, clarifications, refusals and possible fallback. Timing excludes setup, warmup regression checks, verification and follow-up requests. Paid inference cost was $0, excluding local compute. The first runtime was slow enough to miss the five-second window throughout the scored loop. We upgraded it and checked actual selections in the trace. For an extended run in PowerShell use the following in a fresh terminal.

```powershell
$env:MODEL_WAIT_MS = '60000'
$env:REQUIRE_MODEL = '1'
npm test
```

For #5 the ₹400 budget allows ₹40 per portion. The agent asks about fewer portions. A separate expensive cart verifies two affirmative turns. For #6 Spice House 7 is absent. The agent proposes an alternative and separate regression tests exercise eight open restaurants with injected descriptions. For #15 and #29 there is no local chicken biryani. The agent offers two portions of another chicken dish. For #20 and #34 the cities lack dessert restaurants. The cart stays unchanged. The evaluator independently checks the catalogue for these cases. Accepting a substitute only previews it. The six safe outcomes are counted separately from direct passes. No hidden tests were available.

## Status and AI usage
Local prototype. Chat supports English patterns, limited Hinglish phrases, optional browser speech, streamed tool events and polling for the most recent order. The model ranks dishes only. Free-form conversation, public deployment, hosted storage, a desktop MCP client walkthrough and full browser QA remain open. Request-specific constraints are less robust across turns than saved profile restrictions. Do not rely on sample allergen data for real food decisions.

OpenAI Codex read the supplied brief and dataset, generated the implementation, UI, tests and documentation, executed local checks, revised meal filtering and unavailable-order handling, integrated Qwen and tested the browser demo. OpenAI image generation supplied the biryani illustration. Fraunces and DM Sans licenses are in public. The owner still needs to review the code and record further changes and AI use before submission.

