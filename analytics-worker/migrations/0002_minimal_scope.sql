-- Data-minimisation: the tracker no longer reads device or browser characteristics.
-- Clear everything stored for the removed fields so existing rows match the new scope.
-- Columns are NULLed, not dropped (DROP COLUMN is possible on D1 but irreversible and
-- not needed; the Worker no longer writes them).

-- 1. Recompute the conversion fields from the cleaned click list: only mailto counts now.
UPDATE views SET
  contact = CASE WHEN EXISTS (SELECT 1 FROM json_each(views.data, '$.ix') i WHERE json_extract(i.value, '$.k') = 'mailto') THEN 1 ELSE 0 END,
  contact_kind = CASE WHEN EXISTS (SELECT 1 FROM json_each(views.data, '$.ix') i WHERE json_extract(i.value, '$.k') = 'mailto') THEN 'mailto' END,
  contact_ms = (SELECT MIN(json_extract(i.value, '$.t')) FROM json_each(views.data, '$.ix') i WHERE json_extract(i.value, '$.k') = 'mailto'),
  clicks = (SELECT COUNT(*) FROM json_each(views.data, '$.ix') i
            WHERE json_extract(i.value, '$.k') IN ('click', 'mailto', 'store', 'outbound', 'nav', 'menu'))
WHERE json_valid(data);

-- 2. Reduce the JSON detail to the kept click fields (k, l, t). Drops sections, bands, att, order,
--    dev, perf, err, and per-click section/x/y; removes rage/dead/copy clicks; "store" becomes "outbound".
UPDATE views SET data = json_object('ix', COALESCE((
  SELECT json_group_array(json_object(
    'k', CASE json_extract(i.value, '$.k') WHEN 'store' THEN 'outbound' ELSE json_extract(i.value, '$.k') END,
    'l', json_extract(i.value, '$.l'),
    't', json_extract(i.value, '$.t')))
  FROM json_each(views.data, '$.ix') i
  WHERE json_extract(i.value, '$.k') IN ('click', 'mailto', 'store', 'outbound', 'nav', 'menu')
), json('[]')))
WHERE json_valid(data);

UPDATE views SET data = '{"ix":[]}' WHERE NOT json_valid(data);

-- 3. Clear removed columns.
UPDATE views SET
  city = NULL, asn = NULL, as_org = NULL,
  lang = NULL, vw = NULL, vh = NULL, dpr = NULL, pointer = NULL,
  t_engaged = NULL, hidden_count = NULL,
  max_depth = NULL, scroll_stops = NULL, scroll_ups = NULL,
  rage = NULL, dead = NULL, errors = NULL,
  ttfb = NULL, fcp = NULL, lcp = NULL, cls = NULL, inp = NULL;
