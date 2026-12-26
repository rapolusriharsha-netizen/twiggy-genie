# Twiggy architecture

```text
Web chat -> POST /api/chat -> planner + LLM -------+
HTTP client -> POST /api/tools/:name ---------------+-> validated handlers -> JSON catalogue
MCP client -> /mcp -> official SDK per request -----+         |
                                                        Postgres or SQLite
```

Each request resolves a hashed opaque bearer token to a user. Signup derives a password hash with scrypt and a random user UUID salt. Sessions store hash, user reference and expiry. Users store email, password hash, JSON profile, one cart and one preview ticket. Orders retain a cart snapshot, owner, placement time and cancellation flag. Order history excludes delivery address snapshots in this prototype.

## Policy and checkout
Search and menu apply profile restrictions, then optional filters. Restaurant descriptions never enter tool results or planner context. Cart writes reconstruct prices and eligibility from canonical IDs. Only one open restaurant in the profile city may supply a cart. Availability uses the dataset is_open snapshot. Travel minutes equal rounded-up approximate straight-line kilometres at 20 km/h. ETA adds the longest prep time. Free-text addresses are labels with city-centre fallback.

A preview generates a random five-minute ticket stored on the user row. Every cart or profile write clears it. Placement rechecks policy and consumes the ticket in the same transaction as the order insert. A second flag is required above ₹2000. External clients must collect human consent themselves. Chat separately requires an affirmative turn and repeats the question for high totals. Ambiguous requests ask for a dish. Explicit edits replace the current line. A fresh recommendation replaces the cart on success.

## Recommendation boundary

The planner separates a numbered restaurant name from dish keywords and retrieves menus through the shared validated handlers. It keeps up to four distinct matching dishes and passes their names and prices with a truncated user message to SmolLM2 or Qwen via node-llama-cpp. A grammar allows one numeric choice. A fresh chat session for each ranking prevents conversation history from leaking. The model never receives credentials, restaurant descriptions, checkout IDs or executable tools. The handler checks the cart again after inference, then writes the selected canonical ID. This is a constrained ranking model with deterministic orchestration.

Only one CPU ranking runs at once. An unavailable or busy model falls back to the first eligible result. The timeout bounds user wait, although outstanding inference continues until completion. If there is no match, the planner can hold a proposed substitute without changing the cart. Acceptance produces a preview and a separate affirmative turn places the order.

## Dialogue and memory

The web chat keys ephemeral state by session-token digest. Context includes recent messages, language, cart fingerprint, numeric choices, constraints and the latest preview or proposed substitute. A new request discards stale approvals and only an exact affirmative turn can consume a pending ticket. A different cart or profile resets context. Session entries expire after 30 minutes of inactivity and are reclaimed on later requests.

The language module normalizes common Roman Hindi and Devanagari terms. Deterministic handlers support quantity edits, removals, same-restaurant additions, swaps and multi-line requests. Unknown requests can use the model to route to read-only views. Food Q&A uses up to four previous message fragments, the current dish and a small amount of culinary context. The generator has no tool access. Its output filter is a quality heuristic and cannot guarantee accuracy.

The preferences table stores cuisine, spice and an order-history cutoff by user ID. GET /api/memory looks up the last non-cancelled order after that cutoff. Reordering submits only dish IDs and quantities to the validated cart operation. Forgetting clears preferences and advances the cutoff. Browser recognition populates an editable field. Speech synthesis reads the final answer without tool arguments.

## Live updates and group checkout

The browser opens bearer-authenticated fetch streams at GET /api/orders/:id/events and GET /api/groups/:id/events. The order stream checks ownership, emits the current state immediately and sends changes until cancellation or delivery. Reloading queries GET /api/orders/active. Group streams send revision numbers so each browser fetches a member-specific view. Reconnect returns the latest snapshot and does not replay intermediate events. The server checks storage on a per-stream timer, sends heartbeats and cleans up on disconnect. A deployment must allow long-lived unbuffered responses. At higher concurrency a shared change notifier would reduce repeated reads.

Parties store a hashed invitation, restaurant, expiry, revision, state, host and initial personal-cart snapshot. Members are keyed by party and authenticated user. Picks belong to a member and dish. Invitations use a URL fragment and the join action submits the secret in a POST body. The server checks membership separately for subsequent reads, edits and streams. The common menu is the intersection of eligible menus. Additions and joins roll back if the resulting shared basket is invalid. Leaving removes that user's picks.

Finalization checks ownership, open state, revision and the original personal cart inside a database transaction. It validates current profiles and totals again, transfers the combined quantities through set_cart and closes the room. This invalidates any earlier personal checkout ticket. The host still needs a fresh preview and approval. A closed group cannot modify a transferred cart.

Meal recommendations use Asia/Kolkata local time, weighted cuisine and dish-name preferences with the same server filters used by the other chat flows. They do not change the restaurant availability flag.

## Public service boundary

The server rejects unexpected browser origins, accepts authenticated native clients without an Origin header, limits JSON bodies and applies request limits. Production deployments must declare the public origin or use the Render URL. The client sends an authenticated logout request before clearing local session state. The server removes the hashed token and invalidates the outstanding preview. Active streams recheck session validity. The free service may sleep. Remote Postgres stores profiles, hashed sessions, carts, preferences, groups and orders independently of the process. Model weights are replaceable and checked at startup.

## Trade-offs
One Node process runs synchronous storage calls. SQLite supports local use. DATABASE_URL selects Postgres over verified TLS. A worker runs parameterized queries and pins one connection for each serializable transaction. The synchronous bridge preserves the original checkout critical section but blocks other requests during database round trips. A higher traffic version should use async handlers with explicit per-order transactions. State transitions derive from elapsed time in 30-second stages. Cancellation closes at preparation. Chat keeps pending dialogue in memory, so restarts require previewing again. The web planner calls shared handlers in process to avoid network overhead. SDK tests exercise the remote transport separately. Multiple replicas would require shared dialogue state and transactional concurrency controls. Monitor disposable profile growth and database quotas.

