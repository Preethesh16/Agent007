# Linux local model validation

25 November 2026. Tested on an Intel i5-1240P with CPU inference, Ollama 0.40.17 and Qwen3 4B at digest `359d7dd4bcdab3d86b87d73ac27966f4dbb9f5efdfcc75d34a8764a09474fae7`. The server listened on loopback and cloud features were disabled. [Structured outputs](https://docs.ollama.com/capabilities/structured-outputs)

| Check | Observed result |
| --- | --- |
| Previous four-second free-form request | Four evidence-bearing probes timed out. One other URL probe had no evidence and skipped the model. |
| Schema-constrained synthetic holdout | 13 of 13 attempts returned a valid explanation. Five cases had no findings to send. Valid explanations included email 3/3, SMS 3/3, URL 3/3 and website 4/4. The slowest attempt was 11.19 seconds. |
| Controlled two-round payment review | A probe explicitly requested the payment detector review. The live model requested an existing finding, received its fixed interpretation and returned the approved action in 3.95 seconds on the warmed retry. An earlier attempt reached the 15-second deadline, so the shared local deadline is 24 seconds. |
| Packaged Linux desktop | The payment warning appeared in 80 ms. The live review completed 2.41 seconds after the scan began, and the payment verification advice was preserved. |

The optional model selects existing facts. These measurements describe local explanation availability on one Linux host. The deterministic detectors still produce the verdict and action before the model responds.

To repeat with an available local Ollama instance, pull `qwen3:4b` and run `npm run --silent evaluate -- --ollama`. Set `AGENT007_OLLAMA_PORT` when using an alternate loopback port. The evaluator publishes aggregate timings and counts.

## Highlight quality on annotated examples

26 November 2026. A loopback run used Ollama 0.40.18, the same Qwen3 4B model ID, CPU inference and a 4,096-token context. The evaluator attempted 13 of the 18 synthetic cases. All 13 replies passed validation. The end-to-end explanation p95 was 12.51 seconds, which includes the first cold attempt.

Nine warning examples had reviewer-annotated reasons. One displayed reason had to match each listed group of acceptable evidence codes. The local detector supplied the required evidence in all nine cases. The evaluator used the same ranking and verified-match rule as the result card.

| Surface | Annotated warnings | Requirement met by default card | Requirement met after model review |
| --- | ---: | ---: | ---: |
| Email | 2 | 1 | 1 |
| SMS | 3 | 3 | 2 |
| URL | 2 | 2 | 2 |
| Website | 2 | 1 | 1 |
| Total | 9 | 7 | 6 |

The review improved zero annotated cases and regressed one SMS case. All 13 replies were structurally valid, so schema validity alone did not establish explanation quality. Keep model reviews opt-in. This small fixture set measures evidence selection on known examples. It cannot establish live pilot usefulness or a change in detection accuracy.
