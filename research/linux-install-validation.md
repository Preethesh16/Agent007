# Clean Linux install validation

25 November 2026. Fresh Ubuntu 24.04.5 LTS QEMU/KVM guest with kernel `6.8.0-151-generic`, systemd `255.4-1ubuntu8.19`, nftables `1.0.9`, and Node.js `24.22.3`. The guest used the checksummed Canonical Minimal image and guest-only network fixtures. [Ubuntu cloud images](https://cloud-images.ubuntu.com/minimal/releases/noble/release/)

| Check | Result |
| --- | --- |
| Unprivileged native start | The watchdog rejected the request before installing rules. |
| Signed service activation | The shipped systemd unit ran successfully. It blocked dedicated IPv4 and IPv6 fixture endpoints while permitting adjacent endpoints. |
| Expiry, pause, and rollback | Expired leases restored traffic. The service rejected a previously signed version after restart, accepted the next version, and removed the table on stop. |
| Native uninstall | The unit was unregistered and its test state, configuration, and nftables table were removed. |
| Desktop | The packaged app launched with Electron sandboxing enabled. A fresh user profile displayed the expected payment-change warning and independent-verification advice. The app and profile were removed after the test. |

Two clean-install failures informed the changes. The default systemd stop sent the termination signal to the firewall child process during rule removal. `KillMode=mixed` lets the main process finish that cleanup. A user-owned Electron bundle also failed at startup under Ubuntu’s default namespace restrictions. The root-owned installation and executable-specific AppArmor profile enabled Electron’s sandbox with Ubuntu’s system-wide restriction enabled. [systemd kill behavior](https://www.freedesktop.org/software/systemd/man/latest/systemd.kill.html) · [Ubuntu AppArmor restrictions](https://documentation.ubuntu.com/release-notes/24.04/#unprivileged-user-namespace-restrictions)

## Native routing coverage

The Linux routing smoke test creates two isolated peers with a real WireGuard interface. The protected namespace could reach an IPv4 fixture over the tunnel before loading the policy. An active signed rule blocked direct connections to that tunnel destination. Stopping Agent007 restored those connections. A separate nftables output rule continued counting packets and survived the stop. [WireGuard configuration](https://www.wireguard.com/quickstart/) · [nftables reference](https://netfilter.org/projects/nftables/manpage.html)

For the relay case, a fixed test-only endpoint in the peer namespace made its own request to the fixture. The protected namespace contacted the relay address, which stayed reachable under the signed destination rule. This is the boundary of native endpoint filtering. A service that makes a separate connection supplies its own destination from its network namespace. Browsers also have Agent007’s separate exact-URL policy.

This test verifies one Linux WireGuard and relay topology with local IPv4 fixtures. Verification of hardware suspend and resume, managed VPN clients, and encrypted DNS paths remains separate.
