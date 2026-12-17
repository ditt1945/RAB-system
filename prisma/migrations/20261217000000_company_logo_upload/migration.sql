-- Logo perusahaan bisa diunggah sebagai file (disimpan di database), selain lewat URL
ALTER TABLE `company_settings`
    ADD COLUMN `logo_data` MEDIUMBLOB NULL,
    ADD COLUMN `logo_mime` VARCHAR(20) NULL,
    ADD COLUMN `logo_updated_at` DATETIME(3) NULL;
