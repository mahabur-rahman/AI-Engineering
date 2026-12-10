# Week 4 — Day 3: Multi-Head Attention & Attention Masking

## Scope and implementation

The educational endpoint `POST /ai/transformer/multi-head-attention` extends Day 2's Self-Attention Explorer. It reuses the Day 1 tokenizer and deterministic embedding-plus-position vectors, and calls the Day 2 shared scaled-dot-product attention core for each head. No new dependency or external model is used.

This is a reproducible simulation with fixed demonstration matrices, not a trained network or production LLM. It supports one sequence per request (no batch dimension) and standard equal-sized heads. `dModel` is limited to 2–16, sequence length to 32, and `dModel` must divide evenly by `numHeads`.

## Data flow and dimensions

For input `X` with shape `[sequenceLength, dModel]`, the explorer computes:

```text
Q = X Wq    K = X Wk    V = X Wv
Split each last dimension into numHeads blocks of headDim = dModel / numHeads
For each head i: head_i = softmax((Qi Kiᵀ / √headDim) with masks) Vi
Concatenate heads along the feature dimension
Final = Concat(head_1, ..., head_h) Wᴼ
```

Example `dModel=8`, `numHeads=2`, `headDim=4`:

| Stage               | Shape                                 |
| ------------------- | ------------------------------------- |
| Input X             | `[sequenceLength, 8]`                 |
| Projected Q, K, V   | each `[sequenceLength, 8]`            |
| Split Q, K, V       | each `[2, sequenceLength, 4]`         |
| Scores per head     | `[2, sequenceLength, sequenceLength]` |
| Each head output    | `[sequenceLength, 4]`                 |
| Concatenated output | `[sequenceLength, 8]`                 |
| Output projection   | `[sequenceLength, 8]`                 |

Each head operates on a different slice of the projected feature vectors. The default Q/K/V and output projection matrices are deterministic and distinct educational values; request fields can override them with finite square matrices to inspect calculations. They are not learned weights.

The response contains input vectors, projection matrices, full projected Q/K/V, each head's Q/K/V, raw/scaled/masked scores, masks, weights, row sums, head outputs, concatenated values, output projection, and final outputs. Sequences are capped to keep responses manageable.

## Causal, padding, and combined masks

In the request, `causalMask: true` blocks key positions after the query position. `validTokens` describes padding: `true` means a real token, `false` means padding. Padding positions are blocked as keys for every query. A padded query row may still produce an output; callers should ignore outputs at padded query positions.

The combined mask is a boolean `[sequenceLength, sequenceLength]` matrix where `true` means blocked:

```text
blocked(query, key) = (causalMask AND key > query) OR (validTokens[key] = false)
```

The response exposes `masking.causalMask`, `masking.paddingMask`, and `masking.combinedMask` separately. Each head also returns `appliedMask` so the mask used before its softmax is visible.

Masking is applied to scores before softmax. Masked probabilities are exactly zero. If every key in a query row is blocked, the implementation defines that row's weights and head output as all zeros. This avoids NaN/Infinity and is useful for early causal rows whose available keys are all padding. Such a row has a weight sum of zero rather than one because it has no valid probability outcomes.

| Mask     | Blocks                       | Typical purpose                                  |
| -------- | ---------------------------- | ------------------------------------------------ |
| Causal   | Future key positions         | Autoregressive decoder cannot see future tokens. |
| Padding  | Invalid/padded key positions | Batch padding must not contribute content.       |
| Combined | Either future or padded keys | Decoder sequence containing padding.             |

Batching is not implemented; `validTokens` applies to the single sequence in a request.

## Example requests

Default educational example (`dModel=4`, `numHeads=2`):

```bash
curl -sS -X POST http://localhost:3000/ai/transformer/multi-head-attention \
  -H 'Content-Type: application/json' \
  -d '{"text":"hello world","dModel":4,"numHeads":2}'
```

Look for two entries in `heads`, `headDim:2`, per-head score matrices shaped `[sequenceLength, sequenceLength]`, and `combination.finalOutput` shaped `[sequenceLength,4]`.

