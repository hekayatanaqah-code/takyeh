import { and, eq } from "drizzle-orm";
import { db, serviceSubcategoriesTable } from "@workspace/db";

export const INVALID_SUBCATEGORY = "اختر تصنيفاً فرعياً مفعّلاً تابعاً لفئة الخدمة";

/** A new choice must be active and belong to the category; an unchanged one may stay disabled. */
export async function isAllowedSubcategory(category: string, id: number, current?: number | null, client: Pick<typeof db, "select"> = db) {
  const [row] = await client.select({ isActive: serviceSubcategoriesTable.isActive }).from(serviceSubcategoriesTable)
    .where(and(eq(serviceSubcategoriesTable.id, id), eq(serviceSubcategoriesTable.categoryKey, category))).limit(1);
  return !!row && (row.isActive || id === current);
}
