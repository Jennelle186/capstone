export type ExtractionSchemaStatus = "draft" | "active" | "archived";

export type ExtractionSchemaFieldType = "string" | "number" | "integer" | "boolean" | "select" | "multi-select";

export interface FieldOption {
    value: string;
    label: string;
}

export interface BucketConfig {
    min?: number | null;
    max?: number | null;
    label: string;
}

export interface ComputationConfig {
    operation: "average" | "sum" | "max" | "min";
    dependencies: string[];
}

export interface ExtractionSchemaField {
    id: string;
    key: string;
    type: ExtractionSchemaFieldType;
    description: string;
    required: boolean;
    readOnly?: boolean;
    ui_component?: string | null;
    hierarchy_level?: number;
    parent_field_id?: string | null;
    options?: FieldOption[] | null;
    section_id?: string | null;
    section_title?: string | null;
    is_analytics?: boolean;
    analytics_mode?: "distribution" | "numeric_summary" | "boolean_summary" | "bucketized" | null;
    analytics_group?: string | null;
    analytics_label?: string | null;
    canonical_key?: string | null;
    buckets?: BucketConfig[] | null;
    is_computed?: boolean;
    computation?: ComputationConfig | null;
}

export interface ExtractionSchemaRecord {
    id: string;
    name: string;
    version_label: string | null;
    effective_date: string | null;
    description: string | null;
    schema_json: Record<string, unknown>;
    fields_json: ExtractionSchemaField[];
    document_type_id: string | null;
    status: ExtractionSchemaStatus;
    source_file_name: string | null;
    generation_prompt: string | null;
    has_sample?: boolean;
    sample_content_type?: string | null;
    created_at: string;
    updated_at: string;
}

export interface ExtractionSchemaPayload {
    name: string;
    version_label: string | null;
    effective_date: string | null;
    description: string | null;
    schema_json: Record<string, unknown>;
    fields_json: ExtractionSchemaField[];
    document_type_id: string | null;
    status: ExtractionSchemaStatus;
    source_file_name: string | null;
    generation_prompt: string | null;
    sample_file_key?: string | null;
}

export interface SampleCleanupSummary {
    dry_run: boolean;
    scanned: number;
    orphaned_count: number;
    deleted_count: number;
    failed_keys: string[];
    orphaned_keys: string[];
}

export interface ExtractionSchemaSampleUrlResponse {
  url: string;
  expires_in: number;
}

/** The builder's preview of the sample file. The link expires, so it is fetched again before then. */
export interface SamplePreviewState {
  url: string | null;
  error: string;
  loading: boolean;
  /** When the signed link stops working, in milliseconds since the epoch. */
  expiresAt?: number;
}

export interface ExtractionSchemaGenerateResponse {
    schema_json: Record<string, unknown>;
    fields_json: ExtractionSchemaField[];
    file_id: string;
    source_file_name: string | null;
    document_type_id?: string | null;
    effective_date?: string | null;
}

export interface SandboxClassificationResult {
    document_type_id: string | null;
    document_type_name: string;
    document_type_code: string;
    confidence: number;
    reasoning: string;
    /** The classification request failed, as opposed to finding no matching type. */
    failed?: boolean;
}

export interface SandboxSchemaInfo {
    /** Empty for an unsaved draft. */
    id: string;
    name: string;
    /** "open": the schema open in the builder, saved or not. "active": the document type's active schema. */
    source?: "open" | "active";
    /** The document type the schema is for. Null for a draft with no document type yet. */
    document_type_id?: string | null;
    document_type_name?: string;
}

export interface SandboxFieldResult {
    key: string;
    label: string;
    type: string;
    value: string;
    confidence: number;
    /** Worked out from other fields, not read from the document. */
    is_computed?: boolean;
}

export interface SandboxExtractionResponse {
    classification: SandboxClassificationResult;
    schema_info: SandboxSchemaInfo | null;
    fields: SandboxFieldResult[];
    /** Reading the fields failed, so the empty field list does not mean the schema found nothing. */
    extraction_failed?: boolean;
}
