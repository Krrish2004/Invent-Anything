# Tool Creator agent example

A configured tool agent reads one UTF-8 JSON request from stdin and returns one JSON value on stdout. IA uses the caller's workspace as the working directory and inherits the local process environment for the configured command. Requests and each output stream have a 1 MiB limit. Use stderr for diagnostics.

To use the local Codex adapter, set the agent's `command` and `timeout_ms` to values like these.

```json
{
  "command": ["node", "/absolute/path/to/IA/examples/tool-agent-codex.mjs"],
  "timeout_ms": 600000
}
```

The adapter expects the `codex` executable on PATH and an authenticated CLI account with access to the configured models. It starts a read-only, ephemeral run and collects the final message using `--output-last-message`. It uses GPT-6.3 Astra for research and design, and GPT-6.2 Sol for implementation. Both run at Medium with a 400,000-token auto-compaction threshold. The adapter asks Codex to return implementation source in JSON for IA to review.

The command-line flags were checked against Codex CLI 0.180.0. A live Codex model was not called during verification.
