# Week 7 — Structured Outputs

Backend-only structured generation built on the Week 6 `/ai/llm` API and the existing Ollama adapter. This does not add a frontend, paid provider, tool execution, or database-backed schema registry.

## Flow and trust boundary

```mermaid
flowchart TD
  R[Request with schema ID and messages] --> C[Validate request and provider capability]
  C --> P[Plain JSON, JSON mode, or JSON Schema mode]
  P --> L[Week 6 LLM service and Ollama adapter]
  L --> J[Bounded output size and safe JSON parse]
  J --> A[Ajv JSON Schema validation]
  A --> Z[Zod TypeScript runtime validation]
  Z --> B[Invoice or lead business rules]
  B --> O[Validated typed data]
  J -->|recoverable invalid output| Q[Bounded repair generation]
  Q --> J
  J -->|exhausted or unsafe| E[Explicit 422 failure; raw output omitted]
```

Only the successful path returns `data`. The raw provider response is not passed to application business logic or returned in errors. The independent validation endpoint never calls an LLM.

## Modes and provider behavior

| Mode | Provider request | What it offers | What it does not prove |
| --- | --- | --- | --- |
| `text_fallback` | Prompt instructions only; no `format` field | Useful for a provider without formatting features | Not syntax or schema enforcement |
| `json` | Ollama `/api/chat` with `format: "json"` | JSON syntax mode | Application schema compliance |
| `json_schema` | Ollama `/api/chat` with the registered JSON Schema as `format` | Schema-constrained decoding when the installed Ollama/model supports it | Strict semantic correctness or factual correctness |

The adapter advertises JSON mode and JSON Schema mode. `strictSchemaEnforcement` is **false** because installed Ollama versions and models can differ and shape constraints do not prove the meaning is right. All modes pass through Ajv, Zod, and configured business validation. Unknown schema keywords are rejected before calling the provider; no constraints are silently stripped.

Ollama converts JSON Schema patterns to grammar rules and requires patterns to be anchored with `^` and `$`. Built-in bounded plain-text fields therefore use `minLength`/`maxLength` instead of an unanchored whitespace pattern. These fields enforce non-empty string length, but do not reject a string containing only whitespace. Some provider rejection errors may still be summarized by the API as `invalid_request`; test the exact registered schema against the installed Ollama version when diagnosing compatibility.

No Swagger package existed in the repository. The API contract is provided as a checked-in [OpenAPI 3.1 document](openapi-week7-structured-output.yaml) and this guide; there is no Swagger UI route.

## Registry and built-in schema versions

Schemas are built-in, code-versioned registry entries; no register/update endpoint or database migration is needed for these four learning examples.

| Schema ID | Version | Fields and constraints |
| --- | --- | --- |
| `customer-information` | 1 | Required ID/name/email/status/ISO timestamp; email, enum, string limits; optional nullable phone |
| `invoice-extraction` | 1 | Invoice/customer/date/currency/amounts and 1–500 strict line items; nonnegative monetary values and positive quantity |
| `support-ticket-classification` | 1 | Category, priority, sentiment enums, bounded summary, human-review boolean |
| `sales-lead-qualification` | 1 | Bounded score, email, qualification enum, 1–20 reasons, next step |

The Zod 4 definitions generate JSON Schema Draft 7 with `z.toJSONSchema()`. Ajv 8 validates the schema definitions at registry construction and compiles them. Ajv formats are enabled for email and date formats. Unknown input properties are rejected, values are not coerced, and defaults are not silently inserted.

### Business validation

- Invoice line amount must equal `quantity × unitPrice` within 0.01; subtotal must equal line amounts within 0.01; total must equal subtotal plus tax within 0.01; due date cannot precede invoice date; currency must be recognized by the Node runtime's `Intl` data.
- A qualified sales lead needs score 70–100, nurture 40–69, and unqualified below 40. Reasons are required by the schema.
- Invalid values are reported; the service never silently corrects invoice arithmetic or qualification.

Pydantic plays a comparable runtime parsing/validation role in Python. This NestJS/TypeScript project uses Zod and does not create a separate Python service; Pydantic is conceptually documented, not implemented here.

