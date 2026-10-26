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

```powershell
wsl --shutdown
wsl --manage Ubuntu-22.04 --set-sparse true
```

Sparse mode lets the WSL virtual disk (`ext4.vhdx`) return freed space to C:.

## 4. The experiment

Covered in week 9: `packages/bench/validate.sh` and `compare.ts`.
