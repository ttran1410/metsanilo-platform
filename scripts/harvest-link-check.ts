import { sql } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";

export type HarvestLinkProblem = { source: string; id: string; problem: string };

/**
 * Read-only: rows that migration 0053 would refuse on their next write (#781). Covers every shop, because a link can
 * cross shops, and reads only columns that exist before 0051. Returns row IDs, never customer data.
 */
export function findHarvestLinkProblems<TSchema extends Record<string, unknown>>(database: LibSQLDatabase<TSchema>) {
  return database.all<HarvestLinkProblem>(sql`
    SELECT 'availability' AS source, a.id AS id, 'harvest of another shop or product' AS problem
      FROM availability a LEFT JOIN harvest_seasons h ON h.id = a.season_id
      WHERE a.season_id IS NOT NULL AND (h.id IS NULL OR h.shop_id <> a.shop_id OR h.product_id <> a.product_id)
    UNION ALL
    SELECT 'orders', o.id, 'harvest of another shop or product'
      FROM orders o LEFT JOIN harvest_seasons h ON h.id = o.season_id
      WHERE o.season_id IS NOT NULL AND (h.id IS NULL OR h.shop_id <> o.shop_id OR h.product_id <> o.product_id)
    UNION ALL
    SELECT 'harvest_seasons', h.id, 'product of another shop'
      FROM harvest_seasons h LEFT JOIN products p ON p.id = h.product_id
      WHERE p.id IS NULL OR p.shop_id <> h.shop_id
    UNION ALL
    SELECT 'harvest_seasons', id, 'unknown status' FROM harvest_seasons WHERE status NOT IN ('UPCOMING', 'ACTIVE', 'PAUSED', 'COMPLETED')
    UNION ALL
    SELECT 'harvest_seasons', id, 'target is not positive' FROM harvest_seasons WHERE target_volume_ml <= 0
    ORDER BY 1, 3, 2
  `);
}
