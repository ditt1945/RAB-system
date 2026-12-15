-- Riwayat import Master AHSP (pricelist / Excel) supaya tiap import bisa dibatalkan sendiri-sendiri
CREATE TABLE `import_batches` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT UNSIGNED NULL,
    `kind` VARCHAR(20) NOT NULL,
    `file_name` VARCHAR(255) NULL,
    `changes` JSON NOT NULL,
    `undone_at` DATETIME(3) NULL,
    `undo_result` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `import_batches_created_at_idx`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `import_batches` ADD CONSTRAINT `import_batches_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