## Parsing, error classes, and security

The parser accepts one complete JSON object/array (as allowed by schema) with surrounding whitespace, or one complete Markdown JSON fence. It never extracts a brace substring from prose. Multiple values, prose around JSON, empty output, invalid syntax, truncation, top-level mismatch, and provider refusal receive distinct categories. Markdown is accepted only when the fence encloses the whole response.

Every result is size-limited (64 KB), depth-limited (32), array-limited (500 entries), and string-limited (16,000 characters). Prototype-related names (`__proto__`, `prototype`, and `constructor`) are rejected. No `eval`, `Function`, object coercion, or generated code execution is used. The registry is allowlisted; clients cannot submit arbitrary schemas to provider generation. Validated data is not authorization: user, tenant, role, and permissions must continue to come from authenticated application context.

Validation layers are reported separately: `json_schema_validation_error`, `zod_validation_error`, `business_validation_error`; parser failures include `json_syntax_error`, `truncated_response`, `ambiguous_json`, `empty_response`, and related categories. Error issue paths/codes/expected types are normalized without returning raw values.

## Retry versus repair

- Week 6 retains its existing bounded transport retry for explicit provider 429/503 responses. Authentication, unsupported schema, and ambiguous network failures are not treated as content-repair requests.
- Week 7 repair is a new bounded generation after invalid model content. It defaults to one repair; request `maxAttempts` accepts 0–2 and is capped at 2. Setting `enabled:false` disables repair.
- Repair includes only safe validation paths/codes and the bounded prior output encoded as a JSON string. The repair system instruction treats that output as untrusted data and says to ignore any embedded instructions.
- A total operation timeout is bounded by `LLM_STRUCTURED_TOTAL_TIMEOUT_MS` (default 180,000 ms); each provider call still uses Week 6 `LLM_TIMEOUT_MS`. Cancellation is forwarded through Week 6. Failure returns HTTP 422, attempt/repair counts, and safe errors; it never returns successful validation or raw output.
- Operational logs contain request/provider/model/schema/version/mode/attempt/validation/latency metadata only, not message content or generated output.

## API endpoints

All routes use the Week 6 `LlmApiAuthGuard`: development may omit the bearer key; production requires `LLM_API_AUTH_KEY`.

| Method | Route | Description |
| --- | --- | --- |
| `GET` | `/ai/llm/structured/schemas` | List registered IDs and versions |
| `GET` | `/ai/llm/structured/schemas/:schemaId` | Get one JSON Schema definition |
| `GET` | `/ai/llm/structured/capabilities` | Reuse Week 6 provider capabilities and structured-output limitations |
| `POST` | `/ai/llm/structured/validate` | Run Ajv, Zod, and business checks without an LLM call |
| `POST` | `/ai/llm/structured/generate` | Generate, parse, validate, optionally repair, and return successful data only |

Nest POST routes return 201. Unknown IDs return 404, invalid requests 400, failed validation after the allowed repair attempts 422, provider/rate errors keep Week 6 status behavior.

### List schemas and inspect capabilities

```bash
curl -sS http://localhost:3000/ai/llm/structured/schemas
curl -sS http://localhost:3000/ai/llm/structured/schemas/invoice-extraction
curl -sS http://localhost:3000/ai/llm/structured/capabilities
```

Expected: four schema records with `schemaRef` values such as `invoice-extraction@1`; capability response reports JSON/schema support and `strictSchemaEnforcement:false`.

### Generate a support ticket

```bash
curl -i -X POST http://localhost:3000/ai/llm/structured/generate \
  -H 'Content-Type: application/json' \
  -d '{"schemaId":"support-ticket-classification","mode":"json_schema","messages":[{"role":"user","content":"Classify this ticket: My refund has not arrived after a week."}],"repair":{"enabled":true,"maxAttempts":1},"maxOutputTokens":160}'
```

Expected: `201`, `validationStatus:"passed"`, schema/version metadata, typed `data` fields, attempts/repair count, usage and latency. Model wording can vary.

### Generate a customer profile

