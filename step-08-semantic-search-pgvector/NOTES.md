# Step 08 notes

Live server: https://learn-mcp-step-08.nabihahmed19.workers.dev/mcp
Defence video: https://drive.google.com/file/d/1OumoBMqMec6-MzIDzAzziVDVTaILNFQv/view?usp=sharing

## What I built

- Added two pgvector tables (policy documents and their passages) and a product description column, all under row-level security like the rest of the server.
- Added three tools: `search_sales_policy` and `find_products` (search by meaning, cite the document and line, or say the policies don't cover it), and `add_policy_document` (admin only, replaces the old version of a document).
- Split each policy document into one passage per numbered rule, so a search returns only the exact rule needed instead of a whole document.
- Embeddings come from Workers AI's bge-m3 model (1024 dimensions), reached through the Worker's AI binding.

## Testing

- Companies tested: Ali Traders (Claude) and MegaMart (ChatGPT), both with their real discount, returns and credit-terms policies loaded.
- Retrieval question set: 12 questions (2 per company written to abstain on purpose). With the real embedding model, the right passage was found in the top three for 10 of 10 answerable questions, and both "nothing fits" questions abstained correctly.
- Similarity threshold: 0.5 for the real model, chosen because every correct match scored well above it and the two abstain-cases scored well below it.
- The vector index exists (`policy_passages_embedding`, HNSW), but at this table's current size (11 passages) Postgres' own planner picks a plain index scan instead of it — expected at this scale, noted in the step's own instructions.
- Screenshots: `claude.png` (Ali, in Claude: a cited discount answer, then a correct abstention) and `chatgpt.png` (Mega2, in ChatGPT: same pattern).

## Tenant isolation

- Every policy table carries org_id and is under the same row-level security as the rest of the server.
- A dedicated test (`policy-isolation.test.ts`) proves one company's search can never return another company's passage, even when the other company's rule would score higher on the same question.

## Reflection

What I learned building Step 8: How to split company policy documents into smaller chunks and use semantic search (pgvector) so each company gets accurate answers from its own rules—while returning a clear "not found" message instead of guessing when no policy matches.

What was hard, and how I got past it: Deciding the right chunk size and making sure old policy versions didn't get replaced by mistake and mixed into live search results. I got past it by setting clear rules first (smaller rule-based chunks, replacing an old version with the new one in one step, and keeping policy uploads restricted to admins).

What I will check next on my own: Testing edge-case questions that aren't in the policy documents to verify the search refuses to make up answers, and checking how policy updates behave once deployed live.

Hours: 3
