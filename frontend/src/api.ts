import type {
  AdminCleanupSpacesResponse,
  AdminCreateUserPayload,
  AdminReportFeedbackFilters,
  AdminReportFeedbackPage,
  AdminSpaceRecord,
  AdminUpdateSpacePayload,
  AdminUpdateUserPayload,
  AdminUserRecord,
  AuthTokenResponse,
  ChatSessionApiRecord,
  ChatSessionLinkedArtifact,
  ChatSessionUpsertPayload,
  GenerateInputFromUploadResponse,
  GenerateReportResponse,
  LinkedArtifactDetailResponse,
  PdfExportOptions,
  CapabilityConfigState,
  PublicAppConfig,
  AuthorizeReportRunPayload,
  CreateReportRunPayload,
  ReportAuthorizationPreview,
  ReportEvidenceRecord,
  ReportEvidenceResponse,
  ReportExportMode,
  ReportExportFormat,
  ReportFeedback,
  ReportFeedbackDraft,
  ReportRunCandidate,
  ReportRunMaterials,
  ReportRunEvent,
  ReportRunEventsPage,
  ReportRunPage,
  ReportRunView,
  UpdateCapabilityConfigsPayload,
  UserSummary,
} from "./types";

const API_BASE = import.meta.env.VITE_API_BASE || "";
const AUTH_TOKEN_STORAGE_KEY = "traffic-accident-auth-token";

export interface ApiErrorPayload {
  code: string;
  message: string;
  retryable: boolean;
  trace_id: string;
  details?: Record<string, unknown> | null;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  retryable: boolean;
  traceId?: string;
  details?: Record<string, unknown> | null;

  constructor(
    status: number,
    message: string,
    options: {
      code?: string;
      retryable?: boolean;
      traceId?: string;
      details?: Record<string, unknown> | null;
    } = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = options.code;
    this.retryable = options.retryable ?? false;
    this.traceId = options.traceId;
    this.details = options.details ?? null;
  }
}

export interface ReportStreamEvent {
  event: string;
  [key: string]: unknown;
}

export interface ReportRunStreamHandlers {
  onEvent?: (event: ReportRunEvent) => void;
}

export interface DownloadReportExportResult {
  blob: Blob;
  fileName: string;
}

export interface GenerateInputUploadRequest {
  files: File[];
  uploadManifest: {
    groups: Array<{
      category_id: string;
      category_label: string;
      category_subtitle?: string;
      sequence: number;
    }>;
    items: Array<{
      category_id: string;
      original_name: string;
      media_type: "image" | "video";
      sequence: number;
      group_sequence: number;
    }>;
  };
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw await buildApiError(response);
  }
  return response.json() as Promise<T>;
}

function getAuthToken(): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function persistAuthToken(token: string | null): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    if (token) {
      window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // 忽略本地存储不可用场景，保持 API 可继续工作。
  }
}

export function clearAuthToken(): void {
  persistAuthToken(null);
}

export async function logoutAccount(): Promise<void> {
  if (!hasAuthToken()) {
    return;
  }
  try {
    await authFetch(`${API_BASE}/api/v1/auth/logout`, {
      method: "POST",
    });
  } catch {
    // 网络异常时不阻断本地清理；媒体访问凭据和本地存储仍继续清除。
  }
}

export function hasAuthToken(): boolean {
  return Boolean(getAuthToken());
}

function buildAuthHeaders(headers?: HeadersInit): Headers {
  const normalized = new Headers(headers);
  const token = getAuthToken();
  if (token && !normalized.has("Authorization")) {
    normalized.set("Authorization", `Bearer ${token}`);
  }
  return normalized;
}

async function authFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = buildAuthHeaders(init.headers);
  return fetch(input, {
    ...init,
    headers,
  });
}

