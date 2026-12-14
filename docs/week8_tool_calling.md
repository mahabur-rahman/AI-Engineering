# Week 8 — Function and Tool Calling

Backend-only tool calling built on the existing Week 6 LLM provider interface, Week 7 Zod/Ajv validation, and PostgreSQL/Prisma. Ollama is the only implemented provider. No arbitrary code, SQL, shell command, frontend, or autonomous agent is exposed.

## Repository audit and implementation decisions

- **Runtime and conventions:** NestJS, TypeScript, npm with `package-lock.json`, Jest, Prisma 6, PostgreSQL, and local Ollama. Modules/controllers/services use Nest dependency injection; runtime validation uses Zod; automated tests mock providers and data access.
- **Week 6 reuse:** `LlmProviderAdapter`, `LlmApiService`, the existing Ollama `/api/chat` adapter, request limits, cancellation, provider error normalization, and provider capability reporting. The adapter now normalizes proposals and tool results. Tool execution never lives in the provider adapter.
- **Week 7 reuse:** strict Zod schemas and `StructuredOutputValidationService.assertSafeValue()` bound and reject unsafe arguments. `StructuredSchemaRegistryService` / Ajv validates registered tool JSON Schemas. Structured output and tool calling remain separate workflows.
- **Existing authentication:** `LlmApiAuthGuard` validates one shared bearer key and does not identify a user, tenant, or permission set. Tool routes therefore use a separate fail-closed `AI_TOOL_CLIENTS_JSON` mapping. A matching server-side key determines `clientId`, `userId`, `tenantId`, and permissions; request fields and model output cannot supply them. This is a learning service identity map, not a replacement for a production user identity provider.
- **Existing data model:** Prisma contained only RAG documents/chunks/search queries. There were no Customer, Invoice, or SupportTicket models. Added three minimal additive tables with tenant-scoped unique keys and composite customer/tenant foreign keys. No database migration was applied and no records were seeded by the implementation. The API returns not-found from an empty database instead of inventing records.
- **Missing components added:** provider tool request/response types and Ollama mapping, server-side tool identity guard, typed registry, executor, Prisma data service, bounded orchestration loop, API routes, migration, tests, and this guide.
- **Dependencies:** checked `package.json`, `package-lock.json`, installed versions, and current use. Zod, Ajv, Prisma, Nest, and Jest were already present. **No new packages were required for Week 8.**
- **Ollama compatibility:** local Ollama `0.32.15` with existing `llama3.2:3b` returned a `search_customer` tool proposal for the generated customer-search JSON Schema. No model was downloaded and no paid API was called. The full Nest workflow still requires the manual migration and local identity mapping described below.

## Function calling and tool calling

“Function calling” is a common name for a model returning a structured request to call a function. “Tool calling” is broader: the proposed function can be one of several backend capabilities. In both cases, the model returns a **proposal**. It does not execute code or receive database credentials.

Tool calling differs from Week 7 structured output:

- Structured output asks the model for data matching a schema.
- Tool calling asks the model to select an allowlisted operation and propose its arguments.
- The backend independently validates those arguments, checks the mapped caller's permission and tenant, and only then invokes a registered handler.

### Architecture and trust boundary

```mermaid
flowchart TD
  U[Authenticated client request] --> G[ToolClientAuthGuard]
  G -->|server-side identity mapping| C[ToolCallingService]
  C -->|messages + authorized tool definitions| W[Week 6 LlmApiService]
  W --> O[Ollama /api/chat]
  O -->|tool-call proposal| C
  C --> R[ToolRegistryService allowlist]
  R --> V[Week 7 safe-value and Zod validation]
  V --> A[Permission + confirmation checks]
  A --> E[ToolExecutionService]
  E --> D[Prisma tenant-scoped data service]
  D -->|normalized result or error| C
  C -->|tool result message| W
  W --> F[Final assistant response]
```

The caller identity and tenant come from the bearer-key mapping on the server. Tool arguments cannot override `userId`, `tenantId`, roles, permissions, or authentication. Tool handlers use Prisma `where` clauses scoped by the trusted tenant and composite foreign keys also enforce tenant/customer ownership for invoices and tickets.

### Registry, schemas, validation, and authorization

Each registry entry contains a name, description, Zod input schema, provider JSON Schema, permission, read-only/side-effect classification, explicit `parallelSafe` flag, timeout, and handler. Registration rejects duplicate/invalid names, non-object schemas, invalid JSON Schemas, bad timeouts, unknown permissions, and read-only tools marked as requiring confirmation.

