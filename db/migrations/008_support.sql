CREATE TABLE support_requests (
  id bigserial PRIMARY KEY,
  email text NOT NULL,
  subject text NOT NULL,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