export async function login(
  username: string,
  password: string,
): Promise<AuthTokenResponse> {
  await clearChatSessionMediaAccess();
  const response = await fetch(`${API_BASE}/api/v1/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ username, password }),
  });
  const payload = await parseJsonResponse<AuthTokenResponse>(response);
  persistAuthToken(payload.access_token);
  return payload;
}

export async function register(
  username: string,
  password: string,
  displayName?: string,
): Promise<AuthTokenResponse> {
  await clearChatSessionMediaAccess();
  const response = await fetch(`${API_BASE}/api/v1/auth/register`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      username,
      password,
      display_name: displayName?.trim() || undefined,
    }),
  });
  const payload = await parseJsonResponse<AuthTokenResponse>(response);
  persistAuthToken(payload.access_token);
  return payload;
}

export async function fetchCurrentUser(): Promise<UserSummary> {
  const response = await authFetch(`${API_BASE}/api/v1/auth/me`, {
    method: "GET",
  });
  return parseJsonResponse<UserSummary>(response);
}

export async function fetchUserModelConfigs(): Promise<CapabilityConfigState> {
  const response = await authFetch(`${API_BASE}/api/v1/user/model-configs`, {
    method: "GET",
  });
  return parseJsonResponse<CapabilityConfigState>(response);
}

export async function updateUserModelConfigs(
  payload: UpdateCapabilityConfigsPayload,
): Promise<CapabilityConfigState> {
  const response = await authFetch(`${API_BASE}/api/v1/user/model-configs`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<CapabilityConfigState>(response);
}

export async function listAdminUsers(): Promise<AdminUserRecord[]> {
  const response = await authFetch(`${API_BASE}/api/v1/admin/users`, {
    method: "GET",
  });
  return parseJsonResponse<AdminUserRecord[]>(response);
}

export async function createAdminUser(
  payload: AdminCreateUserPayload,
): Promise<AdminUserRecord> {
  const response = await authFetch(`${API_BASE}/api/v1/admin/users`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<AdminUserRecord>(response);
}

export async function updateAdminUser(
  userId: string,
  payload: AdminUpdateUserPayload,
): Promise<AdminUserRecord> {
  const response = await authFetch(`${API_BASE}/api/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<AdminUserRecord>(response);
}

export async function deleteAdminUser(userId: string): Promise<void> {
  const response = await authFetch(`${API_BASE}/api/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    await parseJsonResponse<{ status: string }>(response);
  }
}

export async function listAdminSpaces(): Promise<AdminSpaceRecord[]> {
  const response = await authFetch(`${API_BASE}/api/v1/admin/spaces`, {
    method: "GET",
  });
  return parseJsonResponse<AdminSpaceRecord[]>(response);
}

export async function updateAdminSpace(
  sessionId: string,
  payload: AdminUpdateSpacePayload,
): Promise<AdminSpaceRecord> {
  const response = await authFetch(`${API_BASE}/api/v1/admin/spaces/${encodeURIComponent(sessionId)}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<AdminSpaceRecord>(response);
}

export async function deleteAdminSpace(sessionId: string): Promise<void> {
  const response = await authFetch(`${API_BASE}/api/v1/admin/spaces/${encodeURIComponent(sessionId)}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    await parseJsonResponse<{ status: string }>(response);
  }
}

export async function cleanupAdminOrphanSpaces(): Promise<AdminCleanupSpacesResponse> {
  const response = await authFetch(`${API_BASE}/api/v1/admin/spaces/cleanup-orphans`, {
    method: "POST",
  });
  return parseJsonResponse<AdminCleanupSpacesResponse>(response);
}

export async function generateInputFromUpload(file: File): Promise<GenerateInputFromUploadResponse> {
  const formData = new FormData();
  formData.append("file", file);
  formData.append(
    "upload_manifest",
    JSON.stringify({
      groups: [
        {
          category_id: "default_upload",
          category_label: "事故材料",
          sequence: 1,
        },
      ],
      items: [
        {
          category_id: "default_upload",
          original_name: file.name,
          media_type: file.type.startsWith("video/") ? "video" : "image",
          sequence: 1,
          group_sequence: 1,
        },
      ],
    }),
  );

  const response = await authFetch(`${API_BASE}/api/v1/inputs/generate-from-upload`, {
    method: "POST",
    body: formData,
  });
  return parseJsonResponse<GenerateInputFromUploadResponse>(response);
}

export async function generateInputFromUploads(
  payload: GenerateInputUploadRequest,
  sessionId?: string,
): Promise<GenerateInputFromUploadResponse> {
  const formData = new FormData();
  for (const file of payload.files) {
    formData.append("files", file);
  }
  formData.append("upload_manifest", JSON.stringify(payload.uploadManifest));
  if (sessionId) formData.append("session_id", sessionId);

  const response = await authFetch(`${API_BASE}/api/v1/inputs/generate-from-upload`, {
    method: "POST",
    body: formData,
  });
  return parseJsonResponse<GenerateInputFromUploadResponse>(response);
}

export async function generateReportFromConfirmedInput(
  accidentData: Record<string, unknown>,
  sessionId?: string,
): Promise<GenerateReportResponse> {
  const response = await authFetch(`${API_BASE}/api/v1/reports/generate`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      session_id: sessionId,
      accident_data: accidentData,
      persist_accident_data: true,
      persist_generated_input: false,
    }),
  });
  return parseJsonResponse<GenerateReportResponse>(response);
}

export async function generateReportFromConfirmedInputStream(
  accidentData: Record<string, unknown>,
  handlers: {
    onEvent?: (event: ReportStreamEvent) => void;
  } = {},
  sessionId?: string,
  signal?: AbortSignal,
): Promise<GenerateReportResponse> {
  const response = await authFetch(`${API_BASE}/api/v1/reports/generate/stream`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Accept": "text/event-stream",
    },
    signal,
    body: JSON.stringify({
      session_id: sessionId,
      accident_data: accidentData,
      persist_accident_data: true,
      persist_generated_input: false,
    }),
  });

  if (!response.ok) {
    throw await buildApiError(response);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error("报告流未返回可读取的数据流。");
  }

  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let finalPayload: GenerateReportResponse | null = null;

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";

    for (const chunk of chunks) {
      const parsed = parseSseChunk(chunk);
      if (!parsed) {
        continue;
      }
      handlers.onEvent?.(parsed);
      if (parsed.event === "error") {
        throw createApiErrorFromStreamEvent(parsed);
      }
      if (parsed.event === "final") {
        finalPayload = parsed.payload as GenerateReportResponse;
      }
    }
  }

  if (!finalPayload) {
    throw new Error("报告流提前结束，未收到最终结果。");
  }
  return finalPayload;
}

export async function fetchReportEvidence(sessionId: string): Promise<ReportEvidenceResponse> {
  const response = await authFetch(
    `${API_BASE}/api/v1/chat-sessions/${encodeURIComponent(sessionId)}/report-evidence`,
    { method: "GET" },
  );
  return parseJsonResponse<ReportEvidenceResponse>(response);
}

export async function saveReportEvidence(
  sessionId: string,
  expectedRevision: number,
  records: ReportEvidenceRecord[],
): Promise<ReportEvidenceResponse> {
  const response = await authFetch(
    `${API_BASE}/api/v1/chat-sessions/${encodeURIComponent(sessionId)}/report-evidence`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        expected_revision: expectedRevision,
        records: records.map(evidenceWriteRecord),
      }),
    },
  );
  return parseJsonResponse<ReportEvidenceResponse>(response);
}

export function evidenceWriteRecord(record: ReportEvidenceRecord): ReportEvidenceRecord {
  return {
    evidence_id: record.evidence_id,
    text: record.text,
    source_label: record.source_label,
    source_locator: record.source_locator,
    kind: record.kind,
    verification_status: record.verification_status,
    conflicts_with: record.conflicts_with,
    verification_note: record.verification_note,
    field_conflicts: record.field_conflicts,
  };
}

export async function createReportRun(payload: CreateReportRunPayload): Promise<ReportRunView> {
  const response = await authFetch(`${API_BASE}/api/v1/report-runs`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<ReportRunView>(response);
}

export async function listReportRuns(
  sessionId: string,
  options: { limit?: number; cursor?: string | null } = {},
): Promise<ReportRunPage> {
  const query = new URLSearchParams();
  query.set("session_id", sessionId);
  if (options.limit !== undefined) {
    query.set("limit", String(options.limit));
  }
  if (options.cursor) {
    query.set("cursor", options.cursor);
  }
  const response = await authFetch(`${API_BASE}/api/v1/report-runs?${query.toString()}`, {
    method: "GET",
  });
  return parseJsonResponse<ReportRunPage>(response);
}

export async function fetchReportRun(runId: string): Promise<ReportRunView> {
  const response = await authFetch(`${API_BASE}/api/v1/report-runs/${encodeURIComponent(runId)}`, {
    method: "GET",
  });
  return parseJsonResponse<ReportRunView>(response);
}

export async function fetchReportRunMaterials(runId: string): Promise<ReportRunMaterials> {
  const response = await authFetch(
    `${API_BASE}/api/v1/report-runs/${encodeURIComponent(runId)}/materials`,
    { method: "GET" },
  );
  return parseJsonResponse<ReportRunMaterials>(response);
}

export async function fetchReportRunCandidate(runId: string): Promise<ReportRunCandidate> {
  const response = await authFetch(
    `${API_BASE}/api/v1/report-runs/${encodeURIComponent(runId)}/candidate`,
    { method: "GET" },
  );
  return parseJsonResponse<ReportRunCandidate>(response);
}

export async function fetchAuthorizationPreview(runId: string): Promise<ReportAuthorizationPreview> {
  const response = await authFetch(
    `${API_BASE}/api/v1/report-runs/${encodeURIComponent(runId)}/authorization-preview`,
    { method: "GET" },
  );
  return parseJsonResponse<ReportAuthorizationPreview>(response);
}

export async function authorizeReportRun(
  runId: string,
  payload: AuthorizeReportRunPayload,
): Promise<ReportRunView> {
  const response = await authFetch(
    `${API_BASE}/api/v1/report-runs/${encodeURIComponent(runId)}/authorize`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  return parseJsonResponse<ReportRunView>(response);
}

export async function fetchReportRunEvents(
  runId: string,
  options: { afterSeq?: number; limit?: number } = {},
): Promise<ReportRunEventsPage> {
  const query = new URLSearchParams();
  if (options.afterSeq !== undefined) {
    query.set("after_seq", String(options.afterSeq));
  }
  if (options.limit !== undefined) {
    query.set("limit", String(options.limit));
  }
  const suffix = query.size ? `?${query.toString()}` : "";
  const response = await authFetch(
    `${API_BASE}/api/v1/report-runs/${encodeURIComponent(runId)}/events${suffix}`,
    { method: "GET" },
  );
  return parseJsonResponse<ReportRunEventsPage>(response);
}

export async function cancelReportRun(runId: string): Promise<ReportRunView> {
  const response = await authFetch(
    `${API_BASE}/api/v1/report-runs/${encodeURIComponent(runId)}/cancel`,
    { method: "POST" },
  );
  return parseJsonResponse<ReportRunView>(response);
}

async function streamReportRun(
  runId: string,
  action: "execute" | "resume",
  expectedVersion: number,
  handlers: ReportRunStreamHandlers,
  signal?: AbortSignal,
  retryUnknownRequests = false,
): Promise<void> {
  const endpoint = action === "execute" ? "execute/stream" : "resume/stream";
  const body = action === "execute"
    ? { expected_version: expectedVersion }
    : { expected_version: expectedVersion, retry_unknown_requests: retryUnknownRequests };
  const response = await authFetch(
    `${API_BASE}/api/v1/report-runs/${encodeURIComponent(runId)}/${endpoint}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      signal,
      body: JSON.stringify(body),
    },
  );
  if (!response.ok) {
    throw await buildApiError(response);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error("报告运行流未返回可读取的数据流。");
  }

  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  const emit = (chunk: string) => {
    const parsed = parseSseChunk(chunk);
    if (!parsed || typeof parsed.run_id !== "string" || typeof parsed.seq !== "number") {
      return;
    }
    const candidate = parsed as ReportStreamEvent & Partial<ReportRunEvent>;
    const data = candidate.data && typeof candidate.data === "object"
      ? candidate.data as Record<string, unknown>
      : {};
    const runId = candidate.run_id as string;
    const sequence = candidate.seq as number;
    handlers.onEvent?.({
      run_id: runId,
      seq: sequence,
      type: typeof candidate.type === "string" ? candidate.type : candidate.event || "message",
      state_version: typeof candidate.state_version === "number" ? candidate.state_version : 0,
      occurred_at: typeof candidate.occurred_at === "string" ? candidate.occurred_at : "",
      data,
    });
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split("\n\n");
      buffer = chunks.pop() ?? "";
      for (const chunk of chunks) {
        emit(chunk);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      emit(buffer);
    }
  } finally {
    reader.releaseLock();
  }
}

export function executeReportRunStream(
  runId: string,
  expectedVersion: number,
  handlers: ReportRunStreamHandlers = {},
  signal?: AbortSignal,
): Promise<void> {
  return streamReportRun(runId, "execute", expectedVersion, handlers, signal);
}

export function resumeReportRunStream(
  runId: string,
  expectedVersion: number,
  retryUnknownRequests: boolean,
  handlers: ReportRunStreamHandlers = {},
  signal?: AbortSignal,
): Promise<void> {
  return streamReportRun(
    runId,
    "resume",
    expectedVersion,
    handlers,
    signal,
    retryUnknownRequests,
  );
}

export async function downloadReportRunExport(
  runId: string,
  exportFormat: ReportExportFormat,
  mode: ReportExportMode,
): Promise<DownloadReportExportResult> {
  const query = new URLSearchParams({ mode });
  const response = await authFetch(
    `${API_BASE}/api/v1/report-runs/${encodeURIComponent(runId)}/exports/${exportFormat}?${query.toString()}`,
    { method: "GET" },
  );
  if (!response.ok) {
    throw await buildApiError(response);
  }
  return {
    blob: await response.blob(),
    fileName: parseDownloadFileName(
      response.headers.get("content-disposition"),
      `report-run-${runId}-${mode}.${exportFormat}`,
    ),
  };
}

export async function fetchReportRunFeedback(runId: string): Promise<ReportFeedback> {
  const response = await authFetch(
    `${API_BASE}/api/v1/report-runs/${encodeURIComponent(runId)}/feedback`,
    { method: "GET" },
  );
  return parseJsonResponse<ReportFeedback>(response);
}

export async function saveReportRunFeedback(
  runId: string,
  expectedRevision: number,
  draft: ReportFeedbackDraft,
): Promise<ReportFeedback> {
  const response = await authFetch(
    `${API_BASE}/api/v1/report-runs/${encodeURIComponent(runId)}/feedback`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expected_revision: expectedRevision, ...draft }),
    },
  );
  return parseJsonResponse<ReportFeedback>(response);
}

