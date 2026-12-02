// In-page Playwright evaluation scripts: DOM map & A11y inspection, replay steps, and Before/After pixel diff.

export async function collectDomMapAndA11y(page, maxNodes = 600) {
  return await page.evaluate((limit) => {
    const round = Math.round;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    function selectorFor(el) {
      const path = [];
      for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
        if (node.id) {
          const idSel = "#" + CSS.escape(node.id);
          if (document.querySelectorAll(idSel).length === 1) {
            path.unshift(idSel);
            break;
          }
        }
        const tag = node.localName;
        const siblings = [...(node.parentElement?.children || [])].filter(
          (s) => s.localName === tag,
        );
        path.unshift(
          tag + (siblings.length > 1 ? ":nth-of-type(" + (siblings.indexOf(node) + 1) + ")" : ""),
        );
        if (node.hasAttribute("data-scope-component")) {
          const val = node.getAttribute("data-scope-component") || "";
          const sel = '[data-scope-component="' + CSS.escape(val) + '"]';
          if (val && document.querySelectorAll(sel).length === 1) {
            path[0] = sel;
            break;
          }
        }
      }
      return path.join(" > ");
    }

    function isNodeVisibleForA11y(node) {
      if (!node || node.nodeType !== 1) return true;
      if (node.hasAttribute("hidden") || node.getAttribute("aria-hidden") === "true") return false;
      const st = getComputedStyle(node);
      return st.display !== "none" && st.visibility !== "hidden";
    }

    function visibleTextContent(root) {
      if (!root) return "";
      let text = "";
      const walk = (n) => {
        if (n.nodeType === 3) {
          text += n.textContent || "";
          return;
        }
        if (n.nodeType !== 1 || !isNodeVisibleForA11y(n)) return;
        if (n.localName === "img") {
          const alt = (n.getAttribute("alt") || "").trim();
          if (alt) text += " " + alt + " ";
          return;
        }
        for (const child of n.childNodes) walk(child);
      };
      walk(root);
      return text.replace(/\s+/g, " ").trim();
    }

    function accessibleName(el) {
      const labelledBy = (el.getAttribute("aria-labelledby") || "").trim();
      if (labelledBy) {
        const parts = labelledBy
          .split(/\s+/)
          .map((id) => {
            const ref = document.getElementById(id);
            return ref ? visibleTextContent(ref) : "";
          })
          .filter(Boolean);
        if (parts.length) return parts.join(" ");
      }
      const ariaLabel = (el.getAttribute("aria-label") || "").trim();
      if (ariaLabel) return ariaLabel;
      const content = visibleTextContent(el);
      if (content) return content;
      const title = (el.getAttribute("title") || "").trim();
      if (title) return title;
      return "";
    }

    function isFixedPosition(el) {
      for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
        if (getComputedStyle(node).position === "fixed") return true;
      }
      return false;
    }

    function isOccluded(el, rect) {
      const x1 = Math.max(0, rect.left);
      const y1 = Math.max(0, rect.top);
      const x2 = Math.min(vw - 1, rect.right - 0.5);
      const y2 = Math.min(vh - 1, rect.bottom - 0.5);
      if (x2 < x1 || y2 < y1) return true;
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2;
      const qx = (x2 - x1) * 0.25;
      const qy = (y2 - y1) * 0.25;
      const samples = [
        [cx, cy],
        [x1 + qx, y1 + qy],
        [x2 - qx, y1 + qy],
        [x1 + qx, y2 - qy],
        [x2 - qx, y2 - qy],
      ];
      for (const [sx, sy] of samples) {
        const top = document.elementFromPoint(sx, sy);
        if (top && (top === el || el.contains(top))) return false;
      }
      return true;
    }

    function parseRgb(str) {
      const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i.exec(
        str || "",
      );
      if (!m) return null;
      return {
        r: Number(m[1]),
        g: Number(m[2]),
        b: Number(m[3]),
        a: m[4] === undefined ? 1 : Number(m[4]),
      };
    }

    function luminance(c) {
      const ch = [c.r, c.g, c.b].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    }

    function contrastRatio(fg, bg) {
      const l1 = luminance(fg);
      const l2 = luminance(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    }

    function effectiveBg(el) {
      for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
        const c = parseRgb(getComputedStyle(cur).backgroundColor);
        if (c && c.a > 0.2) return c;
      }
      return { r: 255, g: 255, b: 255, a: 1 };
    }

    const domMap = [];
    const a11y = [];
    const all = document.querySelectorAll("*");
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      const tag = el.localName;
      if (tag === "script" || tag === "style" || tag === "meta" || tag === "link" || tag === "head")
        continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (rect.right < 0 || rect.bottom < 0 || rect.left > vw || rect.top > vh) continue;
      const css = getComputedStyle(el);
      if (css.display === "none" || css.visibility === "hidden" || Number(css.opacity) === 0)
        continue;

      const selector = selectorFor(el);
      const box = {
        x: round(rect.x),
        y: round(rect.y),
        width: round(rect.width),
        height: round(rect.height),
      };

      if (domMap.length < limit) {
        const occluded = isOccluded(el, rect);
        const fixed = isFixedPosition(el) || undefined;
        domMap.push({
          selector,
          tag,
          rect: box,
          display: css.display,
          layout: css.display.includes("grid")
            ? css.gridTemplateColumns
            : css.display.includes("flex")
              ? css.flexDirection + " / " + css.alignItems
              : "",
          gap: css.gap,
          padding: css.padding,
          margin: css.margin,
          font: css.fontSize + " / " + css.lineHeight,
          color: css.color,
          source: el.closest("[data-scope-source]")?.getAttribute("data-scope-source") || undefined,
          ...(occluded ? { occluded: true } : {}),
          ...(fixed ? { fixed: true } : {}),
        });
      }

      if (a11y.length < 40) {
        if (
          tag === "img" &&
          !el.hasAttribute("alt") &&
          el.getAttribute("role") !== "presentation"
        ) {
          a11y.push({
            severity: "warning",
            kind: "a11y",
            message: "<img> に alt 属性がありません",
            selector,
            rect: box,
          });
        }
        if ((tag === "button" || tag === "a") && !accessibleName(el)) {
          a11y.push({
            severity: "error",
            kind: "a11y",
            message: `<${tag}> にアクセシブルな名前（テキストまたは aria-label）がありません`,
            selector,
            rect: box,
          });
        }
        if (
          (tag === "input" || tag === "select" || tag === "textarea") &&
          el.getAttribute("type") !== "hidden" &&
          !el.getAttribute("aria-label") &&
          !el.getAttribute("aria-labelledby") &&
          !(el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) &&
          !el.closest("label")
        ) {
          a11y.push({
            severity: "warning",
            kind: "a11y",
            message: `<${tag}> に紐づく <label> または aria-label がありません`,
            selector,
            rect: box,
          });
        }
        const directText = [...el.childNodes]
          .filter((n) => n.nodeType === 3)
          .map((n) => n.textContent || "")
          .join("")
          .trim();
        if (directText.length >= 2) {
          const fg = parseRgb(css.color);
          const bg = effectiveBg(el);
          if (fg && bg) {
            const ratio = contrastRatio(fg, bg);
            const sizePx = parseFloat(css.fontSize) || 14;
            const threshold = sizePx >= 18.66 ? 3.0 : 4.5;
            if (ratio < threshold) {
              a11y.push({
                severity: "warning",
                kind: "a11y",
                message: `文字コントラスト比が低めです (${ratio.toFixed(2)}:1 < ${threshold}:1)`,
                selector,
                rect: box,
              });
            }
          }
        }
      }
    }

    const links = [];
    const origin = location.origin;
    const seenHref = new Set();
    for (const a of document.querySelectorAll("a[href]")) {
      const raw = (a.getAttribute("href") || "").trim();
      if (
        !raw ||
        raw === "#" ||
        raw.startsWith("mailto:") ||
        raw.startsWith("tel:") ||
        raw.startsWith("javascript:")
      )
        continue;
      let resolved;
      try {
        resolved = new URL(raw, location.href);
      } catch {
        continue;
      }
      if (resolved.origin !== origin) continue;
      if (seenHref.has(resolved.href)) continue;
      seenHref.add(resolved.href);
      const text = (a.textContent || "").replace(/\s+/g, " ").trim();
      const aria = (a.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
      const picked = text && text.length <= 22 ? text : aria || text;
      const label = picked.length > 18 ? picked.slice(0, 17) + "…" : picked;
      const aside = a.closest("aside");
      const nav = a.closest("nav");
      const globalNav =
        !!a.closest(".wf-sidebar") ||
        (!!aside && !aside.closest("main") && aside.querySelectorAll("a[href]").length >= 3) ||
        (!!nav && nav.querySelectorAll("a[href]").length >= 3);
      links.push({ href: resolved.href, label, globalNav });
    }

    return {
      domMap,
      a11y,
      links,
      scroll: { x: Math.round(window.scrollX), y: Math.round(window.scrollY) },
      href: location.href,
      title: document.title || "",
    };
  }, maxNodes);
}

