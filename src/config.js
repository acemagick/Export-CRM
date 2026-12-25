// Export CRM settings. The key below is the publishable key: it is meant to be
// visible in the browser. The database rules decide who can see what.
// Never put a secret or service_role key in this file.
const SUPABASE_URL = 'https://hbiisptehilfwnsjdyns.supabase.co';
const SUPABASE_KEY = 'sb_publishable_Fc4uOQMzy_2mh5UR2UEceQ__Cp2tbjY';

// Safety lock: this is the original CRM's live project. Export CRM must never use it.
const ORIGINAL_CRM_PROJECT = 'evtdlrpbwscivvbrsvvy';
if (SUPABASE_URL.includes(ORIGINAL_CRM_PROJECT)) {
  throw new Error('Export CRM must not connect to the original Acemagick CRM database.');
}
// Adding ?demo=1 to the address opens the demo: sample data, saved only in that browser.
const DEMO_MODE = !SUPABASE_URL || /[?&]demo(=|&|$)/.test(window.location.search);
const CACHE_PREFIX = DEMO_MODE ? 'exportcrm_' : 'xcrmlive_';
