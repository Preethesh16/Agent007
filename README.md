# Agent007

Local-first fraud detection for suspicious emails, SMS messages, links, and lookalike websites. Agent007 is the implementation of the Build 4 Karnataka PS 4 pilot.

## Windows quick start

Use Node.js 22.12 or newer, run `npm ci`, then `npm start`. For local window/screen recognition, install Tesseract with English data: `winget install --id UB-Mannheim.TesseractOCR --exact`.

1. In Chrome, open `chrome://extensions`, enable Developer mode and load `dist/extension` unpacked. Pin Agent007.
2. Open the extension and choose **Enable automatic page warnings**, then grant site access. This enables local advisory checks; verified blocking additionally needs a trusted, unexpired signed policy. Chrome internal pages and the Chrome Web Store cannot be inspected.
3. To connect the mascot, copy the Agent007 extension ID and run `npm run setup:chrome -- EXTENSION_ID` once. This development setup requires Visual Studio C++ Build Tools and installs the native host for the current Windows user. It does not require administrator registry access. A Windows packaged build includes the helper; use **Full scanner → Browser connection → Connect browser** instead.
4. In the extension, enable **Connect desktop companion**. Wait for **Desktop companion connected**. For supported visible chats, enable **Watch visible WhatsApp and Messages chats** and keep the relevant chat tab active. Suspicious chat findings require experimental alerts. Turning chat watch off clears its notice.
5. In the mascot, choose **Watch an app window** or **Watch a screen**, select the source and click **Start**. A live check counter, recognized-character count, and expandable capture preview confirm activity. Blank or unreadable captures show a message. **Stop window checks** releases capture and clears its result. Screen sharing checks all visible text on the selected screen locally; it does not record frames or send them to a cloud service.

The browser reconnects when the desktop app restarts. Optional Ollama explanations still require a separately running model. Missing threat feeds or models are not represented as active protection.

Windows verification after building: `npm run check`, `node scripts/windows-browser-smoke.mjs` (after building the helper), and `$env:AGENT007_TEST_WINDOW_OCR='1'; node scripts/smoke.mjs --desktop-only`. Set `AGENT007_TEST_SCREEN_CAPTURE=1` as well to exercise whole-screen capture. Integration fixtures use temporary profiles and a separate test native-host name; they do not enable permissions in your personal browser profile.

## Run the Linux pilot

Linux is the current pilot target. Platform adapters and their existing tests remain available for a later rollout.

Use Node.js 22.12 or newer. CI uses Node.js 24.

```sh
npm ci
npm start
```

