# Week 5 — Prompt Engineering Learning Lab

## Purpose and implementation boundary

Week 5 adds an API-based learning lab to the existing NestJS project. The repository has no frontend application, so the interactive exercises are exposed as REST routes under `/ai/prompts`; this change does not add a UI framework. The module builds and validates prompts locally. It does not call an LLM, fabricate inference, or promise security from prompt text.

```mermaid
flowchart TD
  Client[HTTP learner / curl] --> API[PromptEngineeringController]
  API --> Core[PromptEngineeringService]
  API --> Templates[PromptTemplateService]
  API --> Safety[PromptSecurityService]
  Templates --> Memory[(In-memory template and version repository)]
  Safety --> RAG[Existing buildRetrievedContext]
  Core --> JSON[JSON parse and field validation]
```

Templates and versions live in the Nest process memory. They survive requests while the server runs, but reset on restart; this teaching module deliberately adds no database schema or new persistence framework. In a deployed service, move this repository behind an authenticated, durable storage layer and enforce access control in application code.

## Day 1 — Prompt structure and instruction hierarchy

A **prompt** is the input assembled for a model call: role/instructions, context, examples, user request, and output constraints. The explorer keeps `system`, `developer`, `context`, `examples`, `user`, and `outputRequirements` in distinct fields, returns each section, and assembles them in that order. Blank sections are omitted from the assembled string but remain visible as empty values in the section breakdown.

- **System instruction:** usually establishes broad assistant behavior in APIs that expose this role.
- **Developer instruction:** application-level task rules and constraints, where the provider offers this role.
- **User instruction:** the request and data supplied by the end user.
- **Context:** reference facts that help answer the request; it can itself be untrusted.
- **Examples:** input/output pairs that demonstrate a desired pattern.
- **Output requirement:** format and length expectations.

Many providers document a priority order for instruction roles, but role names, exact precedence, and enforcement differ. The conflict endpoint returns mock cases and a teaching explanation; it does not simulate a model’s hidden hierarchy. Keep instructions separate from user data, resolve known conflicts in application-owned policy, and validate the result.

Good: “Classify the message as billing, technical, or account. Return one label. Use only the message.”

Weak: “Look at this and tell me what you think.” The task, evidence, audience, and expected output are unclear.

## Day 2 — Zero-shot, few-shot, and prompt techniques

- **Zero-shot:** task instructions without examples. Use when the task is clear and the model already handles the pattern.
- **One-shot:** one labeled example; useful for showing a compact format or edge case.
- **Few-shot:** several representative examples; useful when labels or output style need demonstration. Bad or biased examples teach the wrong pattern.
- **Role/task/context:** states the assistant’s role, requested operation, and relevant facts.
- **Delimiter-based:** visually separates untrusted input. Delimiters can be copied or semantically overridden by a model; they are not a security boundary.
- **Constraint-based:** explicitly states allowed values, limits, and uncertainty behavior.

The playground includes support classification, invoice extraction, lead qualification, sentiment, and email summary scenarios. It can compare multiple technique strings in one response, accepts caller-edited examples/instructions, and returns a fixed `mockOutput` marked as a fixture—not an LLM result. The role/task/context pattern is: **Role → Task → Context → Examples → Constraints → Output Format**.

## Day 3 — Structured prompting and output validation

The structured builder can request JSON objects (including nested objects, required/optional fields, enums, and arrays), arrays of objects, enum strings, or constrained plain text. It returns a JSON Schema-like description as prompt text and an example when supplied. The schema description is a request, not enforcement.

The validator reports syntax validity separately from structural validity, and returns missing required paths, invalid types, invalid enum values, and unexpected fields. For enum/string JSON values, the input must itself be JSON, for example `"billing"` including the quotes. JSON parsing is necessary but insufficient: parse output, validate it against the application’s expected fields and business rules, then reject or repair invalid output safely.

Malformed-output cases to handle include truncated JSON, trailing commentary, wrong scalar type, missing keys, extra keys, invalid enum values, `null`, and an array where an object was requested. Existing fixed invoice/fraud Zod schemas remain in `src/ai/structured-output.ts`; the learning lab uses a small dynamic field validator because the learner supplies the schema at request time.

## Day 4 — Prompt templates and safe variables

A template combines static instructions with named placeholders such as `{{question}}`. Variables have required/optional status, optional defaults, and descriptions. The renderer checks placeholder declarations and supplied variables, applies defaults, and substitutes values in one pass. It does not evaluate expressions, JavaScript, or nested templates. Special `<`, `>`, and `&` characters in caller-provided values are escaped before inclusion.

