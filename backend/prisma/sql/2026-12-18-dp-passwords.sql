-- Diamond Project password hashes (pbkdf2$<iter>$<salt>$<hash>) so members
-- who set a password there can use it here too.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "dpPasswordHash" TEXT;