function adminFeedbackQuery(filters: AdminReportFeedbackFilters): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  return query.size ? `?${query.toString()}` : "";
}

export async function listAdminReportFeedback(
  filters: AdminReportFeedbackFilters = {},
): Promise<AdminReportFeedbackPage> {
  const response = await authFetch(
    `${API_BASE}/api/v1/admin/report-feedback${adminFeedbackQuery(filters)}`,
    { method: "GET" },
  );
  return parseJsonResponse<AdminReportFeedbackPage>(response);
}

export async function downloadAdminReportFeedback(
  filters: Pick<AdminReportFeedbackFilters, "verdict" | "tag"> = {},
): Promise<DownloadReportExportResult> {
  const response = await authFetch(
    `${API_BASE}/api/v1/admin/report-feedback/export${adminFeedbackQuery(filters)}`,
    { method: "GET" },
  );
  if (!response.ok) {
    throw await buildApiError(response);
  }
  return {
    blob: await response.blob(),
    fileName: parseDownloadFileName(response.headers.get("content-disposition"), "report-feedback.csv"),
  };
}

export async function downloadReportExport(
  traceId: string,
  exportFormat: ReportExportFormat,
  options?: PdfExportOptions,
): Promise<DownloadReportExportResult> {
  const query = new URLSearchParams();
  if (exportFormat === "pdf" && options) {
    if (options.coverTitle?.trim()) {
      query.set("cover_title", options.coverTitle.trim());
    }
    if (options.coverSubtitle?.trim()) {
      query.set("cover_subtitle", options.coverSubtitle.trim());
    }
    if (options.coverCompiledBy?.trim()) {
      query.set("cover_compiled_by", options.coverCompiledBy.trim());
    }
    if (options.coverDateMode) {
      query.set("cover_date_mode", options.coverDateMode);
    }
    if (options.coverDateText?.trim()) {
      query.set("cover_date_text", options.coverDateText.trim());
    }
  }

  const response = await authFetch(`${API_BASE}/api/v1/reports/${encodeURIComponent(traceId)}/exports/${exportFormat}${query.size ? `?${query.toString()}` : ""}`, {
    method: "GET",
  });

  if (!response.ok) {
    throw await buildApiError(response);
  }

  return {
    blob: await response.blob(),
    fileName: parseDownloadFileName(
      response.headers.get("content-disposition"),
      `traffic-accident-report-${traceId}.${exportFormat}`,
    ),
  };
}