```bash
curl -i -X POST http://localhost:3000/ai/llm/structured/generate \
  -H 'Content-Type: application/json' \
  -d '{"schemaId":"customer-information","mode":"json_schema","messages":[{"role":"user","content":"Extract this sample record: Customer C-17 is Mina Rahman, mina@example.com, active since 2026-12-01T09:00:00Z."}],"maxOutputTokens":180}'
```

Expected: a passed customer object. `phone` may be omitted or null. Since the sample text does not provide a phone, it must not be invented as factual data.

### Extract an invoice

```bash
curl -i -X POST http://localhost:3000/ai/llm/structured/generate \
  -H 'Content-Type: application/json' \
  -d '{"schemaId":"invoice-extraction","mode":"json_schema","messages":[{"role":"user","content":"Extract: Invoice INV-9 for Mina. Invoice date 2026-12-01, due 2026-12-31, currency USD. One item: 2 widgets at 10 USD each, amount 20 USD; subtotal 20, tax 2, total 22."}],"maxOutputTokens":260}'
```

Expected: if schema-valid and arithmetic/date/currency checks pass, result has `validationStatus:"passed"`; otherwise bounded repair is attempted and then an explicit 422 is returned.

### Validate JSON without model generation

```bash
curl -i -X POST http://localhost:3000/ai/llm/structured/validate \
  -H 'Content-Type: application/json' \
  -d '{"schemaId":"support-ticket-classification","data":{"category":"billing","priority":"high","sentiment":"negative","summary":"Refund is delayed.","requiresHumanReview":true}}'
```

Expected: `valid:true`, version and empty `errors`, `llmCall:false`. To observe validation failure, change `priority` to `"whenever"`; expect `valid:false` with a normalized enum issue.

### Repair disabled and repair exhaustion

For deterministic failure, request invoice generation with deliberately conflicting facts and disable repair:

```bash
curl -i -X POST http://localhost:3000/ai/llm/structured/generate \
  -H 'Content-Type: application/json' \
  -d '{"schemaId":"invoice-extraction","mode":"json_schema","messages":[{"role":"user","content":"Extract invoice INV-X. Dates: invoice 2026-12-10, due 2026-12-01. Currency USD. One item quantity 2 at 10 each amount 99. Subtotal 1, tax 0, total 500."}],"repair":{"enabled":false},"maxOutputTokens":200}'
```

Expected: if the model follows those facts, it fails business validation with 422; if the model changes them, its output is checked against the schema and business rules, so do not rely on this prompt to force a specific output. `repair.maxAttempts:2` allows up to 3 total generations; if the model still produces invalid output, the response has `attempts:3`, `repairCount:2`, `validationStatus:"failed"`, and `rawOutputReturned:false`.

If `LLM_API_AUTH_KEY` is configured, add `-H "Authorization: Bearer $LLM_API_AUTH_KEY"`. Do not paste the actual key into shared chat.

## Automated checks

```bash
npx jest --runInBand --runTestsByPath src/ai/structured-output/structured-json.parser.spec.ts src/ai/structured-output/structured-schema-registry.service.spec.ts src/ai/structured-output/structured-output-validation.service.spec.ts src/ai/structured-output/structured-output.service.spec.ts src/ai/structured-output/structured-output.integration.spec.ts src/ai/llm-api/ollama.adapter.spec.ts
npm test -- --runInBand --silent
npx tsc --noEmit
npx eslint src/ai/structured-output src/ai/llm-api src/ai/ai.module.ts
npm run build
git diff --check
```

Mocked tests never make paid or external provider calls. Real local Ollama tests are optional and must be reported separately from mocked tests and learner-run curl checks.

### Automated verification record — 2026-12-13