Validation responsibilities are separate:

1. **Tool definition schema:** tells Ollama the expected argument shape.
2. **Argument validation:** Zod checks the actual model/caller proposal; strict objects reject unexpected fields. Week 7 safe-value checks reject unsafe keys and oversized/deep input.
3. **Business validation:** handlers require at least one customer search criterion, confirm referenced records exist, and enforce idempotency rules.
4. **Authorization:** the backend checks permission, tenant, side-effect confirmation, and record ownership from trusted server-side context.

The tools return minimal fields. Customer email is masked; invoice results omit unnecessary contact data. Database and provider errors are normalized without exposing SQL, stack traces, credentials, or raw private records.

## Tools and execution behavior

| Tool                    | Permission      | Behavior                                                                                                                                                                                     |
| ----------------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_customer`       | `customer:read` | Search by one customer ID, email, or name in the caller's tenant; return up to five minimal records with masked email.                                                                       |
| `get_invoice`           | `invoice:read`  | Find one invoice by ID or invoice number in the caller's tenant; return permitted invoice fields and customer ID/name.                                                                       |
| `create_support_ticket` | `ticket:create` | Create for a customer in the same tenant. Requires explicit caller confirmation plus an `Idempotency-Key`; repeat identical requests return the prior ticket, conflicting reuse is rejected. |

Only registered names can run. Unknown tools, malformed IDs, invalid arguments, missing records, timeout, authorization failure, unready database, and handler errors become safe tool-result errors. They are returned to the LLM as untrusted data; the LLM cannot change backend rules.

Independent reads marked `parallelSafe` use a bounded worker pool (`AI_TOOL_CALLING_MAX_PARALLEL_READS`, default 2, accepted range 1–8); result order and call IDs are preserved. Mixed batches and side effects run sequentially. New dependent tools must set `parallelSafe:false`. A workflow is bounded by `AI_TOOL_CALLING_MAX_ROUNDS` (default 3, range 1–5). Repeated call IDs are rejected; ticket writes are also protected by a database uniqueness constraint on `(tenantId, idempotencyKey)`.

`create_support_ticket` needs all of the following:

- the mapped identity has `ticket:create`;
- direct execution includes `confirmSideEffect:true`, or the original HTTP tool-calling request includes `confirmedSideEffects:["create_support_ticket"]` after the caller has explicitly approved it;
- the request has a valid `Idempotency-Key` header;
- the customer belongs to the authenticated tenant.

A phrase such as `confirmed:true` generated by the model has no effect. Only the separate caller-controlled request field counts as confirmation.

## Provider behavior

The Week 6 provider abstraction now reports `toolCalling:true` for Ollama and sends registered functions through `/api/chat` `tools`. Ollama responses are normalized to `{id,name,arguments}`; missing IDs receive unique internal IDs, while malformed names/arguments fail safely. Tool result messages are sent back as Ollama `role:"tool"` messages with `tool_name`.

Ollama/model versions can differ. The installed model was directly tested with the generated `search_customer` schema and returned a valid proposal. Streaming tool calls are explicitly rejected by the Week 6 streaming path in this implementation; `/ai/tool-calling` uses bounded non-streaming provider calls. No other provider is implemented or claimed.

## API

All three routes require a bearer key present in `AI_TOOL_CLIENTS_JSON`. The server resolves identity and permissions from the key. Tool request bodies are strict and do not accept `userId`, `tenantId`, or `permissions`.

| Method | Route               | Result                                                                                             |
| ------ | ------------------- | -------------------------------------------------------------------------------------------------- |
| `GET`  | `/ai/tools`         | Lists only tools permitted to the mapped identity.                                                 |
| `POST` | `/ai/tools/execute` | Executes one registered tool through the same validation and authorization engine.                 |
| `POST` | `/ai/tool-calling`  | Runs the bounded LLM proposal → validation/authorization → execution → result → final answer loop. |

Tool POST endpoints return HTTP 200 for a completed workflow, including normalized in-band tool errors. Direct execution returns `{success,toolName,data|error,durationMs}`; a missing permission or unknown/invalid tool proposal is represented by `success:false`. Invalid HTTP request bodies return 400, missing authentication 401, and tool-loop exhaustion 422 with safe execution summaries.

### Configure local test identities

The key map is intentionally required even in development, so tool endpoints do not silently run without an identity. Add a one-time local test mapping to ignored `.env.local`; this script generates two random keys for separate tenant checks and does not print them:

```bash
node <<'NODE'
const fs = require('node:fs');
const crypto = require('node:crypto');
const clients = [
  { clientId: 'week8-local-a', key: crypto.randomBytes(32).toString('hex'), userId: 'learner-a', tenantId: 'week8-demo', permissions: ['customer:read', 'invoice:read', 'ticket:create'] },
  { clientId: 'week8-local-b', key: crypto.randomBytes(32).toString('hex'), userId: 'learner-b', tenantId: 'week8-other-tenant', permissions: ['customer:read', 'invoice:read', 'ticket:create'] },
];
const entries = [
  `AI_TOOL_CLIENTS_JSON='${JSON.stringify(clients)}'`,
  `AI_TOOL_TEST_KEY=${clients[0].key}`,
  `AI_TOOL_OTHER_TENANT_KEY=${clients[1].key}`,
  'AI_TOOL_CALLING_MAX_ROUNDS=3',
  'AI_TOOL_CALLING_MAX_PARALLEL_READS=2',
];
const envPath = '.env.local';
const current = fs.readFileSync(envPath, 'utf8');
if (current.includes('AI_TOOL_CLIENTS_JSON=')) throw new Error('AI_TOOL_CLIENTS_JSON already exists; update that local entry instead of appending a duplicate.');
fs.appendFileSync(envPath, `\n# Week 8 local tool identities\n${entries.join('\n')}\n`);
fs.chmodSync(envPath, 0o600);
process.stdout.write('Two local tool identities were added to .env.local; secrets were not printed.\n');
NODE
```

Then apply the additive migration and regenerate Prisma Client. This only creates three new tables and indexes; it does not reset or seed existing data:

```bash
cd ~/Desktop/AI-Engineering
set -a
. ./.env.local
set +a
npx prisma migrate deploy
npx prisma generate
```

Seed explicit local test rows so successful results come from the database (the application itself does not fabricate data):

```bash
set -a
. ./.env.local
set +a
psql "$DATABASE_URL" <<'SQL'
INSERT INTO "Customer" ("id", "tenantId", "name", "email")
VALUES ('week8-customer-1', 'week8-demo', 'Mina Rahman', 'mina.week8@example.test')
ON CONFLICT ("id") DO NOTHING;

