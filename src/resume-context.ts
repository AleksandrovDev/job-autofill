import { readFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export async function readResumeCareerContext(resumePath?: string): Promise<string> {
  if (!resumePath) return "";

  const data = new Uint8Array(await readFile(resumePath));
  const loadingTask = getDocument({ data, useSystemFonts: true, verbosity: 0 });
  const document = await loadingTask.promise;
  try {
    const pages: string[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      pages.push(
        content.items
          .map((item) => {
            if (!("str" in item) || typeof item.str !== "string") return "";
            return `${item.str}${item.hasEOL ? "\n" : " "}`;
          })
          .join("")
      );
    }

    const text = pages.join("\n");
    const experienceStart = text.search(/\bexperience\b/i);
    if (experienceStart < 0) return "";

    return text.slice(experienceStart).replace(/[ \t]+/g, " ").trim().slice(0, 16_000);
  } finally {
    await loadingTask.destroy();
  }
}
