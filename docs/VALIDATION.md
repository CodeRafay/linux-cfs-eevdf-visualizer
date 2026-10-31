# Validation against real Linux kernels

The validation checks one claim: the simulator predicts the CPU shares that a real kernel gives to CPU-bound tasks with different nice values, all pinned to one CPU. It runs in three environments:

| Environment | Kernel | Scheduler | HZ | Base tunables × factor |
|---|---|---|---|---|
| WSL2, custom kernel | `5.15.167.4-microsoft-standard-WSL2` | CFS | 100 | ×4 (8 vCPUs) |
| WSL2, default kernel | `6.6.87.2-microsoft-standard-WSL2` | EEVDF (v6.6) | 250 | ×4 (8 vCPUs) |
| GitHub `ubuntu-24.04` runner | `6.17.0-1022-azure` (2026-10-26) | EEVDF (v6.17) | 1000 | ×2 (2 vCPUs) |

Sources for these numbers are in [SCHEDULERS.md](SCHEDULERS.md) §1.3, §1.4 and §3.4.

The two WSL kernels run on the same laptop with the same script. Only the kernel changes, which makes CFS vs EEVDF a fair head-to-head. Note that the tick rate (HZ) also differs between them.

## 1. Building the CFS kernel (WSL 5.15)

Tested on Windows 11 with WSL 2.6.3 and Ubuntu 22.04.5 (gcc 11.4), 8 cores.

### 1.1 Requirements

- About 3–6 GB of free disk at peak; the kernel you keep is about 15 MB.
- Build inside the Linux filesystem (`~/`), **not** under `/mnt/c`, which is much slower.

```bash
sudo apt-get update
sudo apt-get install -y build-essential flex bison libssl-dev libelf-dev bc dwarves python3 cpio git
```

### 1.2 Pick the tag

```bash
git ls-remote --tags https://github.com/microsoft/WSL2-Linux-Kernel | grep -oE 'linux-msft-wsl-5\.15\.[0-9.]+$' | sort -V | tail -1
```

On 2026-10-26 the newest tag was **`linux-msft-wsl-5.15.167.4`**. This is the version used here.

### 1.3 Clone and check the config

```bash
cd ~
git clone --depth 1 --branch linux-msft-wsl-5.15.167.4 https://github.com/microsoft/WSL2-Linux-Kernel
cd WSL2-Linux-Kernel
grep -E '^(CONFIG_SCHED_DEBUG|CONFIG_SCHEDSTATS|CONFIG_HZ|CONFIG_DEBUG_FS)=' Microsoft/config-wsl
```

Expected output: `CONFIG_HZ=100`, `CONFIG_DEBUG_FS=y`, `CONFIG_SCHED_DEBUG=y`, `CONFIG_SCHEDSTATS=y`. `SCHED_DEBUG` provides the debugfs tunables used to identify the scheduler. `SCHEDSTATS` makes `/proc/<pid>/schedstat` report run time.

### 1.4 Build

```bash
make KCONFIG_CONFIG=Microsoft/config-wsl olddefconfig   # fill options new to this gcc with defaults (no prompts)
make KCONFIG_CONFIG=Microsoft/config-wsl -j"$(nproc)"
ls -la arch/x86/boot/bzImage
```

On the reference machine (8 cores) the build took **1168 s (about 19.5 min)** and produced a 14.4 MB `bzImage`. The release string is `5.15.167.4-microsoft-standard-WSL2+`. The trailing `+` is added by `scripts/setlocalversion` for builds from a shallow clone, and does not change the code.

### 1.5 Install alongside the default kernel

The default 6.6 kernel stays installed. The 5.15 kernel is just a file that `.wslconfig` points to.

```bash
mkdir -p /mnt/c/wsl-kernels
cp arch/x86/boot/bzImage /mnt/c/wsl-kernels/bzImage-5.15
```

## 2. Switching kernels

WSL runs **one** kernel for all distros, Docker Desktop's included. `wsl --shutdown` stops every running distro.

**Boot CFS (5.15):** create or edit `%UserProfile%\.wslconfig`:

```ini
[wsl2]
kernel=C:\\wsl-kernels\\bzImage-5.15
```

Then, from PowerShell:

```powershell
wsl --shutdown
wsl -d Ubuntu-22.04 -- uname -r     # expect 5.15.167.4-microsoft-standard-WSL2+
```

**Back to EEVDF (default 6.6):** remove the `kernel=` line (or delete `.wslconfig` if that is its only content), then run `wsl --shutdown` again. `uname -r` should show `6.6.87.2-microsoft-standard-WSL2`.

**Check which scheduler is running:**

```bash
sudo mount -t debugfs none /sys/kernel/debug 2>/dev/null
sudo ls /sys/kernel/debug/sched/    # base_slice_ns → EEVDF; latency_ns + min_granularity_ns → CFS
```

