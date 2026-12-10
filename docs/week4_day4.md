# Week 4 — Day 4: LLM Generation and Sampling

## Purpose and boundaries

`POST /ai/transformer/generation-explorer` demonstrates the next-token decoding loop using a small fixed vocabulary and supplied or deterministic toy logits. It does not call Ollama, load a model, or claim toy scores approximate a trained LLM.

For a vocabulary of size `V`, each step starts with `V` logits (unnormalized scores). Stable softmax subtracts the largest value before exponentiation. Sampling transformations run in this explicit order:

```text
logits → divide by temperature → Top-K filter → stable softmax
       → Top-P nucleus filter → renormalize → greedy choice or seeded sample
```

Temperature `T` changes logits to `zᵢ/T`: lower `T` sharpens probabilities and higher `T` flattens them. Top-K retains the K highest logits (ties favor earlier vocabulary entries). Top-P ranks the post-Top-K probabilities, retains candidates through the first item that makes cumulative mass reach P, then renormalizes. If K exceeds vocabulary size it is clipped. Greedy always selects the highest raw logit; it is deterministic and ignores randomness.

Generation supports one logits vector reused each step or a `stepLogits` list (last row repeats if generation continues). A seed makes sampling repeatable. Without a seed, `reproducible` is false. Multi-token stop sequences are exact token arrays checked against the combined prompt and generated sequence, so a match can span generated token boundaries. Stop tokens are included in `generatedTokens`; `<eos>` also stops generation.

## API fields

`vocabulary`, `logits`, `stepLogits`, `promptTokens`, `maxNewTokens`, `strategy` (`sample` or `greedy`), `temperature` (0–5 exclusive at zero), `topK`, `topP` (0–1), `seed`, and `stopSequences: string[][]` are supported. Empty/duplicate vocabularies, wrong logit widths, NaN/Infinity logits, invalid sampling settings, and malformed stop sequences return HTTP 400.

Every `steps[]` item exposes input and prior context tokens, logits, probabilities before/after temperature, Top-K/Top-P candidates, final normalized probabilities, chosen token, random draw when applicable, and stop status.

## Manual checks

Start the server with `npm run start:dev` if needed. Greedy selection, filters, per-step logits, seed, and stop sequence:

```bash
curl -sS -X POST http://localhost:3000/ai/transformer/generation-explorer \
  -H 'Content-Type: application/json' \
  -d '{"promptTokens":["prompt"],"vocabulary":["fast","careful","done"],"stepLogits":[[3,1,0],[0,1,3]],"maxNewTokens":4,"strategy":"greedy","temperature":0.8,"topK":2,"topP":0.8,"seed":42,"stopSequences":[["fast","done"]]}'
```

Expected: `generatedTokens` is `fast, done`, `stopReason` is `stop_sequence`, two steps are returned, each `finalProbabilities` row sums to approximately 1, and the second step's context contains `fast`. The final stop sequence is included in the returned tokens.

Greedy and maximum-token stop:

```bash
curl -sS -X POST http://localhost:3000/ai/transformer/generation-explorer \
  -H 'Content-Type: application/json' \
  -d '{"vocabulary":["low","high"],"logits":[-2,3],"strategy":"greedy","maxNewTokens":2}'
```

Expected: two `high` tokens and `stopReason:"max_new_tokens"`.

Invalid temperature should return 400:

```bash
curl -i -X POST http://localhost:3000/ai/transformer/generation-explorer \
  -H 'Content-Type: application/json' \
  -d '{"vocabulary":["a"],"logits":[1],"temperature":0}'
```

## Automated tests and limitations

```bash
npx jest --runInBand --runTestsByPath src/ai/llm-generation-explorer.service.spec.ts
```

Tests cover stable probability normalization, temperature changes, deterministic Top-K ties/clipping, Top-P crossing and normalization, seeded repeatability, greedy decoding, per-step context, cross-token stop sequences, EOS/max-token stops, and invalid inputs. This playground has no learned logits, tokenizer, beam search, streaming, or actual model inference. Top-P/Top-K demonstrations are educational and do not exactly reproduce every inference engine's sampling semantics.
