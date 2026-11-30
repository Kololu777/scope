import type { ReactNode } from "react";
import { MOCK_VIEWPORT } from "../diagnosticsPromptData";

/**
 * Shared target web page ("チェックアウト画面") rendered inside the preview frame.
 * Coordinates match MOCK_RECT_ANNOTATIONS and MOCK_DIAGNOSTICS rects in 760×520 logical px.
 */
export function MockCheckoutScene({ children }: { children?: ReactNode }) {
  return (
    <div
      style={{
        position: "relative",
        width: "100%",
        aspectRatio: `${MOCK_VIEWPORT.width} / ${MOCK_VIEWPORT.height}`,
        background: "#ffffff",
        borderRadius: "0 0 8px 8px",
        overflow: "hidden",
        border: "1px solid #e4e2ec",
        borderTop: "none",
        fontFamily: "system-ui, -apple-system, sans-serif",
        color: "#1f1d2b",
        userSelect: "none",
      }}
    >
      {/* Top nav inside mock page */}
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          height: "11%",
          padding: "0 4%",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderBottom: "1px solid #eceaf3",
          background: "#faf9fd",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span
            style={{
              width: 18,
              height: 18,
              borderRadius: 5,
              background: "#2d2a3d",
              display: "inline-block",
            }}
          />
          <strong style={{ fontSize: 13 }}>Nordic Desk Store</strong>
        </div>
        <div style={{ display: "flex", gap: 14, fontSize: 11, color: "#6c687c" }}>
          <span>カート</span>
          <strong style={{ color: "#1f1d2b" }}>お支払い</strong>
          <span>完了</span>
        </div>
      </div>

      {/* Page heading */}
      <div style={{ position: "absolute", left: "4.5%", top: "15.5%", right: "4.5%" }}>
        <div style={{ fontSize: 16, fontWeight: 700 }}>ご注文の確認</div>
        <div style={{ fontSize: 11, color: "#767286", marginTop: 2 }}>
          お届け先とお支払い方法をご確認のうえ確定してください
        </div>
      </div>

      {/* Left column: Cart item card */}
      <div
        style={{
          position: "absolute",
          left: "4.2%",
          top: "29%",
          width: "46%",
          height: "56%",
          borderRadius: 10,
          border: "1px solid #e7e5ef",
          background: "#fcfbfd",
          padding: "2.4%",
          boxSizing: "border-box",
        }}
      >
        <div style={{ fontSize: 11, fontWeight: 600, color: "#6c687c", marginBottom: 10 }}>
          カート内の商品 (1)
        </div>
        {/* Product thumbnail (matches d3: x:38, y:162, w:88, h:88) */}
        <div
          style={{
            position: "absolute",
            left: "2%",
            top: "12%",
            width: "25%",
            height: "30%",
            borderRadius: 8,
            background: "linear-gradient(135deg, #e7e3f5 0%, #d4e8ec 100%)",
            display: "grid",
            placeItems: "center",
            fontSize: 10,
            color: "#524c6b",
            fontWeight: 600,
          }}
        >
          IMG
        </div>
        <div style={{ marginLeft: "30%", marginTop: 2 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700 }}>モニターアーム Pro</div>
          <div style={{ fontSize: 10.5, color: "#767286", marginTop: 2 }}>
            マットブラック · 在庫あり
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginTop: 14,
            }}
          >
            <span style={{ fontSize: 13, fontWeight: 700 }}>¥18,400</span>
            {/* Qty stepper (near d5: x:282, y:214, w:66, h:30) */}
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                border: "1px solid #dad7e6",
                borderRadius: 6,
                background: "#fff",
                fontSize: 11,
              }}
            >
              <span style={{ padding: "3px 7px", color: "#5f5a70" }}>−</span>
              <span style={{ padding: "3px 6px", fontWeight: 600 }}>1</span>
              <span style={{ padding: "3px 7px", color: "#5f5a70" }}>＋</span>
            </div>
          </div>
        </div>

        {/* Coupon row */}
        <div
          style={{
            position: "absolute",
            left: "5%",
            right: "5%",
            bottom: "8%",
            borderTop: "1px dashed #e1dfeb",
            paddingTop: 10,
          }}
        >
          <div style={{ fontSize: 10.5, color: "#6c687c", marginBottom: 6 }}>クーポンコード</div>
          <div style={{ display: "flex", gap: 6 }}>
            <div
              style={{
                flex: 1,
                height: 28,
                borderRadius: 6,
                border: "1px solid #d7d4e3",
                background: "#fff",
                padding: "0 8px",
                display: "flex",
                alignItems: "center",
                fontSize: 11,
                color: "#433f52",
              }}
            >
              SPRING20
            </div>
            <div
              style={{
                height: 28,
                padding: "0 10px",
                borderRadius: 6,
                background: "#2e2b3f",
                color: "#fff",
                fontSize: 11,
                fontWeight: 600,
                display: "inline-flex",
                alignItems: "center",
              }}
            >
              適用
            </div>
          </div>
          <div style={{ fontSize: 10, color: "#c23b5a", marginTop: 4 }}>
            ※ クーポン検証 API エラー (500)
          </div>
        </div>
      </div>

      {/* Right column: Summary & Checkout Button (matches mark-1, mark-2, d1, d2) */}
      <div
        style={{
          position: "absolute",
          left: "55%",
          top: "29%",
          width: "40.5%",
          height: "56%",
          borderRadius: 10,
          border: "1px solid #e7e5ef",
          background: "#ffffff",
          padding: "2.4%",
          boxSizing: "border-box",
          boxShadow: "0 2px 10px rgba(34, 25, 51, 0.04)",
        }}
      >
        <div style={{ fontSize: 11, fontWeight: 600, color: "#6c687c" }}>お支払い明細</div>
        {/* Price summary block (matches mark-2 / d2) */}
        <div
          style={{
            marginTop: 14,
            padding: "8px 10px",
            borderRadius: 7,
            background: "#f8f7fc",
            fontSize: 11,
            display: "flex",
            flexDirection: "column",
            gap: 5,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", color: "#656176" }}>
            <span>小計</span>
            <span>¥18,400</span>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", color: "#656176" }}>
            <span>送料</span>
            <span>無料</span>
          </div>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              borderTop: "1px solid #e4e2ee",
              paddingTop: 5,
              fontWeight: 700,
              fontSize: 12,
            }}
          >
            <span>合計（税込）</span>
            <span>¥18,400</span>
          </div>
        </div>

        {/* Low-contrast submit button (matches mark-1 / d1) */}
        <div
          style={{
            marginTop: 24,
            height: 40,
            borderRadius: 8,
            background: "#f3f4f6",
            color: "#9ca3af",
            border: "1px solid #e5e7eb",
            display: "grid",
            placeItems: "center",
            fontSize: 12.5,
            fontWeight: 600,
          }}
        >
          注文を確定する
        </div>
        <div style={{ fontSize: 10, color: "#8a8599", textAlign: "center", marginTop: 8 }}>
          SSL 暗号化通信で保護されています
        </div>
      </div>

      {/* Overlay slot for rectangle marks, diagnostic pins/highlights, etc. */}
      {children}
    </div>
  );
}
