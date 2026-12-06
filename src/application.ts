import { type Locator, type Page } from "playwright";
import { matchProfileField, normalize, type FieldInfo, type Profile } from "./profile.ts";

async function readFieldInfo(field: Locator): Promise<FieldInfo> {
  return field.evaluate((element) => {
    const control = element as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    const labels = control.labels
      ? Array.from(control.labels, (label) => label.innerText.trim())
      : [];

    return {
      type: control instanceof HTMLInputElement
        ? control.type
        : control instanceof HTMLSelectElement
          ? control.multiple
            ? "select-multiple"
            : "select-one"
          : "textarea",
      label: [
        ...labels,
        control.getAttribute("aria-label") ?? "",
        control.getAttribute("aria-labelledby")
          ? document.getElementById(control.getAttribute("aria-labelledby")!)?.innerText ?? ""
          : ""
      ]
        .filter(Boolean)
        .join(" "),
      name: control.name ?? "",
      id: control.id ?? "",
      placeholder: control.getAttribute("placeholder") ?? "",
      autocomplete: control.getAttribute("autocomplete") ?? ""
    };
  });
}

async function hasApplicationFields(page: Page, profile: Profile): Promise<boolean> {
  const fields = await page.locator("input, textarea, select").all();
  const fileFieldCount = await page.locator('input[type="file"]').count();

  for (const field of fields) {
    const info = await readFieldInfo(field);
    if (!(await field.isEnabled())) continue;

    if (info.type === "file" && profile.resume) {
      const fieldText = normalize([info.label, info.name, info.id, info.placeholder].join(" "));
      if (/\b(resume|cv|curriculum vitae)\b/.test(fieldText) || fileFieldCount === 1) {
        return true;
      }
    }

    if (await field.isVisible()) {
      if (matchProfileField(info, profile)) return true;
    }
  }

  return false;
}

async function findApplyAction(
  page: Page
): Promise<{ locator: Locator; opensNewPage: boolean } | undefined> {
  const actions = await page.locator('a, button, [role="button"], input[type="button"]').all();
  for (const action of actions) {
    if (!(await action.isVisible()) || !(await action.isEnabled())) continue;

    const info = await action.evaluate((element) => {
      const label =
        element.getAttribute("aria-label")?.trim() ||
        (element instanceof HTMLInputElement
          ? element.value
          : (element as HTMLElement).innerText.trim());
      const hasForm =
        element.closest("form") !== null ||
        (element instanceof HTMLButtonElement && element.form !== null) ||
        (element instanceof HTMLInputElement && element.form !== null);
      return {
        label,
        hasForm,
        isSubmit:
          (element instanceof HTMLButtonElement || element instanceof HTMLInputElement) &&
          element.type === "submit",
        disabled: element.getAttribute("aria-disabled") === "true",
        opensNewPage: element.getAttribute("target") === "_blank"
      };
    });

    const label = normalize(info.label);
    if (
      info.hasForm ||
      info.isSubmit ||
      info.disabled ||
      !/^apply(?: now| (?:for|to) .+| online)?$/.test(label)
    ) {
      continue;
    }

    return { locator: action, opensNewPage: info.opensNewPage };
  }
}

export async function openApplicationIfNeeded(page: Page, profile: Profile): Promise<Page> {
  if (await hasApplicationFields(page, profile)) return page;

  const action = await findApplyAction(page);
  if (!action) return page;

  const popupPromise = action.opensNewPage
    ? page.waitForEvent("popup", { timeout: 10_000 })
    : undefined;
  await action.locator.click();
  console.log("Clicked the Apply action to open the application.");

  if (popupPromise) {
    const popup = await popupPromise;
    await popup.waitForLoadState("domcontentloaded");
    return popup;
  }

  await page.waitForLoadState("domcontentloaded");
  return page;
}

async function selectMatchingOption(field: Locator, value: string): Promise<void> {
  const desired = normalize(value);
  const options = await field.locator("option").evaluateAll((elements) =>
    elements.map((element) => {
      const option = element as HTMLOptionElement;
      return {
        value: option.value,
        label: option.label || option.textContent?.trim() || "",
        disabled: option.disabled
      };
    })
  );
  const matchingOption = options.find((option) => {
    if (option.disabled || !option.value) return false;
    const label = normalize(option.label);
    return label === desired || label.startsWith(`${desired} `) || label.endsWith(` ${desired}`);
  });

  if (!matchingOption) {
    throw new Error(`No dropdown option matches "${value}".`);
  }
  await field.selectOption(matchingOption.value);
}

async function uploadResume(field: Locator, path: string): Promise<void> {
  await field.setInputFiles(path);
  console.log("Uploaded resume to a file field.");
}

export async function fillApplication(
  page: Page,
  profile: Profile,
  resumePath?: string
): Promise<void> {
  const fields = await page.locator("input, textarea, select").all();
  const fileFieldCount = await page.locator('input[type="file"]').count();
  let filled = 0;
  let failures = 0;
  let resumeUploaded = false;

  for (const field of fields) {
    const info = await readFieldInfo(field);
    if (!(await field.isEnabled())) continue;

    if (info.type === "file") {
      const fieldText = normalize([info.label, info.name, info.id, info.placeholder].join(" "));
      const isResumeField = /\b(resume|cv|curriculum vitae)\b/.test(fieldText);
      if (resumePath && !resumeUploaded && (isResumeField || fileFieldCount === 1)) {
        try {
          await uploadResume(field, resumePath);
          resumeUploaded = true;
        } catch (error) {
          failures += 1;
          console.error("Could not upload the resume:", error);
        }
      }
      continue;
    }

    if (!(await field.isVisible())) continue;
    if (["hidden", "submit", "button", "reset", "checkbox", "radio"].includes(info.type)) {
      continue;
    }
    if ((await field.inputValue()).trim()) continue;

    const value = matchProfileField(info, profile);
    if (!value) continue;

    try {
      if (info.type === "select-one" || info.type === "select-multiple") {
        await selectMatchingOption(field, value);
      } else {
        await field.fill(value);
      }
      filled += 1;
      console.log(`Filled: ${info.label || info.name || info.id || "unlabeled field"}`);
    } catch (error) {
      failures += 1;
      console.error(
        `Could not fill ${info.label || info.name || info.id || "an unlabeled field"}:`,
        error
      );
    }
  }

  console.log(`Autofill finished: ${filled} field(s) filled.`);
  if (resumePath && !resumeUploaded) {
    console.warn("No usable file input was found; the resume was not uploaded.");
  }
  if (failures > 0) {
    console.error(`${failures} field operation(s) failed. Review them manually.`);
  }
}
