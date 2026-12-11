import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { parse } from "yaml";
import { Ajv2020 } from "ajv/dist/2020.js";
const document = parse(readFileSync("backend/openapi.components.yaml", "utf8"));
const ajv = new Ajv2020({ strict: false, validateFormats: false });
ajv.addSchema({ $id: "preflight", components: document.components });
export function contract(name: "CheckResponse" | "CheckResult" | "PreviewResult" | "Evaluation" | "Summary" | "Error" | "GmailStatus" | "GmailReceipt" | "GmailDisconnect", value: unknown) {
  const validate = ajv.compile({
    $ref: `preflight#/components/schemas/${name}`,
  });
  assert.equal(validate(value), true, JSON.stringify(validate.errors));
}
