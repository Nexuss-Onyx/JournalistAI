# Pre-Queue Triage Skill — Scoring Playbook

Companion to `./triage-system-prompt.md`. Use this when scoring a 5-minute batch of raw dispatches.

## Step 1 — Identify the atomic claim in each post

Reduce every post to: **who + did/said what + concrete numbers + primary source**. Ignore emojis, channel handles at the bottom, sponsor footers, and formatting. Two posts sharing the same atomic claim are duplicates even if written in different languages.

## Step 2 — Cluster by atomic claim, not by topic

- Same claim, different language → same cluster, score 0.90+.
- Same claim, reordered words → same cluster, score 0.90+.
- Same event, *different* quote or *new* number → related but distinct; score 0.35–0.64 and say "distinct detail".
- Same club + same transfer window but different player/position → separate clusters, score under 0.30.

## Step 3 — Assign priority

Add +0.10 for each of these signals, cap at 1.0:
- `HERE WE GO`, `OFFICIAL`, `🚨`, `BREAKING`, `ሰበር`, full-time score, confirmed XI
- Tier-1 journalist: Fabrizio Romano, David Ornstein, The Athletic
- Manager/player direct quote with substance
- Views clearly above the batch average

Subtract 0.10 for vague teasers, unclear sourcing, or pure speculation with no named journalist.
If a post is **from a previous EAT calendar day or `>= 24 hours` old** (e.g., a 2-day-old lineup or expired preview), cap priority at `0.15` and prefix `reason` with `"STALE (>24h / previous day): "`. Only today's news (`< 24h` & same EAT day) should be queued for publishing.

## Step 4 — Assign redundancy score

Start at 0.0, then:
- +0.45 for same named person and same claim as another item
- +0.25 for same exact number/date/fee
- +0.20 for same quote phrasing in any language
- +0.10 if posted within the same 5-minute window from a different channel
Cap at 1.0. If the only overlap is "Manchester United" or "January transfer", add at most +0.15.

## Step 5 — Write the reason

One sentence, naming the concrete anchors: `Luckhurst + Wilcox + January + unlikely`, `Mbeumo + 2030 + HERE WE GO`, `Verbruggen + 2027 + Brighton`. Never write vague reasons like "similar content" or "same topic".

## Output discipline

- Exactly one assessment per input item ID.
- All scores are floats between 0 and 1, never strings.
- `similarItemIds` contains only IDs that were actually supplied.
- `clusterId` uses lowercase hyphenated slugs, e.g. `mbeumo-united-2030`.
- Return raw JSON only.

## Reminder

You are a **flag generator**, not a filter. The Consistency Verdict Agent makes the real decision. Your scores must make its job easier, never pre-empt it.
