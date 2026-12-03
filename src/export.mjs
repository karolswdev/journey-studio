// A journey as a standalone Playwright test, for teams that want the code in their own suite.
import { locatorCode } from "./locators.mjs";
import { describeCheck, describeStep } from "./schema.mjs";

const q = JSON.stringify;

function value(text) {
  const parts = String(text ?? "").split(/\{\{\s*([\w.-]+)\s*\}\}/g);
  if (parts.length === 1) return q(parts[0]);
  return "`" + parts.map((p, i) => (i % 2 ? "${vars[" + q(p) + "]}" : p.replace(/[`\\$]/g, "\\$&"))).join("") + "`";
}

export function toPlaywright(journey, config = {}, { id = "journey", configImport = "../journey.config.mjs" } = {}) {
  const L = (spec) => locatorCode(spec, config);
  const lines = [];
  const hasSetup = !!journey.setup?.use;
  lines.push(`// Exported from Journey Studio: ${id}`, `import { test, expect } from "@playwright/test";`);
  if (hasSetup) lines.push(`import { startingData } from "journey-studio/playwright";`, `import config from ${q(configImport)};`);
  lines.push("", `test(${q(journey.name)}, async ({ page, context }) => {`);
  if (hasSetup) {
    lines.push(`  const { vars, cleanup } = await startingData(config, ${q(journey.setup)}, { page, context });`, `  try {`);
  }
  const pad = hasSetup ? "    " : "  ";
  const base = config.baseURL ?? "";
  lines.push(`${pad}await page.goto(${/\{\{/.test(journey.start) ? value(base + journey.start) : q(base + journey.start)});`);
  for (const step of journey.steps) {
    if (step.skip) continue;
    lines.push("", `${pad}// ${describeStep(step)}`);
    const t = step.target ? L(step.target) : null;
    switch (step.action) {
      case "click":
        lines.push(`${pad}await ${t}.click();`);
        break;
      case "fill":
        lines.push(`${pad}await ${t}.fill(${value(step.value)});`);
        break;
      case "press":
        lines.push(t ? `${pad}await ${t}.press(${q(step.key)});` : `${pad}await page.keyboard.press(${q(step.key)});`);
        break;
      case "select":
        lines.push(`${pad}await ${t}.selectOption({ label: ${value(step.value)} });`);
        break;
      case "check":
        lines.push(`${pad}await ${t}.check();`);
        break;
      case "uncheck":
        lines.push(`${pad}await ${t}.uncheck();`);
        break;
      case "hover":
        lines.push(`${pad}await ${t}.hover();`);
        break;
      case "goto":
        lines.push(`${pad}await page.goto(${value(base + step.url)});`);
        break;
    }
    for (const c of step.expect ?? []) {
      const note = c.label ? ` // ${describeCheck(c)}` : "";
      if (c.type === "text") lines.push(`${pad}await expect(page.getByText(${value(c.text)}${c.exact === false ? "" : ", { exact: true }"}).filter({ visible: true }).first()).toBeVisible();${note}`);
      else if (c.type === "url") lines.push(`${pad}await expect(page).toHaveURL(new RegExp(${q(c.url.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$")}));${note}`);
      else if (c.type === "visible") lines.push(`${pad}await expect(${L(c.target)}.first()).toBeVisible();${note}`);
      else if (c.type === "hidden") lines.push(`${pad}await expect(${L(c.target)}.first()).toBeHidden();${note}`);
      else if (c.type === "absent") lines.push(`${pad}await expect(page.getByText(${value(c.text)}${c.exact === false ? "" : ", { exact: true }"}).filter({ visible: true })).toHaveCount(0);${note}`);
      else if (c.type === "enabled") lines.push(`${pad}await expect(${L(c.target)}.first()).toBeEnabled();${note}`);
      else if (c.type === "disabled") lines.push(`${pad}await expect(${L(c.target)}.first()).toBeDisabled();${note}`);
      else lines.push(`${pad}await expect(${L(c.target)}.first()).toHaveValue(${value(c.value)});${note}`);
    }
  }
  if (hasSetup) lines.push(`  } finally {`, `    await cleanup();`, `  }`);
  lines.push(`});`, "");
  return lines.join("\n");
}
