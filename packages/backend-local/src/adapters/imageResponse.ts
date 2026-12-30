import { ImageGenerationError } from "../core.js";

// Never propagate provider response text. It may contain the secret prompt.
export async function imageResponse(url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    throw new ImageGenerationError(
      error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError")
        ? "image_timeout"
        : "image_network",
    );
  }
  if (response.ok) return response;
  const status = response.status;
  const body = await response.text().catch(() => "");
  const message = "Image provider HTTP " + status;
  if (
    [400, 403, 422].includes(status) &&
    /moderation|content[_ ]?(policy|filter)|safety (system|filter)|unsafe content/i.test(
      body,
    )
  )
    throw new ImageGenerationError("image_moderation", message);
  switch (status) {
    case 401:
    case 403:
      throw new ImageGenerationError("image_auth", message);
    case 402:
      throw new ImageGenerationError("image_credits", message);
    case 408:
    case 504:
      throw new ImageGenerationError("image_timeout", message);
    case 429:
      throw new ImageGenerationError("image_rate_limit", message);
    case 400:
    case 422:
      throw new ImageGenerationError("image_settings", message);
    default:
      throw new ImageGenerationError("image_unavailable", message);
  }
}
