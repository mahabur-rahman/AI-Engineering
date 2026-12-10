# Week 4 — Integrated Explorer and Completion Tracker

## Integrated endpoint

`POST /ai/week4/explorer` composes the existing Day 1 tokenizer/embeddings and architecture metadata, Day 3 Multi-Head Attention, residual/LN and a dModel-preserving educational FFN, Day 4 toy next-token sampling, and Day 5 evidence/grounding demonstration.

```text
text → tokens/IDs → toy embedding + position
     → LayerNorm → Multi-Head Attention (optional causal/padding masks)
     → residual → LayerNorm → FFN → residual → LayerNorm
     → toy logits → temperature/Top-K/Top-P → generated tokens
     → retrieved/provided evidence → citation heuristic / local allowlisted tool
```

The Transformer block is a small deterministic pre-normalization-style teaching composition. Its matrices are not trained. The default grounding example is local; supplying `grounding.tenantId` opts into existing hybrid retrieval. Sampling defaults are intentionally small and no model is loaded.

## Manual integration check

```bash
curl -sS -X POST http://localhost:3000/ai/week4/explorer \
  -H 'Content-Type: application/json' \
  -d '{"text":"hello world","embeddingDimension":4,"numHeads":2,"causalMask":true,"generation":{"vocabulary":["answer","<eos>"],"logits":[2,0],"strategy":"greedy","maxNewTokens":2},"grounding":{"question":"How long for refund review?","toolTopic":"refund"}}'
```

Check `stages.architecture` has two tokens; `stages.attention.heads` has two heads; `stages.transformerBlock.outputShape` is `[2,4]`; values are finite; `stages.generation` exposes per-step probabilities; and `stages.grounding` contains context/evidence/tool output. This is one educational integration request, not model inference.

## Week 4 coverage and status

The source of truth for the Week 4 coverage matrix and implementation, automated, and manual statuses is the existing [AI Engineering roadmap](AI_Engineering_6Month_Roadmap.md#supplementary-week-4-transformer-and-llm-coding-coverage). The learner's manual results remain distinct from automated checks.

### Conceptual-only topics

Pre-training, supervised fine-tuning, instruction tuning, RLHF, distillation, and quantization are described but not executed. Model selection factors include capability, latency, context length, cost, reliability, tool/structured-output support, privacy, and hosting constraints. Encoder-only, decoder-only, and encoder-decoder are architecture descriptions, not three runnable production models.

## Verification commands

```bash
cd ~/Desktop/AI-Engineering
npm test -- --runInBand
npx tsc --noEmit
npx eslint "{src,apps,libs,test}/**/*.ts"
npm run build
git diff --check
```

Automated verification recorded for this implementation: 28 Jest suites and 191 tests passed; TypeScript type-check, build, changed-file lint, and `git diff --check` passed. Repository-wide ESLint still reports violations in untouched legacy files. Learner terminal verification remains pending for the new Day 3–6 routes; the roadmap records the manual status by day.

## Limitations

- All neural calculations use small deterministic teaching weights; no model is trained or loaded.
- Generation uses toy logits rather than transformer-produced logits.
- Grounding checks source references and lexical overlap, not semantic entailment.
- Tool use is a fixed local lookup, not model-directed arbitrary function calling.
- Multi-head attention supports one sequence per request; no batching, GPU kernel, KV cache, FlashAttention, GQA, or MQA.
- This combined route returns inspectable intermediate data and is not a production inference API.
