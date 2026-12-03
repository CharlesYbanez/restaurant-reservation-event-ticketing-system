import { supabase } from "../supabase.ts";
import { fail, ok, type Result } from "./result";

export type PreorderMenuItem = {
  id: number;
  name: string;
  category: string;
  description: string;
  price: number;
  image: string;
  is_available: boolean;
  sort_order: number;
};

export type PreorderSelection = {
  menu_item_id: number;
  quantity: number;
  unit_price: number;
};

type MenuRow = {
  menu_item_id: number;
  name: string;
  description: string | null;
  price: number | string | null;
  image_url: string | null;
  is_available: boolean;
  sort_order: number;
  menu_categories: { name: string; is_active: boolean } | { name: string; is_active: boolean }[] | null;
};

function mapMenuRows(rows: MenuRow[]): PreorderMenuItem[] {
  return rows.map((row) => {
    const category = Array.isArray(row.menu_categories)
      ? row.menu_categories[0]
      : row.menu_categories;
    return {
      id: Number(row.menu_item_id),
      name: row.name,
      category: category?.name ?? "Menu",
      description: row.description ?? "",
      price: Number(row.price ?? 0),
      image: row.image_url ?? "",
      is_available: row.is_available === true && category?.is_active === true,
      sort_order: Number(row.sort_order ?? 0),
    };
  });
}

export async function getPreorderMenu(): Promise<Result<PreorderMenuItem[]>> {
  try {
    const { data, error } = await supabase
      .from("menu_items")
      .select("menu_item_id,name,description,price,image_url,is_available,sort_order,menu_categories(name,is_active)")
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true });
    if (error) return fail(error);
    return ok(mapMenuRows((data ?? []) as unknown as MenuRow[]));
  } catch (error) {
    return fail(error);
  }
}

export async function getCurrentPreorderMenuItems(ids: number[]): Promise<Result<PreorderMenuItem[]>> {
  if (!ids.length) return ok([]);
  try {
    const { data, error } = await supabase
      .from("menu_items")
      .select("menu_item_id,name,description,price,image_url,is_available,sort_order,menu_categories(name,is_active)")
      .in("menu_item_id", ids);
    if (error) return fail(error);
    return ok(mapMenuRows((data ?? []) as unknown as MenuRow[]));
  } catch (error) {
    return fail(error);
  }
}

export async function getReservationPreorderFee(
  guestCount: number,
  timeBlock: "lunch" | "dinner",
): Promise<Result<number>> {
  try {
    const { data, error } = await supabase.rpc("get_reservation_downpayment", {
      p_guest_count: guestCount,
      p_time_block: timeBlock,
    });
    if (error) return fail(error);
    const amount = Number(data);
    if (!Number.isFinite(amount) || amount < 0) return fail(new Error("The reservation fee could not be confirmed."));
    return ok(amount);
  } catch (error) {
    return fail(error);
  }
}

export async function attachPreorderToPayment(
  paymentId: number,
  items: PreorderSelection[],
): Promise<Result<{ order_total: number; reservation_fee: number; balance_due: number; total_quantity: number }>> {
  try {
    const { data, error } = await supabase.rpc("attach_reservation_preorder", {
      p_payment_id: paymentId,
      p_items: items,
    });
    if (error) return fail(error);
    const row = data as Record<string, unknown> | null;
    if (!row) return fail(new Error("The pre-order could not be attached to this payment."));
    return ok({
      order_total: Number(row.order_total),
      reservation_fee: Number(row.reservation_fee),
      balance_due: Number(row.balance_due),
      total_quantity: Number(row.total_quantity),
    });
  } catch (error) {
    return fail(error);
  }
}
