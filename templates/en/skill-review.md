---
name: review-rubric
description: Review a change against five questions (coherence, scale, reuse, security, tests) without editing it. Use it to review a branch or a pull request.
---

# Review rubric

Read the whole diff before writing anything. Do not edit files.

1. **Coherence:** does it do what its description says, and only that? Can someone else follow it?
2. **Scale and performance:** what grows with the data or the traffic (queries in loops, unbounded lists, missing timeouts)?
3. **Reuse:** search the repository first. Is there already a function or module that does this?
4. **Security:** is input validated, is access checked per resource, are secrets and personal data kept out of code and logs?
5. **Tests:** do they cover the new behaviour and its errors? Was any test deleted, skipped or weakened?

Give every finding its file and line, say how to check it, and separate what blocks from suggestions. Report all of them at once.
