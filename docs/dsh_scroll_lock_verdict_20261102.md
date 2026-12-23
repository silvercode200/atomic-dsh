# dsh scroll-lock/glitch — root-cause verdict (2026-11-02)

Task: TG-DSH-PLAN-READ-SCROLLLOCK-20261102 node 2.
Complaint (user): «часто такое ощущение, что скролл заблочен бывает и не листается,
а когда листается глюки там (но возможно они из за зелиша сейчас)».
Environment: dsh inline (not fullscreen) under zellij 0.45.0 + WezTerm, ~23-row pane.

Method: geometry-trace (`~/.dsh-tui/trace/geometry-*.jsonl`, always-on patch 61)
+ live zellij pane scrollback (session `zz` pane 0, `zz2` pane 17)
+ code read of `render-node-to-output.js` / `ScrollBox.js` / `Chat.js` /
`PlanReviewPanel.js` / `AskUserQuestionPanel.js`.

## Verdict summary

| Symptom | Mechanism | file:line | Verdict | Evidence |
|---|---|---|---|---|
| Scroll "blocked, won't scroll" while a plan-review / question panel is open | The modal panel owns the **keyboard**: Chat's key handler returns early on any pending question/approval/dialog, so arrow/PageUp/PageDown never reach the transcript. In **inline** mode wheel never reaches dsh at all (mouse tracking off) — it goes to zellij. With both paths closed the transcript is unscrollable. | `Chat.js:2515` (key guard), `Chat.js:2474-2490` ("inline mode never sees wheel") | **dsh** (by-design modal guard; no inline fallback) | logic trace; live pane `zz2`/17 shows PlanReviewPanel open with transcript squeezed |
| Transcript viewport collapses to ~3-4 rows when the plan-review panel is open | Transcript Box is `flexGrow:1, flexShrink:1` with **no minHeight**; the footer Box is `flexShrink:0` and carries the plan-review panel with a **definite** `height: detailMax` (`flexShrink:0`). On a 23-row pane the footer's natural height crushes the transcript. | `Chat.js:3505` (transcript, no min-height), `Chat.js:3540` (footer flexShrink:0), `PlanReviewPanel.js:52` (detailMax), `PlanReviewPanel.js:208` (height: detailMax) | **dsh** (layout: no floor on the transcript) | geometry-trace: 2 concurrent scrollboxes, chat box `innerHeight=3`, detail box `innerHeight=4`, for ~5 s then clean recovery |
| Glitches when it *does* scroll (blank bands, duplicated logo rows) | zellij pushes the on-screen content region into scrollback on ED (`ESC[2J`/`ESC[0J`) — the P1 mux defect. dsh already avoids ED (patch IL.03.1 / 55c line-by-line CUP+EL erase, **no `clearTerminal` emission remains**), so the residue is the *initial* clear + width-change logo repaint. | mux: `reports/ZELLIJ-IMPROVEMENTS-TZ.md` P1 | **mux** (zellij) | live pane `zz`/0 scrollback: 13 leading blank lines + logo overlap at two widths |
| Scroll algorithm itself (follow / clamp / drain / sticky) | **No defect found.** 26 624 live-PID frames: `lock(sticky&!atBottom)=0`, `renderScrollTop!=scrollTop (clamp)=0`, `shrunk=0`, `>1 scrollbox=0`. | `render-node-to-output.js:784-972` | **dsh clean** | geometry-trace aggregate |

## Evidence detail

### 1. dsh render loop never froze
Live PID 3735047 (the user's `--profile dsh-tui`): 0 inter-frame gaps > 3 s over
23 552 frames (20:40–21:11). The app kept painting continuously — a true freeze
would show as a frame gap. So "blocked" is not dsh halting.

### 2. Scroll algorithm clean across the whole session
Aggregate over the live PID (26 624 frames, 21:11–21:46, current `.1`):
```
pid3735047 n=26624 lock=0 clamp=0 shrunk=0 multi-scrollbox=0 minViewport=11 vpDrops=0
```
`lock` = frames where `sticky=true AND atBottom=false` (frozen-looking);
`clamp` = `renderScrollTop != scrollTop` (visual clamp active).
Both **zero**. The follow/clamp/drain logic in `render-node-to-output.js:784-972`
is behaving.

### 3. The one real anomaly — plan-review squeeze (dsh layout)
A captured window (single 5-second episode, since rotated out by the 8 MB cap)
showed **two concurrent ScrollBoxes** per frame:
```
box[0]  sticky=true  ih=3  sh=131 max=128 clampMin=103   ← chat transcript, crushed to 3 rows
box[1]  sticky=false ih=4  sh=145 max=141 clampMin=null   ← plan-review detail body
list.viewport=3  list.rowCount=42  list.topPad=101  columns=143  termRows=23
```
It recovers cleanly (`ih=19`, single scrollbox) once the panel closes.

Note the trace showed `columns=143`, so this is **not** a narrow-width trigger —
it is purely the panel/footer height budget on a short pane.

### 4. Live confirmation (in-vivo)
zellij session `zz2`, pane 17 (a running dsh) currently shows:
`Present revised plan for approval` → `Plan review` divider → the plan body
filling the pane → a thin transcript sliver → input. Exactly the state the
geometry trace recorded: the plan-review body owns the height, the transcript is a
few rows.

### 5. Why keyboard scroll dies
`Chat.js:2515`:
```js
if (questionSnapshot !== null || approvalSnapshot !== null || dialogSnapshot !== null)
    return;   // panel owns the keyboard
```
`Chat.js:2491-2504` (wheel branch) runs *before* this guard, so wheel would still
scroll — **but** `Chat.js:2474-2490` states events only arrive with mouse tracking
on and "inline mode never sees them". The user is inline → wheel goes to zellij
copy-mode scrollback, not dsh. Keyboard scroll is blocked by 2515. Net: no dsh
scroll path is live while the panel is open ⇒ "scroll blocked".

## Disposition

- **mux part** (blank bands / logo duplication / ED2 scrollback bloat): already
  documented in `reports/ZELLIJ-IMPROVEMENTS-TZ.md` P1/P4. dsh's own ED emission
  is already removed (IL.03.1 / 55c). No dsh change.
- **dsh part** (could not scroll the transcript while a modal plan-review/question
  panel is open): real, but the fix touches the modal-keyboard contract and the
  footer height budget. NOT patched in this task — a safe fix needs a RED repro of
  a chosen behaviour (either a transcript `minHeight` floor, or letting
  arrow/PageUp reach the transcript when the panel is a plan-review/question),
  agreed as a separate scope. Diagnosis only, per "no RED → no change".

## Follow-up candidates (not done here)
1. Transcript Box (`Chat.js:3505`) — add a `minHeight` floor (e.g. 3) so the
   footer overlay cannot crush it to ~0.
2. `Chat.js:2515` — allow PageUp/PageDown to reach the transcript ScrollBox while
   a question/approval panel is open (panel keeps arrows/Enter/Esc).
3. mux: implement P1 (no ED→scrollback push) per the zellij ТЗ.
