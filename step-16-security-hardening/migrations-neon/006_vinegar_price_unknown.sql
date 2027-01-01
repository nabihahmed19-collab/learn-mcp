-- The price of the vinegar line is not known (see migration 002). Until the owner confirms it,
-- it is set to 0, so the money is not counted twice. Open question for the owner:
-- what did the 5 bottles of Vinegar 500ml cost on 15 February 2026? Replace 0 when known.

UPDATE staging.sales_1nf SET unit_price = 0 WHERE row_no = 13;
UPDATE staging.order_items SET unit_price = 0 WHERE line_no = 13;
