# Week 6 — LLM APIs and Provider Integration

Backend-only NestJS API for configured local Ollama chat models. This builds on the existing `AiService`; it does not replace Week 1–5 routes or call a paid service.

## Implemented architecture

```mermaid
flowchart TD
  C[External client or curl] --> G[Optional bearer API-key guard]
  G --> V[Zod request validation]
  V --> S[LlmApiService]
  S --> R[Process-local rate and concurrency limits]
  S --> I[LlmProviderAdapter interface]
  I --> O[OllamaAdapter]
  O --> H[Ollama HTTP API]
  H --> N[Normalized response or stream events]
  N --> J[JSON endpoint or SSE endpoint]
```

`LlmProviderAdapter` is the injection boundary. **Ollama is the only implemented provider adapter.** OpenAI, Anthropic, Gemini and direct Hugging Face adapters are not registered and are reported as unimplemented; the API does not fabricate responses for them. Open-source models can be run through Ollama if installed by the user. No model is automatically downloaded. The existing `AiService` and RAG flows remain intact.

## Authentication and configuration

The provider is local Ollama, which does not require an upstream API key. `LLM_API_AUTH_KEY` is a separate optional bearer key for clients calling this NestJS API. In development it may be empty; in production the guard rejects requests until it is set. Never put this key in a client-side application or commit a populated environment file.

Week 6 variables are listed with safe example values in [.env.example](../.env.example). Existing application configuration loads `.env.local` in development and `.env.prod` in production. Set the provider's configured `OLLAMA_MODEL` to a model that is already installed.

| Variable                        | Default                      | Purpose                                                    |
| ------------------------------- | ---------------------------- | ---------------------------------------------------------- |
| `LLM_ENABLED`                   | `true`                       | Disable the generation API without removing routes         |
| `LLM_PROVIDER`                  | `ollama`                     | Current supported provider selector                        |
| `LLM_API_AUTH_KEY`              | empty in development         | Optional backend-client bearer key; required in production |
| `OLLAMA_BASE_URL`               | `http://127.0.0.1:11434`     | Local Ollama HTTP API base                                 |
| `OLLAMA_MODEL`                  | `llama3.2:3b` in the example | Default chat model; must be installed                      |
| `LLM_TIMEOUT_MS`                | `120000`                     | Generation request and full stream timeout                 |
| `LLM_HEALTH_TIMEOUT_MS`         | `5000`                       | Short model/health lookup timeout                          |
| `LLM_MAX_RETRIES`               | `2`                          | Bounded retries for explicit transient HTTP rejections     |
| `LLM_RETRY_BASE_MS`             | `200`                        | Exponential retry base                                     |
| `LLM_RETRY_MAX_DELAY_MS`        | `3000`                       | Retry delay ceiling, including `Retry-After`               |
| `LLM_REQUESTS_PER_MINUTE`       | `30`                         | Per-client-IP, per-process fixed-window request cap        |
| `LLM_MAX_CONCURRENT`            | `4`                          | Bounded in-flight generation/stream count per process      |
| `LLM_MAX_INPUT_CHARS`           | `100000`                     | Maximum combined message characters                        |
| `LLM_DEFAULT_TEMPERATURE`       | `0.2`                        | Request default, range 0–2                                 |
| `LLM_DEFAULT_TOP_P`             | `0.9`                        | Request default, range greater than 0 through 1            |
| `LLM_DEFAULT_MAX_OUTPUT_TOKENS` | `512`                        | Request default, range 1–32768                             |

Provider configuration is checked before generation. Configuration diagnostics do not expose the base URL or credentials. The application limiter and usage ledger are process-local, not distributed across multiple Nest instances.

## Endpoints

| Method | Endpoint                          | Purpose                                                             |
| ------ | --------------------------------- | ------------------------------------------------------------------- |
| `GET`  | `/ai/llm/providers`               | Configured provider and honest adapter availability                 |
| `GET`  | `/ai/llm/providers/ollama/health` | Ollama connection, version, and configured-model availability       |
| `GET`  | `/ai/llm/models`                  | Models actually returned by Ollama `/api/tags`; never pulls a model |
| `GET`  | `/ai/llm/capabilities`            | Implemented roles, generation options, streaming and usage support  |
| `GET`  | `/ai/llm/usage`                   | Last 1000 process-local metadata records; contains no prompt text   |
| `POST` | `/ai/llm/generate`                | Normalized non-streaming chat generation                            |
| `POST` | `/ai/llm/stream`                  | Actual Ollama chat stream forwarded as SSE                          |

All endpoints accept `Authorization: Bearer $LLM_API_AUTH_KEY` when configured. NestJS POST routes return `201`; provider and health GET routes return `200`. Error bodies include a safe category/message and request ID for generation errors. Model availability errors return 404, app/provider throttles return 429, unavailable local Ollama returns 503, timeouts return 504, and provider gateway failures return 502. No authorization header, environment secret, or conversation content is logged by the Week 6 module.

### Generation request

