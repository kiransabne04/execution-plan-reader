-- PlanReader sample-plan capture: deterministic SQL Server seed data.
--
-- Data comes from integer arithmetic over a numbers table (no NEWID(),
-- no RAND()), so every run builds identical tables. Plan shape and row
-- counts are reproducible; measured times vary between machines.
SET NOCOUNT ON;
GO
IF DB_ID('PlanReaderCapture') IS NOT NULL
BEGIN
  ALTER DATABASE PlanReaderCapture SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
  DROP DATABASE PlanReaderCapture;
END
GO
CREATE DATABASE PlanReaderCapture;
GO
ALTER DATABASE PlanReaderCapture SET COMPATIBILITY_LEVEL = 160;
GO
USE PlanReaderCapture;
GO
CREATE TABLE dbo.Numbers (N int NOT NULL PRIMARY KEY);
WITH d AS (SELECT n FROM (VALUES (0),(1),(2),(3),(4),(5),(6),(7),(8),(9)) v(n))
INSERT dbo.Numbers (N)
SELECT 1 + a.n + 10 * b.n + 100 * c.n + 1000 * e.n + 10000 * f.n + 100000 * g.n + 1000000 * h.n
FROM d a, d b, d c, d e, d f, d g, (SELECT n FROM d WHERE n < 2) h;
GO
CREATE TABLE dbo.Customers (
  Id       int         NOT NULL PRIMARY KEY CLUSTERED,
  Country  char(3)     NOT NULL,
  City     varchar(20) NOT NULL,
  SignedUp date        NOT NULL
);
INSERT dbo.Customers (Id, Country, City, SignedUp)
SELECT N,
       'C' + RIGHT('0' + CAST((N / 5) % 40 AS varchar(2)), 2),
       'C' + RIGHT('0' + CAST((N / 5) % 40 AS varchar(2)), 2) + '-city' + CAST(N % 5 AS varchar(1)),
       DATEADD(day, N % 1800, '2020-01-01')
FROM dbo.Numbers WHERE N <= 200000;
GO
CREATE TABLE dbo.Orders (
  Id          int         NOT NULL PRIMARY KEY CLUSTERED,
  CustomerId  int         NOT NULL,
  CreatedAt   date        NOT NULL,
  Status      varchar(10) NOT NULL,
  AmountCents int         NOT NULL,
  Notes       char(200)   NOT NULL
);
INSERT dbo.Orders (Id, CustomerId, CreatedAt, Status, AmountCents, Notes)
SELECT N,
       CAST((CAST(N AS bigint) * 7919) % 200000 AS int) + 1,
       DATEADD(day, N % 730, '2024-01-01'),
       CASE (N / 3) % 5 WHEN 3 THEN 'shipped' WHEN 4 THEN 'refunded' ELSE 'paid' END,
       500 + CAST((CAST(N AS bigint) * 37) % 20000 AS int),
       'note'
FROM dbo.Numbers WHERE N <= 2000000;
GO
-- Non-covering index: a seek on it needs a Key Lookup for every other column.
CREATE INDEX IX_Orders_CustomerId ON dbo.Orders (CustomerId);
GO
UPDATE STATISTICS dbo.Customers WITH FULLSCAN;
UPDATE STATISTICS dbo.Orders WITH FULLSCAN;
GO
