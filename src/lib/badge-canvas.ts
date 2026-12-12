import {
  BADGE_ISSUER_NAME,
  BADGE_NAME,
  badgeStatus,
  formatBadgeDate,
  type BadgeRecord,
} from "@/lib/badge";

/**
 * Canvas-rendered badge PNG (1200×630, share-card size). Dark navy identity
 * palette from the brand audit: #0B1220 background, cyan #24D7E8, lime
 * #A5E65A. Browser-only; callers guard for canvas support.
 */
export async function renderBadgePng(badge: BadgeRecord, verifyUrl: string): Promise<Uint8Array> {
  const width = 1200;
  const height = 630;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available in this browser.");

  ctx.fillStyle = "#0B1220";
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = "#24D7E8";
  ctx.lineWidth = 4;
  ctx.strokeRect(24, 24, width - 48, height - 48);

  // Score medallion.
  const centerX = 300;
  const centerY = 300;
  ctx.beginPath();
  ctx.arc(centerX, centerY, 150, 0, Math.PI * 2);
  ctx.strokeStyle = "#A5E65A";
  ctx.lineWidth = 8;
  ctx.stroke();
  ctx.fillStyle = "#FFFFFF";
  ctx.textAlign = "center";
  ctx.font = "700 110px 'Space Grotesk', Inter, sans-serif";
  ctx.fillText(String(badge.generalScore), centerX, centerY + 30);
  ctx.font = "500 30px Inter, sans-serif";
  ctx.fillStyle = "#9FB3C8";
  ctx.fillText("general score / 100", centerX, centerY + 82);

  // Right-hand details.
  ctx.textAlign = "left";
  const x = 530;
  let y = 130;
  ctx.fillStyle = "#24D7E8";
  ctx.font = "600 30px Inter, sans-serif";
  ctx.fillText(BADGE_ISSUER_NAME, x, y);
  y += 52;
  ctx.fillStyle = "#FFFFFF";
  ctx.font = "700 44px 'Space Grotesk', Inter, sans-serif";
  ctx.fillText("Workforce Readiness", x, y);
  y += 50;
  ctx.fillText("Badge", x, y);
  if (badge.displayName) {
    y += 46;
    ctx.font = "500 32px Inter, sans-serif";
    ctx.fillStyle = "#E6EEF7";
    ctx.fillText(badge.displayName, x, y);
  }
  y += 58;
  ctx.font = "600 28px Inter, sans-serif";
  ctx.fillStyle = "#A5E65A";
  ctx.fillText(`Industry scores ≥ ${badge.threshold}:`, x, y);
  ctx.font = "500 30px Inter, sans-serif";
  ctx.fillStyle = "#FFFFFF";
  for (const entry of badge.industryScores.slice(0, 5)) {
    y += 42;
    ctx.fillText(`${entry.industry} — ${entry.score}/100`, x, y);
  }
  if (badge.industryScores.length > 5) {
    y += 42;
    ctx.fillStyle = "#9FB3C8";
    ctx.fillText(`+ ${badge.industryScores.length - 5} more on the verification page`, x, y);
  }

  const status = badgeStatus(badge);
  ctx.font = "400 24px Inter, sans-serif";
  ctx.fillStyle = "#9FB3C8";
  ctx.fillText(
    `Issued ${formatBadgeDate(badge.issuedAt)} · Expires ${formatBadgeDate(badge.expiresAt)}` +
      (status !== "active" ? ` · ${status.toUpperCase()}` : ""),
    56,
    height - 92,
  );
  ctx.fillText(verifyUrl, 56, height - 56);
  ctx.textAlign = "right";
  ctx.fillText(BADGE_NAME, width - 56, height - 56);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not render the badge image.");
  return new Uint8Array(await blob.arrayBuffer());
}

export function downloadBytes(bytes: Uint8Array, filename: string, type: string): void {
  const blob = new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
