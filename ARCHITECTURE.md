# Twiggy architecture

```text
Web chat -> POST /api/chat -> planner + Qwen -------+
HTTP client -> POST /api/tools/:name ---------------+-> validated handlers -> JSON catalogue
MCP client -> /mcp -> official SDK per request -----+         |
                                                        SQLite database
```

Each request resolves a hashed opaque bearer token to a user. Signup derives a password hash with scrypt and a random user UUID salt. Sessions store hash, user reference and expiry. Users store email, password hash, JSON profile, one cart and one preview ticket. Orders retain a cart snapshot, owner, placement time and cancellation flag. Order history excludes delivery address snapshots in this prototype.

## Policy and checkout
Search and menu apply profile restrictions, then optional filters. Restaurant descriptions never enter tool results or planner context. Cart writes reconstruct prices and eligibility from canonical IDs. Only one open restaurant in the profile city may supply a cart. Availability uses the dataset is_open snapshot. Travel minutes equal rounded-up approximate straight-line kilometres at 20 km/h. ETA adds the longest prep time. Free-text addresses are labels with city-centre fallback.

A preview generates a random five-minute ticket stored on the user row. Every cart or profile write clears it. Placement rechecks policy and consumes the ticket in the same transaction as the order insert. A second flag is required above ₹2000. External clients must collect human consent themselves. Chat separately requires an affirmative turn and repeats the question for high totals. Ambiguous requests ask for a dish. Explicit edits replace the current line. A fresh recommendation replaces the cart on success.

## Recommendation boundary

The planner separates a numbered restaurant name from dish keywords and retrieves menus through the shared validated handlers. It keeps up to four distinct matching dishes and passes their names and prices with a truncated user message to local Qwen via node-llama-cpp. A grammar allows one numeric choice. A fresh chat session for each ranking prevents conversation history from leaking. The model never receives credentials, restaurant descriptions, checkout IDs or executable tools. The handler checks the cart again after inference, then writes the selected canonical ID. This is a constrained ranking model with deterministic orchestration.

Only one CPU ranking runs at once. An unavailable or busy model falls back to the first eligible result. The timeout bounds user wait, although outstanding inference continues until completion. If there is no match, the planner can hold a proposed substitute without changing the cart. Acceptance produces a preview and a separate affirmative turn places the order.

## Trade-offs
One Node process runs synchronous SQLite operations. State transitions derive from elapsed time in 30-second stages. Cancellation closes at preparation. Chat keeps pending dialogue in memory, so restarts require previewing again. The web planner calls shared handlers in process to avoid network overhead. SDK tests exercise the remote transport separately. Multiple replicas would require shared dialogue state and transactional concurrency controls. Before hosting add TLS, persistent storage, abuse controls for disposable profiles and deployment-specific origin validation.

