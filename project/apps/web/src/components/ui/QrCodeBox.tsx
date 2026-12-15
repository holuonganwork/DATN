import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { verifyCodeRoute } from "../../domain";

interface QrCodeBoxProps {
  value: string;
  code: string;
  size?: number;
}

export function QrCodeBox({ value, code, size = 124 }: QrCodeBoxProps) {
  const [dataUrl, setDataUrl] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    void QRCode.toDataURL(value, {
      width: size,
      margin: 1,
      errorCorrectionLevel: "M",
      color: { dark: "#075985", light: "#FFFFFF" },
    })
      .then((url) => {
        if (!cancelled) {
          setDataUrl(url);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDataUrl("");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [value, size]);

  return (
    <div className="cert-qr-box">
      {dataUrl ? (
        <img
          src={dataUrl}
          alt={`QR xác thực chứng chỉ ${code}`}
          width={size}
          height={size}
          style={{ display: "block", margin: "0 auto 8px", borderRadius: "6px" }}
        />
      ) : null}
      <code>{code}</code>
      <small>Link xác thực: {verifyCodeRoute(code)}</small>
    </div>
  );
}
