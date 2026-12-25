# Day 2 — Items, JSON and node input/output

## Workflow

Manual Trigger → Edit Fields (JSON students array) → Split Out (students) → Edit Fields1 (minutes) → IF (hours ≥ 2).

The true branch aggregates matching items into the `Students` array, then Edit Fields2 calculates totals and a summary. The false branch uses Edit Fields3 to add `learningStatus` while retaining the other input fields.

## Expressions

Use Number fields for these calculations. Field names are case-sensitive.

- Minutes: `{{ $json.hours * 60 }}`
- Total hours: `{{ $json.Students.reduce((sum, s) => sum + s.hours, 0) }}`
- Student count: `{{ $json.Students.length }}`
- Summary: `{{ "Total: " + $json.Students.reduce((sum, s) => sum + s.hours, 0) + " hours" }}`

Expressions in the same Edit Fields node read the incoming item. A newly created sibling field such as `totalHours` is not available through `$json` until a downstream node. Calculate from the input array or add another node.

## Verification

The sample has Mahabur (2 hours), Mina (3 hours) and Rahim (1 hour). The IF node sends two items to true and one to false. The aggregate summary shows 5 hours and 2 students. The false branch retains Rahim's 60 minutes and adds `Below 2 study hours`.

Both branches were run successfully in the editor. The Day 2 workflow export can be downloaded from n8n and added to `workflows/` after removing credentials and private data.
