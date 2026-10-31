#!/bin/bash
# Real-kernel CPU-share experiment (docs/VALIDATION.md §4). Run as root from the repo:
#   sudo bash packages/bench/validate.sh <env-label> [warmup_s=2] [window_s=10] [repeats=10]
# For each config, starts one CPU-bound worker per nice value, all pinned to CPU 0, and
# measures each worker's CPU time from /proc/<pid>/schedstat over a fixed window.
# Writes results/validation/<env>_<uname -r>_<date>.csv; compare.ts reads it.
set -eu
[ "$(id -u)" = 0 ] || { echo "run as root: negative nice values and the debugfs check need it" >&2; exit 1; }
env=${1:?usage: validate.sh <env-label> [warmup_s=2] [window_s=10] [repeats=10]}
warmup=${2:-2}
window=${3:-10}
repeats=${4:-10}

here=$(cd "$(dirname "$0")" && pwd)
out_dir="$here/../../results/validation"
mkdir -p "$out_dir"

check=$(bash "$here/kernel-check.sh")
grep -qE '^scheduler=(CFS|EEVDF)$' <<<"$check" || { echo "cannot tell CFS from EEVDF:" >&2; echo "$check" >&2; exit 1; }
[ -r /proc/self/schedstat ] || { echo "/proc/<pid>/schedstat is missing" >&2; exit 1; }
out="$out_dir/${env}_$(uname -r)_$(date -u +%Y-%m-%d).csv"

# Same nice values as the simulator presets: a pair, nice-spread, and equal weights.
names=(pair spread equal)
declare -A nice_of=([pair]="0 5" [spread]="-10 -5 0 5 10" [equal]="0 0 0")

{
  sed 's/^/# /' <<<"$check"
  echo "# env=$env"
  echo "# warmup_s=$warmup"
  echo "# window_s=$window"
  echo "# repeats=$repeats"
  echo "config,rep,task,nice,cpu_ns,window_ns"
} >"$out"

pids=()
stop() {
  [ ${#pids[@]} -eq 0 ] && return
  kill "${pids[@]}" 2>/dev/null || true
  wait "${pids[@]}" 2>/dev/null || true
  pids=()
}
trap stop EXIT INT TERM
cpu_ns() { cut -d' ' -f1 "/proc/$1/schedstat"; } # field 1: time on CPU, ns

for name in "${names[@]}"; do
  read -ra nices <<<"${nice_of[$name]}"
  for rep in $(seq 1 "$repeats"); do
    for k in "${nices[@]}"; do
      nice -n "$k" taskset -c 0 sh -c 'while :; do :; done' & # nice and taskset exec, so $! is the worker
      pids+=($!)
    done
    for i in "${!pids[@]}"; do # GNU nice only warns if it cannot set the value, so check it
      actual=$(ps -o ni= -p "${pids[$i]}" 2>/dev/null | tr -d ' ')
      [ "$actual" = "${nices[$i]}" ] || { echo "worker $i has nice $actual, wanted ${nices[$i]}" >&2; exit 1; }
    done
    sleep "$warmup"
    start=()
    t0=$(date +%s%N)
    for p in "${pids[@]}"; do start+=("$(cpu_ns "$p")"); done
    sleep "$window"
    end=()
    for p in "${pids[@]}"; do end+=("$(cpu_ns "$p")"); done
    t1=$(date +%s%N)
    for i in "${!pids[@]}"; do
      echo "$name,$rep,$i,${nices[$i]},$((end[i] - start[i])),$((t1 - t0))" >>"$out"
    done
    stop
    echo "$name: repeat $rep/$repeats done" >&2
  done
done
[ -n "${SUDO_USER:-}" ] && chown "$SUDO_USER" "$out" 2>/dev/null || true
echo "wrote $out"
