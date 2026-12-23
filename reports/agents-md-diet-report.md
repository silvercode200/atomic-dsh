# AGENTS.md diet report (B6)

Date: 2026-12-23. Status: done (phase 1 + published report phase 2). Scope: user-global agent instruction file `~/.dsh/AGENTS.md` (outside repo, read by dsh-agent-instructions).

## Result

| Metric | before | after | delta |
|---|---|---|---|
| bytes | 29383 | 17645 | -11738 (-40.0%) |
| chars | 27680 | 16635 | -11045 (-39.9%) |
| lines | 253 | 218 | -35 (-13.8%) |
| words | 3838 | 1788 | -2050 (-53.4%) |
| inline-backtick occurrences | 240 | 197 | deduplicated |
| inline-backtick bytes | 3989 | 3330 | -659 |
| unique backticked identifiers | 189 | 189 | 0 lost |
| template code block bytes | 1390 | 1390 | verbatim |
| est. tokens (chars/3.2) | ~8.7k | ~5.0-5.2k | ~-40% |

Token numbers are heuristic (no tokenizer; file is English/code-heavy, about 3.2 chars/token). Target "~5.5k tokens" is met; byte target "<=12 KB" is not met — see floor proof.

## Backup / rollback

- Backup before edit: `~/.dsh/AGENTS.md.orig` (29383 B; byte-identical to pre-edit live file).
- Older backup untouched: `~/.dsh/AGENTS.md.orig-20260912` (29479 B; different from `.orig` as expected).
- Whole-file rollback: `cp -p ~/.dsh/AGENTS.md.orig ~/.dsh/AGENTS.md`
- Section rollback: `diff -u ~/.dsh/AGENTS.md.orig ~/.dsh/AGENTS.md`, copy the original hunk back.

## Verification

Automated coverage check (local helper, not committed): extracts inline-backtick tokens from `.orig` (skipping fenced block), requires each unique token as substring in the new file.

```
orig inline tokens: 240 occurrences / 189 unique
new inline tokens: 197 occurrences / 189 unique
missing in new: 0 / 189
new file: 17645 bytes, 218 lines
sections 1..19: 19 OK / 0 MISSING
```

- Template code block copied byte-identical: 1390 B (orig lines 110-138 -> new 93-120).
- All 19 top-level sections present in order.
- All 189 unique backticked identifiers, commands, paths, model/role IDs preserved verbatim (0 lost).
- No repo files touched by the rewrite; this report is the only repo artifact.

## Floor proof (why <=12 KB and 2-3k tokens are unreachable with all rules)

Mandatory fixed core in the delivered file:

| component | bytes |
|---|---|
| template code block (verbatim) | 1390 |
| unique backticked identifiers (189, incl. backticks) | 3330 |
| bare file:// URLs outside backticks | 446 |
| section headings | 461 |
| fixed core | 5627 |

Remaining prose + markup: 17645 - 5627 = 12018 B for 113 rule bullets. A 12 KB total leaves 6373 B of prose, i.e. 53% below the delivered prose.
Mechanical removal of all parentheticals (validity aside) saves 2395 B -> 15250 B, still above 12 KB, and deletes rule details and some identifiers.
Prior compression floor recorded for this file: 15.5-18.7 KB. Delivered 17.6 KB sits near the compressed end of that range.
2-3k tokens: fixed core alone is ~1.7k tokens; 113 rules put the file at ~5k tokens. Reaching 2-3k requires deleting rules, which variant A forbids.
Conclusion: token goal met (~5k), byte goal unreachable without dropping rules; compression stopped at maximum density that preserves every rule, identifier, path, model name and ID.

## Section coverage (19/19)