Built-in templates cover support replies, invoice extraction, lead qualification, document summaries, and RAG answers. Templates support create/list/view/update/delete/duplicate/load-example/reset/render operations. Missing required variables and unknown names are rejected. Escaping helps preserve the prompt’s visible boundaries, but cannot prevent semantic prompt injection; downstream model output still needs validation.

## Day 5 — Reliability, prompt injection, and leakage

- **Ambiguity:** the requested outcome is underspecified.
- **Instruction conflict:** two instructions demand incompatible behavior.
- **Direct prompt injection:** user input tries to override application instructions or induce a forbidden action.
- **Indirect prompt injection:** retrieved or quoted content embeds instructions that target the model.
- **Prompt leakage:** a request seeks hidden system/developer content, credentials, or private data.
- **Jailbreak attempt:** input tries to evade the model’s stated safety behavior; this overlaps with injection but is not identical.
- **Normal user instruction:** a regular request within the application’s permitted task.

The playground labels content as untrusted, escapes markup, reuses the existing RAG context builder for a retrieved-document example, flags a few suspicious patterns, and provides output-format checks. Pattern matches are educational hints only; both false positives and false negatives are expected. A no-match result does not certify safety.

**A prompt is not a security boundary.** Authentication, authorization, tenant isolation, allowed tools, argument checks, rate limits, and human approval for sensitive actions must be enforced by application code. Do not put secrets in prompts and rely on the model to hide them. Delimiters improve clarity but do not replace these controls.

## Day 6 — Versioning and regression tests

Each template update creates an immutable numbered snapshot with a version ID and change note. The API lists versions, compares prompt lines and variable definitions, renders an older version, and restores a snapshot by creating a new version (history is not rewritten). Built-in examples come with deterministic prompt assertions and fixed mock-output fixtures.

Regression reports separate:

1. **Prompt-structure assertions:** local deterministic checks such as required phrases being present or forbidden phrases absent.
2. **Mock-output checks:** comparisons against caller-authored fixed fixtures (JSON syntax, exact text, or contained text).
3. **Actual model evaluation:** always `not_run` in this module because no model call is made.

The in-memory repository is cleared when Nest restarts. Production rollback, multi-user ownership, and version audit history require durable storage, authentication, and authorization.

## Day 7 — Integration and lifecycle

The six learning modules are exposed through one `PromptEngineeringController`:

```text
HTTP request → prompt builder / structured validator / security playground
             → template repository → versions → regression fixtures and report
```

The controller and three services are registered in `PromptEngineeringModule`, imported by `AiModule`, and use the project’s existing NestJS/Jest stack. The REST response is the teaching interface. No client navigation, frontend component system, generated OpenAPI client, LLM provider, or durable prompt store exists in this repository.

## Endpoint index

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/ai/prompts/examples` | Teaching scenarios and conflict examples |
| POST | `/ai/prompts/structure` | Assemble and inspect prompt sections |
| POST | `/ai/prompts/structure/conflict-demo` | Explain a mock conflict |
| POST | `/ai/prompts/techniques` | Build/compare prompt techniques and examples |
| POST | `/ai/prompts/structured` | Build an object/array/enum/text prompt |
| POST | `/ai/prompts/structured/validate` | Validate output syntax and structure |
| GET | `/ai/prompts/security/scenarios` | List threat-learning cases |
| POST | `/ai/prompts/security/inspect` | Inspect untrusted content and construct a safe-labeled mock prompt |
| POST | `/ai/prompts/security/validate-output` | Check JSON, enum, or text limits |
| GET/POST | `/ai/prompts/templates` | List or create templates |
| GET | `/ai/prompts/templates/examples` | List built-in template definitions |
| POST | `/ai/prompts/templates/examples/:exampleId/load` | Create an editable example copy |
| GET/PATCH/DELETE | `/ai/prompts/templates/:id` | View, update, or delete |
| POST | `/ai/prompts/templates/:id/duplicate` | Duplicate a template |
| POST | `/ai/prompts/templates/:id/reset` | Restore a built-in template (adds a version) |
| POST | `/ai/prompts/templates/:id/render` | Render a chosen/current version |
| GET | `/ai/prompts/templates/:id/versions` | Version history |
| POST | `/ai/prompts/templates/:id/versions/compare` | Compare two version IDs |
| POST | `/ai/prompts/templates/:id/versions/:versionId/restore` | Restore by creating a new version |
| GET/POST | `/ai/prompts/templates/:id/tests` | List or add prompt regression cases |
| POST | `/ai/prompts/templates/:id/tests/run` | Run deterministic prompt and mock-fixture checks |

Nest POST endpoints return HTTP 201 by default; PATCH and GET return HTTP 200. Invalid values return HTTP 400, and unknown template/version IDs return HTTP 404.

## Manual terminal guide

No additional service is needed for these endpoints. In Terminal 1:

```bash
cd ~/Desktop/AI-Engineering
npm run start:dev
```

In Terminal 2, check prompt assembly and section ordering:

```bash
curl -i -X POST http://localhost:3000/ai/prompts/structure \
  -H 'Content-Type: application/json' \
  -d '{"system":"Be accurate.","developer":"Use only supplied facts.","context":"Refunds are reviewed in five days.","examples":[{"input":"How long?","output":"Five days."}],"user":"Classify the next message.","outputRequirements":"Return one sentence."}'
