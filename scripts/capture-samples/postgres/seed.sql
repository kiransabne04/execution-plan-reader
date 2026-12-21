-- PlanReader sample-plan capture: deterministic seed data.
--
-- Builds a small orders schema whose data is generated from integer
-- arithmetic only (no random()), so every run of this script produces
-- byte-identical tables. Plan *shape* and row counts are therefore
-- reproducible; measured times vary from machine to machine.
--
-- The data is deliberately shaped so that the planner gets a real,
-- well-known estimate wrong: `customers.city` is fully determined by
-- `customers.country`, but the planner treats the two predicates as
-- independent and multiplies their selectivities.

DROP TABLE IF EXISTS order_items;
DROP TABLE IF EXISTS orders;
DROP TABLE IF EXISTS customers;

CREATE TABLE customers (
  id         integer PRIMARY KEY,
  country    text    NOT NULL,
  city       text    NOT NULL,
  signed_up  date    NOT NULL
);

-- 200,000 customers, 40 countries, 5 cities per country (200 cities).
-- city = country || '-' || (id % 5): city implies country.
INSERT INTO customers (id, country, city, signed_up)
SELECT
  g,
  'C' || lpad(((g / 5) % 40)::text, 2, '0'),
  'C' || lpad(((g / 5) % 40)::text, 2, '0') || '-city' || (g % 5),
  date '2020-01-01' + (g % 1800)
FROM generate_series(1, 200000) AS g;

CREATE TABLE orders (
  id           bigint PRIMARY KEY,
  customer_id  integer NOT NULL REFERENCES customers (id),
  created_at   date    NOT NULL,
  status       text    NOT NULL,
  amount_cents integer NOT NULL
);

-- 2,000,000 orders, 10 per customer on average.
INSERT INTO orders (id, customer_id, created_at, status, amount_cents)
SELECT
  g,
  ((g::bigint * 7919) % 200000)::integer + 1,
  date '2024-01-01' + (g % 730),
  (ARRAY['paid', 'paid', 'paid', 'shipped', 'refunded'])[((g / 3) % 5) + 1],
  500 + ((g::bigint * 37) % 20000)::integer
FROM generate_series(1, 2000000) AS g;

CREATE INDEX orders_customer_id_idx ON orders (customer_id);

CREATE TABLE order_items (
  order_id   bigint  NOT NULL,
  line_no    integer NOT NULL,
  sku        text    NOT NULL,
  quantity   integer NOT NULL,
  PRIMARY KEY (order_id, line_no)
);

-- 3 items per order for the first 600,000 orders.
INSERT INTO order_items (order_id, line_no, sku, quantity)
SELECT o, l, 'SKU-' || ((o * 13 + l) % 5000), 1 + (o + l) % 4
FROM generate_series(1, 600000) AS o, generate_series(1, 3) AS l;

-- Statistics from a full read, not ANALYZE's random 30,000-row sample, so
-- every run gets identical statistics and therefore the same plan shape.
-- (300 x target rows are sampled; 10000 covers every table here.)
SET default_statistics_target = 10000;
VACUUM ANALYZE customers;
VACUUM ANALYZE orders;
VACUUM ANALYZE order_items;
