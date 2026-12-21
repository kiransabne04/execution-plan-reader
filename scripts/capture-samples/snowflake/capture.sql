-- PlanReader sample-plan capture for Snowflake.
--
-- Snowflake has no local container, so this script is run by hand in a
-- Snowflake worksheet on an account you control. It builds deterministic
-- tables from GENERATOR + SEQ8() (no RANDOM()), runs one query, then
-- returns its GET_QUERY_OPERATOR_STATS() output as a single JSON array.
--
-- Steps:
--   1. Run the whole script on an X-SMALL warehouse.
--   2. Copy the one JSON value from the last statement's result.
--   3. Save it as src/fixtures/snowflake/captured-<name>.json and add a row
--      to scripts/capture-samples/snowflake/PROVENANCE.md (warehouse size,
--      date, Snowflake version from SELECT CURRENT_VERSION()).
--
-- Costs a few credit-seconds. Drop the schema afterwards (last line).

CREATE SCHEMA IF NOT EXISTS PLANREADER_CAPTURE;
USE SCHEMA PLANREADER_CAPTURE;
ALTER SESSION SET USE_CACHED_RESULT = FALSE;

CREATE OR REPLACE TABLE CUSTOMERS AS
SELECT
  SEQ8() + 1                                                      AS ID,
  'C' || LPAD(TO_VARCHAR(FLOOR((SEQ8() + 1) / 5) % 40), 2, '0')   AS COUNTRY,
  'C' || LPAD(TO_VARCHAR(FLOOR((SEQ8() + 1) / 5) % 40), 2, '0')
      || '-city' || TO_VARCHAR((SEQ8() + 1) % 5)                  AS CITY
FROM TABLE(GENERATOR(ROWCOUNT => 200000));

CREATE OR REPLACE TABLE ORDERS AS
SELECT
  SEQ8() + 1                                          AS ID,
  ((SEQ8() + 1) * 7919) % 200000 + 1                  AS CUSTOMER_ID,
  DATEADD(day, (SEQ8() + 1) % 730, '2024-01-01'::date) AS CREATED_AT,
  500 + ((SEQ8() + 1) * 37) % 20000                   AS AMOUNT_CENTS
FROM TABLE(GENERATOR(ROWCOUNT => 20000000));

-- name: customer-revenue-by-city (aggregate over a join; on X-SMALL the
-- hash aggregate may spill locally)
SELECT c.CITY, o.CUSTOMER_ID, COUNT(*) AS ORDERS, SUM(o.AMOUNT_CENTS) AS REVENUE_CENTS
FROM ORDERS o
JOIN CUSTOMERS c ON c.ID = o.CUSTOMER_ID
WHERE o.CREATED_AT >= '2025-06-01'
GROUP BY c.CITY, o.CUSTOMER_ID
ORDER BY REVENUE_CENTS DESC
LIMIT 20;

SET CAPTURED_QUERY_ID = LAST_QUERY_ID();

SELECT ARRAY_AGG(OBJECT_CONSTRUCT(
         'operator_id', OPERATOR_ID,
         'step_id', STEP_ID,
         'operator_type', OPERATOR_TYPE,
         'parent_operators', PARENT_OPERATORS,
         'operator_attributes', OPERATOR_ATTRIBUTES,
         'operator_statistics', OPERATOR_STATISTICS,
         'execution_time_breakdown', EXECUTION_TIME_BREAKDOWN
       )) WITHIN GROUP (ORDER BY OPERATOR_ID) AS PLANREADER_JSON
FROM TABLE(GET_QUERY_OPERATOR_STATS($CAPTURED_QUERY_ID));

-- DROP SCHEMA PLANREADER_CAPTURE;
