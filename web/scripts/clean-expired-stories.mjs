import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("Set the target Supabase URL and service-role key in the process environment.");

const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const { data: paths, error } = await supabase.rpc("loop_expired_story_objects");
if (error) throw new Error("Could not list expired story objects.");
if (!process.argv.includes("--apply") || paths.length === 0) {
  console.log(`${paths.length} expired story objects eligible for cleanup.`);
} else {
  const { data, error: removeError } = await supabase.storage.from("story-media").remove(paths);
  if (removeError || data.length !== paths.length) throw new Error("Story object cleanup was incomplete.");
  console.log(`Removed ${data.length} expired story objects.`);
}
