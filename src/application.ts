import { type Locator, type Page } from "playwright";
import { matchProfileField, normalize, type FieldInfo, type Profile } from "./profile.ts";
import { type SavedFieldValue, type SavedFormField } from "./application-store.ts";

export type InspectedField = {
  id: string;
  type: string;
  label: string;
  name: string;
  placeholder: string;
  autocomplete: string;
  options: string[];
  hasValue: boolean;
  needsValue: boolean;
  fillable: boolean;
};

export type FieldAssignment = {
  fieldId: string;
  value: string;
};

export type FieldFillResult = {
  filled: string[];
  skipped: Array<{ fieldId: string; reason: string }>;
  failed: Array<{ fieldId: string; error: string }>;
};

export async function captureVisibleFormFields(page: Page): Promise<SavedFormField[]> {
  const locators = await page.locator("input, textarea, select").all();
  const result: SavedFormField[] = [];

  for (const locator of locators) {
    const info = await readFieldInfo(locator);
    if (["hidden", "password", "submit", "button", "reset"].includes(info.type)) continue;

    const value = await locator.evaluate((element): SavedFieldValue | null => {
      if (element instanceof HTMLInputElement) {
        if (element.type === "file") {
          return Array.from(element.files ?? [], (file) => file.name);
        }
        if (element.type === "checkbox") return element.checked || null;
        if (element.type === "radio") return element.checked ? element.value : null;
        return element.value;
      }
      if (element instanceof HTMLSelectElement) {
        return element.multiple
          ? Array.from(element.selectedOptions, (option) => option.value).filter(Boolean)
          : element.value;
      }
      return (element as HTMLTextAreaElement).value;
    });

    const hasUploadedFile = info.type === "file" && Array.isArray(value) && value.length > 0;
    if (!value || (!(await locator.isVisible()) && !hasUploadedFile) || !(await locator.isEnabled())) {
      continue;
    }
    if (typeof value === "string" && !value.trim()) continue;
    if (Array.isArray(value) && value.length === 0) continue;

    result.push({
      label: info.label || info.name || info.id || "Unlabeled field",
      name: info.name,
      type: info.type,
      value
    });
  }
  return result;
}

