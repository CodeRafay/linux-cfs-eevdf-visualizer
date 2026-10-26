#!/bin/bash
# Prints the running kernel, CPU count, tick rate and scheduler tunables as key=value lines.
# Run as root (debugfs). Used by .github/workflows/validate.yml and by hand in WSL.
set -u
d=/sys/kernel/debug/sched
mountpoint -q /sys/kernel/debug || mount -t debugfs none /sys/kernel/debug

cfg() {
  local v
  if [ -r /proc/config.gz ]; then v=$(zcat /proc/config.gz | grep -E "^$1=" | cut -d= -f2)
  else v=$(grep -E "^$1=" "/boot/config-$(uname -r)" 2>/dev/null | cut -d= -f2); fi
  echo "${v:-unknown}"
}

echo "date_utc=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "uname_r=$(uname -r)"
echo "nproc=$(nproc)"
echo "config_hz=$(cfg CONFIG_HZ)"
echo "config_schedstats=$(cfg CONFIG_SCHEDSTATS)"
for f in latency_ns min_granularity_ns wakeup_granularity_ns base_slice_ns tunable_scaling; do
  echo "$f=$(cat "$d/$f" 2>/dev/null || echo absent)"
done
# docs/SCHEDULERS.md §1.5: base_slice_ns only exists on EEVDF, latency_ns only on CFS
if [ -e "$d/base_slice_ns" ]; then echo scheduler=EEVDF
elif [ -e "$d/latency_ns" ]; then echo scheduler=CFS
else echo scheduler=unknown; fi
echo "schedstat_self=$(cat /proc/self/schedstat 2>/dev/null || echo absent)"
