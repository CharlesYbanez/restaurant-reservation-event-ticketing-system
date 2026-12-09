import { supabase } from "../../../supabase.ts";

const badge = document.getElementById("pendingApprovalsNavBadge");

async function updatePendingApprovalBadge(): Promise<void> {
  if (!badge) return;
  try {
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return;
    const { data: role, error: roleError } = await supabase.rpc("current_employee_role");
    if (roleError || !["Admin", "Superadmin", "Staff"].includes(String(role))) return;
    const { count, error } = await supabase
      .from("tablereservationdb")
      .select("reservation_id", { count: "exact", head: true })
      .eq("status", "pending");
    if (error) throw error;
    const total = Number(count ?? 0);
    badge.textContent = total > 99 ? "99+" : String(total);
    badge.hidden = total === 0;
    badge.setAttribute("aria-label", `${total} pending reservation request${total === 1 ? "" : "s"}`);
  } catch (error) {
    console.warn("Pending reservation count could not be refreshed:", error);
  }
}

void updatePendingApprovalBadge();
window.addEventListener("focus", () => void updatePendingApprovalBadge());
window.addEventListener("forkful:reservation-approvals-changed", () => void updatePendingApprovalBadge());
