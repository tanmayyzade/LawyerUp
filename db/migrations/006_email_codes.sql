-- Verification codes go by email now (free), not SMS. A code is for one address and one purpose.
ALTER TABLE otp_codes RENAME COLUMN phone TO target;
ALTER INDEX otp_codes_phone_idx RENAME TO otp_codes_target_idx;
-- Purposes: 'register' (new account), 'reset' (forgot password).

-- Phone numbers are collected for the lawyer to call, not verified by SMS.
ALTER TABLE users ALTER COLUMN phone_verified SET DEFAULT false;