export async function listChatSessions(): Promise<ChatSessionApiRecord[]> {
  const response = await authFetch(`${API_BASE}/api/v1/chat-sessions`, {
    method: "GET",
  });
  return parseJsonResponse<ChatSessionApiRecord[]>(response);
}

export async function fetchChatSession(sessionId: string): Promise<ChatSessionApiRecord> {
  const response = await authFetch(`${API_BASE}/api/v1/chat-sessions/${sessionId}`, {
    method: "GET",
  });
  return parseJsonResponse<ChatSessionApiRecord>(response);
}

export async function listChatSessionLinkedArtifacts(sessionId: string): Promise<ChatSessionLinkedArtifact[]> {
  const response = await authFetch(`${API_BASE}/api/v1/chat-sessions/${sessionId}/linked-artifacts`, {
    method: "GET",
  });
  return parseJsonResponse<ChatSessionLinkedArtifact[]>(response);
}

export async function fetchChatSessionLinkedArtifactDetail(
  sessionId: string,
  category: string,
): Promise<LinkedArtifactDetailResponse> {
  const response = await authFetch(`${API_BASE}/api/v1/chat-sessions/${sessionId}/linked-artifacts/${encodeURIComponent(category)}`, {
    method: "GET",
  });
  return parseJsonResponse<LinkedArtifactDetailResponse>(response);
}

