CREATE TABLE diary_search_usage (
    scope text PRIMARY KEY,
    usage_day date NOT NULL,
    calls integer NOT NULL CHECK (calls > 0)
);
