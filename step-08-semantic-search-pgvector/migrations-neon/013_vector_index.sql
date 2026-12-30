-- Finds near neighbours fast once there are many passages. At a few dozen rows Postgres reads the
-- company's rows directly instead, which is exact. See NOTES.md for the EXPLAIN output.
-- One index covers all companies, so a search must also turn on hnsw.iterative_scan: otherwise the
-- index could hand back mostly other companies' rows, and the policy would then leave too few.
CREATE INDEX policy_passages_embedding ON staging.policy_passages USING hnsw (embedding public.vector_cosine_ops);
