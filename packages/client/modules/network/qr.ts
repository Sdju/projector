import { renderSVG } from "uqr";

/** Renders a LAN URL as a compact black-on-white SVG QR code (never embeds passwords). */
export function lanAddressQrSvg(url: string): string {
  return renderSVG(url, {
    ecc: "M",
    border: 2,
    pixelSize: 4,
    whiteColor: "#ffffff",
    blackColor: "#111111",
  });
}
