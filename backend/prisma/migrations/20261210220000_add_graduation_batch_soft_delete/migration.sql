-- AlterTable
ALTER TABLE `graduation_batches` ADD COLUMN `deleted_at` DATETIME(3) NULL;

-- CreateIndex
CREATE INDEX `graduation_batches_deleted_at_idx` ON `graduation_batches`(`deleted_at`);
