# Linux pilot performance

Measured the signed Linux x64 build at revision `28cd2bb` on 25 November 2026. The host used an Intel Core i5-1240P, Linux `7.2.14-arch1-1`, Xvfb with Openbox, Electron `45.5.0`, and Playwright Chromium `159.0.8154.6`.

The benchmark measured the interval in the renderer from the scan button click to the verdict update and end of its busy state. It includes UI processing, desktop or extension messages, the detector and, where applicable, MIME decoding or browser evidence capture. It excludes browser launch, navigation, file selection, screen paint, and test driver round trips. The first result in each row is the first scan of that fixture after opening the app or tab. The percentiles use the next 50 scans per fixture, using nearest rank.

| Controlled workload | First scan | Median | p95 | Pilot target |
| --- | ---: | ---: | ---: | ---: |
| Desktop URL | 4.6 ms | 0.8 ms | 1.3 ms | 300 ms |
| Browser URL | 4.5 ms | 1.9 ms | 2.5 ms | 300 ms |
| Desktop SMS | 2.7 ms | 0.8 ms | 1.0 ms | 1,000 ms |
| Desktop SMS at the 16 Ki-character limit | 3.9 ms | 3.9 ms | 5.0 ms | 1,000 ms |
| Desktop `.eml` with a PNG QR code | 23.2 ms | 5.3 ms | 8.2 ms | 1,000 ms |
| Desktop `.eml` with four 999 × 999 PNG QR images | 218.3 ms | 205.5 ms | 225.1 ms | 1,000 ms |
| Browser website | 7.8 ms | 3.7 ms | 4.2 ms | 1,000 ms |
| Browser website exceeding the text projection limit | 5.4 ms | 4.1 ms | 4.8 ms | 1,000 ms |
| Browser Gmail fixture | 5.2 ms | 3.6 ms | 4.1 ms | 1,000 ms |
| Browser Outlook fixture | 4.8 ms | 3.7 ms | 4.5 ms | 1,000 ms |

All ten fixture workloads were within the target on this host. The four-image scan took the most time, with a maximum of 249.3 ms across 50 measured repeats. Signed local reputation was available. Optional model explanations and external reputation lookups were disabled. Live mailbox layouts, Windows and macOS scan latency, and cloud latency still need separate measurements. The prior [local Ollama check](local-ollama-linux.md) records timings for the optional model after the initial verdict.

Run the benchmark with an unexpired, verified demo archive, Playwright Chromium, and an X11 or Xvfb session.

```sh
node scripts/benchmark-pilot.mjs /path/to/demo-archive.tar.zst 50
npm run --silent evaluate | jq '.concerns.localBySurface'
```

The first command measures the packaged flows and asserts the expected verdict for each scan. The second reports pre-explanation detector timing per surface on the evaluator's separate synthetic holdout. CI runs a three-sample check of the benchmark flow. Its timings are diagnostic because runner load varies.

## Idle resources

The idle benchmark samples Linux CPU counters for the processes reported by Electron or Chromium every five seconds and reads proportional resident memory (PSS) once at the end. It can miss processes that start and exit between samples. A Chromium baseline and a profile with one signed Background rule each keep one controlled page open. The browser HTTP count covers requests reported by Playwright for pages and service workers, excluding the initial page load. The desktop sample runs with the companion collapsed. This setup leaves OCR, chat monitoring, optional models, and the privileged network filter out of the idle measurement. [Linux procfs counters](https://docs.kernel.org/filesystems/proc.html) · [Playwright service-worker requests](https://playwright.dev/docs/service-workers)

The same signed build and Linux host ran one 45-second sample per configuration.

| Configuration | CPU time | Average share of one core | PSS at end | PSS process coverage | Browser HTTP requests observed |
| --- | ---: | ---: | ---: | ---: | ---: |
| Desktop companion collapsed | 0.04 s | 0.09% | 200.3 MiB | 4/4 | — |
| Chromium baseline | 0.09 s | 0.20% | 173.6 MiB | 7/7 | 0 |
| Chromium with Background protection | 0.10 s | 0.22% | 211.4 MiB | 8/8 | 0 |

The protected browser showed about 37.7 MiB more proportional resident memory than the baseline, and its policy-refresh alarm advanced during the sample. The 0.01-second CPU difference is one Linux accounting tick on this host. A longer repeated comparison is needed to estimate that difference reliably. Per-process desktop network traffic and idle resource use on Windows and macOS remain open.

```sh
node scripts/benchmark-idle.mjs /path/to/demo-archive.tar.zst 45
```

CI also exercises the sampler with short windows to validate the benchmark path.
