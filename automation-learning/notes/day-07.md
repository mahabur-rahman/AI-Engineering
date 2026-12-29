# Day 7 — Webhooks and Request/Response Data

## Workflow

`Webhook (POST) → Edit Fields → Respond to Webhook`

The Webhook node uses path `day7-practice`, Authentication `None`, and **Using Respond to Webhook Node**. Edit Fields reads the JSON request body:

- `name` (String): `{{ $json.body.name }}`
- `hours` (Number): `{{ $json.body.hours }}`

Respond to Webhook is connected after Edit Fields and uses **First Incoming Item**, so the caller receives the mapped item.

## Test URL run

1. In the Webhook node, choose **Test URL** and click **Listen for test event**.
2. While it is listening, send a POST request to the test URL:

```bash
curl -i -X POST http://localhost:5678/webhook-test/day7-practice \
  -H 'Content-Type: application/json' \
  -d '{"name":"Mina","hours":3}'
```

The test request succeeded. The mapped output and response were:

```json
{
  "name": "Mina",
  "hours": 3
}
```

The test listener is temporary. Start **Listen for test event** again before sending another test request. Do not use **Execute step** on Respond to Webhook to simulate an incoming HTTP request.

## Production URL run

The workflow was published, and a POST request to the Webhook node's **Production URL** succeeded. On this local instance the URL has the form `http://localhost:5678/webhook/day7-practice` (the exact URL shown by n8n is authoritative):

```bash
curl -i -X POST 'http://localhost:5678/webhook/day7-practice' \
  -H 'Content-Type: application/json' \
  -d '{"name":"Rahim","hours":5}'
```

Production requests do not need **Listen for test event**. The workflow must be published/active. A successful execution appears in the workflow's **Executions** view. This verifies the production path on the local n8n instance; the `localhost` URL is not reachable by external services.

## Concepts practiced

- A webhook trigger starts a workflow when an HTTP request reaches its URL.
- The request JSON is available under `$json.body`; the test URL also shows request metadata such as headers and execution mode.
- Edit Fields maps only the fields needed by later nodes.
- Respond to Webhook controls the HTTP response returned to the caller.
- Test URLs are for a temporary editor listener; Production URLs require a published/active workflow.
- The workflow used no authentication, so it is suitable only for this local exercise.

Day 7 is complete. No workflow export was added.
