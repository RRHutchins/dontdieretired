-- §6x row 20 (23 Dec 2026): Give a plan. A gift can carry a ready-made year: the giver's choices for Build my year
-- (topic ids, how busy, one big goal, what each month should be like), as small JSON cleaned by gifts.js cleanPlan().
-- No names, place, dates or free text. The buyer can change it until the code is used; whoever uses the code can open
-- it from their account. Cleared when the gift is refunded or disputed unused, and when the account that used it is deleted.
ALTER TABLE gifts ADD COLUMN plan TEXT;
