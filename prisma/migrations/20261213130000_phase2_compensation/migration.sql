-- CreateEnum
CREATE TYPE "SalaryType" AS ENUM ('MONTHLY', 'HOURLY', 'DAILY', 'CUSTOM');

-- CreateEnum
CREATE TYPE "CompensationStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "ComponentType" AS ENUM ('ALLOWANCE', 'DEDUCTION');

-- CreateEnum
CREATE TYPE "CalculationMethod" AS ENUM ('FIXED_AMOUNT', 'PER_HOUR', 'PER_DAY', 'PERCENTAGE', 'MULTIPLIER', 'FORMULA');

-- CreateEnum
CREATE TYPE "RoundingMode" AS ENUM ('HALF_UP', 'DOWN', 'UP');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "EmployeeEventType" ADD VALUE 'COMPENSATION_CHANGED';
ALTER TYPE "EmployeeEventType" ADD VALUE 'COMPONENT_ASSIGNED';
ALTER TYPE "EmployeeEventType" ADD VALUE 'COMPONENT_ENDED';

-- AlterTable
ALTER TABLE "organization_settings" ADD COLUMN     "available_currencies" TEXT[] DEFAULT ARRAY['USD']::TEXT[],
ADD COLUMN     "enabled_salary_types" "SalaryType"[] DEFAULT ARRAY['MONTHLY', 'HOURLY', 'DAILY', 'CUSTOM']::"SalaryType"[],
ADD COLUMN     "standard_daily_hours" DECIMAL(4,2) NOT NULL DEFAULT 8,
ADD COLUMN     "standard_monthly_hours" DECIMAL(6,2) NOT NULL DEFAULT 160;

-- CreateTable
CREATE TABLE "compensation_profiles" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "salary_type" "SalaryType" NOT NULL,
    "base_amount" DECIMAL(14,2) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_until" DATE,
    "status" "CompensationStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "compensation_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compensation_components" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "component_type" "ComponentType" NOT NULL,
    "calculation_method" "CalculationMethod" NOT NULL,
    "default_value" DECIMAL(14,4) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "taxable" BOOLEAN NOT NULL DEFAULT false,
    "allow_method_override" BOOLEAN NOT NULL DEFAULT false,
    "status" "CompensationStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "compensation_components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compensation_rules" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "component_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "formula" TEXT NOT NULL,
    "input_variables" TEXT[],
    "conditions" JSONB NOT NULL DEFAULT '[]',
    "rounding_mode" "RoundingMode" NOT NULL DEFAULT 'HALF_UP',
    "rounding_scale" SMALLINT NOT NULL DEFAULT 2,
    "priority" SMALLINT NOT NULL DEFAULT 100,
    "effective_from" DATE NOT NULL,
    "effective_until" DATE,
    "status" "CompensationStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "compensation_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_compensation_assignments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "component_id" UUID NOT NULL,
    "assigned_value" DECIMAL(14,4) NOT NULL,
    "calculation_method_override" "CalculationMethod",
    "effective_from" DATE NOT NULL,
    "effective_until" DATE,
    "status" "CompensationStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "employee_compensation_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "compensation_profiles_employee_id_effective_from_idx" ON "compensation_profiles"("employee_id", "effective_from");

-- CreateIndex
CREATE INDEX "compensation_profiles_organization_id_idx" ON "compensation_profiles"("organization_id");

-- CreateIndex
CREATE INDEX "compensation_components_organization_id_status_idx" ON "compensation_components"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "compensation_components_organization_id_code_key" ON "compensation_components"("organization_id", "code");

-- CreateIndex
CREATE INDEX "compensation_rules_component_id_status_priority_idx" ON "compensation_rules"("component_id", "status", "priority");

-- CreateIndex
CREATE INDEX "compensation_rules_organization_id_idx" ON "compensation_rules"("organization_id");

-- CreateIndex
CREATE INDEX "employee_compensation_assignments_employee_id_component_id__idx" ON "employee_compensation_assignments"("employee_id", "component_id", "effective_from");

-- CreateIndex
CREATE INDEX "employee_compensation_assignments_organization_id_idx" ON "employee_compensation_assignments"("organization_id");

-- AddForeignKey
ALTER TABLE "compensation_profiles" ADD CONSTRAINT "compensation_profiles_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compensation_profiles" ADD CONSTRAINT "compensation_profiles_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compensation_components" ADD CONSTRAINT "compensation_components_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compensation_rules" ADD CONSTRAINT "compensation_rules_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compensation_rules" ADD CONSTRAINT "compensation_rules_component_id_fkey" FOREIGN KEY ("component_id") REFERENCES "compensation_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_compensation_assignments" ADD CONSTRAINT "employee_compensation_assignments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_compensation_assignments" ADD CONSTRAINT "employee_compensation_assignments_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_compensation_assignments" ADD CONSTRAINT "employee_compensation_assignments_component_id_fkey" FOREIGN KEY ("component_id") REFERENCES "compensation_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
