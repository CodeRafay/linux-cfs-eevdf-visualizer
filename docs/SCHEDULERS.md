# Schedulers: verified kernel reference

Every constant and formula the simulator uses, with the kernel file and line it comes from. Line numbers refer to the exact tag named in each section. Links go to [Elixir](https://elixir.bootlin.com/linux/) for upstream tags and to GitHub for the Microsoft WSL tags.

| Role | Tag |
|---|---|
| CFS reference model | upstream `v6.5` (last release with CFS) |
| EEVDF reference model | upstream `v6.6` (first release with EEVDF) |
| CFS validation kernel | `linux-msft-wsl-5.15.167.4` (newest 5.15 WSL tag on 2026-10-26) |
| EEVDF validation kernel | `linux-msft-wsl-6.6.87.2` (default WSL kernel on the dev machine) |

Abbreviations: `fair.c` = `kernel/sched/fair.c`, `core.c` = `kernel/sched/core.c`, `sched.h` = `kernel/sched/sched.h`, `features.h` = `kernel/sched/features.h`, `debug.c` = `kernel/sched/debug.c`.

---

## 1. Shared by CFS and EEVDF

### 1.1 Nice → weight

`sched_prio_to_weight[40]`, indexed by `nice + 20` ([v6.5 core.c:11495](https://elixir.bootlin.com/linux/v6.5/source/kernel/sched/core.c#L11495), [v6.6 core.c:11542](https://elixir.bootlin.com/linux/v6.6/source/kernel/sched/core.c#L11542)):

```
/* -20 */  88761, 71755, 56483, 46273, 36291,
/* -15 */  29154, 23254, 18705, 14949, 11916,
/* -10 */   9548,  7620,  6100,  4904,  3906,
/*  -5 */   3121,  2501,  1991,  1586,  1277,
/*   0 */   1024,   820,   655,   526,   423,
/*   5 */    335,   272,   215,   172,   137,
/*  10 */    110,    87,    70,    56,    45,
/*  15 */     36,    29,    23,    18,    15,
```

`sched_prio_to_wmult[40]` holds the precomputed inverses `2^32 / weight` (v6.5 core.c:11513, v6.6 core.c:11560).

Both tables are **byte-identical** in v5.15, v6.5, v6.6, WSL 5.15.167.4 and WSL 6.6.87.2 (checked by hashing the table rows).

Each step in nice changes the weight by about 1.25×. So at nice 0 vs nice 5, the expected CPU share is `1024 : 335`.

### 1.2 Fixed-point load and `calc_delta_fair`

- `SCHED_FIXEDPOINT_SHIFT = 10` (`include/linux/sched.h:401` @ v6.6).
- On 64-bit kernels, `NICE_0_LOAD = 1 << 20` and `scale_load(w) = w << 10` (sched.h:143–167 @ v6.6). `scale_load_down` undoes that shift; it never returns less than 2 for a non-zero weight.
- `calc_delta_fair(delta, se)` returns `delta` unchanged when `se` has nice-0 weight. Otherwise it returns `__calc_delta(delta, NICE_0_LOAD, &se->load)`, which is `delta × 1024 / w` (v6.5 fair.c:709, v6.6 fair.c:311).
- `__calc_delta` (v6.5 fair.c:323, v6.6 fair.c:281) avoids a division. It computes `(delta × (weight × inv_weight)) >> 32`, shifting first if the product would overflow 32 bits.
  - For task loads, `inv_weight` is taken from `sched_prio_to_wmult` (`set_load_weight`, v6.5 core.c:1304).
  - Otherwise it is computed as `WMULT_CONST / w`, where `WMULT_CONST = ~0U = 2^32 − 1` (v6.5 fair.c:291–309).

**Implementation note.** `delta × fact` can exceed 2^53, so the simulator does this one multiply-and-shift in `BigInt`. Every other value stays a plain integer `number`. This matches the kernel's rounding bit for bit, and a unit test checks it against hand-computed values from the tables above.

### 1.3 Tunable scaling with CPU count

`get_update_sysctl_factor()` (v6.5 fair.c:253, v6.6 fair.c:213) multiplies the base tunables by a factor:

```
cpus   = min(num_online_cpus(), 8)
factor = 1 + ilog2(cpus)          // default policy SCHED_TUNABLESCALING_LOG
```

Pinning tasks with `taskset` does **not** change `num_online_cpus()`. A WSL VM with 8 vCPUs therefore uses factor 4: CFS latency 24 ms, min granularity 3 ms, wakeup granularity 4 ms, and EEVDF base slice 3 ms. The validation script reads the real values from debugfs and passes them to the simulator, so it does not have to assume them.

### 1.4 Ticks and preemption granularity

`SCHED_FEAT(HRTICK, false)` is set in every tag examined (features.h:40 @ v6.5, features.h:29 @ v6.6). So slice-expiry preemption is checked only on the **periodic tick**. Wakeup preemption is the only other way a task loses the CPU early.

| Kernel config (`Microsoft/config-wsl`) | WSL 5.15.167.4 | WSL 6.6.87.2 |
|---|---|---|
| `CONFIG_HZ` | **100** (10 ms tick) | **250** (4 ms tick) |
| `CONFIG_SCHED_DEBUG` | y | y |
| `CONFIG_SCHEDSTATS` | y | y |
| `CONFIG_DEBUG_FS` | y | y |
| Preemption model | `PREEMPT_NONE` | `PREEMPT_NONE` (+ `PREEMPT_DYNAMIC`) |

`TICK_NSEC = (NSEC_PER_SEC + HZ/2) / HZ` (`include/vdso/jiffies.h:9` @ v6.6).

**Consequence for validation:** the two WSL kernels differ in their tick rate as well as their scheduler. Long-run CPU shares are barely affected. Slice lengths and latencies are affected, and this has to be stated next to any CFS-vs-EEVDF latency comparison taken from real kernels.

### 1.5 debugfs tunables (how to tell which scheduler a kernel runs)

| File under `/sys/kernel/debug/sched/` | CFS (v5.15, v6.5) | EEVDF (v6.6) |
|---|---|---|
| `latency_ns` | ✓ (v6.5 debug.c:350) | ✗ |
| `min_granularity_ns` | ✓ (v6.5 debug.c:351) | ✗ |
| `idle_min_granularity_ns` | v6.5 only (debug.c:352) | ✗ |
| `wakeup_granularity_ns` | ✓ (v6.5 debug.c:353) | ✗ |
| `base_slice_ns` | ✗ | ✓ (v6.6 debug.c:350) |
| `tunable_scaling` | ✓ | ✓ |

The WSL tags match their upstream counterparts (WSL 5.15 debug.c:312–320, WSL 6.6 debug.c:350–356).

---

## 2. CFS (reference: v6.5)

### 2.1 Constants (fair.c @ v6.5, values before scaling by the CPU factor)

| Name | Value | Line |
|---|---|---|
| `sysctl_sched_latency` | 6 000 000 ns | 72 |
| `sysctl_sched_min_granularity` | 750 000 ns | 93 |
| `sysctl_sched_idle_min_granularity` | 750 000 ns | 102 |
| `sched_nr_latency` | 8 | 107 |
| `sysctl_sched_wakeup_granularity` | 1 000 000 ns | 124 |
| `sysctl_sched_tunable_scaling` | `SCHED_TUNABLESCALING_LOG` | 86 |

Features (features.h @ v6.5): `GENTLE_FAIR_SLEEPERS=true` (7), `START_DEBIT=true` (13), `NEXT_BUDDY=false` (20), `LAST_BUDDY=true` (27), `WAKEUP_PREEMPTION=true` (38), `ALT_PERIOD=true` (102), `BASE_SLICE=true` (103).

### 2.2 Formulas

- **Run queue order:** a red-black tree keyed by `vruntime`. `entity_before(a,b) = (s64)(a.vruntime − b.vruntime) < 0` (598). The leftmost node is cached (`__enqueue_entity` → `rb_add_cached`, 643–645). **The running task is not kept in the tree** (`set_next_entity`).
- **Accounting** (`update_curr`, 897): `vruntime += calc_delta_fair(delta_exec, curr)`, then `update_min_vruntime`.
- **`min_vruntime`** (607) is the minimum of curr's and the leftmost task's vruntime, and it **never moves backwards**.
- **Period** (`__sched_period`, 725): `latency` if `nr ≤ sched_nr_latency`, otherwise `nr × min_granularity`.
- **Slice** (`sched_slice`, 741): `slice = period(nr + !on_rq) × w / W_rq`, then `max(slice, min_granularity)` because of `BASE_SLICE`. With `ALT_PERIOD`, `nr = rq->cfs.h_nr_running`, which equals `nr_running` for a single-level run queue with no groups.
- **Virtual slice** (`sched_vslice`, 787): `calc_delta_fair(sched_slice)`.
- **Placement** (`place_entity`, 4732):
  - The base is `min_vruntime`.
  - New task (`initial`, `START_DEBIT`): `base += sched_vslice`.
  - Waking task: `base −= latency / 2` (half because of `GENTLE_FAIR_SLEEPERS`).
  - Result: `vruntime = max(se.vruntime, base)`. After a very long sleep (`entity_is_long_sleeper`, more than ~104 days) the result is just `base`.
- **New task** (`task_fork_fair`, 12165): it starts from the parent's vruntime, then `place_entity(initial=1)`.
- **Tick preemption** (`check_preempt_tick`, 4993):
  - `ideal = min(sched_slice, latency)`.
  - Reschedule if the task has run more than `ideal` this time.
  - Otherwise, if it has run at least `min_granularity` and `curr.vruntime − leftmost.vruntime > ideal`, also reschedule.
- **Wakeup preemption** (`check_preempt_wakeup`, 7930 → `wakeup_preempt_entity`, 7885): the woken task preempts curr if `curr.vruntime − woken.vruntime > calc_delta_fair(wakeup_granularity, woken)` (`wakeup_gran`, 7850).
- **Pick** (`pick_next_entity`, 5084): the leftmost of the tree and curr. The `skip`, `next` and `last` buddies can override that choice if doing so is within `wakeup_gran`.

### 2.3 Differences: v6.5 reference vs WSL 5.15.167.4 validation kernel

These functions were compared body by body. The following are **identical**: `get_update_sysctl_factor`, `__calc_delta`, `calc_delta_fair`, `__sched_period`, `sched_vslice`, `update_curr`, `pick_next_entity`, `wakeup_gran`, `wakeup_preempt_entity`, `task_fork_fair`.

The ones that differ, and whether it matters for SCHED_NORMAL tasks on one run queue:

| Function | Difference | Matters? |
|---|---|---|
| `check_preempt_tick` | v6.5 caps `ideal_runtime` at `sysctl_sched_latency`; 5.15 does not | Only when one task's slice is longer than the latency, i.e. more than 8 tasks with very uneven weights. Configurable in the simulator. |
| `sched_slice`, `place_entity` | v6.5 treats `SCHED_IDLE` entities specially | No: not modelled |
| `update_min_vruntime`, `entity_before`, `dequeue_entity`, `check_preempt_wakeup`, `set_next_entity`, `put_prev_entity` | Refactors, `const`, PELT and statistics bookkeeping | No |

Upstream `v5.15` and WSL `5.15.167.4` also differ in `place_entity` and `update_curr`. The WSL tag includes stable backports, including the long-sleeper check, which brings it to the v6.5 form.

---

## 3. EEVDF (reference: v6.6)

### 3.1 Constants and features

- `sysctl_sched_base_slice = 750 000 ns` (fair.c:78), scaled by the CPU factor (§1.3).
- `latency_ns`, `min_granularity_ns` and `wakeup_granularity_ns` are **removed**.
- Features (features.h @ v6.6): `PLACE_LAG=true` (7), `PLACE_DEADLINE_INITIAL=true` (8), `RUN_TO_PARITY=true` (9), `NEXT_BUDDY=false` (16), `WAKEUP_PREEMPTION=true` (27). `GENTLE_FAIR_SLEEPERS`, `START_DEBIT`, `LAST_BUDDY`, `ALT_PERIOD` and `BASE_SLICE` are **removed**.
- A new task starts with `vlag = 0` and `slice = base_slice` (`__sched_fork`, core.c:4502–4504).

### 3.2 Formulas (fair.c @ v6.6)

- **Virtual time V** (`avg_vruntime`, 671): the weighted mean of the vruntime of every runnable entity, including curr:
  `V = min_vruntime + Σ (v_i − min_vruntime)·w_i / Σ w_i`, where `w_i` is the weight after `scale_load_down`.
  The running sums are kept up to date by `avg_vruntime_add/sub` (639/649) and `avg_vruntime_update` (659). The division rounds towards −∞ ("left bias"), so `V` itself always counts as eligible.
- **Lag** (`update_entity_lag`, 710):
  - `vlag = V − v_i`, clamped to `±calc_delta_fair(max(2·slice, TICK_NSEC), se)`.
  - It is saved when a task sleeps (dequeue, 5195).
  - The real lag is `w_i · vlag`, and `Σ lag_i = 0`.
- **Eligibility** (`entity_eligible`, 738): `Σ(v_j − v0)·w_j ≥ (v_i − v0)·Σw_j`. This is the same test as `lag ≥ 0`, but done without division so no precision is lost.
- **Deadline** (`update_deadline`, 1019):
  - Once `vruntime ≥ deadline`, it sets `slice = base_slice` and `deadline = vruntime + calc_delta_fair(slice)`.
  - If other tasks are runnable, it also asks for a reschedule.
  - It is called from `update_curr` (1150), which runs on every tick, so slice expiry is still tick-granular (§1.4).
- **Placement** (`place_entity`, 4974), on **every** enqueue (`enqueue_entity`, 5116):
  - `v_i = V − lag'`, where `lag' = vlag · (W + w_i) / W`, truncated towards zero (`div_s64`). The inflation keeps the task's lag the same after it joins. W includes curr. If nothing is runnable, `lag' = 0`.
  - `deadline = v_i + vslice`. The code halves `vslice` when `ENQUEUE_INITIAL` is set (`PLACE_DEADLINE_INITIAL`), but **in v6.6 a new task ends up with a full slice anyway**:
    - `task_fork_fair` (12424) places it with `ENQUEUE_INITIAL`.
    - `wake_up_new_task` then calls `activate_task(rq, p, ENQUEUE_NOCLOCK)` (core.c:4872), and `enqueue_entity` places it again without the flag.
    - Since `vlag` is still 0, the second placement gives `v = V`, `deadline = V + vslice`.
    - WSL 6.6.87.2 is the same (core.c:4873). Upstream passes `ENQUEUE_NOCLOCK | ENQUEUE_INITIAL` from **v6.12** (core.c:4829 @ v6.12); v6.7–v6.11 still drop the flag.
- **Tree:** still keyed by **vruntime** (`entity_before`, 566). It is augmented with `min_deadline = min(deadline, left.min_deadline, right.min_deadline)` (`min_deadline_update`, 813).
- **Pick** (`__pick_eevdf`, 875):
  - Choose the eligible task with the earliest virtual deadline, in O(log n), by walking the augmented tree.
  - With `RUN_TO_PARITY`, curr keeps the CPU while it is eligible and still on the deadline it had when it was picked. That deadline is stashed in `vlag` by `set_next_entity`, 5238.
  - `pick_eevdf` (969) falls back to the leftmost task, and prints an error, if the walk finds nothing.
- **Wakeup preemption** (`check_preempt_wakeup`, 8055): if a reschedule is already pending, nothing more to decide (8090). Otherwise `update_curr`, then preempt if `pick_eevdf(cfs_rq) == woken` (8126). curr is a candidate in that pick, so RUN_TO_PARITY protects it.
- **Tick** (`entity_tick`, 5307): only `update_curr`. A reschedule comes from `update_deadline`. `NEXT_BUDDY` is off and `LAST_BUDDY` no longer exists, so `pick_next_entity` (5270) is just `pick_eevdf`.

**Paper:** I. Stoica and H. Abdel-Wahab, *Earliest Eligible Virtual Deadline First: A Flexible and Accurate Mechanism for Proportional Share Resource Allocation*, Technical Report TR-95-22, Dept. of Computer Science, Old Dominion University, 1995. It is the kernel's own reference [1] in `Documentation/scheduler/sched-eevdf.rst` @ v6.17. The steady-state lag bound `−r_max < lag < max(r_max, q)` quoted in fair.c:704–706 comes from it.

### 3.3 Differences: v6.6 reference vs WSL 6.6.87.2 validation kernel

Function bodies compared: `avg_vruntime`, `entity_eligible`, `__pick_eevdf`, `pick_eevdf`, `update_deadline`, `place_entity`, `set_next_entity`, `pick_next_entity`, `entity_tick`, `update_min_vruntime`, `enqueue_entity` and `dequeue_entity` are **identical**. The three that differ are refactors with the same arithmetic:

- `update_entity_lag` → moved into `entity_lag()` (WSL fair.c:710), with the same clamp.
- `update_curr` → its accounting moved into `update_curr_se()` (WSL fair.c:1153).
- `check_preempt_wakeup` → renamed `check_preempt_wakeup_fair`. The `SCHED_BATCH`/`SCHED_IDLE` checks moved, which doesn't matter because only SCHED_NORMAL is modelled.

### 3.4 Known later changes (not modelled)

Upstream EEVDF kept changing after 6.6. The GitHub `ubuntu-24.04` runner (6.17 on 2026-10-26, 7.0 on 2026-10-31) includes these changes, so its results are a cross-check, not a like-for-like comparison.

Verified so far:

| Change | First tag | Source |
|---|---|---|
| Default `sysctl_sched_base_slice` 750 000 → **700 000 ns** | v6.15 | fair.c:79 @ v6.17; v6.7–v6.14 still 750 000 |
| `CONFIG_SCHED_DEBUG` Kconfig option removed (debugfs `sched/` is always present) | v6.15 | `lib/Kconfig.debug` @ v6.14 has it, v6.15 does not |
| A new task keeps its half-slice first deadline (`ENQUEUE_INITIAL` passed at wakeup); modelled behind `newTaskHalfSlice` | v6.12 | core.c:4829 @ v6.12 and core.c:4868 @ v6.17; v6.7–v6.11 call `activate_task(rq, p, ENQUEUE_NOCLOCK)` |

Measured on the runner (2026-10-26, `results/kernel-check/github-ubuntu-24.04_2026-10-26.txt`):
- kernel `6.17.0-1022-azure`, 2 vCPUs, `CONFIG_HZ=1000`
- `base_slice_ns = 1 400 000`, which is `700 000 × (1 + ilog2(2))`. This confirms the §1.3 scaling.
- `tunable_scaling = 1` (LOG), and `/proc/<pid>/schedstat` is available.

So the simulator config for the runner is: base slice 1.4 ms and HZ 1000. The 2026-10-31 share run found the runner on `7.0.0-1017-azure` with the same base slice (1.4 ms) and HZ (1000). Its shares match the model within 0.014 pp (VALIDATION.md §4.4). Changes after v6.6 that only affect sleeping or waking tasks do not show up in that experiment, so they were not catalogued further; v6.18–v7.0 source was not checked.

---

## 4. Simulator modelling choices

- One CPU, one run queue, SCHED_NORMAL tasks only. No cgroups, load balancing, PELT, or SCHED_IDLE/BATCH policies.
- Time is integer nanoseconds. `calc_delta_fair` uses `BigInt` internally (§1.2).
- Context switches take zero time.
- **Tick granularity** (see §1.4): slice expiry is checked on a periodic tick at a configurable `HZ`. The app uses one HZ for every scheduler in a comparison (default 250, so differences come from the algorithm alone); the validation kernels run at 100 (CFS, WSL 5.15) and 250 (EEVDF, WSL 6.6), and `compare.ts` uses each kernel's own HZ. Setting `HZ = 0` preempts at the exact slice end, which shows the pure algorithm for teaching. Wakeup preemption is always immediate, as in the kernel.

### 4.1 CFS model (`packages/engine/src/schedulers/cfs.ts`)

**Modelled** (v6.5 `fair.c`): `update_curr`, `update_min_vruntime`, `__sched_period`, `sched_slice`, `place_entity` (START_DEBIT and GENTLE_FAIR_SLEEPERS), `check_preempt_tick` (with a switch for the v6.5 `ideal_runtime` cap, §2.3), `wakeup_preempt_entity` with `wakeup_gran`, and `pick_next_entity` with the **next** and **last** buddies.
- A wakeup that preempts always makes the woken task the next buddy. This happens at fair.c:8002 even though the `NEXT_BUDDY` feature is off; that feature only controls an extra, earlier marking.
- `LAST_BUDDY` marks the preempted task once `nr_running ≥ sched_nr_latency` (fair.c:8023).
- Buddies are cleared on dequeue (4955), on pick (5038) and on a tick reschedule (5013).

Default tunables are the v6.5 base values × 4, as on the 8-vCPU WSL 5.15 validation kernel: latency 24 ms, min granularity 3 ms, wakeup granularity 4 ms, `sched_nr_latency` 8.

**Simplifications:**
- `min_vruntime` starts at 0. The kernel starts at `−2^20` (`init_cfs_rq`, fair.c:12397) so that u64 wraparound is exercised early; plain integers have no wraparound to exercise.
- Parents are not modelled. A new task starts from `min_vruntime` instead of its parent's vruntime (`task_fork_fair`, 12179), then START_DEBIT adds its virtual slice. `sysctl_sched_child_runs_first` (off by default) is not modelled.
- The skip buddy (set only by `sched_yield()`) is not modelled.
- The long-sleeper reset in `place_entity` (sleeps longer than ~104 days) is not modelled. Simulations are far shorter than that.
- With `HZ = 0` the ideal slice is fixed when the task is dispatched. With ticks it is re-evaluated on every tick, as in the kernel.
- vruntime is a JS integer. A nice-19 task's vruntime grows about 68× faster than real time, so a simulation stays exact for about 1.5 days of simulated time. Every test run is seconds long and checks that vruntimes are safe integers.

### 4.2 EEVDF model (`packages/engine/src/schedulers/eevdf.ts`)

**Modelled** (v6.6 `fair.c`, §3.2):
- `avg_vruntime` and `entity_eligible`;
- `update_entity_lag` with its clamp;
- `place_entity` with lag inflation;
- `update_curr` → `update_deadline` with the reschedule request;
- the tree augmented with `min_deadline`;
- a loop-for-loop port of `__pick_eevdf` including RUN_TO_PARITY, plus the leftmost fallback of `pick_eevdf`;
- `set_next_entity`'s `vlag = deadline` marker;
- `check_preempt_wakeup`.

Defaults match the 8-vCPU WSL 6.6 validation kernel: base slice 750 000 × 4 = **3 ms** and `TICK_NSEC` for HZ 250 = 4 ms (used by the lag clamp). `newTaskHalfSlice: false` reproduces v6.6's effective new-task deadline (§3.2); `compare.ts` sets it to true for kernels 6.12 and later, such as the GitHub runner.

**V from absolute sums.** The kernel keeps `Σ(v_i − v0)·w_i` relative to `v0 = min_vruntime` so it fits in s64. The model keeps `S = Σ v_i·w_i` and `W = Σ w_i` as exact BigInts over all runnable entities, curr included. For integer `v0`:
- `floor((S − v0·W) / W) + v0 = floor(S / W)`;
- `S − v0·W ≥ (v_i − v0)·W ⇔ S ≥ v_i·W`.

So V and every eligibility answer are identical to the kernel's. A unit test compares them with the kernel's sign-corrected formula on 1 000 random sets. `min_vruntime` is therefore not modelled. When nothing is runnable, V keeps the last leaving task's vruntime, as `min_vruntime` would.

**Simplifications:**
- No reweighting (nice changes while running), no SCHED_IDLE/BATCH, and no per-task custom slices (`sched_attr`, later kernels).
- Post-6.6 behaviour is not modelled, except the new-task switch: delayed dequeue (v6.12) and the 0.7 ms base slice (v6.15, set it via config).
- With `HZ = 0`, `sliceEnd` returns the exact time vruntime reaches the deadline. If curr was charged in several pieces during the slice, per-piece rounding can leave it a few ns short; it is then picked again for a few-ns run before its deadline renews.
- The pick's tie-breaking among equal deadlines follows the tree walk, as in the kernel. The simulation puts curr back in the tree before picking (the non-group path of `pick_next_task_fair`) rather than offering it as a separate candidate. The candidate set is the same; RUN_TO_PARITY is still applied in `check_preempt_wakeup`, where the kernel applies it.

## 5. Metrics (definitions)

Implemented in `packages/engine/src/metrics.ts` as a pure function of the simulation trace; each definition has a hand-computed test in `metrics.test.ts`. The window is `[0, end)`, where `end` is the simulation's `until` or the time of the last event if every task finished earlier. A task is **runnable** from its `ready` event (arrival or wakeup) until it blocks or exits, *including* the time it is running.

- **CPU time** `c_i`: the total ns task *i* was running.
- **Share**: `c_i / Σ c_j` (CPU time over busy time).
- **Expected share**: `(∫ w_i / W(t) dt over the time i is runnable) / (time anything is runnable)`, where `W(t)` is the total weight of the runnable set at time *t* and `w_i` comes from §1.1. For tasks that are runnable for the whole window this is exactly `w_i / Σ w_j`. For tasks that sleep, it uses the runnable set the schedule actually produced, so it approximates (but is not) ideal generalised processor sharing.
- **Jain's fairness index**: `(Σ x_i)² / (n · Σ x_i²)`, with `x_i = share_i / expected_i` over tasks with a non-zero expected share. 1 is perfectly fair; 1/n means one task got everything.
- **Wait time**: total time a task was runnable but not running.
- **Scheduling latency**: the time from a `ready` event to the next time the task starts running. Mean, median, p95 and p99 are taken over all such events. Percentiles use the **nearest-rank** method (`sorted[⌈p/100 · n⌉ − 1]`). A `ready` event still waiting at `end` is censored and left out.
- **Turnaround**: exit time minus arrival time, for tasks that finish; otherwise none.
- **Throughput**: tasks finished per second of simulated time (`end`).
- **Context switches**: the number of changes of CPU occupant along the timeline `[0, end)`, with idle counted as an occupant. A task preempted and immediately picked again is not a switch.
- **Max starvation gap**: the longest single interval during which a task was runnable but not running (it may end at `end`).

### 5.1 Benchmark aggregates (`results/bench/summary.json`)

`packages/bench/src/bench.ts` runs every preset under every scheduler for seeds 1–5 at HZ 250, for the preset's duration. The per-task metrics of every run are in `results/bench/tasks.csv`. The summary aggregates them:

- **Run-level values** (Jain, context switches, throughput): mean and population standard deviation over the 5 seeds.
- **Task groups:** tasks made from the same preset template (e.g. the three `batch` hogs) form one group. For each group, every metric (share, expected share, wait, latency p95/p99, max starvation) is the **mean over seeds and over the group's tasks** of the per-task value. So "p95" is the mean of the tasks' own p95s, not the p95 of the pooled samples. Tasks with no latency samples are left out of the latency means.
- Shares and run-level values are rounded to 6 decimals, times to whole ns, so the file is identical on every machine. A test regenerates it and fails if the committed copy differs.

## 6. Round Robin baseline

- FIFO run queue and a fixed quantum. Preempted and woken tasks go to the tail, and a wakeup never preempts. Weights are ignored.
- The default quantum is Linux's `SCHED_RR` time slice: `RR_TIMESLICE = (100 * HZ / 1000)` jiffies = **100 ms** (`include/linux/sched/rt.h:57` @ v6.6). It is a baseline only, not a model of the kernel's real-time class.

## 7. MLFQ baseline (`packages/engine/src/schedulers/mlfq.ts`)

The rules are those of R. H. and A. C. Arpaci-Dusseau, *Operating Systems: Three Easy Pieces*, v1.10, ch. 8 "Scheduling: The Multi-Level Feedback Queue", §8.6:
1. If Priority(A) > Priority(B), A runs.
2. Equal priorities run round-robin with that queue's quantum.
3. A new job starts at the top.
4. Once a job uses up its allotment at a level, however many times it gave up the CPU, it moves down one level.
5. After every period S, all jobs move to the top.

Defaults:
- **3 levels, quanta 10 / 20 / 40 ms**, as in OSTEP Figure 8.6, with an allotment of one quantum per level.
- **S = 1 s**: the chapter cites Solaris TS as boosting "around every 1 second or so".

These are illustrative baseline inputs, not kernel values. Nice values are ignored.

Modelling choices:
- CPU usage at a level is kept across sleeps (Rule 4).
- A woken job goes to the tail of its level and preempts a lower-level job (Rule 1).
- The boost is applied at the first scheduling event at or after each multiple of S, and keeps queue order. While the CPU is busy that is at most one tick or one quantum later.
