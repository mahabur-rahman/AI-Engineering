# Day 9 — Business Automation Design

## Use case

Route an incoming lead by score so a sales team can prioritize follow-up. The practice workflow uses sample data and local n8n nodes; it does not send email or contact an external CRM.

## Workflow design

`Manual Trigger → Edit Fields (lead data) → IF (score ≥ 70) → branch-specific Edit Fields`

The input item includes a lead name, email, company, numeric score and source. The sample lead values are in the n8n workflow; private contact details are not recorded here.

### Priority branch (True)

When `{{ $json.score }}` is greater than or equal to `70`, add:

- `leadStatus`: `Priority`
- `nextAction`: `Contact within 1 business day`

Include other input fields so the original lead details stay with the result.

### Standard branch (False)

For scores below `70`, add:

- `leadStatus`: `Standard`
- `nextAction`: `Follow up within 3 business days`

Include other input fields here as well.

## Test cases

| Score | Expected route | Result |
| ---: | --- | --- |
| 82 | True / Priority | Confirmed |
| 55 | False / Standard | Confirmed |
| 70 | True / Priority | Confirmed; the threshold is inclusive |
| 69 | False / Standard | Confirmed |

## Design takeaways

- Start with a business outcome and define the input, decision rule and action for each outcome before adding nodes.
- Keep the score numeric so the IF node can compare it as a number.
- Write both branch outcomes explicitly, including their next action.
- Test both sides and the boundary value; with `score ≥ 70`, 70 belongs to the True branch and 69 to False.
- This is a routing prototype. A real deployment would need agreed scoring rules, data validation, ownership for follow-up, and an approved CRM or notification integration.

Day 9 is complete. No workflow export was added.
