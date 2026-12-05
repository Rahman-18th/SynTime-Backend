-- AlterTable
ALTER TABLE "attendances"
ADD COLUMN "check_in_photo_path" TEXT,
ADD COLUMN "check_out_photo_path" TEXT,
ADD COLUMN "is_mocked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "device_id" TEXT;