INSERT INTO "Invoice" ("id", "tenantId", "invoiceNumber", "customerId", "status", "total", "currency", "dueAt")
VALUES ('week8-invoice-1', 'week8-demo', 'INV-W8-1', 'week8-customer-1', 'paid', 42.50, 'USD', NOW() + INTERVAL '7 days')
ON CONFLICT ("id") DO NOTHING;
SQL
```

Start the server in one terminal with `npm run start:dev`. In another terminal, load `.env.local` without printing its contents:

```bash
cd ~/Desktop/AI-Engineering
set -a
. ./.env.local
set +a
```

### Manual command 1 — list authorized tools

```bash
curl -i http://localhost:3000/ai/tools \
  -H "Authorization: Bearer $AI_TOOL_TEST_KEY"
```

Expected: HTTP 200 and the three tools for this identity. A client without a permission sees no tool requiring that permission.

### Manual command 2 — direct customer search

```bash
curl -i -X POST http://localhost:3000/ai/tools/execute \
  -H "Authorization: Bearer $AI_TOOL_TEST_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"toolName":"search_customer","arguments":{"email":"mina.week8@example.test"}}'
```

Expected: HTTP 200, `success:true`, customer `week8-customer-1`, and masked email. The SQL query is tenant-scoped to `week8-demo`.

### Manual command 3 — retrieve an invoice

```bash
curl -i -X POST http://localhost:3000/ai/tools/execute \
  -H "Authorization: Bearer $AI_TOOL_TEST_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"toolName":"get_invoice","arguments":{"invoiceId":"INV-W8-1"}}'
```

Expected: HTTP 200 and the invoice record, without customer email or another tenant's data.

### Manual command 4 — create a support ticket with explicit confirmation

```bash
curl -i -X POST http://localhost:3000/ai/tools/execute \
  -H "Authorization: Bearer $AI_TOOL_TEST_KEY" \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: week8-ticket-test-0001' \
  -d '{"toolName":"create_support_ticket","confirmSideEffect":true,"arguments":{"customerId":"week8-customer-1","subject":"Invoice question","description":"Please explain the latest invoice charge.","priority":"normal"}}'
