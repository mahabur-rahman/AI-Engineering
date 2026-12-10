# Week 4 — Day 1: Transformer Architecture Fundamentals

## লক্ষ্য ও বাস্তবায়নের সীমা

এই দিনের coding exercise হলো ছোট educational Transformer Architecture Explorer। এটি `POST /ai/transformer/explorer` endpoint-এ text নিয়ে tokenization, token IDs, deterministic toy embeddings, sinusoidal positional information, architecture configurations, transformer block explanation এবং simulated autoregressive generation ফেরত দেয়।

**এটি trained বা functioning Transformer model নয়।** Token embeddings learned weights থেকে আসে না, attention/Q-K-V হিসাব হয় না, এবং generation কোনো LLM call করে না। Output-এর `educationalOnly`, `disclaimer` ও `actualLlmInference:false` এই সীমা স্পষ্ট করে।

## Concepts এবং output

### Tokenization ও token ID

`TransformerExplorerService` একটি ছোট regex tokenizer ব্যবহার করে, যা শব্দ, সংখ্যা ও punctuation আলাদা করে। এটি BPE/WordPiece বা production tokenizer নয়; real LLM-এ সাধারণত subword tokenization থাকে। Vocabulary ছোট ও fixed; অজানা token `<unk>` ID `1` পায়। তাই একই vocabulary-তে repeated token একই ID পায়। Empty বা whitespace-only text-এ token/ID list ফাঁকা ফেরে।

উদাহরণ `Transformers process language.`-এ শব্দগুলো fixed vocabulary-তে আছে, কিন্তু period নেই—তাই period `<unk>` হবে। Response-এর `tokenizer.tokens` প্রতিটি original token, integer `tokenId`, vocabulary token এবং unknown status দেখায়। `tokenizer.tokenToId`, `tokenizer.idToToken` এবং `tokenizer.specialTokens` mapping-ও পাওয়া যায় (`<pad>`, `<unk>`, `<eos>`)। Token ID কেবল embedding lookup-এর discrete key; এটি নিজে কোনো vector বা অর্থের numeric মাপ নয়।

### Embedding ও positional information

Fixed vocabulary-র প্রতিটি token ID-র জন্য ছোট deterministic lookup table তৈরি হয়। `embeddingDimension` দিয়ে প্রতিটি row-র dimension বেছে নেওয়া যায়। Embedding values `-0.1` থেকে `0.1`-এর মধ্যে থাকে, যাতে positional vector যোগ হওয়ার প্রভাব দেখা যায়। Invalid/unknown ID নিরাপদে `<unk>` row `1` ব্যবহার করে। এগুলো reproducible illustration; কোনো model training বা pretrained semantic embedding নয়।

`sinusoidalPositionEncoding(position, dimension)` attention code থেকে আলাদা calculation। Standard formula:

```text
PE(pos, 2i)   = sin(pos / 10000^(2i / d_model))
PE(pos, 2i+1) = cos(pos / 10000^(2i / d_model))
```

প্রতিটি representation-এ `tokenEmbedding`, `positionalEncoding`, এবং element-wise sum `embeddingPlusPosition` ফেরত আসে। Position zero-তে sine slots `0`, cosine slots `1`। Learned positional embeddings ও RoPE positional information দেওয়ার অন্য পদ্ধতি; এগুলো এই sinusoidal encoding-এর সমান নয় এবং এখানে implement করা হয়নি।

### Architecture configurations

| Configuration              | Information flow                                                                                    | Typical use                                                   |
| -------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Encoder-only (BERT-style)  | Token IDs → embeddings + positions → stacked bidirectional encoder blocks → output representations. | Classification, token labeling, masked-token representations. |
| Decoder-only (GPT-style)   | Token IDs → embeddings + positions → stacked causal decoder blocks → next-token prediction.         | Autoregressive generation and completion.                     |
| Encoder-decoder (T5-style) | Source encoder → encoder output → decoder with causal self-attention and cross-attention → output.  | Translation, summarization, text-to-text tasks.               |

`architectureConfigurations` প্রতিটিতে encoder/decoder উপস্থিতি, causal mask, attention pattern, tasks ও information flow বর্ণনা করে। Encoder-decoder-এ cross-attention encoder output-কে decoder-এর কাছে architectural component হিসেবে দেখায়। এগুলো explanatory configurations, runnable model graphs নয়।

### Transformer block, FFN, residual ও LayerNorm

