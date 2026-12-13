-- CreateEnum
CREATE TYPE "AttendanceImportStatus" AS ENUM ('UPLOADED', 'QUEUED', 'PROCESSING', 'EXTRACTION_COMPLETED', 'REVIEW_REQUIRED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AttendanceReviewStatus" AS ENUM ('DRAFT', 'IMPORTED', 'UNDER_REVIEW', 'PENDING_APPROVAL', 'APPROVED', 'RETURNED');

-- CreateEnum
CREATE TYPE "AttendanceAIJobStatus" AS ENUM ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "AttendanceApprovalAction" AS ENUM ('SUBMITTED', 'APPROVED', 'RETURNED', 'REVISION_CREATED');

-- CreateTable
CREATE TABLE "attendance_imports" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "period_year" INTEGER NOT NULL,
    "period_month" INTEGER NOT NULL,
    "status" "AttendanceImportStatus" NOT NULL DEFAULT 'UPLOADED',
    "uploaded_by_id" UUID NOT NULL,
    "cancelled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "attendance_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_documents" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "attendance_import_id" UUID NOT NULL,
    "original_file_name" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "file_size" INTEGER NOT NULL,
    "checksum" TEXT NOT NULL,
    "page_count" INTEGER,
    "uploaded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_ai_jobs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "attendance_import_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "status" "AttendanceAIJobStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error_message" TEXT,
    "started_at" TIMESTAMPTZ(3),
    "completed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_ai_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_extractions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "attendance_import_id" UUID NOT NULL,
    "job_id" UUID,
    "extraction_version" INTEGER NOT NULL,
    "raw_response" JSONB,
    "normalized_result" JSONB,
    "confidence_summary" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_extractions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_extraction_records" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "extraction_id" UUID NOT NULL,
    "work_date" DATE NOT NULL,
    "clock_in" TIMESTAMPTZ(3),
    "clock_out" TIMESTAMPTZ(3),
    "punches" JSONB NOT NULL DEFAULT '[]',
    "source_page" INTEGER,
    "source_row" INTEGER,
    "confidence" DOUBLE PRECISION NOT NULL,
    "uncertainty_notes" TEXT,

    CONSTRAINT "attendance_extraction_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_reconciliations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "attendance_import_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "schedule_version" INTEGER NOT NULL,
    "schedule_published_at" TIMESTAMPTZ(3),
    "analysis_snapshot" JSONB,
    "analysis_version" INTEGER NOT NULL DEFAULT 1,
    "status" "AttendanceReviewStatus" NOT NULL DEFAULT 'IMPORTED',
    "submitted_by_id" UUID,
    "approved_by_id" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "returned_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_reconciliations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_records" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "attendance_import_id" UUID NOT NULL,
    "reconciliation_id" UUID NOT NULL,
    "schedule_assignment_id" UUID,
    "work_date" DATE NOT NULL,
    "clock_in" TIMESTAMPTZ(3),
    "clock_out" TIMESTAMPTZ(3),
    "actual_minutes" INTEGER,
    "scheduled_minutes" INTEGER,
    "late_minutes" INTEGER NOT NULL DEFAULT 0,
    "early_departure_minutes" INTEGER NOT NULL DEFAULT 0,
    "overtime_candidate_minutes" INTEGER NOT NULL DEFAULT 0,
    "status" "AttendanceReviewStatus" NOT NULL DEFAULT 'DRAFT',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_discrepancies" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "attendance_record_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "resolution_status" TEXT NOT NULL DEFAULT 'OPEN',
    "resolution_notes" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_discrepancies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_corrections" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "attendance_record_id" UUID NOT NULL,
    "field_name" TEXT NOT NULL,
    "old_value" TEXT,
    "new_value" TEXT,
    "reason" TEXT NOT NULL,
    "corrected_by_id" UUID NOT NULL,
    "corrected_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_approvals" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "reconciliation_id" UUID NOT NULL,
    "action" "AttendanceApprovalAction" NOT NULL,
    "performed_by_id" UUID NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "attendance_imports_organization_id_employee_id_period_year__idx" ON "attendance_imports"("organization_id", "employee_id", "period_year", "period_month");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_documents_storage_key_key" ON "attendance_documents"("storage_key");

-- CreateIndex
CREATE INDEX "attendance_documents_attendance_import_id_idx" ON "attendance_documents"("attendance_import_id");

-- CreateIndex
CREATE INDEX "attendance_documents_organization_id_idx" ON "attendance_documents"("organization_id");

-- CreateIndex
CREATE INDEX "attendance_ai_jobs_attendance_import_id_idx" ON "attendance_ai_jobs"("attendance_import_id");

-- CreateIndex
CREATE INDEX "attendance_ai_jobs_organization_id_status_idx" ON "attendance_ai_jobs"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_extractions_attendance_import_id_extraction_vers_key" ON "attendance_extractions"("attendance_import_id", "extraction_version");

-- CreateIndex
CREATE INDEX "attendance_extraction_records_extraction_id_idx" ON "attendance_extraction_records"("extraction_id");

-- CreateIndex
CREATE INDEX "attendance_reconciliations_organization_id_employee_id_idx" ON "attendance_reconciliations"("organization_id", "employee_id");

-- CreateIndex
CREATE INDEX "attendance_records_organization_id_employee_id_work_date_idx" ON "attendance_records"("organization_id", "employee_id", "work_date");

-- CreateIndex
CREATE INDEX "attendance_discrepancies_attendance_record_id_idx" ON "attendance_discrepancies"("attendance_record_id");

-- CreateIndex
CREATE INDEX "attendance_corrections_attendance_record_id_idx" ON "attendance_corrections"("attendance_record_id");

-- CreateIndex
CREATE INDEX "attendance_approvals_reconciliation_id_idx" ON "attendance_approvals"("reconciliation_id");

-- AddForeignKey
ALTER TABLE "attendance_imports" ADD CONSTRAINT "attendance_imports_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_imports" ADD CONSTRAINT "attendance_imports_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_documents" ADD CONSTRAINT "attendance_documents_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_documents" ADD CONSTRAINT "attendance_documents_attendance_import_id_fkey" FOREIGN KEY ("attendance_import_id") REFERENCES "attendance_imports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_ai_jobs" ADD CONSTRAINT "attendance_ai_jobs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_ai_jobs" ADD CONSTRAINT "attendance_ai_jobs_attendance_import_id_fkey" FOREIGN KEY ("attendance_import_id") REFERENCES "attendance_imports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_extractions" ADD CONSTRAINT "attendance_extractions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_extractions" ADD CONSTRAINT "attendance_extractions_attendance_import_id_fkey" FOREIGN KEY ("attendance_import_id") REFERENCES "attendance_imports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_extractions" ADD CONSTRAINT "attendance_extractions_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "attendance_ai_jobs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_extraction_records" ADD CONSTRAINT "attendance_extraction_records_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_extraction_records" ADD CONSTRAINT "attendance_extraction_records_extraction_id_fkey" FOREIGN KEY ("extraction_id") REFERENCES "attendance_extractions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_reconciliations" ADD CONSTRAINT "attendance_reconciliations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_reconciliations" ADD CONSTRAINT "attendance_reconciliations_attendance_import_id_fkey" FOREIGN KEY ("attendance_import_id") REFERENCES "attendance_imports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_reconciliations" ADD CONSTRAINT "attendance_reconciliations_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_reconciliations" ADD CONSTRAINT "attendance_reconciliations_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "schedules"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_attendance_import_id_fkey" FOREIGN KEY ("attendance_import_id") REFERENCES "attendance_imports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_reconciliation_id_fkey" FOREIGN KEY ("reconciliation_id") REFERENCES "attendance_reconciliations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_schedule_assignment_id_fkey" FOREIGN KEY ("schedule_assignment_id") REFERENCES "shift_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_discrepancies" ADD CONSTRAINT "attendance_discrepancies_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_discrepancies" ADD CONSTRAINT "attendance_discrepancies_attendance_record_id_fkey" FOREIGN KEY ("attendance_record_id") REFERENCES "attendance_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_attendance_record_id_fkey" FOREIGN KEY ("attendance_record_id") REFERENCES "attendance_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_approvals" ADD CONSTRAINT "attendance_approvals_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_approvals" ADD CONSTRAINT "attendance_approvals_reconciliation_id_fkey" FOREIGN KEY ("reconciliation_id") REFERENCES "attendance_reconciliations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- At most one live (not cancelled) import per employee and period. Replacement goes through a cancel-and-create workflow.
CREATE UNIQUE INDEX "attendance_imports_live_period_key"
  ON "attendance_imports" ("organization_id", "employee_id", "period_year", "period_month")
  WHERE "cancelled_at" IS NULL;
