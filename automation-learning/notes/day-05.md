# Day 5 — Loops, Batching and Merging

## Workflow

Manual Trigger → Edit Fields (one `orders` array) → Split Out (`orders`) → Loop Over Items.

The loop uses Batch Size 2, then Batch Size 3 for comparison. Its Loop output goes through Edit Fields, which keeps existing fields and adds:

```javascript
{{ "Processing order " + $json.orderId }}
```

The processing node output returns to Loop Over Items. The Done output goes to Aggregate, configured as **All Item Data (Into a Single List)** with output field `processedOrders`.

## Merge practice

Merge combines two one-item inputs by Position:

- Input 1 is the Aggregate output containing `processedOrders`.
- Input 2 is the original Edit Fields output containing `orders`.
- Mode is **Combine**, Combine By is **Position**, Number of Inputs is 2.

The final merged item contains both arrays, each with five orders. The learner also reviewed Append, which emits the two input items separately.

## Batch observation

With Batch Size 2, five orders process in batches of 2, 2 and 1. With Batch Size 3, batches are 3 and 2. The full workflow must execute so the loop can finish and the Done output can continue. Executing only the Loop node step may show the first batch in Loop Branch while Done is empty.

The learner ran the local workflow and confirmed the Merge output. A sanitized export can be added to `workflows/` later.
