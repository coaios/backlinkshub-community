export type ClientClass = "ai_agent" | "automation" | "browser" | "unknown";

const AI_AGENT = /GPTBot|ChatGPT-User|OAI-SearchBot|ClaudeBot|Claude-User|Claude-SearchBot|anthropic-ai|PerplexityBot|Perplexity-User|CCBot|Bytespider|Amazonbot|Applebot-Extended|meta-externalagent|cohere-ai|MistralAI-User|DuckAssistBot|YouBot/i;
const AUTOMATION = /bot|crawler|spider|curl|wget|python|node|go-http-client|axios|okhttp|java|httpie|scrapy|headless|puppeteer|playwright|selenium/i;

export function classifyClient(userAgent: string | undefined): ClientClass {
  if (!userAgent) return "unknown";
  if (AI_AGENT.test(userAgent)) return "ai_agent";
  if (AUTOMATION.test(userAgent)) return "automation";
  if (/Mozilla\//.test(userAgent)) return "browser";
  return "unknown";
}
