-- Add role column to users to separate Customer ('USER') and Organizer/Admin ('ADMIN')
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'USER'
  CHECK (role IN ('USER', 'ADMIN'));
