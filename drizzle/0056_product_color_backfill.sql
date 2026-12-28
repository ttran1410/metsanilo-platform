-- #941: gives today's products a colour. Each berry with a colour of its own (blueberry, lingonberry, raspberry,
-- cloudberry) goes to the first product with that name per shop; the rest take the colours still free.
UPDATE `products` SET `color` = `chosen`.`color`
FROM (
  SELECT `id`, `color`, row_number() OVER (PARTITION BY `shop_id`, `color` ORDER BY `active` DESC, `sort_order`, `id`) AS `place`
  FROM (
    SELECT `id`, `shop_id`, `active`, `sort_order`, CASE
      WHEN `names` LIKE '%blueberr%' OR `names` LIKE '%bilberr%' OR `names` LIKE '%mustik%' THEN 'blue'
      WHEN `names` LIKE '%lingonberr%' OR `names` LIKE '%puoluk%' THEN 'red'
      WHEN `names` LIKE '%raspberr%' OR `names` LIKE '%vadel%' THEN 'pink'
      WHEN `names` LIKE '%cloudberr%' OR `names` LIKE '%lakka%' OR `names` LIKE '%hilla%' THEN 'amber'
    END AS `color`
    FROM (SELECT *, `name_fi` || ' ' || `name_en` AS `names` FROM `products`)
  )
  WHERE `color` IS NOT NULL
) AS `chosen`
WHERE `products`.`id` = `chosen`.`id` AND `chosen`.`place` = 1;
--> statement-breakpoint
WITH `palette` (`color`, `place`) AS (
  VALUES ('teal', 0), ('green', 1), ('brown', 2), ('slate', 3), ('amber', 4), ('pink', 5), ('red', 6), ('blue', 7)
),
`free` AS (
  SELECT `shop`.`shop_id`, `palette`.`color`, row_number() OVER (PARTITION BY `shop`.`shop_id` ORDER BY `palette`.`place`) - 1 AS `place`
  FROM (SELECT DISTINCT `shop_id` FROM `products`) AS `shop` CROSS JOIN `palette`
  WHERE NOT EXISTS (SELECT 1 FROM `products` AS `taken` WHERE `taken`.`shop_id` = `shop`.`shop_id` AND `taken`.`color` = `palette`.`color`)
),
`waiting` AS (
  SELECT `id`, `shop_id`, row_number() OVER (PARTITION BY `shop_id` ORDER BY `active` DESC, `sort_order`, `id`) - 1 AS `place`
  FROM `products` WHERE `color` IS NULL
)
UPDATE `products` SET `color` = `chosen`.`color`
FROM (
  SELECT `waiting`.`id`, coalesce(`free`.`color`, `palette`.`color`) AS `color`
  FROM `waiting`
  LEFT JOIN `free` ON `free`.`shop_id` = `waiting`.`shop_id` AND `free`.`place` = `waiting`.`place`
  JOIN `palette` ON `palette`.`place` = `waiting`.`place` % 8
) AS `chosen`
WHERE `products`.`id` = `chosen`.`id`;