```json
{
  "provider": "ollama",
  "model": "llama3.2:3b",
  "messages": [
    { "role": "system", "content": "Answer briefly." },
    { "role": "user", "content": "Explain an API timeout." }
  ],
  "temperature": 0.2,
  "topP": 0.9,
  "maxOutputTokens": 128,
  "stop": ["END"]
}
```

Only `system`, `user`, and `assistant` roles are accepted. Request bodies are strict: unsupported fields (including future tool/structured-output controls) fail validation rather than being silently dropped. `topK` and provider-specific option bags are not part of this API contract. The `model` override must exactly match an installed model name.

Successful response fields: `requestId`, `provider`, `model`, `content`, `finishReason`, `usage`, `latencyMs`, and `status`. Ollama-reported prompt/evaluation counts are exposed as input/output tokens; total is their sum. Missing provider counts are `null`, with `usage.source: "unavailable"`; this implementation does not estimate tokens.

### Streaming SSE event contract

The server calls Ollama's actual `POST /api/chat` with `stream:true`; it does not split a completed answer. Response headers include `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, and `X-Accel-Buffering: no`. Each SSE event uses a request ID and JSON data:

```text
id: <requestId>
event: stream_started
data: {"requestId":"...","provider":"ollama","model":"llama3.2:3b"}

id: <requestId>
event: text_delta
data: {"requestId":"...","provider":"ollama","model":"llama3.2:3b","text":"partial text"}

id: <requestId>
event: usage
data: {"requestId":"...","provider":"ollama","model":"llama3.2:3b","usage":{"inputTokens":12,"outputTokens":5,"totalTokens":17,"source":"provider"}}

id: <requestId>
event: stream_completed
data: {"requestId":"...","provider":"ollama","model":"llama3.2:3b","finishReason":"stop","usage":{},"latencyMs":1234}
```

`stream_error` is emitted for in-band failures after the SSE connection opens. A stream may fail after HTTP 200 because headers have already been sent; clients must inspect events. Unknown provider fields are normalized internally and never forwarded raw. Usage may be unavailable and then carries null counts.

### Backpressure, cancellation and cleanup

The controller writes one framed event at a time. When `response.write()` returns `false`, it waits for `drain` before requesting another item from the async iterator. Thus application code does not accumulate the full answer and upstream reading pauses at the next chunk while the client is slow. Node/Express and the OS may still hold their bounded writable buffers; this is not a claim of end-to-end transport-level zero buffering.

Client connection close aborts the `AbortController`, which is passed to Fetch/Ollama. Reader cancellation runs in `finally`, retry waits are abortable, event listeners are removed, and concurrency slots are released. With curl or Postman, cancel by closing the request/connection (for curl, press `Ctrl+C`). The usage ledger records the request as cancelled. A stream retry is allowed only before the first event/text chunk, avoiding duplicated partial output. Ambiguous network failures are not retried; explicit provider 429 and 503 responses may be retried within the configured bound. Retry-After is honored but capped.

## Manual terminal verification

No paid API key or model download is needed. First use `ollama list` to confirm the configured model already exists. In Terminal 1:

```bash
cd ~/Desktop/AI-Engineering
npm run start:dev
```

In Terminal 2, provider availability and discovery:

```bash
curl -sS http://localhost:3000/ai/llm/providers
curl -sS http://localhost:3000/ai/llm/providers/ollama/health
curl -sS http://localhost:3000/ai/llm/models
curl -sS http://localhost:3000/ai/llm/capabilities
```

Non-streaming request (replace `model` if `/ai/llm/models` shows a different installed model):

```bash
curl -i -X POST http://localhost:3000/ai/llm/generate \
  -H 'Content-Type: application/json' \
  -d '{"messages":[{"role":"system","content":"Answer in one short sentence."},{"role":"user","content":"What is an HTTP API?"}],"model":"llama3.2:3b","temperature":0.2,"topP":0.9,"maxOutputTokens":80}'
```

Expected: `201`, non-empty `content`, request ID, selected provider/model, latency, finish reason (when Ollama sends it), and actual provider usage counts or explicit null/unavailable fields.

Streaming request:

```bash
curl -N -i -X POST http://localhost:3000/ai/llm/stream \
  -H 'Content-Type: application/json' \
  -H 'Accept: text/event-stream' \
  -d '{"messages":[{"role":"user","content":"Count slowly from one to five, one number per phrase."}],"model":"llama3.2:3b","maxOutputTokens":80}'
```

Expected `text/event-stream` and multiple `text_delta` events followed by usage (if reported) and `stream_completed`. To test cancellation, run that command again and press `Ctrl+C` while text is arriving; the server should abort the Ollama fetch and release resources. Check `GET /ai/llm/usage` afterward for metadata-only records. Streaming is genuine only when the response arrives incrementally; a missing local model/provider should produce an SSE `stream_error`, not a fake answer.

For a validation error (no Ollama call should occur):

```bash
curl -i -X POST http://localhost:3000/ai/llm/generate \
  -H 'Content-Type: application/json' \
  -d '{"messages":[{"role":"tool","content":"bad role"}]}'
```

