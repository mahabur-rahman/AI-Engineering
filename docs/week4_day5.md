# Week 4 — Day 5: Hallucination, Grounding, and Evidence

## Purpose and boundaries

`POST /ai/grounding/explorer` demonstrates the difference between an unsupported fluent claim and an answer accompanied by retrieved/provided evidence. It does not generate a real model answer. It reuses Week 3's `HybridRetrievalService` when a `tenantId` is supplied, and reuses `buildRetrievedContext()` for source-labelled context. For a local deterministic demo, pass `documents` directly; those are ranked with a small lexical-overlap demonstration.

The validator checks source labels such as `[Source 1]`, invalid/missing citations, and lexical overlap between claims and evidence. This is a basic educational signal, not entailment, a semantic fact-checker, or proof that the answer is true. Conflicting records are surfaced for source-priority/human review rather than automatically resolved.

## Safe local mock tool

The fixed `lookupPolicy` tool accepts only `refund`, `support`, `parking`, or `billing`. It returns a local constant. User input cannot select arbitrary functions, execute code, or issue database operations. Tool output remains a separate structured field and may be cited as `[Tool: lookupPolicy]` in the educational draft.

## Comparison modes

The response shows no-context, retrieved-context, retrieved-plus-validation, and tool-result-plus-validation examples. It also includes deterministic unsupported-claim, missing-context, conflicting-context, and incorrect-assumption cases. Grounding can reduce some unsupported statements but cannot guarantee correctness.

## Manual checks

Use supplied documents for a database-independent terminal check:

```bash
curl -sS -X POST http://localhost:3000/ai/grounding/explorer \
  -H 'Content-Type: application/json' \
  -d '{"question":"How long are refund requests reviewed?","documents":[{"id":"refund-1","title":"Refund policy","content":"Refund requests are reviewed within five business days by the billing team."},{"id":"other-1","title":"Office","content":"Employees register vehicles before using staff parking."}],"responseText":"Refund requests are reviewed within five business days. [Source 1]","toolTopic":"refund"}'
```

Expected: only `refund-1` appears among relevant provided documents; context contains `[Source 1]`; validation has citation 1 and reports `heuristically_supported`; local tool output says five business days and `arbitraryExecutionAllowed:false`.

Unsupported response check:

```bash
curl -sS -X POST http://localhost:3000/ai/grounding/explorer \
  -H 'Content-Type: application/json' \
  -d '{"question":"Do you ship internationally?","documents":[{"id":"refund-1","title":"Refund policy","content":"Refunds are reviewed within five business days."}],"responseText":"Yes, free worldwide shipping is guaranteed."}'
```

Expected: the unrelated refund source is not selected; the response validator returns `no_evidence` or `review_needed`, with unsupported claim details. Exact lexical results depend on word overlap.

To use the existing database-backed hybrid retrieval instead, provide a populated tenant ID:

```bash
curl -sS -X POST http://localhost:3000/ai/grounding/explorer \
  -H 'Content-Type: application/json' \
  -d '{"question":"How long are refund requests reviewed?","tenantId":"YOUR_EXISTING_TENANT_ID","toolTopic":"refund"}'
```

This requires the project's existing PostgreSQL/pgvector and embedding services to be available.

## Automated tests

```bash
npx jest --runInBand --runTestsByPath src/ai/grounding-explorer.service.spec.ts
```

Tests cover provided-context ranking, reuse of hybrid retrieval, citations, unsupported claims, no-context behavior, the allowlisted mock tool, and invalid inputs. No semantic fact verification or external tool execution is implemented.
