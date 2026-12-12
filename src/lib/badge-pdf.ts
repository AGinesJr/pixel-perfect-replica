import {
  BADGE_DISCLAIMER,
  BADGE_ISSUER_NAME,
  BADGE_NAME,
  badgeStatus,
  formatBadgeDate,
  type BadgeRecord,
} from "@/lib/badge";

/**
 * Minimal hand-rolled PDF 1.4 generator for the badge certificate.
 * jsPDF is not a project dependency, and a one-page text certificate does
 * not justify a new heavy dependency. Pure function: badge in, bytes out.
 */
function escapePdfText(text: string): string {
  return text
    .replace(/[^\x20-\x7e]/g, (char) => (char === "—" || char === "–" ? "-" : ""))
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

type Line = { text: string; size: number; gap: number; bold?: boolean };

export function buildBadgePdf(badge: BadgeRecord, verifyUrl: string): Uint8Array {
  const status = badgeStatus(badge);
  const lines: Line[] = [
    { text: BADGE_ISSUER_NAME, size: 13, gap: 26 },
    { text: BADGE_NAME, size: 24, gap: 34, bold: true },
    ...(badge.displayName
      ? [{ text: `Awarded to ${badge.displayName}`, size: 15, gap: 30 } as Line]
      : []),
    { text: `General score: ${badge.generalScore} / 100`, size: 20, gap: 30, bold: true },
    {
      text: `Industry scores at or above the ${badge.threshold} / 100 threshold:`,
      size: 12,
      gap: 20,
    },
    ...badge.industryScores.map((entry): Line => ({
      text: `  ${entry.industry}: ${entry.score} / 100`,
      size: 13,
      gap: 19,
    })),
    { text: "", size: 12, gap: 14 },
    { text: `Issued: ${formatBadgeDate(badge.issuedAt)}`, size: 12, gap: 18 },
    { text: `Expires: ${formatBadgeDate(badge.expiresAt)}`, size: 12, gap: 18 },
    {
      text: `Status at download: ${status === "active" ? "Valid" : status}`,
      size: 12,
      gap: 18,
    },
    { text: `Credential ID: ${badge.slug}`, size: 11, gap: 18 },
    { text: `Verify: ${verifyUrl}`, size: 11, gap: 26 },
    { text: BADGE_DISCLAIMER, size: 9, gap: 12 },
  ];

  // Wrap the disclaimer by hand at ~92 chars for the 9pt line.
  const wrapped: Line[] = [];
  for (const line of lines) {
    if (line.text.length <= 92 || line.size > 9) {
      wrapped.push(line);
      continue;
    }
    const words = line.text.split(" ");
    let current = "";
    for (const word of words) {
      if ((current + " " + word).trim().length > 92) {
        wrapped.push({ ...line, text: current.trim() });
        current = word;
      } else {
        current += ` ${word}`;
      }
    }
    if (current.trim()) wrapped.push({ ...line, text: current.trim() });
  }

  let y = 742;
  const content: string[] = ["0.04 0.07 0.13 rg", "0 752 612 40 re f", "1 1 1 rg"];
  content.push(`BT /F2 13 Tf 56 766 Td (${escapePdfText(BADGE_ISSUER_NAME)}) Tj ET`);
  content.push("0.04 0.07 0.13 rg");
  for (const line of wrapped.slice(1)) {
    y -= line.gap;
    if (!line.text) continue;
    content.push(
      `BT /${line.bold ? "F2" : "F1"} ${line.size} Tf 56 ${y} Td (${escapePdfText(line.text)}) Tj ET`,
    );
  }
  const stream = content.join("\n");

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] " +
      "/Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf +=
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n` + `startxref\n${xrefStart}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