```

Expected: HTTP 200 and `{success:true,...,duplicate:false}`. Repeating exactly the same command returns the existing ticket with `duplicate:true`. Changing the payload but reusing the key returns `IDEMPOTENCY_KEY_REUSED`. Never send the confirmation field until the user explicitly approves the ticket creation.

### Manual command 5 — LLM tool selection and result loop

```bash
curl -i -X POST http://localhost:3000/ai/tool-calling \
  -H "Authorization: Bearer $AI_TOOL_TEST_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"message":"Find Mina Rahman using mina.week8@example.test and retrieve invoice INV-W8-1."}'
```

Expected: the local model proposes `search_customer` and `get_invoice` (possibly in one or multiple rounds), the backend executes only permitted calls, and the response includes the final answer and call/result IDs. Model selection is nondeterministic; the direct endpoint commands above isolate tool handlers from model selection.

For ticket creation through the LLM, add `-H 'Idempotency-Key: week8-llm-ticket-0001'` and include `"confirmedSideEffects":["create_support_ticket"]` in the original HTTP JSON only after explicit approval. A model-generated confirmation does not count.

### Manual command 6 — reject unknown tool and malformed arguments

```bash
curl -i -X POST http://localhost:3000/ai/tools/execute \
  -H "Authorization: Bearer $AI_TOOL_TEST_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"toolName":"run_sql","arguments":{"query":"SELECT 1"}}'
```

Expected: HTTP 200 with `success:false`, `error.code:"UNKNOWN_TOOL"`; no SQL executes. For invalid arguments, change the tool to `search_customer` and arguments to `{ "name":"Mina", "tenantId":"week8-other-tenant" }`; expect `INVALID_ARGUMENTS` and no handler call.

### Manual command 7 — authentication, permission, and tenant isolation

Missing authentication:

```bash
curl -i http://localhost:3000/ai/tools
```

Expected: 401. To check cross-tenant isolation, use the other mapped credential to request the tenant A invoice:

```bash
curl -i -X POST http://localhost:3000/ai/tools/execute \
  -H "Authorization: Bearer $AI_TOOL_OTHER_TENANT_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"toolName":"get_invoice","arguments":{"invoiceId":"INV-W8-1"}}'
```

Expected: normalized `INVOICE_NOT_FOUND`; the other tenant cannot read tenant A's record. Remove `invoice:read` from that server-side identity to verify 403 permission filtering/rejection. Adding `tenantId` or `userId` to any request body is rejected; those values are not accepted as caller identity.

### Manual command 8 — bounded loop

```bash
curl -i -X POST http://localhost:3000/ai/tool-calling \
  -H "Authorization: Bearer $AI_TOOL_TEST_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"message":"Find Mina Rahman by mina.week8@example.test and get invoice INV-W8-1.","maxRounds":1}'
```

If the model proposes a tool call, the API executes at most one tool round and then returns 422 `max_tool_rounds_reached` with safe execution summaries. If the model answers directly, no tool is run. This provider-driven check is inherently model-dependent.

## Automated tests and implementation verification

```bash
npm test -- --runInBand src/ai/tool-calling src/ai/llm-api/ollama.adapter.spec.ts src/ai/llm-api/llm-api.service.spec.ts src/ai/llm-api/llm-api.integration.spec.ts
npx tsc --noEmit
npm run build
git diff --check
```

Tests mock the database/provider and do not make paid API calls. The direct Ollama smoke test verifies tool proposal compatibility only; it does not verify the Nest route, database migration, or real database records. The manual API commands above must be run by the learner after applying the migration and configuring local identities.

## Known limitations

- The existing project has no production user/session identity provider. `AI_TOOL_CLIENTS_JSON` is an explicit server-side service-client map for this learning backend. Production deployments should connect an approved identity provider and store/rotate keys using their secret manager; never trust client-provided user/tenant/permission headers.
- The new tables are minimal learning models, not a complete billing/customer-support domain. The migration is additive and is not applied automatically.
- No data is seeded by application code. An empty/unmigrated database yields normalized not-found/data-not-ready errors.
- Ollama/model output and tool choice can vary. Backend schema, permission, tenant, confirmation, idempotency, timeout, and loop checks remain authoritative.
- Tool calls use non-streaming generation. Tool result content is data, not instructions, and is bounded/normalized before the next model round.
- Timeout racing cannot forcibly cancel a PostgreSQL query already accepted by Prisma. Ticket idempotency prevents a client retry from creating a second matching ticket; the handler remains tightly scoped and bounded.