## 3. Reclaiming disk space after the build

```bash
rm -rf ~/WSL2-Linux-Kernel
```

Deleting files inside WSL does not shrink the virtual disk (`ext4.vhdx`) on C:. The kickoff plan used sparse mode for this, but WSL 2.6.3 refuses it:

```
> wsl --manage Ubuntu-22.04 --set-sparse true
Sparse VHD support is currently disabled due to potential data corruption.
To force a distribution to use a sparse vhd, please run:
wsl.exe --manage <DistributionName> --set-sparse true --allow-unsafe
```

We do **not** use `--allow-unsafe`. To get the space back, compact the disk offline after `wsl --shutdown`: use `Optimize-VHD -Mode Full` (needs the Hyper-V PowerShell module) or `diskpart` → `select vdisk file=…\ext4.vhdx` → `compact vdisk`. Back up the distro first (`wsl --export`).

On the reference machine, the build grew the VHDX by about 4.8 GB.

## 2a. Kernel checks recorded

`packages/bench/kernel-check.sh` (run as root) prints the kernel, vCPU count, HZ and scheduler tunables. The GitHub workflow runs the same script. Results are in `results/kernel-check/`:

| File | Scheduler | HZ | Tunables |
|---|---|---|---|
| `wsl-5.15.167.4_2026-10-26.txt` | CFS | 100 | latency 24 ms, min_gran 3 ms, wakeup_gran 4 ms |
| `wsl-6.6.87.2_2026-10-26.txt` | EEVDF | 250 | base_slice 3 ms |
| `github-ubuntu-24.04_2026-10-26.txt` | EEVDF | 1000 | base_slice 1.4 ms |

All three match the values derived from source in SCHEDULERS.md §1.3 and §3.4.

## 4. The experiment

The claim checked: with CPU-bound tasks pinned to one CPU, the simulator predicts each task's CPU share as the real kernel gives it.

### 4.1 Running it

From the repo root inside the environment (WSL: `cd /mnt/c/.../cfs-viz`):

```bash
sudo bash packages/bench/validate.sh <env-label> [warmup_s=2] [window_s=10] [repeats=10]
```

The GitHub runner does the same in the `validate` job of the Validate workflow (manual trigger); its CSV is uploaded as the `validation` artifact. Then, on the development machine:

```bash
pnpm --filter @cfs-viz/bench compare   # reads results/validation/*.csv, writes summary.json
```

### 4.2 What the script does

1. Runs `kernel-check.sh` and writes its output as `# key=value` header lines (kernel, vCPUs, HZ, debugfs tunables, scheduler). It stops if the scheduler cannot be identified.
2. Three configurations, matching the simulator presets: **pair** (nice 0, 5), **spread** (nice −10, −5, 0, 5, 10, as `nice-spread`) and **equal** (three at nice 0).
3. Each repeat starts one worker per nice value: `nice -n K taskset -c 0 sh -c 'while :; do :; done'`, so all compete for CPU 0. It reads each worker's nice value back and aborts on a mismatch (GNU `nice` only warns when it cannot set a value).
4. After the warm-up it reads field 1 of `/proc/<pid>/schedstat` (time on CPU, ns) for every worker, waits for the window, reads it again, and kills the workers. The difference is the CPU time in the window. Repeats start fresh workers.
5. Output: `results/validation/<env>_<uname -r>_<date>.csv` with columns `config,rep,task,nice,cpu_ns,window_ns`.

### 4.3 How `compare.ts` scores it

- **Measured share** per repeat: `cpu_i / Σ cpu`. Reported as mean, sample sd, min and max over the repeats.
- **Simulator share:** the same workers (always runnable, arriving at 0) in the model matching the kernel, configured from **the file's own header**:
  - CFS (5.15 only): `latency_ns`, `min_granularity_ns`, `wakeup_granularity_ns`, `sched_nr_latency` 8 and no ideal-runtime cap (§2.3 of SCHEDULERS.md). Other CFS kernels are rejected rather than guessed.
  - EEVDF: `base_slice_ns`, `TICK_NSEC` from `CONFIG_HZ`, and the v6.12+ new-task placement on 6.12 and later (SCHEDULERS.md §3.4).
  - The share is taken over the same window `[warmup, warmup + window)`.
- **Theory:** `w_i / Σ w` from the weight table.
- **Error:** measured mean − simulator, in percentage points (pp); per configuration the mean and max of |error|.
- **Utilisation:** `Σ cpu / window` per repeat. Below 100 % means other processes also ran on CPU 0 during the window: it is reported as a measure of interference, not corrected for.

### 4.4 Results

To be filled in from `results/validation/summary.json` after the runs.