export async function runReplaySteps(page, steps) {
  const stepErrors = [];
  if (!Array.isArray(steps) || !steps.length) return stepErrors;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!step || typeof step !== "object") continue;
    try {
      if (step.action === "click" && typeof step.selector === "string") {
        await page.locator(step.selector).first().click({ timeout: 5000 });
      } else if (
        step.action === "fill" &&
        typeof step.selector === "string" &&
        typeof step.value === "string"
      ) {
        await page.locator(step.selector).first().fill(step.value, { timeout: 5000 });
      } else if (step.action === "wait" && typeof step.ms === "number") {
        await page.waitForTimeout(Math.min(5000, Math.max(0, step.ms)));
      } else if (step.action === "scroll") {
        const sx = Math.max(0, Number(step.x) || 0);
        const sy = Math.max(0, Number(step.y) || 0);
        await page.evaluate(([x, y]) => window.scrollTo(x, y), [sx, sy]);
      }
    } catch (err) {
      stepErrors.push({
        index: i,
        action: String(step.action || "unknown"),
        selector: typeof step.selector === "string" ? step.selector : undefined,
        message: err instanceof Error ? err.message.split("\n")[0] : String(err),
      });
    }
  }
  return stepErrors;
}

export async function renderDiffsInPage(browser, items, afterBase64, jobContexts) {
  if (!items.length) return [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  jobContexts?.add(ctx);
  const page = await ctx.newPage();
  try {
    return await page.evaluate(
      async ({ afterB64, batch }) => {
        function loadImg(b64) {
          return new Promise((res, rej) => {
            const img = new Image();
            img.onload = () => res(img);
            img.onerror = () => rej(new Error("Image decode failed"));
            img.src = b64.startsWith("data:") ? b64 : "data:image/png;base64," + b64;
          });
        }
        const afterImg = await loadImg(afterB64);
        const natW = afterImg.naturalWidth || 1;
        const natH = afterImg.naturalHeight || 1;
        const results = [];

        for (const item of batch) {
          const { beforeB64, cropRect, markOverlay } = item;
          const left = cropRect ? cropRect.left : 0;
          const top = cropRect ? cropRect.top : 0;
          const srcW = cropRect ? cropRect.width : natW;
          const srcH = cropRect ? cropRect.height : natH;
          const scale = Math.min(1, 960 / srcW, 720 / srcH);
          const outW = Math.max(1, Math.round(srcW * scale));
          const outH = Math.max(1, Math.round(srcH * scale));

          // Clean (unannotated) After crop for accurate pixel diff.
          const rawAfter = document.createElement("canvas");
          rawAfter.width = outW;
          rawAfter.height = outH;
          const rctx = rawAfter.getContext("2d");
          rctx.fillStyle = "white";
          rctx.fillRect(0, 0, outW, outH);
          rctx.drawImage(afterImg, left, top, srcW, srcH, 0, 0, outW, outH);

          // Display After crop (with optional subtle mark outline).
          const afterCanvas = document.createElement("canvas");
          afterCanvas.width = outW;
          afterCanvas.height = outH;
          const actx = afterCanvas.getContext("2d");
          actx.drawImage(rawAfter, 0, 0);

          if (markOverlay) {
            const sx = (p) => ((p.x * natW - left) / srcW) * outW;
            const sy = (p) => ((p.y * natH - top) / srcH) * outH;
            actx.strokeStyle = markOverlay.color || "#7652df";
            actx.lineWidth = 3;
            const ax = sx(markOverlay.start);
            const ay = sy(markOverlay.start);
            const bx = sx(markOverlay.end);
            const by = sy(markOverlay.end);
            if (markOverlay.kind === "rectangle") {
              actx.strokeRect(
                Math.min(ax, bx),
                Math.min(ay, by),
                Math.abs(bx - ax),
                Math.abs(by - ay),
              );
            } else if (markOverlay.kind === "ellipse") {
              actx.beginPath();
              actx.ellipse(
                (ax + bx) / 2,
                (ay + by) / 2,
                Math.abs(bx - ax) / 2,
                Math.abs(by - ay) / 2,
                0,
                0,
                Math.PI * 2,
              );
              actx.stroke();
            } else if (markOverlay.kind === "arrow") {
              actx.beginPath();
              actx.moveTo(ax, ay);
              actx.lineTo(bx, by);
              actx.stroke();
            }
          }
          const afterCropUrl = afterCanvas.toDataURL("image/png");

          let diffRatio = null;
          let changedPixels = null;
          let diffHighlightBase64 = null;
          if (beforeB64) {
            const beforeImg = await loadImg(beforeB64);
            const beforeCanvas = document.createElement("canvas");
            beforeCanvas.width = outW;
            beforeCanvas.height = outH;
            const bctx = beforeCanvas.getContext("2d");
            bctx.fillStyle = "white";
            bctx.fillRect(0, 0, outW, outH);
            bctx.drawImage(beforeImg, 0, 0, outW, outH);

            const aData = rctx.getImageData(0, 0, outW, outH).data;
            const bData = bctx.getImageData(0, 0, outW, outH).data;
            const diffCanvas = document.createElement("canvas");
            diffCanvas.width = outW;
            diffCanvas.height = outH;
            const dctx = diffCanvas.getContext("2d");
            const dImg = dctx.createImageData(outW, outH);
            const out = dImg.data;
            let changed = 0;
            const total = outW * outH;
            for (let i = 0; i < aData.length; i += 4) {
              const dr = Math.abs(aData[i] - bData[i]);
              const dg = Math.abs(aData[i + 1] - bData[i + 1]);
              const db = Math.abs(aData[i + 2] - bData[i + 2]);
              if (dr + dg + db > 36) {
                changed++;
                out[i] = 225;
                out[i + 1] = 45;
                out[i + 2] = 138;
                out[i + 3] = 235;
              } else {
                out[i] = Math.round(aData[i] * 0.35 + 165);
                out[i + 1] = Math.round(aData[i + 1] * 0.35 + 165);
                out[i + 2] = Math.round(aData[i + 2] * 0.35 + 165);
                out[i + 3] = 255;
              }
            }
            dctx.putImageData(dImg, 0, 0);
            diffRatio = Number(((changed / Math.max(1, total)) * 100).toFixed(2));
            changedPixels = changed;
            const diffUrl = diffCanvas.toDataURL("image/png");
            diffHighlightBase64 = diffUrl.slice(diffUrl.indexOf(",") + 1);
          }

          results.push({
            afterCropBase64: afterCropUrl.slice(afterCropUrl.indexOf(",") + 1),
            diffHighlightBase64,
            diffRatio,
            changedPixels,
            width: outW,
            height: outH,
          });
        }
        return results;
      },
      { afterB64: afterBase64, batch: items },
    );
  } finally {
    jobContexts?.delete(ctx);
    await ctx.close().catch(() => {});
  }
}
