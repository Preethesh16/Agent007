# Agent007

Agent007 is an on-demand fraud checker. Paste a message or link, or attach a website screenshot, then press **Check**. It does not watch your screen or scan in the background. The result card shows only a verdict, what to do now, and the tool used.

## How it works

```text
Paste or attach → Qwen chooses a tool → specialist checks the input → Qwen decides → short result
```

The manual Check path keeps Qwen3 4B Instruct as the decision maker. It chooses one specialist, reads that model's evidence, and returns **This looks suspicious**, **No obvious scam signs**, or **Could not check this**. A model estimate is never presented as a verified threat. Pasted content and screenshot text are treated as data, not instructions.

| Input | Local specialist | What it checks |
| --- | --- | --- |
| SMS | [SMS-Shield](https://huggingface.co/ganmoor-ai-labs/sms-shield) | Message wording; English, Hindi, and Hinglish scope |
| Email | [Project-Bastion](https://huggingface.co/Project-Bastion/phishing-email-classifier) | English subject and body, up to 256 tokens |
| Bare URL | [PhishScout v2](https://huggingface.co/saidutta69/PhishScout-v2) | URL structure; does not open the page |
| Explicit website check | [Wegis](https://huggingface.co/bnbong/wegis-model) | URL and visible text from a bounded HTML snapshot |
| Attached website screenshot | [Qwen3-VL 2B Instruct](https://ollama.com/library/qwen3-vl:2b-instruct) | Visible page clues in a PNG or JPEG, up to 4 MiB |

A bare URL uses the URL tool. To check page content, paste `Check this website: https://example.org`. To check a screenshot, click **Add screenshot** or paste an image from the clipboard; including the website URL in the text box gives the vision tool more context. The screenshot check cannot establish who owns the website.

The orchestration lives in `src/core/agent.ts`, tool routing in `src/core/tools.ts`, the model adapters in `src/core/specialists.ts` and `scripts/specialist-service.py`, and the desktop companion in `src/desktop/companion-view.ts`.

The [draw.io diagram](docs/Agent007-flow-and-architecture.drawio) has user flow, data flow, and system architecture pages.

## Run on a Mac

Use Node.js 22.12 or newer and Python 3. On this Apple Silicon demo Mac, `work/native-ollama/ollama` and the model files in `work/native-ollama-models/` are already installed locally. `npm start` launches native Ollama, the specialist bridge, and the desktop app together.

For a fresh checkout, [install Ollama for macOS](https://ollama.com/download) and pull the three Ollama models:

```sh
ollama pull qwen3:4b-instruct
ollama pull hf.co/ganmoor-ai-labs/sms-shield:Q4_K_M
ollama pull qwen3-vl:2b-instruct
```

Then install the app and the email, URL, language, and website model assets:

```sh
npm ci
npm run setup:specialists
npm run setup:website-model
npm run check
npm start
```

If you installed Ollama outside the repository, start its local server before `npm start`. All pasted text and screenshot data go to local services after **Check** is pressed. The model weights and public test datasets live in ignored `work/` paths and are not committed to Git.

The character can be dragged around the screen. Click it to show or hide the panel. The tray icon or `Cmd+Shift+7` reopens it. The browser extension in `dist/extension` also supports manual pasted checks; load it as an unpacked Chrome or Edge extension after `npm run build`. Screenshot attachment is currently in the desktop companion.

## Test

```sh
npm run check
npm run smoke -- --desktop-only
AGENT007_BROWSER_EXECUTABLE='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' npm run smoke -- --browser-only
npx tsx scripts/evaluate-agent-model-suite.ts --selection=research/final-test-selection.json
```

The final evaluation requires the public source datasets and selected JSONL described in [`research/specialist-model-results.md`](research/specialist-model-results.md). Its predeclared case IDs are in [`research/final-test-selection.json`](research/final-test-selection.json). Source labels are never sent to Qwen. The balanced test set is an integration check, not a production accuracy estimate.

In the final 40-case local run, the verdict matched the source label for 10/10 SMS, 8/10 emails, 9/10 URLs, and 7/10 websites. Qwen chose the wrong specialist for four cases. Four synthetic website screenshots received the expected verdicts (4/4). The case-level results, timings, and limits are in [`research/final-validation.md`](research/final-validation.md). Review the routing mistakes and false alarms before treating this build as ready for general use.

For manual checks, use the [32 cases that passed with the intended tool](research/Agent007-passing-copy-paste-tests.md) and the [four passing screenshot fixtures](research/Agent007-passing-screenshots.zip).

## Limits

A benign verdict means no obvious scam signs were found in the available evidence; it does not prove the content is safe. The URL tool sees only the URL string. Wegis uses English page text and has produced false alarms on legitimate pages. A screenshot can show misleading wording but cannot authenticate a domain or reveal content hidden outside the image. If a model is missing, times out, or cannot inspect an input, Agent007 returns **Could not check this** instead of guessing.

Windows and Linux model runtimes and packaged builds need testing on those systems. No automatic blocking is based on these model verdicts.
