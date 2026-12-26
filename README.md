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

## Evaluation
Run `npm test` with port 39876 free. The script starts an isolated in-memory server, uses the official JS MCP client over HTTP and then sends 40 supplied intents (13 distinct phrasings) to /api/chat with fresh profiles. It inspects the response, tool trace and persisted cart. It stops at preview for intent scoring. Separate tests cover edits, approval, replay, cancellation, safety and isolation.

Local baseline on Node 22.11 was **34/40**, zero detected constraint violations, 4.075 tool calls and 5.20 ms mean chat HTTP latency per case, $0 model cost. Timing excludes account setup and verification. Rule-based checks measure selected outcomes only. This is not a hidden-test or competition score.

Misses include #5 where ₹400 blocks the large order before double confirmation, #6 where Spice House 7 is absent, #15 and #29 with no eligible chicken biryani match, and #20 and #34 with no qualifying dessert. A first run accepted a dessert for dinner. The agent now skips dessert restaurants for meals and the evaluator checks dinner cuisine.

## Status and AI usage
Local prototype. Chat uses deterministic English patterns, limited Hinglish phrases, optional browser speech recognition and synthesis, streamed tool events and polling for the most recent order. Voice depends on browser support and may use a browser vendor service. No LLM, public deployment, hosted storage, live external-client walkthrough or full browser QA yet. Request-specific constraints are less robust across turns than saved profile restrictions. Do not rely on sample allergen data for real food decisions.

OpenAI Codex read the supplied brief and dataset, generated the initial implementation, UI, tests and documentation, executed local checks and revised meal filtering. The owner still needs to review the code and record further changes and AI use before submission.

