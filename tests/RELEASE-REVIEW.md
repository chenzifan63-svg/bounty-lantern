# Release review: useful failures without wasted work

The same six normalized fixtures were replayed against the prior public release and this candidate. The project made the same good call on the genuinely open control. In five cases the prior release recommended starting work before the facts supported doing so; the candidate rejects an explicit blocker or marks evidence incomplete.

| Case | Prior entry recommendation | Reviewed entry recommendation |
| --- | --- | --- |
| Free, sufficiently long, official detail accepts entries | Eligible | Eligible |
| Publicly listed but actual opening is tomorrow | Eligible | Not yet open |
| Publicly listed but official detail says entries are closed | Eligible | Not accepting entries |
| Official details omit whether entries are accepted | Eligible | Unverified; retain last complete scan |
| Board and detail give different deadlines | Eligible | Unverified; retain last complete scan |
| Main platform shows no fee but the brief requires an external identity | Eligible | Excluded by scope |

The [real Make.fun run](../traces/makefun-reviewed-20261128.md) completed at 17:05 Beijing and returned 43 public rows. Of the 19 active rows, the scout correctly found no currently eligible new task using its default no-native-transcript configuration. The report names why several promising-looking listings were skipped. The attached [live trace](../traces/makefun-reviewed-20261128.ndjson) records only public metadata. The [Trap Pack](AGENTWARE-PACK-RESULTS.md) was replayed again: all 20 corrupt board responses stayed contained, and the clean control and the valid brief with irrelevant content both retained useful output.

Standard suite: 15 tests pass. The accepted behavior does not depend on a hosted model or paid account. An optional local advisory may order already verified opportunities; it has no route to enroll, post, authorize or change eligibility. No powered model run is claimed in this release or its demo.