export function buildChatSessionLinkedArtifactAssetUrl(
  sessionId: string,
  category: string,
  assetId: string,
): string {
  return `${API_BASE}/api/v1/chat-sessions/${sessionId}/linked-artifacts/${encodeURIComponent(category)}/assets/${encodeURIComponent(assetId)}`;
}

export async function authorizeChatSessionMedia(sessionId: string): Promise<void> {
  const response = await authFetch(`${API_BASE}/api/v1/chat-sessions/${encodeURIComponent(sessionId)}/media-access`, {
    method: "POST",
    credentials: "include",
  });
  await parseJsonResponse<{ status: string }>(response);
}

export async function clearChatSessionMediaAccess(): Promise<void> {
  const response = await fetch(`${API_BASE}/api/v1/chat-sessions/media-access`, {
    method: "DELETE",
    credentials: "include",
  });
  await parseJsonResponse<{ status: string }>(response);
}

export async function fetchPublicAppConfig(): Promise<PublicAppConfig> {
  const response = await authFetch(`${API_BASE}/api/v1/app-config`, {
    method: "GET",
  });
  return parseJsonResponse<PublicAppConfig>(response);
}

export async function createChatSession(
  payload: ChatSessionUpsertPayload,
  options: { keepalive?: boolean } = {},
): Promise<ChatSessionApiRecord> {
  const response = await authFetch(`${API_BASE}/api/v1/chat-sessions`, {
    method: "POST",
    keepalive: options.keepalive,
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<ChatSessionApiRecord>(response);
}

export async function updateChatSession(
  sessionId: string,
  payload: ChatSessionUpsertPayload,
  options: { keepalive?: boolean } = {},
): Promise<ChatSessionApiRecord> {
  const response = await authFetch(`${API_BASE}/api/v1/chat-sessions/${sessionId}`, {
    method: "PUT",
    keepalive: options.keepalive,
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  return parseJsonResponse<ChatSessionApiRecord>(response);
}

export async function deleteChatSession(sessionId: string): Promise<void> {
  const response = await authFetch(`${API_BASE}/api/v1/chat-sessions/${sessionId}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    await parseJsonResponse<{ status: string }>(response);
  }
}

function parseSseChunk(chunk: string): ReportStreamEvent | null {
  const lines = chunk.split(/\r?\n/);
  let eventName = "message";
  const dataLines: string[] = [];

  for (const line of lines) {
    if (!line.trim()) {
      continue;
    }
    if (line.startsWith("event:")) {
      eventName = line.slice("event:".length).trim() || "message";
      continue;
    }
    if (line.startsWith("data:")) {
      dataLines.push(line.slice("data:".length).trimStart());
    }
  }

  if (!dataLines.length) {
    return null;
  }

  const payload = JSON.parse(dataLines.join("\n")) as ReportStreamEvent;
  if (!payload.event) {
    payload.event = eventName;
  }
  return payload;
}

export function sendChatSessionSnapshot(payload: ChatSessionUpsertPayload): boolean {
  const serializedPayload = JSON.stringify(payload);
  const targetUrl = `${API_BASE}/api/v1/chat-sessions`;

  void authFetch(targetUrl, {
    method: "POST",
    keepalive: true,
    headers: {
      "Content-Type": "application/json",
    },
    body: serializedPayload,
  }).catch((error) => {
    console.warn("keepalive 会话快照同步失败。", error);
  });
  return false;
}

async function buildApiError(response: Response): Promise<ApiError> {
  const traceId = response.headers.get("X-Trace-Id") || undefined;
  try {
    const errorPayload = await response.json();
    return createApiErrorFromPayload(response.status, errorPayload, traceId);
  } catch {
    return new ApiError(response.status, `请求失败：${response.status}`, {
      retryable: response.status >= 500,
      traceId,
    });
  }
}

export function createApiErrorFromStreamEvent(event: ReportStreamEvent): ApiError {
  const normalized = parseApiErrorPayload(event);
  if (normalized) {
    return new ApiError(500, normalized.message, {
      code: normalized.code,
      retryable: normalized.retryable,
      traceId: normalized.trace_id,
      details: normalized.details ?? null,
    });
  }

  return new ApiError(500, String(event.message || "报告流处理失败。"));
}

export function createApiErrorFromPayload(
  status: number,
  payload: unknown,
  headerTraceId?: string,
): ApiError {
  let message = `请求失败：${status}`;
  let code: string | undefined;
  let retryable = status >= 500;
  let traceId = headerTraceId;
  let details: Record<string, unknown> | null | undefined;
  const normalized = parseApiErrorPayload(payload);
  if (normalized) {
    message = normalized.message;
    code = normalized.code;
    retryable = normalized.retryable;
    traceId = normalized.trace_id || traceId;
    details = normalized.details ?? null;
  } else if (payload && typeof payload === "object" && typeof (payload as { detail?: unknown }).detail === "string") {
    message = String((payload as { detail: string }).detail);
  }
  return new ApiError(status, message, {
    code,
    retryable,
    traceId,
    details,
  });
}

export function parseApiErrorPayload(payload: unknown): ApiErrorPayload | null {
  const direct = coerceApiErrorPayload(payload);
  if (direct) {
    return direct;
  }
  if (payload && typeof payload === "object" && "error" in payload) {
    return coerceApiErrorPayload((payload as { error?: unknown }).error);
  }
  return null;
}

function coerceApiErrorPayload(payload: unknown): ApiErrorPayload | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const candidate = payload as Record<string, unknown>;
  if (
    typeof candidate.code !== "string"
    || typeof candidate.message !== "string"
    || typeof candidate.retryable !== "boolean"
    || typeof candidate.trace_id !== "string"
  ) {
    return null;
  }
  return {
    code: candidate.code,
    message: candidate.message,
    retryable: candidate.retryable,
    trace_id: candidate.trace_id,
    details: typeof candidate.details === "object" && candidate.details !== null
      ? candidate.details as Record<string, unknown>
      : null,
  };
}

export function formatApiErrorMessage(error: unknown, fallbackMessage: string): string {
  let message = error instanceof Error ? error.message : fallbackMessage;
  if (error instanceof ApiError && error.retryable && !/重试|稍后/.test(message)) {
    message = `${message} 可稍后重试。`;
  }
  if (error instanceof ApiError && error.traceId) {
    return `${message}\n错误追踪号：${error.traceId}`;
  }
  return message;
}

function parseDownloadFileName(contentDisposition: string | null, fallback: string): string {
  if (!contentDisposition) {
    return fallback;
  }

  const encodedMatch = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (encodedMatch?.[1]) {
    try {
      return decodeURIComponent(encodedMatch[1]);
    } catch {
      return encodedMatch[1];
    }
  }

  const plainMatch = contentDisposition.match(/filename="([^"]+)"/i) || contentDisposition.match(/filename=([^;]+)/i);
  if (plainMatch?.[1]) {
    return plainMatch[1].trim();
  }

  return fallback;
}

/** 只复用该档案的原始上传，排除关键帧；缺少任何原件都不能静默重建。 */
export async function fetchOriginalUploads(sessionId: string, count: number) {
  const category = "images_and_keyframes";
  const detail = await fetchChatSessionLinkedArtifactDetail(sessionId, category);
  const originals = detail.assets.filter(asset => ["upload_image", "upload_video"].includes(asset.kind));
  if (originals.length !== count) throw new Error("原始资料不完整，已停止识别并保留原草稿。");
  const files: {file: File; groupId: string}[] = [];
  for (const asset of originals) {
    if (!asset.category_id) throw new Error("原始资料缺少分类，无法合并。");
    const response = await authFetch(buildChatSessionLinkedArtifactAssetUrl(sessionId, category, asset.asset_id));
    if (response.status !== 200) throw new Error("无法读取原始资料，请稍后重试。");
    const blob = await response.blob();
    if (!blob.size) throw new Error("原始资料为空，已停止识别。");
    files.push({groupId: asset.category_id, file: new File([blob], asset.file_name, {type: blob.type})});
  }
  return files;
}
