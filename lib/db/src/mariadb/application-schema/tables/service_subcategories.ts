// Mirrors service_subcategories in the PostgreSQL schema; DDL lives in 001-application-contract.sql.
import * as m from "drizzle-orm/mysql-core";
import { sql } from "drizzle-orm";

export const serviceSubcategoriesTable = m.mysqlTable("service_subcategories", {
  id: m.int("id").notNull().autoincrement(),
  categoryKey: m.varchar("category_key", { length: 191 }).notNull(),
  labelAr: m.varchar("label_ar", { length: 191 }).notNull(),
  isActive: m.boolean("is_active").notNull().default(sql.raw("1")),
  sortOrder: m.int("sort_order").notNull().default(sql.raw("0")),
  createdAt: m.datetime("created_at", { mode: "date", fsp: 6 }).notNull().default(sql.raw("CURRENT_TIMESTAMP(6)")),
}, (table): m.MySqlTableExtraConfigValue[] => [
  m.uniqueIndex("service_subcategories_category_label_unique").on(table.categoryKey, table.labelAr),
  m.primaryKey({ columns: [table.id] }),
]);
