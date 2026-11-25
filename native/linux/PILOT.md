# Agent007 Linux pilot

The archive includes the desktop scanner, Chromium extension, native messaging registration helper and optional Linux network service. `BUILD` identifies the trust configuration and source state.

## Verify and start

In the directory with the archive, confirm the release key fingerprint through the channel that supplied the package. Use the accompanying signature and checksum to verify the archive before extracting it.

```sh
openssl pkey -pubin -in release-public.pem -outform DER | sha256sum
openssl pkeyutl -verify -pubin -inkey release-public.pem -rawin -in SHA256SUMS -sigfile SHA256SUMS.sig
sha256sum --check --strict SHA256SUMS
mkdir agent007-pilot
tar --zstd -xf Agent007-linux-x64-*.tar.zst -C agent007-pilot
cd agent007-pilot
./desktop/launch-pilot.sh
```

The launcher supplies the same policy key that is embedded in the included browser extension. On Ubuntu systems that require an AppArmor exception for Electron, install the `desktop` contents in the root-owned `/opt/agent007/desktop` directory and load `desktop/agent007-desktop.apparmor` with `sudo apparmor_parser -r`. Start `/opt/agent007/desktop/launch-pilot.sh`. The profile applies to the `Agent007` executable at that exact path.

## Try verified blocking

The demo build includes `demo-policy.json`, which expires 24 hours after packaging. It uses reserved example destinations. An operator build uses the deployed policy key and needs a snapshot signed by that operator.

1. In the desktop scanner, select **Load signed policy** and open the demo snapshot or the operator-supplied policy. Enter `https://verify.example/secure` for the demo and select **Check and open**. The scanner should show **Verified threat**.
2. Open `chrome://extensions` or `edge://extensions` in a test profile. Enable Developer mode, choose **Load unpacked** and select the extracted `extension` folder.
3. In the browser popup, load the same signed policy and enable **Enable browser background protection**. Enter the demo URL in the address bar. Agent007 should display its block page. Pause browser protection or change the extension's site access to **On click** to withdraw background rules and indicators. Manual URL checks continue to use the loaded policy.

For the optional desktop companion, copy the extension ID from the browser extensions page. Run `node scripts/native-host-manifest.mjs EXTENSION_ID /absolute/path/to/desktop/Agent007 --linux-profile /absolute/path/to/browser-user-data` with Node.js 22.12 or newer. The browser's version page shows its profile path. Pass the parent of `Default` or `Profile 1` as the user data directory. Open Agent007 and enable **Connect desktop companion** in the extension.

## Optional Linux network service

The service requires systemd, nftables, `flock`, Node.js at `/usr/bin/node`, and administrator access. Install `native/linux-filter.cjs` at `/opt/agent007/native/linux-filter.cjs` and `native/agent007-nftables.service` at `/etc/systemd/system/agent007-nftables.service`. Put the signed policy in root-owned `/etc/agent007/policy.json` and set `AGENT007_POLICY_KEY` to the operator's public key in root-owned `/etc/agent007/watchdog.env`. Use only approved dedicated endpoints for a live network test. The demo's documentation-range IP addresses make it suitable for inspecting the transaction with `--preview`.

After `sudo systemctl daemon-reload`, start with `sudo systemctl start agent007-nftables.service` and stop with `sudo systemctl stop agent007-nftables.service`. The service removes its own nftables table on graceful stop. For desktop status, launch the app with `AGENT007_NATIVE_STATUS_FILE=/run/agent007/status.json`.

## Remove the pilot

Remove Agent007 from the test browser's extensions page and quit Agent007 from its tray menu. If you registered native messaging, remove the test profile's `NativeMessagingHosts/org.agent007.model.json` after checking it points to this bundle. You can then remove the extracted bundle. If you installed the desktop under `/opt`, unload the Agent007 AppArmor profile before removing its installation. If an administrator installed the optional nftables service, stop and disable `agent007-nftables.service` before removing the service files. A normal removal of the bundle leaves the desktop's user settings and local feedback counts in its data directory.
