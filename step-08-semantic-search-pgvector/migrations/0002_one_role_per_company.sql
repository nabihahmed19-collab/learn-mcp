-- One row for each person in each company. Two rows could hold two different roles,
-- and then nobody could say which one is right.
create unique index "member_one_row_per_person" on "member" ("userId", "organizationId");