Agent007 opens as a draggable character in the lower-right corner on X11 and remembers its position. Click it to check a pasted or dropped link, message, email text, or original `.eml` file. **Add screenshot** accepts PNG or JPEG images. Screenshot analysis requires `qwen3-vl:2b-instruct` in agent mode. **Full scanner** opens the detailed controls, including optional model explanations, signed policy and **Check and open**. That action requires confirmation and suppresses opening for an exact verified match. On a Linux Wayland desktop with XWayland available, launch with `--ozone-platform=x11` for the floating-window path. The compositor controls stacking and workspace visibility. [Electron window behavior](https://www.electronjs.org/docs/latest/api/browser-window)

### Local specialist models for manual desktop checks

With Ollama running on loopback, pull `qwen3:4b-instruct` and `hf.co/ganmoor-ai-labs/sms-shield:Q4_K_M`. Run `npm run setup:specialists` for the email and URL assets and `npm run setup:website-model` for explicit website checks. Then run `npm run start:agent`. Qwen routes a manual check to a specialist and evaluates its evidence. A verified signed match takes precedence. The scanner falls back to its built-in checks if a model is unavailable.

The enabled Outlook watcher can use local Qwen and Project-Bastion on new unread previews. In agent mode, the Discord window watcher can use Qwen to review evidence from the bundled SMS classifier and local rules for newly visible text. Alerts indicate when Qwen contributed. Both watchers fall back to the built-in checks when model services or evidence are unavailable.

### Automatic inbox previews and address checks

In Brave, Chrome or Edge, enable **Watch opened Gmail messages** in the extension and grant Gmail and notification access. Agent007 checks the newest displayed message as you open it and shows a generic verdict. Message text and sender details stay out of the notification and session history.

Enable **Check links before opening and protect pages** for cross-site links clicked on regular browser pages. A suspicious destination opens Agent007’s review page before the destination loads. Active signed threat matches are blocked without a continue button. The click check covers regular HTTP and HTTPS links and the supported Google link wrapper. Address-bar protection for unsigned destinations uses the `agent007` command.

For a phone-free desktop demonstration, run `npm run demo:inbound`, or pass `--inbound-demo` to the packaged launcher. This opens **Demo Messenger** and its simulated email inbox beside the Agent007 companion. Use a **Deliver** button to simulate a sender. Agent007 checks each arrival automatically, updates its companion notice, and sends a system notification when supported. The demo uses local fixtures and no account.

On the automatic monitoring branch, open the extension and enable **Watch Outlook inbox previews** or **Watch Google Messages inbox previews**. Grant access to that service and browser notifications. Keep the signed-in Outlook inbox or paired Google Messages tab open, including in the background. Agent007 samples recognized unread preview rows about every 30 seconds. The first scan establishes a baseline. New or changed previews produce a notification without opening the message. Notifications contain a generic verdict. Outlook support includes the English Outlook.com inbox layout in Chrome, including an empty inbox. Keep the inbox view open so its current message list remains available.

In the Chrome address bar, type `agent007`, press **Tab**, then enter an HTTP or HTTPS address. With sufficient evidence and no clear indicators, it opens directly. Suspicious or inconclusive addresses show a review page before navigation. Active signed matches have no continue button. Ordinary Chrome navigation still uses the extension's signed blocking rules and page warnings.

### Current page and chat alerts

On Linux with the packaged app and the [native host registered](#browser-to-desktop-model), turn on **Connect desktop companion** in the Chrome or Edge extension. **Current browser page** in the raccoon's panel checks the active browser tab when the extension has access to that site. Mail and chat tabs use only their URL for this manual page check. Use the browser's manual mail controls for a specific email.

If the browser switches tabs or reloads an inspected page during a check, the companion asks you to check again. The browser compares the inspected document with the active document before sending the result. [Chrome script injection results](https://developer.chrome.com/docs/extensions/reference/api/scripting#type-InjectionResult)

**Check this page** and **Scan this email** also ask you to retry if the active browser document changed during the check.

Enable **Watch visible WhatsApp and Messages chats** separately to check rendered messages in the visible active WhatsApp Web or Google Messages for Web tab. Agent007 samples up to four on-screen message elements about every 3.5 seconds and rechecks them when signed URL rules change or expire. Scroll a clipped link fully into view to include it in the scan. It shows recent results in the raccoon's panel and lights the amber dot for alerts. Use **Try experimental website and chat alerts** to also see suspicious chat alerts during the pilot. Pausing chat watch or disconnecting the browser clears its chat alert. The browser sends the desktop a verdict and a fixed explanation. Message text, sender metadata and chat link URLs stay in the extension. Automatic layout support may vary as those services change.

The next chat check clears the companion notice if the source message is no longer visible or the active tab has changed to an unsupported page. If several visible messages are eligible, the companion shows the strongest finding.

Plain URLs split across adjacent inline elements are checked as one destination. A partial URL cut off by the chat capture limit cannot become a verified match.

### Visible desktop messages on Linux and Windows

On Windows, install Tesseract with English language data (`winget install --id UB-Mannheim.TesseractOCR --exact`). Agent007 detects standard Tesseract-OCR installations and absolute directories on PATH. For a custom installation, set `AGENT007_TESSERACT_PATH` to the full path of `tesseract.exe` before starting Agent007. OCR runs locally without opening a console window. Choose a single app window and keep its text visible; minimized or protected windows may not provide readable frames.

With Tesseract and its English language data installed, use **Watch an app window**, select a window, then choose **Start**. Install the Kannada or Hindi Tesseract language data to make **Kannada + English** or **Hindi + English** available in **Text language**. Both options retain English recognition for mixed-script messages and links. Agent007 extracts visible text locally, keeps frames in memory, and rechecks the active signed rules on subsequent frames. The green indicator shows when capture is enabled. **Stop window checks** ends capture and clears its alert. Small text and URLs can be misread. The browser integration reads rendered text directly when a supported web chat is available. [Tesseract language data](https://tesseract-ocr.github.io/tessdoc/Data-Files.html)

On Linux, select the Discord desktop window to check the open conversation. The first readable frame establishes a baseline. If newly visible text contains a possible scam signal, Agent007 can show a desktop notification without exposing the text. Keep the conversation visible in the selected window. Discord inbox events and messages in unopened conversations are outside the scope of window capture.

Try dropping a courier link, checking a pasted request to change payment details, or inspecting a sign-in page before entering information. A result without clear indicators gives you the available evidence and a verification step.

The desktop applies one signed policy update at a time and checks the active policy again before opening a confirmed URL. A newer policy can block a destination while the optional reputation lookup is in progress.

Editing the input, starting another scan, or closing the full scanner invalidates its pending open confirmation. The desktop checks that confirmation again before handing a URL to the browser.

The generic **Message** input and browser text selections use the same rule-based checks for credential requests, family contact changes, delivery problems and similar message cues. **Ask Agent007** checks a highlighted URL as a destination when it can confirm the complete selection in the page. It can still check the wording when the browser supplies only the selected text. Right-click a clickable link to check its actual destination. The experimental text classifier runs when you choose **SMS**.

Exact URL verification uses the destination as supplied. In prose, punctuation attached to a URL is kept because it can be part of the address. Use **Ask Agent007** on the link itself when sentence punctuation makes its end unclear. [URI delimiters and punctuation](https://www.rfc-editor.org/rfc/rfc3986.html#appendix-C)

The text scanner accepts up to 16,384 UTF-16 code units. If a paste or drop exceeds the limit, Agent007 asks for a shorter excerpt before returning a verdict.

For Chrome or Edge, run `npm run build`, enable developer mode in the browser’s extensions manager and load `dist/extension` unpacked. Use **Ask Agent007** from the context menu, or open the toolbar popup to check the current page or email. **Scan this email** reads one visible message when it can identify it. For a conversation with multiple messages, highlight the text you want to scan within one message. You can also export the original email for the desktop. Browser background protection is opt-in and applies verified navigation rules and verified sensitive-form alerts. **Try experimental website and chat alerts** is off by default while those detectors are being evaluated. It adds dismissible advisory warnings for suspicious sensitive forms and chat messages in the enabled browser surfaces. Manual Ask continues to show suspicious findings. The browser deduplicates repeat page advisories for 15 minutes during a session.

An optional **Explain via local Ollama** checkbox sends evidence codes and coverage to Qwen3 on localhost. The model can ask once to review up to two findings already in the scan. The app checks that they belong to the named detector and sends only coded findings and fixed explanations. The detector displays its result immediately. The optional review uses schema-constrained responses and one 24-second deadline across both calls. Late reviews cannot replace a newer result, and the detector’s verdict and approved action stay in force. [Ollama tool calling](https://docs.ollama.com/capabilities/tool-calling) · [Structured outputs](https://docs.ollama.com/capabilities/structured-outputs)

When an operator configures `AGENT007_CLOUD_ENDPOINT`, the desktop scanner shows the HTTPS destination and exact coded payload before asking for consent. **Keep local result** dismisses the offer and discards its consent token. A new scan invalidates unsent tokens from earlier scans. The Linux packaged test exercises the flow against a controlled HTTPS endpoint.

When a webmail layout is recognized, **Scan this email** scopes highlighted links to the selected message and checks their actual destinations. The original `.eml` path reads sender and Reply-To from parsed addresses. Multiple addresses or duplicate headers can leave sender or reply evidence unavailable. Mail authentication requires trusted receiver evidence.

When the sender name claims a configured organization and the mailbox domain disagrees, Agent007 can use that discrepancy alongside a sensitive request as an advisory reason. This check uses the sender fields available in an original email or a recognized webmail header. [Gmail guidance on forged sender names](https://support.google.com/mail/answer/50200)

For plain URLs displayed inside a webmail message, adjacent inline text is checked together. Separate paragraphs and rendered line breaks remain destination boundaries. Highlight the entire plain-text URL to include it in an exact destination check. Clickable links use their actual destinations.

For an original email with HTML and plain-text alternatives, Agent007 reads wording and destinations from the HTML alternative together. The HTML is parsed locally without loading remote content. A message supplied only as plain text is scanned as text. When webmail or original-email intake reaches its destination limits, the coverage panel reports incomplete destination checks.

Original `.eml` imports can inspect up to four eligible non-interlaced PNG attachments for QR codes. In **Evidence and coverage**, the attachment QR check shows when content was unsupported, skipped, or unreadable. Decoded HTTP(S) destinations are checked before ordinary message links within the same eight-destination budget.

In the full desktop scanner and browser popup, choose **Report a false warning** or **Report a missed scam** when you know the outcome. **Local feedback counts** shows the totals by scan type. Each browser profile and the desktop keep their own counts. Reports contain only counters, and review teams can use voluntarily shared totals alongside a separately labeled evaluation set. Reporting leaves the signed policy in force.

The packaged Linux build can be started from `dist/packaged/Agent007-linux-x64/Agent007` after running `npm run package:desktop`. To assemble a signed, self-contained Linux x64 test archive with a matching browser and desktop policy key, run `npm run package:linux-pilot`. The default bundle includes a 24-hour signed demo snapshot and reports its one-time release-key fingerprint. Provide `AGENT007_POLICY_KEY` for an operator-controlled build and `AGENT007_RELEASE_SIGNING_KEY_FILE` for a persistent release signing key. See the [Linux pilot instructions](native/linux/PILOT.md) for verification, setup and removal.

On Ubuntu 24.04 with AppArmor user namespace restrictions, install the packaged desktop bundle in the root-owned `/opt/agent007/desktop` directory. The bundled AppArmor profile grants user namespace access to the executable at that path so Electron can start with its sandbox enabled. Run the following from the packaged bundle directory as a user with administrator access. [Ubuntu 24.04 release notes](https://documentation.ubuntu.com/release-notes/24.04/#unprivileged-user-namespace-restrictions)

```sh
sudo install -d -m 0755 -o root -g root /opt/agent007/desktop
sudo cp -R . /opt/agent007/desktop/
sudo chown -R root:root /opt/agent007/desktop
sudo chmod -R go-w /opt/agent007/desktop
sudo install -m 0644 agent007-desktop.apparmor /etc/apparmor.d/agent007-desktop
sudo apparmor_parser -r /etc/apparmor.d/agent007-desktop
/opt/agent007/desktop/Agent007
```

## Verified policy demo

```sh
npm run demo:policy
export AGENT007_POLICY_KEY="$(cat dist/demo/public-key.txt)"
npm run build
npm start
```

Use **Load signed policy** and choose `dist/demo/policy.json` in each client. The desktop reads the key at launch and re-verifies its saved signed snapshot on startup. The browser embeds the key at build time, so reload the unpacked extension after rebuilding. The test URL is `https://verify.example/secure`. The demo includes documentation-range native IPs and creates a new ephemeral signing key each time. Plan production key distribution separately.

Chromium redirects exact rule matches to a local Agent007 page. That page rechecks the signed policy and permission before showing a verified block. If a browser refresh was delayed past rule expiry, Agent007 removes the stale rule and offers a manual retry. The page uses a random session token linked to the installed signed rule. On browser startup, Agent007 restores session rules from the saved policy after verifying the signature, expiry and permission. Pausing protection also refreshes already open block pages. [Chrome request rules](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest) · [Chrome startup event](https://developer.chrome.com/docs/extensions/reference/api/runtime#event-onStartup) · [Chrome alarms](https://developer.chrome.com/docs/extensions/reference/api/alarms)

## Linux policy adapter

`dist/native/linux-filter.cjs` consumes signed, dedicated endpoint rules. `--preview POLICY` prints the transaction without changing the network. The privileged `--watch POLICY` mode requires a root-owned regular policy file, independently configured trust key, util-linux flock, nftables with JSON table listing and timeout sets, and a deployment-owned Node.js binary. It uses an isolated `inet agent007` table with renewable endpoint leases. A lock in the root-owned `/run/agent007` directory gives a single Agent007 operation ownership of that table in each network namespace. Stop the watchdog before using `--pause` to clear leftover rules. Keep the privileged binaries, policy path and trust configuration in an administrator-controlled directory. Keep using the same policy path for the deployment. The supervisor stores the last accepted version and payload digest in the adjacent `.accepted` file, which survives restarts. Publish any rollback as a new signed version.

Each Linux drop also has an absolute `meta time` cutoff, rounded down to a whole second. After sleep outlasts the current lease, traffic continues until the watchdog renews still-valid rules. The desktop treats an expired watchdog report as unavailable.

### Run the Linux filter as a systemd service

On a managed Linux test machine, use the unit shipped in `dist/native/agent007-nftables.service`. It expects Node.js at `/usr/bin/node` and the bundled watchdog at `/opt/agent007/native/linux-filter.cjs`. Install the files in administrator-owned directories and place your signed snapshot at `/etc/agent007/policy.json`. Set `AGENT007_POLICY_KEY` in the root-owned `/etc/agent007/watchdog.env` to the deployment public key. To see filter status in the desktop app, launch it with `AGENT007_NATIVE_STATUS_FILE=/run/agent007/status.json`.

Install the unit in `/etc/systemd/system` and run `sudo systemctl daemon-reload`. Start a controlled trial with `sudo systemctl start agent007-nftables.service` and read the watchdog output with `journalctl -u agent007-nftables.service`. Stop the trial with `sudo systemctl stop agent007-nftables.service`. The supervisor removes its nftables table on a graceful stop. Its short rule leases also protect against a stranded block after an abrupt stop. The unit definition is verified offline in CI. [systemd execution settings](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)

## Tests

```sh
npm run check
npx playwright install chromium
npm run smoke
node scripts/native-smoke.mjs
```

The desktop smoke needs a display, for example Xvfb on Linux. With an X11 window manager and Tesseract installed, set `AGENT007_TEST_WINDOW_OCR=1` to test capture, recognition, signed policy changes and stop. Also set `AGENT007_TEST_WINDOW_OCR_LANGUAGES=1` when the Kannada and Hindi language data and Noto fonts are installed. The native network smoke creates an isolated network namespace and uses OpenSSL for a temporary TLS test certificate. The browser smoke uses controlled webmail and chat layouts and tests the packaged Linux companion bridge, signed URL rules, privacy and pause. The dependency, type-check, build and unit jobs run on Linux, Windows and macOS.

On Linux with WireGuard tools and kernel support, run `node scripts/linux-routing-smoke.mjs` for the routing checks. This test creates two disposable network namespaces and verifies the local endpoint rule on a WireGuard connection, the separate relay path, and coexistence with another nftables rule.

## Pilot status

The desktop/browser app, signed fixture policy and Linux adapter support controlled pilot development. [Fresh Ubuntu VM results](research/linux-install-validation.md) cover the desktop sandbox and service lifecycle. Live threat intelligence and cloud deployments, calibrated multilingual accuracy, and a current real-world evaluation corpus require pilot configuration and validation. Real Gmail and Outlook layouts should be checked with consenting test accounts. The application never fetches arbitrary destinations to score a selected URL.

### Windows and macOS adapter source

- Windows uses the MSVC-built `native/windows/wfp.cpp` helper with WFP ALE filters in a dynamic session. Build it as `dist/native/agent007-wfp.exe`. An administrator can run `node dist/native/windows-filter.cjs SIGNED_POLICY` from a secured install directory after configuring the trusted key. Keep the policy and its adjacent `.accepted` checkpoint in the same administrator-writable directory. The checkpoint records the highest accepted signed version and payload digest across restarts. The supervisor publishes status and sends leased IP endpoints through the inherited pipe after the helper acquires the WFP sublayer. Stopping the supervisor closes the WFP session. Validate on an approved clean Windows machine before distribution.
- macOS includes a Swift Network Extension provider and a separate manager for system approval, signed policy import and pause. `node native/macos/package.mjs` requires a macOS build machine, a Developer ID application signing identity, a Team ID, a bundle ID, matching app-group and content-filter entitlements in provisioning profiles for both bundles, and the Ed25519 public key. Use the variables listed in the packaging script. Notarize and deploy on a clean test Mac, then verify system approval, expiry and pause. The macOS CI job compiles both components and exercises signed policy validation and the provider's exact address decisions with controlled IPv4 and IPv6 fixtures. The Windows job runs an isolated loopback enforcement check.

After upgrading the macOS manager and provider, reimport the current or a newer signed policy to initialize the shared version checkpoint. The provider allows traffic when the installed policy and checkpoint are missing, invalid, or disagree. Retrying the accepted signed policy repairs an interrupted install. Protect both files in the application group.

### Optional cloud explanations

A deployment can configure `AGENT007_CLOUD_ENDPOINT` to a trusted HTTPS service accepting a JSON packet of verdict, coverage, coded observations and approved action. It must return `{ "evidenceIds": ["E1"], "action": "verify_independently" }` using the appropriate reviewed action. The desktop shows the endpoint origin and exact coded payload before offering a single-use send button. The default is local. The service receives neither original content nor destination URLs. Configure the browser and native blocking paths independently.

### Optional desktop reputation sidecar

The desktop can use Google's [open-source Web Risk Update client](https://github.com/google/webrisk) when you run the trusted `wrserver` on loopback. Set `AGENT007_WEB_RISK_PORT` to its loopback port. Keep the provider key in the sidecar deployment. The app sends a URL only to the local service, and the sidecar performs its documented hash-prefix and confirmation process. When a reply includes an expiry, Agent007 requires the match to be current at the decision. The reference sidecar omits the expiry, and its reply is used for the individual request. This adapter has fixture contract tests. A live check requires your Web Risk account and an explicitly configured local sidecar. Browser and native enforcement continue using their own signed rule scope. [Web Risk response fields](https://cloud.google.com/web-risk/docs/reference/rest/v1/uris/search)

## Research and measurement

`npm run train:sms` regenerates the word/character TF-IDF logistic model from the small synthetic training corpus. The model provides supporting evidence. Replace the corpus with permitted, representative labeled data before using any release-quality threshold.

`npm run --silent evaluate` scores the separate synthetic holdout fixtures and emits JSON with reputation-only and rules-only baselines, an SMS text-only baseline, fused results, cohort counts, Wilson intervals and latency. Provide a compatible JSONL file after `--` to evaluate a permitted corpus. The script rejects repeated IDs and campaigns shared across development and holdout. It also rejects identical SMS templates across splits after normalizing text, URLs and digits, even when campaign IDs differ. `--ollama` reports how many cases sent evidence, how many returned valid explanations, and latency for all attempts and successful attempts. Results are broken down by scan type. Set `AGENT007_OLLAMA_PORT` to target a separate localhost instance. See the bundled fixture fields for the input format. Synthetic fixture results exercise the pipeline and do not estimate real-world recall.

An evaluation row can include `explanationReasons` with up to two groups of acceptable evidence codes. The card must show at least one code from each group to meet that annotation. With `--ollama`, the evaluator compares the deterministic card and the card shown after the model attempt. It counts gains, regressions and cases in which the detector supplied the required evidence. Timeouts and invalid replies use the same fallback as the app. The card keeps the exact match visible for a verified threat.

To measure scan latency from the button to the result, run `node scripts/benchmark-pilot.mjs /path/to/verified-demo-archive.tar.zst 50`. To compare idle desktop and browser resource use, run `node scripts/benchmark-idle.mjs /path/to/verified-demo-archive.tar.zst 45`. Both require Playwright Chromium and a Linux X11 display or Xvfb session, and use temporary browser profiles and controlled fixtures. See the [Linux performance results](research/linux-pilot-latency.md).

See the [public SMS audit](research/sms-public-audit.md) for the measured coverage gap on published message corpora. The [candidate comparison](research/sms-candidate-experiment.md) records why the alternative model remains experimental.
The [Portuguese transfer audit](research/sms-portuguese-transfer.md) reports results on a separate mobile-money benchmark.
The [Kannada stress test](research/sms-kannada-stress.md) reports the results of the local-language credential and account-link checks.
The [Spanish email audit](research/email-spanish-audit.md) compares the email detector with a fitted local-language candidate on a later SpaPhish holdout.

The evaluation's `quality` section reports the legitimate warning rate and the paired recall difference on unlisted fraud for each scan type. The holdout summary describes the strongest baseline on that sample. The `frozenComparison` chooses the strongest eligible baseline using only `development` rows, then checks the holdout's false-warning upper bound against 1% and the paired recall-lift lower bound against 10 percentage points. The holdout baseline must also meet the observed warning budget. A holdout-only corpus cannot supply this comparison. The intervals assume independent records. For release validation, keep the detector revision and development data fixed and use a representative holdout separated by time and campaign.

Website checks use the active page and visible sensitive form destinations, including submit buttons that override the form action. A configured delegated route is scoped to the exact page and action and still goes through the normal signed reputation check. The delegated route in the pilot registry uses fictitious demo domains. SBI's official banking domains include the documented migration domains. [SBI internet banking](https://sbi.bank.in/web/personal-banking/digital/internet-banking) · [SBI security booklet](https://sbi.bank.in/documents/16012/1557541/SBI_INFO_SEC_BOOKLET_V11%2B-%2BEnglish.pdf/56639b39-ea7e-81f4-8957-f388982be13d)

When browser Background protection is enabled, supported pages are rechecked after sensitive forms are added, removed, or changed. The observer batches form changes and never reads field values. Removing the form clears its background alert. Signed navigation rules still enforce only their exact approved matches. [Chrome isolated-world scripting](https://developer.chrome.com/docs/extensions/reference/api/scripting)

An open form also rechecks when any of its current signed matches expires. Its verified banner is withdrawn at the recheck deadline, and a new result requires current evidence. The browser omits expired saved results from its popup even if a background tab's timers were delayed.

The website scanner recognizes payment and credential autofill tokens inside grouped fields. The card marks page evidence unavailable if a visible embedded frame or a form or text limit leaves part of the page unchecked. The checker only uses complete URLs for exact reputation matching. [HTML form and autofill rules](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html)

Dialog-only submissions do not contribute a network destination. If a submit button overrides the dialog method with a network method, Agent007 checks the action for that button. [HTML form submission methods](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#form-submission-attributes)

Agent007 uses GET form actions for domain and transport evidence. The browser builds the final query from form data, so the scan leaves exact GET destination verification unavailable without reading inputs. The page URL and declared POST actions still support exact matching. If the browser later navigates to a signed URL, the separate navigation rule applies. [HTML form submission algorithm](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#form-submission-algorithm)

The [weighted URL audit](research/url-weighted-audit.md) compares separately fitted Kaggle PhiUSIIL and PhreshPhish models on domain-separated and external samples. The fitted candidate is available for research comparisons.

### Desktop bundle

Run `npm run package:desktop` on the target OS to generate a standalone desktop bundle under `dist/packaged`. Platform-native protection is installed separately. These bundles are built for pilot development. Use your platform signing and distribution process for a production release.

The browser smoke test defaults to Playwright Chromium. To exercise an installed browser that supports the DevTools extension API, set `AGENT007_BROWSER_EXECUTABLE` to its absolute executable path and run `npm run smoke -- --browser-only`. The test enables extension debugging in a temporary profile, loads its own extension copy and serves controlled site fixtures. [DevTools Extensions API](https://chromedevtools.github.io/devtools-protocol/tot/Extensions/)

### Browser to desktop model

The native host connects the Linux companion to Chrome or Edge and can provide optional local Ollama explanations. After loading the unpacked extension, copy its ID from the browser's extensions manager. On Linux, pass the browser's absolute user data directory to register one extension ID in that browser. In `chrome://version`, a profile path ending in `/Default` or `/Profile 1` is inside the user data directory. The helper preserves a different existing registration for review. [Chrome native host locations](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging#native-messaging-host-location)

```sh
node scripts/native-host-manifest.mjs EXTENSION_ID /absolute/path/to/Agent007 \
  --linux-profile /absolute/path/to/browser-user-data
```

Open the packaged app under the same desktop user and configuration directory as the browser's native host, then enable **Connect desktop companion** in the extension. For a local explanation, choose **Explain with desktop model** after a scan. The browser sends coded findings and keeps the detector's verdict. Omit `--linux-profile` to print the JSON for manual installation. Windows uses the browser's native-messaging HKCU registry key pointing to the JSON. Build `native/windows/model-host.cpp` with MSVC as `agent007-model-host.exe`, place it beside the trusted `node.exe` and bundled `dist/native/model-host.cjs`, and point the manifest at `agent007-model-host.exe` on Windows.

### Test on a Mac

From a copy of this repository on the Mac, use Node.js 24 and run:

```sh
npm ci
npm run check
npm run smoke -- --desktop-only
npm run package:desktop
```

This tests the actual desktop app, saved signed-policy reload, the **Check and open** result, and the native model-message protocol against a local fixture. The resulting test bundle is under `dist/packaged`.

Live system filtering is a separate check. Build the Network Manager on the Mac using the signed profiles for the manager and its content-filter extension:

```sh
npm run demo:policy
export AGENT007_POLICY_KEY="$(cat dist/demo/public-key.txt)"
node native/macos/package.mjs
```

For the last command, configure `AGENT007_MAC_SIGN_IDENTITY`, `AGENT007_MAC_TEAM_ID`, `AGENT007_MAC_BUNDLE_ID`, `AGENT007_MAC_APP_PROFILE`, and `AGENT007_MAC_PROVIDER_PROFILE` for the authorized Apple developer team. Install the resulting manager app in Applications, launch it, choose **Load signed policy**, and follow the system approval prompt. The demo policy verifies the workflow with documentation-range endpoints. To confirm actual traffic blocking, repeat with a signed rule for an independently reachable, dedicated endpoint owned by the test team, and verify another reachable endpoint still works. Check that pause restores the fixture connection and that an expired rule no longer blocks. [Apple system extensions](https://developer.apple.com/system-extensions/) · [Apple Network Extension deployment](https://developer.apple.com/documentation/technotes/tn3134-network-extension-provider-deployment)

### Prepare a signed policy for a controlled endpoint

The team member who owns the signing key uses `npm run --silent sign:policy -- POLICY_JSON PRIVATE_KEY_PEM NEW_OUTPUT_JSON`. The new output is the signed policy. Standard output contains the public key for `AGENT007_POLICY_KEY`. Keep the private key in the operator's control and provide the tester with the public key and signed policy.

The input fields are `version`, `expiresAt`, and `rules`. Use a positive integer version that increases with each policy change and use Unix milliseconds for snapshot and rule expiry. A rule has `kind` (`ip` or `url`), `target` (an individual IPv4/IPv6 address or a canonical HTTP(S) URL), `expiresAt`, and `source` describing provenance. For the Mac blocking check, use an IP rule for a reachable test endpoint dedicated to the team. A short expiry allows you to verify both blocking and expiry without changing production traffic.

### Show OS protection status on the desktop

On Linux or Windows, set `AGENT007_NATIVE_STATUS_FILE` to the same absolute file path for the privileged supervisor and the desktop app. Use a directory the administrator controls. The desktop only needs read access. The tray and Protection settings show whether the supervisor recently applied endpoint rules, is ready with no rules, reported a problem, or paused. An expired report appears as unavailable. On macOS, check filter status through the signed Network Manager and System Settings.
