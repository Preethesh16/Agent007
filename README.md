# Agent007

Local-first fraud detection for suspicious emails, SMS messages, links, and lookalike websites. Agent007 is the implementation of the Build 4 Karnataka PS 4 pilot.

## Run the pilot

Use Node.js 22.12 or newer. CI uses Node.js 24.

```sh
npm ci
npm start
```

Choose an input type and paste a message or URL. Open an original `.eml` for its sender, reply address, actual HTML links and supported attachment metadata. On a URL, **Check and open** requires confirmation and suppresses opening for an exact verified match. A title or message that looks legitimate does not establish identity.

For Chrome or Edge, run `npm run build`, enable developer mode in the browser’s extensions manager and load `dist/extension` unpacked. Use **Ask Agent007** from the context menu, or open the toolbar popup to check a current page or selected webmail message. If the webmail adapter cannot isolate an email, highlight only the text you want to scan or export the original email. Browser protection is opt-in and separately permissioned.

An optional **Explain via local Ollama** checkbox sends evidence codes and coverage to Qwen3 on localhost. This is a bounded evidence selector. The default scan is independent of model availability.

## Verified policy demo

```sh
npm run demo:policy
export AGENT007_POLICY_KEY="$(cat dist/demo/public-key.txt)"
npm run build
npm start
```

Use **Load signed policy** and choose `dist/demo/policy.json` in each client. The desktop reads the key at launch. The browser embeds the key at build time, so reload the unpacked extension after rebuilding. The test URL is `https://verify.example/secure`. The demo includes documentation-range native IPs and creates a new ephemeral signing key each time. Plan production key distribution separately.

## Linux policy adapter

`dist/native/linux-filter.cjs` consumes signed, dedicated endpoint rules. `--preview POLICY` prints the transaction without changing the network. The privileged `--watch POLICY` mode requires a root-owned regular policy file, independently configured trust key, nftables with JSON table listing and timeout sets, and a deployment-owned Node.js binary. It uses an isolated `inet agent007` table with renewable endpoint leases. `--pause` clears Agent007 rules. Stop the watchdog before manually clearing its table. Keep the privileged binaries, policy path and trust configuration in an administrator-controlled directory.

## Tests

```sh
npm run check
npx playwright install chromium
npm run smoke
unshare --user --map-root-user --net sh -c 'ip link set lo up && exec node scripts/native-smoke.mjs'
```

The desktop smoke needs a display, for example Xvfb on Linux. The native smoke uses an isolated network namespace with local fixtures. It does not install firewall rules in the host namespace. The browser test exercises actual Chromium extension rules, a fixture page, privacy of entered credential values, and pause. The dependency, type-check, build and unit jobs run on Linux, Windows and macOS.

## Pilot status

The desktop/browser app, signed fixture policy and Linux adapter support controlled pilot development. Hosted threat intelligence, calibrated multilingual ML, cloud consent workflow, and a current real-world evaluation corpus require additional integration and validation. Real Gmail and Outlook layouts should be checked with consenting test accounts. The application never fetches arbitrary destinations to score a selected URL.

### Windows and macOS adapter source

- Windows uses the MSVC-built `native/windows/wfp.cpp` helper with WFP ALE filters in a dynamic session. Build it as `dist/native/agent007-wfp.exe`. An administrator can run `node dist/native/windows-filter.cjs SIGNED_POLICY` from a secured install directory after configuring the trusted key. The supervisor verifies policy and sends leased IP endpoints through the helper's private inherited pipe. Stopping the supervisor closes the WFP session. Validate on an approved clean Windows machine before distribution.
- macOS includes a Swift Network Extension provider and a separate manager for system approval, signed policy import and pause. `node native/macos/package.mjs` requires a macOS build machine, a Developer ID application signing identity, a Team ID, a bundle ID, matching app-group and content-filter entitlements in provisioning profiles for both bundles, and the Ed25519 public key. Use the variables listed in the packaging script. Notarize and deploy on a clean test Mac, then verify system approval, expiry and pause. The repository's macOS job compiles the components without signing.

### Optional cloud explanations

A deployment can configure `AGENT007_CLOUD_ENDPOINT` to a trusted HTTPS service accepting a JSON packet of verdict, coverage, coded observations and approved action. It must return `{ "evidenceIds": ["E1"], "action": "verify_independently" }` using the appropriate reviewed action. The desktop shows the endpoint origin and exact coded payload before offering a single-use send button. The default is local. The service receives neither original content nor destination URLs. Configure the browser and native blocking paths independently.