| § | orig lines | new lines | topic |
|---|---|---|---|
| hdr | 1-4 | 1-4 | header |
| 1 | 5-15 | 5-10 | style |
| OQ | 16-23 | 11-17 | open questions protocol |
| 2 | 24-36 | 18-28 | facts, safety, boundaries |
| 2.1 | 37-44 | 29-35 | code quality |
| 2.2 | 45-54 | 36-45 | TDD + SOC verification |
| 2.3 | 55-58 | 46-49 | stability |
| 3 | 59-69 | 50-60 | task journal / requirements |
| 3a | 70-75 | 61-63 | project_root / code validation |
| 3b | 76-78 | 64-66 | service availability preflight |
| 4 | 79-93 | 67-79 | delegation |
| 4.1 | 94-99 | 80-84 | domains |
| 4.2 | 100-102 | 85-87 | ultracode waves |
| 5 | 103-109 | 88-92 | subagent prompt template |
| 5a | 110-138 | 93-120 | template block (verbatim) |
| 5b | 140-141 | 121-123 | fill + label parsing |
| 5c | 143-149 | 124-128 | provider and models |
| 6 | 150-160 | 129-137 | permissions, wrappers, recovery |
| 7 | 161-169 | 138-146 | context hygiene |
| 8 | 170-189 | 147-159 | MCP lazy loading |
| 9 | 190-192 | 160-162 | plan mode |
| 10 | 193-198 | 163-167 | vision fallback |
| 11 | 199-205 | 168-174 | git, files, SSHFS |
| 12 | 206-211 | 175-180 | code search index |
| 13 | 212-214 | 181-183 | excluded content classes |
| 14 | 215-220 | 184-189 | after compaction |
| 15 | 221-223 | 190-192 | RTK proxy |
| 16 | 224-228 | 193-197 | infrastructure boundaries |
| 17 | 229-241 | 198-208 | ledger and verification |
| 18 | 242-248 | 209-214 | ultimate review mode |
| 19 | 249-253 | 215-218 | DCM and owner interview |

## Line map (orig -> new -> what/why)

Legend: merge = multiple orig bullets folded into one new line; short = telegraph/English keyword compression; dedup = repeated backticked token written once (later alias/plain); verbatim = byte-identical.

