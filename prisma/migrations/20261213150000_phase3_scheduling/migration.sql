-- CreateEnum
CREATE TYPE "ShiftType" AS ENUM ('DAY', 'NIGHT', 'OVERNIGHT', 'CUSTOM', 'FLEXIBLE', 'NON_WORKING');

-- CreateEnum
CREATE TYPE "ShiftTemplateStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "ScheduleStatus" AS ENUM ('DRAFT', 'REVIEW', 'PENDING_APPROVAL', 'APPROVED', 'PUBLISHED', 'RETURNED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ScheduleApprovalAction" AS ENUM ('SUBMITTED', 'APPROVED', 'RETURNED', 'PUBLISHED', 'REVISION_CREATED');

-- CreateEnum
CREATE TYPE "AssignmentSource" AS ENUM ('MANUAL', 'GENERATED');

-- CreateEnum
CREATE TYPE "LeaveStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "GenerationStatus" AS ENUM ('COMPLETED', 'INFEASIBLE', 'FAILED');

-- AlterTable
ALTER TABLE "organization_settings" ADD COLUMN     "schedule_separation_of_duties" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "schedule_time_zone" TEXT NOT NULL DEFAULT 'UTC';

-- CreateTable
CREATE TABLE "shift_templates" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "start_time" VARCHAR(5) NOT NULL,
    "end_time" VARCHAR(5) NOT NULL,
    "break_minutes" INTEGER NOT NULL DEFAULT 0,
    "paid_break_minutes" INTEGER NOT NULL DEFAULT 0,
    "shift_type" "ShiftType" NOT NULL,
    "status" "ShiftTemplateStatus" NOT NULL DEFAULT 'ACTIVE',
    "color" VARCHAR(7) NOT NULL DEFAULT '#84cc16',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shift_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedules" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "year" SMALLINT NOT NULL,
    "month" SMALLINT NOT NULL,
    "version" SMALLINT NOT NULL DEFAULT 1,
    "status" "ScheduleStatus" NOT NULL DEFAULT 'DRAFT',
    "created_by_id" UUID,
    "submitted_by_id" UUID,
    "approved_by_id" UUID,
    "published_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shift_assignments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "shift_template_id" UUID NOT NULL,
    "work_date" DATE NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "paid_minutes" INTEGER NOT NULL,
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "source" "AssignmentSource" NOT NULL DEFAULT 'MANUAL',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shift_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_availability" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "max_monthly_minutes" INTEGER,
    "contractual_monthly_minutes" INTEGER,
    "min_rest_minutes" INTEGER NOT NULL DEFAULT 660,
    "max_consecutive_days" SMALLINT NOT NULL DEFAULT 6,
    "preferred_weekdays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "unavailable_dates" DATE[] DEFAULT ARRAY[]::DATE[],
    "preferred_shift_types" "ShiftType"[] DEFAULT ARRAY[]::"ShiftType"[],
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "employee_availability_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_requests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "status" "LeaveStatus" NOT NULL DEFAULT 'PENDING',
    "reason" TEXT,
    "decided_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staffing_requirements" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "department_id" UUID NOT NULL,
    "shift_template_id" UUID NOT NULL,
    "job_type_id" UUID,
    "weekday" SMALLINT,
    "min_headcount" SMALLINT NOT NULL,
    "max_headcount" SMALLINT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staffing_requirements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedule_approvals" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "action" "ScheduleApprovalAction" NOT NULL,
    "actor_user_id" UUID,
    "comment" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "schedule_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schedule_generation_jobs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "requested_by_id" UUID,
    "status" "GenerationStatus" NOT NULL,
    "summary" JSONB NOT NULL DEFAULT '{}',
    "result" JSONB,
    "duration_ms" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "schedule_generation_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "shift_templates_organization_id_status_idx" ON "shift_templates"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "shift_templates_organization_id_code_key" ON "shift_templates"("organization_id", "code");

-- CreateIndex
CREATE INDEX "schedules_organization_id_status_idx" ON "schedules"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "schedules_organization_id_department_id_year_month_version_key" ON "schedules"("organization_id", "department_id", "year", "month", "version");

-- CreateIndex
CREATE INDEX "shift_assignments_employee_id_starts_at_idx" ON "shift_assignments"("employee_id", "starts_at");

-- CreateIndex
CREATE INDEX "shift_assignments_organization_id_schedule_id_idx" ON "shift_assignments"("organization_id", "schedule_id");

-- CreateIndex
CREATE UNIQUE INDEX "shift_assignments_schedule_id_employee_id_work_date_key" ON "shift_assignments"("schedule_id", "employee_id", "work_date");

-- CreateIndex
CREATE UNIQUE INDEX "employee_availability_employee_id_key" ON "employee_availability"("employee_id");

-- CreateIndex
CREATE INDEX "employee_availability_organization_id_idx" ON "employee_availability"("organization_id");

-- CreateIndex
CREATE INDEX "leave_requests_employee_id_status_start_date_idx" ON "leave_requests"("employee_id", "status", "start_date");

-- CreateIndex
CREATE INDEX "leave_requests_organization_id_idx" ON "leave_requests"("organization_id");

-- CreateIndex
CREATE INDEX "staffing_requirements_organization_id_department_id_idx" ON "staffing_requirements"("organization_id", "department_id");

-- CreateIndex
CREATE INDEX "schedule_approvals_schedule_id_created_at_idx" ON "schedule_approvals"("schedule_id", "created_at");

-- CreateIndex
CREATE INDEX "schedule_generation_jobs_schedule_id_created_at_idx" ON "schedule_generation_jobs"("schedule_id", "created_at");

-- AddForeignKey
ALTER TABLE "shift_templates" ADD CONSTRAINT "shift_templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_assignments" ADD CONSTRAINT "shift_assignments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_assignments" ADD CONSTRAINT "shift_assignments_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_assignments" ADD CONSTRAINT "shift_assignments_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_assignments" ADD CONSTRAINT "shift_assignments_shift_template_id_fkey" FOREIGN KEY ("shift_template_id") REFERENCES "shift_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_availability" ADD CONSTRAINT "employee_availability_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_availability" ADD CONSTRAINT "employee_availability_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staffing_requirements" ADD CONSTRAINT "staffing_requirements_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staffing_requirements" ADD CONSTRAINT "staffing_requirements_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staffing_requirements" ADD CONSTRAINT "staffing_requirements_shift_template_id_fkey" FOREIGN KEY ("shift_template_id") REFERENCES "shift_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staffing_requirements" ADD CONSTRAINT "staffing_requirements_job_type_id_fkey" FOREIGN KEY ("job_type_id") REFERENCES "job_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_approvals" ADD CONSTRAINT "schedule_approvals_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_approvals" ADD CONSTRAINT "schedule_approvals_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_generation_jobs" ADD CONSTRAINT "schedule_generation_jobs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "schedule_generation_jobs" ADD CONSTRAINT "schedule_generation_jobs_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
