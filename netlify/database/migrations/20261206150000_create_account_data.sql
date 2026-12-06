CREATE TABLE diary_account_data (
    user_id text PRIMARY KEY,
    revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
    document text,
    CHECK ((revision = 0) = (document IS NULL))
);

CREATE TABLE diary_account_photo_parts (
    user_id text NOT NULL,
    digest text NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
    content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 2097152),
    referenced boolean NOT NULL DEFAULT false,
    touched_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, digest)
);