`simplifiedTransformerBlock.diagram` একটি সাধারণ pre-normalization-style flow দেখায়:

```text
input → LayerNorm → self-attention → residual add
      → LayerNorm → feed-forward network → residual add → output
```

এই Day 1 endpoint-এ attention diagram architectural component মাত্র; attention weights, Q/K/V projection বা scores গণনা করা হয় না। Week 4-এর integrated `POST /ai/week4/explorer` endpoint-এ Day 3-এর Multi-Head Attention reuse করে ছোট educational pre-LN block compose করা হয়; সেটিও trained Transformer নয়। একই block একাধিকবার stack করা হয়; explorer stacking ব্যাখ্যা করে, layer stack execute করে না। বিস্তারিত [Week 4 integration guide](week4_integration.md)-এ আছে।

API response-এ FFN-এর deterministic numerical example আছে: 2-value input → fixed 3-unit linear hidden layer → ReLU → fixed 2-value output layer. Default input `[1,-1]`-এ hidden pre-activation `[1,-1,2]`, ReLU output `[1,0,2]`, final output `[2,-1]`। এটি model weight নয়; FFN token representation-এ independently কাজ করে—attention-এর পরে position mixing হয়।

Residual example-এ element-wise `output[i] = input[i] + sublayerOutput[i]`; default output `[1.1,2.2,3.3]`। Layer normalization feature axis-এ population mean/variance নেয়:

```text
mean = sum(x) / d
variance = sum((x - mean)^2) / d
output = (x - mean) / sqrt(variance + epsilon) * gamma + beta
```

Demo-তে `epsilon=1e-5`, `gamma=1`, `beta=0`; বাস্তব model-এ gamma/beta learned parameter হতে পারে। Normalization activation scale stabilize করে, residual sublayer-এর চারপাশে input path রাখে। বাস্তব architecture-এ norm order ও implementation আলাদা হতে পারে।

### Autoregressive next-token generation

`generation.steps` প্রতিটি ধাপে original input tokens, `currentContextTokens`-এ original + আগের generated tokens, আগের generated tokens, toy selector-এর নির্বাচিত next token এবং stop flag দেখায়। প্রতিটি non-EOS token next step-এর context-এ যুক্ত হয়। Fixed teaching sequence হলো `learn → patterns → from → context → <eos>`। EOS এলে `stopReason` হয় `eos`; তার আগে `maxNewTokens` শেষ হলে `max_new_tokens` হয়। EOS generated content-এ অন্তর্ভুক্ত হয় না, তবে stopping step-এ দেখা যায়।

এটি model-এর probability distribution থেকে token sampling নয়। Fixed deterministic sequence শুধু “আগে দেখা tokens + selected token → পরের ধাপ” control flow বোঝায়।

## Training বনাম inference

`trainingVsInference` response-এ training-এর forward pass → loss calculation → backpropagation → optimizer parameter update ধারাবাহিকতা, আর inference-এ fixed parameters দিয়ে forward pass এবং autoregressive next-token loop-এর পার্থক্য বলা আছে। এই project কোনো training, loss, gradient, parameter update বা actual inference চালায় না।

## API

`POST /ai/transformer/explorer` NestJS-এর অন্য POST routes-এর মতো HTTP `201 Created` ফেরায়। Request body-তে সব field optional:

| Field                        | Default                          | Validation                          |
| ---------------------------- | -------------------------------- | ----------------------------------- |
| `text`                       | `Transformers process language.` | string; empty দিলে token list ফাঁকা |
| `embeddingDimension`         | `4`                              | integer `2`–`16`                    |
| `maxNewTokens`               | `6`                              | integer `1`–`12`                    |
| `feedForwardInput`           | `[1,-1]`                         | ঠিক 2টি finite number               |
| `feedForwardHiddenDimension` | `3`                              | integer `2`–`8`                     |
| `layerNormalizationInput`    | `[1,2,3]`                        | অন্তত 1টি finite number             |

Invalid value হলে HTTP `400 Bad Request` আসে, request body JSON object না হলেও একইভাবে bad request ফেরে। Endpoint-এর জন্য Ollama, PostgreSQL বা API key দরকার নেই।

## Automated tests

```bash
cd ~/Desktop/AI-Engineering
npx jest --runInBand --runTestsByPath src/ai/transformer-explorer.service.spec.ts
npx eslint src/ai/transformer-explorer.service.ts src/ai/transformer-explorer.service.spec.ts src/ai/ai.controller.ts src/ai/ai.module.ts src/ai/dto/transformer-explorer-request.dto.ts
npx tsc --noEmit
npm run build
```

