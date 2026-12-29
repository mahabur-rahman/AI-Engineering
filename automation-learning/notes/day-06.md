# Day 6 — HTTP Request and REST Fundamentals

## Practice API

The local n8n workflow used the public JSONPlaceholder practice API. No credential was configured.

- GET a single sample todo from `https://jsonplaceholder.typicode.com/todos/1`.
- GET todos for one user from `https://jsonplaceholder.typicode.com/todos` with query parameter `userId=1`.
- POST a sample JSON todo to `https://jsonplaceholder.typicode.com/todos`. This is a demonstration endpoint and does not persist created records.
- Add request header `Accept: application/json`.

POST sample body:

```json
{
  "title": "Learn n8n HTTP Request",
  "userId": 1,
  "completed": false
}
```

## Map the response

An Edit Fields node maps response fields with these expressions:

- `todoTitle` (String): `{{ $json.title }}`
- `ownerId` (Number): `{{ $json.userId }}`
- `isComplete` (Boolean): `{{ $json.completed }}`

Set each field name as plain text. Put the expression in that field's value. The response also contained an `id` value, which the mapping intentionally left out.

## Concepts

- GET reads a resource.
- POST submits a request body to create a resource.
- Query parameters refine a request, for example `?userId=1`.
- Headers carry request metadata such as the desired response format.
- Response mapping keeps only the fields needed by later workflow nodes.

The learner ran the local workflow successfully. A sanitized Day 6 workflow export can be added to `workflows/` later.
