import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

// FORKFUL: Keep Supabase requests local to their page; do not block navigation
// with a full-screen global loading overlay.
export const supabase = createClient(
  supabaseUrl,
  supabaseKey,
  {}
);