- 1-4 -> 1-4: header; boilerplate compressed.
- 6 -> 6: style lead short (language rule kept).
- 7-8 -> 7: merge chat completion/report rules.
- 9-10 -> 8: merge code-in-chat and no-deferral rules.
- 11-13 -> 9: merge link rules; bad-link examples kept (coverage tokens); markdown hints dropped.
- 14 -> 10: short.
- 17 -> 12: short; question scope kept.
- 18 -> 13: repeat-until-answered kept.
- 19-20 -> 14: merge small/large question routing.
- 21 -> 15: short; first-line rule kept.
- 22 -> 16: short.
- 25-26 -> 19: merge verify-once and pre-change checks.
- 27-28 -> 20: merge scope-change and stop/ask/fix rules.
- 29 -> 21: short; secret masking rule kept.
- 30 -> 22: short; self-start rule kept.
- 31 -> 23: short; own-tool-first escalation kept.
- 32 -> 24: short; workstation restriction and exceptions kept.
- 33 -> 25: short.
- 34 -> 26: short; memory rule kept.
- 35 -> 27: short; todo discipline kept.
- 38 -> 30: short.
- 39-40 -> 31: merge type-hint and docstring rules.
- 41 -> 32: short; TDD rule kept.
- 42 -> 33: short; anti-test-theater kept.
- 43 -> 34: short.
- 46 -> 37: short.
- 47 -> 38: short; verify commands and exit-code semantics kept.
- 48 -> 39: short.
- 49 -> 40: short; surface routing matrix kept.
- 50 -> 41: short.
- 51 -> 42: short.
- 52 -> 43: short; evidence loop tokens kept.
- 53 -> 44: guide URL kept.
- 56 -> 47: short.
- 57 -> 48: short.
- 59 -> 50-51: heading shortened; always-on line kept.
- 60 -> 52: short.
- 61 -> 53: short.
- 62 -> 54: short; dedup tool names.
- 63 -> 55: short; dedup.
- 64 -> 56: short.
- 65 -> 57: short.
- 66 -> 58: short.
- 67 -> 59: short.
- 68 -> 60: short.
- 71-74 -> 62-63: 4 lines merged to 2; code_refs/root rules kept.
- 77 -> 65: short; preflight URL kept.
- 80 -> 68: short.
- 82 -> 69: short; no-work rule kept.
- 83 -> 70: short; role aliases defined once.
- 84 -> 71: short; routing matrix kept with aliases.
- 85 -> 72: short.
- 86 -> 73: short.
- 87 -> 74: short.
- 88 -> 75: short.
- 89 -> 76: short.
- 90 -> 77: short.
- 91-92 -> 78: merge preset/reviewer rules.
- 95 -> 81: short; alias used.
- 96 -> 82: short; domain file path kept.
- 97 -> 83: short.
- 98 -> 84: short.
- 101 -> 85: short.
- 104 -> 88: short.
- 106 -> 89: short; class A labels kept once.
- 107 -> 90: short.
- 110-138 -> 93-120: verbatim template block.
- 140 -> 121: short; dedup label names.
- 141 -> 122: short; parsing regex kept verbatim.
- 144 -> 124: short.
- 145-146 -> 125: merge catalog and pins.
- 147-148 -> 126: merge switcher and proxy.
- 151-152 -> 129: merge sandbox and wrappers.
- 153 -> 130: short.
- 155 -> 131: short; dedup messaging token.
- 156 -> 132: short.
- 157 -> 133: short; resolver command kept.
- 158 -> 134: short.
- 159 -> 135: short.
- 162 -> 138: short.
- 163 -> 139: URL kept.
- 164 -> 140: short.
- 165 -> 141: short.
- 166 -> 142: short.
- 167 -> 143: short; index tokens kept.
- 168 -> 144: short.
- 170-177 -> 147: MCP lazy table (3 rows) flattened to 1 line; tokens once.
- 179 -> 148: short; dedup.
- 180 -> 149: short.
- 181 -> 150: short; dedup.
- 182 -> 151: short.
- 183 -> 152: short.
- 184 -> 153: short.
- 185 -> 154: short.
- 186 -> 155: short.
- 187 -> 156: short; telegram commands kept full.
- 188 -> 157: short.
- 191 -> 160: short.
- 194-195 -> 163: merge numbered list.
- 196 -> 164: short.
- 197 -> 165: short.
- 200 -> 168: short; git command/id rules kept.
- 201 -> 169: short; dedup.
- 202 -> 170: short.
- 203 -> 171: short.
- 204 -> 172: short.
- 207 -> 175: short.
- 208 -> 176: short.
- 209 -> 177: short; memory tokens kept.
- 210 -> 178: short.
- 213 -> 181: short.
- 216 -> 184: short; order command list kept.
- 217 -> 185: short; session path kept.
- 218 -> 186: short.
- 219 -> 187: short; ratio value kept.
- 222 -> 190: short.
- 225 -> 193: short; URL kept.
- 226 -> 194: short.
- 227 -> 195: short.
- 230 -> 198: short.
- 231-232 -> 199: merge ledger truth and lifecycle.
- 233-234 -> 200: merge machine check and watchdog.
- 235 -> 201: short.
- 236 -> 202: short.
- 237 -> 203: short.
- 238 -> 204: short.
- 239 -> 205: short.
- 240 -> 206: short; final report format kept.
- 243-244 -> 209-210: trigger folded into heading; reviewer rule kept.
- 245 -> 211: short.
- 246-247 -> 212: merge rounds and claim rules.
- 250 -> 215: short; CLI subcommands kept.
- 251-252 -> 216: merge interview and background.
- 253 -> 217: short; opt-out phrase kept.
