export function isImageUrl(value: string): boolean {
  return (
    value === "/api/images/sample.svg" ||
    /^https?:\/\//.test(value) ||
    /^data:image\/(?:png|jpeg|webp|avif);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  );
}
