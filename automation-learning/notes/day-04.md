# Day 4 — Filtering and Branching

## Workflow

Manual Trigger → Edit Fields (JSON) → Split Out (`students`). Connect both Filter and IF directly to Split Out so both receive all three items. Connect an Edit Fields node to each IF output.

## Sample input

```json
{
  "students": [
    {"name": "Mina", "hours": 3},
    {"name": "Rahim", "hours": 1},
    {"name": "Mahabur", "hours": 4}
  ]
}
```

## Conditions and outputs

Use a Number condition with `{{ $json.hours }}`, **is greater than or equal to**, and fixed value `2`.

- Filter keeps Mina and Mahabur.
- IF sends Mina and Mahabur to true and Rahim to false.
- The true Edit Fields adds `learningStatus` with value `At least 2 study hours`.
- The false Edit Fields adds `learningStatus` with value `Below 2 study hours`.

Enable **Include Other Input Fields** in both status nodes.

## Boundary test

Change Rahim's hours from 1 to 2 and execute the workflow. IF should route all three items to true and none to false. Restore hours to 1 and verify two true items and one false item.

The learner completed the local editor practice. A sanitized workflow export can be added to `workflows/` later.
