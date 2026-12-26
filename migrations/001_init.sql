CREATE TABLE accounts (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE CHECK (email = lower(email) AND length(email) <= 200),
  password_hash text NOT NULL,
  pin_hash      text,                       -- protects the adult profiles
  is_admin      boolean NOT NULL DEFAULT false
);
CREATE TABLE profiles (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 30),
  max_age       int  NOT NULL CHECK (max_age IN (6, 12, 18)),
  daily_minutes int  CHECK (daily_minutes BETWEEN 5 AND 600),
  UNIQUE (account_id, id)
);
-- The profile lives in the session and not in a cookie, so a child cannot switch it in the browser.
CREATE TABLE auth_sessions (
  token_hash text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  profile_id uuid,
  expires_at timestamptz NOT NULL,
  FOREIGN KEY (account_id, profile_id) REFERENCES profiles (account_id, id) ON DELETE SET NULL (profile_id)
);
CREATE TABLE rate_limits (key text PRIMARY KEY, window_start timestamptz NOT NULL, hits int NOT NULL);

CREATE TABLE films (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug         text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 80),
  title        text NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
  year         int  NOT NULL CHECK (year BETWEEN 1880 AND 2100),
  credit       text NOT NULL CHECK (length(credit) BETWEEN 1 AND 200),
  synopsis     text NOT NULL CHECK (length(synopsis) <= 1000),
  genre        text NOT NULL CHECK (length(genre) BETWEEN 1 AND 30),
  min_age      int  NOT NULL CHECK (min_age IN (0, 6, 12, 18)),
  -- A film without a licence and a source cannot exist here.
  licence      text NOT NULL CHECK (licence IN ('CC BY 3.0', 'CC BY 4.0', 'CC BY-SA 2.5', 'CC BY-SA 4.0', 'CC0', 'Public domain', 'Own work')),
  source_url   text NOT NULL CHECK (source_url ~ '^https://'),
  status       text NOT NULL DEFAULT 'empty' CHECK (status IN ('empty', 'waiting', 'working', 'ready', 'failed')),
  percent      int  NOT NULL DEFAULT 0,
  problem      text,
  claim        uuid,                        -- the worker that owns the film now
  claimed_at   timestamptz,                 -- a worker that stops renewing this has died
  seconds      double precision,
  created_at   timestamptz NOT NULL DEFAULT now(),
  published    boolean NOT NULL DEFAULT false CHECK (NOT published OR status = 'ready')
);
CREATE TABLE renditions (
  film_id    uuid NOT NULL REFERENCES films ON DELETE CASCADE,
  height     int NOT NULL, width int NOT NULL, bandwidth int NOT NULL, init_bytes int NOT NULL,
  PRIMARY KEY (film_id, height)
);
CREATE TABLE segments (
  film_id uuid NOT NULL, height int NOT NULL, n int NOT NULL, seconds double precision NOT NULL, bytes int NOT NULL,
  PRIMARY KEY (film_id, height, n), FOREIGN KEY (film_id, height) REFERENCES renditions ON DELETE CASCADE
);
CREATE TABLE scenes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  film_id uuid NOT NULL REFERENCES films ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('intro', 'credits', 'scary')), starts int NOT NULL CHECK (starts >= 0), ends int NOT NULL, CHECK (ends > starts)
);
CREATE TABLE captions (
  film_id uuid NOT NULL REFERENCES films ON DELETE CASCADE,
  lang text NOT NULL CHECK (lang ~ '^[a-z]{2}$'), label text NOT NULL CHECK (length(label) BETWEEN 1 AND 30), vtt text NOT NULL CHECK (length(vtt) <= 500000),
  PRIMARY KEY (film_id, lang)
);

CREATE TABLE progress (
  profile_id uuid NOT NULL REFERENCES profiles ON DELETE CASCADE, film_id uuid NOT NULL REFERENCES films ON DELETE CASCADE,
  seconds double precision NOT NULL CHECK (seconds >= 0), updated_at timestamptz NOT NULL, PRIMARY KEY (profile_id, film_id)
);
CREATE TABLE saved (
  profile_id uuid NOT NULL REFERENCES profiles ON DELETE CASCADE, film_id uuid NOT NULL REFERENCES films ON DELETE CASCADE, PRIMARY KEY (profile_id, film_id)
);

CREATE TABLE playbacks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  profile_id   uuid NOT NULL REFERENCES profiles ON DELETE CASCADE,
  film_id      uuid NOT NULL REFERENCES films ON DELETE CASCADE,
  budget_bytes bigint,
  plan         int[],                       -- picture height of each segment when a budget is set
  started_at   timestamptz NOT NULL,
  seen_at      timestamptz NOT NULL,
  ended_at     timestamptz
);
CREATE INDEX ON playbacks (account_id) WHERE ended_at IS NULL;
-- What was really sent. Time limits and data use come from here and never from the browser.
CREATE TABLE served (
  playback_id uuid NOT NULL REFERENCES playbacks ON DELETE CASCADE,
  profile_id  uuid NOT NULL, day date NOT NULL, n int NOT NULL, height int NOT NULL,
  seconds double precision NOT NULL, bytes int NOT NULL, times int NOT NULL DEFAULT 1,
  PRIMARY KEY (playback_id, n, height, day)
);
CREATE INDEX ON served (profile_id, day);

CREATE TABLE rooms (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code       text NOT NULL UNIQUE,
  film_id    uuid NOT NULL REFERENCES films ON DELETE CASCADE,
  host_id    uuid NOT NULL REFERENCES profiles ON DELETE CASCADE,
  position   double precision NOT NULL DEFAULT 0, playing boolean NOT NULL DEFAULT false,
  changed_at timestamptz NOT NULL, expires_at timestamptz NOT NULL
);
CREATE TABLE room_members (
  room_id uuid NOT NULL REFERENCES rooms ON DELETE CASCADE, profile_id uuid NOT NULL REFERENCES profiles ON DELETE CASCADE,
  seen_at timestamptz NOT NULL, PRIMARY KEY (room_id, profile_id)
);
