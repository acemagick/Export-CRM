// Export CRM settings.
// Leave both values empty to run in DEMO MODE (data is saved only in this browser).
// To go live, create a NEW Supabase project for Export CRM and put its address
// and publishable key here. Never use the original Acemagick CRM project.
const SUPABASE_URL = '';
const SUPABASE_KEY = '';

// Safety lock: this is the original CRM's live project. Export CRM must never use it.
const ORIGINAL_CRM_PROJECT = 'evtdlrpbwscivvbrsvvy';
if (SUPABASE_URL.includes(ORIGINAL_CRM_PROJECT)) {
  throw new Error('Export CRM must not connect to the original Acemagick CRM database.');
}
const DEMO_MODE = !SUPABASE_URL;