Tests token splitting, repeated/empty tokens, stable IDs, embedding table dimensions/unknown-ID fallback, multiple sinusoidal positions/dimensions, encoder/decoder configurations, deterministic FFN, residual addition, numerical LayerNorm, generation context growth, EOS/max-token stops, and input validation যাচাই করে।

## Manual terminal test guide

Extra package বা service লাগবে না—project-এর existing NestJS server যথেষ্ট। প্রথম terminal-এ server চালু করো (যদি ইতিমধ্যে চলছে, আবার চালানোর দরকার নেই):

```bash
cd ~/Desktop/AI-Engineering
npm run start:dev
```

দ্বিতীয় terminal-এ নিচের প্রতিটি request চালালে HTTP `201 Created` আশা করো।

### Tokenization, IDs, empty text

```bash
curl -i -X POST http://localhost:3000/ai/transformer/explorer \
  -H 'Content-Type: application/json' \
  -d '{"text":"Transformers process language.","embeddingDimension":4,"maxNewTokens":6}'
```

যাচাই: `tokenizer.tokens`-এ `Transformers`, `process`, `language`, `.`; token IDs `[4,5,6,1]`; period `<unk>`। Response `educationalOnly:true` এবং `productionGrade:false`-ও থাকবে।

Repeated এবং empty input:

```bash
curl -sS -X POST http://localhost:3000/ai/transformer/explorer \
  -H 'Content-Type: application/json' \
  -d '{"text":"hello hello HELLO"}'
```

যাচাই: তিনটি token ID-ই `32`। Empty input-এর জন্য একই command-এ text `""` দাও; `tokens:[]`, `tokenIds:[]` আশা করো।

Empty text-এর exact command:

```bash
curl -sS -X POST http://localhost:3000/ai/transformer/explorer \
  -H 'Content-Type: application/json' \
  -d '{"text":""}'
```

যাচাই: HTTP `201`; `tokenizer.tokens:[]`, `tokenizer.tokenIds:[]`, `embeddings.representations:[]`।

### Token embedding lookup ও dimension

```bash
curl -sS -X POST http://localhost:3000/ai/transformer/explorer \
  -H 'Content-Type: application/json' \
  -d '{"text":"hello","embeddingDimension":6}'
```

যাচাই: `embeddings.dimension:6`, `representations[0].tokenId:32`, আর `tokenEmbedding` ও `embeddingPlusPosition`-এ ৬টি সংখ্যা। `tokenIdVsEmbedding` field-এ integer ID ও vector-এর পার্থক্য ব্যাখ্যা করা আছে।

### Positional encoding ও architecture configurations

```bash
curl -sS -X POST http://localhost:3000/ai/transformer/explorer \
  -H 'Content-Type: application/json' \
  -d '{"text":"hello world","embeddingDimension":4}'
```

যাচাই: `representations[0].positionalEncoding` হবে `[0,1,0,1]`; position 1-এর vector আলাদা হবে। `architectureConfigurations`-এ BERT-style encoder-only, GPT-style decoder-only ও T5-style encoder-decoder দেখো। Encoder-decoder-এ cross-attention description আছে।

### Feed-forward network calculation

```bash
curl -sS -X POST http://localhost:3000/ai/transformer/explorer \
  -H 'Content-Type: application/json' \
  -d '{"text":"hello","feedForwardInput":[1,-1],"feedForwardHiddenDimension":4}'
```

যাচাই: `simplifiedTransformerBlock.feedForwardNetwork.demonstration`-এ ৪ hidden units; pre-activation `[1,-1,2,0.5]`, ReLU hidden `[1,0,2,0.5]`, output `[2.125,-0.875]`। Default dimension `3`-এ output `[2,-1]`।

### Residual connection

```bash
curl -sS -X POST http://localhost:3000/ai/transformer/explorer \
  -H 'Content-Type: application/json' \
  -d '{"text":"hello"}'
```

যাচাই: `residualDemonstration`-এ `[1,2,3] + [0.1,0.2,0.3]` থেকে output `[1.1,2.2,3.3]`।

### Layer normalization

```bash
curl -sS -X POST http://localhost:3000/ai/transformer/explorer \
  -H 'Content-Type: application/json' \
  -d '{"text":"hello","layerNormalizationInput":[1,2,3]}'
```

