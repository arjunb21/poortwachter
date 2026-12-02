import type { ProviderConfig } from "../config.ts";
import { AnthropicProvider } from "./anthropic.ts";
import { OllamaProvider } from "./ollama.ts";
import { OpenAIProvider } from "./openai.ts";
import type { Provider } from "./types.ts";

export function createProvider(name: string, config: ProviderConfig): Provider {
  switch (config.type) {
    case "ollama":
      return new OllamaProvider(name, config);
    case "openai":
      return new OpenAIProvider(name, config);
    case "anthropic":
      return new AnthropicProvider(name, config);
  }
}
