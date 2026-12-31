-- Demo prices, not facts: the sheet doesn't say what tea and vinegar cost today.
-- Tea takes its latest sale price. Vinegar takes a made-up 4.20. Confirm both with the business.
-- Old orders keep their own prices. The company filter is left out on purpose: this runs as the
-- owner, before any real company has set a price, and only fills prices that are still empty.
UPDATE staging.products SET current_price = 3.40 WHERE product_name = 'Tea 250g' AND current_price IS NULL;
UPDATE staging.products SET current_price = 4.20 WHERE product_name = 'Vinegar 500ml' AND current_price IS NULL;
