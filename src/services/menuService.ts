import { supabase } from "../supabase.ts";
import { fail, ok, type Result } from "./result";
import type { MenuItem, SauceCategory } from "./types";

// ==========================================
// DATABASE ROW TYPE
// ==========================================

interface MenuRow {
  menu_item_id: number;
  name: string;
  description: string;
  price: number | string | null;
  image_url: string;
  is_available: boolean;
  sort_order: number;
  category_id: number;

  // Supabase may return the related category as an object or an array.
  menu_categories: {
    name: SauceCategory;
  }[] | {
    name: SauceCategory;
  } | null;
}

// ==========================================
// GET MENU ITEMS
// ==========================================

export async function getMenu(): Promise<Result<MenuItem[]>> {
  try {
    const { data, error } = await supabase
      .from("menu_items")
      .select(
        "menu_item_id,name,description,price,image_url,is_available,sort_order,category_id,menu_categories(name)"
      )
      .order("sort_order", {
        ascending: true
      });

    if (error) {
      return fail(error);
    }

    // Cast through unknown because Supabase's generated relationship
    // type may not match the local MenuRow interface.
    const rows = (data ?? []) as unknown as MenuRow[];

    const items: MenuItem[] = rows.map((row: MenuRow) => ({
      id: row.menu_item_id,

      name: row.name,

      category:
        (Array.isArray(row.menu_categories)
          ? row.menu_categories[0]?.name
          : row.menu_categories?.name) ?? "Red Sauce",

      description: row.description,

      price:
        row.price === null
          ? null
          : Number(row.price),

      image: row.image_url,

      alt: row.name,

      is_available: row.is_available
    }));

    return ok(items);

  } catch (error) {
    return fail(error);
  }
}
// FORKFUL: Load category records separately so categories with no current dishes
// still appear in the public filter.
export async function getMenuCategories(): Promise<Result<SauceCategory[]>> {
  try {
    const { data, error } = await supabase
      .from("menu_categories")
      .select("name")
      .eq("is_active", true)
      .order("sort_order", { ascending: true });
    if (error) return fail(error);
    return ok((data ?? []).map(row => row.name as SauceCategory));
  } catch (error) {
    return fail(error);
  }
}
