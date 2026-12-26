# Day 3 — Expressions and Data Mapping

The practice workflow uses a Manual Trigger and two Edit Fields nodes. The first supplies sample data. The second reads incoming values with expressions and has **Include Other Input Fields** enabled.

## Expressions

- Greeting: `{{ "Hello " + $json.studentName }}`
- Minutes: `{{ $json.studyHours * 60 }}`
- Status: `{{ $json.studyHours >= 2 ? "On track" : "Needs more study" }}`
- Uppercase name: `{{ $json.studentName.toUpperCase() }}`
- Course: `{{ $json.profile.course }}`
- First skill: `{{ $json.skills[0] }}`
- Skills text: `{{ $json.skills.join(", ") }}`
- Goal with fallback: `{{ $json.studyGoal ?? "Not set" }}`

Use Number for minutes and String for the text outputs. Sample profile is an object with course `n8n` and level `beginner`. Sample skills are `["JSON", "Expressions"]`.

## Troubleshooting

Expressions read the incoming item. A field created in the same Edit Fields node is not available as an input to another expression in that node. Put `studyHours` in the first node as a fixed Number and calculate `studyMinutes` in the second. Reading a missing number can produce `NaN`.

## Verification

Change the first node's name and hours, run the workflow and inspect the second node. With Rahim and 3 hours, the greeting is Hello Rahim, minutes are 180 and status is On track. With 1 hour the status is Needs more study. A missing goal yields Not set, while an input goal passes through.

The learner completed the practice in the local editor. A sanitized export can be added to `workflows/` later.
