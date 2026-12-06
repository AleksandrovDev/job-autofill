import { access, readFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { chromium } from "playwright";
import { fillApplication, openApplicationIfNeeded } from "./application.ts";
import { validateProfile, type Profile } from "./profile.ts";

async function loadProfile(profilePath: string): Promise<Profile> {
  try {
    const contents = await readFile(profilePath, "utf8");
    return validateProfile(JSON.parse(contents) as unknown);
  } catch (error) {
    throw new Error(`Could not load profile at ${profilePath}: ${String(error)}`);
  }
}

function parseApplicationUrl(value: string | undefined): URL {
  if (!value) {
    throw new Error("Usage: npm start -- <application-url>");
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Provide a valid application URL.");
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("The application URL must use HTTP or HTTPS.");
  }
  return url;
}

async function main(): Promise<void> {
  const applicationUrl = parseApplicationUrl(process.argv[2]);
  const profilePath = resolve(process.env.PROFILE_PATH ?? "profile.json");
  const profile = await loadProfile(profilePath);

  let resumePath: string | undefined;
  if (profile.resume) {
    resumePath = isAbsolute(profile.resume)
      ? profile.resume
      : resolve(dirname(profilePath), profile.resume);
    await access(resumePath);
  }

  const browser = await chromium.launch({ headless: false });
  try {
    let page = await browser.newPage();
    await page.goto(applicationUrl.toString(), { waitUntil: "domcontentloaded" });
    const readline = createInterface({ input: stdin, output: stdout });
    try {
      console.log("The browser is ready. Navigate to the application page or sign in before autofill.");
      await readline.question("Press Enter here when you are ready to start autofill...");

      page = await openApplicationIfNeeded(page, profile);
      await fillApplication(page, profile, resumePath);

      console.log("Review the application in the browser. This tool will not submit it.");
      await readline.question("Press Enter here when you are ready to close the browser...");
    } finally {
      readline.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