async function readFieldInfo(field: Locator): Promise<FieldInfo> {
  return field.evaluate((element) => {
    const control = element as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
    const labels = control.labels
      ? Array.from(control.labels, (label) => label.innerText.trim())
      : [];
    const referencedText = (attribute: string): string =>
      (control.getAttribute(attribute) ?? "")
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.innerText.trim() ?? "")
        .filter(Boolean)
        .join(" ");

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
        referencedText("aria-labelledby"),
        referencedText("aria-describedby"),
        control.getAttribute("aria-description") ?? ""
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
  console.error("Clicked the Apply action to open the application.");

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

function canFillField(type: string): boolean {
  return (
    type === "textarea" ||
    type === "select-one" ||
    type === "select-multiple" ||
    ["text", "email", "url", "tel", "number", "date", "month", "week", "time", "datetime-local", "search"].includes(
      type
    )
  );
}

export class ApplicationFields {
  private inspectedUrl: string | undefined;
  private readonly inspected = new Map<
    string,
    { locator: Locator; fingerprint: string; fillable: boolean }
  >();

  invalidate(): void {
    this.inspected.clear();
    this.inspectedUrl = undefined;
  }

  async inspect(page: Page): Promise<InspectedField[]> {
    this.inspected.clear();
    this.inspectedUrl = page.url();

    const locators = await page.locator("input, textarea, select").all();
    const result: InspectedField[] = [];

    for (const [index, locator] of locators.entries()) {
      if (!(await locator.isVisible())) continue;

      const info = await readFieldInfo(locator);
      if (["hidden", "password", "submit", "button", "reset", "checkbox", "radio"].includes(info.type)) {
        continue;
      }

      const fieldId = `field-${index}`;
      const fillable = (await locator.isEnabled()) && canFillField(info.type);
      const options =
        info.type === "select-one" || info.type === "select-multiple"
          ? await locator.locator("option").evaluateAll((elements) =>
              elements
                .filter((element) => !(element as HTMLOptionElement).disabled)
                .map((element) => {
                  const option = element as HTMLOptionElement;
                  return option.label || option.textContent?.trim() || "";
                })
                .filter(Boolean)
            )
          : [];
      const hasValue = info.type === "file" ? false : Boolean((await locator.inputValue()).trim());

      this.inspected.set(fieldId, {
        locator,
        fingerprint: JSON.stringify(info),
        fillable
      });
      result.push({
        id: fieldId,
        type: info.type,
        label: info.label,
        name: info.name,
        placeholder: info.placeholder,
        autocomplete: info.autocomplete,
        options,
        hasValue,
        needsValue: fillable && !hasValue,
        fillable
      });
    }

    return result;
  }

  async fill(
    page: Page,
    assignments: FieldAssignment[],
    overwrite = false
  ): Promise<FieldFillResult> {
    if (this.inspectedUrl !== page.url()) {
      throw new Error("The page changed after inspection. Inspect the form again before filling.");
    }

    if (new Set(assignments.map(({ fieldId }) => fieldId)).size !== assignments.length) {
      throw new Error("Each field ID may only be assigned once per request.");
    }

    const targets = assignments.map((assignment) => {
      const target = this.inspected.get(assignment.fieldId);
      if (!target) {
        throw new Error(`Unknown field ID "${assignment.fieldId}". Inspect the form first.`);
      }
      if (!assignment.value.trim()) {
        throw new Error(`The value for "${assignment.fieldId}" cannot be empty.`);
      }
      if (!target.fillable) {
        throw new Error(`Field "${assignment.fieldId}" is not a supported fillable field.`);
      }
      return { assignment, target };
    });

    for (const { assignment, target } of targets) {
      const currentInfo = await readFieldInfo(target.locator);
      if (JSON.stringify(currentInfo) !== target.fingerprint) {
        throw new Error(`Field "${assignment.fieldId}" changed after inspection. Inspect again.`);
      }
      if (!(await target.locator.isVisible()) || !(await target.locator.isEnabled())) {
        throw new Error(`Field "${assignment.fieldId}" is no longer visible and enabled.`);
      }
    }

    const result: FieldFillResult = { filled: [], skipped: [], failed: [] };
    for (const { assignment, target } of targets) {
      const currentInfo = await readFieldInfo(target.locator);
      const currentValue = (await target.locator.inputValue()).trim();
      if (currentValue && !overwrite) {
        result.skipped.push({ fieldId: assignment.fieldId, reason: "Field already has a value." });
        continue;
      }

      try {
        if (currentInfo.type === "select-one" || currentInfo.type === "select-multiple") {
          await selectMatchingOption(target.locator, assignment.value);
        } else {
          if (currentValue && overwrite) {
            await target.locator.fill("");
          }
          await target.locator.fill(assignment.value);
        }
        result.filled.push(assignment.fieldId);
      } catch (error) {
        result.failed.push({
          fieldId: assignment.fieldId,
          error: error instanceof Error ? error.message : String(error)
        });
      }
    }

    return result;
  }
}

async function uploadResume(field: Locator, path: string): Promise<void> {
  await field.setInputFiles(path);
  console.error("Uploaded resume to a file field.");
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
      console.error(`Filled: ${info.label || info.name || info.id || "unlabeled field"}`);
    } catch (error) {
      failures += 1;
      console.error(
        `Could not fill ${info.label || info.name || info.id || "an unlabeled field"}:`,
        error
      );
    }
  }

  console.error(`Autofill finished: ${filled} field(s) filled.`);
  if (resumePath && !resumeUploaded) {
    console.warn("No usable file input was found; the resume was not uploaded.");
  }
  if (failures > 0) {
    console.error(`${failures} field operation(s) failed. Review them manually.`);
  }
}
