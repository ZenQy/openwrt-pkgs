# monitor-agent OpenWrt Package

OpenWrt package for [monitor-agent](https://github.com/monitor-probe/agent) - a monitoring probe agent.

## Features

- Pre-built binary installation (no compilation required)
- Supports x86_64 and aarch64 architectures
- procd-based init script for auto-start on boot
- Configuration via `/etc/monitor-agent/config` (key=value format)

## Installation

### Prerequisites

- OpenWrt build system (SDK or full buildroot)
- Internet access to download binaries from GitHub releases

### Build

```bash
# Copy this package to your OpenWrt package feed
cp -r monitor-agent /path/to/openwrt/package/

# Or add as a git submodule in your feed
cd /path/to/openwrt/package
git submodule add https://github.com/your-repo/monitor-agent.git

# Update feeds and install
cd /path/to/openwrt
./scripts/feeds update -a
./scripts/feeds install monitor-agent

# Enable in menuconfig
make menuconfig
# Network -> monitor-agent -> [M]

# Build
make package/monitor-agent/compile V=s
```

### Configuration

After installation on the target device:

1. Edit `/etc/monitor-agent/config`:
   ```bash
   SERVER=https://your-monitor-server.example.com
   TOKEN=your-auth-token-here
   ```

2. Enable and start the service:
   ```bash
   /etc/init.d/monitor-agent enable
   /etc/init.d/monitor-agent start
   ```

3. Check status:
   ```bash
   /etc/init.d/monitor-agent status
   logread -f -e monitor-agent
   ```

## Architecture Support

| OpenWrt ARCH | Binary Suffix |
|--------------|---------------|
| x86_64       | x86_64-unknown-linux-musl |
| aarch64      | aarch64-unknown-linux-musl |

## License

MIT License - see [LICENSE](LICENSE) file.