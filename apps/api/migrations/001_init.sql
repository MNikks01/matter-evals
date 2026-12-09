CREATE TABLE api_keys (
  id          bigserial PRIMARY KEY,
  name        text NOT NULL,
  key_hash    char(64) NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  revoked_at  timestamptz
);

-- A firm's private eval set: questions drawn from its own matters, with the answers its lawyers would accept.
CREATE TABLE eval_sets (
  id             bigserial PRIMARY KEY,
  api_key_id     bigint NOT NULL REFERENCES api_keys(id),
  name           text NOT NULL,
  practice_area  text NOT NULL DEFAULT '',
  description    text NOT NULL DEFAULT '',
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (api_key_id, name)
);
CREATE INDEX eval_sets_owner_idx ON eval_sets (api_key_id, id DESC);

-- Items are immutable once added, so every run of a set is scored against the same questions.
CREATE TABLE items (
  id           bigserial PRIMARY KEY,
  set_id       bigint NOT NULL REFERENCES eval_sets(id),
  question     text NOT NULL,
  context      text NOT NULL DEFAULT '',
  gold_answer  text NOT NULL,
  key_points   jsonb NOT NULL DEFAULT '[]',
  citations    jsonb NOT NULL DEFAULT '[]',
  tags         jsonb NOT NULL DEFAULT '[]',
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX items_set_idx ON items (set_id, id);

-- A legal AI vendor under test: an HTTPS endpoint we call (each request signed), or answers the firm uploads.
CREATE TABLE vendors (
  id              bigserial PRIMARY KEY,
  api_key_id      bigint NOT NULL REFERENCES api_keys(id),
  name            text NOT NULL,
  url             text,
  signing_secret  text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (api_key_id, name),
  CHECK ((url IS NULL) = (signing_secret IS NULL))
);

CREATE TABLE runs (
  id           bigserial PRIMARY KEY,
  api_key_id   bigint NOT NULL REFERENCES api_keys(id),
  set_id       bigint NOT NULL REFERENCES eval_sets(id),
  vendor_id    bigint NOT NULL REFERENCES vendors(id),
  label        text NOT NULL DEFAULT '',
  status       text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'done')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
CREATE INDEX runs_owner_idx ON runs (api_key_id, id DESC);
CREATE INDEX runs_set_idx ON runs (set_id, id DESC);

-- One job per item: get the vendor's answer (unless uploaded), check citations, ask the judge. A reviewer's verdict
-- overrides the judge's; the final verdict is the reviewer's when there is one.
CREATE TABLE run_items (
  id               bigserial PRIMARY KEY,
  run_id           bigint NOT NULL REFERENCES runs(id),
  item_id          bigint NOT NULL REFERENCES items(id),
  status           text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
  attempts         int NOT NULL DEFAULT 0,
  run_after        timestamptz NOT NULL DEFAULT now(),
  locked_until     timestamptz,
  submitted        boolean NOT NULL,
  answer           text,
  answer_citations jsonb,
  latency_ms       int,
  citation_recall  real,
  judge            jsonb,
  judge_verdict    text CHECK (judge_verdict IN ('correct', 'partial', 'incorrect')),
  flags            jsonb NOT NULL DEFAULT '[]',
  review_verdict   text CHECK (review_verdict IN ('correct', 'partial', 'incorrect')),
  review_note      text NOT NULL DEFAULT '',
  reviewed_by      text,
  reviewed_at      timestamptz,
  error            text,
  finished_at      timestamptz,
  UNIQUE (run_id, item_id)
);
CREATE INDEX run_items_queued_idx ON run_items (run_after) WHERE status = 'queued';
CREATE INDEX run_items_running_idx ON run_items (locked_until) WHERE status = 'running';
-- The review queue: finished items with no human verdict yet.
CREATE INDEX run_items_review_idx ON run_items (run_id, id) WHERE status = 'done' AND review_verdict IS NULL;
