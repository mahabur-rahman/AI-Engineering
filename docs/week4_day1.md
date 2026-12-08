# Week 4 — Day 1: Transformer Architecture Fundamentals

## লক্ষ্য ও বাস্তবায়নের সীমা

এই দিনের coding exercise হলো ছোট educational Transformer Architecture Explorer। এটি `POST /ai/transformer/explorer` endpoint-এ text নিয়ে tokenization, token IDs, deterministic toy embeddings, sinusoidal positional information, architecture configurations, transformer block explanation এবং simulated autoregressive generation ফেরত দেয়।

**এটি trained বা functioning Transformer model নয়।** Token embeddings learned weights থেকে আসে না, attention/Q-K-V হিসাব হয় না, এবং generation কোনো LLM call করে না। Output-এর `educationalOnly`, `disclaimer` ও `actualLlmInference:false` এই সীমা স্পষ্ট করে।

## Concepts এবং output

### Tokenization ও token ID

`TransformerExplorerService` একটি ছোট regex tokenizer ব্যবহার করে, যা শব্দ, সংখ্যা ও punctuation আলাদা করে। এটি BPE/WordPiece বা production tokenizer নয়। Vocabulary ছোট ও fixed; অজানা token `<unk>` ID `1` পায়। তাই একই vocabulary-তে token-এর ID স্থির থাকে।

উদাহরণ `Transformers process language.`-এ শব্দগুলো fixed vocabulary-তে আছে, কিন্তু period নেই—তাই period `<unk>` হবে। Response-এর `tokenizer.tokens` প্রতিটি original token, integer `tokenId`, vocabulary token এবং unknown status দেখায়। Token ID কেবল embedding lookup-এর discrete key; এটি নিজে কোনো vector বা অর্থের numeric মাপ নয়।

### Embedding ও positional information

প্রতিটি token ID থেকে sine-ভিত্তিক deterministic toy vector তৈরি হয়। `embeddingDimension` দিয়ে dimension বেছে নেওয়া যায়। এগুলো reproducible illustration; কোনো model training বা pretrained embedding নয়।

`sinusoidalPositionEncoding(position, dimension)` attention code থেকে আলাদা pure calculation। প্রতিটি representation-এ `tokenEmbedding`, `positionalEncoding`, এবং element-wise sum `embeddingPlusPosition` ফেরত আসে। Position zero-তে sine slots `0`, cosine slots `1`।

### Architecture configurations

| Configuration              | Information flow                                                                            | Typical use                                                   |
| -------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Encoder-only (BERT-style)  | Bidirectional encoder stack; token sees left and right context.                             | Classification, token labeling, masked-token representations. |
| Decoder-only (GPT-style)   | Causal decoder stack; next position sees only earlier positions and itself.                 | Autoregressive generation and completion.                     |
| Encoder-decoder (T5-style) | Bidirectional source encoder feeds a causal target decoder; decoder can use encoder output. | Translation, summarization, text-to-text tasks.               |

`architectureConfigurations` প্রতিটিতে encoder/decoder উপস্থিতি, causal mask, attention pattern, tasks ও information flow বর্ণনা করে। এগুলো explanatory configurations, runnable model graphs নয়।

### Transformer block, FFN, residual ও LayerNorm

`simplifiedTransformerBlock.diagram` একটি সাধারণ pre-normalization-style flow দেখায়:

```text
input → LayerNorm → self-attention → residual add
      → LayerNorm → feed-forward network → residual add → output
```

Attention শুধু diagram-এ আছে; attention weights, Q/K/V projection বা scores গণনা করা হয় না। Feed-forward অংশটি linear expansion → activation (যেমন GELU) → linear projection হিসেবে ব্যাখ্যা করা হয়েছে। Residual add sublayer input-এর direct path রাখে; LayerNorm token feature normalize করে optimization স্থিতিশীল করতে সাহায্য করে। বাস্তব architecture-এ layer order ও implementation আলাদা হতে পারে।

### Autoregressive next-token generation

`generation.steps` প্রতিটি ধাপে original input tokens, আগের generated tokens, toy selector-এর নির্বাচিত next token এবং stop flag দেখায়। Fixed teaching sequence হলো `learn → patterns → from → context → <eos>`। EOS এলে `stopReason` হয় `eos`; তার আগে `maxNewTokens` শেষ হলে `max_new_tokens` হয়। EOS generated content-এ অন্তর্ভুক্ত হয় না, তবে stopping step-এ দেখা যায়।

