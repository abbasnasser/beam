/**
 * DeepSeek chat-completions adapter for attendance analysis. Server-only by use:
 * the API key is passed in by the caller and never logged or returned.
 *
 * Docs: POST {baseUrl}/chat/completions, Bearer auth, model "deepseek-flash",
 * response_format {"type":"json_object"}, images as image_url parts (base64 data URLs).
 */

export interface ImageInput {
  mimeType: "image/jpeg" | "image/png";
  base64: string;
}

export interface CompletionInput {
  system: string;
  user: string;
  image?: ImageInput;
}

export interface CompletionResult {
  content: string;
  finishReason: string | null;
  model: string;
  promptTokens: number | null;
  completionTokens: number | null;
}

export class AiProviderError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status: number | null,
  ) {
    super(message);
    this.name = "AiProviderError";
  }
}

export interface AttendanceAIProvider {
  readonly name: string;
  readonly model: string;
  complete(input: CompletionInput): Promise<CompletionResult>;
}

export function createDeepSeekProvider(options: {
  apiKey: string;
  baseUrl: string;
  model: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): AttendanceAIProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 90_000;
  const url = `${options.baseUrl.replace(/\/+$/, "")}/chat/completions`;

  return {
    name: "deepseek",
    model: options.model,
    async complete(input) {
      const userContent = input.image
        ? [
            { type: "text", text: input.user },
            {
              type: "image_url",
              image_url: { url: `data:${input.image.mimeType};base64,${input.image.base64}` },
            },
          ]
        : input.user;
      const body = {
        model: options.model,
        messages: [
          { role: "system", content: input.system },
          { role: "user", content: userContent },
        ],
        response_format: { type: "json_object" },
        temperature: 0,
        max_tokens: 4096,
        stream: false,
      };

      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${options.apiKey}` },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        // Network failure or timeout. The message deliberately omits the request and any key.
        throw new AiProviderError("The AI service could not be reached.", true, null);
      }

      if (!response.ok) {
        const retryable = response.status === 429 || response.status >= 500;
        throw new AiProviderError(
          `The AI service returned HTTP ${response.status}.`,
          retryable,
          response.status,
        );
      }

      const data = (await response.json().catch(() => null)) as {
        choices?: { message?: { content?: string | null }; finish_reason?: string | null }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      } | null;
      const choice = data?.choices?.[0];
      return {
        content: choice?.message?.content ?? "",
        finishReason: choice?.finish_reason ?? null,
        model: options.model,
        promptTokens: data?.usage?.prompt_tokens ?? null,
        completionTokens: data?.usage?.completion_tokens ?? null,
      };
    },
  };
}