Inspect larger shape values (`dModel=8`, `numHeads=2`, `headDim=4`):

```bash
curl -sS -X POST http://localhost:3000/ai/transformer/multi-head-attention \
  -H 'Content-Type: application/json' \
  -d '{"text":"hello world","dModel":8,"numHeads":2,"headDim":4}'
```

Expected: `configuration.shape.input` and `finalOutput` are `[2,8]`; `perHeadQKV` is `[2,2,4]`; two head entries each have Q/K/V rows of width 4.

Causal and padding masks together:

```bash
curl -sS -X POST http://localhost:3000/ai/transformer/multi-head-attention \
  -H 'Content-Type: application/json' \
  -d '{"text":"hello world there","dModel":4,"numHeads":2,"causalMask":true,"validTokens":[false,true,true]}'
```

The first query row has no allowed key (the first key is padding and later keys are causal-future), so every head's first-row weights and output should be zeros. Remaining rows can attend only to valid keys that are not in the future.

Padding mask by itself (the second token is padding):

```bash
curl -sS -X POST http://localhost:3000/ai/transformer/multi-head-attention \
  -H 'Content-Type: application/json' \
  -d '{"text":"hello world","dModel":4,"numHeads":2,"validTokens":[true,false]}'
```

Check `masking.paddingMask` has a blocked second column, each head's attention weights in that column are zero, and each row sum is 1 because the first key remains valid.

Fully padded sequence:

```bash
curl -sS -X POST http://localhost:3000/ai/transformer/multi-head-attention \
  -H 'Content-Type: application/json' \
  -d '{"text":"hello world","dModel":4,"numHeads":2,"validTokens":[false,false]}'
```

Every head's attention weights and outputs should be finite zeros. This row has no valid keys, so its sum is zero by the documented safe behavior.

Invalid configuration example (`dModel` not divisible by `numHeads`) should return HTTP 400:

```bash
curl -i -X POST http://localhost:3000/ai/transformer/multi-head-attention \
  -H 'Content-Type: application/json' \
  -d '{"text":"hello world","dModel":4,"numHeads":3}'
```

Expected: `400 Bad Request` with a message explaining that `dModel` must be divisible by `numHeads`.

## Automated verification

```bash
cd ~/Desktop/AI-Engineering
npx jest --runInBand --runTestsByPath src/ai/multi-head-attention-explorer.service.spec.ts src/ai/self-attention-explorer.service.spec.ts src/ai/transformer-explorer.service.spec.ts
npx eslint src/ai/multi-head-attention-explorer.service.ts src/ai/multi-head-attention-explorer.service.spec.ts src/ai/self-attention-explorer.service.ts src/ai/ai.controller.ts src/ai/ai.module.ts src/ai/dto/multi-head-attention-explorer-request.dto.ts
npx tsc --noEmit
npm run build
```

Tests cover head splitting and dimensions, distinct Q/K/V projections, concatenation and `Wᴼ`, deterministic output, causal and padding masks, combined masks, fully masked/all-padding rows, several sequence lengths, invalid configuration/input/projection/mask shapes, overflow rejection, and stable large-score softmax.

Latest local verification: **3 suites and 35 tests passed**; scoped ESLint, `npx tsc --noEmit`, `npm run build`, and `git diff --check` passed. Manual terminal verification is still pending.

## Limitations

- Single request handles one sequence, with no batch processing or batch mask broadcasting.
- Equal head sizes are required (`dModel % numHeads === 0`).
- Fixed educational projection values do not learn or guarantee interpretable head behavior.
- No dropout, training, KV cache, optimized attention kernel, GQA/MQA, FlashAttention, or actual LLM inference is included.
- Score storage grows as `numHeads × sequenceLength²`; this explorer caps sequence length at 32.
- A zero row denotes a fully masked query with no valid keys; it is intentionally not normalized to one.

Manual terminal verification is pending the learner's run.
