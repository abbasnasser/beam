-- CreateEnum
CREATE TYPE "MonthlyShortfallPolicy" AS ENUM ('PAY_FULL', 'DEDUCT_ABSENCE', 'DEDUCT_ABSENCE_AND_LATENESS');

-- CreateEnum
CREATE TYPE "PayrollRunStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'RETURNED', 'APPROVED');

-- CreateEnum
CREATE TYPE "PayrollLineKind" AS ENUM ('BASE', 'OVERTIME', 'ABSENCE', 'LATENESS', 'UNPAID_LEAVE', 'ALLOWANCE', 'DEDUCTION');

-- CreateEnum
CREATE TYPE "PayrollAdjustmentType" AS ENUM ('EARNING', 'DEDUCTION');

-- CreateEnum
CREATE TYPE "PayrollApprovalAction" AS ENUM ('SUBMITTED', 'APPROVED', 'RETURNED');

-- CreateTable
CREATE TABLE "payroll_settings" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "overtime_multiplier" DECIMAL(5,2) NOT NULL,
    "monthly_shortfall_policy" "MonthlyShortfallPolicy" NOT NULL,
    "approved_leave_paid" BOOLEAN NOT NULL,
    "prorate_fixed_components" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payroll_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_runs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "period_year" SMALLINT NOT NULL,
    "period_month" SMALLINT NOT NULL,
    "status" "PayrollRunStatus" NOT NULL DEFAULT 'DRAFT',
    "settings_snapshot" JSONB NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "calculated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by_id" UUID NOT NULL,
    "submitted_by_id" UUID,
    "approved_by_id" UUID,
    "approved_at" TIMESTAMPTZ(3),
    "returned_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "currency" CHAR(3),
    "gross_pay" DECIMAL(14,2) NOT NULL,
    "total_deductions" DECIMAL(14,2) NOT NULL,
    "net_pay" DECIMAL(14,2) NOT NULL,
    "worked_minutes" INTEGER NOT NULL,
    "overtime_minutes" INTEGER NOT NULL,
    "issues" JSONB NOT NULL DEFAULT '[]',
    "excluded_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payroll_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_lines" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "position" SMALLINT NOT NULL,
    "kind" "PayrollLineKind" NOT NULL,
    "label" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "taxable" BOOLEAN,
    "source" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "payroll_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_adjustments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "type" "PayrollAdjustmentType" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "reason" TEXT NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_approvals" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "action" "PayrollApprovalAction" NOT NULL,
    "performed_by_id" UUID NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payroll_settings_organization_id_key" ON "payroll_settings"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_organization_id_period_year_period_month_key" ON "payroll_runs"("organization_id", "period_year", "period_month");

-- CreateIndex
CREATE INDEX "payroll_items_organization_id_idx" ON "payroll_items"("organization_id");

-- CreateIndex
CREATE INDEX "payroll_items_employee_id_idx" ON "payroll_items"("employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_items_run_id_employee_id_key" ON "payroll_items"("run_id", "employee_id");

-- CreateIndex
CREATE INDEX "payroll_lines_organization_id_idx" ON "payroll_lines"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_lines_item_id_position_key" ON "payroll_lines"("item_id", "position");

-- CreateIndex
CREATE INDEX "payroll_adjustments_item_id_idx" ON "payroll_adjustments"("item_id");

-- CreateIndex
CREATE INDEX "payroll_adjustments_organization_id_idx" ON "payroll_adjustments"("organization_id");

-- CreateIndex
CREATE INDEX "payroll_approvals_run_id_idx" ON "payroll_approvals"("run_id");

-- CreateIndex
CREATE INDEX "payroll_approvals_organization_id_idx" ON "payroll_approvals"("organization_id");

-- AddForeignKey
ALTER TABLE "payroll_settings" ADD CONSTRAINT "payroll_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_items" ADD CONSTRAINT "payroll_items_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_items" ADD CONSTRAINT "payroll_items_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "payroll_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_items" ADD CONSTRAINT "payroll_items_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "payroll_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "payroll_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_approvals" ADD CONSTRAINT "payroll_approvals_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_approvals" ADD CONSTRAINT "payroll_approvals_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "payroll_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Value checks.
ALTER TABLE "payroll_settings" ADD CONSTRAINT "payroll_settings_multiplier_check" CHECK ("overtime_multiplier" >= 0);
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_month_check" CHECK ("period_month" BETWEEN 1 AND 12);
ALTER TABLE "payroll_adjustments" ADD CONSTRAINT "payroll_adjustments_amount_check" CHECK ("amount" > 0);

-- An approved payroll run is final. These triggers hold even if application code is wrong.
CREATE FUNCTION "payroll_run_locked"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'APPROVED' THEN
    RAISE EXCEPTION 'approved payroll runs cannot be changed';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "payroll_runs_locked_trg"
  BEFORE UPDATE OR DELETE ON "payroll_runs"
  FOR EACH ROW EXECUTE FUNCTION "payroll_run_locked"();

CREATE FUNCTION "payroll_item_locked"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND EXISTS (
    SELECT 1 FROM "payroll_runs" WHERE "id" = OLD.run_id AND "status" = 'APPROVED'
  ) THEN
    RAISE EXCEPTION 'approved payroll runs cannot be changed';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF EXISTS (SELECT 1 FROM "payroll_runs" WHERE "id" = NEW.run_id AND "status" = 'APPROVED') THEN
    RAISE EXCEPTION 'approved payroll runs cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "payroll_items_locked_trg"
  BEFORE INSERT OR UPDATE OR DELETE ON "payroll_items"
  FOR EACH ROW EXECUTE FUNCTION "payroll_item_locked"();

CREATE FUNCTION "payroll_item_child_locked"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND EXISTS (
    SELECT 1 FROM "payroll_items" i JOIN "payroll_runs" r ON r."id" = i."run_id"
    WHERE i."id" = OLD.item_id AND r."status" = 'APPROVED'
  ) THEN
    RAISE EXCEPTION 'approved payroll runs cannot be changed';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  IF EXISTS (
    SELECT 1 FROM "payroll_items" i JOIN "payroll_runs" r ON r."id" = i."run_id"
    WHERE i."id" = NEW.item_id AND r."status" = 'APPROVED'
  ) THEN
    RAISE EXCEPTION 'approved payroll runs cannot be changed';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "payroll_lines_locked_trg"
  BEFORE INSERT OR UPDATE OR DELETE ON "payroll_lines"
  FOR EACH ROW EXECUTE FUNCTION "payroll_item_child_locked"();

CREATE TRIGGER "payroll_adjustments_locked_trg"
  BEFORE INSERT OR UPDATE OR DELETE ON "payroll_adjustments"
  FOR EACH ROW EXECUTE FUNCTION "payroll_item_child_locked"();
