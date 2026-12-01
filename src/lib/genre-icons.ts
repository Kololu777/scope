// Local choices override the project's genreIcons map; removing a choice restores the project default.
export type GenreIcon = { text: string; color: string } | { image: string };
export const genreIconKey = (genre: string) => "scope.genre-icon.v1." + genre;
export function parseGenreIcon(value: unknown): GenreIcon | undefined {
  if (!value || typeof value !== "object") return;
  if (
    "text" in value &&
    typeof value.text === "string" &&
    value.text.trim() &&
    "color" in value &&
    typeof value.color === "string" &&
    /^#[\da-f]{6}$/i.test(value.color)
  ) {
    return { text: value.text.trim(), color: value.color };
  }
  if ("image" in value && typeof value.image === "string" && value.image.trim()) {
    const image = value.image.trim();
    try {
      if (
        ["http:", "https:"].includes(new URL(image, location.href).protocol) ||
        /^data:image\/(png|jpeg|webp|gif);base64,/i.test(image)
      )
        return { image };
    } catch {
      /* Invalid image URL. */
    }
  }
}
export function localGenreIcon(genre: string) {
  try {
    return parseGenreIcon(JSON.parse(localStorage.getItem(genreIconKey(genre)) ?? "null"));
  } catch {
    return undefined;
  }
}
export async function squareIcon(file: Blob): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = Math.min(192, side);
    canvas
      .getContext("2d")!
      .drawImage(
        bitmap,
        (bitmap.width - side) / 2,
        (bitmap.height - side) / 2,
        side,
        side,
        0,
        0,
        canvas.width,
        canvas.height,
      );
    return canvas.toDataURL("image/webp", 0.9);
  } finally {
    bitmap.close();
  }
}
