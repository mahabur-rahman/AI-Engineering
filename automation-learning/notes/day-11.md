# Day 11 — Error Handling and Failure Routing

## Practice workflow

`Manual Trigger → HTTP Request → Error Branch → Edit Fields`

The HTTP Request node sent a GET request to `https://httpbin.org/status/503`, a controlled endpoint that returns HTTP 503. In the node's **Settings → On Error**, **Continue (using error output)** was selected. The failure appeared on the node's Error output instead of stopping the workflow at the request node.

## Build a short error summary

An Edit Fields node on the Error output kept only:

- `errorMessage` (String): `{{ $json.error.message }}`
- `errorType` (String): `{{ $json.error.name }}`
- `httpCode` (Number): `{{ $json.details.httpCode }}`

With **Include Other Input Fields** off, the result was a compact summary containing an AxiosError type and numeric HTTP code `503`. The long stack trace was not passed downstream.

## Compare failure behavior

- **Continue (using error output)**: the request failure is routed to an error branch that can summarize or otherwise handle it.
- **Stop Workflow**: the execution stops at the failing HTTP Request node and is marked failed.

The node was switched to Stop Workflow to compare behavior, then restored to **Continue (using error output)**.

## Concepts practiced

- A failed HTTP request can be handled within the same workflow by enabling an error output.
- Preserve useful fields such as the error type and HTTP status while avoiding unnecessary stack-trace data.
- A handled error is different from a workflow execution that stops on failure.
- This exercise covered node-level error routing. A separate workflow-level **Error Trigger** workflow was not configured.

Day 11 is complete for node-level failure handling. No workflow export was added.
