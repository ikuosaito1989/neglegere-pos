import {canvasPngBytes} from "./pdf-canvas";
import { browserWorkBudget,yieldToBrowser } from "./loading";
import { PDFDocument } from "pdf-lib";
import type { Period, ReportName, ReportTable } from "./sales-documents";

const widths: Record<ReportName, number[]> = {
  売上報告書: [0.5, 0.5],
  商品別売上表: [0.18, 0.24, 0.12, 0.1, 0.14, 0.14, 0.08],
  売上明細表: [0.13, 0.11, 0.10, 0.12, 0.075, 0.06, 0.07, 0.075, 0.055, 0.065, 0.055, 0.085],
};

export async function reportPdf(
  name: ReportName,
  period: Period,
  table: ReportTable,
) {
  const checkpoint=browserWorkBudget();
  const landscape = name === "売上明細表";
  const [width, height] = landscape ? [1122, 794] : [794, 1122];
  const margin = 32;
  const usable = width - margin * 2;
  const canvas = document.createElement("canvas");
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("PDFを描画できませんでした");
  ctx.scale(2, 2);
  ctx.textBaseline = "top";
  const doc = await PDFDocument.create();
  const pageSize: [number, number] = landscape
    ? [841.89, 595.28]
    : [595.28, 841.89];
  let y = 0;
  let pageNumber = 0;
  const columnWidths = widths[name].map((fraction) => usable * fraction);

  function startPage() {
    ctx!.fillStyle = "#fff";
    ctx!.fillRect(0, 0, width, height);
    ctx!.fillStyle = "#172033";
    ctx!.font = "bold 24px sans-serif";
    ctx!.fillText(name, margin, 28);
    ctx!.font = "13px sans-serif";
    ctx!.fillText(
      "集計期間  " + period.start + " ～ " + period.end,
      margin,
      62,
    );
    y = 92;
  }

  async function finishPage() {
    ctx!.font = "12px sans-serif";
    ctx!.fillStyle = "#475569";
    ctx!.fillText(String(++pageNumber), width - margin - 18, height - 26);
    await checkpoint();
    const image = await doc.embedPng(await canvasPngBytes(canvas));
    doc
      .addPage(pageSize)
      .drawImage(image, { width: pageSize[0], height: pageSize[1] });
  }

  function wrap(text: string, maxWidth: number) {
    const lines: string[] = [];
    for (const paragraph of text.split(/\r\n|\r|\n/)) {
      let line = "";
      for (const character of paragraph) {
        if (line && ctx!.measureText(line + character).width > maxWidth) {
          lines.push(line);
          line = "";
        }
        line += character;
      }
      lines.push(line);
    }
    return lines;
  }

  async function drawRow(row: (string | number)[], header = false) {
    const font = header ? "bold 13px sans-serif" : "13px sans-serif";
    ctx!.font = font;
    const cells = row.map((value, i) =>
      wrap(
        typeof value === "number" ? value.toLocaleString("ja-JP") : value,
        columnWidths[i] - 12,
      ),
    );
    const lines = Math.max(...cells.map((cell) => cell.length));
    let offset = 0;
    while (offset < lines) {
      if (y + 29 > height - 45) {
        await finishPage();
        startPage();
        await drawRow(table.headings, true);
      }
      ctx!.font = font;
      const take = Math.min(
        lines - offset,
        Math.floor((height - 45 - y - 12) / 17),
      );
      const rowHeight = take * 17 + 12;
      let x = margin;
      ctx!.fillStyle = header ? "#e2e8f0" : "#f8fafc";
      ctx!.fillRect(x, y, usable, rowHeight);
      ctx!.fillStyle = "#172033";
      for (const [i, cell] of cells.entries()) {
        for (const [index, line] of cell
          .slice(offset, offset + take)
          .entries()) {
          ctx!.textAlign = typeof row[i] === "number" ? "right" : "left";
          ctx!.fillText(
            line,
            x + (ctx!.textAlign === "right" ? columnWidths[i] - 6 : 6),
            y + 6 + index * 17,
          );
        }
        x += columnWidths[i];
      }
      ctx!.textAlign = "left";
      y += rowHeight + 1;
      offset += take;
    }
  }
  startPage();
  await drawRow(table.headings, true);
  for (const row of table.rows) {await drawRow(row);await checkpoint();}
  if (!table.rows.length) {
    ctx.fillStyle = "#475569";
    ctx.fillText("対象期間の取引はありません", margin + 6, y + 10);
  }
  await finishPage();
  await yieldToBrowser();
  const result=await doc.save();
  canvas.width=canvas.height=0;
  return new Blob([new Uint8Array(result)], {
    type: "application/pdf",
  });
}
