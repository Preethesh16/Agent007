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

The watchdog and manual pause now share a lock for the `inet agent007` table in each Linux network namespace. The Linux namespace test rejected a competing watchdog with a different policy file and a concurrent manual pause. It allowed an operation in a separate namespace. The Ubuntu 24.04.5 systemd guest also preserved the signed IPv4 block when a concurrent pause was rejected, restored protection on service restart, and restored traffic with the table removed on stop.

The Linux routing smoke test creates two isolated peers with a real WireGuard interface. The protected namespace could reach an IPv4 fixture over the tunnel before loading the policy. An active signed rule blocked direct connections to that tunnel destination. Stopping Agent007 restored those connections. A separate nftables output rule continued counting packets and survived the stop. [WireGuard configuration](https://www.wireguard.com/quickstart/) · [nftables reference](https://netfilter.org/projects/nftables/manpage.html)

For the relay case, a fixed test-only endpoint in the peer namespace made its own request to the fixture. The protected namespace contacted the relay address, which stayed reachable under the signed destination rule. This is the boundary of native endpoint filtering. A service that makes a separate connection supplies its own destination from its network namespace. Browsers also have Agent007’s separate exact-URL policy.

This test verifies one Linux WireGuard and relay topology with local IPv4 fixtures. Managed VPN clients require separate checks.

### Established TCP and DNS over HTTPS

An isolated Linux test established a TCP echo session to a signed fixture endpoint before starting the watchdog. Once policy was active, later bytes on the existing socket stopped reaching the echo server and a fresh connection to the same IP timed out. Linux enforces the endpoint rule on outbound packets, including packets sent on an existing connection.

A separate local DoH service returned the same fixture address before and during enforcement over a certificate-verified HTTPS connection. Agent007 let the unsigned resolver connection through and blocked the subsequent connection to the signed IPv4 endpoint. This covers direct connections made after application-controlled DoH resolution. [DNS over HTTPS specification](https://www.rfc-editor.org/rfc/rfc8484.html)

## Suspend and resume in QEMU

On Ubuntu 24.04.5 with kernel `6.8.0-151-generic` and nftables `1.0.9`, the shipped service was tested across ACPI deep suspend using QEMU `11.1.3` with KVM. QEMU reported `suspended` and then `running`, and the guest retained its boot ID. Two signed loopback endpoints were blocked before sleep. The endpoint that expired during sleep still blocked connections immediately after waking on the original implementation. [QEMU suspend and wake interface](https://www.qemu.org/docs/master/interop/qemu-qmp-ref.html) · [Linux sleep states](https://kernel.org/doc/html/latest/admin-guide/pm/sleep-states.html)

After adding the absolute `meta time` cutoff, the first successful post-wake probe reached the expired endpoint while the current endpoint still timed out. The unsigned neighbor was reachable before and after. The watchdog's status timestamp matched its pre-sleep value at that probe, so the packet outcomes did not depend on a refresh. The Linux namespace test also extends one test element's kernel timeout and verifies that the expired timestamp releases traffic while the element is still present. Physical laptop sleep and resume remain unverified. [nftables packet time matching](https://netfilter.org/projects/nftables/manpage.html#META_EXPRESSIONS)

A second VM sleep lasted about 47 seconds and outlasted the renewable kernel lease. All three endpoints were reachable immediately afterward and the watchdog's status report had expired. Within 16 seconds of the first probe, the next refresh blocked the still-valid signed endpoint again. The expired and unsigned endpoints stayed reachable.

## Installed browser checks

On 25 November 2026, the packaged Linux desktop passed the browser smoke suite with Google Chrome `151.0.7922.71` and Microsoft Edge `158.0.4370.33`, each using a fresh test profile. The Edge package was extracted for the test after verifying the Microsoft repository signature and package checksum. Both browsers passed Linux native-host registration and coded desktop messages, exact signed URL blocking and expiry, manual Ask, scoped webmail capture, live companion updates on controlled chat pages, and pause and disconnect cleanup. The WhatsApp Web and Google Messages fixtures checked that a signed rule on a displayed label produces an advisory mismatch while a rule on the actual link or a standalone URL produces the verified verdict. These runs used controlled provider layouts. Live account layouts require a separate test. [Microsoft package repository](https://learn.microsoft.com/en-us/linux/packages) · [DevTools Extensions API](https://chromedevtools.github.io/devtools-protocol/tot/Extensions/)

On 26 November 2026, Microsoft Edge `158.0.4370.33` passed the full browser smoke suite against the packaged Linux desktop from revision `69fb3da` in a fresh profile. The suite covered signed blocking after restart, the native messaging bridge, chat clipping and stale results, scoped Gmail and Outlook fixtures, and refusal to issue a verdict for an oversized paste that could cut off the end of a signed URL. The earlier installed Chrome run passed the same revision. [Build and Linux end-to-end checks](https://github.com/Preethesh16/Agent007/actions/runs/45699803920)

The same signed archive passed signature and checksum verification in a fresh Ubuntu 24.04.5 LTS guest with kernel `6.8.0-151-generic`. The documented root-owned install and Agent007 AppArmor profile let the companion start with Ubuntu's unprivileged namespace restriction still enabled. The renderer reported seccomp filtering and no new privileges. In the guest, the companion rejected an oversized drop without issuing a verdict and showed independent-verification advice for a simulated change to payment instructions. Copying the staging directory with `cp -a` can carry its restrictive mode into the root-owned installation. The documented procedure creates the destination with mode `0755` and uses `cp -R`. [Ubuntu installation commands](../README.md#run-the-linux-pilot)
