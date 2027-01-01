# Day 13 — Reusable Sub-workflows

## Child workflow

`When Executed by Another Workflow → Edit Fields`

The child workflow, **Day 13 | Reusable Sub-workflows**, declared two inputs in its trigger schema:

- `orderId` (String)
- `amount` (Number)

Its Edit Fields node passed those values through and added `processed` (Boolean) set to `true` and `status` (String) set to `processed`.

## Parent workflow

`Manual Trigger → Edit Fields → Execute Sub-workflow`

The parent workflow, **Day 13 - Parent workflow**, created `orderId` and `amount` values and called the child from the database. The Execute Sub-workflow node mapped the values with `{{ $json.orderId }}` and `{{ $json.amount }}`. The parent waited for the child and received its output.

The call succeeded with `order-001` and amount `25`. The learner then changed the values to `order-002` and `50` and confirmed that it worked, demonstrating that the child accepts different input values instead of relying on hard-coded test data.

## Concepts practiced

- A reusable child workflow starts with **When Executed by Another Workflow**.
- Define the child input schema so callers know which values to send and their types.
- Use **Execute Sub-workflow** in a parent and map incoming values into the child's declared inputs.
- The child workflow's final node output returns to the parent when it waits for completion.
- Keep reusable logic in the child and provide different data from each parent call.

Day 13 is complete. The workflows were tested in the local editor; no workflow export was added.