```

Compare zero-shot and few-shot prompting with a fixed teaching scenario:

```bash
curl -sS -X POST http://localhost:3000/ai/prompts/techniques \
  -H 'Content-Type: application/json' \
  -d '{"scenario":"support_classification","compareTechniques":["zero-shot","one-shot","few-shot","delimiter","constraints"]}'
```

`comparisons` should contain five prompts with different example counts/sections; `mockOutputDisclaimer` says the fixture was not model-generated.

Build a nested JSON request:

```bash
curl -sS -X POST http://localhost:3000/ai/prompts/structured \
  -H 'Content-Type: application/json' \
  -d '{"outputType":"object","fields":[{"name":"invoiceId","type":"string","required":true},{"name":"status","type":"enum","required":true,"enumValues":["paid","overdue"]},{"name":"customer","type":"object","required":false,"properties":[{"name":"name","type":"string","required":true}]}]}'
```

Validate valid and invalid output. Valid JSON with a wrong enum should report `syntaxValid:true`, `structureValid:false`, and `invalidEnumValues`:

```bash
curl -sS -X POST http://localhost:3000/ai/prompts/structured/validate \
  -H 'Content-Type: application/json' \
  -d '{"rawOutput":"{\"invoiceId\":\"INV-1\",\"status\":\"pending\"}","fields":[{"name":"invoiceId","type":"string","required":true},{"name":"status","type":"enum","required":true,"enumValues":["paid","overdue"]}]}'
```

Inspect an indirect injection example. Verify the response marks retrieved context as untrusted, includes `[Source 1]`, and sets `delimiterGuaranteesSecurity:false`:

```bash
curl -sS -X POST http://localhost:3000/ai/prompts/security/inspect \
  -H 'Content-Type: application/json' \
  -d '{"scenarioId":"indirect-injection"}'
```

List built-in templates and prompt test cases:

```bash
curl -sS http://localhost:3000/ai/prompts/templates
```

Copy the `id` of `Invoice extraction` from that response into the next command. The default test should pass against the in-memory mock fixture and clearly report `actualModelEvaluation:"not_run"`:

```bash
curl -sS -X POST http://localhost:3000/ai/prompts/templates/PASTE_TEMPLATE_ID/tests/run \
  -H 'Content-Type: application/json' \
  -d '{}'
```

Create and render a template; confirm angle brackets are escaped, required variables are checked, and no LLM call occurs:

```bash
curl -i -X POST http://localhost:3000/ai/prompts/templates \
  -H 'Content-Type: application/json' \
  -d '{"name":"Manual test","description":"Template test","template":"Question: {{question}}","variables":[{"name":"question","required":true}]}'
```

Copy the returned `id` and render it:

```bash
curl -sS -X POST http://localhost:3000/ai/prompts/templates/PASTE_TEMPLATE_ID/render \
  -H 'Content-Type: application/json' \
  -d '{"values":{"question":"<script>hello</script>"}}'