- Focused Week 7 + Week 6 provider/API tests: **8 suites, 72 tests passed**.
- Full Jest suite: **41 suites, 294 tests passed**.
- `npx tsc --noEmit`: passed.
- Scoped ESLint for `src/ai/structured-output`, `src/ai/llm-api`, and `src/ai/ai.module.ts`: passed with no warnings.
- `npm run build`: passed.
- `git diff --check`: passed.
- OpenAPI YAML parsed successfully with the system PyYAML parser.
- Real local Ollama: version `0.32.15`, model `llama3.2:3b` already installed. A real `json_schema` support-ticket request returned HTTP 201, `validationStatus:"passed"`, `attempts:1`, `repairCount:0`, and provider-reported 194 input / 31 output / 225 total tokens. Generation took about 54 seconds. A separate `/validate` request returned `valid:true` and `llmCall:false`. No model was downloaded and no paid provider was called. The temporary server on port 3302 was stopped.
- Learner-run terminal verification was still pending on this date; see the separate 2026-12-14 record below.
- `npm audit --omit=dev` reports **10 pre-existing production dependency advisories** after updating Zod: 8 high, 1 critical, and 1 moderate. The Zod 4.5.2 advisory was resolved by updating Zod to 4.6.7. Prisma advisories report a fix at Prisma 7.10.1 (major upgrade from the project's Prisma 6 line). A non-force `npm audit fix --omit=dev` could not complete because the registry requested unavailable `multer@2.5.0`; no forced or major upgrades were applied. This dependency audit finding is separate from Week 7 test results.

### Learner terminal verification and compatibility fix — 2026-12-14

- The learner's initial `json_schema` request returned HTTP 400. A direct Ollama probe showed the exact cause: its schema-to-grammar conversion requires every `pattern` to start with `^` and end with `$`; the generated support-ticket `summary` schema had an unanchored `\\S` pattern.
- Updated bounded plain-text fields to use string length constraints without that unanchored pattern. Added a registry regression test. Focused registry tests passed (**7 tests**) and `npm run build` passed after the fix.
- The learner reran support-ticket generation in `json_schema` mode: HTTP 201, `validationStatus:"passed"`, and `providerSchemaConstrained:true`.
- Constrained generation normalized requested invalid enum values into allowed values and returned a schema-valid result, as expected for the mode.
- `json` mode with deliberately invalid enum values returned HTTP 422 and `json_schema_validation_error`; `rawOutputReturned:false`.
- Repair was enabled for one retry on the same deliberately invalid request. It made the second attempt (`attempts:2`, `repairCount:1`) but the model still returned invalid enum values, so the API safely returned HTTP 422. This verifies bounded repair failure handling, not successful repair recovery.
- `text_fallback` generation returned HTTP 201 and passed independent validation; `providerSchemaConstrained:false`.
- Invoice validation with mismatched `total` returned `business_validation_error` / `total_mismatch`, with `llmCall:false`. Unknown schema lookup returned 404. `repair.maxAttempts:3` returned 400 with a `too_big` issue.

## Dependencies and known limitations

- Existing Zod is reused for TypeScript types and runtime validation, and updated to `4.6.7` to resolve its reported production security advisory.
- Added direct dependencies: `ajv@^8.20.0` for JSON Schema validation and `ajv-formats@^3.0.1` for supported standard formats; `npm install ajv@^8.20.0 ajv-formats@^3.0.1`. They were already present transitively but are now declared directly because application code imports them.
- Zod validator upgrade command: `npm install zod@^4.6.7`.
- No Python service/Pydantic package, Swagger UI package, database, frontend, or paid provider package was added. OpenAPI 3.1 is a static YAML artifact because no Swagger/OpenAPI runtime was previously installed.
- One real provider adapter exists: Ollama. `json_schema` is forwarded in `format`; installed server/model compatibility varies. No strict enforcement or semantic correctness is claimed.
- Schemas are static and versioned in code. Adding a new schema requires a code change. No arbitrary user schema registration is exposed.
- The built-in schemas all have object top-level values today; the parser itself supports JSON arrays and lets schema validation decide whether they are permitted.
- No real provider call is performed by automated tests. Real Ollama verification and learner manual testing are recorded separately in the roadmap after execution.

## References

- [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs) documents JSON mode and sending a JSON Schema in the chat `format` field.
- [Zod JSON Schema conversion](https://zod.dev/json-schema) documents `z.toJSONSchema()` and draft selection.
- [Ajv JSON Schema reference](https://ajv.js.org/json-schema) documents supported dialects and validation keywords.
