-- Marketplace polish: waitlists, consultation documents/summaries, comparison facts and reminders.
ALTER TABLE lawyer_profiles ADD COLUMN IF NOT EXISTS courts text[] NOT NULL DEFAULT '{}';
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS lawyer_summary text CHECK (length(lawyer_summary) <= 5000);
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS summary_updated_at timestamptz;

CREATE TABLE IF NOT EXISTS booking_documents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id  uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  uploaded_by uuid NOT NULL REFERENCES users(id),
  filename    text NOT NULL CHECK (length(filename) BETWEEN 1 AND 180),
  mime_type   text NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes  int NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 4194304),
  data        bytea NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS booking_documents_booking_idx ON booking_documents (booking_id, created_at);

CREATE TABLE IF NOT EXISTS waitlist_entries (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid REFERENCES users(id) ON DELETE SET NULL,
  email          text NOT NULL,
  phone          text,
  city           text NOT NULL,
  area           text,
  specialization text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  notified_at    timestamptz
);
CREATE INDEX IF NOT EXISTS waitlist_lookup_idx ON waitlist_entries (city, specialization, notified_at);

CREATE TABLE IF NOT EXISTS booking_reminders (
  booking_id  uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('day_before', 'fifteen_minutes')),
  sent_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (booking_id, kind)
);
