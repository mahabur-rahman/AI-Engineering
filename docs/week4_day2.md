# Week 4 — Day 2: Self-Attention and Q/K/V

## Scope

The educational endpoint `POST /ai/transformer/self-attention` makes the single-head self-attention arithmetic visible: input vectors, Q/K/V projections, `Q × Kᵀ`, scaling by `√dK`, row softmax, and the weighted sum of V. It reuses Day 1's tokenizer and deterministic token-embedding-plus-position output by default. Optional input vectors and projection matrices let a learner check a hand-worked example.

This is a deterministic simulation with hand-set weights. It is not a trained Transformer or actual LLM inference. The implementation deliberately demonstrates one attention head; a real multi-head layer runs separate projections per head and combines their outputs. Q/K/V weights here are pedagogical defaults, not learned parameters.

## What the endpoint returns

- `tokenizer`: tokens and IDs from the Day 1 explorer, plus which input-vector source was used.
- `projection`: projection matrices, Q, K, V, and their dimensions.
- `attention`: raw scores, `dK`, scale factor, scaled scores, optional causal mask, softmax weights, row sums, and final weighted outputs.
- `heads` and `complexity`: single-head limitation and the `n × n`, approximately `O(n² × dK)` score computation.

For an input matrix `X`, the projections are `Q = XWq`, `K = XWk`, and `V = XWv`. Scores are `QKᵀ`; each score is divided by `√dK`; each row is softmax-normalized; and each output row is the weighted sum of value rows. Softmax subtracts the largest unmasked score before exponentiating, improving numerical stability. With causal masking, keys at positions after a query position are excluded and get exactly zero attention weight.

## Small numerical example

Use two input vectors and identity projections:

```text
X = Q = K = V = [[1, 0], [0, 1]]
Wq = Wk = Wv = [[1, 0], [0, 1]]
QKᵀ = [[1, 0], [0, 1]]
dK = 2; √dK ≈ 1.414214
scaled scores ≈ [[0.707107, 0], [0, 0.707107]]
weights ≈ [[0.669762, 0.330238], [0.330238, 0.669762]]
output ≈ [[0.669762, 0.330238], [0.330238, 0.669762]]
```

With `causalMask: true`, the first row cannot see the second token: its weights become `[1, 0]` and output `[1, 0]`. The second row can see both tokens and remains normalized.

Attention weights describe how this toy calculation combines the supplied value vectors for each query. They are not guaranteed explanations of a model's reasoning or causal importance.

## Request fields and validation

All fields are optional. Defaults use Day 1 vectors with dimension 4, identity `Wq`, a deterministic `Wk`, deterministic diagonal `Wv`, and no causal mask.

| Field                                        | Purpose                                                                                                                     |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `text`                                       | Input token sequence, tokenized by the Day 1 educational regex tokenizer.                                                   |
| `embeddingDimension`                         | Input vector width, integer from 2 through 16.                                                                              |
| `inputVectors`                               | Optional finite rectangular token-by-feature matrix; rows must match token count and width must match `embeddingDimension`. |
| `queryWeights`, `keyWeights`, `valueWeights` | Optional finite rectangular projection matrices with one row per input feature. Q and K projected widths must match.        |
| `causalMask`                                 | Optional boolean; when true, masks future token positions.                                                                  |

Empty token sequences, more than 32 tokens, malformed/ragged/non-finite matrices, invalid dimensions, and invalid mask values return HTTP 400. No new dependency, model, paid API, or external service is required.

## Automated verification

```bash
cd ~/Desktop/AI-Engineering
npx jest --runInBand --runTestsByPath src/ai/self-attention-explorer.service.spec.ts
npx eslint src/ai/self-attention-explorer.service.ts src/ai/self-attention-explorer.service.spec.ts src/ai/ai.controller.ts src/ai/ai.module.ts src/ai/dto/self-attention-explorer-request.dto.ts
npx tsc --noEmit
npm run build
```

The unit tests cover Q/K/V shapes, raw and scaled scores, stable softmax and row normalization, weighted output, future-token masking, invalid vectors/projections, empty input, and invalid dimensions/mask types.

## Manual terminal checks

Start the application in one terminal if it is not already running:

```bash
cd ~/Desktop/AI-Engineering
npm run start:dev
```

In another terminal, run the exact two-vector example:

```bash
curl -sS -X POST http://localhost:3000/ai/transformer/self-attention \
  -H 'Content-Type: application/json' \
  -d '{"text":"alpha beta","embeddingDimension":2,"inputVectors":[[1,0],[0,1]],"queryWeights":[[1,0],[0,1]],"keyWeights":[[1,0],[0,1]],"valueWeights":[[1,0],[0,1]]}'
```

Expected: HTTP 201; Q, K, V and raw score matrix are the 2×2 identity matrix; `scaleFactor` is about `1.414214`; each attention row sums to 1; and output is approximately `[[0.669762,0.330238],[0.330238,0.669762]]`.

Check causal masking with the same input:

```bash
curl -sS -X POST http://localhost:3000/ai/transformer/self-attention \
  -H 'Content-Type: application/json' \
  -d '{"text":"alpha beta","embeddingDimension":2,"inputVectors":[[1,0],[0,1]],"queryWeights":[[1,0],[0,1]],"keyWeights":[[1,0],[0,1]],"valueWeights":[[1,0],[0,1]],"causalMask":true}'
```

Expected: `attention.mask[0]` is `[false,true]`, first-row weights are `[1,0]`, masked weight is zero, and all row sums remain 1.

Check malformed input returns HTTP 400:

```bash
curl -i -X POST http://localhost:3000/ai/transformer/self-attention \
  -H 'Content-Type: application/json' \
  -d '{"text":"alpha beta","embeddingDimension":2,"inputVectors":[[1,0]]}'
```

The learner supplied successful terminal outputs for the numerical example, causal-mask example, mismatched-vector 400 validation, and empty-input 400 validation on 2026-12-10. These confirm the Day 2 single-head endpoint only; Day 3 multi-head masking still has separate manual checks pending.

## Limitations

- Day 1's regex tokenizer and deterministic toy embeddings are not production tokenizer or semantic embedding implementations.
- Default projection matrices are fixed teaching values; there is no training or learned attention.
- Only single-head attention is calculated. Multi-head structure is described in the response but not simulated.
- No dropout, padding mask, batching, KV cache, optimized kernels, actual decoder/model layers, or model inference is implemented.
- The `n × n` score matrix means memory and compute grow quadratically with sequence length; input is capped at 32 tokens for this small explorer.
- Attention weights show this calculation's value mixing; they are not a complete or guaranteed explanation of model behavior.
