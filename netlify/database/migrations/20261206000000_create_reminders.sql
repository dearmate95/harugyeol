CREATE TABLE diary_push_keys (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    public_key text NOT NULL,
    private_key text NOT NULL
);

CREATE TABLE diary_reminders (
    device_hash text PRIMARY KEY,
    endpoint_hash text NOT NULL UNIQUE,
    subscription jsonb NOT NULL,
    local_time time without time zone NOT NULL,
    time_zone text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    schedule_version bigint NOT NULL DEFAULT 1,
    last_sent_date date,
    lease_token uuid,
    retry_after timestamptz
);
