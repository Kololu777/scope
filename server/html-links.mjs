function dedupeRepeatedPhrase(text) {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    for (let len = 1; len <= Math.floor(words.length / 2); len++) {
      if (words.length % len !== 0) continue;
      const chunk = words.slice(0, len).join(" ");
      let repeated = true;
      for (let i = len; i < words.length; i += len) {
        if (
          words
            .slice(i, i + len)
            .join(" ")
            .toLowerCase() !== chunk.toLowerCase()
        ) {
          repeated = false;
          break;
        }
      }
      if (repeated) return chunk;
    }
  }
  return text;
}

function cleanHtmlLabel(rawInner, ariaLabel) {
  const plain = rawInner
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  const deduped = dedupeRepeatedPhrase(plain);
  const aria = (ariaLabel ?? "").replace(/\s+/g, " ").trim();
  const picked = deduped && deduped.length <= 22 ? deduped : aria || deduped;
  if (!picked) return "";
  return picked.length > 18 ? picked.slice(0, 17) + "…" : picked;
}

export function extractSameOriginLinks(html, finalUrl) {
  const base = new URL(finalUrl);
  const stripped = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "");

  const navRanges = [];
  const navRe = /<nav\b[^>]*>[\s\S]*?<\/nav>/gi;
  for (const m of stripped.matchAll(navRe)) {
    const body = m[0];
    const count = (body.match(/<a\b[^>]*href=/gi) ?? []).length;
    if (count >= 3 && typeof m.index === "number") {
      navRanges.push([m.index, m.index + body.length]);
    }
  }
  const inGlobalNav = (idx) => navRanges.some(([a, b]) => idx >= a && idx < b);

  const byHref = new Map();
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  for (const m of stripped.matchAll(anchorRe)) {
    const attrs = m[1];
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i.exec(attrs);
    const rawHref = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? "").trim();
    if (
      !rawHref ||
      rawHref === "#" ||
      rawHref.startsWith("mailto:") ||
      rawHref.startsWith("tel:") ||
      rawHref.startsWith("javascript:")
    )
      continue;
    let resolved;
    try {
      resolved = new URL(rawHref, base.href);
    } catch {
      continue;
    }
    if (resolved.origin !== base.origin) continue;
    const ariaMatch = /\baria-label\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const label = cleanHtmlLabel(m[2], ariaMatch?.[1] ?? ariaMatch?.[2] ?? "");
    const globalNav = typeof m.index === "number" ? inGlobalNav(m.index) : false;
    const existing = byHref.get(resolved.href);
    if (!existing) {
      byHref.set(resolved.href, { href: resolved.href, label, globalNav });
    } else {
      if (existing.globalNav && !globalNav) existing.globalNav = false;
      if (!existing.label && label) existing.label = label;
    }
  }
  return Array.from(byHref.values());
}
