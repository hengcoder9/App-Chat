export function initialsOf(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";
}

/** Round profile photo, or the person's initials when there is none. */
export function UserAvatar({ name, src, className = "size-10 text-sm" }: { name: string; src?: string | null; className?: string }) {
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="" className={`${className} shrink-0 rounded-full object-cover`} />;
  }
  return <span className={`${className} grid shrink-0 place-items-center rounded-full bg-ink font-semibold text-on-ink`}>{initialsOf(name)}</span>;
}

/** Center-crops an image to a square and re-encodes it as a 256×256 JPEG data URL (drops EXIF/location data too). */
export async function toAvatarDataUrl(src: Blob, size = 256): Promise<string> {
  const bmp = await createImageBitmap(src);
  try {
    const s = Math.min(bmp.width, bmp.height);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.fillStyle = "#fff"; // transparent PNGs get a white background instead of black
    ctx.fillRect(0, 0, size, size);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, size, size);
    return canvas.toDataURL("image/jpeg", 0.88);
  } finally {
    bmp.close();
  }
}