Expected: `400` and a request ID. For auth verification, set `LLM_API_AUTH_KEY` in the active server environment, restart, then omit the bearer header (expect `401`) and repeat with `-H "Authorization: Bearer $LLM_API_AUTH_KEY"`. Never paste a real key into shared chat output. Postman can use the same URLs, JSON bodies and `Authorization` bearer setting; for the SSE request enable streaming/keep the response open, or use curl `-N`.

Optional Node.js native Fetch reader:

```js
const response = await fetch('http://localhost:3000/ai/llm/stream', {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
  body: JSON.stringify({ messages: [{ role: 'user', content: 'Say hello.' }] }),
});
const reader = response.body.getReader();
const decoder = new TextDecoder();
while (true) {
  const { value, done } = await reader.read();
  if (done) break;
  process.stdout.write(decoder.decode(value, { stream: true }));
}
```

## Automated verification

```bash
npx jest --runInBand --runTestsByPath src/ai/llm-api/ollama.adapter.spec.ts src/ai/llm-api/llm-api.service.spec.ts src/ai/llm-api/llm-api.integration.spec.ts src/ai/llm-api/llm-api-auth.guard.spec.ts
npm test -- --runInBand --silent
npx tsc --noEmit
npx eslint src/ai/llm-api src/ai/ai.module.ts
npm run build
git diff --check
```

All standard tests mock HTTP/provider responses; they do not call paid services. Real local Ollama checks and learner-run checks are tracked separately below.

### Verification record — 2026-12-12

- Focused Week 6 suites: **4/4 passed; 35/35 tests passed**.
- Full Jest suite: **36/36 suites passed; 254/254 tests passed**.
- `npx tsc --noEmit`: passed.
- `npx eslint src/ai/llm-api src/ai/ai.module.ts`: passed with no warnings.
- `npm run build`: passed.
- `git diff --check`: pending final Git review.
- Read-only Ollama discovery: version `0.32.15`; `llama3.2:3b` was already installed. No model was downloaded.
- Real `/ai/llm/generate`: HTTP 201; Ollama reported 38 input / 40 output / 78 total tokens; initial CPU generation took about 82.9 seconds.
- Real `/ai/llm/stream`: incremental deltas, usage, and completion events observed; completed in about 5 seconds.
- Real cancellation: curl was interrupted after about 2 seconds; usage ledger recorded the request as `cancelled` and Nest logged stream cleanup.
- Real local requests used a temporary Nest server on port 3301, which was stopped after the checks. No paid provider was called.
- Learner-run terminal verification on their own application remains pending.

## Implemented scope and limitations

- One actual provider adapter: Ollama's local `/api/chat`, `/api/tags`, and `/api/version` endpoints.
- Open-source models work when installed in Ollama; no direct Hugging Face hosted adapter.
- No OpenAI, Anthropic, Gemini, hosted Hugging Face, or cloud credentials are implemented.
- Authentication on this backend is an optional bearer key in development and required in production; local Ollama itself does not require provider authentication.
- Provider errors are normalized and sanitized; retry is bounded and limited to explicit 429/503 rejections. Network errors are not retried because the remote generation might have been accepted.
- Rate limiting, concurrency and usage retention are in-memory and per process; multiple replicas do not share them. The usage ledger retains at most 1000 metadata records and is lost on restart.
- Token values are only exact when Ollama reports them. No prompt contents are persisted by Week 6 tracking.
- Backpressure pauses upstream iteration on a full Express writable buffer but cannot control kernel/network buffering.
- No Swagger/OpenAPI package exists in the repository; this Markdown guide is the maintained API contract.
- No frontend, Week 7 structured-output API, Week 8 tool calling, new database, SDK or new dependency was added.

## Completion tracker

| Requirement                                      | Status                                                                                             |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Provider abstraction and real local integration  | Implemented: adapter interface plus actual Ollama HTTP adapter                                     |
| OpenAI / Anthropic / Gemini / direct HF adapters | Not implemented; explicitly reported as unsupported                                                |
| API authentication and provider configuration    | Implemented: optional backend bearer key, required in production; local Ollama has no upstream key |
| Model discovery and selection                    | Implemented: verifies installed tags and never downloads                                           |
| Request/response, roles, parameters              | Implemented and validated with strict Zod schemas                                                  |
| Usage and token tracking                         | Implemented when provider reports counts; unavailable remains null; bounded in-memory ledger       |
| Errors, retry, timeout, cancellation             | Implemented with safe normalized errors; bounded retry policy                                      |
| Rate/concurrency limit                           | Implemented per process and client IP; not distributed                                             |
| Actual streaming, SSE, cleanup/backpressure      | Implemented against Ollama NDJSON stream; drain-aware incremental forwarding                       |
| Health, logging, docs                            | Implemented; logs omit prompt content and secrets                                                  |
| Automated tests, real Ollama verification        | Pass: 36 suites / 254 tests; real local generation, SSE, and cancellation verified 2026-12-12      |
| Learner manual terminal verification             | Pending learner terminal output                                                                    |