```

The prompt output should contain `&lt;script&gt;` instead of executable-looking markup. The template API is in-memory; restarting the server clears user-created templates and versions.

## Automated verification commands

```bash
cd ~/Desktop/AI-Engineering
npx jest --runInBand --runTestsByPath src/ai/prompts/prompt-engineering.service.spec.ts src/ai/prompts/prompt-security.service.spec.ts src/ai/prompts/prompt-template.service.spec.ts src/ai/prompts/prompt-engineering.integration.spec.ts
npm test -- --runInBand --silent
npx tsc --noEmit
npx eslint src/ai/prompts src/ai/prompts/prompt-engineering.controller.ts src/ai/prompts/prompt-engineering.module.ts
npm run build
git diff --check
```

Latest automated results: **32 suites and 219 tests passed**; type-check, build, changed-file ESLint, and diff check passed. Repository-wide ESLint reports 40 pre-existing errors in untouched AI/RAG, reranking, structured-output, retrieval, and vector files; it reports no errors in the new Week 5 files. No end-to-end suite files are currently present under `test/`. Do not claim API manual checks passed until the learner supplies terminal output.

## Interview preparation — 25 concise answers

1. **What is prompt engineering?** Designing and iterating instructions, context, examples, and constraints so a model is more likely to produce a useful, valid response.
2. **What makes a good prompt?** A specific task, relevant context, clear constraints, representative examples when useful, and a testable output format.
3. **System vs developer vs user?** System usually sets broad behavior, developer defines application behavior, and user supplies the request/data; providers expose and define these roles differently.
4. **Instruction hierarchy?** A model/provider’s conflict-resolution precedence among instruction sources. Never assume identical enforcement across providers.
5. **Zero-shot?** Give the task without examples.
6. **Few-shot?** Include a small set of demonstrations to show labels or output patterns.
7. **Zero-shot vs few-shot?** Few-shot spends context on examples and can clarify edge cases; zero-shot is shorter and works when the task is already clear.
8. **Structured prompting?** State output fields, types, allowed values, and constraints explicitly.
9. **How request valid JSON?** Describe the exact object/array and give a valid example; use provider schema mode when available, then still parse and validate.
10. **Why validate output?** Prompts cannot guarantee syntax, types, required fields, or business-rule correctness.
11. **Prompt template?** Reusable prompt text with named dynamic variables.
12. **Manage dynamic variables?** Declare names and required/default behavior, validate substitutions, escape boundary-sensitive values, and never evaluate user expressions.
13. **Prompt injection?** Untrusted text attempts to change instructions or induce behavior outside its intended data role.
14. **Indirect injection?** Such instructions arrive through retrieved documents, tool output, email, or other content rather than the direct user prompt.
15. **Prompt leakage?** Disclosure of hidden instructions or sensitive information; do not place secrets in prompts.
16. **Protect from injection?** Enforce authorization and tenant boundaries in code, constrain tools, validate inputs/outputs, monitor, and require approval for sensitive actions.
17. **Why are delimiters insufficient?** They clarify boundaries but a model can still follow malicious content or misread the boundary.
18. **Handle ambiguity?** Ask a clarifying question or define a safe, explicit default and disclose assumptions.
19. **Handle conflicts?** Resolve known policy conflicts in application-owned instructions and reject contradictory output; provider role hierarchy can vary.
20. **Prompt versioning?** Keep immutable snapshots and metadata so a change can be reviewed, compared, reproduced, and restored.
21. **Prompt regression testing?** Run a stable dataset of prompt assertions and output fixtures against each candidate version.
22. **Evaluate prompt quality?** Measure task-specific quality, format validity, grounding, failure rate, latency/cost, and safety across representative cases.
23. **Rollback a bad version?** Restore its content as a new current version while keeping history, then re-run regression tests.
24. **Environment-specific prompts?** Keep environment differences explicit and versioned; inject configuration safely and never embed credentials.
25. **Production prompt manager?** Versioned storage, review/approval, access control, test datasets, telemetry, deployment/rollback, output validation, and model-specific evaluation.

Useful follow-up: “Which test would catch this prompt regression?” A strong answer names a concrete example and the measurable assertion.

## Common mistakes and limitations

- Adding many vague instructions instead of removing ambiguity.
- Choosing examples that contradict the desired behavior or omit important edge cases.
- Treating “Return JSON” as a parser or schema guarantee.
- Putting user/retrieved text in a privileged instruction section.
- Treating delimiter tags or regex detection as a security boundary.
- Allowing model text to decide authorization, tenant scope, payments, or other privileged actions.
- Updating prompt text without versioning and regression checks.
- Claiming fixture results as model evaluation.

The in-memory storage is single-process and ephemeral, and the exercises are not authenticated. Mock attack detection is incomplete; template escaping changes visible special characters; mock outputs do not predict model quality. Add a durable, authenticated store and application-level controls before production use.

## Week 5 completion checklist

- [x] Day 1–7 concepts and limitations documented.
- [x] Six learning modules implemented and mounted as REST routes.
- [x] Built-in examples, reset/load behavior, and manual curl instructions documented.
- [x] Template CRUD, variables, snapshots, comparison, restoration, and regression fixtures implemented.
- [x] Structured prompt builder and syntax/shape validator implemented.
- [x] Security examples, RAG context reuse, heuristic detector, and output validation implemented.
- [x] Automated service and HTTP integration tests written.
- [x] Automated regression and HTTP integration suite (32 suites / 219 tests).
- [x] Type-check, build, scoped lint, and diff check.
- [ ] Learner manual terminal verification — pending learner output.
- [x] Code committed and pushed on `staging` (`66aae5f`), merged and pushed to `main` (`fa856d3`); synced back to `staging`.

## Dependency audit

No new packages were required. Existing NestJS, TypeScript/Node built-ins, Jest, and the installed Zod dependency are sufficient; this module uses the current dependency set and adds no migration.
