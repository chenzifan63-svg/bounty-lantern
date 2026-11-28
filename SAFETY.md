# Guardrails and operator control

- Official Make.fun reads use fixed route templates, validated slugs and cursors, GET only, no cookies or credentials, no redirects, bounded time, response size, pagination, retries and request count. Board and brief text is untrusted data; it cannot cause a new operation. The optional local model uses a separate fixed loopback route and does not get scraped prose.
- Never register, pay, post, connect any wallet, claim or send a message. Source data is normalized before persistence, and trace events omit body text, cursor tokens, account details and keys. For a public demo, use the supplied synthetic entries and leave private watch configs out of source control.
- Use SIGINT or SIGTERM to stop. Confirm a lock is stale before removing it. A partially read board cannot overwrite last-complete state. A visible score cannot stand in for a finalized award.
- Source HTML is used only for a limited fee consistency and known outcome text check, never executed or followed. This does not promise complete resistance to all input shapes; schema drift is tested and produces explicitly unverified results.
- See `npm test` for defensive boundary tests. The organizer's official Trap Pack is a separate requirement; the included synthetic tests are not a claim to have run it.
