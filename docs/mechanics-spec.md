# Mechanics & Controls Spec (Stages ①, ⑤, ⑥)

> Exact control feel parameters, game rules, and Stage ⑥ mass-production constraints.

## Controls & Input Feel (Stage ⑤)
- **Primary Inputs:** Keyboard + Mouse + Gamepad
- **Coyote Time:** `0.10s` *(adjust after playtesting)*
- **Input Buffer:** `0.12s`
- **Hit-Stop / Impact Freeze:** `0.04s – 0.06s` on key interactions
- **Camera Shake / Feedback:** Subtle, toggleable in Accessibility settings

## Core Rules & State Machine
- **Player States:** `Idle` → `Move` → `Action` → `Recover / Win / Retry`
- **Win Condition:** *(Exact rule for clearing a level)*
- **Fail / Reset Condition:** *(Instant crisp retry with minimal downtime)*

## Mass Production: Generator, Solver & Difficulty (Stage ⑥)
- **Level Data Format:** Deterministic JSON / seed-based layout
- **Solver Requirements:**
  - Every generated level must be proven solvable in `N <= max_steps`.
  - Detect trivial/degenerate shortcuts and unintended softlocks.
- **Difficulty Metrics:**
  - Target curve across chapters: *Tutorial → Easy → Medium → Clever Twist → Mastery*
  - Track estimated solve steps, dead-end density, and mechanic introductions.