এটি model-এর probability distribution থেকে token sampling নয়। Fixed deterministic sequence শুধু “আগে দেখা tokens + selected token → পরের ধাপ” control flow বোঝায়।

## API

`POST /ai/transformer/explorer` NestJS-এর অন্য POST routes-এর মতো HTTP `201 Created` ফেরায়। Request body-তে সব field optional:

| Field                | Default                          | Validation       |
| -------------------- | -------------------------------- | ---------------- |
| `text`               | `Transformers process language.` | non-empty string |
| `embeddingDimension` | `4`                              | integer `2`–`16` |
| `maxNewTokens`       | `6`                              | integer `1`–`12` |

Invalid value হলে HTTP `400 Bad Request` আসে, request body JSON object না হলেও একইভাবে bad request ফেরে। Endpoint-এর জন্য Ollama, PostgreSQL বা API key দরকার নেই।

## Automated tests

```bash
cd ~/Desktop/AI-Engineering
npx jest --runInBand --runTestsByPath src/ai/transformer-explorer.service.spec.ts
npx tsc --noEmit
npm run build
```

Tests token splitting, stable vocabulary IDs/unknown token, embedding dimensions, sinusoidal position values, তিনটি architecture configuration, educational-model disclaimer এবং EOS/max-token stop condition যাচাই করে।

## Manual terminal test guide

প্রথম terminal-এ server চালু করো (যদি ইতিমধ্যে চলছে, আবার চালানোর দরকার নেই):

```bash
cd ~/Desktop/AI-Engineering
npm run start:dev
```

দ্বিতীয় terminal-এ example request চালাও:

```bash
curl -i -X POST http://localhost:3000/ai/transformer/explorer \
  -H 'Content-Type: application/json' \
  -d '{"text":"Transformers process language.","embeddingDimension":4,"maxNewTokens":6}'
```

Expected: HTTP `201`; JSON-এ `educationalOnly:true`, disclaimer, tokenizer tokens/IDs, dimension-4 token vectors, positional vectors, ৩ architecture configuration, transformer block explanation এবং generation trace দেখাবে। Tokenizer অংশে `Transformers`, `process`, `language`, `.` পাওয়া উচিত; period `<unk>` ID `1` হবে। Positional vector-এর প্রথম position `[0,1,0,1]` হবে। Generation-এ `learn`, `patterns`, `from`, `context`, তারপর `<eos>` stop step থাকবে; `actualLlmInference:false` থাকবে।

Dimension change ও max-token stop যাচাই করতে:

```bash
curl -sS -X POST http://localhost:3000/ai/transformer/explorer \
  -H 'Content-Type: application/json' \
  -d '{"text":"hello world","embeddingDimension":6,"maxNewTokens":2}'
```

Expected: representation vectors ৬ সংখ্যার; generation-এ ২টি token (`learn`, `patterns`) এবং `stopReason:"max_new_tokens"`।

Validation failure যাচাই করতে:

```bash
curl -i -X POST http://localhost:3000/ai/transformer/explorer \
  -H 'Content-Type: application/json' \
  -d '{"text":"hello","embeddingDimension":1}'
```

Expected: HTTP `400 Bad Request` এবং `embeddingDimension must be an integer between 2 and 16` message।

Manual commands চালিয়ে response না দেখা পর্যন্ত manual testing-কে pending ধরতে হবে।

## Known limitations

- Regex tokenizer subword handling, multilingual text rules, vocabulary training, byte fallback বা production tokenizer parity দেয় না.
- Unknown text সব `<unk>` ID-তে মিলে যায়.
- Embeddings deterministic sine values; semantic similarity শেখে না এবং pretrained weights নয়.
- Positional encoding demo sinusoidal addition-এ সীমিত; RoPE, learned positions, padding masks বা context-length behavior নেই.
- Architecture catalog ব্যাখ্যামূলক; Transformer layers execute হয় না.
- Detailed Q/K/V attention mathematics এই দিনের scope-এর বাইরে; এটি পরের attention-focused study day-এর বিষয়.
- Next-token generation fixed toy sequence; এটি Ollama/LLM inference, probability বা sampling নয়.
- No real model is trained, no paid API is used, and no new dependency is added.
