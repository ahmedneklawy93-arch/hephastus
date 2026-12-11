// All settings come from environment variables, so no secret is ever stored in the code.

// The Claude API key is optional: without it the chat is switched off, but the
// free Falcon Enterprise app at /falcon/ still works.
const REQUIRED = ["APP_PASSWORD", "SESSION_SECRET"];

export function loadConfig(env = process.env) {
  const missing = REQUIRED.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(`Missing required settings: ${missing.join(", ")}`);
  }
  return {
    port: Number(env.PORT || 3000),
    chatEnabled: Boolean(env.ANTHROPIC_API_KEY),
    model: env.MODEL || "claude-opus-5-5",
    effort: env.EFFORT || "medium",
    historyLimit: Number(env.HISTORY_LIMIT || 40),
    password: env.APP_PASSWORD,
    sessionSecret: env.SESSION_SECRET,
    upstash: env.UPSTASH_REDIS_REST_URL
      ? { url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN }
      : null,
    dataDir: env.DATA_DIR || "./data",
    // The Falcon app's "Ask" and "read this sheet" use the paid Claude API, so they stay off unless switched on.
    falconAi: env.FALCON_AI === "on" && Boolean(env.ANTHROPIC_API_KEY),
  };
}
