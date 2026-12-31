# Step 10 notes

Live server: https://learn-mcp-step-10.nabihahmed19.workers.dev/mcp
Defence video: https://drive.google.com/file/d/1eWgy_LTnThSS5Ttf8hRX8LkUr7h5HxuZ/view?usp=sharing

## What I built

- A shared `monthly-sales-review` skill: it pulls the month's totals, best products, best customers, orders whose payment date has passed, and 2-3 suggestions, using only this company's own tools.
- A `company-playbook` skill, built for each company from its own target, payment terms and sign-off steps, served only to that company.
- An admin-only `update_company_playbook` tool that saves those three settings as plain data.
- A company that hasn't filled in its playbook still sees the skill, with "not set yet" in place of each value.
- Anything an admin writes into the playbook is quoted as data inside the skill, never read as an instruction, even if it says things like "ignore your rules."

## Testing

- Companies tested: Ali Traders (Claude) and Mega2 (ChatGPT).
- Ali's playbook: 500,000 PKR target, 7 days to pay, owner approves over 50,000. Mega2's: 5,000,000 PKR, 30 days to pay, manager or finance admin approves over 500,000.
- Confirmed in ChatGPT that Mega2's review shows its own 5,000,000 target, never Ali's.
- Typecheck clean, all 126 automated tests pass, including tests that try to read another company's playbook by its address, by a made-up org ID, and after being removed from the company.

## Tenant isolation

- The `company-playbook` skill is built fresh from the signed-in company's own data on every request, is cached as `private`, and a member can read it but only an admin can change it.
- The shared skill holds no company's data.

## Reflection

What I learned building step 10: A tool is just a single action Claude can take, while a skill teaches Claude how to do a whole job well from start to finish. With playbooks, each company gets its own private skill built strictly from its own data and rules.

What was hard, and how I got past it: The tricky part was keeping each company's playbook data separate and getting past the permission prompt on the first save. It clicked once I saw how the playbook is pulled as data per company, and why suspicious text inside a box must always be treated as plain text, not an instruction.

What I will check next on my own: I want to test what the sales review skill shows when a company has a playbook set up, but zero sales for that month.

Hours: 3

