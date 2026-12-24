# Day 1 — Student Learning Workflow

The workflow starts with a manual trigger. Edit Fields creates a student name, a Boolean learning flag and study hours. A second Edit Fields node uses expressions for a greeting and study minutes. The IF node routes the item to a status field on the true or false branch.

The learner ran both branches in the editor by changing `isLearning` between `true` and `false`. The workflow was exported and imported into a new editor for practice.

## Try the export

Import [day-01-student-learning.json](../workflows/day-01-student-learning.json) using the editor's **Import from File** menu. Execute the workflow and inspect the IF output. Change the first Edit Fields node's Boolean `isLearning` and execute again to visit the other branch. The two branches each set `learningStatus` while preserving the input fields.

The export contains no credentials or pinned execution data. It is inactive and uses a manual trigger.
