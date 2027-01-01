# Day 12 — Retries, Timeouts and Idempotency

## Practice workflow

`Manual Trigger → HTTP Request`

The HTTP Request node sent a POST to `https://httpbin.org/anything` with a JSON body:

```json
{
  "orderId": "order-001",
  "amount": 25
}
```

It also sent the header `Idempotency-Key: day12-order-001`. The request succeeded, and the response echoed both the header and JSON body.

## Retry configuration

In **Settings**, **Retry On Fail** was enabled with **Max Tries** set to `3` and **Wait Between Tries (ms)** set to `1000`. These settings were confirmed in the editor. A 503 endpoint was suggested to exercise retry behavior, but a completed retry test was not confirmed in the shared screenshots or chat.

## Timeout configuration

A `5000` ms timeout and a delayed endpoint test (`https://httpbin.org/delay/10`) were suggested. The final timeout value and outcome were not confirmed, so timeout behavior remains unverified.

## Concepts practiced

- Retries can repeat a request after a transient failure; the configured wait helps space attempts apart.
- A timeout limits how long the client waits for a response. It does not prove that the server did not perform the requested action.
- An idempotency key is useful only when the receiving API recognizes and stores keys to deduplicate repeated operations. httpbin merely echoed the header; this exercise did not demonstrate duplicate prevention.
- No workflow was published during this practice.

Day 12 is in progress. The successful POST and retry settings were observed; retry and timeout failure outcomes still need verification. No workflow export was added.