যাচাই: `layerNormalizationDemonstration.mean:2`, population `variance:0.666667`, `epsilon:0.00001`, এবং normalized output প্রায় `[-1.224736,0,1.224736]`।

### Autoregressive generation ও stop condition

```bash
curl -sS -X POST http://localhost:3000/ai/transformer/explorer \
  -H 'Content-Type: application/json' \
  -d '{"text":"hello","maxNewTokens":2}'
```

যাচাই: `generatedTokens` হবে `learn`, `patterns`; দ্বিতীয় step-এর `currentContextTokens` হবে `hello`, `learn`; `stopReason:"max_new_tokens"`। Default `maxNewTokens:6` দিলে `learn → patterns → from → context → <eos>` এবং `stopReason:"eos"` আশা করো। `actualLlmInference:false` থাকবে।

### Transformer block এবং training বনাম inference

উপরের যেকোনো response-এ `simplifiedTransformerBlock`-এর diagram, attention limitation, stacking, residual ও LayerNorm explanation; এবং `trainingVsInference`-এর forward pass/loss/backprop/parameter update comparison দেখো। `implemented:false` নির্দেশ করে model training হয়নি।

### Automated tests

```bash
cd ~/Desktop/AI-Engineering
npx jest --runInBand --runTestsByPath src/ai/transformer-explorer.service.spec.ts
```

Expected: `1 passed` suite এবং সব Transformer Explorer unit test pass.

Validation error যাচাই করতে:

```bash
curl -i -X POST http://localhost:3000/ai/transformer/explorer \
  -H 'Content-Type: application/json' \
  -d '{"text":"hello","embeddingDimension":1}'
```

Expected: HTTP `400 Bad Request` এবং `embeddingDimension must be an integer between 2 and 16` message।

### Manual verification record (2026-12-09)

The user ran the terminal examples and confirmed that all manual checks passed. The shared results include:

| Check                                       | Observed result                                                                                                                    |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Default explorer request                    | HTTP 201; token IDs `[4,5,6,1]`; embeddings bounded to `[-0.1,0.1]`; positional values were added; EOS stopped the toy generation. |
| Repeated tokens                             | `hello hello HELLO` mapped to token IDs `[32,32,32]`; token vectors matched while positional vectors differed.                     |
| Empty input                                 | HTTP 201; token, ID, and representation lists were empty.                                                                          |
| Configurable embedding dimension            | Dimension 6 returned six values in each token/position/combined vector.                                                            |
| Multiple positions and architecture catalog | Position 0/1 vectors matched expected sinusoidal values; BERT/GPT/T5-style configurations were present.                            |
| FFN                                         | Four hidden units produced pre-activation `[1,-1,2,0.5]`, ReLU `[1,0,2,0.5]`, output `[2.125,-0.875]`.                             |
| Residual connection                         | `[1,2,3] + [0.1,0.2,0.3]` returned `[1.1,2.2,3.3]`.                                                                                |
| Layer normalization                         | Mean `2`, population variance `0.666667`, epsilon `0.00001`, output `[-1.224736,0,1.224736]`.                                      |
| Maximum-token generation stop               | User confirmed the remaining documented stop-condition check passed.                                                               |

These are local educational demonstrations. They do not verify a trained Transformer or real LLM inference.

## Known limitations

- Regex tokenizer subword handling, multilingual text rules, vocabulary training, byte fallback বা production tokenizer parity দেয় না.
- Unknown text সব `<unk>` ID-তে মিলে যায়.
- Embeddings একটি deterministic toy lookup table; semantic similarity শেখে না এবং pretrained weights নয়.
- Positional encoding demo sinusoidal addition-এ সীমিত; RoPE, learned positions, padding masks বা context-length behavior নেই.
- Architecture catalog ব্যাখ্যামূলক; Transformer layers execute হয় না.
- FFN/residual/LayerNorm calculation ছোট fixed educational arrays/weights-এ চলে; production model layer নয়.
- Detailed Q/K/V attention mathematics এই দিনের scope-এর বাইরে; এটি পরের attention-focused study day-এর বিষয়.
- Next-token generation fixed toy sequence; এটি Ollama/LLM inference, probability বা sampling নয়.
- Sampling strategies, evidence checking, and end-to-end Week 4 composition are covered by [Day 4](week4_day4.md), [Day 5](week4_day5.md), and [integration](week4_integration.md); the Day 1 endpoint stays a focused architecture demonstration.
- No real model is trained, no paid API is used, and no new dependency is added.
