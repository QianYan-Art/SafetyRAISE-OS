import type { AuthorizeReportRunPayload, ReportAuthorizationPreview, ReportEvidenceRecord } from "./types";

export const RUN_TERMINAL_STATES = new Set(["published", "needs_review", "cancelled", "failed", "budget_exhausted"]);

export function createEvidenceId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16);
    const value = character === "x" ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

export function createEmptyEvidenceRecord(): ReportEvidenceRecord {
  return {
    evidence_id: createEvidenceId(),
    text: "",
    source_label: "",
    source_locator: "",
    kind: "observation",
    verification_status: "unverified",
    conflicts_with: [],
    verification_note: "",
    field_conflicts: [],
  };
}

export function parseAccidentData(json: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error("事故输入不是有效 JSON。");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("事故输入必须是非数组 JSON 对象。");
  }
  if (Object.keys(parsed as Record<string, unknown>).length === 0) {
    throw new Error("事故输入不能为空对象。");
  }
  return parsed as Record<string, unknown>;
}

export function buildAuthorizationPayload(
  preview: ReportAuthorizationPreview,
): AuthorizeReportRunPayload {
  return {
    snapshot_digest: preview.snapshot_digest,
    endpoint_profile_digest: preview.endpoint_profile_digest,
    approved_knowledge_manifest_digest: preview.approved_knowledge_manifest_digest,
    confirmed: true,
  };
}
