-- The tables of both apps, each in a database of its own. The indexes are those that our app has for the same questions.
CREATE TABLE company (id uuid PRIMARY KEY, name text NOT NULL UNIQUE);
CREATE TABLE member (id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES company, name text NOT NULL);
CREATE TABLE member_role (member_id uuid NOT NULL REFERENCES member, role text NOT NULL, PRIMARY KEY (member_id, role));
-- Only the hash is kept, so a copy of this table lets nobody in.
CREATE TABLE token (hash text PRIMARY KEY, member_id uuid NOT NULL REFERENCES member, ended_at timestamptz);
CREATE TABLE tent (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company,
  name varchar(80) NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL REFERENCES member,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES member
);
CREATE INDEX tent_of_company ON tent (company_id, id);
CREATE TABLE booking (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES company,
  tent_id uuid NOT NULL REFERENCES tent,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'booked',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL REFERENCES member,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES member
);
CREATE INDEX booking_of_company ON booking (company_id, id);
CREATE INDEX booking_of_tent ON booking (tent_id, starts_at);
-- Who changed what.
CREATE TABLE history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  company_id uuid NOT NULL REFERENCES company,
  member_id uuid NOT NULL REFERENCES member,
  action text NOT NULL,
  record_id uuid NOT NULL,
  version integer NOT NULL,
  change jsonb NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX history_of_record ON history (record_id, version);
