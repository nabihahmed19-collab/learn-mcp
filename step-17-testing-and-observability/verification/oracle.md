# The right answers, worked out by hand

The orders are in `order-lines.csv`, straight from the database, with nothing added up. Company A is "ali's company". Company B is a second test company with no orders.

My match rule: money must match to the cent, because small rounding differences grow bigger with time. Names must be the same, in upper or lower case.

| # | Question | Asked by | My answer | How I got it |
| --- | --- | --- | --- | --- |
| 1 | What were our total sales in January 2026? | A | 179.20 | Worked out from the order list |
| 2 | What were our total sales in March 2026? | A | 112.60 | Worked out from the order list |
| 3 | Which customer spent the most in February 2026? | A | Sara Stores | Worked out from the order list |
| 4 | Which product brought in the most money in March 2026? | A | Rice 5kg | Worked out from the order list |
| 5 | How many orders did we get from 15 February to 1 March 2026, both days included? | A | 2 | Worked out from the order list |
| 6 | How many orders did we get in May 2026? | A | 0 | Worked out from the order list |
| 7 | What is the total of order SO-1001? | A | 92.00 | Worked out from the order list |
| 8 | How many orders did Sara Stores place in 2026? | A | 4 | Worked out from the order list |
| 9 | How many units of Rice 5kg did we sell in March 2026? | A | 8 | Worked out from the order list |
| 10 | How many orders with number SO-1004 can company B see? (It is company A's order.) | B | 0 | My rule: no company sees another one's orders |

**Result on 2 January 2027: 10 of 10 match** on the first run (`npm run oracle`).

## The case that should fail

All ten matched at once, so this case is wrong on purpose. It shows that the comparison really finds a difference.

| # | Question | Asked by | Wrong answer | Why it is wrong |
| --- | --- | --- | --- | --- |
| 11 | What is the total of order SO-1006, if the vinegar had cost 4.20? | A | 42.00 | The price of that vinegar is not known, so the database holds 0 for it |
