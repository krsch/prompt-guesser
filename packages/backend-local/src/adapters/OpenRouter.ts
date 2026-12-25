const base = "https://openrouter.ai/api/v1";

async function request<T>(path: string, key?: string, body?: unknown): Promise<T> {
  const response = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(key ? { Authorization: "Bearer " + key } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(path === "/images" ? 110000 : 15000),
  });
  if (!response.ok) throw new Error("OpenRouter HTTP " + response.status);
  return (await response.json()) as T;
}

export async function exchange(code: string, verifier: string): Promise<string> {
  const { key } = await request<{ readonly key: string }>("/auth/keys", undefined, {
    code,
    code_verifier: verifier,
    code_challenge_method: "S256",
  });
  if (typeof key !== "string" || !key) throw new Error("Missing key");
  return key;
}

interface Model {
  readonly id: string;
  readonly name: string;
  readonly architecture: { readonly input_modalities: readonly string[] };
  readonly supported_parameters?: {
    readonly input_references?: { readonly min?: number };
  };
}
export async function models(key: string): Promise<readonly string[]> {
  const { data } = await request<{ readonly data: readonly Model[] }>(
    "/images/models",
    key,
  );
  return data
    .filter(
      (m) =>
        m.architecture.input_modalities.includes("text") &&
        !m.supported_parameters?.input_references?.min &&
        /^[\w.-]+\/[\w.:-]+$/.test(m.id) &&
        !m.id.split("/").includes(".."),
    )
    .map((m) => m.id);
}

interface Price {
  readonly billable: string;
  readonly unit: string;
  readonly cost_usd: number;
}
interface Endpoint {
  readonly pricing: readonly Price[];
}
export async function pricing(key: string, model: string): Promise<readonly Price[]> {
  const result = await request<{ readonly endpoints: readonly Endpoint[] }>(
    "/images/models/" + model + "/endpoints",
    key,
  );
  return result.endpoints.flatMap((e) => e.pricing);
}

interface Photo {
  readonly b64_json?: string;
  readonly media_type?: string;
  readonly url?: string;
}
export async function generateImage(
  key: string,
  model: string,
  prompt: string,
): Promise<string> {
  const result = await request<{ readonly data: readonly Photo[] }>("/images", key, {
    model,
    prompt,
    response_format: "b64_json",
  });
  const photo = result.data[0];
  if (photo?.b64_json) {
    const mime = photo.media_type ?? "image/png";
    if (/^image\/(png|jpeg|webp|avif)$/.test(mime))
      return "data:" + mime + ";base64," + photo.b64_json;
  }
  if (photo?.url?.startsWith("https://")) return photo.url;
  throw new Error("No image returned");
}
